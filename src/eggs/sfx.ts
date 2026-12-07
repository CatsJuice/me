/**
 * Arcade sounds, synthesised on the spot with Web Audio (no files to fetch): a coin, motors, the
 * claw's clack, boxes knocking about, and a jingle for a prize. Start it from a user gesture.
 */
export class Sfx {
  private readonly ctx: AudioContext | null
  private readonly out: GainNode | null
  private readonly noise: AudioBuffer | null
  private motor: { osc: OscillatorNode, hum: OscillatorNode, gain: GainNode, filter: BiquadFilterNode, lfo: OscillatorNode } | null = null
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

  dispose(): void {
    const ctx = this.ctx
    if (!ctx)
      return
    this.out?.gain.setTargetAtTime(0, ctx.currentTime, 0.05)
    setTimeout(() => void ctx.close(), 400)
  }
}
