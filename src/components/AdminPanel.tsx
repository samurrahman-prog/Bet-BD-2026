import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { apiRequest, formatBDT, type DepositItem, type UserProfile } from '../types';

interface AdminPanelProps {
  adminToken: string | null;
  onAdminTokenChange: (token: string | null) => void;
  onRefreshPlayerSession: () => Promise<void>;
}

interface AdminDashboardData {
  deposits: DepositItem[];
  users: UserProfile[];
  globalStats: {
    totalWagered: number;
    totalReturned: number;
  };
}

export default function AdminPanel({
  adminToken,
  onAdminTokenChange,
  onRefreshPlayerSession,
}: AdminPanelProps) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [authErr, setAuthErr] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [dashboard, setDashboard] = useState<AdminDashboardData | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiRequest<{ configured: boolean }>('/api/admin/status');
      setConfigured(res.configured);
    } catch {
      setConfigured(true);
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!adminToken) return;
    try {
      const data = await apiRequest<AdminDashboardData>('/api/admin/dashboard', {}, adminToken);
      setDashboard(data);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Failed to load admin queue');
      if (err instanceof Error && (err.message.includes('Admin') || err.message.includes('required'))) {
        onAdminTokenChange(null);
      }
    }
  }, [adminToken, onAdminTokenChange]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (adminToken) {
      void loadDashboard();
    }
  }, [adminToken, loadDashboard]);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr('');
    setAuthBusy(true);
    try {
      const res = await apiRequest<{ token: string }>('/api/admin/bootstrap', {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      setPassword('');
      setConfigured(true);
      onAdminTokenChange(res.token);
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Failed to claim admin password');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr('');
    setAuthBusy(true);
    try {
      const res = await apiRequest<{ token: string }>('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      setPassword('');
      onAdminTokenChange(res.token);
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Invalid password');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerify = async (deposit: DepositItem, action: 'approve' | 'reject') => {
    if (!adminToken) return;
    setBusyId(deposit.id);
    setActionErr('');
    setActionMsg('');
    try {
      const res = await apiRequest<{ deposit: DepositItem; user: UserProfile }>(
        `/api/admin/deposits/${encodeURIComponent(deposit.id)}/verify`,
        {
          method: 'POST',
          body: JSON.stringify({
            action,
            note: notes[deposit.id] || '',
          }),
        },
        adminToken
      );

      setActionMsg(
        action === 'approve'
          ? `Verified ${res.deposit.trxId} and credited ৳${formatBDT(res.deposit.amount)} to ${res.user.username} (New balance: ৳${formatBDT(res.user.balance)}).`
          : `Rejected ${res.deposit.trxId} for ${res.deposit.username}.`
      );
      await loadDashboard();
      await onRefreshPlayerSession();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setBusyId(null);
    }
  };

  if (!adminToken) {
    return (
      <div className="max-w-md mx-auto bg-[#131a26] border border-white/8 rounded-[14px] p-6 flex flex-col gap-4">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-emerald-400" />
          <h2 className="text-lg font-bold text-slate-100">
            {configured === false ? 'Set Admin Password' : 'Admin Verification Sign In'}
          </h2>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          {configured === false
            ? 'Create your admin password (8+ characters) to unlock the bKash/Nagad Transaction ID verification queue and credit player accounts.'
            : 'Sign in with your BD Bet admin password to review pending bKash and Nagad Transaction IDs and credit user balances.'}
        </p>

        <form onSubmit={configured === false ? handleBootstrap : handleLogin} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="admin-password" className="text-xs font-semibold text-slate-400">
              {configured === false ? 'New Admin Password (min 8 chars)' : 'Admin Password'}
            </label>
            <input
              id="admin-password"
              type="password"
              required
              minLength={configured === false ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter admin password"
              className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-emerald-500"
            />
          </div>

          {authErr && (
            <div className="text-xs font-medium text-red-400" role="alert">
              {authErr}
            </div>
          )}

          <button
            type="submit"
            disabled={authBusy || configured === null}
            className="min-h-[46px] rounded-[10px] bg-emerald-500 hover:bg-emerald-600 text-emerald-950 font-bold text-sm transition-colors disabled:opacity-50"
          >
            {authBusy
              ? 'Verifying...'
              : configured === false
              ? 'Claim Admin Access'
              : 'Sign In as Admin'}
          </button>
        </form>
      </div>
    );
  }

  const deposits = dashboard?.deposits || [];
  const users = dashboard?.users || [];
  const pendingDeposits = deposits.filter((d) => d.status === 'pending');
  const processedDeposits = deposits.filter((d) => d.status !== 'pending');
  const approvedSum = deposits
    .filter((d) => d.status === 'approved')
    .reduce((acc, d) => acc + d.amount, 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-slate-100">Admin Verification Console</h1>
          <p className="text-xs text-slate-400">
            Verify bKash (01884441078) &amp; Nagad (01926108227) Transaction IDs to credit user accounts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="min-h-[36px] px-3.5 py-2 rounded-[8px] bg-[#1a2333] border border-white/8 text-xs font-semibold text-slate-200 hover:border-white/20 inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Queue
          </button>
          <button
            type="button"
            onClick={() => onAdminTokenChange(null)}
            className="min-h-[36px] px-3.5 py-2 rounded-[8px] bg-[#1a2333] border border-white/8 text-xs font-semibold text-slate-400 hover:text-white"
          >
            Lock Admin
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-[#131a26] border border-white/8 rounded-[12px] p-4">
          <div className="text-xs text-slate-400">Pending Requests</div>
          <div className="text-2xl font-bold font-mono-tabular text-amber-400 mt-1">
            {pendingDeposits.length}
          </div>
        </div>
        <div className="bg-[#131a26] border border-white/8 rounded-[12px] p-4">
          <div className="text-xs text-slate-400">Total Verified Deposits</div>
          <div className="text-2xl font-bold font-mono-tabular text-emerald-400 mt-1">
            ৳{formatBDT(approvedSum)}
          </div>
        </div>
        <div className="bg-[#131a26] border border-white/8 rounded-[12px] p-4">
          <div className="text-xs text-slate-400">Registered Players</div>
          <div className="text-2xl font-bold font-mono-tabular text-slate-100 mt-1">{users.length}</div>
        </div>
        <div className="bg-[#131a26] border border-white/8 rounded-[12px] p-4">
          <div className="text-xs text-slate-400">Platform Profit Margin</div>
          {(() => {
            const w = dashboard?.globalStats.totalWagered || 0;
            const r = dashboard?.globalStats.totalReturned || 0;
            const pct = w > 0 ? ((w - r) / w) * 100 : 0;
            return (
              <>
                <div
                  className={`text-2xl font-bold font-mono-tabular mt-1 ${
                    pct < 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {pct.toFixed(1)}%
                </div>
                <div className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                  Wagered ৳{formatBDT(w)} · Paid ৳{formatBDT(r)}
                </div>
              </>
            );
          })()}
        </div>
      </div>

      {actionErr && (
        <div className="p-3 rounded-[8px] bg-red-500/15 border border-red-500/40 text-xs font-semibold text-red-300">
          {actionErr}
        </div>
      )}
      {actionMsg && (
        <div className="p-3 rounded-[8px] bg-emerald-500/15 border border-emerald-500/40 text-xs font-semibold text-emerald-300">
          {actionMsg}
        </div>
      )}

      {/* Pending Deposit Requests */}
      <section className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col gap-4">
        <h2 className="text-base font-bold text-slate-100">Pending Verification Queue</h2>
        {pendingDeposits.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500 border border-dashed border-white/10 rounded-[10px]">
            No pending deposit requests right now.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {pendingDeposits.map((d) => (
              <div
                key={d.id}
                className="bg-[#0e141f] border border-white/8 rounded-[10px] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2.5 flex-wrap text-sm">
                    <span className="font-bold text-slate-100">{d.username}</span>
                    <span className="text-slate-500">·</span>
                    <span className="font-mono-tabular text-xs text-slate-400">{d.userId}</span>
                    <span className="text-slate-500">·</span>
                    <span className={`font-bold ${d.method === 'bkash' ? 'text-[#f472b6]' : 'text-[#fb923c]'}`}>
                      {d.method === 'bkash' ? 'bKash' : 'Nagad'}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 flex-wrap text-xs text-slate-400 mt-0.5">
                    <span>
                      TrxID: <strong className="font-mono-tabular text-slate-100">{d.trxId}</strong>
                    </span>
                    <span>
                      Sender: <strong className="font-mono-tabular text-slate-200">{d.senderNumber}</strong>
                    </span>
                    <span>
                      Amount: <strong className="font-mono-tabular text-emerald-400">৳{formatBDT(d.amount)}</strong>
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <input
                    type="text"
                    placeholder="Optional note"
                    value={notes[d.id] || ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [d.id]: e.target.value }))}
                    className="bg-[#131a26] border border-white/8 rounded-[7px] px-3 py-2 text-xs text-slate-200 outline-none focus:border-emerald-500 min-w-[160px]"
                  />
                  <button
                    type="button"
                    disabled={busyId === d.id}
                    onClick={() => void handleVerify(d, 'approve')}
                    className="min-h-[38px] px-4 py-2 rounded-[8px] bg-emerald-500 hover:bg-emerald-600 text-emerald-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Verify &amp; Credit ৳{formatBDT(d.amount)}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === d.id}
                    onClick={() => void handleVerify(d, 'reject')}
                    className="min-h-[38px] px-3.5 py-2 rounded-[8px] bg-red-500/15 border border-red-500/40 hover:bg-red-500/25 text-red-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    <XCircle className="w-4 h-4" />
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Player Balances & Processed History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col gap-3">
          <h3 className="text-base font-bold text-slate-100">Player Accounts</h3>
          {users.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">No registered players yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/8 text-slate-400">
                    <th className="py-2 pr-3 font-semibold">Player</th>
                    <th className="py-2 pr-3 font-semibold">Mobile</th>
                    <th className="py-2 font-semibold">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="border-b border-white/5 last:border-0">
                      <td className="py-2.5 pr-3 font-semibold text-slate-200">{u.username}</td>
                      <td className="py-2.5 pr-3 font-mono-tabular text-slate-400">{u.phone}</td>
                      <td className="py-2.5 font-mono-tabular font-bold text-emerald-400">৳{formatBDT(u.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col gap-3">
          <h3 className="text-base font-bold text-slate-100">Processed Transactions</h3>
          {processedDeposits.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">No verified or rejected deposits yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/8 text-slate-400">
                    <th className="py-2 pr-3 font-semibold">Player</th>
                    <th className="py-2 pr-3 font-semibold">TrxID</th>
                    <th className="py-2 pr-3 font-semibold">Amount</th>
                    <th className="py-2 font-semibold">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {processedDeposits.map((d) => (
                    <tr key={d.id} className="border-b border-white/5 last:border-0">
                      <td className="py-2.5 pr-3 font-semibold text-slate-200">{d.username}</td>
                      <td className="py-2.5 pr-3 font-mono-tabular text-slate-300">{d.trxId}</td>
                      <td className="py-2.5 pr-3 font-mono-tabular text-slate-100">৳{formatBDT(d.amount)}</td>
                      <td className="py-2.5">
                        <span className={d.status === 'approved' ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                          {d.status === 'approved' ? 'Approved' : 'Rejected'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
