import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, formatBDT, type UserProfile, type WalletMode } from '../types';
import { playClickSound, playLossSound, playWinSound } from '../utils/sound';

interface CrashGameProps {
  walletMode: WalletMode;
  balance: number;
  playerToken: string | null;
  muted: boolean;
  onDemoBet: (amount: number) => void;
  onDemoPayout: (amount: number) => void;
  onUserUpdate: (user: UserProfile) => void;
  onGoDeposit: () => void;
}

type CrashPhase = 'IDLE' | 'RUNNING' | 'CASHED_OUT' | 'CRASHED';

interface CrashPointItem {
  t: number;
  m: number;
}

interface StarItem {
  x: number;
  y: number;
  r: number;
  alpha: number;
}

interface CloudItem {
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
  alpha: number;
}

const HOUSE_RTP = 2.00; // -100% platform margin (200% RTP, uniform across Demo & Real)

function createStars(): StarItem[] {
  const stars: StarItem[] = [];
  for (let i = 0; i < 42; i++) {
    stars.push({
      x: Math.random(),
      y: Math.random() * 0.78,
      r: 0.8 + Math.random() * 1.4,
      alpha: 0.25 + Math.random() * 0.6,
    });
  }
  return stars;
}

function createClouds(): CloudItem[] {
  const clouds: CloudItem[] = [];
  for (let i = 0; i < 6; i++) {
    clouds.push({
      x: i / 6 + Math.random() * 0.12,
      y: 0.35 + Math.random() * 0.45,
      w: 70 + Math.random() * 80,
      h: 22 + Math.random() * 18,
      speed: 0.03 + Math.random() * 0.04,
      alpha: 0.06 + Math.random() * 0.08,
    });
  }
  return clouds;
}

function drawAirplane(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number,
  crashed: boolean,
  cashedOut: boolean,
  timeSec: number
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);

  if (!crashed) {
    // Animated jet exhaust flame
    const flicker = 12 + Math.sin(timeSec * 38) * 4;
    const exhaustGrad = ctx.createLinearGradient(-16, 0, -16 - flicker, 0);
    exhaustGrad.addColorStop(0, cashedOut ? 'rgba(16, 185, 129, 0.95)' : 'rgba(251, 191, 36, 0.95)');
    exhaustGrad.addColorStop(0.5, cashedOut ? 'rgba(52, 211, 153, 0.55)' : 'rgba(249, 115, 22, 0.65)');
    exhaustGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
    ctx.beginPath();
    ctx.moveTo(-14, -4);
    ctx.lineTo(-16 - flicker, 0);
    ctx.lineTo(-14, 4);
    ctx.closePath();
    ctx.fillStyle = exhaustGrad;
    ctx.fill();
  }

  // Main fuselage
  ctx.beginPath();
  ctx.moveTo(22, 0); // Nose cone
  ctx.quadraticCurveTo(10, -7, -14, -5);
  ctx.lineTo(-18, -11); // Tail fin top
  ctx.lineTo(-22, -11);
  ctx.lineTo(-17, -2);
  ctx.lineTo(-18, 4);
  ctx.lineTo(8, 5);
  ctx.quadraticCurveTo(18, 4, 22, 0);
  ctx.closePath();
  ctx.fillStyle = crashed ? '#ef4444' : cashedOut ? '#34d399' : '#f8fafc';
  ctx.fill();

  // Wing
  ctx.beginPath();
  ctx.moveTo(5, 1);
  ctx.lineTo(-7, 13);
  ctx.lineTo(-12, 13);
  ctx.lineTo(-4, 1);
  ctx.closePath();
  ctx.fillStyle = crashed ? '#b91c1c' : cashedOut ? '#10b981' : '#cbd5e1';
  ctx.fill();

  // Cockpit window
  ctx.beginPath();
  ctx.ellipse(9, -1.5, 4.5, 2, 0.15, 0, Math.PI * 2);
  ctx.fillStyle = crashed ? '#fecaca' : '#38bdf8';
  ctx.fill();

  ctx.restore();
}

export default function CrashGame({
  walletMode,
  balance,
  playerToken,
  muted,
  onDemoBet,
  onDemoPayout,
  onUserUpdate,
  onGoDeposit,
}: CrashGameProps) {
  const [betInput, setBetInput] = useState('50');
  const [autoCashInput, setAutoCashInput] = useState('');
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<CrashPhase>('IDLE');
  const [currentMult, setCurrentMult] = useState(1.0);
  const [statusText, setStatusText] = useState('Flight ready on runway');
  const [history, setHistory] = useState<number[]>([]);
  const [activeBet, setActiveBet] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const pollRef = useRef<number | null>(null);
  const pointsRef = useRef<CrashPointItem[]>([]);
  const elapsedRef = useRef(0);
  const currentMultRef = useRef(1.0);
  const phaseRef = useRef<CrashPhase>('IDLE');
  const roundIdRef = useRef<string | null>(null);
  const startTimeRef = useRef(0);
  const demoCrashPointRef = useRef(1.0);
  const demoAutoCashRef = useRef<number | null>(null);
  const activeBetRef = useRef(0);
  const starsRef = useRef<StarItem[]>(createStars());
  const cloudsRef = useRef<CloudItem[]>(createClouds());

  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !viewport) return;

    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (!w || !h) return;

    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Sky atmosphere gradient
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
    skyGrad.addColorStop(0, '#070d1a');
    skyGrad.addColorStop(0.55, '#0d1a30');
    skyGrad.addColorStop(1, '#132440');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    const elapsed = elapsedRef.current;
    const isFlying = phaseRef.current === 'RUNNING';

    // Twinkling night sky stars (drift slowly as plane climbs)
    for (const s of starsRef.current) {
      const sx = (((s.x - (isFlying ? elapsed * 0.012 : 0)) % 1) + 1) % 1;
      const sy = s.y * h;
      ctx.beginPath();
      ctx.arc(sx * w, sy, s.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(226, 232, 240, ${s.alpha})`;
      ctx.fill();
    }

    // Parallax clouds moving across the sky
    for (const c of cloudsRef.current) {
      const cx = ((((c.x - elapsed * c.speed) % 1.25) + 1.25) % 1.25) * w - c.w * 0.5;
      const cy = c.y * h;
      ctx.fillStyle = `rgba(148, 163, 184, ${c.alpha})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy, c.w * 0.5, c.h * 0.5, 0, 0, Math.PI * 2);
      ctx.ellipse(cx - c.w * 0.22, cy + 4, c.w * 0.3, c.h * 0.4, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + c.w * 0.24, cy + 3, c.w * 0.32, c.h * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const padLeft = 48;
    const padRight = 32;
    const padTop = 26;
    const padBottom = 34;
    const plotW = w - padLeft - padRight;
    const plotH = h - padTop - padBottom;

    const maxTime = Math.max(8, elapsed * 1.18);
    const maxMult = Math.max(2.0, currentMultRef.current * 1.22);

    // Subtle sky altitude grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillStyle = '#64748b';
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.lineWidth = 1;

    for (let i = 0; i <= 4; i++) {
      const val = 1 + ((maxMult - 1) * i) / 4;
      const y = padTop + plotH - ((val - 1) / (maxMult - 1)) * plotH;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(w - padRight, y);
      ctx.stroke();
      ctx.fillText(`${val.toFixed(1)}x`, 6, y + 4);
    }

    for (let i = 0; i <= 4; i++) {
      const t = (maxTime * i) / 4;
      const x = padLeft + (t / maxTime) * plotW;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();
      ctx.fillText(`${t.toFixed(0)}s`, x - 8, h - 10);
    }

    // Runway horizon line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padLeft, padTop + plotH);
    ctx.lineTo(w - padRight, padTop + plotH);
    ctx.stroke();

    const pts = pointsRef.current;
    if (pts.length === 0) {
      // Idle airplane parked on runway ready for takeoff
      drawAirplane(ctx, padLeft + 26, padTop + plotH - 8, -0.1, false, false, 0);
      return;
    }

    const p = phaseRef.current;
    const isCrashed = p === 'CRASHED';
    const isCashed = p === 'CASHED_OUT';
    const lineColor = isCrashed ? '#ef4444' : isCashed ? '#10b981' : '#34d399';
    const fillTop = isCrashed ? 'rgba(239, 68, 68, 0.22)' : 'rgba(16, 185, 129, 0.22)';

    const screenPts: Array<{ x: number; y: number }> = pts.map((pt) => ({
      x: padLeft + (pt.t / maxTime) * plotW,
      y: padTop + plotH - ((pt.m - 1) / (maxMult - 1)) * plotH,
    }));

    const lastPt = screenPts[screenPts.length - 1];
    const prevPt = screenPts.length > 1 ? screenPts[screenPts.length - 2] : { x: padLeft, y: padTop + plotH };

    // Shaded area under flight path
    ctx.beginPath();
    screenPts.forEach((sp, i) => {
      if (i === 0) ctx.moveTo(sp.x, sp.y);
      else ctx.lineTo(sp.x, sp.y);
    });
    ctx.lineTo(lastPt.x, padTop + plotH);
    ctx.lineTo(padLeft, padTop + plotH);
    ctx.closePath();
    const areaGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    areaGrad.addColorStop(0, fillTop);
    areaGrad.addColorStop(1, 'rgba(16, 185, 129, 0)');
    ctx.fillStyle = areaGrad;
    ctx.fill();

    // Glowing flight contrail curve
    ctx.beginPath();
    screenPts.forEach((sp, i) => {
      if (i === 0) ctx.moveTo(sp.x, sp.y);
      else ctx.lineTo(sp.x, sp.y);
    });
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Crash shockwave ring if crashed
    if (isCrashed) {
      ctx.beginPath();
      ctx.arc(lastPt.x, lastPt.y, 18, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.5)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(lastPt.x, lastPt.y, 28, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Angle airplane along flight curve tangent
    const dx = Math.max(0.01, lastPt.x - prevPt.x);
    const dy = lastPt.y - prevPt.y;
    const rawAngle = Math.atan2(dy, dx);
    const clampedAngle = Math.max(-0.55, Math.min(0.2, rawAngle));

    drawAirplane(ctx, lastPt.x, lastPt.y, isCrashed ? 0.35 : clampedAngle, isCrashed, isCashed, elapsed);
  }, []);

  const stopLoops = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => {
    drawCanvas();
    const onResize = () => drawCanvas();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      stopLoops();
    };
  }, [drawCanvas, stopLoops]);

  const finishRoundUI = useCallback(
    (cashedOut: boolean, cashOutMult: number, crashPoint: number, payout: number) => {
      stopLoops();
      if (cashedOut) {
        phaseRef.current = 'CASHED_OUT';
        setPhase('CASHED_OUT');
        currentMultRef.current = cashOutMult;
        setCurrentMult(cashOutMult);
        setStatusText(`Cashed out +৳${formatBDT(payout)} · Flight crashed at ${crashPoint.toFixed(2)}x`);
        playWinSound(muted);
      } else {
        phaseRef.current = 'CRASHED';
        setPhase('CRASHED');
        currentMultRef.current = crashPoint;
        setCurrentMult(crashPoint);
        setStatusText(`Flew away at ${crashPoint.toFixed(2)}x · Lost ৳${formatBDT(activeBetRef.current)}`);
        playLossSound(muted);
      }
      setHistory((prev) => [crashPoint, ...prev].slice(0, 14));
      drawCanvas();
    },
    [drawCanvas, muted, stopLoops]
  );

  const handleCashOut = async () => {
    if (phaseRef.current !== 'RUNNING') return;

    if (walletMode === 'real' && playerToken && roundIdRef.current) {
      try {
        const res = await apiRequest<{
          status: 'cashed_out' | 'crashed';
          crashPoint: number;
          cashOutMult?: number;
          payout: number;
          user: UserProfile;
        }>(
          '/api/games/crash/cashout',
          {
            method: 'POST',
            body: JSON.stringify({ roundId: roundIdRef.current }),
          },
          playerToken
        );
        onUserUpdate(res.user);
        if (res.status === 'cashed_out') {
          finishRoundUI(true, res.cashOutMult || currentMultRef.current, res.crashPoint, res.payout);
        } else {
          finishRoundUI(false, res.crashPoint, res.crashPoint, 0);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Cash out failed');
      }
      return;
    }

    if (currentMultRef.current <= 1.0) return;
    const mult = currentMultRef.current;
    const payout = Math.round(activeBetRef.current * mult * 100) / 100;
    onDemoPayout(payout);
    finishRoundUI(true, mult, demoCrashPointRef.current, payout);
  };

  const handleStart = async () => {
    setError('');
    const bet = Math.round(parseFloat(betInput) * 100) / 100;
    if (!Number.isFinite(bet) || bet < 1) {
      setError('Enter a bet of at least ৳1.');
      return;
    }
    if (bet > balance) {
      setError(
        walletMode === 'real'
          ? 'Insufficient real balance. Deposit via bKash or Nagad.'
          : 'Demo balance finished. Deposit via bKash or Nagad to continue.'
      );
      return;
    }

    const autoRaw = parseFloat(autoCashInput);
    const autoTarget = Number.isFinite(autoRaw) && autoRaw >= 1.2 ? Math.round(autoRaw * 100) / 100 : null;

    activeBetRef.current = bet;
    setActiveBet(bet);
    pointsRef.current = [{ t: 0, m: 1.0 }];
    elapsedRef.current = 0;

    if (walletMode === 'real' && playerToken) {
      try {
        const res = await apiRequest<{
          roundId: string;
          instantCrash: boolean;
          crashPoint: number | null;
          startTimeMs: number;
          user: UserProfile;
        }>(
          '/api/games/crash/start',
          {
            method: 'POST',
            body: JSON.stringify({ bet, autoCashOut: autoTarget }),
          },
          playerToken
        );

        onUserUpdate(res.user);
        roundIdRef.current = res.roundId;

        if (res.instantCrash) {
          finishRoundUI(false, 1.0, 1.0, 0);
          return;
        }

        phaseRef.current = 'RUNNING';
        setPhase('RUNNING');
        startTimeRef.current = performance.now();
        currentMultRef.current = 1.0;
        setCurrentMult(1.0);
        setStatusText('Flight ascending...');
        playClickSound(muted, 480);

        const step = (now: number) => {
          if (phaseRef.current !== 'RUNNING') return;
          const elapsed = (now - startTimeRef.current) / 1000;
          elapsedRef.current = elapsed;
          const mult = Math.floor(Math.exp(0.095 * elapsed) * 100) / 100;
          currentMultRef.current = mult;
          setCurrentMult(mult);
          pointsRef.current.push({ t: elapsed, m: mult });
          drawCanvas();
          rafRef.current = requestAnimationFrame(step);
        };
        rafRef.current = requestAnimationFrame(step);

        pollRef.current = window.setInterval(async () => {
          if (phaseRef.current !== 'RUNNING' || !roundIdRef.current) return;
          try {
            const st = await apiRequest<{
              status: 'running' | 'cashed_out' | 'crashed';
              crashPoint: number | null;
              cashOutMult: number | null;
              payout: number;
              user: UserProfile;
            }>(`/api/games/crash/status?roundId=${encodeURIComponent(roundIdRef.current)}`, {}, playerToken);

            if (st.status === 'crashed' && st.crashPoint !== null) {
              onUserUpdate(st.user);
              pointsRef.current.push({ t: elapsedRef.current, m: st.crashPoint });
              finishRoundUI(false, st.crashPoint, st.crashPoint, 0);
            } else if (st.status === 'cashed_out' && st.crashPoint !== null) {
              onUserUpdate(st.user);
              finishRoundUI(true, st.cashOutMult || currentMultRef.current, st.crashPoint, st.payout);
            }
          } catch {
            // Continue flying until next status check
          }
        }, 200);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to launch flight');
      }
      return;
    }

    // Demo Mode (-100% margin / 200% RTP, 25% early crash 1.00x-2.65x, 75% high flight >= 2.67x)
    onDemoBet(bet);
    const u = Math.random();
    let cp = 1.0;
    if (u < 0.08) {
      cp = 1.0;
    } else if (u < 0.25) {
      cp = Math.round((1.05 + ((u - 0.08) / 0.17) * 1.6) * 100) / 100;
    } else {
      const v = (u - 0.25) / 0.75;
      cp = Math.min(1000, Math.floor((2.67 / (1 - v)) * 100) / 100);
    }
    demoCrashPointRef.current = cp;
    demoAutoCashRef.current = autoTarget;

    if (cp <= 1.0) {
      finishRoundUI(false, 1.0, 1.0, 0);
      return;
    }

    phaseRef.current = 'RUNNING';
    setPhase('RUNNING');
    startTimeRef.current = performance.now();
    currentMultRef.current = 1.0;
    setCurrentMult(1.0);
    setStatusText('Flight ascending...');
    playClickSound(muted, 480);

    const stepDemo = (now: number) => {
      if (phaseRef.current !== 'RUNNING') return;
      const elapsed = (now - startTimeRef.current) / 1000;
      elapsedRef.current = elapsed;
      const mult = Math.floor(Math.exp(0.095 * elapsed) * 100) / 100;

      if (mult >= demoCrashPointRef.current) {
        pointsRef.current.push({ t: elapsed, m: demoCrashPointRef.current });
        finishRoundUI(false, demoCrashPointRef.current, demoCrashPointRef.current, 0);
        return;
      }

      if (demoAutoCashRef.current && mult >= demoAutoCashRef.current) {
        const payout = Math.round(activeBetRef.current * demoAutoCashRef.current * 100) / 100;
        onDemoPayout(payout);
        finishRoundUI(true, demoAutoCashRef.current, demoCrashPointRef.current, payout);
        return;
      }

      currentMultRef.current = mult;
      setCurrentMult(mult);
      pointsRef.current.push({ t: elapsed, m: mult });
      drawCanvas();
      rafRef.current = requestAnimationFrame(stepDemo);
    };
    rafRef.current = requestAnimationFrame(stepDemo);
  };

  const applyPreset = (preset: string) => {
    if (phase === 'RUNNING') return;
    const cur = parseFloat(betInput) || 0;
    let next = cur;
    if (preset === 'half') next = Math.max(1, Math.floor((cur / 2) * 100) / 100);
    else if (preset === 'double') next = Math.min(balance, Math.round(cur * 2 * 100) / 100);
    else if (preset === 'max') next = Math.floor(balance * 100) / 100;
    else next = Math.min(balance, parseFloat(preset));
    if (balance <= 0) next = 0;
    setBetInput(String(next));
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-5 items-stretch">
      <div className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col gap-4 order-2 lg:order-1">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-[13px] font-semibold text-slate-400">
            <label htmlFor="crash-bet-input">Bet Amount</label>
            <span className="font-mono-tabular">Max ৳{formatBDT(balance)}</span>
          </div>
          <div className="flex items-center bg-[#0e141f] border border-white/8 rounded-[7px] px-3 focus-within:border-emerald-500 transition-colors">
            <input
              id="crash-bet-input"
              type="number"
              min="1"
              step="1"
              disabled={phase === 'RUNNING'}
              value={betInput}
              onChange={(e) => setBetInput(e.target.value)}
              className="w-full bg-transparent py-2.5 text-[15px] font-semibold font-mono-tabular text-slate-100 outline-none"
            />
            <span className="text-xs font-semibold text-slate-500">BDT</span>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {[
              { id: 'half', label: '1/2' },
              { id: 'double', label: '2x' },
              { id: '50', label: '50' },
              { id: '200', label: '200' },
              { id: 'max', label: 'Max' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={phase === 'RUNNING'}
                onClick={() => applyPreset(p.id)}
                className="min-h-[34px] rounded-md bg-[#1a2333] border border-white/8 text-xs font-semibold text-slate-300 hover:text-white hover:border-white/20 disabled:opacity-45"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-[13px] font-semibold text-slate-400">
            <label htmlFor="crash-auto-input">Auto Cash Out (Min 1.20x)</label>
          </div>
          <div className="flex items-center bg-[#0e141f] border border-white/8 rounded-[7px] px-3 focus-within:border-emerald-500 transition-colors">
            <input
              id="crash-auto-input"
              type="number"
              min="1.20"
              step="0.1"
              placeholder="Manual"
              disabled={phase === 'RUNNING'}
              value={autoCashInput}
              onChange={(e) => setAutoCashInput(e.target.value)}
              className="w-full bg-transparent py-2.5 text-[15px] font-semibold font-mono-tabular text-slate-100 outline-none placeholder:text-slate-600"
            />
            <span className="text-xs font-semibold text-slate-500">x</span>
          </div>
        </div>

        <div className="min-h-[20px] text-xs font-medium text-red-400" role="alert">
          {error}{' '}
          {error.includes('Deposit') && (
            <button
              type="button"
              onClick={onGoDeposit}
              className="underline text-emerald-400 hover:text-emerald-300 ml-1"
            >
              Deposit Now
            </button>
          )}
        </div>

        {phase === 'RUNNING' ? (
          <button
            type="button"
            onClick={handleCashOut}
            className="w-full min-h-[48px] px-5 py-3 rounded-[10px] bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-[15px] transition-colors whitespace-nowrap"
          >
            Cash Out · ৳{formatBDT(activeBet * currentMult)}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleStart}
            className="w-full min-h-[48px] px-5 py-3 rounded-[10px] bg-emerald-500 hover:bg-emerald-600 text-emerald-950 font-bold text-[15px] transition-colors whitespace-nowrap"
          >
            Place Bet &amp; Take Off
          </button>
        )}
      </div>

      <div className="bg-[#131a26] border border-white/8 rounded-[14px] p-5 flex flex-col justify-between gap-4 min-h-[460px] order-1 lg:order-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h1 className="text-lg font-bold text-slate-100">Sky Flight Crash</h1>
          <span className="text-[13px] text-slate-400">Cash out before the flight flies away</span>
        </div>

        <div
          ref={viewportRef}
          className="relative flex-1 min-h-[340px] bg-[#070d1a] border border-white/8 rounded-[10px] overflow-hidden"
        >
          <canvas ref={canvasRef} className="block w-full h-full" />
          <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center gap-1.5 p-4 text-center">
            <div
              className={`font-mono-tabular font-extrabold tracking-tight leading-none text-4xl sm:text-6xl drop-shadow ${
                phase === 'CRASHED'
                  ? 'text-red-500'
                  : phase === 'CASHED_OUT'
                  ? 'text-emerald-400'
                  : 'text-slate-100'
              }`}
            >
              {currentMult.toFixed(2)}x
            </div>
            <div
              className={`text-sm font-semibold ${
                phase === 'CRASHED'
                  ? 'text-red-400'
                  : phase === 'CASHED_OUT'
                  ? 'text-emerald-400'
                  : 'text-slate-300'
              }`}
            >
              {statusText}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3.5 text-[13px] text-slate-500 overflow-x-auto min-h-[24px]">
          {history.length === 0 ? (
            <span>Recent flight multipliers will appear here</span>
          ) : (
            history.map((cp, idx) => (
              <React.Fragment key={`${cp}-${idx}`}>
                {idx > 0 && <span aria-hidden="true">·</span>}
                <span
                  className={`font-mono-tabular font-bold shrink-0 ${
                    cp < 1.5 ? 'text-red-400' : cp >= 2 ? 'text-emerald-400' : 'text-slate-300'
                  }`}
                >
                  {cp.toFixed(2)}x
                </span>
              </React.Fragment>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
