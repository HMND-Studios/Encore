import * as THREE from 'three';
import { GuitarRack } from './Guitars3D.js';
import { Hardware, turned } from './Hardware.js';
import { add, metal } from './StageHardware.js';
import { displayColor } from './Rendering.js';

function lightPool(beam) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vView, vNormal;
      void main() {
        vUv = uv;
        vec4 p = modelViewMatrix * vec4(position,1.);
        vView = -p.xyz;
        vNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      varying vec2 vUv;
      varying vec3 vView, vNormal;
      void main() {
        ${beam ? `
          float lengthInHaze = abs(dot(normalize(vView), normalize(vNormal)));
          float x = sin(6.283185*vUv.x);
          float rays = .89+.065*sin(15.*x)+.045*sin(31.*x);
          float falloff = pow(lengthInHaze,3.) * smoothstep(0.,.21,vUv.y);
          float alpha = rays * falloff * (.071+.23*pow(vUv.y,4.));` : `
          float r = length(vUv-.5)*2.;
          float alpha = .25*exp(-abs(r-.55)*13.);`}
        gl_FragColor = vec4(1.75,.86,.31,alpha);
        ${displayColor}
      }`,
  });
}

function pedestal(parent, rail) {
  const steel = new Hardware(), bulbs = new Hardware();
  const silver = 0xbac2cb, brass = 0xd19b5d, dark = 0x32313a;
  steel.add(turned([[0,-.32],[1.54,-.32],[1.64,-.26],[1.64,-.02],[1.53,.048],[.001,.048]],80),dark);
  steel.add(turned([[1.65,-.24],[1.675,-.21],[1.675,-.18],[1.64,-.16]],80),silver);
  steel.add(turned([[1.64,-.045],[1.65,-.022],[1.544,.066],[1.42,.066],[1.38,.049]],80),silver);
  for (const r of [1.17,1.33,1.48]) {
    steel.add(new THREE.TorusGeometry(r,.014,6,80).rotateX(Math.PI/2),brass,0,.067,0);
  }
  bulbs.add(turned([[1.643,-.158],[1.643,-.089]],80),0xffbc63);
  bulbs.add(new THREE.TorusGeometry(1.275,.032,8,80).rotateX(Math.PI/2),0xffcf81,0,.068,0);
  for (let i = 0; i < 12; i++) {
    const a = i*Math.PI/6, x = Math.sin(a), z = Math.cos(a);
    steel.add(new THREE.BoxGeometry(.144,.33,.166).rotateY(a),i%3 ? 0x59545a : 0xa99782,1.61*x,-.13,1.61*z);
    steel.add(new THREE.CylinderGeometry(.047,.051,.038,6),dark,1.446*x,.076,1.446*z);
    steel.add(new THREE.CylinderGeometry(.028,.032,.016,6),silver,1.446*x,.099,1.446*z);
  }
  const finish = metal(0xffffff,.7,.34);
  finish.bumpMap = rail;
  finish.bumpScale = .034;
  steel.mount(parent, finish);
  bulbs.mount(parent, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.65,1.16,.83) }));
}

// One scene, render target and exposure for the vault and the concert.
// The plinth is framed in camera space to stay between the drawer and lanes.
export class GearShowcase extends THREE.Group {
  constructor(rail) {
    super();
    this.disc = new THREE.Group();
    this.rack = new GuitarRack();
    this.add(this.disc, this.rack);
    pedestal(this.disc, rail);
    this.rack.rotation.order = 'YXZ';
    this.rack.rotation.z = -.39;
    // Shade the far wall of the cone so the haze never veils the strings.
    const haze = lightPool(true);
    haze.side = THREE.BackSide;
    const beam = add(this, new THREE.CylinderGeometry(.23,2.66,10.6,64,1,true), haze, .83,5,-1.75);
    beam.rotation.z = -.17;
    const glow = add(this, new THREE.PlaneGeometry(4.8,4.8), lightPool(false), 0,.113,0);
    glow.rotation.x = -Math.PI/2;
    const spotlight = new THREE.SpotLight(0xffe1b5, 86, 11, .43, .83, 2);
    spotlight.position.set(1.2,7.4,3.8);
    spotlight.target.position.set(.13,1.7,0);
    this.add(spotlight,spotlight.target);
  }

  update(camera, id, t, pulse, energy, still) {
    const height = 8 * Math.tan(THREE.MathUtils.degToRad(camera.fov/2)) * 2;
    this.position.set(-.13*camera.aspect*height, -.208*height, -8);
    this.position.applyQuaternion(camera.quaternion).add(camera.position);
    this.quaternion.copy(camera.quaternion);
    this.rotateY(.17);
    this.rotateX(.065);
    this.scale.setScalar(height * .095 * Math.min(1, camera.aspect / 1.48));
    this.disc.rotation.y = still ? 0 : t*.31;
    this.rack.select(id);
    this.rack.position.y = id === 'crimson_v' ? 2.12 : 1.8;
    this.rack.rotation.x = -.1;
    this.rack.rotation.y = still ? -.14 : Math.sin(t*.56)*.48;
    this.rack.current.update(t, pulse, energy);
  }
}
