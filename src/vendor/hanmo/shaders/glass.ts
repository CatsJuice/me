// The system glass, drawn by our own shaders: a GLSL port of GlassSheet (the regular glass of
// controls and panels) and GlassLens (the clear glass) in the Comma Android client
// (clients/apps/android/.../ui/widget/LiquidGlass.kt). Every constant there was read off the iOS
// system's own layers or fitted on its pictures; they are kept as they are.
//
// Coordinates are device pixels with y running down (`p`), as on Android. The page under the glass
// is handed over as a sharp copy of the region round the shape and, for the regular glass, small
// blurred copies of it kept at a quarter of the size.

const SHARED = /* glsl */ `
float roundedFast(vec2 p, vec2 center, vec2 inner, float radius) {
  vec2 q = abs(p - center) - inner;
  return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - radius;
}

// The outward normal of a rounded rectangle, from the point's offset from the centre and its
// distance past the straight part on each axis.
vec2 roundedGradQ(vec2 rel, vec2 q) {
  vec2 s = vec2(rel.x < 0.0 ? -1.0 : 1.0, rel.y < 0.0 ? -1.0 : 1.0);
  if (q.x > 0.0 && q.y > 0.0) {
    float len = length(q);
    return len > 0.0001 ? s * (q / len) : vec2(0.0, -1.0);
  }
  float diff = q.x - q.y;
  if (abs(diff) < 1.0) {
    float w = clamp(0.5 + 0.5 * diff, 0.0, 1.0);
    vec2 g = vec2(s.x * w, s.y * (1.0 - w));
    float gl = length(g);
    return gl > 0.0001 ? g / gl : vec2(0.0, -1.0);
  }
  return diff > 0.0 ? vec2(s.x, 0.0) : vec2(0.0, s.y);
}
`;

const SOURCE = /* glsl */ `
uniform sampler2D uSharp;
uniform vec4 uSrc;      // region origin x, gl y (device px); 1 / texture width, 1 / texture height
uniform vec4 uSrcMax;   // highest uv inside the region: sharp copy (xy), quarter copies (zw)
uniform vec2 uQScale;   // 1 / (4 × quarter texture size)
uniform float uViewH;

vec2 regionPx(vec2 p) { return vec2(p.x - uSrc.x, (uViewH - p.y) - uSrc.y); }
vec3 sharp(vec2 p) {
  vec2 uv = clamp(regionPx(p) * uSrc.zw, uSrc.zw * 0.5, uSrcMax.xy);
  return texture(uSharp, uv).rgb;
}
`;

export const GLASS_REGULAR_FS = /* glsl */ `#version 300 es
precision highp float;
${SOURCE}
uniform sampler2D uWide;   // the wide blur every regular glass lays in (16 dp)
uniform sampler2D uPanel;  // the blur under a panel (6.8 dp)
uniform sampler2D uEdge;   // the outermost dp looks outward at this blur (5 dp)
uniform vec2 uCenter;
uniform vec2 uInner;
uniform vec3 uRad;         // radius, 1 / radius, -0.43 radius
uniform vec2 uRoom;
uniform float uSide;       // the shape's smaller side, dp
uniform vec3 uShadow;      // strength, 1 / sigma, reach (dp)
uniform float uDensity;
uniform float uNight;
uniform vec4 uTint;
uniform vec4 uPress;       // amount, finger x, y, veil
uniform vec4 uPressK;      // 1 / glow radius, glow amount, dim, arc
uniform float uStrength;
out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

${SHARED}

vec3 cell(sampler2D t, vec2 p) {
  vec2 uv = clamp(regionPx(p) * uQScale, uQScale * 2.0, uSrcMax.zw);
  return texture(t, uv).rgb;
}

float ease(float along) {
  float turn = cos(clamp((along - 0.1) * 0.94339623, -0.5, 0.5) * 3.14159265);
  return 0.017 * turn * turn;
}

// The system's corners are not quite circles: they ease into the straight sides.
float easedQ(vec2 q, vec3 rad, vec2 room) {
  if (room.x <= 0.0 && room.y <= 0.0) return 0.0;
  if (q.x <= rad.z && q.y <= rad.z) return 0.0;
  float ex = 0.0;
  if (room.x > 0.0 && q.y > 0.0 && q.x > rad.z) {
    float alongX = q.x > 0.0 ? atan(q.x, q.y) : q.x * rad.y;
    if (alongX < 0.63) ex = room.x * ease(alongX);
  }
  float ey = 0.0;
  if (room.y > 0.0 && q.x > 0.0 && q.y > rad.z) {
    float alongY = q.y > 0.0 ? atan(q.y, q.x) : q.y * rad.y;
    if (alongY < 0.63) ey = room.y * ease(alongY);
  }
  return rad.x * (ex + ey);
}

// A&S 7.1.27 erfc approximation for 1 - Phi(x).
float tailPos(float z) {
  float az = z * 0.70710678;
  float d = 1.0 + az * (0.278393 + az * (0.230389 + az * (0.000972 + az * 0.078108)));
  float d2 = d * d;
  return 0.5 / (d2 * d2);
}
float oneMinusBelow(float x) { return x >= 0.0 ? tailPos(x) : 1.0 - tailPos(-x); }

// 0.06 × (Phi((x+2)/5) - Phi((x-2)/5)), a rational fit.
float innerShadowAmt(float x) {
  float u = x * x * 0.01;
  return 0.01865 / (1.0 + u * (1.787441 + u * (2.266635 + u * (1.059242 + u * 0.660798))));
}

float pow43(float u) {
  float s = sqrt(u);
  return u * (0.122202 + s * (1.220128 + s * (-0.478813 + s * 0.136637)));
}

vec3 vibrant(vec3 c) {
  return vec3(dot(c, vec3(1.1202, -0.1894, -0.0190)), dot(c, vec3(-0.0563, 0.9871, -0.0191)),
    dot(c, vec3(-0.0563, -0.1893, 1.1574))) + 0.1471;
}

// How the glass tones what it shows: towards a light grey in the light, a deep one in the dark.
vec3 face(vec3 c, float t, float t2) {
  float luma = dot(c, LUMA);
  vec3 chroma = c - luma;
  float grey, gain;
  if (uNight < 0.5) {
    grey = 0.5205 + 0.0134 * t + luma * (0.5014 + 0.0352 * t + luma * (-0.0278 + 0.0555 * t - (0.0014 + 0.0994 * t) * luma));
    gain = 0.9595 + 0.0148 * t + luma * (-0.0448 + 0.0059 * t + (0.0030 + 0.1151 * t) * luma);
  } else {
    float ease_ = 0.4 + 0.25 * t2;
    float sink = clamp(1.0 - luma * 1.4492754, 0.0, 1.0);
    grey = 0.1247 + luma * (1.0 - ease_ * luma - 0.16 * t * sink * sink);
    gain = (1.2942 - 0.086 * t) * (1.0 + luma * (-0.279 - 0.2 * t2 + 0.22 * t - (0.047 + 0.06 * t2 + 0.18 * t) * luma));
  }
  return clamp(grey + chroma * gain, 0.0, 1.0);
}

float outerShadow(vec2 p, float invD, float dropShift) {
  if (uShadow.x <= 0.0) return 0.0;
  float dropA = roundedFast(p - vec2(0.0, dropShift), uCenter, uInner, uRad.x) * invD;
  return dropA < uShadow.z ? uShadow.x * oneMinusBelow(dropA * uShadow.y) : 0.0;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uViewH - gl_FragCoord.y);
  float invD = 1.0 / uDensity;
  float dropShift = 8.0 * uDensity;
  bool night = uNight > 0.5;

  vec2 relA = p - uCenter;
  vec2 qA = abs(relA) - uInner;
  float dRaw = length(max(qA, vec2(0.0))) + min(max(qA.x, qA.y), 0.0) - uRad.x;
  if (dRaw > max(1.0, 0.85 * uDensity)) {
    outColor = vec4(0.0, 0.0, 0.0, outerShadow(p, invD, dropShift)) * uStrength;
    return;
  }

  float d = dRaw + easedQ(qA, uRad, uRoom);
  float m = uSide;
  float deep = -d * invD;
  float height = min(m * 0.25, 20.0) * uDensity;
  vec2 n = vec2(0.0, -1.0);
  float cover = 1.0;
  if (-d < height || deep < 8.7 || d > -1.5) {
    n = roundedGradQ(relA, qA);
    if (d > -1.5) cover = clamp(0.5 - d / (abs(n.x) + abs(n.y)), 0.0, 1.0);
  }

  // Just outside: the shadow, and the fine line that rings the glass.
  vec4 around = vec4(0.0);
  if (cover < 1.0) {
    float shade = outerShadow(p, invD, dropShift);
    vec3 keep = vec3(1.0 - shade);
    vec3 page = vec3(0.0);
    if (deep > -0.85) {
      page = sharp(p);
      vec3 wide = cell(uWide, p);
      float ny = abs(n.y);
      float turn = 90.0 - sqrt(max(1.0 - ny, 0.0)) * (89.99613 + ny * (-12.15326 + ny * (4.25484 - ny * 1.07311)));
      float line;
      vec3 ring;
      if (night) {
        line = clamp((75.0 - turn) * 0.01818182, 0.0, 1.0) * clamp(1.12 + 1.344 * min(deep, 0.0), 0.0, 1.0);
        ring = 0.65 * wide * clamp(1.0 - 1.15 * (dot(wide, LUMA) - 0.55), 0.0, 1.0);
      } else {
        line = (0.35 + 0.65 * clamp((75.0 - turn) * 0.01818182, 0.0, 1.0)) * clamp(1.12 + 1.344 * min(deep, 0.0), 0.0, 1.0);
        ring = 0.65 * wide;
      }
      keep *= 1.0 - line * (1.0 - ring);
    }
    float alpha = 1.0 - min(keep.r, min(keep.g, keep.b));
    around = vec4(page * (keep - 1.0 + alpha), alpha);
  }
  if (cover <= 0.0) {
    outColor = around * uStrength;
    return;
  }

  // The rim bends what lies under it, as a lens's edge does.
  vec2 q = p;
  if (-d < height) {
    float amount = min(m * 0.5, 60.0) * uDensity;
    float u = 1.0 - clamp(-d / height, 0.0, 1.0);
    q = p - n * (amount * (1.0 - sqrt(max(1.0 - u * u, 0.0))));
  }

  // A control shows the page sharp under its wide blur; a panel blurs it more towards its middle.
  float t = clamp((m - 64.0) * 0.01041667, 0.0, 1.0);
  float t2 = clamp((m - 64.0) * 0.025, 0.0, 1.0);
  vec3 c = sharp(q);
  if (t > 0.0) {
    float o0 = 0.68 * t;
    float o1 = 0.48 * t;
    float mid = m * 0.5;
    float opacity = o0 + (o1 - o0) * clamp((mid - deep) / max(mid - 1.0, 0.001), 0.0, 1.0);
    float v = 100.0 * opacity * opacity;
    c = mix(c, cell(uPanel, q), clamp(v / 46.24, 0.0, 1.0));
  }
  vec3 wide = cell(uWide, p);
  c = mix(c, wide, 0.5);
  c = mix(c, night ? min(c, wide) : max(c, wide), 0.9);
  if (deep < 1.0) {
    float line = 0.6 * clamp(1.0 - deep, 0.0, 1.0);
    if (line > 0.0) c = mix(c, cell(uEdge, p + n * (max(16.0, 0.25 * m) * 0.875 * uDensity)), line);
  }
  vec3 color = face(c, t, t2);
  color = mix(color, uTint.rgb, uTint.a);
  float press = uPress.x;
  color = mix(color, vec3(1.0), uPress.w * press);

  if (deep < 21.0) {
    float dropped = roundedFast(p - vec2(0.0, dropShift), uCenter, uInner, uRad.x) * invD;
    if (abs(dropped) < 13.0) color *= 1.0 - innerShadowAmt(dropped);
  }
  // The rim catches the light where it faces up or down.
  if (deep < 8.7) {
    float facing = abs(n.y);
    if (facing > 0.1736) {
      float off = sqrt(max(1.0 - facing, 0.0)) * (89.99613 + facing * (-12.15326 + facing * (4.25484 - facing * 1.07311)));
      float edge = 0.0;
      if (off < 58.0) {
        float far = 1.0 - deep * 0.11494253;
        edge = 0.374 * pow43(1.0 - off * 0.01724138) * far * far;
      }
      if (deep < 1.24 && off < 80.0) {
        edge += 1.45 * pow43(1.0 - off * 0.0125) * clamp(1.0 - deep * 0.8064516, 0.0, 1.0);
      }
      if (edge > 0.0) color = clamp(color + edge * (vibrant(color) - color), 0.0, 1.0);
    }
  }

  // A press is a light that follows the finger.
  if (press > 0.0) {
    float lineWidth = 0.7 * uDensity;
    float inside = -d;
    float away = length(p - uPress.yz) * uPressK.x;
    float light = exp(-away * away);
    color *= 1.0 - uPressK.z * press * (1.0 - light) * (1.0 - smoothstep(0.0, lineWidth * 10.0, inside));
    color = mix(color, vec3(1.0), uPressK.y * press * light);
    float arc = away * 0.52631579;
    color = mix(color, vec3(1.0), uPressK.w * press * exp(-arc * arc) * (1.0 - smoothstep(lineWidth * 1.5, lineWidth * 5.0, inside)));
  }
  outColor = (around * (1.0 - cover) + vec4(color * cover, cover)) * uStrength;
}`;

export const GLASS_CLEAR_FS = /* glsl */ `#version 300 es
precision highp float;
${SOURCE}
uniform vec2 uCenter;
uniform vec2 uInner;
uniform float uRadius;
uniform float uInvBand;
uniform float uDepth;
uniform float uDispersion;
uniform float uCyan;
uniform vec4 uTint;
uniform vec4 uRim;
uniform vec4 uLine;
uniform float uLineWidth;
uniform float uHighlightLimit;
uniform vec4 uDecay;        // clear edge: 1 / decay below, above, 1 / glow decay; 1 = clear edge
uniform vec4 uInset;        // strength, reach, drop, 0
uniform vec2 uInsetY;       // top, 1 / height
uniform vec3 uShadow;       // alpha, reach, drop (px)
uniform float uStrength;
uniform sampler2D uBlur;     // a frosted copy of the page, a quarter of the size
uniform float uFrost;        // 1 = look through the frosted copy, 0 = clear
out vec4 outColor;

${SHARED}

float field(vec2 p) { return roundedFast(p, uCenter, uInner, uRadius); }

vec3 frosted(vec2 p) {
  vec2 uv = clamp(regionPx(p) * uQScale, uQScale * 2.0, uSrcMax.zw);
  return texture(uBlur, uv).rgb;
}
vec3 look(vec2 p) { return uFrost > 0.0 ? mix(sharp(p), frosted(p), uFrost) : sharp(p); }

void main() {
  vec2 p = vec2(gl_FragCoord.x, uViewH - gl_FragCoord.y);
  vec2 rel = p - uCenter;
  vec2 qA = abs(rel) - uInner;
  float d = length(max(qA, vec2(0.0))) + min(max(qA.x, qA.y), 0.0) - uRadius;
  float cover = clamp(0.5 - d, 0.0, 1.0);
  if (cover <= 0.0) {
    // A wide soft shadow: darkening the page round the glass makes the glass read brighter.
    float sd = field(p - vec2(0.0, uShadow.z));
    if (uShadow.x <= 0.0 || sd >= uShadow.y) { outColor = vec4(0.0); return; }
    float fall = 1.0 - smoothstep(0.0, uShadow.y, sd);
    outColor = vec4(0.0, 0.0, 0.0, uShadow.x * fall * fall) * uStrength;
    return;
  }

  float t = clamp(1.0 + d * uInvBand, 0.0, 1.0);
  float inner = -d;
  vec2 outward = vec2(0.0, -1.0);
  if (t > 0.0 || inner < uHighlightLimit) outward = roundedGradQ(rel, qA);
  vec3 color;
  if (t <= 0.0) {
    color = look(p);
  } else {
    float shift = uDepth * t * t;
    vec2 way = outward * shift;
    color = vec3(look(p - way * (1.0 + uDispersion)).r, look(p - way).g, look(p - way * (1.0 - uDispersion)).b);
  }
  color = mix(color, uTint.rgb, uTint.a);
  if (uTint.a < 1.0) color.g = clamp(color.g + uCyan * max(color.b - color.r, 0.0), 0.0, 1.0);
  if (uInset.x > 0.0) {
    float below = -field(p - vec2(0.0, uInset.z));
    float high = (p.y - uInsetY.x) * uInsetY.y;
    color *= 1.0 - uInset.x * (1.0 - smoothstep(0.0, uInset.y, below)) * (1.0 - smoothstep(0.55, 1.0, high));
  }

  if (inner < uHighlightLimit) {
    float side = abs(outward.x);
    float up = abs(outward.y);
    float lineWidth = uLineWidth;
    if (uDecay.w > 0.5) {
      // A large clear shape: a solid ridge of light, and a soft glow behind it at the top and bottom.
      float past = inner - lineWidth * 0.9;
      float ridge = 0.25 * lineWidth;
      float invDecay = outward.y > 0.0 ? uDecay.x : uDecay.y;
      float angular = smoothstep(0.25, 0.92, up);
      float peak = smoothstep(-ridge, ridge, past) * exp(-max(past - ridge, 0.0) * invDecay);
      float glow = 0.14 * exp(-max(past, 0.0) * uDecay.z) * smoothstep(0.65, 0.96, up);
      float lit = max(peak, glow) * angular;
      color = mix(color, uRim.rgb, clamp(uRim.a * lit, 0.0, 1.0));
      color = mix(color, uLine.rgb, uLine.a * (0.55 + 0.45 * smoothstep(0.35, 0.9, side)) * (1.0 - smoothstep(lineWidth * 0.45, lineWidth * 0.95, inner)));
    } else {
      float lineEnd = lineWidth * 1.4;
      float crescent = lineWidth * (0.4 + 0.5 * up * up);
      float past = max(inner - lineEnd, 0.0);
      float thin = (1.0 - smoothstep(0.0, crescent, past)) * smoothstep(0.05, 0.4, up);
      float tail = 0.8 * exp(-past * (outward.y > 0.0 ? uDecay.x : uDecay.y)) * smoothstep(0.45, 0.95, up);
      float lit = max(thin, tail);
      color = mix(color, uRim.rgb, uRim.a * lit);
      color = mix(color, uLine.rgb, uLine.a * (0.33 + 0.67 * smoothstep(0.5, 0.95, side)) * (1.0 - smoothstep(lineWidth * 0.7, lineEnd, inner)));
    }
  }
  outColor = vec4(color * cover, cover) * uStrength;
}`;

/** A quarter of the page: each texel the mean of a 4×4 block, from four bilinear taps. */
export const GLASS_DOWN_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uTexel;   // 1 / source texture size
uniform vec2 uMaxUV;   // highest uv inside the source region
in vec2 vUV;
out vec4 outColor;
void main() {
  vec2 base = gl_FragCoord.xy * 4.0;
  vec3 s = vec3(0.0);
  for (int j = 0; j < 2; j++)
    for (int i = 0; i < 2; i++) {
      vec2 uv = (base + vec2(float(i) * 2.0 - 1.0, float(j) * 2.0 - 1.0)) * uTexel;
      s += texture(uSrc, clamp(uv, uTexel * 0.5, uMaxUV)).rgb;
    }
  outColor = vec4(s * 0.25, 1.0);
}`;

/** One direction of a Gaussian blur, kept inside the region. */
export const GLASS_BLUR_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uStep;    // one texel along the blur, in uv
uniform vec2 uMinUV;
uniform vec2 uMaxUV;
uniform float uSigma;  // texels
in vec2 vUV;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uSrc, 0));
  int r = int(min(ceil(uSigma * 3.0), 40.0));
  float k = -0.5 / max(uSigma * uSigma, 1e-4);
  vec3 sum = texture(uSrc, clamp(uv, uMinUV, uMaxUV)).rgb;
  float wsum = 1.0;
  // Pairs of taps read between texels, so one bilinear fetch stands for two.
  for (int i = 1; i <= 40; i += 2) {
    if (i > r) break;
    float w0 = exp(float(i * i) * k), w1 = exp(float((i + 1) * (i + 1)) * k);
    float w = w0 + w1;
    float o = float(i) + w1 / max(w, 1e-6);
    sum += w * (texture(uSrc, clamp(uv + uStep * o, uMinUV, uMaxUV)).rgb + texture(uSrc, clamp(uv - uStep * o, uMinUV, uMaxUV)).rgb);
    wsum += 2.0 * w;
  }
  outColor = vec4(sum / wsum, 1.0);
}`;

/**
 * The lens a switch's or slider's knob turns into while it is held (iOS 26/27). Measured off the
 * simulator at 2x, every length below is in points and scaled by the density:
 * - what lies under it is seen smaller, 1.14 across and 1.31 up and down, from its centre;
 * - only the outer 4 pt bend, and steeply, pulling the page inward round the rim;
 * - inside it is a shade lighter (+9/255);
 * - a 1 pt outline that is the page under it squared and darkened: light grey on white, deep green
 *   on green, with the sides darker than the top and bottom;
 * - a hairline of the bent, brightened page inside the outline at the top and bottom;
 * - the rim's shadow falls 7 pt down as a soft ring: inside it shades the top and sides (to 9%),
 *   outside it shows below only (to 7.5%), never above.
 */
export const GLASS_LENS_FS = /* glsl */ `#version 300 es
precision highp float;
${SOURCE}
uniform vec2 uCenter;
uniform vec2 uInner;
uniform float uRadius;
uniform float uD;          // device px per point
uniform vec2 uZoom;
uniform float uNight;
uniform float uStrength;
uniform float uFrost;      // 0 clear … 1 frosted white: the lens passes through this as it forms and goes
uniform float uSolid;      // 1: the plain white knob itself
uniform float uKnobShadow; // 1: the knob, solid, casts a slider knob's soft shadow
out vec4 outColor;

${SHARED}

float field(vec2 p) { return roundedFast(p, uCenter, uInner, uRadius); }

void main() {
  vec2 p = vec2(gl_FragCoord.x, uViewH - gl_FragCoord.y);
  vec2 rel = p - uCenter;
  vec2 qA = abs(rel) - uInner;
  float d = length(max(qA, vec2(0.0))) + min(max(qA.x, qA.y), 0.0) - uRadius;
  float cover = clamp(0.5 - d, 0.0, 1.0);
  vec2 n = roundedGradQ(rel, qA);

  // The rim's shadow: a ring round the shape moved 7 pt down.
  float ds = field(p - vec2(0.0, 7.0 * uD));
  float sig = 6.0 * uD;
  float ring = exp(-(ds * ds) / (sig * sig));
  float outside = 0.075 * ring * clamp(0.3 + 0.7 * n.y, 0.0, 1.0) * (uNight > 0.5 ? 2.0 : 1.0) * (1.0 - uSolid) * (1.0 - 0.6 * uFrost);
  // The white knob's own shadow: 1 pt down, soft over about 5 pt.
  float dk = max(field(p - vec2(0.0, 1.0 * uD)), 0.0);
  outside += uKnobShadow * uSolid * 0.12 * exp(-(dk * dk) / (6.0 * uD * uD));

  vec3 color = vec3(0.0);
  if (cover > 0.0) {
    float inner = -d;
    // Smaller from the centre, then, over a 7 pt band along the rim, pulled more and more inward
    // as the glass curves away: what lies inside bends round with the outline, so a switch's
    // track sweeps up into the rim at the lens's far corners.
    // Like a dome: near the middle what is under shows at its own size, squeezed more and more
    // toward the top and bottom (a switch's track, 14 pt from the middle, shows at 10.7).
    float halfH = uInner.y + uRadius;
    float ry = rel.y / halfH;
    float fy = 1.0 + (uZoom.y - 1.0) * 3.4 * ry * ry;
    // Toward the left and right ends the glass bends what is under it tall: a thin slider track
    // flares out to some 14 pt where it meets the outline.
    float dx = uInner.x + uRadius - abs(rel.x);
    float flare = mix(0.42, 1.0, smoothstep(0.0, 5.0 * uD, dx));
    vec2 base = uCenter + vec2(rel.x * uZoom.x, rel.y * fy * flare);
    float t = clamp(1.0 - inner / (7.0 * uD), 0.0, 1.0);
    vec2 q = base - n * (10.5 * uD) * t * t;
    if (uFrost > 0.001) {
      // Frosted: what is seen through is blurred, and the glass whitens toward the knob it was.
      vec3 acc = vec3(0.0);
      float rad = 7.0 * uD * uFrost;
      for (int i = 0; i < 16; i++) {
        float fi = float(i);
        float ang = fi * 2.39996;
        float rr = rad * sqrt((fi + 0.5) / 16.0);
        acc += sharp(q + rr * vec2(cos(ang), sin(ang)));
      }
      color = mix(sharp(q), acc / 16.0, min(1.0, uFrost * 3.0));
    } else {
      color = sharp(q);
    }
    color = min(color + 9.0 / 255.0, vec3(1.0));

    // The hairline inside the outline, top and bottom: there the rim bends hardest and shows the
    // page from well inside, brightened (green over a switch's track, white over the panel).
    float hair = smoothstep(0.95 * uD, 1.2 * uD, inner) * (1.0 - smoothstep(1.5 * uD, 1.75 * uD, inner)) * abs(n.y);
    vec3 deep = min(sharp(base - n * (15.0 * uD)) + 0.17 + 9.0 / 255.0, vec3(1.0));
    color = mix(color, deep, hair * (1.0 - uFrost));
    color = mix(color, vec3(0.988), 0.78 * uFrost * uFrost);

    // The shade of the rim's shadow inside.
    color *= 1.0 - 0.088 * ring * (1.0 - uFrost);

    // The outline: the page right under it, squared and darkened.
    vec3 under = sharp(p);
    float k = mix(0.8, 0.66, n.x * n.x);
    float line = 1.0 - smoothstep(1.0 * uD, 1.45 * uD, inner);
    color = mix(color, under * under * k, line * (1.0 - uSolid) * (1.0 - 0.7 * uFrost));
    color = mix(color, vec3(0.988), uSolid);
  }
  float a = cover + outside * (1.0 - cover);
  outColor = vec4(color * cover, a) * uStrength;
}`;
