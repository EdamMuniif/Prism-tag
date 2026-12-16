/** Procedural Web Audio synth. Zero external assets. Must be unlocked by a user gesture. */
export class SynthAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted = false;

  /** Call from a click/tap handler. */
  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    void this.ctx.resume();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.02);
  }

  private osc(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noise(dur: number, vol: number, f0: number, f1: number, q = 1.2, delay = 0): void {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const t = this.ctx.currentTime + delay;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = q;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.04, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(bp).connect(g).connect(this.master);
    s.start(t);
    s.stop(t + dur + 0.02);
  }

  shot(weaponId: string): void {
    if (weaponId === 'VOLT-ARC') {
      this.osc('sawtooth', 1400 + Math.random() * 400, 500, 0.06, 0.07);
      this.noise(0.04, 0.05, 6000, 2500);
    } else if (weaponId === 'RAIL-9') {
      this.osc('sawtooth', 180, 40, 0.5, 0.26);
      this.osc('sine', 2200, 200, 0.3, 0.12);
      this.noise(0.18, 0.15, 5000, 400);
    } else if (weaponId === 'PRISM-X') {
      this.osc('sawtooth', 620, 90, 0.28, 0.22);
      this.osc('sine', 1400, 300, 0.2, 0.12);
      this.noise(0.08, 0.1, 3000, 1200);
    } else {
      this.osc('square', 880, 160, 0.11, 0.16);
      this.osc('sine', 1760, 400, 0.07, 0.08);
      this.noise(0.05, 0.08, 4000, 1500);
    }
  }

  ricochet(): void {
    this.osc('sine', 2400, 1700, 0.18, 0.12);
    this.osc('triangle', 3200, 2000, 0.14, 0.06, 0.02);
  }

  impact(): void {
    this.noise(0.07, 0.07, 2600, 700, 2);
  }

  vent(flick: boolean): void {
    this.noise(0.55, flick ? 0.3 : 0.22, 7000, 900, 0.9);
    this.osc('sine', 300, 70, 0.4, 0.14);
  }

  overheat(): void {
    this.osc('square', 180, 120, 0.12, 0.12);
    this.osc('square', 180, 120, 0.12, 0.12, 0.16);
  }

  dry(): void {
    this.osc('square', 140, 100, 0.05, 0.07);
  }

  swap(): void {
    this.osc('triangle', 500, 900, 0.09, 0.1);
    this.noise(0.06, 0.05, 2500, 1500);
  }

  lock(): void {
    this.osc('sine', 660, 660, 0.12, 0.14);
    this.osc('sine', 990, 990, 0.2, 0.14, 0.1);
    this.osc('sine', 1320, 1320, 0.3, 0.12, 0.2);
  }

  ui(): void {
    this.osc('sine', 1100, 1100, 0.05, 0.06);
  }

  hurt(): void {
    this.osc('sawtooth', 220, 60, 0.28, 0.26);
    this.noise(0.18, 0.18, 1800, 300, 1.5);
  }

  droneCharge(): void {
    this.osc('sine', 300, 1100, 0.95, 0.07);
  }

  droneShot(): void {
    this.osc('square', 500, 140, 0.16, 0.1);
  }

  droneDie(): void {
    this.noise(0.4, 0.22, 3500, 200, 0.8);
    this.osc('sawtooth', 700, 50, 0.4, 0.14);
  }

  hitConfirm(): void {
    this.osc('triangle', 1500, 1900, 0.05, 0.08);
  }

  pickup(): void {
    this.osc('sine', 700, 1400, 0.14, 0.12);
    this.osc('sine', 1050, 2100, 0.18, 0.1, 0.06);
  }

  wave(): void {
    this.osc('sine', 440, 440, 0.12, 0.12);
    this.osc('sine', 660, 660, 0.12, 0.12, 0.12);
    this.osc('sine', 880, 880, 0.25, 0.14, 0.24);
  }

  gameOver(): void {
    this.osc('sawtooth', 300, 40, 1.0, 0.2);
    this.noise(0.9, 0.12, 1200, 100, 1);
  }

  flash(): void {
    this.osc('sine', 3200, 800, 0.5, 0.12);
    this.noise(0.35, 0.2, 7000, 800, 0.7);
  }

  /** shield regeneration: rising harmonic hum (root + fifth + octave sweeping up over ~1.4 s) */
  regenStart(): void {
    this.osc('sine', 220, 440, 1.4, 0.07);
    this.osc('sine', 330, 660, 1.4, 0.05, 0.05);
    this.osc('triangle', 440, 880, 1.4, 0.04, 0.1);
  }

  regenFull(): void {
    this.osc('sine', 880, 880, 0.18, 0.08);
    this.osc('sine', 1320, 1320, 0.28, 0.07, 0.08);
  }
}
