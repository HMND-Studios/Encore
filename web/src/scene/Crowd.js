import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { displayColor, rng } from './Rendering.js';
import { VENUES } from './Venues.js';

// Garment indices and signed arm pivots let a whole row share one draw.
// Keep the far silhouettes cheap enough to stand in for the pit under load.
function fan(pose, near, lean) {
  const pieces = [];
  const tee = 0, denim = 1, skin = 2, hair = 3, trim = 4, boots = 5;
  let cloth = tee, shoulder = 0;
  function part(g,x,y,z,angle=0) {
    const count = g.attributes.position.count;
    const cut = new THREE.BufferAttribute(new Float32Array(2*count), 2);
    for (let i=0; i<count; i++) cut.setXY(i,cloth,shoulder);
    g.setAttribute('outfit',cut);
    pieces.push(g.rotateZ(angle).translate(x,y,z));
  }
  function volume(x,y,z,w,h,d) {
    const detail = near && w >= .16;
    part(new THREE.SphereGeometry(1,detail?7:lean?4:5,detail?5:3).scale(w,h,d),x,y,z);
  }
  function arm(x,y,top,bottom,len,a=0) {
    part(new THREE.CylinderGeometry(top,bottom,len,near?6:lean?3:4,1,true),x,y,0,a);
  }
  cloth=skin;
  volume(0,1.55,0,.169,.224,.175);
  cloth=hair;
  if (pose === 0) volume(0,1.49,.061,.19,.304,.17);
  else if (near) volume(0,1.627,.041,.185,.17,.171);
  else arm(0,1.64,.153,.182,.196);
  if (near && pose === 0) volume(0,1.38,.199,.115,.263,.091);
  if (near && pose === 1) {
    cloth=tee;
    volume(0,1.728,0,.196,.13,.2);
    part(new THREE.BoxGeometry(.29,.031,.222),0,1.671,.174,-.07);
  }
  if (near && pose === 2) {
    cloth=trim;
    arm(0,1.691,.193,.19,.051);
  }
  cloth=tee;
  volume(0,1.105,0,.344,.382,.195);
  arm(0,.908,.264,.245,.316);
  if (near) {
    cloth=trim;
    arm(0,.781,.251,.254,.052);
    if (pose === 0) volume(0,1.317,.109,.24,.13,.133);
  }
  cloth=denim;
  arm(0,.671,.25,.216,.186);
  for (const s of [-1,1]) {
    shoulder=0;
    cloth=denim;
    arm(s*.116,.337,.115,.077,.65,-s*.052);
    cloth=boots;
    if (!lean) part(new THREE.SphereGeometry(1,5,2).scale(.104,.084,.164),s*.15,.074,-.049);
    cloth=tee;
    if (pose === 0 || (pose===1 && s<0)) {
      shoulder=s;
      arm(s*.319,1.131,.11,.086,.371,s*.098);
      cloth=pose===0?tee:skin;
      arm(s*.346,.839,.076,.061,.289,s*.098);
      if (near) {
        cloth=skin;
        volume(s*.356,.671,0,.065,.094,.071);
      }
    } else {
      shoulder=s*2;
      arm(s*.36,1.404,.088,.103,.461,-s*.47);
      cloth=skin;
      arm(s*.45,1.79,.057,.081,.465,s*.119);
      volume(s*.426,2.01,.007,.076,.1,.064);
      if (near) {
        for (const d of [-1,1]) arm(s*.43+d*.048,2.098,.015,.021,.127,-d*.12);
        cloth=trim;
        arm(s*.432,1.912,.069,.071,.062);
      }
    }
  }
  const geometry = mergeGeometries(pieces);
  for (const p of pieces) p.dispose();
  return geometry;
}

export function audience(parent) {
  const sections = [];
  const uniforms = {
    clock: { value: 0 }, beat: { value: 0 }, hype: { value: 0 }, cheer: { value: 0 },
    wash: { value: new THREE.Color() }, illumination: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      uniform float clock, beat, hype, cheer;
      attribute vec2 outfit;
      varying vec3 viewNormal, viewPosition, shirt;
      varying float variation, stripe;
      void main(){
        vec3 p=position,n=normal;
        float phase=instanceMatrix[3].x*2.7+instanceMatrix[3].z*.93;
        float jump=.5+.5*cos(beat*6.283+sin(phase)*.85);
        variation=fract(abs(phase));
        float wave=smoothstep(.1,.75,cheer-.27*sin(phase));
        if(abs(outfit.y)>.5){
          // Raise a resting arm or pump a fist from the shoulder, never
          // shearing the hand away from its wrist.
          float side=sign(outfit.y);
          float raised=step(1.5,abs(outfit.y));
          float swing=sin(phase+side+clock*3.);
          float a=mix(wave*(1.4+variation*.89),-.87*hype*(.52+.26*swing-.21*wave),raised);
          mat2 turn=mat2(cos(a),sin(a),-sin(a),cos(a));
          p.yz=turn*(p.yz-vec2(1.28,0.))+vec2(1.28,0.);
          n.yz=turn*n.yz;
        }
        p.y+=jump*jump*jump*hype*variation*(.098+.063*wave);
        p.x+=hype*.059*sin(clock*1.7+phase)*max(position.y-.34,0.);
        p.z+=hype*.096*sin(clock*3.7+phase)*max(position.y-1.23,0.);
        vec4 v=modelViewMatrix*instanceMatrix*vec4(p,1.);
        viewNormal=normalMatrix*mat3(instanceMatrix)*n;
        viewPosition=-v.xyz;
        shirt=instanceColor;
        stripe=outfit.x==0. && variation>.72 ? position.y : 0.;
        if(outfit.x==1.) shirt=mix(vec3(.021,.017,.03),vec3(.063,.079,.14),variation);
        if(outfit.x==2.) shirt=mix(vec3(.145,.052,.036),vec3(.64,.331,.178),variation);
        if(outfit.x==3.) shirt=mix(vec3(.024,.012,.015),vec3(.39,.156,.056),pow(variation,4.));
        if(outfit.x==4.) shirt=mix(instanceColor,vec3(.61,.39,.17),.63);
        if(outfit.x==5.) shirt=vec3(.025,.019,.028);
        gl_Position=projectionMatrix*v;
      }`,
    fragmentShader: `
      uniform vec3 wash;
      uniform float illumination, cheer;
      varying vec3 viewNormal, viewPosition, shirt;
      varying float variation, stripe;
      void main(){
        vec3 n=normalize(viewNormal);
        float ndv=max(0.,dot(n,normalize(viewPosition)));
        float rim=pow(1.-min(1.,ndv),2.5);
        float up=max(0.,n.y+.27);
        float distanceFade=smoothstep(5.,31.,viewPosition.z);
        float band=1.-smoothstep(.027,.045,abs(stripe-1.17));
        vec3 c=mix(shirt,vec3(.46,.35,.24),.7*band)*(.116+.18*up)*(.71+.39*variation);
        c+=wash*(.019*up*up+rim*up*(.3+.18*cheer))*(.31+.69*variation);
        gl_FragColor=vec4(c*(.4+.61*distanceFade)*illumination,1.);
        ${displayColor}
      }`,
  });
  for (let j = 0; j < 9; j++) {
    const m = new THREE.InstancedMesh(fan(j%3,j>=3 && j<6,j>=6),material,VENUES.stadium.crowd);
    m.frustumCulled = false;
    sections.push(m);
    parent.add(m);
  }
  // Shared contact patches under both feet. Stretch toward the viewer along
  // the projected lamp direction and fade into the concrete away from a fan.
  const feet = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2),
    new THREE.ShaderMaterial({
      transparent:true, depthWrite:false,
      vertexShader:`
        varying vec2 p;
        void main(){
          p=2.*uv-1.;
          gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
        }`,
      fragmentShader:`
        varying vec2 p;
        void main(){
          vec2 sole=vec2(abs(p.x)-.16,(p.y-.23)*2.);
          float ao=.71*exp(-dot(p,p)*3.)+.57*exp(-dot(sole,sole)*12.);
          gl_FragColor=vec4(.0004,.0003,.001,clamp(ao,0.,1.));
          ${displayColor}
        }`,
    }),
    VENUES.stadium.crowd,
  );
  feet.frustumCulled=false;
  parent.add(feet);
  const phones = phoneLights(parent,uniforms);
  const pose = new THREE.Object3D(), tint = new THREE.Color();
  const shirts = [0x9e3c3f,0x3e5374,0x433755,0x815339,0x34323d,0x2b6461,0x603049,0x272735];
  let seats = [], detail = 0, phoneCount = 0;
  function setVenue(name) {
    const garage = name === 'garage', club = name === 'club';
    const distant = name === 'arena' || name === 'stadium';
    phones.visible = distant;
    phoneCount = name==='stadium'?4400:2080;
    const rand = rng(3209);
    // Shuffle staggered rows, so clusters face the stage without stacking
    // people in the same footprint or drawing invisible rows past the camera.
    const slots = [];
    for (const s of [-1,1]) {
      for (let row = 0; row < 21; row++) {
        const z=-19.87+row*.91;
        const width=Math.min(18,.74*(8-z));
        for (let i = 0; 3.82+i*.8 < width; i++) {
          const x=3.82+i*.8+row%2*.36;
          const friends=Math.min(Math.hypot(x-5.6,z+17.4),Math.hypot(x-10.1,z+18.6),
            Math.hypot(x-7.6,z+11), Math.hypot(x-5.6,z+7.24));
          const rank=garage?friends+rand()*2.15:rand()+(club?.091:.046)*row;
          slots.push({x:s*(x+rand()*.22),z:z+rand()*.26,rank});
        }
      }
    }
    slots.sort((a,b)=>a.rank-b.rank);
    seats = slots.slice(0,VENUES[name].crowd);
    for (const seat of seats) {
      const {x,z} = seat;
      const mood=rand();
      seat.pose=mood<(garage?.59:.34)?0:mood<.8?1:2;
      seat.angle=Math.atan2(x,26+z)+(rand()-.5)*.84;
      seat.scale=1.08+rand()*.43;
      seat.width=.89+.2*rand();
    }
    setDetail(detail);
  }
  function setDetail(level) {
    detail = level;
    phones.geometry.setDrawRange(0,phoneCount >> detail);
    for (const m of sections) m.count=0;
    // Leave every seat occupied. The same color, shadow and animation seed
    // follow each fan when their silhouette changes resolution.
    const count = seats.length;
    for (let i=0; i<count; i++) {
      const {x,z,scale,width,angle,pose:style} = seats[i];
      const section=sections[(level===2?6:level===0 && z>-10?3:0)+style];
      pose.position.set(x,-2.55,z);
      pose.rotation.y=angle;
      pose.scale.set(scale*width,scale,scale);
      pose.updateMatrix();
      section.setMatrixAt(section.count,pose.matrix);
      section.setColorAt(section.count++,tint.setHex(shirts[i%shirts.length]));
      pose.position.set(x,-2.54,z+.34);
      pose.rotation.y=Math.atan2(x*.22,26+z);
      pose.scale.set(scale*1.54,1,scale*2.62);
      pose.updateMatrix();
      feet.setMatrixAt(i,pose.matrix);
    }
    feet.count=count;
    feet.instanceMatrix.needsUpdate=true;
    for (const m of sections) {
      m.visible = m.count>0;
      if (m.visible) m.instanceMatrix.needsUpdate=m.instanceColor.needsUpdate=true;
    }
  }
  return { ...uniforms, sections, setVenue, setDetail, phones };
}

function phoneLights(parent, uniforms) {
  const rand=rng(107);
  const positions=[];
  for (let i=0; i<4400; i++) {
    const x=rand()*30, s=i%2?1:-1;
    const y=5.12*(x/30)**2+(i%3)*1.42-.86;
    positions.push(s*x,y+rand()*1.24,-36.19+x*x*.0105+rand()*.152);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  const material=new THREE.ShaderMaterial({
    uniforms, transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    vertexShader:`
      uniform float clock,hype;
      varying float glint;
      void main(){
        float phase=position.y*7.+position.z*position.x;
        glint=.5+.5*sin(phase+clock*(.89+.45*sin(phase)));
        glint=(.057+glint*glint*(.56+hype*.13))*(.47+.53*smoothstep(2.,7.,abs(position.x)));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=1.86+glint*3.08;
      }`,
    fragmentShader:`
      uniform vec3 wash;
      uniform float illumination;
      varying float glint;
      void main(){
        vec2 p=gl_PointCoord-.5;
        gl_FragColor=vec4(wash+vec3(1.18,1.35,1.61),glint*exp(-15.*dot(p,p))*illumination);
        ${displayColor}
      }`,
  });
  const points=new THREE.Points(geo,material);
  parent.add(points);
  return points;
}
