// Procedural audio: an original neon-synth loop plus synthesized SFX.
// No external assets, so it works offline and adds zero network weight.

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private timer: number | null = null;
  private step = 0;
  private nextNoteTime = 0;
  started = false;
  musicVolume = 0.5;
  sfxVolume = 0.7;

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor: typeof AudioContext = (window as any).AudioContext ?? (window as any).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.0;
    this.musicGain.connect(this.master);
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = this.sfxVolume;
    this.sfxGain.connect(this.master);
  }

  setMusicVolume(v: number) {
    this.musicVolume = v;
    if (this.musicGain && this.ctx) this.musicGain.gain.setTargetAtTime(v * 0.34, this.ctx.currentTime, 0.2);
  }

  setSfxVolume(v: number) {
    this.sfxVolume = v;
    if (this.sfxGain && this.ctx) this.sfxGain.gain.value = v;
  }

  startMusic() {
    this.init();
    if (!this.ctx || this.timer !== null) return;
    this.started = true;
    this.nextNoteTime = this.ctx.currentTime + 0.08;
    this.step = 0;
    if (this.musicGain) this.musicGain.gain.setTargetAtTime(this.musicVolume * 0.34, this.ctx.currentTime, 0.8);
    this.timer = window.setInterval(() => this.schedule(), 25);
  }

  duckMusic(on: boolean) {
    if (!this.musicGain || !this.ctx) return;
    this.musicGain.gain.setTargetAtTime(this.musicVolume * (on ? 0.12 : 0.34), this.ctx.currentTime, 0.3);
  }

  private schedule() {
    const ctx = this.ctx;
    if (!ctx) return;
    const bpm = 128;
    const stepDur = 60 / bpm / 4;
    while (this.nextNoteTime < ctx.currentTime + 0.14) {
      this.playStep(this.step, this.nextNoteTime, stepDur);
      this.nextNoteTime += stepDur;
      this.step = (this.step + 1) % 64;
    }
  }

  // A-minor synthwave progression: Am - F - C - G
  private playStep(step: number, t: number, dur: number) {
    const bar = Math.floor(step / 16);
    const roots = [57, 53, 48, 55]; // A3, F3, C3, G3 (midi)
    const root = roots[bar];
    const arp = [0, 7, 12, 7, 3, 7, 12, 15];
    if (step % 2 === 0) {
      const note = root + 12 + arp[(step / 2) % 8];
      this.blip(t, midi(note), dur * 1.7, 'square', 0.085, 1200);
    }
    if (step % 4 === 0) {
      const pad = root + (step % 8 === 0 ? 0 : 7);
      this.blip(t, midi(pad), dur * 6, 'sawtooth', 0.05, 900);
    }
    if (step % 8 === 0) this.kick(t);
    if (step % 8 === 4) this.snare(t);
    if (step % 2 === 1) this.hihat(t, 0.02);
  }

  private blip(t: number, freq: number, dur: number, type: OscillatorType, gain: number, cutoff: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(220, cutoff * 0.35), t + dur);
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter);
    filter.connect(g);
    g.connect(this.musicGain!);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private kick(t: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.16);
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(g);
    g.connect(this.musicGain!);
    osc.start(t);
    osc.stop(t + 0.24);
  }

  private snare(t: number) {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * 0.11);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = 0.16;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 1600;
    src.connect(f);
    f.connect(g);
    g.connect(this.musicGain!);
    src.start(t);
  }

  private hihat(t: number, gain: number) {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * 0.04);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = gain;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7000;
    src.connect(f);
    f.connect(g);
    g.connect(this.musicGain!);
    src.start(t);
  }

  // ---- SFX ---------------------------------------------------------------
  private now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  private ready(): boolean {
    if (!this.ctx) this.init();
    if (!this.ctx || !this.sfxGain) return false;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return true;
  }

  private tone(
    freq: number,
    endFreq: number,
    dur: number,
    type: OscillatorType,
    gain: number,
    delay = 0,
  ) {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const t = this.now() + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.sfxGain!);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private noise(dur: number, gain: number, filterFreq: number, type: BiquadFilterType = 'bandpass', delay = 0) {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const t = this.now() + delay;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(f);
    f.connect(g);
    g.connect(this.sfxGain!);
    src.start(t);
  }

  shoot(kind: string) {
    switch (kind) {
      case 'lance':
        this.tone(900, 90, 0.35, 'sawtooth', 0.22);
        this.noise(0.18, 0.16, 2400);
        break;
      case 'scatter':
        this.noise(0.22, 0.28, 1200);
        this.tone(220, 60, 0.2, 'square', 0.14);
        break;
      case 'nova':
        this.tone(160, 40, 0.4, 'sawtooth', 0.24);
        this.noise(0.3, 0.18, 500);
        break;
      case 'melee':
        this.noise(0.12, 0.2, 2600, 'highpass');
        this.tone(420, 180, 0.1, 'triangle', 0.1);
        break;
      default:
        this.tone(680, 220, 0.09, 'square', 0.13);
        this.noise(0.06, 0.08, 3200, 'highpass');
    }
  }

  hit() {
    this.tone(1400, 900, 0.06, 'square', 0.14);
  }

  hurt() {
    this.tone(240, 110, 0.22, 'sawtooth', 0.16);
  }

  pickup() {
    this.tone(660, 1320, 0.13, 'triangle', 0.16);
  }

  chest() {
    this.tone(520, 1040, 0.16, 'sine', 0.18);
    this.tone(780, 1560, 0.2, 'triangle', 0.14, 0.09);
  }

  build() {
    this.noise(0.12, 0.14, 800, 'lowpass');
    this.tone(320, 520, 0.1, 'square', 0.09);
  }

  jump() {
    this.tone(380, 520, 0.1, 'sine', 0.08);
  }

  glide() {
    this.noise(0.6, 0.1, 900, 'bandpass');
  }

  ui() {
    this.tone(880, 1180, 0.06, 'square', 0.07);
  }

  storm() {
    this.tone(120, 60, 1.2, 'sawtooth', 0.1);
    this.noise(1.0, 0.08, 400, 'lowpass');
  }

  victory() {
    const notes = [523, 659, 784, 1047];
    notes.forEach((n, i) => this.tone(n, n * 1.01, 0.5, 'triangle', 0.2, i * 0.13));
  }

  defeat() {
    const notes = [392, 330, 262];
    notes.forEach((n, i) => this.tone(n, n * 0.99, 0.6, 'sine', 0.16, i * 0.16));
  }

  click() {
    this.ui();
  }

  destroy() {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }
}

function midi(n: number): number {
  return 440 * Math.pow(2, (n - 69) / 12);
}

export const audio = new GameAudio();
