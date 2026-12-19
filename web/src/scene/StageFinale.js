import * as THREE from 'three';
import { displayColor } from './Rendering.js';

// Both banks share one pool of camera-facing quads. The vertex shader derives
// every trajectory from the instance ID and elapsed time, including on replay.
const kits = { pyro: 0, sparks: 1, cryo: 2, confetti: 3, laser: 4 };
const counts = [48, 192, 64, 160, 14];
const duration = 1.8;
export const isStagePreview = focus => focus === 'stageRig' || focus === 'finaleKit' || focus === 'emblem';

export class StageFinale {
  constructor(parent) {
    const material = new THREE.ShaderMaterial({
      uniforms: { elapsed: { value: 0 }, kit: { value: 0 }, preview: { value: false } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        uniform float elapsed;
        uniform int kit;
        uniform bool preview;
        varying vec2 p;
        varying vec3 tint;
        varying float fade;
        float rand(float n) { return fract(sin(n * 91.753) * 4375.53); }
        void main() {
          float id = float(gl_InstanceID);
          float side = mod(id, 2.) * 2. - 1.;
          float a = rand(id + 3.), b = rand(id + 37.), c = rand(id + 57.);
          float age = fract(elapsed * (1.1 + b * .5) + a);
          float height = preview ? 5.62 : 7.4;
          vec3 origin = preview ? vec3(3.94, -.88, -30.35) : vec3(7.1, -.92, -22.3);
          vec2 size;
          float angle = 0.;
          p = uv * 2. - 1.;
          fade = smoothstep(0., .12, elapsed) * (1. - smoothstep(1.28, 1.8, elapsed));
          if (kit == 4) {
            float ray = floor(id * .5) - 3.;
            angle = ray * .083 + .06 * sin(elapsed * 4.);
            size = vec2(.14, height * 1.16);
            tint = abs(ray) < 2. ? vec3(.08, 3., 1.8) : vec3(.84, .24, 3.);
          } else if (kit == 3) {
            float t = elapsed * .69 - b * .13;
            origin.x += (a - .52) * 5. * t + .21 * sin(9.*t + id);
            origin.y += height * (3.35 + c * .9 - 3.9 * t) * t;
            angle = 6. * a + t * 9.;
            size = vec2(.025 + .09 * abs(cos(19.*t + id)), .19);
            tint = vec3(2.4, .12, .35);
            if (b > .33) tint = b > .66 ? vec3(.1,1.8,2.5) : vec3(2.7,1.6,.12);
          } else {
            fade *= 1. - smoothstep(.58, 1., age);
            if (kit == 1) {
              origin.x += (c - .5) * age * 3.;
              origin.y += height * age * (1.65 + b * .6 - age);
              angle = (.5 - c) * .43;
              size = vec2(.055, .12 + .29 * b);
              tint = vec3(4., 3.4, 2.4);
            } else if (kit == 2) {
              origin.x += (.04 + c) * age + .24 * sin(id + age * 4.);
              origin.y += height * age;
              size = vec2(.45 + age * 1.8, .82 + age * 1.8);
              tint = vec3(.16, .37, .51) * (.5 + b);
            } else {
              origin.x += (c - .5) * (.65 - .42 * age) + .18 * sin(11. * age + id);
              origin.y += height * age * (.47 + .42 * b);
              size = vec2(.78 - age * .57, 1.3 + b);
              tint = mix(vec3(1.9,.65,.07),vec3(.96,.09,.01),age);
            }
          }
          // Mirror the spread while keeping both banks front-facing.
          vec2 q = vec2(side * position.x, position.y) * size;
          if (kit == 4) q.y += size.y * .5;
          origin.xy += mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * q;
          origin.x *= side;
          if (!preview) origin.x = side * max(4.4, abs(origin.x));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(origin, 1.);
        }`,
      fragmentShader: `
        uniform int kit;
        varying vec2 p;
        varying vec3 tint;
        varying float fade;
        void main() {
          float alpha = 1.;
          if (kit == 4) alpha = exp(-abs(p.x) * 5.) * (1. - smoothstep(.26, 1., p.y));
          else if (kit != 3) alpha = pow(max(0., 1. - dot(p,p)), 2.);
          gl_FragColor = vec4(tint, fade * alpha);
          ${displayColor}
        }`,
    });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(), material, Math.max(...counts));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    parent.add(this.mesh);
    this.equip('pyro');
    this.reset();
  }

  equip(id) {
    const index = Object.hasOwn(kits, id) ? kits[id] : 0;
    this.mesh.material.uniforms.kit.value = index;
    this.mesh.count = counts[index];
  }

  reset() {
    this.age = duration;
    this.mesh.visible = false;
  }

  trigger() { this.age = 0; }

  update(dt, preview, still, dim) {
    if (dim || (still && !preview)) return this.reset();
    if (preview && this.age >= duration) this.trigger();
    this.age = still ? .7 : this.age + dt;
    this.mesh.visible = this.age < duration;
    const uniforms = this.mesh.material.uniforms;
    uniforms.elapsed.value = this.age;
    uniforms.preview.value = preview;
  }
}
