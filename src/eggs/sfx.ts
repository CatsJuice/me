/**
 * Sounds for the eggs, synthesised on the spot with Web Audio (no files to fetch): a coin, motors,
 * the claw's clack, boxes knocking about, a jingle for a prize, a vacuum cleaner, and wind and snow. Start it from
 * a user gesture.
 */
export class Sfx {
  private readonly ctx: AudioContext | null
  private readonly out: GainNode | null
  private readonly noise: AudioBuffer | null
  private motor: { osc: OscillatorNode, hum: OscillatorNode, gain: GainNode, filter: BiquadFilterNode, lfo: OscillatorNode } | null = null
  private vac: { air: GainNode, band: BiquadFilterNode, whine: OscillatorNode, whineGain: GainNode, src: AudioBufferSourceNode } | null = null
  private gale: { gain: GainNode, filter: BiquadFilterNode } | null = null
  muted = false

  constructor() {
    let ctx: AudioContext | null = null
    try {
      ctx = new AudioContext()
    }
    catch {}
    this.ctx = ctx
    if (!ctx) {
      this.out = null
      this.noise = null
      return
    }
    void ctx.resume()
    this.out = ctx.createGain()
    this.out.gain.value = 0.55
    // A little room, so it doesn't sound like it's inside the headphones.
    const comp = ctx.createDynamicsCompressor()
    this.out.connect(comp).connect(ctx.destination)
    const len = ctx.sampleRate
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = this.noise.getChannelData(0)
    for (let i = 0; i < len; i++)
      data[i] = Math.random() * 2 - 1
  }

  toggle(): void {
    this.muted = !this.muted
    if (this.ctx && this.out)
      this.out.gain.setTargetAtTime(this.muted ? 0 : 0.55, this.ctx.currentTime, 0.02)
  }

  private get now(): number {
    return this.ctx?.currentTime ?? 0
  }

  private tone(type: OscillatorType, freq: number, at: number, dur: number, vol: number, slide?: number): void {
    const { ctx, out } = this
    if (!ctx || !out)
      return
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, at)
    if (slide)
      osc.frequency.exponentialRampToValueAtTime(slide, at + dur)
    g.gain.setValueAtTime(0.0001, at)
    g.gain.exponentialRampToValueAtTime(vol, at + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
    osc.connect(g).connect(out)
    osc.start(at)
    osc.stop(at + dur + 0.02)
  }

  private burst(at: number, dur: number, vol: number, type: BiquadFilterType, freq: number, q = 1): void {
    const { ctx, out, noise } = this
    if (!ctx || !out || !noise)
      return
    const src = ctx.createBufferSource()
    src.buffer = noise
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    f.Q.value = q
    const g = ctx.createGain()
    g.gain.setValueAtTime(vol, at)
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
    src.connect(f).connect(g).connect(out)
    src.start(at, Math.random() * 0.5)
    src.stop(at + dur + 0.02)
  }

  /** A coin dropping in. */
  coin(): void {
    const t = this.now + 0.05
    this.tone('square', 988, t, 0.08, 0.12)
    this.tone('square', 1319, t + 0.08, 0.35, 0.12)
  }

  /** The big button. */
  press(): void {
    const t = this.now
    this.burst(t, 0.04, 0.5, 'bandpass', 3000, 2)
    this.tone('triangle', 520, t, 0.07, 0.2, 300)
  }

  /**
   * The gantry motor: `speed` 0–1 sideways, `winch` for the cable (pitch rises as it winds).
   * Call every frame; it fades in and out by itself.
   */
  run(speed: number, winch: number): void {
    const { ctx, out } = this
    if (!ctx || !out)
      return
    if (!this.motor) {
      // A small servo's whine: a soft tone with a thin edge on top, the low end cut so it isn't
      // muddy, and a quick gear ripple through it.
      const osc = ctx.createOscillator()
      osc.type = 'triangle'
      osc.frequency.value = 220
      const hum = ctx.createOscillator()
      hum.type = 'sawtooth'
      hum.frequency.value = 660
      const humGain = ctx.createGain()
      humGain.gain.value = 0.12
      const highpass = ctx.createBiquadFilter()
      highpass.type = 'highpass'
      highpass.frequency.value = 160
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 2400
      filter.Q.value = 0.7
      const ripple = ctx.createGain()
      ripple.gain.value = 0.8
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 24
      const depth = ctx.createGain()
      depth.gain.value = 0.2
      lfo.connect(depth).connect(ripple.gain)
      const gain = ctx.createGain()
      gain.gain.value = 0
      osc.connect(highpass)
      hum.connect(humGain).connect(highpass)
      highpass.connect(filter).connect(ripple).connect(gain).connect(out)
      osc.start()
      hum.start()
      lfo.start()
      this.motor = { osc, hum, gain, filter, lfo }
    }
    const t = this.now
    const level = Math.min(1, speed + Math.abs(winch))
    const pitch = 200 + speed * 70 + Math.max(0, winch) * 150 + Math.max(0, -winch) * 60
    this.motor.gain.gain.setTargetAtTime(level * 0.035, t, 0.05)
    this.motor.osc.frequency.setTargetAtTime(pitch, t, 0.08)
    this.motor.hum.frequency.setTargetAtTime(pitch * 3.01, t, 0.08)
    this.motor.lfo.frequency.setTargetAtTime(pitch / 9, t, 0.08)
    this.motor.filter.frequency.setTargetAtTime(1800 + level * 1600, t, 0.08)
  }

  /** The claw snapping shut, or springing open. */
  clack(open = false): void {
    const t = this.now
    this.burst(t, 0.06, 0.7, 'bandpass', open ? 4200 : 2600, 3)
    this.tone('square', open ? 1400 : 900, t, 0.05, 0.08, open ? 1900 : 500)
    this.burst(t + 0.05, 0.05, 0.35, 'bandpass', 3600, 4)
  }

  /** A box knocking into something, `power` 0–1. */
  thud(power: number): void {
    const p = Math.min(1, power)
    if (p < 0.04)
      return
    const t = this.now
    this.burst(t, 0.05 + p * 0.1, 0.25 + p * 0.6, 'lowpass', 500 + p * 900, 0.7)
    this.tone('sine', 140 + Math.random() * 60, t, 0.08 + p * 0.08, 0.05 + p * 0.25, 70)
  }

  /** A prize clattering down the chute and out of the door. */
  prize(): void {
    const t = this.now
    for (let i = 0; i < 4; i++)
      this.burst(t + i * 0.07, 0.08, 0.5 - i * 0.08, 'lowpass', 700, 1)
    this.tone('sine', 90, t, 0.25, 0.4, 45)
  }

  /** A box landing on the prize pile: a solid cardboard thump. */
  land(): void {
    const t = this.now
    this.burst(t, 0.16, 0.9, 'lowpass', 900, 0.8)
    this.tone('sine', 120, t, 0.2, 0.45, 60)
    this.burst(t + 0.09, 0.06, 0.25, 'lowpass', 1400, 1)
  }

  /** A sad little two-note "aww" when the claw comes up empty or drops it. */
  miss(): void {
    const t = this.now
    this.tone('triangle', 392, t, 0.18, 0.1)
    this.tone('triangle', 311, t + 0.18, 0.35, 0.1, 290)
  }

  // ———— The vacuum cleaner ————

  /**
   * The vacuum's motor: rushing air and a turbine whine that spool up when it's `on` and wind down
   * when it's off. `load` 0–1: something stuck in the nozzle, which labours it (lower, muffled).
   * Call every frame.
   */
  vacuum(on: boolean, load: number): void {
    const { ctx, out, noise } = this
    if (!ctx || !out || !noise)
      return
    if (!this.vac) {
      const src = ctx.createBufferSource()
      src.buffer = noise
      src.loop = true
      const high = ctx.createBiquadFilter()
      high.type = 'highpass'
      high.frequency.value = 300
      const band = ctx.createBiquadFilter()
      band.type = 'bandpass'
      band.frequency.value = 600
      band.Q.value = 0.6
      const air = ctx.createGain()
      air.gain.value = 0
      src.connect(high).connect(band).connect(air).connect(out)
      const whine = ctx.createOscillator()
      whine.type = 'sawtooth'
      whine.frequency.value = 80
      const soft = ctx.createBiquadFilter()
      soft.type = 'lowpass'
      soft.frequency.value = 1600
      const whineGain = ctx.createGain()
      whineGain.gain.value = 0
      whine.connect(soft).connect(whineGain).connect(out)
      src.start()
      whine.start()
      this.vac = { air, band, whine, whineGain, src }
    }
    const t = this.now
    const v = this.vac
    // It takes a moment to spool up, and longer to wind down.
    const tau = on
      ? 0.22
      : 0.45
    const l = Math.max(0, Math.min(1, load))
    v.air.gain.setTargetAtTime(on
      ? 0.2 - l * 0.06
      : 0, t, tau)
    v.band.frequency.setTargetAtTime(on
      ? 2300 - l * 1100
      : 500, t, tau)
    v.whine.frequency.setTargetAtTime(on
      ? 640 - l * 180
      : 70, t, tau * 1.6)
    v.whineGain.gain.setTargetAtTime(on
      ? 0.028
      : 0, t, tau)
  }

  /** Its switch. */
  flick(on: boolean): void {
    const t = this.now
    this.burst(t, 0.025, 0.45, 'bandpass', on
      ? 2600
      : 1900, 3)
    this.tone('square', on
      ? 1400
      : 1000, t, 0.03, 0.04)
  }

  /** Something going in: a rushing slurp down in pitch, bigger things lower and longer. */
  slurp(size: number): void {
    const { ctx, out, noise } = this
    if (!ctx || !out || !noise)
      return
    const k = Math.max(0, Math.min(1, size))
    const t = this.now
    const dur = 0.22 + k * 0.25
    const src = ctx.createBufferSource()
    src.buffer = noise
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.Q.value = 1.4
    f.frequency.setValueAtTime(3200 - k * 1200, t)
    f.frequency.exponentialRampToValueAtTime(260, t + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.03)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    src.connect(f).connect(g).connect(out)
    src.start(t, Math.random() * 0.5)
    src.stop(t + dur + 0.02)
    this.tone('sine', 260 - k * 120, t + dur * 0.7, 0.12, 0.22, 70)
  }

  /** Everything blown back out at once: a rushing whoosh rising in pitch, and a pop. */
  spit(): void {
    const { ctx, out, noise } = this
    if (!ctx || !out || !noise)
      return
    const t = this.now
    const src = ctx.createBufferSource()
    src.buffer = noise
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.Q.value = 1.1
    f.frequency.setValueAtTime(280, t)
    f.frequency.exponentialRampToValueAtTime(3400, t + 0.38)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.6, t + 0.05)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5)
    src.connect(f).connect(g).connect(out)
    src.start(t, Math.random() * 0.4)
    src.stop(t + 0.52)
    this.tone('sine', 90, t, 0.14, 0.3, 320)
  }

  /** The vacuum dropping away: a falling whistle. */
  drop(): void {
    this.tone('sine', 640, this.now, 0.7, 0.06, 120)
  }

  /** It rattling away up the hose. */
  rattle(size: number): void {
    const t = this.now
    const n = 4 + Math.round(Math.max(0, Math.min(1, size)) * 4)
    for (let i = 0; i < n; i++)
      this.burst(t + i * (0.045 + Math.random() * 0.03), 0.014, 0.35 * (1 - i / n), 'bandpass', 1800 + Math.random() * 2200, 4)
  }

  /** Wind: a soft, low rush; `level` 0–1 is how hard it blows. */
  wind(level: number): void {
    const { ctx, out, noise } = this
    if (!ctx || !out || !noise)
      return
    if (!this.gale) {
      if (level <= 0)
        return
      const src = ctx.createBufferSource()
      src.buffer = noise
      src.loop = true
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 300
      filter.Q.value = 1.2
      const gain = ctx.createGain()
      gain.gain.value = 0
      src.connect(filter).connect(gain).connect(out)
      src.start()
      this.gale = { gain, filter }
    }
    const l = Math.max(0, Math.min(1, level))
    const t = this.now
    this.gale.gain.gain.setTargetAtTime(l * 0.16, t, 0.5)
    this.gale.filter.frequency.setTargetAtTime(220 + l * 620, t, 0.5)
  }

  /** Snow knocked about: a soft hush, bigger ones lower and longer. */
  puff(size: number): void {
    const k = Math.max(0, Math.min(1, size))
    const t = this.now
    this.burst(t, 0.1 + k * 0.28, 0.1 + k * 0.3, 'lowpass', 1500 - k * 800, 0.7)
    if (k > 0.4)
      this.tone('sine', 120, t, 0.18, 0.12 * k, 60)
  }

  dispose(): void {
    const ctx = this.ctx
    if (!ctx)
      return
    this.out?.gain.setTargetAtTime(0, ctx.currentTime, 0.05)
    setTimeout(() => void ctx.close(), 400)
  }
}
