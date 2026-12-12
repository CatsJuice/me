#version 300 es
precision highp float;
#include surf-common.glsl
uniform float uDt, uHeight;
uniform sampler2D uLocal;
in vec2 vUV;
out vec4 o;

void main() {
  // Only simulate the few hundred pixels around the shoreline.
  vec2 p = vec2(0., uStrip.x) + vUV * uStrip.yz;
  float col = vUV.x * float(textureSize(uProfile, 0).x - 1);
  vec4 shore = profile(col, 0);
  float d = p.y - edgeOf(shore, p);
  float s = p.y - shore.x;
  float h;
  vec2 slope;
  vec2 roller = breakers(col, p, shore, h, slope);
  vec4 turbulence = field(p * .031 + vec2(.13, .28) * uTime) - .5;
  float nearShore = 1. - smoothstep(-12., 52., s);
  float water = smoothstep(-1., 2., d);
  // Follow the bore up the beach, then carry the broken remnants back down in narrow streams.
  float drag = .74 + .42 * turbulence.b;
  vec2 flow = vec2(2., -uSpeed * (.065 + .6 * h + .46 * roller.y));
  flow.y = mix(flow.y, -shore.z * drag, nearShore);
  flow += turbulence.xy * (10. + 24. * roller.y);
  flow.x += slope.x * 125.;
  flow *= water * (1. - smoothstep(.1, .94, texture(uLocal, vec2(vUV.x, 1. - p.y / uHeight)).r));
  vec4 prev = texture(uWash, vUV);
  vec4 carried = texture(uWash, vUV - flow * uDt / uStrip.yz);
  float lip = max(roller.x, roller.y * .92);
  float front = (1. - smoothstep(0., 9., abs(d))) * smoothstep(1., 38., shore.z);
  float source = max(lip, front) * (.87 + turbulence.w * .56);
  // R = transported froth. G = thin film. B = slowly drying grains. A = entrained bubbles.
  // Film and wetness remain on the sand as the foam and bubbles move.
  float foam = max(source, carried.r * exp(-uDt * (.87 + .68 * turbulence.z + 2.7 * (1. - water))));
  float film = max(water, prev.g - uDt * (.86 + .48 * turbulence.x));
  float wet = max(water, prev.b - uDt * (.102 + .035 * turbulence.x));
  float air = max(foam, carried.a - uDt * (.26 + .21 * turbulence.z));
  // Unbiased rounding keeps slow drying independent of frame rate even on an 8-bit target.
  vec4 jitter = texelFetch(uNoise, (ivec2(gl_FragCoord.xy) + int(uTime * 173.) * ivec2(13, 47)) & ivec2(255), 0) - .5;
  o = clamp(vec4(foam, film, wet, air) + jitter / 255., 0., 1.);
}
