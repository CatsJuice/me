// Water on the actual page, before the camera goes through the surface.
uniform sampler2D field;
uniform float aspect, clockTime, level, seal, immersion;
varying vec2 screen;

float swell(float x, float t) {
  return .024*sin(x*8.3-t*2.4) + .012*sin(x*15.3+t*2.9) + .006*sin(x*26.-t*4.8);
}

// Air caught in the rising water. Different cell sizes move at different speeds.
float bubbles(vec2 p, float t, float density) {
  vec2 cell = floor(p);
  vec4 rnd = texture2D(field,(cell+.5)/256.);
  vec2 q = fract(p) - .5 + .54*(rnd.xy-.5);
  q.x += sin(t*5.+rnd.y*28.)*.055;
  q.y *= 1.1;
  float radius = .038 + .15*rnd.w*rnd.w;
  float r = length(q);
  float rim = 1.-smoothstep(.0,.038,abs(r-radius));
  float light = 1.-smoothstep(.0,radius*.58,length(q+radius*vec2(.27,.44)));
  return (1.-smoothstep(.0,.065,rnd.z-density+.065)) * (rim*(.28 - q.y*.72) + light*.8);
}

void main(){
  float t = clockTime;
  vec2 p = vec2(screen.x * aspect, 1.-screen.y);
  vec3 chop = texture2D(field, vec2(p.x*.12-t*.009,t*.009)).xyz;
  float y = p.y - level - swell(p.x,t) + .003*(chop.x-.5);
  if(y < -.003) discard;
  float wet = smoothstep(-.0018,.0018,y);
  float h = max(y,0.);
  float sun = (screen.x-.33)*aspect;
  float a = sun / (.42+h+abs(sun)*.19);
  float light = texture2D(field,vec2(a*.032,t*.002)).r;
  light += .45*texture2D(field,vec2(a*.104,-t*.002)).g;
  light += .24*texture2D(field,vec2(a*.28,t*.004)).r;
  vec3 col = mix(vec3(.004,.19,.39), vec3(.006,.73,.78), exp(-h*2.4));
  col += vec3(.21,.25,.20) * max(0.,light-.58) * exp(-h*1.85);
  col += vec3(.45,.40,.29) * exp(-sun*sun*5.-h*3.4);

  // A second lapping edge, fine crescent glints and rippled reflections.
  float back = h - .018 + .014*sin(p.x*13.+t*2.2) - .008*sin(p.x*28.-t*3.);
  vec2 q = vec2(p.x*.063+t*.003, h*.33 + t*.004);
  float ripple = texture2D(field,q+.002*chop.xy).g;
  float glint = smoothstep(.50,.82,ripple)*exp(-h*12.);
  float crest = exp(-abs(y-.002)*450.) + .52*exp(-abs(back)*310.);
  float lens = exp(-abs(y-.009)*92.);
  float strand = 1.-smoothstep(.0,.085,abs(ripple-.45));
  col += vec3(.67,.72,.64)*(crest + glint*.7 + strand*.28*exp(-h*11.));
  col -= vec3(.06,.26,.18)*lens*(.45+.52*chop.b);
  col += vec3(.03,.19,.20)*exp(-abs(y-.017)*144.);
  float spray = seal*(1.-immersion);
  vec2 flow = p + vec2(0., t*.115 - level*.28);
  float air = bubbles(flow*14., t, .16+spray*.15);
  air += bubbles((p + vec2(.13,t*.074-level*.19))*31., t, .105+spray*.07);
  air += bubbles((p + vec2(.37,t*.18-level*.39))*6., t, .012+spray*.18);
  col += vec3(.7,.91,1.)*air;

  float alpha = .30 + .67*smoothstep(.06,.50,h) + .41*crest + .36*lens + .36*glint + air*.8;
  // The undersides of the floating cards linger in the shallows as we pass.
  alpha = mix(min(1.,alpha),1.,seal*seal);
  gl_FragColor = vec4(col, wet * alpha * (1.-immersion));
}
