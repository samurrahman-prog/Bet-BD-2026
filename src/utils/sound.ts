let audioCtx: AudioContext | null = null;

function playTone(freq: number, duration: number, type: OscillatorType, gainVal: number, muted: boolean) {
  if (muted) return;
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    gain.gain.setValueAtTime(gainVal, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch {
    // Ignore blocked audio contexts
  }
}

export function playWinSound(muted: boolean) {
  playTone(523.25, 0.12, 'triangle', 0.06, muted);
  setTimeout(() => playTone(659.25, 0.16, 'triangle', 0.06, muted), 70);
}

export function playLossSound(muted: boolean) {
  playTone(170, 0.22, 'sawtooth', 0.045, muted);
}

export function playClickSound(muted: boolean, pitch = 420) {
  playTone(pitch, 0.07, 'sine', 0.04, muted);
}
