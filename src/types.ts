export type NavView = 'games' | 'account' | 'deposit' | 'withdraw';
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

export interface WithdrawItem {
  id: string;
  userId: string;
  username: string;
  method: 'bkash' | 'nagad';
  accountNumber: string;
  amount: number;
  status: 'pending' | 'completed' | 'rejected';
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  room: string;
  senderName: string;
  senderRole: 'player' | 'guest' | 'agent';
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
