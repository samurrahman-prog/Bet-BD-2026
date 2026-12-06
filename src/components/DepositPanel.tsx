import React, { useState } from 'react';
import { Check, Copy, RefreshCw, Send } from 'lucide-react';
import { apiRequest, formatBDT, type DepositItem, type UserProfile } from '../types';

interface DepositPanelProps {
  user: UserProfile | null;
  playerToken: string | null;
  deposits: DepositItem[];
  onAuthSuccess: (token: string, user: UserProfile, deposits: DepositItem[]) => void;
  onDepositSubmitted: (deposit: DepositItem) => void;
  onRefreshDeposits: () => Promise<void>;
}

const BKASH_NUMBER = '01884441078';
const NAGAD_NUMBER = '01926108227';

export default function DepositPanel({
  user,
  playerToken,
  deposits,
  onAuthSuccess,
  onDepositSubmitted,
  onRefreshDeposits,
}: DepositPanelProps) {
  const [copiedMethod, setCopiedMethod] = useState<'bkash' | 'nagad' | null>(null);
  const [method, setMethod] = useState<'bkash' | 'nagad'>('bkash');
  const [senderNumber, setSenderNumber] = useState(user?.phone || '');
  const [amount, setAmount] = useState('1000');
  const [trxId, setTrxId] = useState('');
  const [submitMsg, setSubmitMsg] = useState('');
  const [submitErr, setSubmitErr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Inline auth state for guests
  const [authMode, setAuthMode] = useState<'register' | 'login'>('register');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [authErr, setAuthErr] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const handleCopy = async (m: 'bkash' | 'nagad', num: string) => {
    setMethod(m);
    try {
      await navigator.clipboard.writeText(num);
      setCopiedMethod(m);
      setTimeout(() => setCopiedMethod(null), 1800);
    } catch {
      setCopiedMethod(m);
      setTimeout(() => setCopiedMethod(null), 1800);
    }
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr('');
    setAuthBusy(true);
    try {
      if (authMode === 'register') {
        const res = await apiRequest<{ token: string; user: UserProfile; deposits: DepositItem[] }>(
          '/api/auth/register',
          {
            method: 'POST',
            body: JSON.stringify({ username, phone, password }),
          }
        );
        setSenderNumber(res.user.phone);
        onAuthSuccess(res.token, res.user, res.deposits);
      } else {
        const res = await apiRequest<{ token: string; user: UserProfile; deposits: DepositItem[] }>(
          '/api/auth/login',
          {
            method: 'POST',
            body: JSON.stringify({ identifier, password }),
          }
        );
        setSenderNumber(res.user.phone);
        onAuthSuccess(res.token, res.user, res.deposits);
      }
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSubmitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!playerToken) return;
    setSubmitErr('');
    setSubmitMsg('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ deposit: DepositItem }>(
        '/api/deposits',
        {
          method: 'POST',
          body: JSON.stringify({
            method,
            senderNumber: senderNumber.trim(),
            amount: Number(amount),
            trxId: trxId.trim(),
          }),
        },
        playerToken
      );
      onDepositSubmitted(res.deposit);
      setTrxId('');
      setSubmitMsg(
        `Transaction ID ${res.deposit.trxId} submitted for ৳${formatBDT(res.deposit.amount)}. Waiting for admin verification.`
      );
    } catch (err) {
      setSubmitErr(err instanceof Error ? err.message : 'Failed to submit deposit');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshDeposits();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Step 1: Send Money Numbers */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div
          className={`rounded-[14px] p-5 border transition-colors bg-[#131a26] ${
            method === 'bkash' ? 'border-[#E2136E]' : 'border-white/8'
          }`}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-[#f472b6]">bKash · Personal (Send Money)</div>
              <div className="text-2xl font-extrabold font-mono-tabular text-slate-100 mt-1 tracking-tight">
                {BKASH_NUMBER}
              </div>
              <p className="text-xs text-slate-400 mt-2">
                Open bKash App → Send Money → Enter {BKASH_NUMBER} → Confirm &amp; copy TrxID.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('bkash', BKASH_NUMBER)}
              className="min-h-[38px] px-3.5 py-2 rounded-[8px] bg-[#E2136E] hover:bg-[#c81061] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              {copiedMethod === 'bkash' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedMethod === 'bkash' ? 'Copied' : 'Copy Number'}
            </button>
          </div>
        </div>

        <div
          className={`rounded-[14px] p-5 border transition-colors bg-[#131a26] ${
            method === 'nagad' ? 'border-[#F26522]' : 'border-white/8'
          }`}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-[#fb923c]">Nagad · Personal (Send Money)</div>
              <div className="text-2xl font-extrabold font-mono-tabular text-slate-100 mt-1 tracking-tight">
                {NAGAD_NUMBER}
              </div>
              <p className="text-xs text-slate-400 mt-2">
                Open Nagad App → Send Money → Enter {NAGAD_NUMBER} → Confirm &amp; copy TrxID.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('nagad', NAGAD_NUMBER)}
              className="min-h-[38px] px-3.5 py-2 rounded-[8px] bg-[#F26522] hover:bg-[#da5719] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              {copiedMethod === 'nagad' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedMethod === 'nagad' ? 'Copied' : 'Copy Number'}
            </button>
          </div>
        </div>
      </section>

      {/* Step 2: Transaction ID Verification Box */}
      <section className="grid grid-cols-1 lg:grid-cols-[420px_1fr] gap-5 items-start">
        <div className="bg-[#131a26] border border-white/8 rounded-[14px] p-5">
          {!user ? (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-100">
                  {authMode === 'register' ? 'Create Account to Deposit' : 'Sign In to BD Bet'}
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Sign in or create a quick player account so verified bKash/Nagad credits are added to your balance.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-1.5 bg-[#0e141f] border border-white/8 rounded-[8px] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setAuthErr('');
                  }}
                  className={`min-h-[36px] rounded-[6px] text-xs font-semibold ${
                    authMode === 'register' ? 'bg-[#1a2333] text-slate-100' : 'text-slate-400'
                  }`}
                >
                  Create Account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setAuthErr('');
                  }}
                  className={`min-h-[36px] rounded-[6px] text-xs font-semibold ${
                    authMode === 'login' ? 'bg-[#1a2333] text-slate-100' : 'text-slate-400'
                  }`}
                >
                  Sign In
                </button>
              </div>

              <form onSubmit={handleAuth} className="flex flex-col gap-3">
                {authMode === 'register' ? (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="reg-username" className="text-xs font-semibold text-slate-400">
                        Username
                      </label>
                      <input
                        id="reg-username"
                        type="text"
                        required
                        placeholder="e.g. rafi_bd"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="reg-phone" className="text-xs font-semibold text-slate-400">
                        Mobile Number (11 digits)
                      </label>
                      <input
                        id="reg-phone"
                        type="tel"
                        required
                        placeholder="01XXXXXXXXX"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm font-mono-tabular text-slate-100 outline-none focus:border-emerald-500"
                      />
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="login-id" className="text-xs font-semibold text-slate-400">
                      Username or Mobile Number
                    </label>
                    <input
                      id="login-id"
                      type="text"
                      required
                      placeholder="Username or 01XXXXXXXXX"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-emerald-500"
                    />
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="auth-password" className="text-xs font-semibold text-slate-400">
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    placeholder="At least 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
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
                  disabled={authBusy}
                  className="min-h-[46px] rounded-[10px] bg-emerald-500 hover:bg-emerald-600 text-emerald-950 font-bold text-sm transition-colors disabled:opacity-50"
                >
                  {authBusy
                    ? 'Please wait...'
                    : authMode === 'register'
                    ? 'Create Account & Continue'
                    : 'Sign In & Continue'}
                </button>
              </form>
            </div>
          ) : (
            <form onSubmit={handleSubmitDeposit} className="flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-100">Submit Transaction ID</h2>
                <p className="text-xs text-slate-400 mt-1">
                  Account: <span className="text-slate-200 font-semibold">{user.username}</span> ({user.id}) · Balance:{' '}
                  <span className="font-mono-tabular text-emerald-400">৳{formatBDT(user.balance)}</span>
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-slate-400">Payment Method</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMethod('bkash')}
                    className={`min-h-[42px] rounded-[8px] border text-sm font-bold transition-colors ${
                      method === 'bkash'
                        ? 'bg-[#E2136E]/15 border-[#E2136E] text-[#f472b6]'
                        : 'bg-[#0e141f] border-white/8 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    bKash · {BKASH_NUMBER}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMethod('nagad')}
                    className={`min-h-[42px] rounded-[8px] border text-sm font-bold transition-colors ${
                      method === 'nagad'
                        ? 'bg-[#F26522]/15 border-[#F26522] text-[#fb923c]'
                        : 'bg-[#0e141f] border-white/8 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Nagad · {NAGAD_NUMBER}
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="dep-sender" className="text-xs font-semibold text-slate-400">
                  Your Sender Number (Used for Send Money)
                </label>
                <input
                  id="dep-sender"
                  type="tel"
                  required
                  placeholder="01XXXXXXXXX"
                  value={senderNumber}
                  onChange={(e) => setSenderNumber(e.target.value)}
                  className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm font-mono-tabular text-slate-100 outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="dep-amount" className="text-xs font-semibold text-slate-400">
                  Amount Sent (Min ৳1,000 BDT)
                </label>
                <input
                  id="dep-amount"
                  type="number"
                  min="1000"
                  max="500000"
                  step="1"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm font-mono-tabular text-slate-100 outline-none focus:border-emerald-500"
                />
                <div className="grid grid-cols-4 gap-1.5 mt-1">
                  {[1000, 2000, 5000, 10000].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setAmount(String(v))}
                      className="min-h-[32px] rounded bg-[#1a2333] border border-white/8 text-xs font-mono-tabular font-semibold text-slate-300 hover:text-white"
                    >
                      ৳{v}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="dep-trxid" className="text-xs font-semibold text-slate-400">
                  Transaction ID (TrxID)
                </label>
                <input
                  id="dep-trxid"
                  type="text"
                  required
                  placeholder="e.g. 9K7A2M4P1Q"
                  value={trxId}
                  onChange={(e) => setTrxId(e.target.value.toUpperCase())}
                  className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm font-mono-tabular uppercase text-slate-100 outline-none focus:border-emerald-500"
                />
              </div>

              {submitErr && (
                <div className="text-xs font-medium text-red-400" role="alert">
                  {submitErr}
                </div>
              )}
              {submitMsg && (
                <div className="p-3 rounded-[8px] bg-emerald-500/15 border border-emerald-500/40 text-xs font-medium text-emerald-300">
                  {submitMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] px-5 py-3 rounded-[10px] bg-emerald-500 hover:bg-emerald-600 text-emerald-950 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                {submitting ? 'Submitting...' : 'Submit Transaction ID'}
              </button>
            </form>
          )}
        </div>

        {/* My Deposit Requests Table */}
        <div className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-100">Deposit Verification Status</h3>
              <p className="text-xs text-slate-400">
                Once the admin verifies your Transaction ID, your BDT balance updates automatically.
              </p>
            </div>
            {user && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="min-h-[36px] px-3 py-1.5 rounded-[8px] bg-[#1a2333] border border-white/8 text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
          </div>

          {!user ? (
            <div className="py-12 text-center text-sm text-slate-500 border border-dashed border-white/10 rounded-[10px]">
              Sign in or create an account to view your bKash/Nagad deposit requests.
            </div>
          ) : deposits.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 border border-dashed border-white/10 rounded-[10px]">
              No deposit requests submitted yet. Send money to bKash or Nagad and enter your TrxID on the left.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-white/8 text-xs text-slate-400">
                    <th className="py-2.5 pr-3 font-semibold">Method</th>
                    <th className="py-2.5 pr-3 font-semibold">TrxID</th>
                    <th className="py-2.5 pr-3 font-semibold">Sender</th>
                    <th className="py-2.5 pr-3 font-semibold">Amount</th>
                    <th className="py-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {deposits.map((d) => (
                    <tr key={d.id} className="border-b border-white/5 last:border-0">
                      <td className="py-3 pr-3 font-semibold text-slate-200">
                        {d.method === 'bkash' ? 'bKash' : 'Nagad'}
                      </td>
                      <td className="py-3 pr-3 font-mono-tabular text-slate-200">{d.trxId}</td>
                      <td className="py-3 pr-3 font-mono-tabular text-slate-400">{d.senderNumber}</td>
                      <td className="py-3 pr-3 font-mono-tabular font-semibold text-slate-100">
                        ৳{formatBDT(d.amount)}
                      </td>
                      <td className="py-3">
                        <span
                          className={`text-xs font-semibold ${
                            d.status === 'approved'
                              ? 'text-emerald-400'
                              : d.status === 'rejected'
                              ? 'text-red-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {d.status === 'approved'
                            ? 'Verified & Credited'
                            : d.status === 'rejected'
                            ? `Rejected${d.note ? ` · ${d.note}` : ''}`
                            : 'Pending Verification'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
