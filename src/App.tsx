import React, { Suspense, lazy, useCallback, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import CrashGame from './components/CrashGame';
import {
  apiRequest,
  formatBDT,
  type DepositItem,
  type NavView,
  type UserProfile,
  type WalletMode,
} from './types';

const AdminPanel = lazy(() => import('./components/AdminPanel'));
const ChatWidget = lazy(() => import('./components/ChatWidget'));
const DepositPanel = lazy(() => import('./components/DepositPanel'));

const INITIAL_DEMO_BALANCE = 5000;
const DEMO_STORAGE_KEY = 'bdbet_demo_balance_5k';

function viewFromPath(pathname: string): NavView {
  if (pathname === '/deposit') return 'deposit';
  if (pathname === '/admin') return 'admin';
  return 'games';
}

export default function App() {
  const [navView, setNavViewState] = useState<NavView>(() => viewFromPath(window.location.pathname));
  const [muted, setMuted] = useState(false);

  const setNavView = useCallback((view: NavView) => {
    setNavViewState(view);
    const targetPath = view === 'games' ? '/' : `/${view}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
  }, []);

  React.useEffect(() => {
    const onPopState = () => {
      setNavViewState(viewFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Player account & token held in memory (never localStorage)
  const [playerToken, setPlayerToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [deposits, setDeposits] = useState<DepositItem[]>([]);

  // Admin token held in memory
  const [adminToken, setAdminToken] = useState<string | null>(null);

  // Demo wallet state (fixed 5,000 BDT, no reset/top-up button)
  const [walletMode, setWalletMode] = useState<WalletMode>('demo');
  const [demoBalance, setDemoBalance] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem(DEMO_STORAGE_KEY);
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 0) return parsed;
      }
    } catch {
      // Ignore storage errors
    }
    return INITIAL_DEMO_BALANCE;
  });

  React.useEffect(() => {
    try {
      window.localStorage.setItem(DEMO_STORAGE_KEY, String(demoBalance));
    } catch {
      // Ignore storage errors
    }
  }, [demoBalance]);

  const activeBalance = walletMode === 'real' && user ? user.balance : demoBalance;

  const handleAuthSuccess = (token: string, profile: UserProfile, userDeposits: DepositItem[]) => {
    setPlayerToken(token);
    setUser(profile);
    setDeposits(userDeposits);
    setWalletMode('real');
  };

  const handleSignOut = () => {
    setPlayerToken(null);
    setUser(null);
    setDeposits([]);
    setWalletMode('demo');
  };

  const handleDepositSubmitted = (deposit: DepositItem) => {
    setDeposits((prev) => [deposit, ...prev]);
  };

  const refreshPlayerSession = useCallback(async () => {
    if (!playerToken) return;
    try {
      const res = await apiRequest<{ user: UserProfile; deposits: DepositItem[] }>(
        '/api/auth/me',
        {},
        playerToken
      );
      setUser(res.user);
      setDeposits(res.deposits);
    } catch {
      // Keep current state if refresh fails transiently
    }
  }, [playerToken]);

  const handleDemoBet = (amount: number) => {
    setDemoBalance((b) => Math.round((b - amount) * 100) / 100);
  };

  const handleDemoPayout = (amount: number) => {
    setDemoBalance((b) => Math.round((b + amount) * 100) / 100);
  };

  return (
    <div className="min-h-screen bg-[#0b0f17] text-slate-100 flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-[#0b0f17]/95 backdrop-blur border-b border-white/8">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setNavView('games')}
            className="text-lg font-extrabold tracking-tight text-slate-100 whitespace-nowrap shrink-0 text-left"
          >
            BD Bet
          </button>

          <nav className="flex items-center gap-5 sm:gap-7 text-sm font-semibold" aria-label="Primary navigation">
            <button
              type="button"
              onClick={() => setNavView('games')}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                navView === 'games'
                  ? 'text-slate-100 underline underline-offset-8 decoration-emerald-500'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Crash Flight
            </button>
            <button
              type="button"
              onClick={() => {
                setNavView('deposit');
                void refreshPlayerSession();
              }}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                navView === 'deposit'
                  ? 'text-slate-100 underline underline-offset-8 decoration-emerald-500'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Deposit
            </button>
            <button
              type="button"
              onClick={() => setNavView('admin')}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                navView === 'admin'
                  ? 'text-slate-100 underline underline-offset-8 decoration-emerald-500'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Admin
            </button>
          </nav>

          <button
            type="button"
            onClick={() => {
              setNavView('deposit');
              void refreshPlayerSession();
            }}
            className="min-h-[38px] px-4 py-2 rounded-[8px] bg-emerald-500 hover:bg-emerald-600 text-emerald-950 text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 font-mono-tabular transition-colors"
          >
            {user ? `Deposit · ৳${formatBDT(user.balance)}` : 'Deposit / Sign In'}
          </button>
        </div>
      </header>

      <main className="max-w-[1200px] w-full mx-auto px-4 sm:px-6 py-6 flex flex-col gap-5 flex-1">
        {navView === 'games' && (
          <>
            {/* Workspace Toolbar: Wallet Mode Switcher & Sound */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 p-1 bg-[#131a26] border border-white/8 rounded-[10px] self-start">
                <button
                  type="button"
                  onClick={() => setWalletMode('demo')}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-[7px] text-xs font-semibold whitespace-nowrap ${
                    walletMode === 'demo' ? 'bg-[#1a2333] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Demo · ৳{formatBDT(demoBalance)}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!user) {
                      setNavView('deposit');
                      return;
                    }
                    setWalletMode('real');
                    void refreshPlayerSession();
                  }}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-[7px] text-xs font-semibold whitespace-nowrap ${
                    walletMode === 'real' && user
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {user ? `Real · ৳${formatBDT(user.balance)}` : 'Real Wallet (Sign In)'}
                </button>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {walletMode === 'real' && user && (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="min-h-[38px] px-3.5 py-2 rounded-[8px] bg-[#1a2333] border border-white/8 text-xs font-semibold text-slate-400 hover:text-white whitespace-nowrap"
                  >
                    Sign Out ({user.username})
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? 'Unmute sound' : 'Mute sound'}
                  className="min-h-[38px] px-3 py-2 rounded-[8px] bg-[#131a26] border border-white/8 text-slate-300 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold"
                >
                  {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  <span>{muted ? 'Muted' : 'Sound'}</span>
                </button>
              </div>
            </div>

            {/* Crash-Only Flight Game */}
            <CrashGame
              walletMode={walletMode}
              balance={activeBalance}
              playerToken={playerToken}
              muted={muted}
              onDemoBet={handleDemoBet}
              onDemoPayout={handleDemoPayout}
              onUserUpdate={setUser}
              onGoDeposit={() => setNavView('deposit')}
            />
          </>
        )}

        {navView === 'deposit' && (
          <Suspense
            fallback={
              <div className="py-12 text-center text-sm text-slate-400">Loading deposit page...</div>
            }
          >
            <DepositPanel
              user={user}
              playerToken={playerToken}
              deposits={deposits}
              onAuthSuccess={handleAuthSuccess}
              onDepositSubmitted={handleDepositSubmitted}
              onRefreshDeposits={refreshPlayerSession}
            />
          </Suspense>
        )}

        {navView === 'admin' && (
          <Suspense
            fallback={
              <div className="py-12 text-center text-sm text-slate-400">Loading admin console...</div>
            }
          >
            <AdminPanel
              adminToken={adminToken}
              onAdminTokenChange={setAdminToken}
              onRefreshPlayerSession={refreshPlayerSession}
            />
          </Suspense>
        )}
      </main>

      <Suspense fallback={null}>
        <ChatWidget
          user={user}
          playerToken={playerToken}
          adminToken={adminToken}
          onGoDeposit={() => setNavView('deposit')}
        />
      </Suspense>
    </div>
  );
}
