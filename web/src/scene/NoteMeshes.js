import * as THREE from 'three';
import { chordMaterial, noteKitId, noteParts } from './NoteHardware.js';
import { fxTheme } from './HighwayThemes.js';
import { sameChord } from '../game/Sections.js';
import { LaneMarks } from './LaneMarks.js';
import { displayColor } from './Rendering.js';
import { FRONT, HIGHWAY_LENGTH, LANE_COLORS, laneX } from './Highway3D.js';

const colors = LANE_COLORS.map((c) => new THREE.Color(c));
const cyan = new THREE.Color(0x74eeff);
const white = new THREE.Color(0xfff9ef);
const steel = new THREE.Color(0x4e5562);
const dim = new THREE.Color(0x504c52);
const CAPACITY = 90;

function starGeometry(radius, depth) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const angle = Math.PI * 0.5 + (i * Math.PI) / 5;
    const r = i % 2 ? radius * 0.49 : radius;
    const x = r * Math.cos(angle),
      y = r * Math.sin(angle);
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.023,
    bevelSize: 0.023,
    bevelSegments: 2,
    curveSegments: 1,
  }).rotateX(-Math.PI / 2);
}

function batch(parent, geometry, material, limit) {
  const m = new THREE.InstancedMesh(geometry, material, limit);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.frustumCulled = false;
  m.setColorAt(0, white);
  m.instanceColor.setUsage(THREE.DynamicDrawUsage);
  m.count = 0;
  parent.add(m);
  return m;
}

function finishBatch(m, count) {
  m.count = count;
  m.visible = count > 0;
  m.instanceMatrix.needsUpdate = true;
  m.instanceColor.needsUpdate = true;
}

class GemPool {
  constructor(parent, parts, limit) {
    this.limit = limit;
    this.count = 0;
    this.shade = new THREE.Color();
    this.parts = parts.map(([geometry, material, finish, y]) => ({
      mesh: batch(parent, geometry, material, limit),
      finish,
      y,
    }));
  }
  put(pose, tint, x, z, missed, shimmer, fade) {
    if (this.count >= this.limit) return;
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      pose.position.set(x, 0.141 + p.y, z);
      pose.updateMatrix();
      p.mesh.setMatrixAt(this.count, pose.matrix);
      const shade = this.shade;
      shade.copy(
        p.finish === 'gem'
          ? tint
          : p.finish === 'metal'
            ? steel
            : p.finish === 'electric'
              ? cyan
              : white,
      );
      if (p.finish === 'electric') shade.multiplyScalar(shimmer);
      if (missed) shade.lerp(dim, 0.86);
      shade.multiplyScalar(fade);
      p.mesh.setColorAt(this.count, shade);
    }
    this.count++;
  }
  finish() {
    for (let i = 0; i < this.parts.length; i++) finishBatch(this.parts[i].mesh, this.count);
  }
}

export class NoteMeshes {
  constructor(parent) {
    this.group = new THREE.Group();
    parent.add(this.group);
    const alloy = new THREE.MeshStandardMaterial({
      metalness: 0.66,
      roughness: 0.29,
      envMapIntensity: 0.43,
    });
    const lacquer = new THREE.MeshPhysicalMaterial({
      metalness: 0.12,
      roughness: 0.27,
      clearcoat: 0.64,
      clearcoatRoughness: 0.24,
      envMapIntensity: 0.42,
    });
    const luminous = new THREE.MeshBasicMaterial({ color: 0xffffff });
    // Keep colored enamel readable during Blackout and the dim-stage setting.
    lacquer.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        outgoingLight = outgoingLight * .64 + diffuseColor.rgb * .62;
        #include <opaque_fragment>
      `);
    };
    this.materials = { alloy, lacquer, luminous };
    this.aura = new THREE.TorusGeometry(.414, .032, 8, 32).rotateX(-Math.PI / 2);
    this.kits = new Map();
    this.stars = new GemPool(
      this.group,
      [
        [starGeometry(0.442, 0.053), luminous, 'electric', 0.022],
        [starGeometry(0.392, 0.09), lacquer, 'gem', 0.084],
      ],
      48,
    );
    this.marks = new LaneMarks(CAPACITY + 96, .177, .19);
    this.group.add(this.marks);
    this.setKit('classic');
    this.pose = new THREE.Object3D();
    this.tint = new THREE.Color();
    const ribbonGeometry = new THREE.PlaneGeometry(1, 1, 4, 72)
      .translate(0, 0.5, 0)
      .rotateX(-Math.PI / 2);
    this.attributes = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3).setUsage(
      THREE.DynamicDrawUsage,
    );
    ribbonGeometry.setAttribute('aRibbon', this.attributes);
    this.ribbonMaterial = new THREE.ShaderMaterial({
      uniforms: { clock: { value: 0 }, pattern: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      vertexShader: `
        attribute vec3 aRibbon;
        uniform float clock;
        varying vec2 vUv; varying vec3 vColor; varying float vBend; varying float vHolding; varying float vMiss;
        varying float vDepth;
        void main(){
          vUv=uv; vColor=instanceColor; vBend=aRibbon.x; vHolding=aRibbon.y; vMiss=aRibbon.z;
          vec4 p=instanceMatrix*vec4(position,1.);
          p.x+=aRibbon.x*.16*sin(-p.z*3.8-clock*24.)*smoothstep(0.,.65,-p.z);
          p.y+=.012*(1.-abs(uv.x*2.-1.));
          vDepth=-p.z;
          gl_Position=projectionMatrix*modelViewMatrix*p;
        }`,
      fragmentShader: `
        varying vec2 vUv; varying vec3 vColor; varying float vBend; varying float vHolding; varying float vMiss; varying float vDepth;
        uniform float clock, pattern;
        void main(){
          float u=vUv.x*2.-1., x=abs(u);
          float phase=vDepth*(5.+1.5*vBend)+clock*9.;
          float wave=sin(phase);
          float core=exp(-x*x*25.);
          float piping=exp(-abs(x-.73)*21.);
          // Vary the profile inside the ribbon, never the assigned lane hue.
          float hot;
          if (pattern==1.) { // ember pockets around a narrow filament
            hot=core*.85+pow(max(0.,cos(phase+u*4.)),5.)*(1.-x);
          } else if (pattern==2.) { // two crossing lightning filaments
            float braid=abs(.52*wave+.09*sin(phase*3.7));
            hot=exp(-abs(x-braid)*13.)+.21*core;
          } else if (pattern==3.) { // liquid, with a pulsing waist
            hot=exp(-pow(abs(u-.33*wave),2.)*(10.+7.*cos(phase)));
          } else if (pattern==4.) { // prism facets and scanlines
            hot=.72*exp(-abs(x-.38)*18.)+.54*smoothstep(.62,.96,fract(phase*.47+u*.26));
          } else { // rolling molten ribbon
            hot=core*(.8+.2*wave)+.34*(1.-x)*(.5+.5*sin(phase+u*6.));
          }
          float gain=.73+.25*vHolding+.55*vBend;
          vec3 c=vColor*(.42+.65*piping+gain*hot)+vec3(.16+.16*vBend)*hot*hot;
          float alpha=(1.-smoothstep(.76,1.,x))*(1.-smoothstep(29.,34.,vDepth));
          gl_FragColor=vec4(c,alpha*mix(.92,.35,vMiss));
          ${displayColor}
        }`,
    });
    this.ribbons = batch(this.group, ribbonGeometry, this.ribbonMaterial, CAPACITY);
    this.ribbons.renderOrder = 1;
    const beam = new THREE.PlaneGeometry(1, .54).rotateX(-Math.PI / 2);
    this.chordEnds = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4)
      .setUsage(THREE.DynamicDrawUsage);
    beam.setAttribute('otherEnd', this.chordEnds);
    this.chords = batch(this.group, beam, chordMaterial(), CAPACITY);
    this.chords.renderOrder = 2;
  }

  setTheme(id) {
    this.ribbonMaterial.uniforms.pattern.value = fxTheme(id).pattern;
  }

  setKit(id) {
    const kit = noteKitId(id);
    if (kit === this.kit) return;
    if (this.kit) this.kits.get(this.kit).group.visible = false;
    if (!this.kits.has(kit)) {
      const group = new THREE.Group();
      this.group.add(group);
      const { parts, height } = noteParts(kit, this.materials);
      const halo = [this.aura, this.materials.luminous, 'white', .143];
      const normal = new GemPool(group, parts, CAPACITY);
      const hopo = new GemPool(group, [...parts, halo], 48);
      this.kits.set(kit, { group, normal, hopo, height });
    }
    this.kit = kit;
    const next = this.kits.get(kit);
    next.group.visible = true;
    this.normal = next.normal;
    this.hopo = next.hopo;
    this.markHeight = .141 + next.height;
    this.pools = [this.normal, this.hopo, this.stars];
  }

  _joinChord(left, right, state, songTime, speed, laneCount) {
    if (!left || left.lane === right.lane || this.chords.count >= CAPACITY) return;
    const i = this.chords.count++;
    const x = laneX(left.lane, laneCount);
    const width = right.lane - left.lane;
    const z = (songTime - left.time) * speed;
    const dz = (left.time - right.time) * speed;
    // Shear along the highway so a slightly rolled chord meets both bases.
    this.pose.matrix.set(
      width, 0, 0, x + width / 2,
      0, 1, 0, .196,
      dz, 0, 1, z + dz / 2,
      0, 0, 0, 1,
    );
    this.chords.setMatrixAt(i, this.pose.matrix);
    this.chords.setColorAt(i, colors[left.lane]);
    const c = colors[right.lane];
    this.chordEnds.setXYZW(i, c.r, c.g, c.b, state);
  }

  update(s, clock, lookahead, power, laneCount) {
    this.marks.count = this.normal.count = this.hopo.count = this.stars.count = 0;
    this.ribbonMaterial.uniforms.clock.value = this.reducedMotion ? 0 : clock;
    const pose = this.pose,
      speed = HIGHWAY_LENGTH / lookahead;
    const songTime = s.songTime || 0;
    this.chords.count = 0;
    this.chords.material.uniforms.power.value = power;
    let ribbons = 0, chordTime = -Infinity, left = null, right = null, state = 0;
    for (let i = 0; i < (s.notes?.length || 0); i++) {
      const n = s.notes[i],
        lane = n.lane;
      if (!Number.isInteger(lane) || lane < 0 || lane >= laneCount || !Number.isFinite(n.time)) continue;
      const z = (songTime - n.time) * speed;
      if (z < -HIGHWAY_LENGTH) continue;
      const x = laneX(lane, laneCount);
      const star = n.isStarPower && n.phrase?.state !== 'broken';
      this.tint.copy(colors[lane]).lerp(cyan, power * .07);
      if (n.duration > 0 && ribbons < CAPACITY && !(n.hit && n.holdProgress >= 1)) {
        const head = n.holding ? Math.min(z, 0) : Math.min(z, FRONT);
        const tail = Math.max(-HIGHWAY_LENGTH, z - n.duration * speed);
        if (head > tail && (!n.hit || n.holding || n.missed)) {
          pose.position.set(x, 0.077, head);
          pose.scale.set(n.holding ? 0.38 : 0.29, 1, head - tail);
          pose.updateMatrix();
          this.ribbons.setMatrixAt(ribbons, pose.matrix);
          this.ribbons.setColorAt(ribbons, n.missed ? dim : star ? cyan : colors[lane]);
          this.attributes.setXYZ(
            ribbons++,
            !this.reducedMotion && n.holding && s.whammyAmount > 0.05 ? Math.min(1, s.whammyAmount) : 0,
            n.holding ? 1 : 0,
            n.missed ? 1 : 0,
          );
        }
      }
      if (n.hit || z > FRONT) continue;
      const pool = star ? this.stars : n.isHopo ? this.hopo : this.normal;
      pose.scale.set(1, 1, 1);
      const shimmer = 1.1 + 0.25 * Math.sin(clock * 6 + n.time * 3);
      const fade = 1 - 0.86 * THREE.MathUtils.smoothstep(-z, 29, 34);
      if (pool.count >= pool.limit) continue;
      this.marks.put(lane, x, star ? .423 : this.markHeight, z, n.missed ? .1 : fade);
      pool.put(pose, this.tint, x, z, n.missed, shimmer, fade);
      // The visible heads are time ordered, but mirrored charts reverse fret
      // order. Keep only the two extrema and flush once per group.
      if (!sameChord(chordTime, n.time)) {
        this._joinChord(left, right, state, songTime, speed, laneCount);
        chordTime = n.time;
        left = right = n;
        state = 0;
      }
      if (lane < left.lane) left = n;
      if (lane > right.lane) right = n;
      if (n.missed) state = -1;
      else if (star && state === 0) state = 1;
    }
    this._joinChord(left, right, state, songTime, speed, laneCount);
    this.chordEnds.needsUpdate = true;
    finishBatch(this.chords, this.chords.count);
    this.marks.finish();
    this.attributes.needsUpdate = true;
    finishBatch(this.ribbons, ribbons);
    for (let i = 0; i < this.pools.length; i++) this.pools[i].finish();
  }
}
