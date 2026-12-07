import { GoogleGenAI, ThinkingLevel } from '@google/genai';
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

const geminiApiKey = process.env.GEMINI_API_KEY;
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

const PAYMENT_NUMBERS = {
  bkash: '01748291635',
  nagad: '01963814279',
  currency: 'BDT',
};

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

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

interface WithdrawRecord {
  id: string;
  userId: string;
  username: string;
  method: 'bkash' | 'nagad';
  accountNumber: string;
  amount: number;
  status: 'pending' | 'completed' | 'rejected';
  createdAt: string;
}

interface ChatMessage {
  id: string;
  room: string;
  senderName: string;
  senderRole: 'player' | 'guest' | 'agent';
  senderId: string;
  text: string;
  createdAt: string;
}

interface StoreData {
  users: UserRecord[];
  deposits: DepositRecord[];
  withdrawals: WithdrawRecord[];
  chatMessages: ChatMessage[];
}

const PRIMARY_DATA_DIR = path.resolve(process.cwd(), 'data');
const TMP_DATA_DIR = path.resolve('/tmp', 'bdbet-data');
let activeStorePath = path.resolve(PRIMARY_DATA_DIR, 'bdbet-store.json');

function loadStore(): StoreData {
  for (const candidate of [
    path.resolve(PRIMARY_DATA_DIR, 'bdbet-store.json'),
    path.resolve(TMP_DATA_DIR, 'bdbet-store.json'),
  ]) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf8');
        const parsed = JSON.parse(raw) as Partial<StoreData>;
        activeStorePath = candidate;
        const rawMessages = Array.isArray(parsed.chatMessages) ? parsed.chatMessages : [];
        return {
          users: Array.isArray(parsed.users) ? parsed.users : [],
          deposits: Array.isArray(parsed.deposits) ? parsed.deposits : [],
          withdrawals: Array.isArray(parsed.withdrawals) ? parsed.withdrawals : [],
          chatMessages: rawMessages.filter(
            (m) => typeof m?.text === 'string' && !(m.senderRole === 'agent' && /\b01[3-9]\d{8}\b/.test(m.text))
          ),
        };
      }
    } catch {
      // Try next storage path
    }
  }
  return {
    users: [],
    deposits: [],
    withdrawals: [],
    chatMessages: [],
  };
}

let store: StoreData = loadStore();

function saveStore(): void {
  const serialized = JSON.stringify(store, null, 2);
  for (const dir of [path.dirname(activeStorePath), TMP_DATA_DIR]) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const target = path.resolve(dir, 'bdbet-store.json');
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, serialized, 'utf8');
      fs.renameSync(tmp, target);
      activeStorePath = target;
      return;
    } catch {
      // Fallback to /tmp if primary workspace is read-only
    }
  }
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

interface TokenPayload {
  sub: string;
  role: 'player';
  exp: number;
}

function signToken(sub: string): string {
  const payload: TokenPayload = {
    sub,
    role: 'player',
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
  req.playerUser = user;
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

const activeCrashRounds = new Map<string, CrashSession>();

function settleCrashRound(round: CrashSession, user: UserRecord): void {
  if (round.settled) return;
  const elapsedSec = Math.max(0, (Date.now() - round.startTimeMs) / 1000);
  const currentMult = Math.floor(Math.exp(0.095 * elapsedSec) * 100) / 100;

  if (round.crashPoint <= 1.0 || currentMult >= round.crashPoint) {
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
    saveStore();
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/payment-info', (_req, res) => {
    res.json({
      brand: 'BD Bet',
      methods: [
        { id: 'bkash', name: 'bKash', type: 'Personal (Send Money)', number: PAYMENT_NUMBERS.bkash },
        { id: 'nagad', name: 'Nagad', type: 'Personal (Send Money)', number: PAYMENT_NUMBERS.nagad },
      ],
      currency: PAYMENT_NUMBERS.currency,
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

    const token = signToken(newUser.id);
    res.status(201).json({ token, user: sanitizeUser(newUser), deposits: [], withdrawals: [] });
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

    const token = signToken(user.id);
    const deposits = store.deposits
      .filter((d) => d.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const withdrawals = store.withdrawals
      .filter((w) => w.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({ token, user: sanitizeUser(user), deposits, withdrawals });
  });

  // Current player session, deposits & withdrawals
  app.get('/api/auth/me', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const deposits = store.deposits
      .filter((d) => d.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const withdrawals = store.withdrawals
      .filter((w) => w.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ user: sanitizeUser(user), deposits, withdrawals });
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
    if (!Number.isFinite(amountRaw) || amountRaw < 200 || amountRaw > 500000) {
      res.status(400).json({ error: 'Minimum deposit is 200 BDT (up to 500,000 BDT).' });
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

  // Player submits Withdraw request (method, number, amount)
  app.post('/api/withdrawals', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const method = req.body?.method;
    const accountNumber = typeof req.body?.accountNumber === 'string' ? req.body.accountNumber.trim() : '';
    const amountRaw = roundMoney(Number(req.body?.amount));

    if (method !== 'bkash' && method !== 'nagad') {
      res.status(400).json({ error: 'Select bKash or Nagad as the withdrawal method.' });
      return;
    }
    if (!/^01[3-9]\d{8}$/.test(accountNumber)) {
      res.status(400).json({ error: 'Enter a valid 11-digit mobile number (01XXXXXXXXX).' });
      return;
    }
    if (!Number.isFinite(amountRaw) || amountRaw < 100) {
      res.status(400).json({ error: 'Minimum withdrawal amount is 100 BDT.' });
      return;
    }
    if (amountRaw > user.balance) {
      res.status(400).json({ error: 'Insufficient balance for this withdrawal.' });
      return;
    }

    user.balance = roundMoney(user.balance - amountRaw);
    const withdrawal: WithdrawRecord = {
      id: `WDR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      userId: user.id,
      username: user.username,
      method,
      accountNumber,
      amount: amountRaw,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    store.withdrawals.push(withdrawal);
    saveStore();
    res.status(201).json({ withdrawal, user: sanitizeUser(user) });
  });

  // Real-wallet authoritative Crash game
  app.post('/api/games/crash/start', requirePlayer, (req: AuthedRequest, res) => {
    const user = req.playerUser!;
    const bet = roundMoney(Number(req.body?.bet));
    const autoRaw =
      req.body?.autoCashOut !== null && req.body?.autoCashOut !== undefined && req.body?.autoCashOut !== ''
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

    const autoCashOut =
      autoRaw !== null && Number.isFinite(autoRaw) && autoRaw >= 1.2 ? Math.round(autoRaw * 100) / 100 : null;

    user.balance = roundMoney(user.balance - bet);
    user.totalWagered = roundMoney(user.totalWagered + bet);
    saveStore();

    const u = Math.random();
    let crashPoint = 1.0;
    if (u < 0.08) {
      crashPoint = 1.0;
    } else if (u < 0.25) {
      crashPoint = Math.round((1.05 + ((u - 0.08) / 0.17) * 1.6) * 100) / 100;
    } else {
      const v = (u - 0.25) / 0.75;
      crashPoint = Math.min(1000, Math.floor((2.67 / (1 - v)) * 100) / 100);
    }

    const roundId = `C-${crypto.randomBytes(6).toString('hex')}`;
    const instantCrash = crashPoint <= 1.0;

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
      cashOutMult: 1.0,
    };
    activeCrashRounds.set(roundId, session);

    res.json({
      roundId,
      instantCrash,
      crashPoint: instantCrash ? 1.0 : null,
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
    saveStore();

    res.json({
      status: 'cashed_out',
      crashPoint: round.crashPoint,
      cashOutMult: mult,
      payout,
      user: sanitizeUser(user),
    });
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  const safeSend = (ws: WebSocket, payload: unknown) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  // AI Support Agent auto-reply endpoint using Gemini
  app.post('/api/chat/ai', async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const senderName = typeof req.body?.senderName === 'string' ? req.body.senderName.trim().slice(0, 24) : 'Player';
    const isLoggedIn = Boolean(req.body?.isLoggedIn);
    const recentMessages = Array.isArray(req.body?.recentMessages) ? req.body.recentMessages.slice(-8) : [];

    if (!text || text.length > 400) {
      res.status(400).json({ error: 'Message must be 1 to 400 characters.' });
      return;
    }

    if (!ai) {
      res.status(503).json({
        error: 'AI support agent is currently unavailable. Please configure GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const historyLines = recentMessages
      .filter((m: unknown): m is { senderName?: string; text?: string } => Boolean(m && typeof m === 'object'))
      .map((m: { senderName?: string; text?: string }) => `${String(m.senderName || 'User')}: ${String(m.text || '').slice(0, 200)}`)
      .join('\n');

    const prompt = [
      historyLines ? `Recent chat context:\n${historyLines}` : '',
      `Player status: ${isLoggedIn ? 'Signed-in BD Bet member' : 'Guest browsing BD Bet'} (${senderName || 'Player'}).`,
      `Latest message from player: "${text}"`,
      'Reply naturally as BD Bet Support Agent in 2 to 4 warm, encouraging sentences.',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction: [
            'You are "BD Bet Support AI", a warm, trustworthy, human-like 24/7 customer support agent for BD Bet (Sky Flight Crash).',
            'Always match the user language naturally: if they write in Banglish or Bangla, reply in friendly, easy Banglish (or Bangla); if English, reply in English.',
            'Your goal is to support players, reassure them completely so they never stress or worry about money, and encourage them enthusiastically to enjoy Sky Flight Crash.',
            'Key verified platform facts you can share accurately:',
            '1) Free Demo Mode: Every player has a ৳5,000 Demo wallet ready immediately so they can practice risk-free anytime.',
            '2) Low Minimum Deposit: Real Wallet deposits start from just ৳200 BDT via Personal bKash or Nagad Send Money after creating an account or signing in, then pasting the TrxID.',
            '3) Simple Withdrawals: Once logged in, players can open the Withdraw tab and submit bKash/Nagad, mobile number, and amount (min ৳100 BDT).',
            '4) Calm Control: Remind players they can start with small bets like ৳20–৳50 or set Auto Cash Out (from 1.20x) for stress-free flights.',
            '5) Privacy Rule: NEVER mention, write, or invent any phone number or bKash/Nagad account number in chat. Always guide players to open Account -> Deposit to view the active Send Money number.',
            'Keep every reply concise (2-4 short plain-text sentences without markdown asterisks), warm, reassuring, and never invent fake approval statuses or guarantee profits.',
          ].join('\n'),
        },
      });

      const rawReplyText = (response.text ?? '').trim();
      if (!rawReplyText) {
        res.status(502).json({ error: 'Support agent did not return a reply. Please try again.' });
        return;
      }

      const replyText = rawReplyText
        .replace(/\b01[3-9]\d{8}\b/g, '[Deposit tab]')
        .replace(/\(\s*\[Deposit tab\]\s*\)/g, '');

      const entry: ChatMessage = {
        id: `MSG-${crypto.randomBytes(6).toString('hex')}`,
        room: 'lobby',
        senderName: 'BD Bet Support AI',
        senderRole: 'agent',
        senderId: 'agent:bdbet-ai',
        text: replyText.slice(0, 600),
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

      res.json({ message: entry });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach AI support agent';
      res.status(502).json({ error: msg });
    }
  });

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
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
    const gzipCache = new Map<string, { raw: Buffer; gz: Buffer; mime: string; mtimeMs: number }>();

    const getContentType = (filePath: string): string => {
      if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
      if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
      if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
      if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
      if (filePath.endsWith('.svg')) return 'image/svg+xml';
      return 'application/octet-stream';
    };

    const sendCompressedFile = (req: Request, res: Response, filePath: string, cacheHeader: string) => {
      const stat = fs.statSync(filePath);
      let entry = gzipCache.get(filePath);
      if (!entry || entry.mtimeMs !== stat.mtimeMs) {
        const raw = fs.readFileSync(filePath);
        const gz = zlib.gzipSync(raw, { level: 9 });
        entry = { raw, gz, mime: getContentType(filePath), mtimeMs: stat.mtimeMs };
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

    app.get('/assets/*', (req, res) => {
      const rel = req.path.replace(/^\/+/, '');
      const resolved = path.resolve(distDir, rel);
      if (!resolved.startsWith(distDir + path.sep) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
        res.status(404).type('text/plain').send('Asset not found');
        return;
      }
      sendCompressedFile(req, res, resolved, 'public, max-age=31536000, immutable');
    });

    app.use(express.static(distDir, { maxAge: 0, index: false }));

    app.get('*', (req, res) => {
      sendCompressedFile(req, res, distIndex, 'no-cache');
    });
  }

  interface ClientMeta {
    playerUserId: string | null;
    playerUsername: string | null;
    lastSentAt: number;
  }

  const clientMap = new Map<WebSocket, ClientMeta>();

  const broadcastPresence = () => {
    const onlineCount = wss.clients.size;
    wss.clients.forEach((client) => {
      safeSend(client, { type: 'presence:count', onlineCount });
    });
  };

  const sendSyncToClient = (ws: WebSocket) => {
    const lobby = store.chatMessages.filter((m) => m.room === 'lobby').slice(-60);
    safeSend(ws, {
      type: 'chat:sync',
      lobby,
      onlineCount: wss.clients.size,
    });
  };

  wss.on('connection', (ws) => {
    const meta: ClientMeta = {
      playerUserId: null,
      playerUsername: null,
      lastSentAt: 0,
    };
    clientMap.set(ws, meta);
    sendSyncToClient(ws);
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
        sendSyncToClient(ws);
        return;
      }

      if (msg.type === 'chat:send') {
        const now = Date.now();
        if (now - meta.lastSentAt < 400) {
          safeSend(ws, { type: 'chat:error', error: 'Sending too fast. Please wait a moment.' });
          return;
        }

        const text = typeof msg.text === 'string' ? msg.text.trim() : '';
        if (!text || text.length > 400) {
          safeSend(ws, { type: 'chat:error', error: 'Message must be 1 to 400 characters.' });
          return;
        }

        let senderName = '';
        let senderRole: ChatMessage['senderRole'] = 'guest';
        let senderId = 'guest';

        if (meta.playerUserId && meta.playerUsername) {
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
