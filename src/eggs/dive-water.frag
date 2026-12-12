// The water column is drawn directly in display space. Distances on the glass are
// in screen heights. Trace the upper rays back to a rippling, horizontal ceiling.
uniform sampler2D field;
uniform float aspect, clockTime, depth, pan;
varying vec2 screen;

vec3 waves(vec2 p) {
  float t = clockTime * .0016;
  vec3 a = texture2D(field, p*.027 + vec2(-t,t)).xyz;
  vec3 b = texture2D(field, p*.068 + vec2(t,t) + a.xy*.0028).xyz;
  vec3 c = texture2D(field, p*.157 - vec2(t,t) + b.yz*.0032).xyz;
  return .53*a + .30*b + .17*c;
}

void main(){
  vec2 p = (screen-.5) * vec2(aspect,1.);
  float t = clockTime;
  float h = 1.-screen.y;
  float d = depth + (h-.5)*6.;
  float sunX = -.18 * min(aspect,1.5) - pan*.023;
  vec2 toSun = p - vec2(sunX, .52 + depth*.045);
  float r2 = dot(toSun,toSun);

  vec3 col = mix(vec3(.016,.29,.48),vec3(.075,.81,.81),pow(1.-h,1.8));
  col = mix(col, mix(vec3(.016,.090,.213),vec3(.016,.54,.68),1.-h),smoothstep(.0,17.,d));
  col = mix(col, mix(vec3(.008,.033,.118),vec3(.018,.24,.42),1.-h),smoothstep(14.,29.,d));
  col = mix(col, mix(vec3(.013,.014,.067),vec3(.042,.073,.224),1.-h),smoothstep(24.,42.,d));
  col = mix(col, mix(vec3(.003,.004,.015),vec3(.003,.034,.062),1.-h),smoothstep(44.,59.,d));

  if(depth<37.) {
    // Angular samples keep rays on the same bearing as they fan out.
    float a = toSun.x / (-toSun.y + .40 + abs(toSun.x)*.14);
    float ca = a*.028 + t*.00075;
    float rays = texture2D(field,vec2(ca,.04-t*.002)).x;
    rays *= rays;
    rays += .6 * texture2D(field,vec2(ca*3.,.214+t*.003)).y;
    rays += .3 * texture2D(field,vec2(ca*8.,.85-t*.005)).z;
    rays += .1 * texture2D(field,vec2(ca*23.,.73-t*.008)).z;
    float fade = (1.-smoothstep(6.,37.,depth)) * exp(-h*2.3);
    col += vec3(.25,.37,.32)*max(0.,rays-.50)*fade;
    col += vec3(.38,.25,.14)*exp(-r2*3.1) + vec3(.48,.32,.26)*exp(-r2*22.);

    if(p.y > .08 && depth<8.) {
      float y = p.y-.075;
      vec2 q = vec2(p.x*.88,1.35)/(y+.04);
      vec3 n = waves(q + vec2(pan*.18,t*.056));
      float fresnel = n.z - .45 + .38*(n.x-.5);
      float crest = 1.-smoothstep(.012,.094,abs(fresnel-.08));
      float glint = smoothstep(.14,.32,fresnel);
      vec3 sky = mix(vec3(.015,.33,.48), vec3(.44,.97,.96), smoothstep(-.12,.17,fresnel));
      sky += vec3(.46,.44,.33)*glint + exp(-r2*10.)*(.26 + .46*glint);
      sky += vec3(.26,.36,.29)*crest*n.y;
      float top = smoothstep(.16,.50,p.y + (n.x-.5)*.10 - depth*.053);
      col = mix(col, sky, top*.86);
    }
  }

  // A soft halo behind the abyssal plain and faint inhomogeneity in the water.
  vec2 cloud = vec2(p.x + pan*.024, p.y - depth*.05);
  vec3 veil = waves(cloud*.42);
  col *= .88 + .21*veil.y + .06*veil.x;
  float falloff = length(p * vec2(1./max(.84,aspect),.92));
  col *= 1.-.48 * smoothstep(.30,.83,falloff);
  float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))));
  gl_FragColor = vec4(col + (grain-.5)*.009, 1.);
}
