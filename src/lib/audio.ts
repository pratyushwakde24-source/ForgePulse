/**
 * Subtle Web Audio alert synthesizer (zero external audio files).
 * Muted by default; user explicitly enables via the top bar toggle.
 */
class AlertAudio {
  private ctx: AudioContext | null = null;
  private enabled = false;

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) {
      this.ensureCtx();
    }
  }

  private ensureCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor) {
        this.ctx = new AudioCtor();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private tone(freq: number, startOffset: number, duration: number, gainPeak: number, type: OscillatorType = 'sine'): void {
    if (!this.enabled) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playAnomaly(): void {
    this.tone(440, 0, 0.16, 0.04, 'triangle');
    this.tone(330, 0.14, 0.24, 0.035, 'triangle');
  }

  playGateChime(): void {
    this.tone(587.33, 0, 0.28, 0.05, 'sine'); // D5
    this.tone(880, 0.12, 0.42, 0.045, 'sine'); // A5
  }

  playResolved(): void {
    this.tone(523.25, 0, 0.35, 0.04, 'sine'); // C5
    this.tone(659.25, 0.1, 0.38, 0.038, 'sine'); // E5
    this.tone(783.99, 0.2, 0.55, 0.04, 'sine'); // G5
  }
}

export const alertAudio = new AlertAudio();
