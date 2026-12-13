import * as T from 'three'

export function metropolis(view: T.Texture, avatar: T.Texture, distance: number) {
  const city = new T.Group()
  const uniforms = {
    view: { value: view },
    portrait: { value: avatar },
    distanceEnd: { value: distance },
    reveal: { value: 0 },
  }
  // One facade shader for both the exterior of the first room and the skyline.
  // Project the portrait from the final camera onto whole windows, so the
  // image breaks apart with parallax on the way back into the city.
  const facade = new T.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec3 world, face;
      varying vec3 extent,local;
      flat varying vec3 building;
      void main(){
        world=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
        face=normal;
        extent=vec3(instanceMatrix[0].x,instanceMatrix[1].y,instanceMatrix[2].z);
        local=position*extent;
        building=instanceMatrix[3].xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: `
      varying vec3 world, face;
      varying vec3 extent,local;
      flat varying vec3 building;
      uniform sampler2D view,portrait;
      uniform float distanceEnd,reveal;
      float hash(vec2 p){
        vec3 v=fract(p.xyx*vec3(.1031,.1030,.0973));
        v+=dot(v,v.yzx+33.33);
        return fract((v.x+v.y)*v.z);
      }
      void main(){
        vec2 cell=vec2(abs(face.x)>.5?world.z:world.x,world.y)/vec2(7.,5.);
        vec2 id=floor(cell+.5);
        vec2 uv=cell-id;
        if(cameraPosition.z<90. && abs(world.z-5.)<.01 && all(lessThan(abs(world.xy),vec2(3.,2.)))) discard;
        float wall=abs(face.x)>.5?building.x+face.x*extent.x*.5:building.z+face.z*extent.z*.5;
        float seed=hash(id+floor(wall*.02));
        float tower=hash(floor(building.xz));
        float flank=abs(face.x)>.5?extent.z*.5-abs(local.z):extent.x*.5-abs(local.x);
        float roof=extent.y*.5-local.y;
        float architectural=step(.01,abs(wall-5.));
        float office=architectural*step(.51,tower);
        float fog=1.-exp(-length(cameraPosition-world)*.0013);
        vec3 haze=mix(vec3(.46,.24,.42),vec3(.085,.16,.34),smoothstep(-180.,300.,world.y));
        vec3 base=mix(vec3(.035,.044,.104),vec3(.081,.106,.19),tower);
        vec3 c=base*(1.-abs(face.x)*.45);
        vec2 pane=abs(uv)/mix(vec2(.42857,.4),vec2(.47,.225+.14*tower),office);
        pane.x+=architectural*.14*step(.78,tower);
        float bay=step(.025,fract((id.x+tower*12.)*.25));
        float windowDepth=1.-smoothstep(45.,260.,length(cameraPosition-world));
        float edge=max(pane.x,pane.y);
        c+=.035*step(.94,edge)*step(edge,1.05);
        c+=.026*step(.48,uv.y);
        vec3 tint=mix(vec3(.38,.68,1.),vec3(1.,.57,.27),smoothstep(.25,.8,seed));
        tint=mix(tint,vec3(.34,.78,.86),office*.49);
        float lit=step(.56+.12*tower,hash(id.yx+floor(wall)*.72));
        lit=mix(lit,step(.56,hash(vec2(id.y,tower))),.6*office)*bay;
        if(flank<1. || roof<2.) lit=0.;
        vec3 center=abs(face.x)>.5?vec3(world.x,id.y*5.,id.x*7.):vec3(id*vec2(7.,5.),world.z);
        vec2 sampleAt=center.xy*distanceEnd/(distanceEnd-center.z)/510.;
        float mask=(1.-smoothstep(.47,.5,length(sampleAt)))*reveal;
        vec3 art=texture2D(portrait,sampleAt+.5).rgb;
        vec3 lamp=lit*tint*(.26+.69*seed)*(1.-reveal*.45);
        lamp=mix(lamp,art*vec3(1.,.88,.79)*(.88+.24*seed),mask);
        vec2 roomUV=uv*vec2(1.16667,1.25);
        roomUV.x*=seed>.5?1.:-1.;
        vec3 interior=texture2D(view,roomUV+.5).rgb;
        interior=pow(max(interior,vec3(0.)),vec3(.4545));
        float farPane=smoothstep(45.,260.,length(cameraPosition-world));
        vec3 glass=mix(interior*(.69+tint*.52)*lit+lamp*.09,lamp,farPane);
        float aa=clamp(fwidth(edge)*.5,.03,.42);
        float frame=1.-smoothstep(.97-aa,.97+aa,edge);
        frame*=1.-.91*(1.-smoothstep(.01,.03,abs(uv.x+.24)))*(1.-farPane);
        // Recessed glass, half-drawn blinds and cool reflected sky.
        float blind=smoothstep(.13,.16,uv.y-seed*.3)*step(.41,seed);
        float slat=.34+.25*sin(uv.y*110.);
        float mullion=1.-smoothstep(.013,.029,abs(abs(uv.x)-.29));
        float reflectSky=pow(max(.0,uv.y+.5),3.);
        glass*=mix(1.,.46+.64*(.5-uv.y),1.-mask);
        glass*=1.-windowDepth*(blind*slat+.53*mullion);
        glass+=vec3(.065,.123,.22)*reflectSky*(1.-mask)*(.25+.75*seed);
        glass+=lamp*windowDepth*.22*step(.29,uv.y);
        c+=glass*frame+lamp*(.059+.23*mask);
        c+=lamp*.14*exp(-4.*dot(uv,uv));
        c+=vec3(.05,.08,.12)*step(.475,abs(uv.x))*(1.-mask);
        vec3 strip=mix(vec3(.19,.83,.97),vec3(1.,.26,.105),step(.62,tower));
        float cornice=abs(roof-1.45);
        float rib=abs(flank-.75);
        float awning=1.-smoothstep(.025,.088,abs(uv.y+.421));
        c+=vec3(.125,.145,.206)*awning*windowDepth;
        c*=1.-.37*step(.44,uv.y)*windowDepth;
        c+=strip*(1.-mask)*(.73*exp(-cornice*2.6)+.13*exp(-cornice*.26));
        c+=strip*(.66*exp(-rib*3.)+.071*exp(-rib*.56))*office*(1.-mask);
        c+=strip*step(.91,tower)*.32*exp(-abs(mod(roof,45.)-1.)*1.8)*(1.-mask);
        if(abs(face.y)>.5) c=base;
        if(extent.x<2.) c=vec3(.074,.088,.13)+.69*exp(-roof)*vec3(1.,.08,.02);
        c=mix(c,haze,fog*(1.-.83*mask-.24*reveal*(1.-mask)));
        gl_FragColor=vec4(pow(max(c,vec3(0.)),vec3(2.2)),1.);
        #include <colorspace_fragment>
      }`,
  })
  let seed = 230
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const blocks: T.Matrix4[] = []
  const lights: number[] = []
  function tower(x: number, front: number, w: number, d: number, top: number) {
    const height = top + 1302.5
    blocks.push(new T.Matrix4().makeScale(w, height, d).setPosition(x, top - height / 2, front - d / 2))
    if (w > 40 && front !== 5) {
      const h = 5 + Math.floor(top % 3 + 3) * 5
      blocks.push(new T.Matrix4().makeScale(w * 0.59, h, d * 0.58).setPosition(x, top + h / 2, front - d / 2))
      lights.push(x + w * 0.28, top + h + 0.6, front - d * 0.23)
    }
    if (rand() < 0.58) {
      const h = 8 + rand() * 43
      blocks.push(new T.Matrix4().makeScale(0.9, h, 0.9).setPosition(x, top + h / 2, front - d / 2))
      lights.push(x, top + h, front - d / 2)
    }
  }
  tower(0, 5, 49, 48, 57.5)
  for (let row = -12; row <= 8; row++) {
    for (let col = -19; col <= 19; col++) {
      if ((!col && row >= 0) || (row > 0 && Math.abs(col) <= 1))
        continue
      const x = col * 77
      const top = Math.round((rand() * 292 + Math.max(0, -row) * 33 - 79) / 5) * 5 + 2.5
      tower(x, row * 81 + rand() * 21, 35 + 14 * Math.floor(rand() * 3), 46 + rand() * 20, top)
    }
  }
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), facade, blocks.length)
  // Near facades occlude most of the distant city.
  blocks.sort((a, b) => b.elements[14] - a.elements[14])
  blocks.forEach((m, i) => mesh.setMatrixAt(i, m))
  city.add(mesh)
  const beacons = new T.BufferGeometry()
  beacons.setAttribute('position', new T.Float32BufferAttribute(lights, 3))
  city.add(new T.Points(beacons, new T.PointsMaterial({ color: 0xFF5236, size: 2.6, sizeAttenuation: false })))
  const sky = new T.Mesh(new T.SphereGeometry(3900, 32, 16), new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    vertexShader: `varying vec3 ray;
      void main(){ray=position;gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);}`,
    fragmentShader: `varying vec3 ray;
      void main(){
        vec3 n=normalize(ray);
        vec3 c=mix(vec3(.54,.18,.16),vec3(.004,.008,.055),smoothstep(-.14,.38,n.y));
        float moon=length(n- normalize(vec3(-.255,.361,-1.)));
        c+=vec3(1.,.72,.43)*(.14*exp(-moon*12.)+1.-smoothstep(.034,.035,moon));
        vec2 p=n.xy*380.;
        c+=.36*step(.991,fract(sin(dot(floor(p),vec2(71.2,19.1)))*521.3))*(1.-smoothstep(.0,.33,length(fract(p)-.5)));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  }))
  sky.frustumCulled = false
  city.add(sky)
  return { city, uniforms }
}
