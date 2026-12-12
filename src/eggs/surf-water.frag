#version 300 es
precision highp float;
#include surf-common.glsl

uniform float uHeight;
uniform float uDpr, uShore, uNight, uDune, uReach;
uniform sampler2D uLocal;
uniform vec4 uLight[8];
uniform int uLights;
in vec2 vUV;
out vec4 o;

const vec3 sky = vec3(.69, .84, .92);
const vec3 sun = vec3(-.39, -.565, .727);

// Dunes are fixed to the ground. Fine wind wrinkles die away as the beach becomes damp.
vec3 sandAt(vec2 p, float s, vec4 wash, float grain) {
  vec4 dust = fractal(p * vec2(.007, .014));
  float ripple = field(vec2(.024, .127) * p + dust.yz * 3.8).x;
  float salt = field(p * .42).y;
  float ridge = smoothstep(.44, .61, ripple) - smoothstep(.61, .77, ripple);
  vec3 dry = mix(vec3(.85,.727,.55), vec3(.975,.902,.765), dust.x);
  dry += (dust.z - .5) * .116 + (ridge - .28) * .04 * dust.y;
  dry += (.052 * grain + .043 * (salt - .5)) * (.65 + dust.a);
  // Keep the dune toe in step with the props in beach.ts.
  float toe = uDune + 5. * sin(p.x * .011 + 1.) + 3. * sin(p.x * .029);
  float dune = 1. - smoothstep(toe - 1.5, toe + 1.5, p.y);
  float face = smoothstep(toe - 31., toe - 4., p.y) * dune;
  dry += (dune - face) * (.035 + .032 * ripple) - .17 * face * face;
  dry *= 1. - .14 * exp(-abs(p.y - toe) / 7.) * (1. - dune);

  float high = s + uReach;
  float damp = smoothstep(-24., 15., high + (dust.y - .5) * 19.);
  float wrack = exp(-abs(high + 8. + 12. * (field(vec2(p.x * .016, 3.)).r - .5)) / 3.4);
  dry -= vec3(.34,.32,.285) * wrack * smoothstep(.49,.72,fractal(p * vec2(.054,.09)).z);
  // Different grains settle in thin overlapping strokes at the high water line.
  float lines = field(vec2(p.x * .014, high * .18 + dust.y * 3.)).r;
  vec3 compact = vec3(.784,.664,.514) + (dust.w - .5) * .086 + (lines - .5) * .037 + grain * .026;
  vec3 sand = mix(dry, compact, damp * .83);
  float drainage = field(p * vec2(.094,.026) + dust.xy * 2.).g;
  float wet = smoothstep(.02,.94,wash.b * (.76 + drainage * .41));
  sand *= 1. - .18 * wet;
  float film = smoothstep(.04,.92,wash.g) * wet;
  sand = mix(sand, sky, film * (.14 + .34 * ripple + .15 * drainage));
  // Stranded bubbles break up in the film left on the sand.
  sand += .21 * smoothstep(.67,.87,salt) * wash.a * (.3 + film);
  return sand;
}

// Short, crossing wind waves. Each wavelength has a different heading and phase speed.
// q.y increases with time, so the long ripples travel shoreward.
vec2 chop(vec2 p, float t) {
  vec2 warp = field(p * .014 + t * vec2(.08,.12)).rg - .5;
  vec2 q = p + warp * vec2(16.,7.);
  vec2 broad = field(q * vec2(.027,.087) + t * vec2(.18,.66)).rg - .5;
  vec2 wind = field((turn * q) * vec2(.072,.21) + t * vec2(-.19,1.12)).ba - .5;
  vec2 small = field((q * turn) * vec2(.16,.39) + t * vec2(-.31,1.63)).rg - .5;
  return warp * .13 + broad * vec2(.16,.32) + wind * .24 + small * .185;
}

// A breaking lip, pockets of aerated water, then holes forming between thin threads of foam.
float whitewater(vec2 p, float d, float s, vec4 shore, vec2 roll, vec4 wash, out vec3 foamColor) {
  float washZone = 1. - smoothstep(0., 70., s);
  float approach = smoothstep(0., 38., shore.z);
  float flow = uTime * uSpeed;
  vec2 a = p + vec2(2. * uTime, flow * .28 + shore.y * .72 * washZone);
  vec4 twist = fractal(a * vec2(.026,.046) + vec2(.07, .21) * uTime) - .5;
  vec2 q = a + twist.xy * vec2(33.,21.);
  vec4 flecks = field(q * .118 + twist.zw * 1.4);
  vec4 small = field(q * .395 + flecks.xy * .85);
  float cloud = twist.z + .55 * (flecks.z - .5) + .23 * (small.g - .5);
  float lace = 1. - smoothstep(.018, .116, abs(flecks.y + .23 * small.b - .59));
  float white = max(roll.x, .82 * roll.y);
  float bubbly = max(wash.r, white);
  float edge = exp(-abs(d - 1.2) / (1.7 + approach * 2.9));
  float fan = 1. - smoothstep(.0, .28, abs(twist.x + .48 * twist.y));
  float back = smoothstep(0., 20., -shore.z);
  float strands = field((p + twist.xy * 15.) * vec2(.155,.025) - vec2(.08,.29) * uTime).b;
  float trails = back * washZone * smoothstep(.46,.85,strands) * wash.a;
  float sheet = bubbly * (.92 + .91 * cloud) + .43 * wash.a * fan + .29 * trails;
  float crest = smoothstep(.24, .85, sheet + .09 * small.r);
  float web = smoothstep(.07,.41, sheet) * (.13 + .65 * lace + .18 * smoothstep(.73,.92,small.r));
  float line = edge * (.26 + approach * .55 + .46 * flecks.r + cloud * .58);
  float froth = max(line, max(crest, web));
  // A warm sunlit rim, cool translucent folds below it.
  foamColor = mix(vec3(.68,.854,.87), vec3(1.,.998,.966), clamp(.36 + .68 * froth + cloud * .39, 0., 1.));
  foamColor += .052 * (small.x - .5) + .038 * (flecks.a - .5);
  return clamp(froth + .13 * wash.a, 0., 1.);
}

// A disturbed colony flashes cyan, with a softer blue halo in the water.
// Reuse the advected foam for its dying trail. Only a thin film can glow on sand.
vec3 blueTears(vec2 p, float d, vec4 shore, vec2 roll, vec4 wash, vec4 local, float white) {
  float rim = exp(-abs(d - 2.) * .066);
  float water = smoothstep(-1., 2., d);
  float film = wash.g * (1. - water);
  float impact = max(roll.x, roll.y * .82);
  float swash = rim * (.36 + .64 * smoothstep(0., 40., abs(shore.z)));
  float churn = max(impact, max(wash.r, swash)) * (water + film);
  // Diffuse light reflected by the wet tideline, just ahead of the moving foam.
  float spill = (1. - water) * wash.b * rim * (.38 + .62 * smoothstep(0., 32., abs(shore.z)));
  float wake = min(1., local.b + local.a);
  float stirred = max(wake, local.g * (.08 + .45 * churn)) * water;
  float trail = wash.a * (water + film);
  if (churn + trail + stirred + spill < .008) return vec3(0.);

  // Patchy blooms drift up the beach with the sheet of water. Leave dark
  // troughs between them and anchor stranded specks as the wet sand dries.
  vec2 flow = vec2(1.6 * uTime, uTime * 5. + shore.y * .64);
  vec2 q = p + flow;
  vec4 tide = field(q * vec2(.012, .032));
  vec4 eddy = field(q * .082 + tide.rg * 2.);
  float colony = smoothstep(.19, .79, .67 * tide.x + .33 * eddy.y);
  float foam = water * max(white, impact);
  float body = (.20 + .80 * colony) * (churn * (.56 + .44 * water) + .32 * trail + .31 * spill);
  float flash = foam * (.14 + .86 * colony) + stirred * (.36 + eddy.x);

  // One jittered light per patch, with a subpixel-sized core and a wider falloff.
  // The stationary grid is in beach pixels, independent of the render resolution.
  vec2 grid = (p + (tide.gb - .5) * 6. * water) / 6.;
  vec4 seed = texelFetch(uNoise, ivec2(floor(grid)) & ivec2(255), 0);
  vec2 delta = fract(grid) - (.19 + .62 * seed.xy);
  float r2 = dot(delta, delta);
  float pulse = uNight < 1. ? .55 : .68 + .32 * sin(seed.z * 6.28 + uTime * (1.8 + seed.w * 2.));
  float energy = (.26 + .74 * colony) * (churn + .73 * trail) + stirred * 1.7;
  float point = smoothstep(.63, .91, seed.w + .25 * energy) * pulse * min(1., energy * 1.8);
  float lights = point * (exp(-r2 * 48.) + .33 * exp(-r2 * 12.));
  vec3 light = vec3(.005,.25,.73) * body + vec3(.01,.59,.75) * flash;
  light += vec3(.37,1.08,1.32) * lights;
  return light * uNight;
}

void main() {
  float H = uHeight;
  vec2 p = vec2(vUV.x, 1. - vUV.y) * vec2(uStrip.y, H);
  float col = vUV.x * float(textureSize(uProfile, 0).x - 1);
  vec4 shore = profile(col, 0);
  float s = p.y - shore.x;
  float d = p.y - edgeOf(shore, p);
  vec2 washUV = vec2(vUV.x, (p.y - uStrip.x) / uStrip.z);
  vec4 wash = texture(uWash, washUV) * (1. - smoothstep(.92,1.,washUV.y));
  vec4 local = texture(uLocal, vUV);
  float ripple = local.b - local.a;
  vec2 wake = vec2(dFdx(ripple), -dFdy(ripple)) * uDpr;
  float grain = texelFetch(uNoise, ivec2(gl_FragCoord.xy) & ivec2(255), 0).b - .5;
  vec3 sand = vec3(0.);
  if (d < 2.) sand = sandAt(p, s, wash, grain);

  vec3 water = vec3(0.), foamColor = vec3(.97);
  vec3 n = vec3(0.,0.,1.);
  vec2 roll = vec2(0.);
  float white = 0., sparkle = 0.;
  if (d > -2.) {
    float h;
    vec2 slope;
    roll = breakers(col, p, shore, h, slope);
    vec2 waves = chop(p, uTime);
    float inSea = smoothstep(-10., 100., s);
    n = normalize(vec3(waves * (.43 + .86 * inSea) - slope * 10.5 - wake * 1.18, 1.));

    // Refraction over a shallow sand bar, with a deeper channel on the seaward side.
    float dist = max(0., mix(d * .38, s, smoothstep(0., 115., s)));
    float z = dist / max(1., H - uShore);
    vec2 q = p + n.xy * (4. + 37. * min(.56,z));
    vec4 bed = fractal(q * vec2(.0056,.011));
    float channel = (bed.x - .5) * .32 + (bed.z - .5) * .14;
    float depth = max(0., z + channel * smoothstep(0.,.24,z) + h * .029);
    float jade = smoothstep(0., .105, depth);
    vec3 shallow = mix(vec3(.745,.714,.584), vec3(.32,.748,.716), jade);
    vec3 sea = mix(vec3(.034,.605,.608), vec3(.012,.244,.355), smoothstep(.13,.87,depth));
    water = mix(shallow, sea, smoothstep(.033,.29,depth));
    // Refracted shafts of light cross on the bottom, most visible below clear shallows.
    if (depth < .48) {
      vec2 bent = q * vec2(.06,.084) + bed.rg * 3.5 + waves * .55;
      vec2 strands = field(bent + vec2(.1,.36) * uTime).gb;
      float beam = 1. - smoothstep(0., .129, abs(strands.x + strands.y * .44 - .73));
      float pool = smoothstep(.015,.093,depth) * (1. - smoothstep(.15,.48,depth));
      float sandWaves = sin(q.y * .25 + bed.y * 12. + strands.y);
      water += (beam * (.073 + .075 * strands.y) - .032 + .018 * sandWaves) * pool;
    }
    // Light leaks through a crest, while its seaward face casts a short shadow.
    water *= .93 + .12 * dot(n,sun) + channel * .47;
    water += vec3(.051,.09,.081) * h + vec3(.15,.16,.139) * wash.a;
    water *= 1. - .18 * roll.y;
    float fresnel = .015 + .66 * pow(1. - n.z, 2.);
    float facet = max(0., dot(n, normalize(sun + vec3(0.,0.,1.))));
    sparkle = pow(facet, 265.) * .66 + pow(facet, 42.) * .083;
    water = mix(water, sky, fresnel + .027 * bed.g) + vec3(1.,.96,.85) * sparkle;

    if (wash.a > .012 || roll.x + roll.y > .025 || d < 16.)
      white = whitewater(p, d, s, shore, roll, wash, foamColor);
    float fringe = local.g * smoothstep(.18,.78,field(p * .17 + uTime * .8).r) * .48;
    water = mix(water, foamColor, min(1., white + fringe)) + ripple * .16;
  }
  float submerged = smoothstep(-1.25,1.25,d);
  vec3 color = mix(sand,water,submerged);
  color *= 1. - local.r * mix(.24,.30,submerged) * (1. - white * .55);
  if (uNight > 0.) {
    // Blue moonlight over the water, with a broken silver path reflected towards the viewer.
    float lum = dot(color,vec3(.30,.55,.15));
    vec3 night = mix(vec3(lum),color,.61) * mix(vec3(.43,.394,.425),vec3(.25,.335,.502),submerged);
    float pathX = (p.x - uStrip.y * .68 - (p.y - H) * .15) / (uStrip.y * .078 + (H - p.y) * .052);
    float path = exp(-pathX * pathX) * submerged;
    float glint = max(dot(n, normalize(vec3(.0,.60,1.70))),0.);
    night += vec3(.75,.86,1.) * ((pow(glint,76.) * .74 + pow(glint,15.) * .17) * path + white * submerged * .12 + sparkle * .08);
    if (d > -1. || wash.b > .01) {
      vec3 glow = blueTears(p, d, shore, roll, wash, local, white);
      night += glow * (1. - night * .72);
    }
    float warm = 0.;
    for (int i = 0; i < 8; i++) {
      if (i >= uLights) break;
      vec4 l = uLight[i];
      float ld = length(p - l.xy);
      warm += l.w * (exp(-ld / l.z) * .55 + exp(-ld / (l.z * 2.6)) * .12);
    }
    color = night + vec3(1.,.55,.25) * warm * (1. - submerged * .6);
  }
  o = vec4(color, 1.);
}
