// The screen and the foam simulation share this height field in CSS pixels (y down).
uniform highp sampler2D uProfile;
uniform highp sampler2D uNoise, uWash;
uniform float uTime, uSpeed;
// Top of the simulated strip, width and height.
uniform vec3 uStrip;

vec4 field(vec2 p) {
  vec2 f = fract(p);
  return textureLod(uNoise, (floor(p) + f * f * (3. - 2. * f) + .5) / 256., 0.);
}

const mat2 turn = mat2(.8, .6, -.6, .8);
vec4 fractal(vec2 p) {
  vec4 v = .55 * field(p);
  p = turn * p * 2.12;
  v += .26 * field(p + 23.);
  p = turn * p * 2.12;
  return v + .13 * field(p) + .06 * field(turn * p * 2.12);
}

// Float textures only need NEAREST support. Both passes interpolate the same two columns.
vec4 profile(float col, int row) {
  int i = int(floor(col));
  return mix(texelFetch(uProfile, ivec2(i, row), 0), texelFetch(uProfile, ivec2(i + 1, row), 0), fract(col));
}

float edgeOf(vec4 shore, vec2 p) {
  // Small scallops stay put on the beach as the last thin sheet of water recedes.
  vec2 f = field(p * vec2(.055, .018) + vec2(0., uTime * .23)).xy - .5;
  float scallop = field(p * vec2(.135, .04) + f * 2.).z - .5;
  return shore.x - shore.y + 6.8 * f.x + 2.6 * f.y + 2.1 * scallop;
}

// Crest height and gradient, the nearest breaking lip and the turbulence behind it.
// A roller folds over in patches and retains a ragged outline as it runs onto the sand.
vec2 breakers(float col, vec2 p, vec4 shore, out float height, out vec2 slope) {
  height = 0.;
  slope = vec2(0.);
  vec2 foam = vec2(0.);
  vec2 drift = vec2(p.x, p.y + uTime * uSpeed * .78 + shore.y * .48);
  vec3 fold = field(drift * vec2(.037, .021)).xyz - .5;
  float ragged = dot(fold, vec3(18., 10., 4.)) + 6. * (field(drift * .125).r - .5);
  for (int i = 1; i < textureSize(uProfile, 0).y; ++i) {
    vec4 crest = profile(col, i);
    float z = p.y - crest.x;
    float inv = z < 0. ? 1. / 484. : 1. / 3600.;
    float rise = crest.y * exp(-z * z * inv);
    height += rise;
    slope += vec2(-crest.w, 1.) * (-2. * z * inv * rise);
    float v = z + 3. + ragged * (.38 + crest.z);
    float w = 2. + crest.z * (7. + 6. * fold.x);
    float lip = exp(-abs(v) / w);
    float rush = smoothstep(-4., 3., v) * exp(-max(0., v) / (9. + 17. * crest.z));
    foam = max(foam, crest.z * vec2(lip, rush));
  }
  return foam;
}
