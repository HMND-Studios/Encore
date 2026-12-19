import * as THREE from 'three';
import { displayColor } from './Rendering.js';
import { metal } from './StageHardware.js';

const MAX = 8;
const DOWN = new THREE.Vector3(0,-1,0);

// Three draws for all moving heads. The same aim controls the pivot,
// light volume, lens and floor wash, independent of the venue mount.
export class MovingLights {
  constructor(parent) {
    this.pose = new THREE.Object3D();
    this.aim = new THREE.Vector3();
    this.color = new THREE.Color();
    this.mounts = [];

    const batch = (geometry, material) => {
      const m = new THREE.InstancedMesh(geometry,material,MAX);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled=false;
      parent.add(m);
      return m;
    };
    const body = new THREE.CylinderGeometry(.281,.36,.68,18).translate(0,-.14,0);
    const lens = new THREE.CircleGeometry(.279,24).rotateX(Math.PI/2).translate(0,-.487,0);
    this.shell = batch(body, metal(0x2e2b33,.7,.27));
    this.lens = batch(lens, new THREE.MeshBasicMaterial({ side:THREE.DoubleSide }));
    const volume = new THREE.CylinderGeometry(.24,1.94,10,18,1,true).translate(0,-5,0);
    this.gain = new THREE.InstancedBufferAttribute(new Float32Array(MAX),1).setUsage(THREE.DynamicDrawUsage);
    volume.setAttribute('gain',this.gain);
    this.beam = batch(volume,new THREE.ShaderMaterial({
      transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
      uniforms: { clock:{value:0} },
      vertexShader:`
        attribute float gain;
        varying vec2 vUv;
        varying vec3 vNormal, vView, tint;
        varying float wing, intensity, seed;
        void main(){
          vUv=uv;
          vec4 world=instanceMatrix*vec4(position,1.);
          vec4 p=modelViewMatrix*world;
          wing=abs(world.x);
          vView=-p.xyz;
          mat3 m=mat3(instanceMatrix);
          vNormal=normalMatrix*m*(normal/vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2])));
          tint=instanceColor;
          intensity=gain;
          seed=float(gl_InstanceID)*1.65;
          gl_Position=projectionMatrix*p;
        }`,
      fragmentShader:`
        varying vec2 vUv;
        varying vec3 vNormal, vView, tint;
        varying float wing, intensity, seed;
        uniform float clock;
        void main(){
          float axial=clamp(vUv.y,.001,1.);
          float edge=smoothstep(0.,.8,abs(dot(normalize(vNormal),normalize(vView))));
          float swirl=cos(vUv.x*6.283+seed);
          float dust=.83+.09*sin(swirl*29.+axial*8.-clock*.67)+.08*sin(swirl*55.-axial*12.+clock*.41);
          float alpha=(.051+.31*pow(axial,1.65))*smoothstep(2.9,4.9,wing)*smoothstep(0.,.14,axial)*edge*dust*intensity;
          gl_FragColor=vec4(tint,clamp(alpha,0.,1.));
          ${displayColor}
        }`,
    }));
    for (const m of [this.lens,this.beam]) {
      m.setColorAt(0,this.color);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
  }

  setMounts(mounts, floor) {
    this.mounts=mounts;
    this.shell.count=this.lens.count=this.beam.count=mounts.length;
    for (let i=mounts.length;i<MAX;i++) floor.colors.value[i].setScalar(0);
  }

  aimAt(i,targetX,targetZ,tint,intensity,lensGain,floor) {
    const {pose,aim} = this;
    const origin=this.mounts[i];
    aim.set(targetX-origin.x,-1-origin.y,targetZ-origin.z);
    const length=aim.length();
    pose.position.copy(origin);
    pose.quaternion.setFromUnitVectors(DOWN,aim.normalize());
    pose.scale.setScalar(1);
    pose.updateMatrix();
    this.shell.setMatrixAt(i,pose.matrix);
    this.lens.setMatrixAt(i,pose.matrix);
    this.lens.setColorAt(i,this.color.copy(tint).multiplyScalar(lensGain));

    const width=Math.min(1,.43+length*.059);
    pose.position.addScaledVector(aim,.46);
    pose.scale.set(width,(length-.37)/10,width);
    pose.updateMatrix();
    this.beam.setMatrixAt(i,pose.matrix);
    this.beam.setColorAt(i,tint);
    this.gain.setX(i,intensity);
    floor.pools.value[i].set(targetX,targetZ,.49/width,.34/width);
    floor.colors.value[i].copy(tint).multiplyScalar(intensity*.19);
  }

  finish(clock) {
    this.beam.material.uniforms.clock.value=clock;
    this.shell.instanceMatrix.needsUpdate=this.lens.instanceMatrix.needsUpdate=this.beam.instanceMatrix.needsUpdate=true;
    this.beam.instanceColor.needsUpdate=this.lens.instanceColor.needsUpdate=this.gain.needsUpdate=true;
  }
}
