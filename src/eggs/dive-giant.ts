import * as THREE from 'three'

/**
 * The camera only ever sees a fraction of this animal. Its near flank curves
 * around a glassy eye, with a field of photophores following the gill arches.
 */
export function giant(narrow: boolean, field: THREE.IUniform<THREE.DataTexture>) {
  const root = new THREE.Group()
  const uniforms = {
    field,
    lightPos: {
      value: new THREE.Vector3(),
    },
    beamDir: {
      value: new THREE.Vector3(),
    },
    clockTime: { value: 0 },
    awake: { value: 0 },
    echo: { value: 0 },
    answer: { value: 0 },
    gaze: {
      value: new THREE.Vector2(),
    },
  }
  // Local origin is the socket. Longitudinal folds of the skin continue
  // beneath the eye and tighten into ridges towards the tail.
  const skin = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec3 p, world, n;
      uniform float clockTime;
      void main() {
        vec3 u=position;
        #ifdef USE_INSTANCING
          u=(instanceMatrix*vec4(u,1.)).xyz;
        #endif
        float gills = smoothstep(2.,8.,-u.x);
        float arc = u.x-u.y*.38+u.y*u.y*.048;
        u.z += gills*(.36*sin(arc*2.5 + .12*sin(clockTime))+.13*sin(arc*5.));
        u.y += .43*sin(u.x*.51+clockTime*.44) * smoothstep(2.,14.,abs(u.x));
        u.z -= .38*exp(-dot(u.xy,u.xy)*.18);
        p=u;
        world=(modelMatrix*vec4(u,1.)).xyz;
        n=normalMatrix*normal;
        #ifdef USE_INSTANCING
          n=normalMatrix*mat3(instanceMatrix)*normal;
        #endif
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: `
      varying vec3 p,world,n;
      uniform sampler2D field;
      uniform float clockTime,echo,awake,answer;
      uniform vec3 lightPos,beamDir;
      void main() {
        vec2 uv=p.xy + p.z*vec2(.09,.46);
        vec3 noise=texture2D(field,uv*.013).xyz;
        vec2 crags=texture2D(field,uv*.087+noise.yz*.004).xy;
        vec3 normalDir=normalize(n);
        float arc=p.x-p.y*.38+p.y*p.y*.048;
        float gills = smoothstep(2.,8.,-p.x);
        float crest = .5+.5*sin(arc*2.5+.22*noise.y);
        float r=length(p.xy*vec2(.96,1.14))+.09*noise.x;
        float ridge=.5+.5*cos(r*10.+.73*noise.y);
        float socket=1.-smoothstep(1.95,3.3,r);
        float facing = max(0.,dot(normalize(n),vec3(0.,0.,1.)));
        float edge=pow(1.-facing,2.);
        // Smooth analytic normal perturbation along the gill slits.
        float slope = gills*(.75*cos(arc*2.5)+.46*cos(arc*5.));
        normalDir=normalize(normalDir+vec3(-slope,slope*(.38-.096*p.y),.0));
        float diffuse=max(0.,dot(normalDir,vec3(-.32,.78,.56)));
        float folds= .43+.48*noise.r+.16*crags.x+.14*noise.z;
        folds*=mix(1.,.28+.83*crest,gills);
        folds*=mix(1.,.24+ridge,socket);
        vec3 hue=mix(vec3(.034,.062,.116),vec3(.086,.245,.32),diffuse);
        vec3 skin=hue*folds + edge*vec3(.02,.095,.13);
        // A long, closed mouth with a faint blue lip.
        float mouth = abs(p.y+2.85-.054*pow(max(0.,p.x+1.),2.)+.17*sin(p.x*1.3));
        float jaw = smoothstep(-4.,-.6,p.x);
        skin *= 1.-.9*exp(-mouth*5.)*jaw;
        skin += vec3(.013,.042,.058)*exp(-abs(mouth-.24)*12.)*jaw;
        vec3 delta=world-lightPos;
        float lit=smoothstep(.79,.995,dot(normalize(delta),beamDir));
        skin*=.49+3.2*lit*exp(-length(delta)*.095);
        // Two trails of living light along its brow, plus smaller spots between.
        vec2 s=vec2(p.x,p.y-2.99+.31*cos(.63*p.x)+.016*p.x*p.x);
        s.x+=.09*sin(s.x*1.7);
        float pin = length(vec2(fract(s.x*1.28)-.5,s.y));
        float small = length(vec2(fract((s.x+.19)*2.76)-.5,(s.y-.43)*1.65));
        float flicker=.6+.35*sin(floor(s.x*1.28)*1.46+clockTime*.64);
        float dots=exp(-pin*17.)*1.25+.24*exp(-pin*4.)+.63*exp(-small*12.);
        dots += .48*smoothstep(.85,.99,noise.r)*smoothstep(.55,.9,noise.g);
        // A rolling wave of light answers the last recovered signal.
        float wake = answer * pow(.5+.5*cos(s.x*.93+clockTime*3.4),4.);
        skin += mix(vec3(.16,.82,1.),vec3(.99,.61,.17),wake)*dots*(.30+flicker+1.85*echo+2.*wake);
        skin += vec3(.01,.27,.36)*wake*exp(-abs(s.y)*1.6);
        skin += vec3(.45,.17,.038)*exp(-abs(r-1.58)*2.4)*awake;
        float gloom = smoothstep(16.,34.,length(cameraPosition-world));
        gl_FragColor=vec4(mix(skin,vec3(.005,.014,.031),gloom*.92),1.);
      }`,
  })
  const head = new THREE.SphereGeometry(1, 180, 100)
  head.scale(29, 9.5, 10)
  head.translate(-15, -1.2, -8.45)
  const body = new THREE.Mesh(head, skin)
  root.add(body)
  const eye = new THREE.Mesh(new THREE.SphereGeometry(1, 80, 52), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec3 p;
      void main() {
        p=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 p;
      uniform vec2 gaze;
      uniform float awake,clockTime,echo;
      uniform sampler2D field;
      void main() {
        // The lids narrow to a slit until the visitor comes close.
        vec2 q=p.xy;
        float lid=awake*(.80-.52*q.x*q.x)-abs(q.y+.16*q.x+.05);
        float border=length(q*vec2(.96,1.08));
        float opening=smoothstep(-.034,.024,lid)*(1.-smoothstep(.87,.99,border));
        vec3 fold=vec3(.029,.074,.126)*(.48+.41*p.z+.12*cos(52.*lid));
        fold*=.63+.45*texture2D(field,q*.12).x;
        q-=gaze*p.z;
        float r=length(q*vec2(1.04,.97));
        vec2 polar=q/(r+.0001);
        float rays=texture2D(field,polar*.22*(1.+.30*r)).r;
        float threads=texture2D(field,polar*.47+r*.009).g;
        float cords=texture2D(field,polar*.057).b;
        float fire=.26+.40*rays+.36*threads+.35*cords;
        fire*=.83+.16*sin(23.*r+cords*4.);
        vec3 iris=mix(vec3(1.,.62,.13),vec3(.77,.14,.038),smoothstep(.41,.86,r))*fire;
        iris+=vec3(1.,.48,.17)*(.4+echo*.32)*exp(-abs(r-.55)*11.);
        iris*=1.-smoothstep(.71,.90,r);
        float pupil=length(q*vec2(2.68,1.))+.008*cords;
        iris*=smoothstep(.48-.13*echo,.51-.13*echo,pupil);
        iris+=vec3(.015,.031,.054);
        vec3 glass=iris*smoothstep(0.,.32,lid);
        glass+=vec3(.13,.31,.46)*smoothstep(.08,.71,p.y)*p.z;
        vec2 spot=p.xy-vec2(-.29,.31);
        glass+=vec3(.76,.94,1.)*exp(-55.*dot(spot,spot));
        glass+=vec3(.83,.94,1.)*exp(-65.*length(spot+vec2(.14,.08)));
        glass+=vec3(.72,.25,.03)*exp(-abs(lid)*24.)*awake;
        gl_FragColor=vec4(mix(fold,glass,opening),1.);
      }`,
  }))
  eye.scale.set(2.5, 2.18, 1.27)
  eye.position.z = 0.14
  root.add(eye)

  // Long fins rising out of the shadow. Each row sweeps back with a lag
  // towards its tip, lit from above, the belly disappearing into the trench.
  const fins = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 16), skin, 10)
  const shape = new THREE.Object3D()
  for (let i = 0; i < 10; i++) {
    shape.position.set(4 - i * 2.27, 4.8 + Math.sin(i * 0.31) * 3, -7)
    shape.rotation.z = 0.93
    shape.scale.set(0.52, 2.6 + 1.23 * Math.sin(i * 0.45), 0.87)
    shape.updateMatrix()
    fins.setMatrixAt(i, shape.matrix)
  }
  root.add(fins)
  let awake = 0
  function update(time: number, dt: number, depth: number, sub: THREE.Vector3, lamp: THREE.Object3D, angle: number, ping: number, complete: boolean) {
    root.visible = depth > 33
    if (!root.visible)
      return
    const pulse = Math.max(0, 1 - Math.abs(0.72 - ping) * 1.18)
    const width = narrow ? 1.84 : 4.38
    root.position.set(width + 0.96 * Math.sin(0.32 * time), -62.85 + 0.34 * Math.cos(0.61 * time), -4.96 + 0.36 * Math.cos(0.49 * time) - 6 * (1 - awake))
    root.rotation.z = 0.074 * Math.sin(time * 0.38)
    const waking = THREE.MathUtils.smoothstep(depth, 58, 63)
    awake = THREE.MathUtils.damp(awake, waking, 3, dt)
    const blink = Math.max(0, 1 - Math.abs((time % 11) - 9) * 3)
    uniforms.awake.value = awake * (1 - blink * (1 - pulse))
    uniforms.clockTime.value = time
    uniforms.echo.value = pulse
    uniforms.answer.value = THREE.MathUtils.damp(uniforms.answer.value, Number(complete), 2, dt)
    uniforms.gaze.value.set(
      0.25 * Math.tanh((sub.x - root.position.x) * 0.37),
      0.22 * Math.tanh((sub.y - root.position.y) * 0.37),
    )
    lamp.getWorldPosition(uniforms.lightPos.value)
    uniforms.beamDir.value.set(Math.cos(angle), Math.sin(angle), -0.52).normalize()
  }
  return { root, update }
}
