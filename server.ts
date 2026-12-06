import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import zlib from 'zlib';

dotenv.config();

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const HOUSE_RTP = 2.00; // -100% platform profit margin -> 2.00 expected return
const TOTAL_TILES = 25;

const PAYMENT_NUMBERS = {
  bkash: '01884441078',
  nagad: '01926108227',
  currency: 'BDT',
};

// Session signing secret: process.env or ephemeral CSPRNG fallback in memory
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface AdminCredential {
  salt: string;
  passwordHash: string;
}

interface UserRecord {
  id: string;
  username: string;
  phone: string;
  salt: string;
  passwordHash: string;
  balance: number;
  totalWagered: number;
  totalReturned: number;
  createdAt: string;
}

interface DepositRecord {
  id: string;
  userId: string;
  username: string;
  method: 'bkash' | 'nagad';
  senderNumber: string;
  amount: number;
  trxId: string;
  status: 'pending' | 'approved' | 'rejected';
  note: string;
  createdAt: string;
  verifiedAt: string | null;
}

interface ChatMessage {
  id: string;
  room: string; // 'lobby' | 'support:<userId>'
  senderName: string;
  senderRole: 'player' | 'admin' | 'guest';
  senderId: string;
  text: string;
  createdAt: string;
}

interface StoreData {
  admin: AdminCredential | null;
  users: UserRecord[];
  deposits: DepositRecord[];
  chatMessages: ChatMessage[];
  globalStats: {
    totalWagered: number;
    totalReturned: number;
  };
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'bdbet-store.json');

function loadStore(): StoreData {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      return {
        admin: parsed.admin ?? null,
        users: Array.isArray(parsed.users) ? parsed.users : [],
        deposits: Array.isArray(parsed.deposits) ? parsed.deposits : [],
        chatMessages: Array.isArray(parsed.chatMessages) ? parsed.chatMessages : [],
        globalStats: parsed.globalStats ?? { totalWagered: 0, totalReturned: 0 },
      };
    }
  } catch (err) {
    console.error('Failed to read store, initializing clean store:', err);
  }
  return {
    admin: null,
    users: [],
    deposits: [],
    chatMessages: [],
    globalStats: { totalWagered: 0, totalReturned: 0 },
  };
}

let store: StoreData = loadStore();

function saveStore(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(storedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function verifyEnvAdminPassword(candidate: string, envPass: string): boolean {
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(envPass).digest();
  return crypto.timingSafeEqual(a, b);
}

interface TokenPayload {
  sub: string;
  role: 'player' | 'admin';
  exp: number;
}

function signToken(sub: string, role: 'player' | 'admin'): string {
  const payload: TokenPayload = {
    sub,
    role,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed || typeof parsed.sub !== 'string' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  authPayload?: TokenPayload;
  playerUser?: UserRecord;
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

function requirePlayer(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'player') {
    res.status(401).json({ error: 'Invalid or expired player session' });
    return;
  }
  const user = store.users.find((u) => u.id === payload.sub);
  if (!user) {
    res.status(401).json({ error: 'Account not found' });
    return;
  }
  req.authPayload = payload;
  req.playerUser = user;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Admin authentication required' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'admin') {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  req.authPayload = payload;
  next();
}

function sanitizeUser(u: UserRecord) {
  return {
    id: u.id,
    username: u.username,
    phone: u.phone,
    balance: u.balance,
    totalWagered: u.totalWagered,
    totalReturned: u.totalReturned,
    createdAt: u.createdAt,
  };
}

// Active server-side game sessions (in-memory)
interface CrashSession {
  roundId: string;
  userId: string;
  bet: number;
  crashPoint: number;
  autoCashOut: number | null;
  startTimeMs: number;
  settled: boolean;
  status: 'running' | 'cashed_out' | 'crashed';
  payout: number;
  cashOutMult: number;
}

interface MinesSession {
  roundId: string;
  userId: string;
  bet: number;
  mineCount: number;
  mines: Set<number>;
  revealed: Set<number>;
  settled: boolean;
}

const activeCrashRounds = new Map<string, CrashSession>();
const activeMinesRounds = new Map<string, MinesSession>();

function calcMinesMultiplier(safeRevealed: number, mineCount: number): number {
  if (safeRevealed <= 0) return 0;
  let prob = 1;
  for (let i = 0; i < safeRevealed; i++) {
    prob *= (TOTAL_TILES - mineCount - i) / (TOTAL_TILES - i);
  }
  return Math.round((HOUSE_RTP / prob) * 100) / 100;
}

function settleCrashRound(round: CrashSession, user: UserRecord): void {
  if (round.settled) return;
  const elapsedSec = Math.max(0, (Date.now() - round.startTimeMs) / 1000);
  const currentMult = Math.floor(Math.exp(0.095 * elapsedSec) * 100) / 100;

  if (round.crashPoint <= 1.00 || currentMult >= round.crashPoint) {
    round.settled = true;
    round.status = 'crashed';
    round.payout = 0;
    round.cashOutMult = round.crashPoint;
    return;
  }

  if (round.autoCashOut && currentMult >= round.autoCashOut) {
    const payout = roundMoney(round.bet * round.autoCashOut);
    round.settled = true;
    round.status = 'cashed_out';
    round.payout = payout;
    round.cashOutMult = round.autoCashOut;
    user.balance = roundMoney(user.balance + payout);
    user.totalReturned = roundMoney(user.totalReturned + payout);
    store.globalStats.totalReturned = roundMoney(store.globalStats.totalReturned + payout);
    saveStore();
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '64kb' }));

  // Public payment instructions & numbers
  app.get('/api/payment-info', (_req, res) => {
    res.json({
      brand: 'BD Bet',
      methods: [
        { id: 'bkash', name: 'bKash', type: 'Personal (Send Money)', number: PAYMENT_NUMBERS.bkash },
        { id: 'nagad', name: 'Nagad', type: 'Personal (Send Money)', number: PAYMENT_NUMBERS.nagad },
      ],
      currency: PAYMENT_NUMBERS.currency,
      globalStats: store.globalStats,
    });
  });

  // Player registration
  app.post('/api/auth/register', (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Username must be 3–32 characters (letters, numbers, _ . -).' });
      return;
    }
    if (!/^01[3-9]\d{8}$/.test(phone)) {
      res.status(400).json({ error: 'Enter a valid 11-digit BD mobile number (e.g. 018XXXXXXXX).' });
      return;
    }
    if (password.length < 6 || password.length > 100) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const exists = store.users.some(
      (u) => u.username.toLowerCase() === username.toLowerCase() || u.phone === phone
    );
    if (exists) {
      res.status(409).json({ error: 'Username or mobile number is already registered.' });
      return;
    }

    const { salt, hash } = hashPassword(password);
    const newUser: UserRecord = {
      id: `USR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      username,
      phone,
      salt,
      passwordHash: hash,
      balance: 0,
      totalWagered: 0,
      totalReturned: 0,
      createdAt: new Date().toISOString(),
    };

    store.users.push(newUser);
    saveStore();

    const token = signToken(newUser.id, 'player');
    res.status(201).json({ token, user: sanitizeUser(newUser), deposits: [] });
  });

  // Player login
  app.post('/api/auth/login', (req, res) => {
    const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!identifier || !password) {
      res.status(400).json({ error: 'Username/phone and password are required.' });
      return;
    }

    const user = store.users.find(
      (u) => u.username.toLowerCase() === identifier.toLowerCase() || u.phone === identifier
    );
    if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const token = signToken(user.id, 'player');
    const deposits = store.deposits
      .filter((d) => d.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({ token, user: sanitizeUser(user), deposits });
  });

  // Current player session & deposits
  app.get('/api/auth/me', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const deposits = store.deposits
      .filter((d) => d.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ user: sanitizeUser(user), deposits, globalStats: store.globalStats });
  });

  // Player submits Send Money Transaction ID
  app.post('/api/deposits', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const method = req.body?.method;
    const senderNumber = typeof req.body?.senderNumber === 'string' ? req.body.senderNumber.trim() : '';
    const amountRaw = Number(req.body?.amount);
    const trxId = typeof req.body?.trxId === 'string' ? req.body.trxId.trim().toUpperCase() : '';

    if (method !== 'bkash' && method !== 'nagad') {
      res.status(400).json({ error: 'Select bKash or Nagad as the payment method.' });
      return;
    }
    if (!/^01[3-9]\d{8}$/.test(senderNumber)) {
      res.status(400).json({ error: 'Enter a valid 11-digit sender mobile number (01XXXXXXXXX).' });
      return;
    }
    if (!Number.isFinite(amountRaw) || amountRaw < 1000 || amountRaw > 500000) {
      res.status(400).json({ error: 'Minimum deposit is 1,000 BDT (up to 500,000 BDT).' });
      return;
    }
    if (!/^[A-Z0-9_-]{4,40}$/.test(trxId)) {
      res.status(400).json({ error: 'Transaction ID must be 4–40 alphanumeric characters.' });
      return;
    }

    const duplicate = store.deposits.some(
      (d) => d.trxId.toUpperCase() === trxId && d.status !== 'rejected'
    );
    if (duplicate) {
      res.status(409).json({ error: 'This Transaction ID has already been submitted.' });
      return;
    }

    const deposit: DepositRecord = {
      id: `DEP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      userId: user.id,
      username: user.username,
      method,
      senderNumber,
      amount: roundMoney(amountRaw),
      trxId,
      status: 'pending',
      note: '',
      createdAt: new Date().toISOString(),
      verifiedAt: null,
    };

    store.deposits.push(deposit);
    saveStore();
    res.status(201).json({ deposit });
  });

  app.get('/api/deposits/mine', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const deposits = store.deposits
      .filter((d) => d.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ deposits, balance: user.balance });
  });

  // Admin status & first-run claim / login
  app.get('/api/admin/status', (_req, res) => {
    const envPass = (process.env.ADMIN_PASSWORD || '').trim();
    if (envPass.length > 0) {
      res.json({ configured: true, source: 'env' });
      return;
    }
    if (store.admin) {
      res.json({ configured: true, source: 'claimed' });
      return;
    }
    res.json({ configured: false, source: 'unclaimed' });
  });

  app.post('/api/admin/bootstrap', (req, res) => {
    const envPass = (process.env.ADMIN_PASSWORD || '').trim();
    if (envPass.length > 0 || store.admin !== null) {
      res.status(409).json({ error: 'Admin password is already configured.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8 || password.length > 100) {
      res.status(400).json({ error: 'Admin password must be at least 8 characters.' });
      return;
    }
    const { salt, hash } = hashPassword(password);
    store.admin = { salt, passwordHash: hash };
    saveStore();
    const token = signToken('admin', 'admin');
    res.status(201).json({ token });
  });

  app.post('/api/admin/login', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: 'Password is required.' });
      return;
    }

    const envPass = (process.env.ADMIN_PASSWORD || '').trim();
    if (envPass.length > 0) {
      if (!verifyEnvAdminPassword(password, envPass)) {
        res.status(401).json({ error: 'Invalid admin password.' });
        return;
      }
      res.json({ token: signToken('admin', 'admin') });
      return;
    }

    if (!store.admin) {
      res.status(400).json({ error: 'Admin password has not been claimed yet.' });
      return;
    }

    if (!verifyPassword(password, store.admin.salt, store.admin.passwordHash)) {
      res.status(401).json({ error: 'Invalid admin password.' });
      return;
    }

    res.json({ token: signToken('admin', 'admin') });
  });

  app.get('/api/admin/dashboard', requireAdmin, (_req, res) => {
    const deposits = [...store.deposits].sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
    const users = store.users.map(sanitizeUser).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ deposits, users, globalStats: store.globalStats });
  });

  app.post('/api/admin/deposits/:id/verify', requireAdmin, (req, res) => {
    const depositId = req.params.id;
    const action = req.body?.action;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 140) : '';

    if (action !== 'approve' && action !== 'reject') {
      res.status(400).json({ error: 'Action must be approve or reject.' });
      return;
    }

    const deposit = store.deposits.find((d) => d.id === depositId);
    if (!deposit) {
      res.status(404).json({ error: 'Deposit request not found.' });
      return;
    }
    if (deposit.status !== 'pending') {
      res.status(409).json({ error: 'This deposit has already been processed.' });
      return;
    }

    const user = store.users.find((u) => u.id === deposit.userId);
    if (!user) {
      res.status(404).json({ error: 'Target user account not found.' });
      return;
    }

    deposit.verifiedAt = new Date().toISOString();
    if (action === 'approve') {
      deposit.status = 'approved';
      deposit.note = note || 'Verified & credited';
      user.balance = roundMoney(user.balance + deposit.amount);
    } else {
      deposit.status = 'rejected';
      deposit.note = note || 'Transaction ID not verified';
    }

    saveStore();
    res.json({ deposit, user: sanitizeUser(user) });
  });

  // Real-wallet authoritative Dice game (50% house edge)
  app.post('/api/games/dice', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const bet = roundMoney(Number(req.body?.bet));
    const direction = req.body?.direction;
    const target = Math.round(Number(req.body?.target));

    if (!Number.isFinite(bet) || bet < 1) {
      res.status(400).json({ error: 'Bet must be at least 1 BDT.' });
      return;
    }
    if (bet > user.balance) {
      res.status(400).json({ error: 'Insufficient balance. Please deposit via bKash or Nagad.' });
      return;
    }
    if (direction !== 'under' && direction !== 'over') {
      res.status(400).json({ error: 'Invalid roll direction.' });
      return;
    }
    if (!Number.isFinite(target) || target < 2 || target > 98) {
      res.status(400).json({ error: 'Target must be between 2 and 98.' });
      return;
    }

    const winPct = direction === 'under' ? target : 100 - target;
    const mult = Math.round((HOUSE_RTP / (winPct / 100)) * 10000) / 10000;
    const roll = Math.floor(Math.random() * 10000) / 100;
    const won = direction === 'under' ? roll < target : roll >= target;
    const payout = won ? roundMoney(bet * mult) : 0;

    user.balance = roundMoney(user.balance - bet + payout);
    user.totalWagered = roundMoney(user.totalWagered + bet);
    user.totalReturned = roundMoney(user.totalReturned + payout);
    store.globalStats.totalWagered = roundMoney(store.globalStats.totalWagered + bet);
    store.globalStats.totalReturned = roundMoney(store.globalStats.totalReturned + payout);
    saveStore();

    res.json({
      roll,
      won,
      mult,
      payout,
      user: sanitizeUser(user),
    });
  });

  // Real-wallet authoritative Mines game (50% house edge)
  app.post('/api/games/mines/start', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const bet = roundMoney(Number(req.body?.bet));
    const mineCount = Math.round(Number(req.body?.mineCount));

    if (!Number.isFinite(bet) || bet < 1) {
      res.status(400).json({ error: 'Bet must be at least 1 BDT.' });
      return;
    }
    if (bet > user.balance) {
      res.status(400).json({ error: 'Insufficient balance. Please deposit via bKash or Nagad.' });
      return;
    }
    if (!Number.isFinite(mineCount) || mineCount < 3 || mineCount > 10) {
      res.status(400).json({ error: 'Mines count must be between 3 and 10.' });
      return;
    }

    user.balance = roundMoney(user.balance - bet);
    user.totalWagered = roundMoney(user.totalWagered + bet);
    store.globalStats.totalWagered = roundMoney(store.globalStats.totalWagered + bet);
    saveStore();

    const indices = Array.from({ length: TOTAL_TILES }, (_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = indices[i];
      indices[i] = indices[j];
      indices[j] = tmp;
    }

    const roundId = `M-${crypto.randomBytes(6).toString('hex')}`;
    activeMinesRounds.set(roundId, {
      roundId,
      userId: user.id,
      bet,
      mineCount,
      mines: new Set(indices.slice(0, mineCount)),
      revealed: new Set(),
      settled: false,
    });

    res.json({
      roundId,
      mineCount,
      nextMult: calcMinesMultiplier(1, mineCount),
      user: sanitizeUser(user),
    });
  });

  app.post('/api/games/mines/pick', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const roundId = typeof req.body?.roundId === 'string' ? req.body.roundId : '';
    const tileIndex = Math.round(Number(req.body?.tileIndex));

    const round = activeMinesRounds.get(roundId);
    if (!round || round.userId !== user.id || round.settled) {
      res.status(400).json({ error: 'No active Mines round found.' });
      return;
    }
    if (!Number.isFinite(tileIndex) || tileIndex < 0 || tileIndex >= TOTAL_TILES) {
      res.status(400).json({ error: 'Invalid tile index.' });
      return;
    }
    if (round.revealed.has(tileIndex)) {
      res.status(400).json({ error: 'Tile already revealed.' });
      return;
    }

    if (round.mines.has(tileIndex)) {
      round.settled = true;
      res.json({
        hitMine: true,
        mines: Array.from(round.mines),
        user: sanitizeUser(user),
      });
      return;
    }

    round.revealed.add(tileIndex);
    const safeCount = round.revealed.size;
    const maxSafe = TOTAL_TILES - round.mineCount;
    const mult = calcMinesMultiplier(safeCount, round.mineCount);
    const nextMult = safeCount < maxSafe ? calcMinesMultiplier(safeCount + 1, round.mineCount) : mult;

    if (safeCount >= maxSafe) {
      const payout = roundMoney(round.bet * mult);
      round.settled = true;
      user.balance = roundMoney(user.balance + payout);
      user.totalReturned = roundMoney(user.totalReturned + payout);
      store.globalStats.totalReturned = roundMoney(store.globalStats.totalReturned + payout);
      saveStore();

      res.json({
        hitMine: false,
        safeCount,
        mult,
        nextMult,
        autoCashedOut: true,
        payout,
        mines: Array.from(round.mines),
        user: sanitizeUser(user),
      });
      return;
    }

    res.json({
      hitMine: false,
      safeCount,
      mult,
      nextMult,
      autoCashedOut: false,
      payout: 0,
      user: sanitizeUser(user),
    });
  });

  app.post('/api/games/mines/cashout', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const roundId = typeof req.body?.roundId === 'string' ? req.body.roundId : '';
    const round = activeMinesRounds.get(roundId);

    if (!round || round.userId !== user.id || round.settled) {
      res.status(400).json({ error: 'No active Mines round found.' });
      return;
    }
    if (round.revealed.size < 1) {
      res.status(400).json({ error: 'Reveal at least 1 safe tile before cashing out.' });
      return;
    }

    const mult = calcMinesMultiplier(round.revealed.size, round.mineCount);
    const payout = roundMoney(round.bet * mult);
    round.settled = true;
    user.balance = roundMoney(user.balance + payout);
    user.totalReturned = roundMoney(user.totalReturned + payout);
    store.globalStats.totalReturned = roundMoney(store.globalStats.totalReturned + payout);
    saveStore();

    res.json({
      payout,
      mult,
      mines: Array.from(round.mines),
      user: sanitizeUser(user),
    });
  });

  // Real-wallet authoritative Crash game (50% house edge)
  app.post('/api/games/crash/start', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const bet = roundMoney(Number(req.body?.bet));
    const autoRaw = req.body?.autoCashOut !== null && req.body?.autoCashOut !== undefined && req.body?.autoCashOut !== ''
      ? Number(req.body.autoCashOut)
      : null;

    if (!Number.isFinite(bet) || bet < 1) {
      res.status(400).json({ error: 'Bet must be at least 1 BDT.' });
      return;
    }
    if (bet > user.balance) {
      res.status(400).json({ error: 'Insufficient balance. Please deposit via bKash or Nagad.' });
      return;
    }

    const autoCashOut = autoRaw !== null && Number.isFinite(autoRaw) && autoRaw >= 1.20
      ? Math.round(autoRaw * 100) / 100
      : null;

    user.balance = roundMoney(user.balance - bet);
    user.totalWagered = roundMoney(user.totalWagered + bet);
    store.globalStats.totalWagered = roundMoney(store.globalStats.totalWagered + bet);
    saveStore();

    // -100% platform margin / 200% RTP: 8% instant 1.00x, 17% early 1.05x-2.65x, 75% high flight >= 2.67x
    const u = Math.random();
    let crashPoint = 1.00;
    if (u < 0.08) {
      crashPoint = 1.00;
    } else if (u < 0.25) {
      crashPoint = Math.round((1.05 + ((u - 0.08) / 0.17) * 1.60) * 100) / 100;
    } else {
      const v = (u - 0.25) / 0.75;
      crashPoint = Math.min(1000, Math.floor((2.67 / (1 - v)) * 100) / 100);
    }
    const roundId = `C-${crypto.randomBytes(6).toString('hex')}`;
    const instantCrash = crashPoint <= 1.00;

    const session: CrashSession = {
      roundId,
      userId: user.id,
      bet,
      crashPoint,
      autoCashOut,
      startTimeMs: Date.now(),
      settled: instantCrash,
      status: instantCrash ? 'crashed' : 'running',
      payout: 0,
      cashOutMult: instantCrash ? 1.00 : 1.00,
    };
    activeCrashRounds.set(roundId, session);

    res.json({
      roundId,
      instantCrash,
      crashPoint: instantCrash ? 1.00 : null,
      startTimeMs: session.startTimeMs,
      user: sanitizeUser(user),
    });
  });

  app.get('/api/games/crash/status', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const roundId = typeof req.query.roundId === 'string' ? req.query.roundId : '';
    const round = activeCrashRounds.get(roundId);
    if (!round || round.userId !== user.id) {
      res.status(404).json({ error: 'Crash round not found.' });
      return;
    }

    settleCrashRound(round, user);
    const elapsedSec = Math.max(0, (Date.now() - round.startTimeMs) / 1000);
    const serverMult = Math.floor(Math.exp(0.095 * elapsedSec) * 100) / 100;

    res.json({
      status: round.status,
      serverMult,
      crashPoint: round.settled ? round.crashPoint : null,
      cashOutMult: round.status === 'cashed_out' ? round.cashOutMult : null,
      payout: round.payout,
      user: sanitizeUser(user),
    });
  });

  app.post('/api/games/crash/cashout', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const roundId = typeof req.body?.roundId === 'string' ? req.body.roundId : '';
    const round = activeCrashRounds.get(roundId);

    if (!round || round.userId !== user.id) {
      res.status(404).json({ error: 'Crash round not found.' });
      return;
    }

    settleCrashRound(round, user);
    if (round.settled) {
      res.json({
        status: round.status,
        crashPoint: round.crashPoint,
        cashOutMult: round.cashOutMult,
        payout: round.payout,
        user: sanitizeUser(user),
      });
      return;
    }

    const elapsedSec = Math.max(0, (Date.now() - round.startTimeMs) / 1000);
    const mult = Math.max(1.01, Math.floor(Math.exp(0.095 * elapsedSec) * 100) / 100);
    if (mult >= round.crashPoint) {
      round.settled = true;
      round.status = 'crashed';
      res.json({
        status: 'crashed',
        crashPoint: round.crashPoint,
        payout: 0,
        user: sanitizeUser(user),
      });
      return;
    }

    const payout = roundMoney(round.bet * mult);
    round.settled = true;
    round.status = 'cashed_out';
    round.payout = payout;
    round.cashOutMult = mult;
    user.balance = roundMoney(user.balance + payout);
    user.totalReturned = roundMoney(user.totalReturned + payout);
    store.globalStats.totalReturned = roundMoney(store.globalStats.totalReturned + payout);
    saveStore();

    res.json({
      status: 'cashed_out',
      crashPoint: round.crashPoint,
      cashOutMult: mult,
      payout,
      user: sanitizeUser(user),
    });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const shouldServeDist = (IS_PROD || fs.existsSync(distIndex)) && process.env.FORCE_VITE_DEV !== 'true';

  if (!shouldServeDist) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Pre-compress static files in memory for fast mobile delivery
    const gzipCache = new Map<string, { raw: Buffer; gz: Buffer; mime: string }>();

    const getContentType = (filePath: string): string => {
      if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
      if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
      if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
      if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
      if (filePath.endsWith('.svg')) return 'image/svg+xml';
      return 'application/octet-stream';
    };

    const sendCompressedFile = (req: Request, res: Response, filePath: string, cacheHeader: string) => {
      let entry = gzipCache.get(filePath);
      if (!entry) {
        const raw = fs.readFileSync(filePath);
        const gz = zlib.gzipSync(raw, { level: 9 });
        entry = { raw, gz, mime: getContentType(filePath) };
        gzipCache.set(filePath, entry);
      }
      res.setHeader('Content-Type', entry.mime);
      res.setHeader('Cache-Control', cacheHeader);
      res.setHeader('Vary', 'Accept-Encoding');
      const acceptEnc = req.headers['accept-encoding'] || '';
      if (acceptEnc.includes('gzip')) {
        res.setHeader('Content-Encoding', 'gzip');
        res.send(entry.gz);
      } else {
        res.send(entry.raw);
      }
    };

    app.get('/assets/*', (req, res, next) => {
      const rel = req.path.replace(/^\/+/, '');
      const resolved = path.resolve(distDir, rel);
      if (!resolved.startsWith(distDir + path.sep) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
        next();
        return;
      }
      sendCompressedFile(req, res, resolved, 'public, max-age=31536000, immutable');
    });

    app.use(express.static(distDir, { maxAge: 0, index: false }));

    app.get('*', (req, res) => {
      sendCompressedFile(req, res, distIndex, 'no-cache');
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  interface ClientMeta {
    playerUserId: string | null;
    playerUsername: string | null;
    isAdmin: boolean;
    lastSentAt: number;
  }

  const clientMap = new Map<WebSocket, ClientMeta>();

  const safeSend = (ws: WebSocket, payload: unknown) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const broadcastPresence = () => {
    const onlineCount = wss.clients.size;
    wss.clients.forEach((client) => {
      safeSend(client, { type: 'presence:count', onlineCount });
    });
  };

  const sendSyncToClient = (ws: WebSocket, meta: ClientMeta) => {
    const lobby = store.chatMessages.filter((m) => m.room === 'lobby').slice(-60);
    let support: ChatMessage[] = [];
    if (meta.isAdmin) {
      support = store.chatMessages.filter((m) => m.room.startsWith('support:')).slice(-150);
    } else if (meta.playerUserId) {
      const room = `support:${meta.playerUserId}`;
      support = store.chatMessages.filter((m) => m.room === room).slice(-80);
    }
    safeSend(ws, {
      type: 'chat:sync',
      lobby,
      support,
      onlineCount: wss.clients.size,
    });
  };

  wss.on('connection', (ws) => {
    const meta: ClientMeta = {
      playerUserId: null,
      playerUsername: null,
      isAdmin: false,
      lastSentAt: 0,
    };
    clientMap.set(ws, meta);
    sendSyncToClient(ws, meta);
    broadcastPresence();

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'auth') {
        meta.playerUserId = null;
        meta.playerUsername = null;
        meta.isAdmin = false;

        if (typeof msg.playerToken === 'string' && msg.playerToken) {
          const p = verifyToken(msg.playerToken);
          if (p && p.role === 'player') {
            const u = store.users.find((item) => item.id === p.sub);
            if (u) {
              meta.playerUserId = u.id;
              meta.playerUsername = u.username;
            }
          }
        }
        if (typeof msg.adminToken === 'string' && msg.adminToken) {
          const a = verifyToken(msg.adminToken);
          if (a && a.role === 'admin') {
            meta.isAdmin = true;
          }
        }
        sendSyncToClient(ws, meta);
        return;
      }

      if (msg.type === 'chat:send') {
        const now = Date.now();
        if (now - meta.lastSentAt < 400) {
          safeSend(ws, { type: 'chat:error', error: 'Sending too fast. Please wait a moment.' });
          return;
        }

        const room = typeof msg.room === 'string' ? msg.room.trim() : '';
        const text = typeof msg.text === 'string' ? msg.text.trim() : '';
        if (!text || text.length > 400) {
          safeSend(ws, { type: 'chat:error', error: 'Message must be 1 to 400 characters.' });
          return;
        }

        if (room === 'lobby') {
          let senderName = '';
          let senderRole: ChatMessage['senderRole'] = 'guest';
          let senderId = 'guest';

          if (meta.isAdmin && msg.asAdmin !== false) {
            senderName = 'Admin';
            senderRole = 'admin';
            senderId = 'admin';
          } else if (meta.playerUserId && meta.playerUsername) {
            senderName = meta.playerUsername;
            senderRole = 'player';
            senderId = meta.playerUserId;
          } else {
            const guestRaw = typeof msg.guestName === 'string' ? msg.guestName.trim() : '';
            if (!/^[A-Za-z0-9_ .-]{2,24}$/.test(guestRaw)) {
              safeSend(ws, { type: 'chat:error', error: 'Enter a display name (2–24 letters/numbers) to chat.' });
              return;
            }
            senderName = guestRaw;
            senderRole = 'guest';
            senderId = `guest:${guestRaw.toLowerCase()}`;
          }

          meta.lastSentAt = now;
          const entry: ChatMessage = {
            id: `MSG-${crypto.randomBytes(6).toString('hex')}`,
            room: 'lobby',
            senderName,
            senderRole,
            senderId,
            text,
            createdAt: new Date().toISOString(),
          };
          store.chatMessages.push(entry);
          if (store.chatMessages.length > 350) {
            store.chatMessages = store.chatMessages.slice(-300);
          }
          saveStore();

          wss.clients.forEach((client) => {
            safeSend(client, { type: 'chat:message', message: entry });
          });
          return;
        }

        if (room.startsWith('support:')) {
          const targetUserId = room.slice(8);
          if (!targetUserId) return;

          const allowed = meta.isAdmin || (meta.playerUserId !== null && meta.playerUserId === targetUserId);
          if (!allowed) {
            safeSend(ws, { type: 'chat:error', error: 'Sign in to message Admin support.' });
            return;
          }

          const senderRole: ChatMessage['senderRole'] = meta.isAdmin && targetUserId !== meta.playerUserId ? 'admin' : meta.isAdmin ? 'admin' : 'player';
          const senderName = senderRole === 'admin' ? 'Admin' : (meta.playerUsername || 'Player');
          const senderId = senderRole === 'admin' ? 'admin' : (meta.playerUserId || targetUserId);

          meta.lastSentAt = now;
          const entry: ChatMessage = {
            id: `MSG-${crypto.randomBytes(6).toString('hex')}`,
            room,
            senderName,
            senderRole,
            senderId,
            text,
            createdAt: new Date().toISOString(),
          };
          store.chatMessages.push(entry);
          if (store.chatMessages.length > 350) {
            store.chatMessages = store.chatMessages.slice(-300);
          }
          saveStore();

          wss.clients.forEach((client) => {
            const cMeta = clientMap.get(client);
            if (!cMeta) return;
            if (cMeta.isAdmin || cMeta.playerUserId === targetUserId) {
              safeSend(client, { type: 'chat:message', message: entry });
            }
          });
        }
      }
    });

    ws.on('close', () => {
      clientMap.delete(ws);
      broadcastPresence();
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`BD Bet server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start BD Bet server:', err);
  process.exit(1);
});
