#version 300 es
precision highp float;
in vec2 p;
out vec4 frag;
uniform sampler2D ink, cut;
uniform vec2 extent, light, down;
uniform int finish;
uniform float lift, opacity;
uniform vec2 n;
uniform float crease, radius;

float mask(vec2 uv, float lod) {
  if(any(greaterThan(abs(uv - .5), vec2(.5)))) return 0.;
  return textureLod(cut, uv, lod).a;
}
float noise(vec2 v) {
  vec3 q = fract(v.xyx * vec3(.1031,.103,.0973));
  q += dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float band(float d, float width) {
  return 1. - smoothstep(0., width, abs(d));
}
vec3 spectrum(float v) {
  return .55 + .45 * cos(6.2831853 * (v + vec3(0.,.67,.33)));
}

vec4 surface(vec2 q, float bend, bool back, float lod) {
  vec2 uv = q / extent + .5;
  float a = mask(uv,lod);
  if (a < .001) return vec4(0.);
  vec4 art = textureLod(ink, uv, lod);
  vec3 rgb = mix(vec3(1.),art.rgb,art.a);
  float grain = noise(floor(q*2.));
  float u = dot(uv-.5,normalize(vec2(.82,.45)+light*.29)) + dot(light,vec2(.43,.21)) + bend*.23;
  float gleam = band(u-.11,.11) + band(u-.2,.02)*.55;
  float bevel = mask(uv+down*1.35/extent,lod) - mask(uv-down*1.35/extent,lod);
  float inner = dot(rgb,vec3(.24,.62,.14));
  if (back) {
    // Slight show-through, a stamped crosshatch and a satin highlight on the adhesive.
    float lattice = smoothstep(.72,1.,sin(q.x*1.1)*sin(q.y*1.1));
    float facing = dot(n,normalize(down-.35*light));
    rgb = mix(vec3(.965,.935,.865),rgb,finish == 1 ? .24 : .105);
    rgb += (grain-.5)*.056 + lattice*.032;
    // A darker grazing angle and a narrow highlight that tracks the roll.
    rgb *= 1. - (.39+.075*facing)*(1. - smoothstep(1.57,2.61,bend));
    rgb += .23 * band(bend-2.44+.25*facing,.34) + .058 * gleam;
    rgb += .035 * band(bend-1.73,.12);
  } else {
    if (finish == 0) {
      rgb += .10*gleam + .035*(grain-.5) + .04*band(u+.25,.24);
    } else if (finish == 1) {
      // Clear vinyl with a glassy lip. Leave enough ink to read over another sticker.
      a *= clamp(.22 + .66*art.a + .36*gleam + .75*abs(bevel),0.,1.);
      rgb = mix(rgb,vec3(.72,.935,1.),.035) + .31*gleam + .1*band(u+.19,.04);
    } else if (finish == 2) {
      vec2 stepUV = normalize(light+vec2(.6,.83)) * 1.6 / extent;
      vec4 lo = textureLod(ink,uv-stepUV,lod);
      vec4 hi = textureLod(ink,uv+stepUV,lod);
      float emboss = dot(hi.rgb*hi.a-lo.rgb*lo.a,vec3(.3,.55,.15));
      float brushed = noise(vec2(floor(q.y*3.),floor(q.x*.045)));
      float shine = .85 + .22*cos(17.*u) + .16*sin(32.*u) + .055*brushed;
      rgb = mix(vec3(.88,.90,.98),rgb,art.a) * shine;
      rgb += .34*emboss + gleam*.33 + .22*band(u+.26,.07);
    } else {
      vec2 f = q*.118;
      float chip = noise(floor(f)+step(1.,fract(f.x)+fract(f.y))*.5);
      float phase = u*1.9 + .3*uv.y + .19*length(uv-.5) + .105*chip;
      vec3 foil = spectrum(phase);
      float fire = band(fract(phase*1.8+chip)-.5,.055);
      rgb = mix(rgb,foil,(.065+.32*inner+.055*fire)*art.a);
      rgb = mix(.56+.47*foil,rgb,art.a);
      rgb += .27*gleam + .23*fire*inner + (grain-.5)*.075;
    }
    rgb *= 1. - .36*smoothstep(.35,1.57,bend);
    rgb += .18*band(bend-.48,.32);
  }
  rgb += bevel*.24;
  return vec4(clamp(rgb,0.,1.)*a,a);
}

// Invert a cylindrical fold. An outward ray from the crease hits the flat sheet,
// the round lip, then the reflected flap. Each sample uses the real die-cut mask.
float distanceOnPaper(float d, bool back) {
  float arc = radius * asin(clamp(d/radius,0.,1.));
  float unbent = min(d,0.);
  return back ? 3.141593*radius - arc - unbent : arc + unbent;
}
vec2 paperAt(vec2 pos, bool back) {
  float d = dot(pos,n)-crease;
  return pos + n * (distanceOnPaper(d,back)-d);
}

// Keep the blur footprint inside the transparent bleed of the mip chain.
// Wider penumbras need extra samples, only ever on the moving sticker.
float softMask(vec2 q, float blur) {
  vec2 uv = q / extent + .5;
  float lod = min(4.3,log2(blur*3.));
  float value = mask(uv,lod);
  if (blur > 5.) {
    vec2 stepUV = (blur-5.)*.78 / extent;
    value = value*.28 + .18*(
      mask(uv+stepUV,lod) + mask(uv-stepUV,lod)
      + mask(uv+stepUV*vec2(1.,-1.),lod) + mask(uv-stepUV*vec2(1.,-1.),lod));
  }
  return value;
}

float shadow(vec2 offset, float blur, bool back) {
  vec2 pos = p - offset;
  if (radius <= 0.) return softMask(pos,blur);
  float d = dot(pos,n)-crease;
  float limit = 1.-smoothstep(radius-blur,radius+blur,d);
  if (limit <= 0.) return 0.;
  return limit * softMask(paperAt(pos,back),blur);
}

vec4 over(vec4 front, vec4 under) {
  return front + under * (1. - front.a);
}

void main() {
  float d = dot(p,n)-crease;
  float aa = max(fwidth(d),.35);
  float lod = max(0.,log2(max(length(dFdx(p)),length(dFdy(p)))*2.));
  float contact = shadow(down*(1.7+lift*12.),1.+lift*9.,false)*.25;
  contact += shadow(down*(3.7+lift*15.),5.+lift*9.,false)*.14;
  vec4 base = vec4(.13,.09,.06,1.) * contact * (finish == 1 ? .34 : 1.);
  if (radius <= 0.) {
    frag = over(surface(p,0.,false,lod),base)*opacity;
    return;
  }

  // The free end is two radii above the page. Its shadow also falls on
  // the attached part, and the narrow inner crease remains in contact.
  float z = min(radius*2.,38.);
  float occlusion = .30*shadow(down*(1.5+.38*z+lift*12.),2.+.32*z+8.*lift,true);
  occlusion += .17*shadow(-n*(.08*z),1.+.14*z,true);
  vec4 flapShadow = vec4(.08,.055,.035,1.) * occlusion;
  float lip = 1.-smoothstep(radius-aa*.5,radius+aa*.5,d);
  vec4 result = over(flapShadow,base);
  if(lip>0.) {
    float angle = asin(clamp(d/radius,0.,1.));
    float mip = lod + min(1.8,-.5*log2(max(.05,cos(angle))));
    vec4 face = surface(paperAt(p,false),angle,false,mip);
    vec4 flap = surface(paperAt(p,true),3.141593-angle,true,mip);
    vec4 paper = over(flap,over(flapShadow,over(face,base)));
    result = mix(result,paper,lip);
  }
  frag = result * opacity;
}
