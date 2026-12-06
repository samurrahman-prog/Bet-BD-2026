export type NavView = 'games' | 'deposit' | 'admin';
export type WalletMode = 'real' | 'demo';

export interface UserProfile {
  id: string;
  username: string;
  phone: string;
  balance: number;
  totalWagered: number;
  totalReturned: number;
  createdAt: string;
}

export interface DepositItem {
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

export interface PaymentMethodInfo {
  id: 'bkash' | 'nagad';
  name: string;
  type: string;
  number: string;
}

export interface ChatMessage {
  id: string;
  room: string;
  senderName: string;
  senderRole: 'player' | 'admin' | 'guest';
  senderId: string;
  text: string;
  createdAt: string;
}

export function formatBDT(amount: number): string {
  return Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`);
  }
  return data as T;
}
