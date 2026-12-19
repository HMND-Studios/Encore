import * as THREE from 'three';
import { noteKitId, strikeSocket } from './NoteHardware.js';
import { fxTheme, HIGHWAY_THEMES, inlayGeometry } from './HighwayThemes.js';
import { LaneMarks } from './LaneMarks.js';
import { displayColor } from './Rendering.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export const HIGHWAY_LENGTH = 34;
export const LANE_COLORS = [0x22e54b, 0xff2b3a, 0xffd426, 0x2490ff, 0xff7b1a];
export const laneX = (lane, count) => lane - (count - 1) / 2;
export const FRONT = 2.8;
export const DEPTH = HIGHWAY_LENGTH + FRONT;
const CENTER = (FRONT - HIGHWAY_LENGTH) / 2;
const WHITE_HOT = new THREE.Color(0xffb44e);
const ELECTRIC = new THREE.Color(0x65eaff);
const CRIMSON = new THREE.Color(0xa00012);

function mesh(parent, geometry, material, x, y, z) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

function brass(color, metalness = 0.65, roughness = 0.3) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness });
}

const uvVertex = `
  varying vec2 vUv;
  void main(){
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;

export class Highway3D {
  constructor(parent, textures) {
    this.group = new THREE.Group();
    parent.add(this.group);
    this.rails = [];
    this.wires = [];
    this.spring = new Float32Array(5);
    this.velocity = new Float32Array(5);
    this.miss = new Float32Array(5);
    this.press = new Float32Array(5);
    this.buttons = [];
    this.pose = new THREE.Object3D();
    this.barColor = new THREE.Color();
    this.board = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: { wood: { value: null }, travel: { value: 0 }, power: { value: 0 },
        ceiling: { value: new THREE.Vector3() }, width: { value: 5.4 }, illumination: { value: 1 }, spots: { value: [new THREE.Vector2(), new THREE.Vector2()] } },
      vertexShader: uvVertex,
      fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D wood;
        uniform float travel, power, illumination, width;
        uniform vec2 spots[2];
        uniform vec3 ceiling;
        void main(){
          float depth = vUv.y * 36.8;
          vec3 grain = texture2D(wood, vec2(vUv.x, depth/5.2 + travel)).rgb;
          float s = abs(vUv.x*2.-1.);
          float side = s * s;
          vec3 c = vec3(.007,.004,.005) + grain * vec3(.62,.57,.52)/(1.+grain*5.);
          c += side * mix(vec3(.029,.012,.006),vec3(.003,.028,.044),power);
          // A thin varnish highlight and a recessed channel where the
          // selected skin meets the rail. Keep the note path matte.
          float edge = (1.-s)*width*.5;
          float lip = 1.-smoothstep(.014,.038,abs(edge-.105));
          c *= .65+.35*smoothstep(.02,.12,edge);
          c += vec3(.11,.062,.029)*lip*(.46+grain.g);
          float fade = 1.-smoothstep(34.,36.8,depth);
          vec2 at=vec2((vUv.x-.5)*width,2.8-depth);
          vec2 a=(at-spots[0])*vec2(.94,.37), b=(at-spots[1])*vec2(.94,.37);
          float spill=max(exp(-dot(a,a)),exp(-dot(b,b)));
          c=c*illumination+(1.-illumination)*spill*(c+vec3(.16,.13,.09));
          // Clamp each channel inside the lanes, independent of the selected texture.
          c = mix(min(c, ceiling), c, 1.-smoothstep(.12,.19,edge));
          gl_FragColor = vec4(c,fade);
          ${displayColor}
        }`,
    });
    const deck = this.deck = mesh(this.group, new THREE.PlaneGeometry(5.4, DEPTH), this.board, 0, 0, CENTER);
    deck.rotation.x = -Math.PI / 2;
    deck.renderOrder = -3;
    const steel = brass(0xa29891);
    steel.map = textures.rail;
    steel.bumpMap = textures.rail;
    steel.bumpScale = .025;
    const darkSteel = brass(0x33343c);
    // Keep strike sockets and the bridge independent of the rail finish.
    this.railFinish = steel.clone();
    this.binding = brass(0xffffff, .51, .28);
    const rail = new RoundedBoxGeometry(0.23, 0.19, DEPTH, 2, 0.055);
    const lip = new THREE.BoxGeometry(0.045, 0.035, DEPTH);
    this.light = new THREE.ShaderMaterial({
      uniforms: {
        channel: { value: new THREE.Color() }, veins: { value: 0 },
        surge: { value: new THREE.Color() }, pattern: { value: 0 },
        clock: { value: 0 }, pulse: { value: 0 }, power: { value: 0 }, ready: { value: 0 }, heat: { value: 0 }, rim: { value: 0 } },
      vertexShader: uvVertex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fragmentShader: `
        varying vec2 vUv;
        uniform float clock,pulse,power,ready,heat,rim,veins,pattern;
        uniform vec3 channel,surge;
        float hash(float n){return fract(sin(n*127.1)*43758.545);}
        float noise(float n){float f=fract(n); return mix(hash(floor(n)),hash(floor(n)+1.),smoothstep(0.,1.,f));}
        void main(){
          float y=vUv.y, x=vUv.x, core=exp(-abs(x-.5)*11.);
          float seam=core;
          if (veins>0.) {
            float crack=.5+.48*(noise(y*67.)-.5)+.25*(noise(y*220.)-.5);
            seam+=exp(-abs(x-crack)*32.)+.44*exp(-abs(x+crack-1.)*26.);
          }
          vec3 c=channel*(seam+.046)*(.84+heat*.74);
          if (rim==1.) {
            float facet=abs(fract(vUv.y*18.-clock*.67)*2.-1.);
            c=mix(vec3(.62,.17,1.6),vec3(2.4,2.2,3.),smoothstep(.65,.98,facet))*(core+.16);
          } else if (rim==2.) {
            c=vec3(2.6,.035,.085)*(core+.13)*(.74+.26*cos(clock*5.)+.36*pulse);
          }
          // Keep the boss color at the edges and reserve lightning for activation.
          float bars=smoothstep(.72,.78,fract(y*26.));
          vec3 charged=vec3(.015,1.15,1.95)*(core+.08+.42*bars)*ready;
          c=mix(c,charged,step(.01,ready)*(rim==0. ? 1. : .8));
          // Ready is a fine cyan line. Active fills both channels, even on boss stages.
          if (power>.001) {
            float t=floor(clock*22.);
            float wave=sin(y*86.-clock*7.);
            float arc=.5+.43*(noise(y*65.+t*3.)-.5)+.22*(noise(y*192.-t)-.5);
            float bolt=exp(-abs(x-arc)*24.);
            if (pattern==1.) bolt=core*(1.+.76*wave);
            if (pattern==2.) bolt=exp(-abs(abs(x-.5)-abs(.31*wave))*18.);
            if (pattern==3.) bolt=exp(-abs(x-.5-.28*wave)*10.);
            if (pattern==4.) bolt=core+smoothstep(.72,.93,fract(y*33.-clock*2.));
            c=mix(c,surge*(.21+1.67*bolt+.38*core)+vec3(.21*bolt*bolt),power);
          }
          gl_FragColor=vec4(c*(.78+.42*pulse+.26*heat),1.-smoothstep(.84,1.,vUv.y));
          ${displayColor}
        }`,
    });
    const strip = new THREE.PlaneGeometry(0.17, DEPTH);
    this.studs = new THREE.InstancedMesh(new THREE.CylinderGeometry(.042, .053, .02, 8), this.binding, 36);
    this.group.add(this.studs);
    for (const sign of [-1, 1]) {
      const edge = mesh(this.group, rail, this.railFinish, sign * 2.76, -0.018, CENTER);
      const rim = mesh(this.group, lip, this.binding, sign * 2.59, 0.021, CENTER);
      const led = mesh(this.group, strip, this.light, sign * 2.64, 0.089, CENTER);
      led.rotation.x = -Math.PI / 2;
      this.rails.push({ sign, edge, rim, led });
    }
    // One strip draw covers the active lane centers, leaving the strings and fret edges visible.
    this.shred = mesh(this.group, new THREE.PlaneGeometry(5, HIGHWAY_LENGTH),
      new THREE.ShaderMaterial({
        uniforms: { clock: { value: 0 }, progress: { value: 0 }, lanes: { value: 5 } },
        vertexShader: uvVertex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        fragmentShader: `
          varying vec2 vUv;
          uniform float clock,progress,lanes;
          void main(){
            float lane=floor(vUv.x*lanes);
            float x=abs(fract(vUv.x*lanes)*2.-1.);
            float beat=.5+.5*cos(vUv.y*37.-clock*9.+lane*.82);
            float band=exp(-x*x*5.)*(.06+.13*beat);
            float edge=exp(-abs(x-.74)*19.)*(.2+.16*beat);
            vec3 gold=vec3(1.6,.68,.08)*(band+edge);
            vec3 core=vec3(1.4,1.18,.85)*exp(-x*x*55.)*(.09+.26*beat);
            gl_FragColor=vec4((gold+core)*(.55+.3*progress),
              (1.-smoothstep(.83,1.,vUv.y))*smoothstep(0.,.01,vUv.y));
            ${displayColor}
          }`,
      }), 0, .045, -HIGHWAY_LENGTH / 2);
    this.shred.rotation.x = -Math.PI / 2;
    this.shred.visible = false;
    const wireMat = brass(0x746358, 0.5, 0.45);
    const wire = new THREE.BoxGeometry(0.018, 0.016, DEPTH);
    for (let i = 0; i < 4; i++) this.wires.push(mesh(this.group, wire, wireMat, 0, 0.012, CENTER));
    this.inlays = new THREE.InstancedMesh(inlayGeometry('pearl'), brass(0xffffff, .24, .48), 18);
    this.inlays.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.inlays.frustumCulled = false;
    this.group.add(this.inlays);
    this.beats = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      brass(0xffffff, 0.42, 0.31),
      192,
    );
    this.beats.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beats.frustumCulled = false;
    this.beats.setColorAt(0, this.barColor);
    this.beats.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.beats.count = 0;
    this.group.add(this.beats);
    this.bridge = mesh(this.group, new RoundedBoxGeometry(5.22, 0.09, 0.76, 2, 0.04), darkSteel, 0, 0.036, 0);
    const socket = new THREE.CylinderGeometry(0.47, 0.44, 0.13, 32);
    const dish = new THREE.CylinderGeometry(0.402, 0.406, 0.068, 40);
    const ring = new THREE.TorusGeometry(0.347, 0.039, 8, 40).rotateX(Math.PI / 2);
    const plunger = new THREE.CylinderGeometry(0.242, 0.303, 0.102, 36);
    const bevel = new THREE.TorusGeometry(0.212, 0.014, 8, 36).rotateX(Math.PI / 2);
    const dishMat = brass(0x11131c, 0.35, 0.28);
    this.sockets = new THREE.InstancedMesh(socket, steel, 5);
    this.kit = 'classic';
    this.bezels = new Map([[this.kit, this.sockets]]);
    this.dishes = new THREE.InstancedMesh(dish, dishMat, 5);
    this.group.add(this.sockets, this.dishes);
    for (let i = 0; i < 5; i++) {
      const base = new THREE.Group();
      base.position.set(laneX(i, 5), 0.09, 0);
      this.group.add(base);
      const color = new THREE.Color(LANE_COLORS[i]);
      const neon = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.8,
        roughness: 0.25,
        metalness: 0.22,
      });
      const inner = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.12,
        roughness: 0.3,
        metalness: 0.4,
      });
      mesh(base, ring, neon, 0, 0.128, 0);
      const button = mesh(base, plunger, inner, 0, 0.162, 0);
      mesh(button, bevel, neon, 0, 0.053, 0);
      this.buttons.push({ base, button, neon, inner, color });
    }
    this.marks = new LaneMarks(5, .195);
    this.group.add(this.marks);
    this.setLaneCount(5);
    this.setTheme('rosewood', 'classic');
  }

  setTheme(skin, pack) {
    const theme = Object.hasOwn(HIGHWAY_THEMES, skin) ? HIGHWAY_THEMES[skin] : HIGHWAY_THEMES.rosewood;
    const fx = fxTheme(pack), light = this.light.uniforms;
    light.surge.value.setHex(fx.surge);
    light.pattern.value = fx.pattern;
    if (this.theme === theme) return;
    if (this.theme) {
      this.inlays.geometry.dispose();
      this.inlays.geometry = inlayGeometry(theme.inlay);
    }
    this.theme = theme;
    this.board.uniforms.ceiling.value.fromArray(theme.ceiling);
    this.railFinish.color.setHex(theme.rail);
    this.binding.color.setHex(theme.binding);
    this.binding.emissive.setHex(theme.binding).multiplyScalar(.12);
    this.wires[0].material.color.setHex(theme.wire);
    this.wires[0].material.emissive.setHex(theme.wire).multiplyScalar(.17);
    this.inlays.material.color.setHex(theme.shell);
    light.channel.value.setHex(theme.channel);
    light.veins.value = theme.inlay === 'shard' ? 1 : 0;
    for (const { led, rim } of this.rails) {
      led.scale.x = light.veins.value ? 1.65 : 1;
      rim.scale.x = theme.inlay === 'crest' ? 1.5 : 1;
    }
  }

  setKit(id) {
    const kit = noteKitId(id);
    if (kit === this.kit) return;
    if (!this.bezels.has(kit)) {
      const socket = strikeSocket(kit);
      this.bezels.set(kit, socket);
      this.group.add(socket);
    }
    this.kit = kit;
    this.sockets.visible = false;
    this.sockets = this.bezels.get(kit);
    this.sockets.visible = true;
    this._positionSockets();
  }

  setLaneCount(count) {
    if (count === this.laneCount) return;
    this.laneCount = count;
    this.spring.fill(0);
    this.velocity.fill(0);
    this.miss.fill(0);
    this.press.fill(0);
    this.deck.scale.x = (count + .4) / 5.4;
    this.board.uniforms.width.value = count + .4;
    this.shred.scale.x = count / 5;
    this.shred.material.uniforms.lanes.value = count;
    this.bridge.scale.x = (count + .22) / 5.22;
    for (const { sign, edge, rim, led } of this.rails) {
      edge.position.x = sign * (count / 2 + .26);
      rim.position.x = sign * (count / 2 + .09);
      led.position.x = sign * (count / 2 + .14);
    }
    for (let i = 0; i < this.studs.count; i++) {
      this.pose.position.set((i % 2 ? 1 : -1) * (count / 2 + .28), .081, 2 - 2 * Math.floor(i / 2));
      this.pose.scale.setScalar(1);
      this.pose.updateMatrix();
      this.studs.setMatrixAt(i, this.pose.matrix);
    }
    this.studs.instanceMatrix.needsUpdate = true;
    this.studs.computeBoundingSphere();
    this.wires.forEach((wire, i) => {
      wire.visible = i < count - 1;
      wire.position.x = laneX(i, count) + .5;
    });
    this._positionSockets();
  }

  _positionSockets() {
    const count = this.laneCount;
    const translation = new THREE.Matrix4();
    this.buttons.forEach(({ base }, i) => {
      base.visible = i < count;
      base.position.x = laneX(i, count);
      this.sockets.setMatrixAt(i, translation.makeTranslation(base.position.x, base.position.y, 0));
      this.dishes.setMatrixAt(i, translation.makeTranslation(base.position.x, base.position.y + .081, 0));
    });
    for (const batch of [this.sockets, this.dishes]) {
      batch.count = count;
      batch.instanceMatrix.needsUpdate = true;
      batch.computeBoundingSphere();
    }
  }

  strum(pressed) {
    if (this.reducedMotion) return;
    for (let i = 0; i < this.laneCount; i++) {
      if (pressed[i] === true || pressed.includes(i)) this.velocity[i] = -1.35;
    }
  }

  update(s, dt, clock, lookahead, power, heat = s.multiplier >= 4 ? 1 : 0, modifier = 'none', progress = 0) {
    const speed = HIGHWAY_LENGTH / lookahead;
    const travel = (s.songTime || 0) * speed;
    this.board.uniforms.travel.value = this.reducedMotion ? 0 : (travel / 5.2) % 1;
    this.board.uniforms.power.value = power;
    this.light.uniforms.clock.value = this.reducedMotion ? 0 : clock;
    this.light.uniforms.pulse.value = this.reducedMotion ? .15 : Math.exp(-6 * THREE.MathUtils.clamp(s.beatPhase || 0, 0, 1));
    this.light.uniforms.power.value = power;
    this.light.uniforms.ready.value = s.starPowerCharge >= .5 && !s.starPowerActive
      ? (this.reducedMotion ? .8 : .8 + .2 * Math.sin(clock * 4)) : 0;
    this.light.uniforms.heat.value = heat;
    this.light.uniforms.rim.value = modifier === 'mirror' ? 1 : modifier === 'suddendeath' ? 2 : 0;
    this.shred.visible = !!s.bigRockActive;
    this.shred.material.uniforms.clock.value = clock;
    this.shred.material.uniforms.progress.value = progress;
    let count = 0;
    const pose = this.pose;
    for (let i = 0; i < (s.beatLines?.length || 0) && count < 192; i++) {
      const line = s.beatLines[i],
        z = -(line.time - (s.songTime || 0)) * speed;
      if (z < -HIGHWAY_LENGTH || z > FRONT) continue;
      pose.position.set(0, 0.031, z);
      pose.scale.set(this.laneCount + .2, line.isMeasure ? 0.023 : 0.012, line.isMeasure ? 0.088 : 0.037);
      pose.updateMatrix();
      this.beats.setMatrixAt(count, pose.matrix);
      this.barColor
        .setHex(line.isMeasure ? 0xd1bba7 : 0x6e5d56)
        .multiplyScalar(1 - 0.8 * THREE.MathUtils.smoothstep(-z, 25, 34));
      this.beats.setColorAt(count++, this.barColor);
    }
    this.beats.count = count;
    this.beats.instanceMatrix.needsUpdate = true;
    if (this.beats.instanceColor) this.beats.instanceColor.needsUpdate = true;
    count = 0;
    for (let i = 0; i < 9; i++) {
      const z = FRONT - THREE.MathUtils.euclideanModulo(i * 4.1 - (this.reducedMotion ? 0 : travel), 36.9);
      const pair = i % 3 === 0 && this.laneCount >= 3;
      for (let j = 0; j < (pair ? 2 : 1); j++) {
        pose.position.set(pair ? (j ? 1 : -1) : 0, 0.009, z);
        pose.scale.setScalar(1);
        pose.updateMatrix();
        this.inlays.setMatrixAt(count++, pose.matrix);
      }
    }
    this.inlays.count = count;
    this.inlays.instanceMatrix.needsUpdate = true;
    this.marks.count = 0;
    for (let i = 0; i < this.laneCount; i++) {
      const b = this.buttons[i];
      this.press[i] = THREE.MathUtils.damp(this.press[i], s.fretsPressed?.[i] ? 1 : 0, 32, dt);
      const step = dt * 0.5;
      for (let j = 0; j < 2; j++) {
        this.velocity[i] += (-210 * this.spring[i] - 15 * this.velocity[i]) * step;
        this.spring[i] += this.velocity[i] * step;
      }
      b.button.position.y = 0.162 - 0.087 * this.press[i] + this.spring[i];
      this.miss[i] = Math.max(0, this.miss[i] - dt * 3.8);
      b.neon.emissive
        .copy(b.color)
        .lerp(ELECTRIC, power * 0.22)
        .lerp(CRIMSON, this.miss[i]);
      b.inner.emissive.copy(b.neon.emissive).lerp(WHITE_HOT, this.press[i] * 0.12);
      b.neon.emissiveIntensity = 0.54 + this.press[i] * 1.0;
      b.inner.emissiveIntensity = 0.12 + this.press[i] * 0.66;
      this.marks.put(i, b.base.position.x, b.base.position.y + b.button.position.y + .055, 0);
    }
    this.marks.finish();
  }
}
