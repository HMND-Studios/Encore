import * as THREE from 'three';
import { add } from './StageHardware.js';
import { displayColor } from './Rendering.js';

const vertexShader = `
  varying vec3 world;
  void main() {
    world=(modelMatrix*vec4(position,1.)).xyz;
    gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
  }`;

// Mirror the edges onto the side returns. Mapping is in metres along the
// wall, independent of the camera and the size of the window.
export function scenery(parent) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      panorama: { value: null }, power: { value: 0 }, danger: { value: 0 },
      illumination: { value: 1 }, crop: { value: new THREE.Vector4() },
      haze: { value: 0 }, clock: { value: 0 },
      wash: { value: new THREE.Color() },
    },
    vertexShader,
    fragmentShader: `
      varying vec3 world;
      uniform sampler2D panorama;
      uniform float power, danger, illumination, haze, clock;
      uniform vec4 crop;
      uniform vec3 wash;
      void main() {
        float x=world.x;
        float side=abs(x);
        float wing=max(0.,side-11.6);
        float u=side/crop.x;
        // Continue the brick rather than cloning posters, lamps or curtains.
        if(crop.z==1. && side>11.6) u=mod(wing*.065,.203);
        float v=(world.y+1.)*1.77778/crop.x+crop.y;
        vec2 uv=vec2(.5+sign(x)*(.5-abs(mod(u+.5,2.)-1.)),v);
        if(crop.z==2.) {
          // Only the empty sky above the photographed Stadium truss.
          uv.y=clamp(.836+(world.y+1.)*.0148,.839,.999);
          uv.x=.5+x*.0071;
        }
        vec3 c=texture2D(panorama,uv).rgb*crop.w;
        if(crop.z==1.) {
          c*=1.-.53*smoothstep(10.,17.,side);
          c*=1.-.65*smoothstep(10.96,11.58,side)*(1.-smoothstep(11.6,12.25,side));
          c*=1.-.7*smoothstep(.90,1.,v);
        } else if(crop.z==0.){
          c*=mix(.21,.73,smoothstep(3.,14.,side));
        } else if(crop.z==3.){
          float wings=smoothstep(9.62,11.99,side);
          float folds=smoothstep(3.9,5.65,world.y);
          c*=mix(.032,.69,max(wings,folds));
        }
        float y=world.y-1.7;
        vec2 a=vec2((side-6.)*.32,y*.36);
        vec2 b=vec2((side-1.)*.29,(y-1.4)*.52);
        float variation=.78+texture2D(panorama,uv*.94).r*.36;
        c+=wash*(.145*exp(-dot(a,a))+.074*exp(-dot(b,b)))*variation;
        // Light trapped in the low layer behind the backline. The pool
        // tapers off on the wings and stays clear of the lane horizon.
        if(haze>0.){
          float drift=sin(.82*x+clock*.38)+.51*cos(1.8*x-clock*.57);
          float bank=world.y-.79-.37*drift;
          float falloff=smoothstep(2.8,5.6,side)*(1.-smoothstep(10.,21.,side));
          c+=wash*haze*falloff*.145*exp(-bank*bank*.37);
        }
        c=mix(c,c*vec3(1.,.38,.38),danger);
        c=mix(c,dot(c,vec3(.29,.59,.12))*vec3(.27,.96,1.72)+c*.07,power);
        gl_FragColor=vec4((c+vec3(.002,.001,.003))*illumination,1.);
        ${displayColor}
      }`,
  });
  add(parent, new THREE.PlaneGeometry(144, 38), material, 0, 3, -36.57);
  return material;
}

export function stageFloor(parent, textures) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      grain: { value: textures.rail }, wooden: { value: 1 }, outer: { value: 0 },
      illumination: { value: 1 }, wash: { value: new THREE.Color() },
      pools: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
      colors: { value: Array.from({ length: 8 }, () => new THREE.Color()) },
    },
    vertexShader,
    fragmentShader: `
      varying vec3 world;
      uniform sampler2D grain;
      uniform float illumination,wooden,outer;
      uniform vec4 pools[8];
      uniform vec3 colors[8],wash;
      float shadow(vec2 p,vec2 size) {
        vec2 q=p/size;
        return 1.-.93*exp(-dot(q,q)*1.55);
      }
      void main(){
        vec2 p=world.xz;
        vec2 side=vec2(abs(p.x),p.y);
        float row=mix(2.4,.47,wooden);
        vec2 tile=vec2(p.x/5.+floor(p.y/row)*.37,p.y/row);
        vec2 edge=abs(fract(tile)-.5);
        float joint=1.-.48*smoothstep(.467,.492,max(edge.x,edge.y));
        float wear=texture2D(grain,p*vec2(.16,.48)).r;
        float scuff=texture2D(grain,p.yx*.23).g;
        float grainLight=joint*(.32+1.8*wear+1.3*scuff);
        // A sealed wood deck reflects along the boards. Road case panels
        // have broader brushed glints and a bevel around the fasteners.
        float bevel=smoothstep(.439,.478,max(edge.x,edge.y))*(1.-smoothstep(.478,.495,max(edge.x,edge.y)));
        vec2 offset=(edge-.452)*vec2(5.,row);
        float rivet=1.-smoothstep(.028,.055,length(offset));
        grainLight+=.14*bevel+(1.-wooden)*rivet*.56;
        vec3 base=mix(vec3(.025,.021,.028),vec3(.053,.025,.014),wooden);
        float light=1.-smoothstep(12.,21.,side.x);
        vec3 c=base*illumination*light;
        for(int i=0;i<8;i++) {
          vec4 spot=pools[i];
          vec2 d=(p-spot.xy)*spot.zw;
          vec2 glint=vec2((d.x+wear*.091)*mix(1.6,3.,wooden),(d.y-.74)*.61);
          c+=colors[i]*(exp(-dot(d,d))+.72*scuff*exp(-dot(glint,glint)));
        }
        c+=wash*.06*light*exp(-.35*pow(abs(p.y+21.5),2.))*illumination;
        // Fixed footprints soften toward their edges in deck coordinates.
        float ao=shadow(side-vec2(9.35,-28.6),vec2(2.4,1.5));
        ao*=mix(1.,shadow(side-vec2(11.72,-29.26),vec2(2.6,1.65)),outer);
        ao*=shadow(side-vec2(5.52,-22.38),vec2(1.72,1.1));
        ao*=shadow(side-vec2(5.52,-25.8),vec2(1.62,1.3));
        ao*=shadow(side-vec2(4.25,-24.9),vec2(.6,.54));
        ao*=shadow(side-vec2(4.7,-24.12),vec2(1.,.52));
        ao*=shadow(p-vec2(0.,-32.62),vec2(5.4,3.5));
        ao*=smoothstep(-36.75,-34.,p.y);
        gl_FragColor=vec4(c*grainLight*ao,1.);
        ${displayColor}
      }`,
  });
  const floor = add(parent, new THREE.PlaneGeometry(40, 15), material, 0, -1, -29);
  floor.rotation.x = -Math.PI / 2;
  return material;
}

// Parabolic seating tiers around the backline. The same curve locates the
// independent phone lights, so both layers stay registered on a camera sweep.
export function seatingBowl(parent, blue) {
  const vertices = [], rows = [], indices = [];
  for (let i = -32; i <= 32; i++) {
    const rise = 5.12 * (i / 30) ** 2;
    const z = -36.4 + i * i * .0105;
    for (const h of [-8.6, 3.26]) {
      vertices.push(i, rise+h, z);
      rows.push(i,h+1);
    }
    if (i === 32) continue;
    const a = (i+32)*2;
    indices.push(a,a+2,a+1,a+2,a+3,a+1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(rows,2));
  geometry.setIndex(indices);
  const material = new THREE.ShaderMaterial({
    uniforms: { tint: { value: new THREE.Color(blue ? 0x488aff : 0xff5a26) }, illumination: { value: 1 } },
    vertexShader:`
      varying vec2 v;
      void main(){
        v=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 v;
      uniform vec3 tint;
      uniform float illumination;
      void main(){
        vec2 seat=floor(v*vec2(4.8,5.));
        float packedRow=fract(sin(dot(seat,vec2(73.166,181.12)))*1319.);
        float level=fract(v.y/1.42);
        float edge=smoothstep(.84,.95,level);
        float aisle=1.-.95*smoothstep(.47,.49,abs(fract(v.x*.19)-.5));
        float shade=(.004+.018*packedRow)*aisle+edge*.052;
        float spill=.11+.89*smoothstep(-3.,.15,v.y);
        vec3 c=vec3(.002,.001,.005)+(tint*shade+vec3(.008*packedRow))*spill;
        gl_FragColor=vec4(c*illumination,1.);
        ${displayColor}
      }`,
  });
  add(parent,geometry,material,0,0,0);
  return material;
}
