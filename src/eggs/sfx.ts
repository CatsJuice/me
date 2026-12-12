/**
 * Sounds for the eggs, synthesised with Web Audio, with streamed music: a coin, motors,
 * the claw's clack, boxes knocking about, a jingle for a prize, a vacuum cleaner, wind and snow, things blowing up, and music. Start it from
 * a user gesture.
 */
const MUTED_KEY = 'egg-muted'
const VOLUME = 0.55

/** Every Sfx playing now, and who wants to hear when that or the mute changes. */
const live = new Set<Sfx>()
const watchers = new Set<() => void>()
let muted = false
try {
  muted = localStorage.getItem(MUTED_KEY) === '1'
}
catch {}

/**
 * The eggs' sound, all of it: on or off (kept for next time), and whether anything is making any
 * (the header shows a switch then).
 */
export const sound = {
  get muted(): boolean {
    return muted
  },
  get playing(): boolean {
    return live.size > 0
  },
  mute(on: boolean): void {
    if (on === muted)
      return
    muted = on
    try {
      localStorage.setItem(MUTED_KEY, on
        ? '1'
        : '0')
    }
    catch {}
    for (const s of live)
      s.follow()
    for (const w of watchers)
      w()
  },
  watch(fn: () => void): () => void {
    watchers.add(fn)
    return () => watchers.delete(fn)
  },
}

function changed(): void {
  for (const w of watchers)
    w()
}

export class Sfx {
  private ctx: AudioContext | null = null
  private out: GainNode | null = null
  private noise: AudioBuffer | null = null
  private motor: { osc: OscillatorNode, hum: OscillatorNode, gain: GainNode, filter: BiquadFilterNode, lfo: OscillatorNode } | null = null
  private vac: { air: GainNode, band: BiquadFilterNode, whine: OscillatorNode, whineGain: GainNode, src: AudioBufferSourceNode } | null = null
  private gale: { gain: GainNode, filter: BiquadFilterNode } | null = null
  private rumble: { gain: GainNode } | null = null
  private sea: { gain: GainNode, filter: BiquadFilterNode } | null = null
  private drone: { gain: GainNode, filter: BiquadFilterNode, next: number } | null = null
  /** Music goes through its own gain, so it can fade in and out slowly while the effects cut. */
  private band: GainNode | null = null
  private tune: { url: string, level: number, audio?: HTMLAudioElement } | null = null
  private seaLevel = 0
  private gone = false

  constructor() {
    live.add(this)
    changed()
    document.addEventListener('visibilitychange', this.visibility)
    this.connect()
  }

  private connect(): void {
    if (this.ctx || this.gone || muted || document.hidden)
      return
    let ctx: AudioContext
    try {
      ctx = new AudioContext()
    }
    catch {
      return
    }
    this.ctx = ctx
    void ctx.resume().catch(() => {})
    this.out = ctx.createGain()
    this.out.gain.value = muted
      ? 0
      : VOLUME
    // A little room, so it doesn't sound like it's inside the headphones.
    const comp = ctx.createDynamicsCompressor()
    this.out.connect(comp).connect(ctx.destination)
    this.band = ctx.createGain()
    this.band.gain.value = muted
      ? 0
      : 1
    this.band.connect(ctx.destination)
    const len = ctx.sampleRate
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = this.noise.getChannelData(0)
    for (let i = 0; i < len; i++)
      data[i] = Math.random() * 2 - 1
    if (this.seaLevel)
      this.seaBed(this.seaLevel)
  }

  private readonly visibility = (): void => {
    if (document.hidden) {
      this.tune?.audio?.pause()
      void this.ctx?.suspend().catch(() => {})
    }
    else {
      this.follow()
    }
  }

  get muted(): boolean {
    return muted
  }

  /** Sound on or off, for every egg (the header's switch does the same). */
  toggle(): void {
    sound.mute(!muted)
  }

  /** Takes up the mute: effects cut at once, music fades. */
  follow(): void {
    this.connect()
    const { ctx, out, band } = this
    if (!ctx || !out || !band || this.gone)
      return
    const t = ctx.currentTime
    out.gain.setTargetAtTime(muted
      ? 0
      : VOLUME, t, 0.02)
    band.gain.cancelScheduledValues(t)
    band.gain.setValueAtTime(band.gain.value, t)
    band.gain.linearRampToValueAtTime(muted
      ? 0
      : 1, t + (muted
      ? 0.9
      : 1.4))
    if (muted) {
      this.tune?.audio?.pause()
    }
    else if (!document.hidden) {
      void ctx.resume().catch(() => {})
      this.playMusic()
    }
  }

  /** Stream long songs. A muted visit never opens the file or decodes a full PCM buffer. */
  music(url: string, level = 0.3): void {
    this.tune = { url, level }
    this.playMusic()
  }

  private playMusic(): void {
    const { ctx, band, tune } = this
    if (!ctx || !band || !tune || this.gone || muted || document.hidden)
      return
    if (!tune.audio) {
      const audio = new Audio()
      audio.loop = true
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0, ctx.currentTime)
      gain.gain.linearRampToValueAtTime(tune.level, ctx.currentTime + 3)
      ctx.createMediaElementSource(audio).connect(gain).connect(band)
      audio.src = tune.url
      tune.audio = audio
    }
    void tune.audio.play().catch(() => {})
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
      if (!on)
        return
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

  /** Two slightly detuned voices behind the page. Travel opens the upper harmonics. */
  space(speed: number, depth: number): void {
    const { ctx, out } = this
    if (!ctx || !out || this.gone || muted || document.hidden)
      return
    const t = ctx.currentTime
    if (!this.drone) {
      const gain = ctx.createGain()
      gain.gain.value = 0
      const filter = ctx.createBiquadFilter()
      filter.frequency.value = 220
      filter.Q.value = 0.3
      filter.connect(gain).connect(out)
      // Octaves and fifths, with a faint ninth partial for the air above them.
      const partials = new Float32Array(13)
      partials.set([1, 0.55, 0.33, 0.18], 1)
      partials[6] = 0.16
      partials[8] = 0.12
      partials[9] = 0.08
      partials[12] = 0.06
      const wave = ctx.createPeriodicWave(new Float32Array(partials.length), partials, { disableNormalization: true })
      for (const side of [-1, 1]) {
        const voice = ctx.createOscillator()
        voice.setPeriodicWave(wave)
        voice.frequency.value = 55 + side * 0.033
        const pan = ctx.createStereoPanner()
        pan.pan.value = side * 0.58
        voice.connect(pan).connect(filter)
        voice.start()
      }
      this.drone = { gain, filter, next: t }
    }
    // Slow envelopes need only a few targets per second, even at 120 Hz.
    if (t < this.drone.next)
      return
    this.drone.next = t + 0.09
    const motion = Math.max(0, Math.min(1, speed))
    const swell = Math.sin(0.51 * t + depth * 0.7)
    this.drone.gain.gain.setTargetAtTime(0.014 + 0.003 * swell + 0.005 * motion, t, 0.48)
    this.drone.filter.frequency.setTargetAtTime(275 + 85 * swell + 530 * motion, t, 0.28)
    this.wind(0.14 * motion)
  }

  /** An inharmonic glass strike and its faint, late reflection. */
  spacePing(): void {
    if (muted || this.gone || document.hidden)
      return
    const t = this.now
    this.tone('sine', 440, t, 1.9, 0.058)
    this.tone('sine', 1176, t, 0.95, 0.019)
    this.tone('sine', 2231, t, 0.38, 0.007)
    this.tone('sine', 439.3, t + 0.19, 2.1, 0.012)
  }

  /** A missile coming down for `dur` s: a falling whistle over a rising hiss of air. */
  incoming(dur: number): void {
    const { ctx, out, noise } = this
    if (!ctx || !out || !noise)
      return
    const t = this.now
    const end = t + dur
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(1900, t)
    osc.frequency.exponentialRampToValueAtTime(420, end)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.05, t + dur * 0.35)
    g.gain.exponentialRampToValueAtTime(0.11, end - 0.04)
    g.gain.exponentialRampToValueAtTime(0.0001, end)
    osc.connect(g).connect(out)
    osc.start(t)
    osc.stop(end + 0.02)
    const air = ctx.createBufferSource()
    air.buffer = noise
    air.loop = true
    const band = ctx.createBiquadFilter()
    band.type = 'bandpass'
    band.Q.value = 1.5
    band.frequency.setValueAtTime(3200, t)
    band.frequency.exponentialRampToValueAtTime(900, end)
    const ag = ctx.createGain()
    ag.gain.setValueAtTime(0.0001, t)
    ag.gain.exponentialRampToValueAtTime(0.07, end - 0.04)
    ag.gain.exponentialRampToValueAtTime(0.0001, end)
    air.connect(band).connect(ag).connect(out)
    air.start(t)
    air.stop(end + 0.02)
  }

  /**
   * The blast: a sharp crack, a deep thump you feel more than hear, a roar rolling off into a long
   * low rumble, and debris pattering down after.
   */
  explode(): void {
    const { ctx, out, noise } = this
    if (!ctx || !out || !noise)
      return
    const t = this.now
    this.burst(t, 0.09, 1, 'highpass', 1800, 0.7)
    this.burst(t, 0.25, 0.9, 'bandpass', 900, 0.8)
    this.tone('sine', 85, t, 1.1, 0.9, 26)
    this.tone('triangle', 140, t, 0.45, 0.35, 45)
    // the roar and the rumble, one long swept noise
    const src = ctx.createBufferSource()
    src.buffer = noise
    src.loop = true
    const low = ctx.createBiquadFilter()
    low.type = 'lowpass'
    low.Q.value = 0.9
    low.frequency.setValueAtTime(2600, t)
    low.frequency.exponentialRampToValueAtTime(420, t + 0.5)
    low.frequency.exponentialRampToValueAtTime(110, t + 3.2)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(1.1, t + 0.015)
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.6)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.6)
    src.connect(low).connect(g).connect(out)
    src.start(t, Math.random() * 0.5)
    src.stop(t + 3.7)
    // bits coming down
    for (let i = 0; i < 26; i++) {
      const at = t + 0.35 + Math.random() ** 1.6 * 1.8
      this.burst(at, 0.02 + Math.random() * 0.04, 0.06 + Math.random() * 0.12, 'bandpass', 1500 + Math.random() * 3500, 3)
    }
  }

  /** Fire crackling: one snap. */
  crackle(): void {
    const t = this.now
    this.burst(t, 0.012 + Math.random() * 0.03, 0.08 + Math.random() * 0.14, 'bandpass', 2200 + Math.random() * 3800, 2.5)
  }

  /** A chip of debris skittering on the floor. */
  tick(): void {
    const t = this.now
    this.burst(t, 0.015, 0.05 + Math.random() * 0.06, 'highpass', 3500 + Math.random() * 2500, 1)
  }

  /** One playing card falling onto another in a riffle: a short papery snap. */
  snap(): void {
    const t = this.now
    this.burst(t, 0.014 + Math.random() * 0.01, 0.16 + Math.random() * 0.12, 'bandpass', 2300 + Math.random() * 1600, 1.4)
  }

  /** Snow knocked about: a soft hush, bigger ones lower and longer. */
  puff(size: number): void {
    const k = Math.max(0, Math.min(1, size))
    const t = this.now
    this.burst(t, 0.1 + k * 0.28, 0.1 + k * 0.3, 'lowpass', 1500 - k * 800, 0.7)
    if (k > 0.4)
      this.tone('sine', 120, t, 0.18, 0.12 * k, 60)
  }

  /** A cat's meow: a voice that rises and falls through two formants, `pitch` about 1. */
  meow(pitch = 1, long = 0.5): void {
    const { ctx, out } = this
    if (!ctx || !out)
      return
    const t = this.now
    const dur = long + Math.random() * 0.15
    const f0 = 470 * pitch
    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.setValueAtTime(f0, t)
    osc.frequency.linearRampToValueAtTime(f0 * 1.45, t + dur * 0.35)
    osc.frequency.linearRampToValueAtTime(f0 * 0.95, t + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.11, t + 0.05)
    g.gain.setValueAtTime(0.11, t + dur * 0.6)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    // "mi-": the mouth opening, then "-ow" closing
    const a = ctx.createBiquadFilter()
    a.type = 'bandpass'
    a.Q.value = 4
    a.frequency.setValueAtTime(900, t)
    a.frequency.linearRampToValueAtTime(1500, t + dur * 0.4)
    a.frequency.linearRampToValueAtTime(800, t + dur)
    const b = ctx.createBiquadFilter()
    b.type = 'bandpass'
    b.Q.value = 6
    b.frequency.setValueAtTime(2600, t)
    b.frequency.linearRampToValueAtTime(3100, t + dur * 0.4)
    b.frequency.linearRampToValueAtTime(2200, t + dur)
    const bg = ctx.createGain()
    bg.gain.value = 0.5
    osc.connect(a).connect(g)
    osc.connect(b).connect(bg).connect(g)
    g.connect(out)
    osc.start(t)
    osc.stop(t + dur + 0.05)
  }

  /** A purr, `level` 0–1: call every frame; it fades in and out by itself. */
  purr(level: number): void {
    const { ctx, out, noise } = this
    if (!ctx || !out || !noise)
      return
    if (!this.rumble) {
      if (level <= 0)
        return
      // a low rumble of air, pulsing about 25 times a second
      const src = ctx.createBufferSource()
      src.buffer = noise
      src.loop = true
      const low = ctx.createBiquadFilter()
      low.type = 'lowpass'
      low.frequency.value = 380
      const pulse = ctx.createGain()
      pulse.gain.value = 0.5
      const lfo = ctx.createOscillator()
      lfo.type = 'triangle'
      lfo.frequency.value = 25
      const depth = ctx.createGain()
      depth.gain.value = 0.5
      lfo.connect(depth).connect(pulse.gain)
      const gain = ctx.createGain()
      gain.gain.value = 0
      src.connect(low).connect(pulse).connect(gain).connect(out)
      src.start()
      lfo.start()
      this.rumble = { gain }
    }
    const l = Math.max(0, Math.min(1, level))
    this.rumble.gain.gain.setTargetAtTime(l * 0.5, this.now, 0.25)
  }

  /** A paw patting something: a soft tap. */
  pat(): void {
    const t = this.now
    this.burst(t, 0.035, 0.35, 'bandpass', 1500 + Math.random() * 500, 1.2)
  }

  /** A paw swiping through the air. */
  swish(): void {
    const t = this.now
    this.burst(t, 0.09, 0.12, 'bandpass', 2600 + Math.random() * 800, 0.8)
  }

  /** A noise source from `at`, looped, through a fresh filter; the caller shapes the gain. */
  private hiss(at: number, dur: number, type: BiquadFilterType, freq: number, q: number, pan = 0, buffer = this.noise): { f: BiquadFilterNode, g: GainNode } | null {
    const { ctx, out } = this
    if (!ctx || !out || !buffer)
      return null
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.loop = true
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    f.Q.value = q
    const g = ctx.createGain()
    g.gain.value = 0
    const p = ctx.createStereoPanner()
    p.pan.value = Math.max(-1, Math.min(1, pan))
    src.connect(f).connect(g).connect(p).connect(out)
    src.start(at, Math.random() * (buffer.duration - 0.5))
    src.stop(at + dur + 0.05)
    return { f, g }
  }

  private pink: AudioBuffer | null = null
  /**
   * Soft noise for water, made once: pink (gentler than white, which sounds like a radio between
   * stations), a few seconds of it and different in each ear, so it sounds wide and doesn't loop.
   */
  private get water(): AudioBuffer | null {
    const { ctx } = this
    if (!ctx)
      return null
    if (!this.pink) {
      const len = ctx.sampleRate * 6
      const buf = ctx.createBuffer(2, len, ctx.sampleRate)
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch)
        let b0 = 0
        let b1 = 0
        let b2 = 0
        let b3 = 0
        let b4 = 0
        let b5 = 0
        let b6 = 0
        for (let i = 0; i < len; i++) {
          // Paul Kellet's pink filter
          const w = Math.random() * 2 - 1
          b0 = 0.99886 * b0 + w * 0.0555179
          b1 = 0.99332 * b1 + w * 0.0750759
          b2 = 0.969 * b2 + w * 0.153852
          b3 = 0.8665 * b3 + w * 0.3104856
          b4 = 0.55 * b4 + w * 0.5329522
          b5 = -0.7616 * b5 - w * 0.016898
          d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11
          b6 = w * 0.115926
        }
      }
      this.pink = buf
    }
    return this.pink
  }

  /** A sonar pulse, two distant echoes, and a rising chord on contact. */
  divePing(hit: boolean): void {
    const t = this.now
    for (let i = 0; i < 3; i++)
      this.tone('sine', 880 - i * 3, t + i * 0.29, 1.2, 0.064 * 0.35 ** i, 866)
    if (hit) {
      for (const [i, hz] of [587, 740, 880, 1175].entries())
        this.tone('sine', hz, t + 0.12 + i * 0.085, 1.15, 0.046, hz * 1.005)
    }
  }

  /** A bending whale song. In the trench a lower, slower voice answers. */
  diveCall(giant: boolean): void {
    const { ctx, out } = this
    if (!ctx || !out || muted)
      return
    const t = this.now
    const dur = giant ? 4.8 : 3.2
    const pitch = giant ? 66 : 172
    // Slightly stretched harmonics carry the low call on small speakers.
    for (const [i, ratio] of [1, 2.013, 3.024].entries()) {
      const voice = ctx.createOscillator()
      const g = ctx.createGain()
      const at = t + i * 0.06
      const f = pitch * ratio
      voice.frequency.setValueAtTime(f, at)
      voice.frequency.exponentialRampToValueAtTime(f * (giant ? 0.86 : 1.62), at + dur * 0.27)
      voice.frequency.exponentialRampToValueAtTime(f * (giant ? 0.71 : 1.55), at + dur * 0.44)
      voice.frequency.exponentialRampToValueAtTime(f * (giant ? 0.52 : 0.76), at + dur)
      g.gain.setValueAtTime(0, at)
      g.gain.linearRampToValueAtTime((giant ? 0.105 : 0.065) * 0.43 ** i, at + dur * 0.22)
      g.gain.setTargetAtTime(0, at + dur * 0.38, dur * 0.105)
      voice.connect(g).connect(out)
      voice.start(at)
      voice.stop(at + dur)
    }
  }

  /** Short, irregular strings of bubbles slipping through the screw. */
  bubbles(speed: number): void {
    const k = Math.max(0, Math.min(1, speed))
    let t = this.now
    const base = 260 + Math.random() * 190
    for (let i = 0; i < 2 + Math.round(k * 2); i++) {
      const f = base + i * (70 + Math.random() * 95)
      this.tone('sine', f, t, 0.095, 0.022 + 0.022 * k, f * 2.2)
      t += 0.035 + Math.random() * 0.055
    }
  }

  /** The sea, always there under the waves: a low, slowly breathing wash; `level` 0–1. */
  seaBed(level: number): void {
    this.seaLevel = level
    const { ctx, out } = this
    const water = this.water
    if (!ctx || !out || !water)
      return
    if (!this.sea) {
      if (level <= 0)
        return
      const src = ctx.createBufferSource()
      src.buffer = water
      src.loop = true
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 520
      filter.Q.value = 0.3
      const gain = ctx.createGain()
      gain.gain.value = 0
      // it breathes, slowly
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 0.09
      const depth = ctx.createGain()
      depth.gain.value = 160
      lfo.connect(depth).connect(filter.frequency)
      src.connect(filter).connect(gain).connect(out)
      src.start()
      lfo.start()
      this.sea = { gain, filter }
    }
    const l = Math.max(0, Math.min(1, level))
    this.sea.gain.gain.setTargetAtTime(l * 0.22, this.now, 1.5)
  }

  /**
   * A wave: it gathers for `lead` s, spills over into a soft roar at its height, and runs out in a
   * long, darkening wash. Only filtered pink noise and slow curves: no thump, no hiss on top.
   * `power` 0–1, `pan` -1 (left) to 1.
   */
  wave(lead: number, power = 1, pan = 0): void {
    const water = this.water
    const t = this.now
    const k = Math.max(0.2, Math.min(1, power))
    const top = t + lead
    const end = top + 6
    const body = this.hiss(t, end - t, 'lowpass', 380, 0.4, pan * 0.5, water)
    if (body) {
      const g = body.g.gain
      g.setValueAtTime(0, t)
      g.linearRampToValueAtTime(0.1 * k, top - 0.5)
      g.linearRampToValueAtTime(0.38 * k, top + 0.25)
      g.setTargetAtTime(0, top + 0.35, 1.3)
      const f = body.f.frequency
      f.setValueAtTime(380, t)
      f.linearRampToValueAtTime(800, top - 0.5)
      f.linearRampToValueAtTime(1700, top + 0.2)
      f.setTargetAtTime(330, top + 0.4, 1.4)
    }
    // the foam running up the sand: a gentle, airy wash, never brighter than the wave
    const foam = this.hiss(top, end - top, 'bandpass', 1500, 0.35, pan * 0.7, water)
    if (foam) {
      const g = foam.g.gain
      g.setValueAtTime(0, top)
      g.linearRampToValueAtTime(0.12 * k, top + 0.7)
      g.setTargetAtTime(0, top + 0.9, 1.1)
      foam.f.frequency.setValueAtTime(1700, top)
      foam.f.frequency.setTargetAtTime(1000, top + 0.8, 1.5)
    }
  }

  /** A gull's cry: `n` raucous "kyow"s, each a little lower; `pan` -1 to 1, `pitch` about 1. */
  gull(n = 2, pan = 0, pitch = 1): void {
    const { ctx, out } = this
    if (!ctx || !out)
      return
    const p = ctx.createStereoPanner()
    p.pan.value = Math.max(-1, Math.min(1, pan))
    p.connect(out)
    let t = this.now + 0.02
    for (let i = 0; i < n; i++) {
      const dur = (i === 0
        ? 0.32
        : 0.2) + Math.random() * 0.06
      const f0 = (1250 - i * 60) * pitch * (0.95 + Math.random() * 0.1)
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(f0, t)
      osc.frequency.linearRampToValueAtTime(f0 * 1.3, t + dur * 0.25)
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.62, t + dur)
      // a rasp: the voice fluttering fast
      const rasp = ctx.createOscillator()
      rasp.frequency.value = 55 + Math.random() * 20
      const raspDepth = ctx.createGain()
      raspDepth.gain.value = 0.35
      const voice = ctx.createGain()
      voice.gain.value = 0.65
      rasp.connect(raspDepth).connect(voice.gain)
      const formant = ctx.createBiquadFilter()
      formant.type = 'bandpass'
      formant.Q.value = 2.2
      formant.frequency.setValueAtTime(2300, t)
      formant.frequency.linearRampToValueAtTime(1500, t + dur)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.13, t + 0.03)
      g.gain.setValueAtTime(0.13, t + dur * 0.5)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      osc.connect(voice).connect(formant).connect(g).connect(p)
      osc.start(t)
      rasp.start(t)
      osc.stop(t + dur + 0.02)
      rasp.stop(t + dur + 0.02)
      t += dur + 0.06 + Math.random() * 0.05
    }
  }

  /** Wings beating as a bird takes off: a few quick soft whumps. */
  flutter(): void {
    let t = this.now
    for (let i = 0; i < 4; i++) {
      this.burst(t, 0.07, 0.16 - i * 0.025, 'bandpass', 700 + Math.random() * 300, 0.9)
      t += 0.075 + Math.random() * 0.02
    }
  }

  /** Something set down on the water: a little plop, `size` 0–1. */
  plop(size = 0.5): void {
    const k = Math.max(0, Math.min(1, size))
    const t = this.now
    this.tone('sine', 520 - k * 220, t, 0.09 + k * 0.05, 0.08 + k * 0.06, 1100 - k * 400)
    this.burst(t + 0.01, 0.12 + k * 0.1, 0.05 + k * 0.06, 'bandpass', 1800, 1)
  }

  /** Thrown into the water, or lifted out of it: a splash and its drips, `power` 0–1. */
  splash(power = 0.5): void {
    const k = Math.max(0.1, Math.min(1, power))
    const t = this.now
    const body = this.hiss(t, 0.5 + k * 0.4, 'bandpass', 1400, 0.7)
    if (body) {
      body.g.gain.setValueAtTime(0.0001, t)
      body.g.gain.exponentialRampToValueAtTime(0.3 * k, t + 0.02)
      body.g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4 + k * 0.4)
      body.f.frequency.setValueAtTime(900, t)
      body.f.frequency.exponentialRampToValueAtTime(3000, t + 0.4)
    }
    for (let i = 0, n = 2 + Math.round(k * 4); i < n; i++) {
      const at = t + 0.12 + Math.random() * (0.3 + k * 0.4)
      const f = 900 + Math.random() * 900
      this.tone('sine', f, at, 0.05, 0.03 + Math.random() * 0.03, f * 1.8)
    }
  }

  /** Something landing on dry sand: a soft, dull thump, `power` 0–1. */
  sand(power = 0.5): void {
    const k = Math.max(0.1, Math.min(1, power))
    const t = this.now
    this.burst(t, 0.12 + k * 0.1, 0.2 * k + 0.05, 'lowpass', 600, 0.7)
    this.tone('sine', 110, t, 0.12, 0.12 * k, 60)
  }

  /** A beach ball: a hollow, rubbery bonk, `power` 0–1. */
  bonk(power = 1): void {
    const k = Math.max(0.1, Math.min(1, power))
    const t = this.now
    this.tone('sine', 240 + Math.random() * 30, t, 0.16, 0.22 * k, 150)
    this.tone('triangle', 520, t, 0.05, 0.05 * k, 300)
    this.burst(t, 0.03, 0.12 * k, 'bandpass', 900, 1.5)
  }

  /** A beach umbrella's canvas snapping in the wind. */
  flap(): void {
    const t = this.now
    this.burst(t, 0.06, 0.16, 'bandpass', 1100 + Math.random() * 400, 1)
    this.burst(t + 0.09, 0.08, 0.1, 'bandpass', 900 + Math.random() * 300, 1)
  }

  /** A crab's legs on wet sand: a couple of tiny clicks. */
  click(): void {
    const t = this.now
    for (let i = 0; i < 3; i++)
      this.burst(t + i * 0.045 + Math.random() * 0.02, 0.01, 0.04 + Math.random() * 0.03, 'highpass', 4500 + Math.random() * 2000, 1)
  }

  /** A cricket at night: one trill of three quick chirps, `pan` -1 to 1. */
  chirp(pan = 0): void {
    const { ctx, out } = this
    if (!ctx || !out)
      return
    const p = ctx.createStereoPanner()
    p.pan.value = Math.max(-1, Math.min(1, pan))
    p.connect(out)
    const f = 4300 + Math.random() * 500
    for (let i = 0; i < 3; i++) {
      const at = this.now + i * 0.06
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.value = f
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, at)
      g.gain.exponentialRampToValueAtTime(0.025, at + 0.008)
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.04)
      osc.connect(g).connect(p)
      osc.start(at)
      osc.stop(at + 0.05)
    }
  }

  dispose(): void {
    if (this.gone)
      return
    this.gone = true
    live.delete(this)
    changed()
    document.removeEventListener('visibilitychange', this.visibility)
    const { ctx, band } = this
    if (!ctx || !band)
      return
    const audio = this.tune?.audio
    const fade = audio && !audio.paused && !document.hidden
      ? 0.45
      : 0.05
    const t = ctx.currentTime
    this.out?.gain.setTargetAtTime(0, t, 0.02)
    band.gain.cancelScheduledValues(t)
    band.gain.setValueAtTime(band.gain.value, t)
    band.gain.linearRampToValueAtTime(0, t + fade)
    const release = (): void => {
      if (audio) {
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
      }
      void ctx.close().catch(() => {})
    }
    if (document.hidden || ctx.state !== 'running')
      release()
    else
      setTimeout(release, fade * 1000 + 50)
  }
}
