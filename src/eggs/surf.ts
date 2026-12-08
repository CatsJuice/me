import type { Ground, Person } from './life'
import type { Light } from './paint'
import type { Dress } from './raft'
import type { Piece } from './stage'
import type { Egg } from './types'
import { springAt } from '../core/spring'
import { drawBeach, drawCrab, drawFlames, drawGull, drawUmbrella, duneToe, random, shakeUmbrella } from './beach'
import { arrive, drawBall, drawPerson, greet, kick, moveBall, movePeople, personAt, Prints } from './life'
import { nightfall, nightMask } from './paint'
import { dress } from './raft'
import { Sfx } from './sfx'

/** Everything worth tuning, in one place. Distances in CSS px, times in seconds. */
const TUNE = {
  /** Where the water's edge rests, as a share of the screen's height. */
  shore: 0.4,
  /** Waves in flight at once, and seconds for each to come in from the far edge and wash back. */
  waves: 3,
  period: 10.5,
  /** Share of a wave's life spent coming in; the rest is running up the sand and back. */
  travel: 0.74,
  /** Where waves start, as a share of the water's height from the shore. */
  reach: 0.7,
  /** How far up the sand a wave runs. */
  runup: 54,
  /** Board tilt per unit of water slope, and the most it tilts (rad). */
  tilt: 7,
  maxTilt: 0.42,
  /** How hard a wave carries boards along, and the pull back to each board's spot. */
  carry: 1.2,
  anchor: 0.7,
  damping: 1.4,
  /** Share of the water the boards may cover (they shrink to fit). */
  fill: 0.36,
  /** Chance each wave washes up a crab (or two), and the most crabs about at once. */
  crabs: 0.6,
  maxCrabs: 6,
  /** Longest side of a board on the water, px. */
  maxBoard: 170,
  /** Room round each raft's edge (the lashings stick out a little), px. */
  rim: 2,
  /** Width of one log on screen, px. */
  pole: 15,
}

/**
 * Most cards that become rafts (the shader keeps two vec4 per raft; 64 stays well inside WebGL2's
 * guaranteed 224 fragment uniform vectors). Any beyond this are hidden while the egg plays.
 */
const MAX_BOARDS = 64

/** Seconds before a wave reaches the sand that its sound starts: it swells, then breaks 0.9s out. */
const WAVE_LEAD = 3.2

function smooth(x: number): number {
  const k = Math.min(1, Math.max(0, x))
  return k * k * (3 - 2 * k)
}
const fract = (x: number): number => x - Math.floor(x)

/**
 * The waves, in JS, as the shader draws them (keep the two in step), so boards ride what you
 * see. `s` is distance out to sea from the resting shoreline, px.
 */
class Sea {
  readonly far: number
  constructor(readonly H: number) {
    this.far = (H - H * TUNE.shore) * TUNE.reach
  }

  base(x: number): number {
    return this.H * TUNE.shore + 26 * Math.sin(x * 0.0023 + 0.7) + 12 * Math.sin(x * 0.0061 + 1.3) + 6 * Math.sin(x * 0.017 + 0.4)
  }

  /** Wave `i`: how far it has come (0 → 1 on arrival), how far out its crest is, how hard it breaks. */
  front(i: number, x: number, t: number): { k: number, d: number, brk: number, amp: number } {
    const ph = t / TUNE.period + i / TUNE.waves
    const cyc = Math.floor(ph)
    const k = fract(ph) / TUNE.travel
    const bend = 16 * Math.sin(x * 0.0045 + i * 2.1 + cyc * 1.7) + 9 * Math.sin(x * 0.012 + cyc * 0.9 + i)
    const d = this.far * (1 - k) + bend * (1 - k * 0.7)
    const brk = smooth((k - 0.45) / 0.4)
    const amp = (0.5 + 0.5 * k) * smooth(k / 0.1) * (1 - smooth((k - 0.93) / 0.07))
    return { k, d, brk, amp }
  }

  /** Waves that reached the shore between two moments. */
  arrivals(from: number, to: number): number[] {
    const out: number[] = []
    for (let i = 0; i < TUNE.waves; i++) {
      const a = from / TUNE.period + i / TUNE.waves - TUNE.travel
      const b = to / TUNE.period + i / TUNE.waves - TUNE.travel
      if (Math.floor(a) !== Math.floor(b))
        out.push(i)
    }
    return out
  }

  /** How far up the sand the water is, px above the resting shoreline. */
  runup(x: number, t: number): number {
    let r = 0
    for (let i = 0; i < TUNE.waves; i++) {
      const ph = t / TUNE.period + i / TUNE.waves
      const f = fract(ph)
      if (f < TUNE.travel)
        continue
      const u = (f - TUNE.travel) / (1 - TUNE.travel)
      const up = u < 0.22
        ? smooth(u / 0.22)
        : 1 - smooth((u - 0.22) / 0.78)
      r = Math.max(r, TUNE.runup * up * (0.75 + 0.25 * Math.sin(x * 0.007 + i * 1.3 + Math.floor(ph) * 2)))
    }
    return r
  }

  /** Water height at a point (crests ~1). */
  height(x: number, y: number, t: number): number {
    const s = y - this.base(x)
    let h = 0
    for (let i = 0; i < TUNE.waves; i++) {
      const f = this.front(i, x, t)
      if (f.k > 1)
        continue
      const z = s - f.d
      h += f.amp * (z < 0
        ? Math.exp(-(z * z) / (22 * 22))
        : Math.exp(-(z * z) / (60 * 60)))
    }
    return h
  }
}

const FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uDpr, uTime, uShore, uFar, uNight;
// Lights at night (a fire, lamps, windows): position (px), reach (px), brightness.
uniform vec4 uLight[8];
uniform int uLights;
// Where the dune comes down to the beach, on average (px).
uniform float uDune;
uniform vec4 uBoard[${MAX_BOARDS}];
uniform vec4 uBoardB[${MAX_BOARDS}];
uniform int uCount;
out vec4 o;

#define WAVES ${TUNE.waves}
const float PERIOD = ${TUNE.period.toFixed(3)};
const float TRAVEL = ${TUNE.travel.toFixed(3)};
const float RUNUP = ${TUNE.runup.toFixed(1)};

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash2(vec2 p) { p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= .5; } return s; }

// Foam's look: a net of bubbles (the edges between Voronoi cells), the cells slowly churning.
float cells(vec2 p, float t) {
  vec2 i = floor(p), f = fract(p);
  float d1 = 8., d2 = 8.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y);
    vec2 h = hash2(i + g);
    vec2 r = g + .5 + .4 * sin(t + 6.2831 * h) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return 1. - smoothstep(0., .16, sqrt(d2) - sqrt(d1));
}

// Distance to the nearest edge between cells: small near an edge. Caustics are bright there.
float cellEdge(vec2 p, float t) {
  vec2 i = floor(p), f = fract(p);
  float d1 = 8., d2 = 8.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y);
    vec2 h = hash2(i + g);
    vec2 r = g + .5 + .4 * sin(t + 6.2831 * h) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return sqrt(d2) - sqrt(d1);
}

float base(float x) { return uShore + 26. * sin(x * .0023 + .7) + 12. * sin(x * .0061 + 1.3) + 6. * sin(x * .017 + .4); }

void front(int i, float x, out float k, out float d, out float brk, out float amp) {
  float ph = uTime / PERIOD + float(i) / float(WAVES);
  float cyc = floor(ph);
  k = fract(ph) / TRAVEL;
  float bend = 16. * sin(x * .0045 + float(i) * 2.1 + cyc * 1.7) + 9. * sin(x * .012 + cyc * .9 + float(i));
  d = uFar * (1. - k) + bend * (1. - k * .7);
  brk = smoothstep(.45, .85, k);
  amp = (.5 + .5 * k) * smoothstep(0., .1, k) * (1. - smoothstep(.93, 1., k));
}

// Up the sand: how far, and how far into its run-up and back (0 → 1; 2 when no wave is up).
float runup(float x, out float age) {
  float r = 0.;
  age = 2.;
  for (int i = 0; i < WAVES; i++) {
    float ph = uTime / PERIOD + float(i) / float(WAVES);
    float f = fract(ph);
    if (f < TRAVEL) continue;
    float u = (f - TRAVEL) / (1. - TRAVEL);
    float up = u < .22 ? smoothstep(0., 1., u / .22) : 1. - smoothstep(0., 1., (u - .22) / .78);
    float v = RUNUP * up * (.75 + .25 * sin(x * .007 + float(i) * 1.3 + floor(ph) * 2.));
    if (v > r) { r = v; age = u; }
  }
  return r;
}

// Swell height (crests ~1) and the foam the breaking waves leave (0 → 1).
float sea(vec2 p, out float foam) {
  float s = p.y - base(p.x);
  float h = 0.;
  foam = 0.;
  for (int i = 0; i < WAVES; i++) {
    float k, d, brk, amp;
    front(i, p.x, k, d, brk, amp);
    if (k > 1.) continue;
    float z = s - d;
    h += amp * (z < 0. ? exp(-z * z / 484.) : exp(-z * z / 3600.));
    // The breaking lip, bright and sharp on the shore side; a wake of foam behind it.
    float lip = exp(-abs(z + 6.) / (3. + 9. * brk)) * step(-30., z);
    float wake = z > 0. ? exp(-z / (14. + 90. * brk)) : 0.;
    foam = max(foam, brk * (lip * 1.3 + wake * .8) * (1. - smoothstep(.95, 1., k) * .5));
  }
  return h;
}

// Small ripples on top of the swell, for the light to play on.
float ripple(vec2 p) {
  return noise(p * .045 + uTime * vec2(.05, -.22)) * .6 + noise(p * .11 + uTime * vec2(-.12, -.3)) * .3 + noise(p * .23 - uTime * .35) * .1;
}

float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  float H = uRes.y / uDpr;
  float t = uTime;
  float b = base(p.x);
  float age;
  float run = runup(p.x, age);
  float edge = b - run + 5. * (fbm(vec2(p.x * .025, t * .35)) - .5);
  float s = p.y - b;    // out from the resting shore
  float d = p.y - edge; // into the water from its edge
  vec3 L = normalize(vec3(-.35, -.55, .76));
  vec3 sky = vec3(.62, .78, .93);

  // Only what this pixel shows: sand above the water's edge, water below (both, just at the edge).
  vec3 sand = vec3(0.);
  if (d < 2.) {
  // Dry sand, from high up: no grain to speak of, just soft undulations in the sun and faint
  // tone drifts. Low contrast is what makes it read as sand.
  float hs = fbm(p * .006) * 1.2 + fbm(p * .021) * .35;
  float hsx = fbm((p + vec2(3, 0)) * .006) * 1.2 + fbm((p + vec2(3, 0)) * .021) * .35 - hs;
  float hsy = fbm((p + vec2(0, 3)) * .006) * 1.2 + fbm((p + vec2(0, 3)) * .021) * .35 - hs;
  vec3 ns = normalize(vec3(-hsx * 6., -hsy * 6., 1.));
  float tone = fbm(p * .0025 + 11.);
  vec3 dry = mix(vec3(.91, .84, .70), vec3(.86, .77, .62), tone) * (.9 + .14 * dot(ns, L));
  dry *= .985 + .03 * hash(floor(p * 1.5));
  // The dune: its top paler, drier, combed into wind ripples; its face, turned from the sun, in
  // shade; a soft shadow along its foot. (Keep 'toe' in step with duneToe in beachfront.ts.)
  float toe = uDune + 5. * sin(p.x * .011 + 1.) + 3. * sin(p.x * .029);
  float onDune = 1. - smoothstep(toe - 1.5, toe + 1.5, p.y);
  float face = smoothstep(toe - 30., toe - 3., p.y) * onDune;
  float crest = onDune * (1. - face);
  dry = mix(dry, dry * 1.04 + vec3(.015, .015, .01), crest);
  dry *= 1. - crest * .035 * (.5 + .5 * sin((p.y + fbm(p * .03) * 16.) * .5 + p.x * .04));
  dry *= 1. - face * face * .2;
  dry *= 1. - .12 * exp(-max(p.y - toe, 0.) / 8.) * (1. - onDune);
  // Firmer, wave-combed sand below the high-water mark: darker, flatter, with faint swash marks.
  float reach = b - RUNUP;
  float damp = smoothstep(reach - 26., reach + 6., p.y);
  float marks = smoothstep(.45, .5, fract((p.y - b) * .045 + fbm(vec2(p.x * .01, p.y * .02)) * 1.4)) * .5 + .5;
  vec3 firm = mix(vec3(.80, .71, .56), vec3(.76, .67, .52), marks * .5);
  sand = mix(dry, firm, damp * .7);
  // Wet where the last wave reached: dark, and glossy with the sky while the film drains.
  float wetLine = b - run * 1. - 10.;
  float wet = smoothstep(reach + 4., b - 4., p.y);
  vec3 wetSand = vec3(.58, .49, .37);
  sand = mix(sand, wetSand, wet * .75);
  float film = (age < 1.2 ? 1. - age / 1.2 : 0.) * smoothstep(wetLine - 8., wetLine + 30., p.y) * (1. - step(0., d));
  sand = mix(sand, sand * .85 + sky * .25, film * .6);
  // A wrack line of dried seaweed and bits along the high-water mark.
  float wrack = exp(-abs(p.y - (reach - 8. + 10. * (noise(vec2(p.x * .02, 3.)) - .5))) / 3.5)
    * smoothstep(.5, .68, fbm(p * vec2(.05, .09)));
  sand = mix(sand, vec3(.34, .30, .20), wrack * .55);

  }

  vec3 col = vec3(0.), foamCol = vec3(.96), n = vec3(0., 0., 1.);
  float white = 0., spec = 0.;
  if (d > -2.) {
  // Water: the sea floor seen through it. Light loses red first, then green, so depth alone gives
  // the sandy-green shallows, the turquoise and the deep blue.
  float foam;
  float h = sea(p, foam);
  float f1;
  float hx = sea(p + vec2(2., 0.), f1) - h;
  float hy = sea(p + vec2(0., 2.), f1) - h;
  float r0 = ripple(p);
  float rx = ripple(p + vec2(2., 0.)) - r0;
  float ry = ripple(p + vec2(0., 2.)) - r0;
  n = normalize(vec3(-(hx * 7. + rx * 1.6), -(hy * 7. + ry * 1.6), 1.));
  float depth = clamp(max(d, 0.) / max(H - uShore, 1.), 0., 1.) + max(s, 0.) * .0006;
  // The floor, bent by the surface, with the sun focused into wavering caustics.
  vec2 q = p + n.xy * (6. + 60. * depth);
  float bedTone = fbm(q * .01);
  vec3 bed = mix(vec3(.86, .78, .62), vec3(.78, .70, .54), bedTone);
  bed *= .92 + .08 * sin(q.y * .09 + fbm(q * .02) * 6.);
  vec2 cq = q * .065;
  cq += vec2(fbm(cq * .5 + t * .1), fbm(cq * .5 - t * .08 + 4.)) * 1.3;
  float caus = exp(-cellEdge(cq + vec2(t * .2, t * .13), t * .9) * 16.) * .6
    + exp(-cellEdge(cq * 1.43 - vec2(t * .15, t * .1), t * 1.1) * 16.) * .4;
  caus *= .5 + fbm(q * .008 + t * .05);
  bed *= .85 + caus * .75 * (1. - smoothstep(0., .45, depth));
  float thick = depth * 1.8 + smoothstep(0., 40., d) * .05;
  vec3 trans = exp(-vec3(3.0, .95, .62) * thick);
  vec3 scatter = vec3(.04, .33, .44);
  vec3 water = bed * trans + scatter * (1. - trans);
  // Sand churned up where the waves break.
  float churn = (1. - smoothstep(.0, .35, depth)) * smoothstep(.3, .8, fbm(p * .01 + vec2(t * .04, t * .1)));
  water = mix(water, vec3(.55, .62, .50), churn * .22);
  // The surface: the swell's faces catch the sky, the ripples the sun.
  float fres = .02 + .5 * pow(1. - n.z, 2.);
  water = mix(water, sky, clamp(fres * 3., 0., .5));
  water *= .94 + .1 * dot(n, L);
  // Swell: crests stand lighter, troughs between them darker.
  water *= .86 + .26 * smoothstep(0., 1., h) * (1. - smoothstep(0., .3, -d));
  spec = pow(max(dot(n, normalize(L + vec3(0, 0, 1))), 0.), 400.);
  water += vec3(1., .97, .9) * spec * .7;

  // White water: thick and soft where waves break, thinning to clumps, then to a lace of
  // bubbles; a bright line at the water's edge.
  float spd = uFar / (TRAVEL * PERIOD);
  vec2 fp = vec2(p.x, p.y + t * spd * .8);
  fp += 30. * vec2(fbm(fp * .01 + 3.), fbm(fp * .01 - 5.)) - 15.;
  float puff = fbm(fp * .03 + vec2(0., t * .2));
  float net = cells(fp * .08, t * .6);
  float edgeLine = exp(-max(d, 0.) / 2.5) * step(-1.5, d);
  float sheet = (1. - step(0., s)) * step(0., d) * (age < 1. ? .1 + .35 * (1. - age) : 0.);
  // Old foam left in the surf zone drifts into marbled streaks along the shore.
  vec2 mp = vec2(p.x * .006, p.y * .028) + vec2(fbm(p * .004 + t * .02), fbm(p * .005 - t * .03)) * 2.2;
  float marble = 1. - abs(fbm(mp + vec2(0., t * .05)) * 2. - 1.);
  float surfZone = (1. - smoothstep(.05, .42, depth)) * smoothstep(0., 30., d);
  float resid = surfZone * smoothstep(.8, .93, marble) * (.55 + .45 * puff);
  float rho = max(foam * (.6 + .8 * puff), max(sheet, resid * .55));
  white = smoothstep(.32, .72, rho)
    + smoothstep(.22, .5, rho) * net * smoothstep(.35, .75, puff) * .45
    + edgeLine * (.55 + .45 * net);
  white = clamp(white, 0., 1.);
  // Foam has body: brighter on top, a little grey in its folds.
  foamCol = vec3(.96, .97, .97) * (.86 + .14 * puff) * (.95 + .08 * dot(n, L));
  col = mix(water, foamCol, white * .95);
  }

  // Boards: shadow on the floor or the sand, foam where they sit in the water.
  float shade = 0., ring = 0.;
  for (int i = 0; i < ${MAX_BOARDS}; i++) {
    if (i >= uCount) break;
    vec4 bd = uBoard[i];
    vec4 e = uBoardB[i];
    mat2 r = mat2(cos(e.x), -sin(e.x), sin(e.x), cos(e.x));
    vec2 off = vec2(8., 12.) * (1. + e.w * .8);
    float sd = box(r * (p - bd.xy - off), bd.zw, e.y);
    shade = max(shade, (1. - smoothstep(-12., 18. + e.w * 10., sd)) * e.z);
    float s2 = box(r * (p - bd.xy), bd.zw, e.y);
    ring = max(ring, exp(-max(s2, 0.) / 3.) * step(0., s2) * e.z);
  }
  // The bubbles clinging round them: worked out once, and only where there's a rim to show.
  if (ring > .01 && d > -2.) ring *= .35 + .65 * cells(p * .12, t * 2.);
  float inWater = smoothstep(-1.5, 1.5, d);
  vec3 outc = mix(sand, col, inWater);
  outc *= 1. - shade * mix(.22, .38, inWater);
  outc = mix(outc, foamCol, ring * .6 * inWater);

  // Night: moonlit. Colour mostly drains away but the sand stays a little warm; the foam stays
  // pale; the moon, low over the sea, lays a path of glitter on the water.
  if (uNight > 0.) {
  float lum = dot(outc, vec3(.3, .55, .15));
  vec3 night = mix(vec3(lum), outc, .5) * mix(vec3(.30, .36, .52), vec3(.42, .40, .44), 1. - inWater);
  float Wd = uRes.x / uDpr;
  float path = exp(-pow((p.x - Wd * .68 - (p.y - H) * .15) / (Wd * .07 + (H - p.y) * .05), 2.)) * inWater;
  float glint = pow(max(dot(n, normalize(vec3(.0, .75, .65) + vec3(0, 0, 1))), 0.), 24.);
  night += vec3(.85, .88, 1.) * (glint * 1.6 * path + path * .05);
  night += vec3(.7, .78, .95) * (white * inWater * .28 + spec * .3 * inWater);
  // Warm light on the sand round each lamp, window and fire.
  float warm = 0.;
  for (int i = 0; i < 8; i++) {
    if (i >= uLights) break;
    vec4 l = uLight[i];
    float ld = length(p - l.xy);
    warm += l.w * (exp(-ld / l.z) * .55 + exp(-ld / (l.z * 2.6)) * .12);
  }
  night += vec3(1., .55, .25) * warm * (1. - inWater * .6);
  outc = mix(outc, night, uNight);
  }
  o = vec4(outc, 1.);
}
`

const VERT = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`

interface Board {
  piece: Piece
  /** Centre, viewport px, and velocity, px/s. */
  x: number
  y: number
  vx: number
  vy: number
  /** Where it drifts back to. */
  ax: number
  ay: number
  scale: number
  /** Its turn on the water (rad) and how fast that changes. */
  turn: number
  spin: number
  /** Half size as drawn (wood rim included), px. */
  hw: number
  hh: number
  /** Seconds until it starts its trip out to the water, and time since it did. */
  delay: number
  age: number
  /** Smoothed water height under it, for its lift. */
  lift: number
  beached: boolean
  /** Put on the sand by hand: it stays there. Washed up by a wave, it slides back in. */
  dropped: boolean
  /** Its raft look. */
  dress: Dress | null
}

/**
 * Surf: seen from above, the page turns into a beach, sand above and sea below. Waves roll in,
 * break into foam, run up the sand and wash back; every card floats out as a wooden board that
 * rides and tilts on the swell and gets carried by the breakers. Grab a board to move or throw it;
 * drop it on the sand and it stays beached.
 */
const surf: Egg = {
  id: 'surf',
  start(stage) {
    const { width: W, height: H } = stage
    // Big screens get the shader at 1×: it is the costliest thing on the page, every pixel, every frame.
    const layer = stage.layerGL({
      place: 'back',
      fade: 700,
      maxDpr: W * H > 1.2e6
        ? 1
        : 1.25,
    })
    if (!layer) {
      stage.end()
      return
    }
    const { gl, dpr, canvas } = layer
    const program = link(gl, VERT, FRAG)
    const u = (name: string): WebGLUniformLocation | null => gl.getUniformLocation(program, name)
    const loc = {
      res: u('uRes'),
      dpr: u('uDpr'),
      time: u('uTime'),
      shore: u('uShore'),
      far: u('uFar'),
      night: u('uNight'),
      light: u('uLight'),
      lights: u('uLights'),
      dune: u('uDune'),
      board: u('uBoard'),
      boardB: u('uBoardB'),
      count: u('uCount'),
    }
    const vao = gl.createVertexArray()
    const sea = new Sea(H)
    // The sound of it: the sea always, each wave breaking, gulls, splashes; crickets at night.
    const sfx = new Sfx()
    sfx.seaBed(1)
    /** -1 (left edge) to 1, for where on screen a sound comes from. */
    const panAt = (x: number): number => (x / W) * 2 - 1
    let nextCry = 4 + Math.random() * 6
    let nextChirp = 1 + Math.random() * 2
    let lastPlop = -1

    // Footprints in the sand; the beach's things, drawn once; then a layer for all that moves.
    // No fade-in: its opacity is how faint the prints are (fainter at night).
    const printLayer = stage.layer2d({ place: 'back' })
    const props = stage.layer2d({ place: 'back', fade: 900 })
    const sandBottom = Math.min(...Array.from({ length: 24 }, (_, i) => sea.base((i / 23) * W))) - TUNE.runup - 16
    const dune = Math.max(58, H * 0.085)
    const seed = Math.floor(Math.random() * 1e9)
    const beachArea = {
      width: W,
      height: H,
      dune,
      top: dune + 14,
      bottom: sandBottom,
      wrack: (x: number) => sea.base(x) - TUNE.runup - 8,
      shore: (x: number) => sea.base(x),
    }
    let night = stage.dark
    let beach = drawBeach(props.ctx, printLayer.ctx, beachArea, random(seed), night, props.dpr)
    let lights: Light[] = []
    let mask: HTMLCanvasElement | null = null
    const uLight = new Float32Array(8 * 4)
    const prints = new Prints(printLayer.ctx, W, H)
    /** Everything that differs between day and night, beyond what's drawn live each frame. */
    function light(): void {
      lights = [...beach.lights]
      if (beach.fire) {
        lights.unshift({
          x: beach.fire.x,
          y: beach.fire.y,
          r: 70,
          power: 1,
        })
      }
      mask = night
        ? nightMask(W, H, lights)
        : null
      if (mask)
        nightfall(props.ctx, W, H, mask)
      uLight.fill(0)
      lights.slice(0, 8).forEach((l, i) => uLight.set([l.x, l.y, l.r, l.power], i * 4))
      // By moonlight the prints are only faint dents.
      printLayer.canvas.style.opacity = night
        ? '0.4'
        : ''
    }
    light()
    let time = 0
    const ground: Ground = {
      W,
      H,
      top: x => duneToe(x, dune) + 6,
      shore: x => sea.base(x),
      edge: x => sea.base(x) - sea.runup(x, time),
      swash: x => -(sea.runup(x, time) - sea.runup(x, time - 0.05)) / 0.05,
    }
    const people: Person[] = []
    const crowd = (): number => night
      ? 1
      : Math.max(2, Math.min(5, Math.round(W / 420)))
    const personSize = Math.max(18, Math.min(28, (sandBottom - dune) * 0.19))
    for (let i = 0; i < Math.ceil(crowd() / 2); i++)
      people.push(arrive(beach, ground, personSize, true))
    let nextArrival = 2 + Math.random() * 3
    const critters = stage.layer2d({ place: 'back' })
    // Over the boards: the water lapping at their edges and the foam clinging round them.
    const lap = stage.layer2d({ place: 'front', fade: 600 })
    // Over everything, boards included: the gulls in the air.
    const sky = stage.layer2d({ place: 'front' })
    const crabs: Crab[] = []
    const gulls: Gull[] = []
    for (let i = 0, n = 2 + Math.round(W / 700); i < n; i++) {
      const at = beach.spot(18)
      if (at)
        gulls.push(standing(at.x, at.y))
    }
    let nextFlyover = 3 + Math.random() * 6
    const pointer = { x: -1e4, y: -1e4 }
    // A hand over anything that does something when clicked.
    let hand = false
    stage.on(window, 'pointermove', (e) => {
      pointer.x = e.clientX
      pointer.y = e.clientY
      const x = e.clientX
      const y = e.clientY
      const over = !!(beach.ball && Math.hypot(beach.ball.x - x, beach.ball.y - y) < beach.ball.r * 1.8)
        || !!personAt(people, x, y)
        || beach.umbrellas.some(u => Math.hypot(u.x - x, u.y - y) < u.r)
      if (over !== hand) {
        hand = over
        stage.style(document.documentElement, {
          cursor: over ? 'pointer' : '',
        })
      }
    })

    stage.hide('.label, .job')
    const cards = stage.pieces(['card'])
    const pieces = cards.slice(0, MAX_BOARDS)
    // Too many to float: the rest sit this one out rather than stay on the page.
    for (const extra of cards.slice(MAX_BOARDS))
      extra.opacity = 0
    // Shrink the boards so they fit on the water with room to drift.
    const seaTop = H * TUNE.shore + 50
    const seaArea = W * (H - seaTop)
    const area = pieces.reduce((sum, p) => sum + (p.home.w + TUNE.rim * 2) * (p.home.h + TUNE.rim * 2), 0)
    const scale = Math.min(0.85, Math.max(0.38, Math.sqrt(TUNE.fill * seaArea / Math.max(area, 1))))
    const spots = scatter(pieces.length, 30, seaTop + 30, W - 30, H - 20)
    const boards: Board[] = pieces.map((piece, i) => {
      // Big cards (the posts) shrink more, so no board dwarfs the rest.
      const own = Math.min(scale, TUNE.maxBoard / (Math.max(piece.home.w, piece.home.h) + TUNE.rim * 2))
      const hw = (piece.home.w / 2 + TUNE.rim) * own
      const hh = (piece.home.h / 2 + TUNE.rim) * own
      const spot = spots[i]!
      return {
        piece,
        x: piece.home.x,
        y: piece.home.y,
        vx: 0,
        vy: 0,
        ax: clamp(spot.x, hw + 8, W - hw - 8),
        ay: clamp(spot.y, seaTop + hh * 0.6, H - hh * 0.4),
        scale: own,
        turn: (Math.random() - 0.5) * 0.6,
        spin: 0,
        hw,
        hh,
        delay: 0.15 + i * 0.05 + Math.random() * 0.1,
        dress: null,
        age: 0,
        lift: 0,
        beached: false,
        dropped: false,
      }
    })

    // Each card turns into a raft as it sets off.
    for (const b of boards)
      b.dress = dress(stage, b.piece, b.scale, night, b.delay, TUNE.pole)

    // The theme switched while the beach is out: redraw it in the new light, everything kept where
    // it is (same seed, same layout), the ball and umbrellas mid-motion carried over.
    stage.theme((dark) => {
      night = dark
      const old = beach
      props.ctx.clearRect(0, 0, W, H)
      beach = drawBeach(props.ctx, null, beachArea, random(seed), night, props.dpr)
      if (old.ball && beach.ball)
        Object.assign(beach.ball, old.ball)
      beach.umbrellas.forEach((u, i) => {
        const was = old.umbrellas[i]
        if (was)
          Object.assign(u, { t: was.t, amp: was.amp, dir: was.dir })
      })
      light()
      for (const b of boards)
        b.dress?.restyle(night)
      // Fewer about at night: the extra ones head off along the shore.
      for (const p of people.slice(crowd())) {
        p.goals = [
          {
            kind: 'stroll',
            dir: p.x < W / 2
              ? -1
              : 1,
          },
        ]
      }
    })

    // Grabbing.
    let held: { board: Board, dx: number, dy: number, id: number, vx: number, vy: number, lx: number, ly: number, lt: number } | null = null
    stage.on(window, 'pointerdown', (e) => {
      if (e.button !== 0)
        return
      const board = [...boards].sort((a, b) => b.piece.z - a.piece.z).find(b => b.age > 0 && hits(b, e.clientX, e.clientY))
      if (!board) {
        // Things on the beach: the ball bounces away, people wave, umbrellas rock.
        const x = e.clientX
        const y = e.clientY
        const ball = beach.ball
        if (ball && Math.hypot(ball.x - x, ball.y - y) < ball.r * 1.8 + ball.z * 0.1) {
          kick(ball, x, y, 320 + Math.random() * 140, 280 + Math.random() * 140)
          sfx.bonk(1)
          return
        }
        const person = personAt(people, x, y)
        if (person) {
          greet(person, x, y)
          return
        }
        const u = beach.umbrellas.find(u => Math.hypot(u.x - x, u.y - y) < u.r)
        if (u) {
          shakeUmbrella(u, 1, Math.atan2(u.y - y, u.x - x))
          sfx.flap()
        }
        return
      }
      e.preventDefault()
      // lifted dripping out of the water
      if (!board.beached)
        sfx.splash(0.25)
      board.age = Math.max(board.age, 10)
      held = {
        board,
        dx: board.x - e.clientX,
        dy: board.y - e.clientY,
        id: e.pointerId,
        vx: 0,
        vy: 0,
        lx: e.clientX,
        ly: e.clientY,
        lt: e.timeStamp,
      }
      for (const b of boards)
        b.piece.z = Math.max(1, b.piece.z - 1)
      board.piece.z = boards.length + 2
    }, { capture: true, passive: false })
    stage.on(window, 'pointermove', (e) => {
      if (!held || e.pointerId !== held.id)
        return
      const dt = Math.max(1, e.timeStamp - held.lt) / 1000
      held.vx = held.vx * 0.5 + ((e.clientX - held.lx) / dt) * 0.5
      held.vy = held.vy * 0.5 + ((e.clientY - held.ly) / dt) * 0.5
      held.lx = e.clientX
      held.ly = e.clientY
      held.lt = e.timeStamp
      held.board.x = e.clientX + held.dx
      held.board.y = e.clientY + held.dy
    })
    const release = (e: PointerEvent): void => {
      if (!held || e.pointerId !== held.id)
        return
      const b = held.board
      b.vx = clamp(held.vx, -2400, 2400)
      b.vy = clamp(held.vy, -2400, 2400)
      b.spin = (Math.random() - 0.5) * Math.min(3, Math.hypot(b.vx, b.vy) / 400)
      // It settles where it was thrown to.
      b.ax = clamp(b.x + b.vx * 0.3, b.hw, W - b.hw)
      b.ay = clamp(b.y + b.vy * 0.3, b.hh, H - b.hh * 0.4)
      b.dropped = b.ay < sea.base(b.ax) - 4
      if (!b.dropped)
        b.ay = Math.max(b.ay, seaTop)
      // thrown back in, or onto the sand
      const power = Math.min(1, 0.3 + Math.hypot(b.vx, b.vy) / 1600)
      if (b.dropped)
        sfx.sand(power)
      else
        sfx.splash(power)
      held = null
    }
    stage.on(window, 'pointerup', release)
    stage.on(window, 'pointercancel', release)

    const uBoard = new Float32Array(MAX_BOARDS * 4)
    const uBoardB = new Float32Array(MAX_BOARDS * 4)
    const enter = { response: 1, damping: 0.85 }
    const crestSpeed = sea.far / (TUNE.travel * TUNE.period)

    stage.frame((dt) => {
      const before = time
      time += dt
      const step = Math.min(dt, 1 / 30)

      for (const b of boards) {
        const p = b.piece
        if (b.delay > 0) {
          b.delay -= step
          // set down on the water, one after another (not every one of dozens)
          if (b.delay <= 0 && time - lastPlop > 0.07) {
            lastPlop = time
            sfx.plop(Math.min(1, b.hw / 80))
          }
          continue
        }
        b.age += step
        const isHeld = held?.board === b
        // Floating out from its place on the page.
        if (b.age < 1.8 && !isHeld) {
          const k = springAt(enter, b.age)
          b.x = p.home.x + (b.ax - p.home.x) * k
          b.y = p.home.y + (b.ay - p.home.y) * k
          p.scale = 1 + (b.scale - 1) * Math.min(1, k)
          p.angle = b.turn * k
          p.x = b.x - p.home.x
          p.y = b.y - p.home.y
          continue
        }
        const water = sea.base(b.x) - sea.runup(b.x, time)
        b.beached = !isHeld && b.y < water - 4
        if (!isHeld) {
          if (b.beached && b.dropped) {
            // Left on the sand: it slides to a stop where it lies.
            b.vx *= Math.exp(-7 * step)
            b.vy *= Math.exp(-7 * step)
            b.spin *= Math.exp(-7 * step)
            b.ax = b.x
            b.ay = b.y
          }
          else if (b.beached) {
            // Washed up: the sand holds it back, the backwash drags it home.
            b.vx *= Math.exp(-4 * step)
            b.vy += (Math.max(0, b.ay - b.y) * 0.8 - b.vy) * Math.min(1, 2 * step)
            b.spin *= Math.exp(-4 * step)
          }
          else {
            // Each crest passing under it carries it shoreward, the breakers most of all.
            const s = b.y - sea.base(b.x)
            for (let i = 0; i < TUNE.waves; i++) {
              const f = sea.front(i, b.x, time)
              if (f.k > 1)
                continue
              const z = s - f.d
              const under = f.amp * Math.exp(-(z * z) / (Math.max(b.hh, 30) ** 2))
              const pull = under * TUNE.carry * (0.35 + f.brk * 1.6)
              b.vy += (-crestSpeed * (0.5 + f.brk) - b.vy) * Math.min(1, pull * step * 3)
              b.spin += (Math.random() - 0.5) * pull * f.brk * step * 6
            }
            // The backwash drags it out again.
            if (s < 20)
              b.vy += 80 * step
            b.vx += (b.ax - b.x) * TUNE.anchor * step
            b.vy += (b.ay - b.y) * TUNE.anchor * step
            b.vx *= Math.exp(-TUNE.damping * step)
            b.vy *= Math.exp(-TUNE.damping * step)
            b.spin *= Math.exp(-1.5 * step)
          }
          b.x += b.vx * step
          b.y += b.vy * step
          b.turn += b.spin * step
          if (b.x < b.hw || b.x > W - b.hw) {
            b.x = clamp(b.x, b.hw, W - b.hw)
            b.vx *= -0.4
          }
          if (b.y < b.hh || b.y > H - b.hh * 0.3) {
            b.y = clamp(b.y, b.hh, H - b.hh * 0.3)
            b.vy *= -0.4
          }
        }
        // Riding the swell: lifted on the crests, tilted to the water's slope (in 3D), bobbing.
        const afloat = b.beached ? 0 : 1
        const h = sea.height(b.x, b.y, time) * afloat
        const gx = (sea.height(b.x + 20, b.y, time) - sea.height(b.x - 20, b.y, time)) / 40
        const gy = (sea.height(b.x, b.y + 20, time) - sea.height(b.x, b.y - 20, time)) / 40
        const bob = Math.sin(time * 1.7 + b.ax * 0.05) * 0.04 * afloat
        b.lift += (h - b.lift) * Math.min(1, step * 6)
        // World tilt into the board's own (turned) frame.
        const c = Math.cos(b.turn)
        const sn = Math.sin(b.turn)
        const lx = (gx * c + gy * sn) * afloat
        const ly = (-gx * sn + gy * c) * afloat
        p.tiltX = clamp(ly * TUNE.tilt + bob, -TUNE.maxTilt, TUNE.maxTilt)
        p.tiltY = clamp(-lx * TUNE.tilt + bob * 0.6, -TUNE.maxTilt, TUNE.maxTilt)
        p.x = b.x - p.home.x
        p.y = b.y - p.home.y - b.lift * 4
        p.angle = b.turn
        p.scale = b.scale * (1 + b.lift * 0.06 + (isHeld ? 0.06 : 0))
      }

      separate(boards, held?.board)

      // Each wave heard as it comes: swelling, breaking just before it reaches the sand.
      for (const _ of sea.arrivals(before + WAVE_LEAD, time + WAVE_LEAD))
        sfx.wave(WAVE_LEAD - 0.9, 0.7 + Math.random() * 0.3, (Math.random() - 0.5) * 0.8)

      // Crabs: washed up by some waves, they scuttle sideways back to the sea.
      for (const _ of sea.arrivals(before, time)) {
        if (Math.random() > TUNE.crabs)
          continue
        for (let n = Math.random() < 0.3
          ? 2
          : 1; n > 0 && crabs.length < TUNE.maxCrabs; n--) {
          const x = 40 + Math.random() * (W - 80)
          crabs.push({
            x,
            y: sea.base(x) + 12,
            heading: Math.random() * Math.PI * 2,
            spin: (Math.random() - 0.5) * 9,
            state: 'tumble',
            t: 0,
            step: 0,
            size: 16 + Math.random() * 10,
            fade: 0,
            wet: 1,
            wander: Math.random() * 10,
          })
          sfx.click()
        }
      }
      moveCrabs(crabs, sea, time, step, pointer)
      nextFlyover -= step
      if (nextFlyover < 0) {
        nextFlyover = 8 + Math.random() * 10
        const g = flyover(W, H, beach.spot)
        gulls.push(g)
        sfx.gull(2 + Math.floor(Math.random() * 2), panAt(g.x) * 0.8)
      }
      const was = gulls.map(g => g.state)
      moveGulls(gulls, step, pointer, W, H)
      // Startled off the sand: wings, and maybe a squawk.
      const startled = gulls.find((g, i) => was[i] === 'stand' && g.state === 'fly')
      if (startled) {
        sfx.flutter()
        if (Math.random() < 0.6)
          sfx.gull(1, panAt(startled.x), 1.1)
      }
      // And now and then one of them calls anyway.
      nextCry -= step
      if (nextCry < 0) {
        nextCry = 6 + Math.random() * 9
        const g = gulls[Math.floor(Math.random() * gulls.length)]
        if (g)
          sfx.gull(1 + Math.floor(Math.random() * 3), panAt(g.x), 0.9 + Math.random() * 0.2)
      }
      // Night: crickets in the dunes, and the fire crackling.
      if (night) {
        nextChirp -= step
        if (nextChirp < 0) {
          nextChirp = 0.6 + Math.random() * 1.8
          sfx.chirp((Math.random() - 0.5) * 1.6)
        }
        if (beach.fire && Math.random() < step * 6)
          sfx.crackle()
      }
      // People come and go; their prints, and the water washing them out.
      nextArrival -= step
      if (nextArrival < 0) {
        nextArrival = 4 + Math.random() * 7
        if (people.length < crowd())
          people.push(arrive(beach, ground, personSize))
      }
      movePeople(people, step, time, ground, beach, prints, beach.avoid)
      prints.frame(step, ground.edge, ground.shore)
      if (beach.ball) {
        const fall = beach.ball.vz
        moveBall(beach.ball, step, ground, beach.solids, beach.umbrellas)
        // a bounce: it was coming down hard and now it's going up
        if (fall < -90 && beach.ball.vz > 0)
          sfx.bonk(Math.min(1, -fall / 500) * 0.7)
      }

      // Low to high: crabs, people, the ball, umbrellas over them, gulls on the sand over all; the
      // gulls in the air go over the boards too, on a layer of their own.
      const cx = critters.ctx
      cx.clearRect(0, 0, W, H)
      for (const c of crabs) {
        cx.save()
        cx.globalAlpha = c.fade
        cx.translate(c.x, c.y)
        cx.rotate(c.heading + Math.PI / 2)
        drawCrab(cx, c.size, c.step, c.wet)
        cx.restore()
      }
      for (const p of [...people].sort((a, b) => a.lift - b.lift))
        drawPerson(cx, p, ground, time, night)
      if (beach.ball && beach.ball.z < 30)
        drawBall(cx, beach.ball, night)
      for (const u of beach.umbrellas)
        drawUmbrella(cx, u, step)
      if (beach.ball && beach.ball.z >= 30)
        drawBall(cx, beach.ball, night)
      const sx = sky.ctx
      sx.clearRect(0, 0, W, H)
      for (const g of gulls) {
        // Up off the sand it's above the boards.
        const ctx = g.height > 2 || g.flying > 0.5
          ? sx
          : cx
        ctx.save()
        ctx.translate(g.x, g.y - g.height * 0.15)
        ctx.rotate(g.heading + Math.PI / 2)
        // Higher is nearer: a little bigger.
        drawGull(ctx, g.size * (1 + g.height * 0.0015), g.flap, g.flying, g.height)
        ctx.restore()
      }
      if (mask) {
        // Only the beach needs it: below the sand there's nothing on these layers but passing gulls.
        nightfall(cx, W, H, mask, sandBottom + TUNE.runup + 60)
        nightfall(sx, W, H, mask, sandBottom + TUNE.runup + 60)
        beach.glow(cx, time)
      }
      if (beach.fire && night)
        uLight[3] = drawFlames(cx, beach.fire.x, beach.fire.y, beach.fire.r, time)

      drawLapping(lap.ctx, boards, held?.board, time, W, H, night)

      // Hand the boards to the shader.
      let n = 0
      for (const b of boards) {
        if (b.delay > 0)
          continue
        const p = b.piece
        const k = p.scale / b.scale
        uBoard.set([
          p.home.x + p.x,
          p.home.y + p.y,
          b.hw * k,
          b.hh * k,
        ], n * 4)
        uBoardB.set([
          p.angle,
          10 * p.scale,
          held?.board === b
            ? 0.6
            : 1,
          held?.board === b
            ? 1.5
            : b.lift,
        ], n * 4)
        n++
      }

      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.useProgram(program)
      gl.uniform2f(loc.res, canvas.width, canvas.height)
      gl.uniform1f(loc.dpr, dpr)
      gl.uniform1f(loc.time, time)
      gl.uniform1f(loc.shore, H * TUNE.shore)
      gl.uniform1f(loc.far, sea.far)
      gl.uniform1f(loc.night, night ? 1 : 0)
      gl.uniform4fv(loc.light, uLight)
      gl.uniform1i(loc.lights, night
        ? Math.min(8, lights.length)
        : 0)
      gl.uniform1f(loc.dune, dune)
      gl.uniform4fv(loc.board, uBoard)
      gl.uniform4fv(loc.boardB, uBoardB)
      gl.uniform1i(loc.count, n)
      gl.bindVertexArray(vao)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    })

    return () => {
      sfx.dispose()
      // Back into cards on the way home.
      for (const b of boards)
        b.dress?.undress()
      gl.deleteProgram(program)
      gl.deleteVertexArray(vao)
    }
  },
}

export default surf

interface Crab {
  x: number
  y: number
  /** Which way its claws face (rad). It walks sideways, at right angles to this. */
  heading: number
  spin: number
  state: 'tumble' | 'rest' | 'walk'
  /** Time in this state, s. */
  t: number
  /** Leg cycle (rad). */
  step: number
  size: number
  fade: number
  /** How fresh from the water: shines, then dries. */
  wet: number
  wander: number
}

function moveCrabs(crabs: Crab[], sea: Sea, time: number, dt: number, pointer: { x: number, y: number }): void {
  for (const c of crabs) {
    c.t += dt
    c.wet = Math.max(0, c.wet - dt * 0.15)
    const water = sea.base(c.x) - sea.runup(c.x, time)
    if (c.state === 'tumble') {
      // Rolled up the beach in the wash, spinning, until the water stops climbing.
      c.fade = Math.min(1, c.fade + dt * 3)
      c.heading += c.spin * dt
      c.spin *= Math.exp(-2 * dt)
      const rising = c.y > water - 6
      if (rising)
        c.y += (water - 4 - c.y) * Math.min(1, dt * 8)
      if (c.t > 0.5 && (!rising || c.t > 1.6)) {
        c.state = 'rest'
        c.t = 0
      }
      continue
    }
    if (c.state === 'rest') {
      // A moment to get its bearings; claws twitch.
      c.step += dt * 3
      if (c.t > 0.6 + (c.wander % 1) * 1.2) {
        c.state = 'walk'
        c.t = 0
        // Turn side-on to the sea, whichever side is nearer.
        c.heading = Math.cos(c.heading) > 0
          ? 0
          : Math.PI
      }
      continue
    }
    // Sideways, down to the water, in fits and starts, wandering a little; away from the pointer.
    let vx = Math.sin(time * 0.7 + c.wander) * 0.35
    let vy = 1
    const px = c.x - pointer.x
    const py = c.y - pointer.y
    const near = Math.hypot(px, py)
    let speed = 46 * (0.6 + 0.4 * Math.max(0, Math.sin(time * 2.3 + c.wander * 3)))
    if (near < 110) {
      vx += (px / near) * 2.5
      vy += (py / near) * 1.5
      speed = 150
    }
    const len = Math.hypot(vx, vy) || 1
    c.x += (vx / len) * speed * dt
    c.y += (vy / len) * speed * dt
    // Body square to the way it goes, claws ahead of its side.
    const target = Math.atan2(vy, vx) + (Math.cos(c.heading) > 0
      ? -Math.PI / 2
      : Math.PI / 2)
    c.heading += Math.atan2(Math.sin(target - c.heading), Math.cos(target - c.heading)) * Math.min(1, dt * 6)
    c.step += speed * dt * 0.35
    // Into the sea, and gone.
    if (c.y > water + 8)
      c.fade -= dt * 1.4
  }
  for (let i = crabs.length - 1; i >= 0; i--) {
    if (crabs[i]!.state === 'walk' && crabs[i]!.fade <= 0)
      crabs.splice(i, 1)
  }
}

/**
 * Each floating board sits in the water: its edges are lapped over, more on the side it tips
 * down to, and a fringe of bubbles clings round it, jostling.
 */
function drawLapping(ctx: CanvasRenderingContext2D, boards: Board[], held: Board | undefined, t: number, W: number, H: number, night: boolean): void {
  ctx.clearRect(0, 0, W, H)
  const water = night
    ? [22, 44, 76]
    : [38, 132, 140]
  const foam = night
    ? 'rgba(190, 200, 230, '
    : 'rgba(255, 255, 255, '
  for (const b of boards) {
    if (b.delay > 0 || b.age < 1.8 || b.beached || b === held)
      continue
    const p = b.piece
    const k = p.scale / b.scale
    const w = b.hw * k
    const h = b.hh * k
    const r = Math.min(10 * p.scale + 4, w, h)
    ctx.save()
    ctx.translate(p.home.x + p.x, p.home.y + p.y)
    ctx.rotate(p.angle)
    // How deep each edge sits: tipping an edge away from the eye pushes it under.
    const sink = (v: number): number => 2.5 + Math.max(0, v) * 34
    const edges: [number, number, number, number, number][] = [
      [
        0,
        -h,
        0,
        1,
        sink(p.tiltX),
      ],
      [
        0,
        h,
        0,
        -1,
        sink(-p.tiltX),
      ],
      [
        w,
        0,
        -1,
        0,
        sink(p.tiltY),
      ],
      [
        -w,
        0,
        1,
        0,
        sink(-p.tiltY),
      ],
    ]
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(-w, -h, w * 2, h * 2, r)
    ctx.clip()
    for (const [ex, ey, nx, ny, depth] of edges) {
      const g = ctx.createLinearGradient(ex, ey, ex + nx * depth, ey + ny * depth)
      g.addColorStop(0, `rgba(${water[0]}, ${water[1]}, ${water[2]}, 0.62)`)
      g.addColorStop(0.6, `rgba(${water[0]}, ${water[1]}, ${water[2]}, 0.25)`)
      g.addColorStop(1, `rgba(${water[0]}, ${water[1]}, ${water[2]}, 0)`)
      ctx.fillStyle = g
      ctx.fillRect(-w, -h, w * 2, h * 2)
    }
    ctx.restore()
    // A thin bright line where the water meets the wood.
    ctx.strokeStyle = `${foam}0.55)`
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(-w, -h, w * 2, h * 2, r)
    ctx.stroke()
    // Bubbles round the rim.
    const around = (w + h) * 4
    const count = Math.floor(around / 7)
    for (let i = 0; i < count; i++) {
      const seed = Math.sin(i * 12.9898 + b.ax * 0.1) * 43758.5453
      const rnd = seed - Math.floor(seed)
      const [x, y, nx, ny] = rim(((i + rnd) / count) * around, w, h)
      // In clumps with gaps between, drifting in and out with the water.
      const clump = Math.sin(i * 0.7 + b.ax * 0.03 + t * 0.4) * 0.5 + 0.5
      if (clump < 0.45)
        continue
      const out = 1 + (Math.sin(t * (1.5 + rnd * 2) + i) * 0.5 + 0.5) * 3 * rnd
      const size = 0.5 + rnd * 1.1
      ctx.fillStyle = `${foam}${(0.2 + 0.4 * clump * (1 - out / 5)).toFixed(2)})`
      ctx.beginPath()
      ctx.arc(x + nx * out, y + ny * out, size, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
}

/** The point `u` px round a box's edge (clockwise from its top-left), and the way out from it. */
function rim(u: number, w: number, h: number): [number, number, number, number] {
  if (u < w * 2)
    return [-w + u, -h, 0, -1]
  u -= w * 2
  if (u < h * 2)
    return [w, -h + u, 1, 0]
  u -= h * 2
  if (u < w * 2)
    return [w - u, h, 0, 1]
  u -= w * 2
  return [-w, h - u, -1, 0]
}

interface Gull {
  x: number
  y: number
  /** Which way it faces (rad). */
  heading: number
  vx: number
  vy: number
  /** Above the sand, px. */
  height: number
  /** 0 standing → 1 flying, eased between. */
  flying: number
  flap: number
  size: number
  state: 'stand' | 'fly' | 'land'
  /** Seconds until it next does something on the ground. */
  idle: number
  land: { x: number, y: number } | null
}

function standing(x: number, y: number): Gull {
  return {
    x,
    y,
    heading: Math.random() * Math.PI * 2,
    vx: 0,
    vy: 0,
    height: 0,
    flying: 0,
    flap: 0,
    size: 26 + Math.random() * 6,
    state: 'stand',
    idle: Math.random() * 3,
    land: null,
  }
}

/** A gull crossing high overhead; now and then it comes down on the sand. */
function flyover(W: number, H: number, spot: (r: number) => { x: number, y: number } | null): Gull {
  const fromLeft = Math.random() < 0.5
  const y = H * (0.1 + Math.random() * 0.6)
  const g: Gull = {
    ...standing(fromLeft
      ? -40
      : W + 40, y),
    state: 'fly',
    height: 140 + Math.random() * 80,
    flying: 1,
  }
  const speed = 120 + Math.random() * 60
  g.vx = fromLeft
    ? speed
    : -speed
  g.vy = (Math.random() - 0.5) * 40
  g.heading = Math.atan2(g.vy, g.vx)
  if (Math.random() < 0.35) {
    const at = spot(18)
    if (at) {
      g.state = 'land'
      g.land = at
    }
  }
  return g
}

function moveGulls(gulls: Gull[], dt: number, pointer: { x: number, y: number }, W: number, H: number): void {
  for (const g of gulls) {
    if (g.state === 'stand') {
      g.flying = Math.max(0, g.flying - dt * 3)
      g.height = Math.max(0, g.height - dt * 120)
      g.idle -= dt
      // Now and then a few steps, or a turn.
      if (g.idle < 0) {
        g.idle = 1.5 + Math.random() * 4
        g.heading += (Math.random() - 0.5) * 1.6
        g.vx = Math.cos(g.heading) * 14
        g.vy = Math.sin(g.heading) * 14
      }
      g.vx *= Math.exp(-2.5 * dt)
      g.vy *= Math.exp(-2.5 * dt)
      g.x += g.vx * dt
      g.y += g.vy * dt
      g.flap += Math.hypot(g.vx, g.vy) * dt * 0.5
      // Startled: off it goes, away from the pointer.
      if (Math.hypot(g.x - pointer.x, g.y - pointer.y) < 120) {
        g.state = 'fly'
        const a = Math.atan2(g.y - pointer.y, g.x - pointer.x) + (Math.random() - 0.5) * 0.6
        g.vx = Math.cos(a) * 170
        g.vy = Math.sin(a) * 170
      }
      continue
    }
    g.flying = Math.min(1, g.flying + dt * 4)
    g.flap += dt * (g.height < 60
      ? 22
      : 11)
    if (g.state === 'land' && g.land) {
      // Glide down onto its spot.
      const dx = g.land.x - g.x
      const dy = g.land.y - g.y
      const d = Math.hypot(dx, dy)
      if (d < 140) {
        g.vx += (dx / Math.max(d, 1) * 90 - g.vx) * Math.min(1, dt * 2)
        g.vy += (dy / Math.max(d, 1) * 90 - g.vy) * Math.min(1, dt * 2)
        g.height = Math.max(0, g.height - dt * Math.max(60, g.height * 1.6))
      }
      else {
        g.vx += (dx / d * 150 - g.vx) * Math.min(1, dt)
        g.vy += (dy / d * 150 - g.vy) * Math.min(1, dt)
      }
      if (d < 6 && g.height < 2) {
        Object.assign(g, standing(g.x, g.y), { heading: g.heading, size: g.size })
        continue
      }
    }
    else {
      g.height = Math.min(220, g.height + dt * 70)
    }
    g.x += g.vx * dt
    g.y += g.vy * dt
    const want = Math.atan2(g.vy, g.vx)
    g.heading += Math.atan2(Math.sin(want - g.heading), Math.cos(want - g.heading)) * Math.min(1, dt * 5)
  }
  for (let i = gulls.length - 1; i >= 0; i--) {
    const g = gulls[i]!
    if (g.state === 'fly' && (g.x < -80 || g.x > W + 80 || g.y < -80 || g.y > H + 80))
      gulls.splice(i, 1)
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return lo > hi
    ? (lo + hi) / 2
    : Math.min(hi, Math.max(lo, v))
}

/** Whether a point falls on a board, turned and scaled as drawn. */
function hits(b: Board, x: number, y: number): boolean {
  const p = b.piece
  const c = Math.cos(-p.angle)
  const s = Math.sin(-p.angle)
  const dx = x - (p.home.x + p.x)
  const dy = y - (p.home.y + p.y)
  const k = p.scale / b.scale
  return Math.abs(dx * c - dy * s) <= b.hw * k && Math.abs(dx * s + dy * c) <= b.hh * k
}

/** Boards bump instead of overlapping: each overlapping pair is pushed apart along its shallower axis. */
function separate(boards: Board[], held: Board | undefined): void {
  for (let i = 0; i < boards.length; i++) {
    const a = boards[i]!
    if (a.delay > 0 || a.age < 1.8)
      continue
    for (let j = i + 1; j < boards.length; j++) {
      const b = boards[j]!
      if (b.delay > 0 || b.age < 1.8)
        continue
      const ox = a.hw + b.hw - Math.abs(a.x - b.x)
      const oy = a.hh + b.hh - Math.abs(a.y - b.y)
      if (ox <= 0 || oy <= 0)
        continue
      const wa = a === held
        ? 0
        : b === held
          ? 1
          : 0.5
      const wb = 1 - wa
      if (ox < oy) {
        const s = Math.sign(a.x - b.x) || 1
        a.x += s * ox * wa * 0.5
        b.x -= s * ox * wb * 0.5
        const v = (a.vx - b.vx) * 0.5
        a.vx -= v * wa
        b.vx += v * wb
      }
      else {
        const s = Math.sign(a.y - b.y) || 1
        a.y += s * oy * wa * 0.5
        b.y -= s * oy * wb * 0.5
        const v = (a.vy - b.vy) * 0.5
        a.vy -= v * wa
        b.vy += v * wb
      }
    }
  }
}

/** `n` spots spread over a box: a jittered grid, cells taken in random order. */
function scatter(n: number, x0: number, y0: number, x1: number, y1: number): { x: number, y: number }[] {
  const w = x1 - x0
  const h = y1 - y0
  const cols = Math.max(1, Math.round(Math.sqrt(n * w / Math.max(h, 1))))
  const rows = Math.max(1, Math.ceil(n / cols))
  const cells = Array.from({ length: cols * rows }, (_, i) => i).sort(() => Math.random() - 0.5)
  return cells.slice(0, n).map((i) => {
    const cx = i % cols
    const cy = Math.floor(i / cols)
    return {
      x: x0 + (cx + 0.5 + (Math.random() - 0.5) * 0.5) * (w / cols),
      y: y0 + (cy + 0.5 + (Math.random() - 0.5) * 0.5) * (h / rows),
    }
  })
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const program = gl.createProgram()
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(`[surf] shader: ${gl.getShaderInfoLog(shader)}`)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(`[surf] link: ${gl.getProgramInfoLog(program)}`)
  return program
}
