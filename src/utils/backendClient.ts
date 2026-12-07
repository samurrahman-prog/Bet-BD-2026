import type { DepositItem, UserProfile, WithdrawItem } from '../types';

const LOCAL_STORE_KEY = 'bdbet_local_store_v1';

interface LocalUserRecord extends UserProfile {
  salt: string;
  passwordHash: string;
}

interface LocalStoreData {
  users: LocalUserRecord[];
  deposits: DepositItem[];
  withdrawals: WithdrawItem[];
}

interface LocalCrashRound {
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

const localCrashRounds = new Map<string, LocalCrashRound>();

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function randomId(prefix: string): string {
  const bytes = new Uint8Array(4);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 4; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `${prefix}-${hex}`;
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const input = `${salt}:${password}`;
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await window.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function loadLocalStore(): LocalStoreData {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalStoreData>;
      return {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        deposits: Array.isArray(parsed.deposits) ? parsed.deposits : [],
        withdrawals: Array.isArray(parsed.withdrawals) ? parsed.withdrawals : [],
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return { users: [], deposits: [], withdrawals: [] };
}

function saveLocalStore(data: LocalStoreData): void {
  try {
    window.localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage write errors
  }
}

function sanitizeLocalUser(u: LocalUserRecord): UserProfile {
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

function getLocalUserByToken(store: LocalStoreData, token: string): LocalUserRecord {
  if (!token.startsWith('local:')) {
    throw new Error('Session expired. Please sign in again.');
  }
  const userId = token.slice(6);
  const user = store.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error('Account not found. Please sign in again.');
  }
  return user;
}

export function sampleUnifiedCrashPoint(): number {
  const u = Math.random();
  if (u < 0.08) return 1.0;
  if (u < 0.25) return Math.round((1.05 + ((u - 0.08) / 0.17) * 1.6) * 100) / 100;
  const v = (u - 0.25) / 0.75;
  return Math.min(1000, Math.floor((2.67 / (1 - v)) * 100) / 100);
}

async function tryServerApi<T>(url: string, options: RequestInit = {}, token?: string | null): Promise<T | null> {
  if (token && token.startsWith('local:')) {
    return null;
  }
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((options.headers as Record<string, string>) || {}),
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(url, { ...options, headers });
    const contentType = res.headers.get('content-type') || '';
    if (res.status === 404 || !contentType.includes('application/json')) {
      return null;
    }
    const data = await res.json().catch(() => null);
    if (!data) return null;
    if (!res.ok) {
      throw new Error(typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`);
    }
    return data as T;
  } catch (err) {
    if (err instanceof TypeError) {
      return null;
    }
    throw err;
  }
}

export interface AuthSessionResponse {
  token: string;
  user: UserProfile;
  deposits: DepositItem[];
  withdrawals: WithdrawItem[];
}

export async function registerPlayer(
  usernameRaw: string,
  phoneRaw: string,
  password: string
): Promise<AuthSessionResponse> {
  const serverRes = await tryServerApi<AuthSessionResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username: usernameRaw, phone: phoneRaw, password }),
  });
  if (serverRes) return serverRes;

  const username = usernameRaw.trim();
  const phone = phoneRaw.trim();
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    throw new Error('Username must be 3–32 characters (letters, numbers, _ . -).');
  }
  if (!/^01[3-9]\d{8}$/.test(phone)) {
    throw new Error('Enter a valid 11-digit BD mobile number (e.g. 018XXXXXXXX).');
  }
  if (password.length < 6 || password.length > 100) {
    throw new Error('Password must be at least 6 characters.');
  }

  const store = loadLocalStore();
  const exists = store.users.some(
    (u) => u.username.toLowerCase() === username.toLowerCase() || u.phone === phone
  );
  if (exists) {
    throw new Error('Username or mobile number is already registered.');
  }

  const salt = randomId('SLT');
  const passwordHash = await hashPassword(password, salt);
  const newUser: LocalUserRecord = {
    id: randomId('USR'),
    username,
    phone,
    salt,
    passwordHash,
    balance: 0,
    totalWagered: 0,
    totalReturned: 0,
    createdAt: new Date().toISOString(),
  };

  store.users.push(newUser);
  saveLocalStore(store);

  return {
    token: `local:${newUser.id}`,
    user: sanitizeLocalUser(newUser),
    deposits: [],
    withdrawals: [],
  };
}

export async function loginPlayer(
  identifierRaw: string,
  password: string
): Promise<AuthSessionResponse> {
  const serverRes = await tryServerApi<AuthSessionResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: identifierRaw, password }),
  });
  if (serverRes) return serverRes;

  const identifier = identifierRaw.trim();
  if (!identifier || !password) {
    throw new Error('Username/phone and password are required.');
  }

  const store = loadLocalStore();
  const user = store.users.find(
    (u) => u.username.toLowerCase() === identifier.toLowerCase() || u.phone === identifier
  );
  if (!user) {
    throw new Error('Invalid credentials.');
  }
  const candidateHash = await hashPassword(password, user.salt);
  if (candidateHash !== user.passwordHash) {
    throw new Error('Invalid credentials.');
  }

  const deposits = store.deposits
    .filter((d) => d.userId === user.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const withdrawals = store.withdrawals
    .filter((w) => w.userId === user.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    token: `local:${user.id}`,
    user: sanitizeLocalUser(user),
    deposits,
    withdrawals,
  };
}

export async function fetchPlayerSession(token: string): Promise<{
  user: UserProfile;
  deposits: DepositItem[];
  withdrawals: WithdrawItem[];
}> {
  const serverRes = await tryServerApi<{
    user: UserProfile;
    deposits: DepositItem[];
    withdrawals: WithdrawItem[];
  }>('/api/auth/me', {}, token);
  if (serverRes) return serverRes;

  const store = loadLocalStore();
  const user = getLocalUserByToken(store, token);
  const deposits = store.deposits
    .filter((d) => d.userId === user.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const withdrawals = store.withdrawals
    .filter((w) => w.userId === user.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { user: sanitizeLocalUser(user), deposits, withdrawals };
}

export async function submitDepositRequest(
  token: string,
  payload: { method: 'bkash' | 'nagad'; senderNumber: string; amount: number; trxId: string }
): Promise<{ deposit: DepositItem }> {
  const serverRes = await tryServerApi<{ deposit: DepositItem }>(
    '/api/deposits',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
  if (serverRes) return serverRes;

  const store = loadLocalStore();
  const user = getLocalUserByToken(store, token);
  const senderNumber = payload.senderNumber.trim();
  const trxId = payload.trxId.trim().toUpperCase();
  const amount = roundMoney(Number(payload.amount));

  if (payload.method !== 'bkash' && payload.method !== 'nagad') {
    throw new Error('Select bKash or Nagad as the payment method.');
  }
  if (!/^01[3-9]\d{8}$/.test(senderNumber)) {
    throw new Error('Enter a valid 11-digit sender mobile number (01XXXXXXXXX).');
  }
  if (!Number.isFinite(amount) || amount < 1000 || amount > 500000) {
    throw new Error('Minimum deposit is 1,000 BDT (up to 500,000 BDT).');
  }
  if (!/^[A-Z0-9_-]{4,40}$/.test(trxId)) {
    throw new Error('Transaction ID must be 4–40 alphanumeric characters.');
  }
  const duplicate = store.deposits.some((d) => d.trxId.toUpperCase() === trxId && d.status !== 'rejected');
  if (duplicate) {
    throw new Error('This Transaction ID has already been submitted.');
  }

  const deposit: DepositItem = {
    id: randomId('DEP'),
    userId: user.id,
    username: user.username,
    method: payload.method,
    senderNumber,
    amount,
    trxId,
    status: 'pending',
    note: '',
    createdAt: new Date().toISOString(),
    verifiedAt: null,
  };

  store.deposits.push(deposit);
  saveLocalStore(store);
  return { deposit };
}

export async function submitWithdrawalRequest(
  token: string,
  payload: { method: 'bkash' | 'nagad'; accountNumber: string; amount: number }
): Promise<{ withdrawal: WithdrawItem; user: UserProfile }> {
  const serverRes = await tryServerApi<{ withdrawal: WithdrawItem; user: UserProfile }>(
    '/api/withdrawals',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
  if (serverRes) return serverRes;

  const store = loadLocalStore();
  const user = getLocalUserByToken(store, token);
  const accountNumber = payload.accountNumber.trim();
  const amount = roundMoney(Number(payload.amount));

  if (payload.method !== 'bkash' && payload.method !== 'nagad') {
    throw new Error('Select bKash or Nagad as the withdrawal method.');
  }
  if (!/^01[3-9]\d{8}$/.test(accountNumber)) {
    throw new Error('Enter a valid 11-digit mobile number (01XXXXXXXXX).');
  }
  if (!Number.isFinite(amount) || amount < 100) {
    throw new Error('Minimum withdrawal amount is 100 BDT.');
  }
  if (amount > user.balance) {
    throw new Error('Insufficient balance for this withdrawal.');
  }

  user.balance = roundMoney(user.balance - amount);
  const withdrawal: WithdrawItem = {
    id: randomId('WDR'),
    userId: user.id,
    username: user.username,
    method: payload.method,
    accountNumber,
    amount,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  store.withdrawals.push(withdrawal);
  saveLocalStore(store);
  return { withdrawal, user: sanitizeLocalUser(user) };
}

function settleLocalCrashRound(round: LocalCrashRound, store: LocalStoreData, user: LocalUserRecord): void {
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
    saveLocalStore(store);
  }
}

export async function startRealCrashRound(
  token: string,
  betRaw: number,
  autoCashOut: number | null
): Promise<{
  roundId: string;
  instantCrash: boolean;
  crashPoint: number | null;
  startTimeMs: number;
  user: UserProfile;
}> {
  const serverRes = await tryServerApi<{
    roundId: string;
    instantCrash: boolean;
    crashPoint: number | null;
    startTimeMs: number;
    user: UserProfile;
  }>(
    '/api/games/crash/start',
    {
      method: 'POST',
      body: JSON.stringify({ bet: betRaw, autoCashOut }),
    },
    token
  );
  if (serverRes) return serverRes;

  const store = loadLocalStore();
  const user = getLocalUserByToken(store, token);
  const bet = roundMoney(betRaw);

  if (!Number.isFinite(bet) || bet < 1) {
    throw new Error('Bet must be at least 1 BDT.');
  }
  if (bet > user.balance) {
    throw new Error('Insufficient balance. Please deposit via bKash or Nagad.');
  }

  user.balance = roundMoney(user.balance - bet);
  user.totalWagered = roundMoney(user.totalWagered + bet);
  saveLocalStore(store);

  const crashPoint = sampleUnifiedCrashPoint();
  const roundId = randomId('LC');
  const instantCrash = crashPoint <= 1.0;

  localCrashRounds.set(roundId, {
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
  });

  return {
    roundId,
    instantCrash,
    crashPoint: instantCrash ? 1.0 : null,
    startTimeMs: Date.now(),
    user: sanitizeLocalUser(user),
  };
}

export async function pollRealCrashRound(
  token: string,
  roundId: string
): Promise<{
  status: 'running' | 'cashed_out' | 'crashed';
  crashPoint: number | null;
  cashOutMult: number | null;
  payout: number;
  user: UserProfile;
}> {
  const serverRes = await tryServerApi<{
    status: 'running' | 'cashed_out' | 'crashed';
    crashPoint: number | null;
    cashOutMult: number | null;
    payout: number;
    user: UserProfile;
  }>(`/api/games/crash/status?roundId=${encodeURIComponent(roundId)}`, {}, token);
  if (serverRes) return serverRes;

  const store = loadLocalStore();
  const user = getLocalUserByToken(store, token);
  const round = localCrashRounds.get(roundId);
  if (!round || round.userId !== user.id) {
    throw new Error('Crash round not found.');
  }

  settleLocalCrashRound(round, store, user);
  return {
    status: round.status,
    crashPoint: round.settled ? round.crashPoint : null,
    cashOutMult: round.status === 'cashed_out' ? round.cashOutMult : null,
    payout: round.payout,
    user: sanitizeLocalUser(user),
  };
}

export async function cashoutRealCrashRound(
  token: string,
  roundId: string
): Promise<{
  status: 'cashed_out' | 'crashed';
  crashPoint: number;
  cashOutMult?: number;
  payout: number;
  user: UserProfile;
}> {
  const serverRes = await tryServerApi<{
    status: 'cashed_out' | 'crashed';
    crashPoint: number;
    cashOutMult?: number;
    payout: number;
    user: UserProfile;
  }>(
    '/api/games/crash/cashout',
    {
      method: 'POST',
      body: JSON.stringify({ roundId }),
    },
    token
  );
  if (serverRes) return serverRes;

  const store = loadLocalStore();
  const user = getLocalUserByToken(store, token);
  const round = localCrashRounds.get(roundId);
  if (!round || round.userId !== user.id) {
    throw new Error('Crash round not found.');
  }

  settleLocalCrashRound(round, store, user);
  if (round.settled) {
    return {
      status: round.status === 'cashed_out' ? 'cashed_out' : 'crashed',
      crashPoint: round.crashPoint,
      cashOutMult: round.cashOutMult,
      payout: round.payout,
      user: sanitizeLocalUser(user),
    };
  }

  const elapsedSec = Math.max(0, (Date.now() - round.startTimeMs) / 1000);
  const mult = Math.max(1.01, Math.floor(Math.exp(0.095 * elapsedSec) * 100) / 100);
  if (mult >= round.crashPoint) {
    round.settled = true;
    round.status = 'crashed';
    return {
      status: 'crashed',
      crashPoint: round.crashPoint,
      payout: 0,
      user: sanitizeLocalUser(user),
    };
  }

  const payout = roundMoney(round.bet * mult);
  round.settled = true;
  round.status = 'cashed_out';
  round.payout = payout;
  round.cashOutMult = mult;
  user.balance = roundMoney(user.balance + payout);
  user.totalReturned = roundMoney(user.totalReturned + payout);
  saveLocalStore(store);

  return {
    status: 'cashed_out',
    crashPoint: round.crashPoint,
    cashOutMult: mult,
    payout,
    user: sanitizeLocalUser(user),
  };
}
