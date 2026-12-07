import React, { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Check, Copy, RefreshCw, Send } from 'lucide-react';
import { formatBDT, type DepositItem, type UserProfile, type WithdrawItem } from '../types';
import {
  loginPlayer,
  registerPlayer,
  submitDepositRequest,
  submitWithdrawalRequest,
} from '../utils/backendClient';

interface AccountPanelProps {
  user: UserProfile | null;
  playerToken: string | null;
  deposits: DepositItem[];
  withdrawals: WithdrawItem[];
  walletTab: 'deposit' | 'withdraw';
  onWalletTabChange: (tab: 'deposit' | 'withdraw') => void;
  onAuthSuccess: (
    token: string,
    user: UserProfile,
    deposits: DepositItem[],
    withdrawals: WithdrawItem[]
  ) => void;
  onDepositSubmitted: (deposit: DepositItem) => void;
  onWithdrawalSubmitted: (withdrawal: WithdrawItem, updatedUser: UserProfile) => void;
  onRefreshSession: () => Promise<void>;
  onSignOut: () => void;
}

const BKASH_NUMBER = '01884441078';
const NAGAD_NUMBER = '01926108227';

export default function AccountPanel({
  user,
  playerToken,
  deposits,
  withdrawals,
  walletTab,
  onWalletTabChange,
  onAuthSuccess,
  onDepositSubmitted,
  onWithdrawalSubmitted,
  onRefreshSession,
  onSignOut,
}: AccountPanelProps) {
  // Auth state (shown exclusively when logged out)
  const [authMode, setAuthMode] = useState<'register' | 'login'>('register');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [authErr, setAuthErr] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Deposit state
  const [copiedMethod, setCopiedMethod] = useState<'bkash' | 'nagad' | null>(null);
  const [depMethod, setDepMethod] = useState<'bkash' | 'nagad'>('bkash');
  const [senderNumber, setSenderNumber] = useState(user?.phone || '');
  const [depAmount, setDepAmount] = useState('1000');
  const [trxId, setTrxId] = useState('');
  const [depMsg, setDepMsg] = useState('');
  const [depErr, setDepErr] = useState('');
  const [depBusy, setDepBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Withdraw state (ONLY bKash/Nagad, number, and amount)
  const [wdMethod, setWdMethod] = useState<'bkash' | 'nagad'>('bkash');
  const [wdNumber, setWdNumber] = useState(user?.phone || '');
  const [wdAmount, setWdAmount] = useState('500');
  const [wdMsg, setWdMsg] = useState('');
  const [wdErr, setWdErr] = useState('');
  const [wdBusy, setWdBusy] = useState(false);

  const handleCopy = async (m: 'bkash' | 'nagad', num: string) => {
    setDepMethod(m);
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
      const res =
        authMode === 'register'
          ? await registerPlayer(username, phone, password)
          : await loginPlayer(identifier, password);
      setSenderNumber(res.user.phone);
      setWdNumber(res.user.phone);
      setPassword('');
      onAuthSuccess(res.token, res.user, res.deposits, res.withdrawals);
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSubmitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!playerToken) return;
    setDepErr('');
    setDepMsg('');
    setDepBusy(true);
    try {
      const res = await submitDepositRequest(playerToken, {
        method: depMethod,
        senderNumber: senderNumber.trim(),
        amount: Number(depAmount),
        trxId: trxId.trim(),
      });
      onDepositSubmitted(res.deposit);
      setTrxId('');
      setDepMsg(
        `Transaction ID ${res.deposit.trxId} submitted for ৳${formatBDT(res.deposit.amount)}.`
      );
    } catch (err) {
      setDepErr(err instanceof Error ? err.message : 'Failed to submit deposit');
    } finally {
      setDepBusy(false);
    }
  };

  const handleSubmitWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!playerToken) return;
    setWdErr('');
    setWdMsg('');
    setWdBusy(true);
    try {
      const res = await submitWithdrawalRequest(playerToken, {
        method: wdMethod,
        accountNumber: wdNumber.trim(),
        amount: Number(wdAmount),
      });
      onWithdrawalSubmitted(res.withdrawal, res.user);
      setWdMsg(
        `Withdraw request for ৳${formatBDT(res.withdrawal.amount)} to ${
          res.withdrawal.method === 'bkash' ? 'bKash' : 'Nagad'
        } (${res.withdrawal.accountNumber}) submitted.`
      );
    } catch (err) {
      setWdErr(err instanceof Error ? err.message : 'Failed to submit withdrawal');
    } finally {
      setWdBusy(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshSession();
    } finally {
      setRefreshing(false);
    }
  };

  // Logged-out view: ONLY Create Account / Sign In
  if (!user) {
    return (
      <div className="max-w-md w-full mx-auto bg-[#131a26] border border-white/8 rounded-[14px] p-6 flex flex-col gap-5">
        <div>
          <h1 className="text-xl font-bold text-slate-100">
            {authMode === 'register' ? 'Create Account' : 'Sign In to BD Bet'}
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Create an account or sign in to access Deposit and Withdraw options.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1.5 bg-[#0e141f] border border-white/8 rounded-[8px] p-1">
          <button
            type="button"
            onClick={() => {
              setAuthMode('register');
              setAuthErr('');
            }}
            className={`min-h-[38px] rounded-[6px] text-xs font-semibold transition-colors ${
              authMode === 'register' ? 'bg-[#1a2333] text-slate-100' : 'text-slate-400 hover:text-slate-200'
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
            className={`min-h-[38px] rounded-[6px] text-xs font-semibold transition-colors ${
              authMode === 'login' ? 'bg-[#1a2333] text-slate-100' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign In
          </button>
        </div>

        <form onSubmit={handleAuth} className="flex flex-col gap-3.5">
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
    );
  }

  // Logged-in view: Account bar + Deposit / Withdraw tabs
  return (
    <div className="flex flex-col gap-6">
      {/* Account Summary & Wallet Tab Switcher */}
      <div className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2.5 text-sm">
            <span className="font-bold text-slate-100">{user.username}</span>
            <span className="text-slate-500">·</span>
            <span className="font-mono-tabular text-xs text-slate-400">{user.phone}</span>
          </div>
          <div className="text-xs text-slate-400">
            Real Wallet Balance:{' '}
            <strong className="text-base font-mono-tabular text-emerald-400">
              ৳{formatBDT(user.balance)}
            </strong>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="inline-flex items-center gap-1 p-1 bg-[#0e141f] border border-white/8 rounded-[10px]">
            <button
              type="button"
              onClick={() => onWalletTabChange('deposit')}
              className={`min-h-[36px] px-4 py-1.5 rounded-[7px] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap ${
                walletTab === 'deposit'
                  ? 'bg-emerald-500 text-emerald-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ArrowDownLeft className="w-3.5 h-3.5" />
              Deposit
            </button>
            <button
              type="button"
              onClick={() => onWalletTabChange('withdraw')}
              className={`min-h-[36px] px-4 py-1.5 rounded-[7px] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap ${
                walletTab === 'withdraw'
                  ? 'bg-emerald-500 text-emerald-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              Withdraw
            </button>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[38px] px-3.5 py-2 rounded-[8px] bg-[#1a2333] border border-white/8 text-xs font-semibold text-slate-400 hover:text-white whitespace-nowrap"
          >
            Sign Out
          </button>
        </div>
      </div>

      {walletTab === 'deposit' ? (
        <>
          {/* bKash & Nagad Send Money Numbers */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div
              className={`rounded-[14px] p-5 border transition-colors bg-[#131a26] ${
                depMethod === 'bkash' ? 'border-[#E2136E]' : 'border-white/8'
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
                  onClick={() => void handleCopy('bkash', BKASH_NUMBER)}
                  className="min-h-[38px] px-3.5 py-2 rounded-[8px] bg-[#E2136E] hover:bg-[#c81061] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                >
                  {copiedMethod === 'bkash' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedMethod === 'bkash' ? 'Copied' : 'Copy Number'}
                </button>
              </div>
            </div>

            <div
              className={`rounded-[14px] p-5 border transition-colors bg-[#131a26] ${
                depMethod === 'nagad' ? 'border-[#F26522]' : 'border-white/8'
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
                  onClick={() => void handleCopy('nagad', NAGAD_NUMBER)}
                  className="min-h-[38px] px-3.5 py-2 rounded-[8px] bg-[#F26522] hover:bg-[#da5719] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                >
                  {copiedMethod === 'nagad' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedMethod === 'nagad' ? 'Copied' : 'Copy Number'}
                </button>
              </div>
            </div>
          </section>

          {/* Transaction ID Paste Box & Deposit Status */}
          <section className="grid grid-cols-1 lg:grid-cols-[420px_1fr] gap-5 items-start">
            <form
              onSubmit={handleSubmitDeposit}
              className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col gap-4"
            >
              <div>
                <h2 className="text-lg font-bold text-slate-100">Submit Transaction ID</h2>
                <p className="text-xs text-slate-400 mt-1">
                  Paste your bKash or Nagad TrxID below after sending money.
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-slate-400">Payment Method</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDepMethod('bkash')}
                    className={`min-h-[42px] rounded-[8px] border text-sm font-bold transition-colors ${
                      depMethod === 'bkash'
                        ? 'bg-[#E2136E]/15 border-[#E2136E] text-[#f472b6]'
                        : 'bg-[#0e141f] border-white/8 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    bKash · {BKASH_NUMBER}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepMethod('nagad')}
                    className={`min-h-[42px] rounded-[8px] border text-sm font-bold transition-colors ${
                      depMethod === 'nagad'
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
                  Your Sender Number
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
                  value={depAmount}
                  onChange={(e) => setDepAmount(e.target.value)}
                  className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm font-mono-tabular text-slate-100 outline-none focus:border-emerald-500"
                />
                <div className="grid grid-cols-4 gap-1.5 mt-1">
                  {[1000, 2000, 5000, 10000].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setDepAmount(String(v))}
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
                  placeholder="Paste TrxID (e.g. 9K7A2M4P1Q)"
                  value={trxId}
                  onChange={(e) => setTrxId(e.target.value.toUpperCase())}
                  className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm font-mono-tabular uppercase text-slate-100 outline-none focus:border-emerald-500"
                />
              </div>

              {depErr && (
                <div className="text-xs font-medium text-red-400" role="alert">
                  {depErr}
                </div>
              )}
              {depMsg && (
                <div className="p-3 rounded-[8px] bg-emerald-500/15 border border-emerald-500/40 text-xs font-medium text-emerald-300">
                  {depMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={depBusy}
                className="min-h-[48px] px-5 py-3 rounded-[10px] bg-emerald-500 hover:bg-emerald-600 text-emerald-950 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                {depBusy ? 'Submitting...' : 'Submit Transaction ID'}
              </button>
            </form>

            <div className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-100">Deposit History</h3>
                  <p className="text-xs text-slate-400">Your submitted bKash and Nagad deposit requests.</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRefresh()}
                  disabled={refreshing}
                  className="min-h-[36px] px-3 py-1.5 rounded-[8px] bg-[#1a2333] border border-white/8 text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {deposits.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500 border border-dashed border-white/10 rounded-[10px]">
                  No deposit requests submitted yet.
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
                                ? 'Credited'
                                : d.status === 'rejected'
                                ? 'Rejected'
                                : 'Pending'}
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
        </>
      ) : (
        /* Withdraw tab: ONLY bKash / Nagad, Mobile Number, and Amount */
        <section className="grid grid-cols-1 lg:grid-cols-[420px_1fr] gap-5 items-start">
          <form
            onSubmit={handleSubmitWithdraw}
            className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col gap-4"
          >
            <div>
              <h2 className="text-lg font-bold text-slate-100">Withdraw Funds</h2>
              <p className="text-xs text-slate-400 mt-1">
                Available Balance: <span className="font-mono-tabular text-emerald-400">৳{formatBDT(user.balance)}</span>
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-slate-400">Method</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setWdMethod('bkash')}
                  className={`min-h-[42px] rounded-[8px] border text-sm font-bold transition-colors ${
                    wdMethod === 'bkash'
                      ? 'bg-[#E2136E]/15 border-[#E2136E] text-[#f472b6]'
                      : 'bg-[#0e141f] border-white/8 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  bKash
                </button>
                <button
                  type="button"
                  onClick={() => setWdMethod('nagad')}
                  className={`min-h-[42px] rounded-[8px] border text-sm font-bold transition-colors ${
                    wdMethod === 'nagad'
                      ? 'bg-[#F26522]/15 border-[#F26522] text-[#fb923c]'
                      : 'bg-[#0e141f] border-white/8 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Nagad
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="wd-number" className="text-xs font-semibold text-slate-400">
                Mobile Number
              </label>
              <input
                id="wd-number"
                type="tel"
                required
                placeholder="01XXXXXXXXX"
                value={wdNumber}
                onChange={(e) => setWdNumber(e.target.value)}
                className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm font-mono-tabular text-slate-100 outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="wd-amount" className="text-xs font-semibold text-slate-400">
                Amount (BDT ৳)
              </label>
              <input
                id="wd-amount"
                type="number"
                min="100"
                step="1"
                required
                value={wdAmount}
                onChange={(e) => setWdAmount(e.target.value)}
                className="bg-[#0e141f] border border-white/8 rounded-[7px] px-3 py-2.5 text-sm font-mono-tabular text-slate-100 outline-none focus:border-emerald-500"
              />
            </div>

            {wdErr && (
              <div className="text-xs font-medium text-red-400" role="alert">
                {wdErr}
              </div>
            )}
            {wdMsg && (
              <div className="p-3 rounded-[8px] bg-emerald-500/15 border border-emerald-500/40 text-xs font-medium text-emerald-300">
                {wdMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={wdBusy}
              className="min-h-[48px] px-5 py-3 rounded-[10px] bg-emerald-500 hover:bg-emerald-600 text-emerald-950 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <ArrowUpRight className="w-4 h-4" />
              {wdBusy ? 'Submitting...' : 'Submit Withdraw'}
            </button>
          </form>

          <div className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-100">Withdraw History</h3>
                <p className="text-xs text-slate-400">Your recent bKash and Nagad withdrawal requests.</p>
              </div>
              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={refreshing}
                className="min-h-[36px] px-3 py-1.5 rounded-[8px] bg-[#1a2333] border border-white/8 text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {withdrawals.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500 border border-dashed border-white/10 rounded-[10px]">
                No withdrawal requests submitted yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-white/8 text-xs text-slate-400">
                      <th className="py-2.5 pr-3 font-semibold">Method</th>
                      <th className="py-2.5 pr-3 font-semibold">Number</th>
                      <th className="py-2.5 pr-3 font-semibold">Amount</th>
                      <th className="py-2.5 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {withdrawals.map((w) => (
                      <tr key={w.id} className="border-b border-white/5 last:border-0">
                        <td className="py-3 pr-3 font-semibold text-slate-200">
                          {w.method === 'bkash' ? 'bKash' : 'Nagad'}
                        </td>
                        <td className="py-3 pr-3 font-mono-tabular text-slate-400">{w.accountNumber}</td>
                        <td className="py-3 pr-3 font-mono-tabular font-semibold text-slate-100">
                          ৳{formatBDT(w.amount)}
                        </td>
                        <td className="py-3">
                          <span
                            className={`text-xs font-semibold ${
                              w.status === 'completed'
                                ? 'text-emerald-400'
                                : w.status === 'rejected'
                                ? 'text-red-400'
                                : 'text-amber-400'
                            }`}
                          >
                            {w.status === 'completed'
                              ? 'Completed'
                              : w.status === 'rejected'
                              ? 'Rejected'
                              : 'Pending'}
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
      )}
    </div>
  );
}
