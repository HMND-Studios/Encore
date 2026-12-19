import * as THREE from 'three';
import { fxTheme } from './HighwayThemes.js';
import { displayColor } from './Rendering.js';
import { HIGHWAY_LENGTH, LANE_COLORS, laneX } from './Highway3D.js';

const lanes = LANE_COLORS.map((c) => new THREE.Color(c));
const gold = new THREE.Color(0xff8f19);
const cyan = new THREE.Color(0x24dbff);
const ember = new THREE.Color(0xff3b12);
const finaleGold = new THREE.Color(2.8, 1.7, .5);
const fireworks = [finaleGold, ...lanes, cyan];
const SMOKE_SECONDS = .23;
const COUNT = 720;

const flameVertex = `
  varying vec2 vUv;
  void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
`;
const flameFragment = `
  varying vec2 vUv;
  uniform float clock, seed, power, smoke; uniform vec3 tint; uniform sampler2D spark;
  float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
  float noise(vec2 p){
    vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
  }
  void main(){
    float y=vUv.y, t=clock*3.5+seed;
    vec2 q=vec2(vUv.x*4.+seed,y*4.-t);
    float n=noise(q)*.58+noise(q*2.1)*.28+noise(q*4.3)*.14;
    float x=(vUv.x-.5)*2.+sin(y*8.-t)*y*.21+(n-.5)*y*.9;
    float shape=(1.-y)*.76-abs(x)+(n-.48)*.40;
    float alpha=smoothstep(-.12,.12,shape)*smoothstep(0.,.045,y)*(1.-smoothstep(.71,1.,y));
    float core=smoothstep(.02,.57,shape);
    vec3 c=mix(tint*.82,tint*2.4+vec3(.32),core);
    c=mix(c,vec3(2.45)+min(tint,vec3(1.))*1.3,core*core);
    float grain=dot(texture2D(spark,vUv).rgb,vec3(.33));
    c*=.89+.28*grain;
    c=mix(c,tint*(n+.45),smoke);
    gl_FragColor=vec4(c,alpha*power*(.7+.3*n));
    ${displayColor}
  }`;
function fire(parent, geometry, texture, seed, smoke = false) {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      clock: { value: 0 },
      seed: { value: seed },
      power: { value: 1 },
      smoke: { value: smoke ? 1 : 0 },
      tint: { value: gold.clone() },
      spark: { value: texture },
    },
    vertexShader: flameVertex,
    fragmentShader: flameFragment,
    transparent: true,
    blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
    depthWrite: false,
  });
  const p = new THREE.Mesh(geometry, m);
  p.visible = false;
  p.renderOrder = 4;
  parent.add(p);
  return p;
}

export class Effects3D {
  constructor(parent, textures) {
    this.laneCount = 5;
    this.reducedMotion = this.dimStage = false;
    this.group = new THREE.Group();
    parent.add(this.group);
    const plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    this.flames = [];
    this.bursts = [];
    this.smoke = [];
    this.pressure = new Float32Array(5);
    this.emission = new Float32Array(5);
    this.stage = [];
    this.tint = new THREE.Color();
    this.flameColor = gold.clone();
    this.surgeColor = new THREE.Color();
    this.finishLife = 0;
    this.lastHit = -1;
    this.lastLane = -1;
    this.jetEmission = 0;
    this.activation = 0;
    this.pyro = 0;
    this.clock = 0;
    this.cursor = 0;
    this.sparkStyleChanged = false;
    this.burstCursor = 0;
    this.lastStreak = 0;
    const ring = new THREE.TorusGeometry(0.44, 0.028, 6, 48).rotateX(-Math.PI / 2);
    for (let i = 0; i < 20; i++) {
      const plume = fire(this.group, plane, textures.flame, i * 0.7);
      const echo = fire(this.group, plane, textures.flame, i * 3.4 + 0.5);
      echo.rotation.y = 0.85;
      const wave = new THREE.Mesh(
        ring,
        new THREE.MeshBasicMaterial({
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      this.group.add(wave);
      wave.visible = false;
      this.bursts.push({ plume, echo, wave, life: 0, size: 1 });
    }
    for (let i = 0; i < 5; i++) {
      const f = fire(this.group, plane, textures.flame, i * 9.7);
      f.position.set(laneX(i, this.laneCount), 0.22, 0);
      this.flames.push(f);
      const puff = fire(this.group, plane, textures.flame, i * 7.2, true);
      puff.position.copy(f.position);
      this.smoke.push({ mesh: puff, life: 0 });
    }
    for (const sign of [-1, 1]) {
      const jet = fire(this.group, plane, textures.flame, sign * 12.4);
      jet.position.set(sign * 7.1, -.92, -22.3);
      this.stage.push(jet);
    }
    this.position = new Float32Array(COUNT * 3);
    this.velocity = new Float32Array(COUNT * 3);
    this.color = new Float32Array(COUNT * 3);
    this.life = new Float32Array(COUNT);
    this.size = new Float32Array(COUNT);
    this.position.fill(-1000);
    const particles = new THREE.BufferGeometry();
    for (const [name, array, n] of [
      ['position', this.position, 3],
      ['aColor', this.color, 3],
      ['aLife', this.life, 1],
      ['aSize', this.size, 1],
    ]) {
      particles.setAttribute(name, new THREE.BufferAttribute(array, n).setUsage(THREE.DynamicDrawUsage));
    }
    const particleMat = new THREE.ShaderMaterial({
      uniforms: { pixels: { value: 700 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        uniform float pixels; attribute vec3 aColor; attribute float aLife,aSize; varying vec3 tint; varying float alpha;
        void main(){
          tint=aColor; alpha=min(1.,aLife*4.);
          vec4 p=modelViewMatrix*vec4(position,1.);
          gl_Position=projectionMatrix*p;
          gl_PointSize=clamp(pixels*aSize/max(1.,-p.z),1.,44.);
        }`,
      fragmentShader: `
        varying vec3 tint; varying float alpha;
        void main(){
          vec2 p=(gl_PointCoord-.5)*2.; float r=dot(p,p);
          gl_FragColor=vec4(tint*1.7+vec3(.7)*exp(-r*20.),alpha*exp(-r*5.)*(1.-smoothstep(.65,1.,r)));
          ${displayColor}
        }`,
    });
    this.sparks = new THREE.Points(particles, particleMat);
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 5;
    this.group.add(this.sparks);
    const surgeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.2, 2.5, 3.8),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.surge = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.032, 6, 72).rotateX(-Math.PI / 2),
      surgeMat,
    );
    this.surge.visible = false;
    this.group.add(this.surge);
    this.finishWave = this.surge.clone();
    this.finishWave.material = surgeMat.clone();
    this.finishWave.material.color.setRGB(3.2, 2.1, .85);
    this.group.add(this.finishWave);
    // Fade the two ends of the activation wave in from outside the deck.
    // The finale uses the full shared torus, without these vertex colors.
    const positions = this.surge.geometry.attributes.position;
    const mask = new THREE.Float32BufferAttribute(new Float32Array(positions.count * 4), 4);
    for (let i = 0; i < positions.count; i++) {
      mask.setXYZW(i, 1, 1, 1, THREE.MathUtils.smoothstep(Math.abs(positions.getX(i)), .72, .84));
    }
    this.surge.geometry.setAttribute('color', mask);
    surgeMat.vertexColors = true;
    const arcMat = new THREE.ShaderMaterial({
      uniforms: { clock: { value: 0 }, power: { value: 0 }, tint: { value: this.surgeColor }, pattern: { value: 0 } },
      vertexShader: flameVertex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fragmentShader: `
        varying vec2 vUv; uniform float clock,power,pattern; uniform vec3 tint;
        void main(){
          float y=vUv.y, t=floor(clock*25.);
          float x=.5+.15*sin(y*18.+t)+.12*sin(y*41.-t*.93)+.06*sin(y*101.+t*1.7);
          float d=abs(vUv.x-x);
          float wave=sin(y*17.-clock*9.);
          if (pattern==1.) d=abs(vUv.x-.5-.16*y*wave)*(.65+2.*y);
          if (pattern==2.) d=abs(abs(vUv.x-.5)-abs(.21*wave));
          if (pattern==3.) d=abs(vUv.x-.5-.22*wave)*.64;
          if (pattern==4.) d=abs(abs(vUv.x-.5)-.32*y);
          vec3 c=tint*2.2*exp(-d*20.)+vec3(1.2)*exp(-d*96.);
          gl_FragColor=vec4(c,power*(1.-smoothstep(.65,1.,y))*smoothstep(0.,.035,y));
          ${displayColor}
        }`,
    });
    this.arcs = [];
    for (const sign of [-1, 1]) {
      const arc = new THREE.Mesh(plane, arcMat);
      arc.position.set(sign * 2.84, 0.09, 0);
      arc.scale.set(0.85, 3.7, 1);
      arc.visible = false;
      this.group.add(arc);
      this.arcs.push(arc);
    }
    this.setTheme('classic');
  }

  setReducedMotion(enabled) {
    this.reducedMotion = enabled;
    if (enabled) this.reset(true);
  }

  reset(keepHitRings = false) {
    this.life.fill(0);
    this.pressure.fill(0);
    this.emission.fill(0);
    this.activation = this.finishLife = this.pyro = this.jetEmission = this.lastStreak = 0;
    this.lastHit = this.lastLane = -1;
    for (const puff of this.smoke) {
      puff.mesh.visible = false;
      puff.life = 0;
    }
    if (!keepHitRings) for (const burst of this.bursts) burst.life = 0;
  }

  setLaneCount(count) {
    if (count === this.laneCount) return;
    this.laneCount = count;
    this.pressure.fill(0);
    this.life.fill(0);
    for (const burst of this.bursts) burst.life = 0;
    for (let i = 0; i < this.flames.length; i++) {
      const x = laneX(i, count);
      this.flames[i].position.x = this.smoke[i].mesh.position.x = x;
      this.smoke[i].life = 0;
    }
    this.arcs[0].position.x = -(count / 2 + .34);
    this.arcs[1].position.x = count / 2 + .34;
  }

  setTheme(theme) {
    const fx = fxTheme(theme);
    this.flameColor.setHex(fx.hit);
    this.surgeColor.setHex(fx.surge);
    this.arcs[0].material.uniforms.pattern.value = fx.pattern;
    this.surge.material.color.copy(this.surgeColor).multiplyScalar(2.6);
    for (const puff of this.smoke) puff.mesh.material.uniforms.tint.value.setHex(fx.smoke);
  }

  emit(x, y, z, color, n, force, shell = false) {
    if (this.reducedMotion || (this.dimStage && z < -12)) return;
    if (n > 0) this.sparkStyleChanged = true;
    for (let i = 0; i < n; i++) {
      const p = this.cursor,
        k = p * 3;
      this.cursor = (p + 1) % COUNT;
      const angle = Math.random() * Math.PI * 2,
        speed = (0.3 + Math.random() * 1.9) * force;
      this.position[k] = x + (Math.random() - 0.5) * 0.19;
      this.position[k + 1] = y;
      this.position[k + 2] = z;
      this.velocity[k] = Math.cos(angle) * speed;
      this.velocity[k + 1] = (0.8 + Math.random() * 3.8) * force;
      this.velocity[k + 2] = Math.sin(angle) * speed;
      this.life[p] = 0.23 + Math.random() * 0.49;
      this.size[p] = (0.022 + Math.random() * 0.036) * force;
      if (shell) {
        const vertical = 2 * Math.random() - 1;
        const radius = Math.sqrt(Math.max(0, 1 - vertical * vertical));
        this.velocity[k] = Math.cos(angle) * radius * force;
        this.velocity[k + 1] = vertical * force + 2.2;
        this.velocity[k + 2] = Math.sin(angle) * radius * force;
        this.life[p] = .75 + .47 * Math.random();
      }
      this.color[k] = color.r;
      this.color[k + 1] = color.g;
      this.color[k + 2] = color.b;
    }
  }

  hit(lane, judgment, power, modifier, bigRock = false) {
    const b = this.bursts[this.burstCursor];
    this.burstCursor = (this.burstCursor + 1) % this.bursts.length;
    b.life = 1;
    b.size = (bigRock ? .69 : judgment === 'perfect' ? .96 : .79) * (1 + .15 * power);
    if (bigRock) this.tint.copy(finaleGold).multiplyScalar(.35);
    else this.tint.copy(this.flameColor).lerp(lanes[lane], .16).lerp(cyan, power);
    if (modifier === 'pyro' && this.clock - this.lastHit < .07 && lane !== this.lastLane) this.pyro = 1;
    this.lastHit = this.clock;
    this.lastLane = lane;
    b.plume.position.set(laneX(lane, this.laneCount), 0.18, 0);
    b.echo.position.copy(b.plume.position);
    b.wave.position.copy(b.plume.position);
    b.plume.material.uniforms.tint.value.copy(this.tint);
    b.echo.material.uniforms.tint.value.copy(this.tint);
    b.wave.material.color.copy(this.tint).multiplyScalar(2);
    this.emit(laneX(lane, this.laneCount), 0.2, 0, this.tint, judgment === 'perfect' ? 34 : 23, b.size);
  }

  bigRockHit(lane) {
    this.hit(lane, 'perfect', 0, 'none', true);
    for (const color of fireworks) this.emit(laneX(lane, this.laneCount), .3, 0, color, 4, 1.25);
  }

  bigRockFinish() {
    if (this.reducedMotion) return;
    this.finishLife = this.pyro = 1;
    for (const x of [-7.1, 0, 7.1]) {
      const center = x === 0;
      for (const color of fireworks)
        this.emit(x, center ? 5.2 : 3.6, center ? -30 : -22.3, color, 16, center ? 5.5 : 4.1, true);
    }
    this.emit(0, .24, 0, finaleGold, 65, 1.8);
  }

  miss(lane) {
    if (!this.reducedMotion) this.smoke[lane].life = 1;
  }

  phraseComplete() {
    // The meter arc starts just outside the left strike ring.
    this.emit(-this.laneCount / 2, .25, 0, cyan, 18, .85);
  }

  activate() {
    if (this.reducedMotion) return;
    this.activation = 1;
    this.pyro = 1;
    this.emit(-7.1, -1.1, -22.3, this.surgeColor, 45, 2.4);
    this.emit(7.1, -1.1, -22.3, this.surgeColor, 45, 2.4);
  }

  update(s, dt, clock, power, modifier = 'none', stadium = false, progress = 0) {
    this.clock = clock;
    this.activation = Math.max(0, this.activation - dt * 1.17);
    const pyroBoss = modifier === 'pyro';
    const interval = pyroBoss ? 10 : stadium ? 25 : 50;
    const streak = s.streak || 0;
    if (Math.floor(streak / interval) > Math.floor(this.lastStreak / interval)) this.pyro = 1;
    this.lastStreak = streak;
    this.pyro = this.reducedMotion ? 0 : Math.max(0, this.pyro - dt * 0.95);
    this.finishLife = Math.max(0, this.finishLife - dt * .82);
    const jet = this.reducedMotion || this.dimStage ? 0 : Math.max(this.pyro, this.finishLife, s.bigRockActive ? .74 + .12 * Math.sin(clock * 9) + .14 * progress : 0);
    this.jetEmission += dt * jet * (pyroBoss ? 84 : 26);
    const embers = Math.floor(this.jetEmission);
    this.jetEmission -= embers;
    for (let i = 0; i < 2; i++) {
      const p = this.stage[i];
      p.visible = jet > 0;
      if (p.visible) {
        const height = 4.6 + (pyroBoss ? 1.3 : 0) + (stadium ? 1.6 : 0) + this.finishLife * 2;
        p.scale.set(1.56 + this.finishLife, height * Math.sqrt(jet), 1);
        p.material.uniforms.clock.value = clock;
        p.material.uniforms.power.value = Math.min(.72, jet * 1.8);
        const tint = p.material.uniforms.tint.value;
        tint.copy(pyroBoss ? ember : gold).lerp(this.surgeColor, Math.max(power, this.activation));
        if (s.bigRockActive || this.finishLife > 0) tint.copy(finaleGold);
        this.emit(p.position.x, p.position.y + 1.2, p.position.z, tint, embers, 2);
      }
      const arc = this.arcs[i];
      arc.visible = this.activation > 0;
      arc.position.z = -(1 - this.activation) * HIGHWAY_LENGTH;
      arc.material.uniforms.clock.value = clock;
      arc.material.uniforms.power.value = this.activation;
    }
    this.finishWave.visible = this.finishLife > 0;
    if (this.finishWave.visible) {
      const t = 1 - this.finishLife;
      this.finishWave.position.set(0, .2, -t * HIGHWAY_LENGTH);
      this.finishWave.scale.set(1 + Math.min(t * 13, 6), 1, 1 + t * 5);
      this.finishWave.material.opacity = Math.min(1, this.finishLife * 3);
    }
    this.surge.visible = this.activation > 0;
    if (this.surge.visible) {
      const p = 1 - this.activation;
      this.surge.position.set(0, 0.16, -p * HIGHWAY_LENGTH);
      this.surge.scale.set((this.laneCount / 2 + .18) * (1.49 + .32 * p), 1, .6 + 2 * p);
      // Let the wave clear the strike line before lighting the flanks.
      this.surge.material.opacity = Math.min(1, p * 7, this.activation * 3.5);
    }
    for (let i = 0; i < this.bursts.length; i++) {
      const b = this.bursts[i];
      b.life = Math.max(0, b.life - dt * 2.65);
      b.plume.visible = b.echo.visible = b.life > 0 && !this.reducedMotion;
      b.wave.visible = b.life > 0;
      if (!b.life) continue;
      const p = 1 - b.life,
        height = (0.52 + Math.sin(Math.PI * Math.sqrt(p)) * 0.93) * b.size;
      b.plume.scale.set((0.56 + 0.25 * p) * b.size, height, 1);
      b.echo.scale.set(0.55 * b.size, height * 0.82, 1);
      b.plume.material.uniforms.clock.value = b.echo.material.uniforms.clock.value = clock;
      b.plume.material.uniforms.power.value = b.life;
      b.echo.material.uniforms.power.value = b.life * 0.74;
      b.wave.material.opacity = b.life * 0.52;
      b.wave.scale.setScalar(this.reducedMotion ? .93 : .7 + p * 1.1);
    }
    for (let i = 0; i < 5; i++) {
      const f = this.flames[i],
        held = i < this.laneCount && !this.reducedMotion && !!s.fretsHeldSustain?.[i],
        whammy = THREE.MathUtils.clamp(s.whammyAmount || 0, 0, 1);
      this.pressure[i] = THREE.MathUtils.damp(this.pressure[i], held ? 1 : 0, 18, dt);
      f.visible = this.pressure[i] > 0.015;
      if (f.visible) {
        f.scale.set(0.55 + 0.2 * whammy, (0.78 + 0.55 * whammy) * this.pressure[i], 1);
        f.material.uniforms.clock.value = clock;
        f.material.uniforms.power.value = this.pressure[i];
        f.material.uniforms.tint.value.copy(this.flameColor).lerp(lanes[i], 0.16).lerp(cyan, power);
        this.emission[i] += dt * (21 + 42 * whammy) * this.pressure[i];
        const n = Math.floor(this.emission[i]);
        this.emission[i] -= n;
        this.emit(laneX(i, this.laneCount), 0.26, 0, f.material.uniforms.tint.value, n, 0.83);
      }
      const puff = this.smoke[i];
      puff.life = Math.max(0, puff.life - dt / SMOKE_SECONDS);
      puff.mesh.visible = puff.life > 0;
      if (puff.life) {
        puff.mesh.scale.set(.46 + .19 * (1 - puff.life), .61, 1);
        puff.mesh.position.y = .2 + .15 * (1 - puff.life);
        puff.mesh.material.uniforms.clock.value = clock * 0.45;
        puff.mesh.material.uniforms.power.value = .48 * puff.life;
      }
    }
    let hasSparks = false;
    for (let p = 0; p < COUNT; p++) {
      if (this.life[p] <= 0) continue;
      this.life[p] = Math.max(0, this.life[p] - dt);
      if (this.life[p] > 0) hasSparks = true;
      const k = p * 3;
      this.velocity[k + 1] -= dt * 8.4;
      this.position[k] += dt * this.velocity[k];
      this.position[k + 1] += dt * this.velocity[k + 1];
      this.position[k + 2] += dt * this.velocity[k + 2];
    }
    const a = this.sparks.geometry.attributes;
    this.sparks.visible = hasSparks;
    if (hasSparks) a.position.needsUpdate = a.aLife.needsUpdate = true;
    if (this.sparkStyleChanged) {
      a.aColor.needsUpdate = a.aSize.needsUpdate = true;
      this.sparkStyleChanged = false;
    }
  }
}
