import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { displayColor, rng } from './Rendering.js';
import { StageFinale, isStagePreview } from './StageFinale.js';
import { stage } from './Backline.js';
import { band } from './Band.js';
import { guitarId } from './Guitars3D.js';
import { noteKitId } from './NoteHardware.js';
import { GearShowcase } from './GearShowcase.js';
import { VENUES } from './Venues.js';
import { SKINS, texturesFor } from './Textures.js';
import { add } from './StageHardware.js';
import { MovingLights } from './MovingLights.js';
import { cueFor, FrameBudget, ShowCamera } from './Show.js';
import { audience } from './Crowd.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Highway3D, LANE_COLORS } from './Highway3D.js';
import { NoteMeshes } from './NoteMeshes.js';
import { FX_THEMES } from './HighwayThemes.js';
import { Effects3D } from './Effects3D.js';

export { LANE_COLORS };
const EMPTY = Object.freeze({});
const NO_LANES = Object.freeze([]);
const BLUE = new THREE.Color(0x2e83ff);
const ICE = new THREE.Color(0xc0fbff);
const WHITE = new THREE.Color(0xfffaf0);
const HOT = new THREE.Color(0xffa52d);
const RED = new THREE.Color(0xd40c25);
const MODIFIERS = new Set(['none', 'pyro', 'blackout', 'mirror', 'suddendeath']);
const clamp = THREE.MathUtils.clamp;
const unit = (n, fallback = 0) => Number.isFinite(n) ? clamp(n, 0, 1) : fallback;
function equalizer(parent) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { power: { value: 0 } },
    vertexShader: `
      varying vec2 vUv; varying vec3 tint;
      void main(){vUv=uv;tint=instanceColor;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}
    `,
    fragmentShader: `
      varying vec2 vUv; varying vec3 tint;
      void main(){
        float rows=smoothstep(.06,.16,fract(vUv.y*13.))*(1.-smoothstep(.78,.92,fract(vUv.y*13.)));
        vec3 c=tint*(.49+.83*vUv.y)*(.14+.86*rows);
        gl_FragColor=vec4(c,1.);
        ${displayColor}
      }`,
  });
  const bars = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.35, 1).translate(0, 0.5, 0), mat, 32);
  bars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bars.frustumCulled = false;
  bars.setColorAt(0, HOT);
  bars.instanceColor.setUsage(THREE.DynamicDrawUsage);
  parent.add(bars);
  return bars;
}

function atmosphere(parent) {
  const rand = rng(36),
    a = new Float32Array(260 * 3);
  for (let i = 0; i < a.length; i += 3) {
    a[i] = (rand() - 0.5) * 38;
    a[i + 1] = rand() * 9 - 2;
    a[i + 2] = 4 - rand() * 42;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(a, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { clock: { value: 0 }, power: { value: 0 }, pixels: { value: 700 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float clock,pixels; varying float strength;
      void main(){
        vec3 p=position;
        p.x+=sin(clock*.19+p.z)*.36;
        p.y=mod(p.y+clock*(.09+.11*fract(p.x))+2.,9.)-2.;
        vec4 v=modelViewMatrix*vec4(p,1.);
        strength=(.22+.22*sin(p.x*p.z+clock*.81))*smoothstep(3.,5.,abs(p.x));
        gl_Position=projectionMatrix*v;
        gl_PointSize=clamp(pixels*.029/max(1.,-v.z),1.,5.);
      }`,
    fragmentShader: `
        uniform float power; varying float strength;
        void main(){
          float s=length(gl_PointCoord-.5)*2.;
          gl_FragColor=vec4(mix(vec3(1.8,.61,.19),vec3(.25,1.6,2.2),power),strength*(1.-smoothstep(.12,1.,s)));
          ${displayColor}
        }`,
  });
  const motes = new THREE.Points(geo, mat);
  motes.frustumCulled = false;
  parent.add(motes);
  return mat;
}

export class GuitarArena3D {
  constructor(container, assetBaseUrl = './assets') {
    this.container = container;
    this.base = String(assetBaseUrl).replace(/\/+$/, '');
    this.lookahead = 1.65;
    this.laneCount = 5;
    this.menu = false;
    this.clock = 0;
    this.power = 0;
    this.heat = 0;
    this.venue = 'arena';
    this.fretboardSkin = 'rosewood';
    this.flameTheme = 'classic';
    this.guitar = 'sunburst';
    this.noteGem = 'classic';
    this.stageRig = 'tweed';
    this.finaleKit = 'pyro';
    this.emblem = 'star';
    this.bandName = '';
    this.gearFocus = null;
    this.modifier = 'none';
    this.hitPunch = 0;
    this.reaction = 0;
    this.fret = this.fretTarget = .5;
    this.performance = {};
    this.budget = new FrameBudget();
    this.detailLevel = 0;
    this.width = 0;
    this.height = 0;
    this.quality = 'balanced'; // 'performance' | 'balanced' | 'ultra'
    this.useBloom = true;
    this._currentSamples = 2;
    this.dimStage = this.reducedMotion = false;
    this.cue = cueFor('');
    this.accent = this.focus = this.sweep = 0;
    this.haze = this.cue.haze;
    this.spread = this.cue.spread;
    this.projection = new THREE.Vector3();
    this.positions = [];
    this.disposed = false;
    this.initialized = false;
    this.showCamera = new ShowCamera();
    this.cameraTarget = this.showCamera.target;
    this.pose = new THREE.Object3D();
    this.tint = new THREE.Color();
    this.levels = new Float32Array(32);
  }

  async init() {
    if (this.disposed) throw new Error('Cannot initialize a disposed guitar arena');
    if (this.initialized) return;
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
      const r = this.renderer;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = 1.15;
      r.outputColorSpace = THREE.SRGBColorSpace;
      const canvas = r.domElement;
      canvas.style.display = 'block';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.setAttribute('aria-hidden', 'true');
      this.container.appendChild(canvas);
      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x19151d);
      this.scene.fog = new THREE.FogExp2(0x211c25, 0.012);
      this.camera = new THREE.PerspectiveCamera(46, 1, 0.08, 155);
      this.camera.position.set(0, 5.65, 7.4);
      this.camera.lookAt(this.cameraTarget);
      this.textures = texturesFor(this);
      const pmrem = new THREE.PMREMGenerator(r),
        room = new RoomEnvironment();
      try {
        this.environment = pmrem.fromScene(room, 0.035);
      } finally {
        room.dispose();
        pmrem.dispose();
      }
      this.scene.environment = this.environment.texture;
      this.scene.environmentIntensity = 0.33;
      this.hemi = new THREE.HemisphereLight(0xe9e7ff, 0x6a3934, 0.84);
      this.scene.add(this.hemi);
      const key = this.key = new THREE.DirectionalLight(0xffdbaf, 1.65);
      key.position.set(-5, 9, -3);
      this.scene.add(key);
      const rim = this.rim = new THREE.DirectionalLight(0x8aafff, 1.11);
      rim.position.set(6, 5, -9);
      this.scene.add(rim);
      this.stageFill = new THREE.PointLight(0xff6827, 65, 32, 1.65);
      this.stageFill.position.set(0, 4.7, -27.5);
      this.scene.add(this.stageFill);
      // Broad pools of reflected footlight under the crowd keep the pit grounded.
      this.floorMat = new THREE.ShaderMaterial({
        uniforms: { wash: { value: new THREE.Color() }, grain: { value: this.textures.rail }, illumination: { value: 1 } },
        vertexShader: `
          varying vec3 world;
          void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}
        `,
        fragmentShader: `
          uniform vec3 wash; uniform float illumination; uniform sampler2D grain; varying vec3 world;
          void main(){
            float side=abs(world.x);
            vec2 pool=vec2((side-7.54)/6.6,(world.z+19.)/8.3);
            float spill=exp(-dot(pool,pool));
            float rail=(side-3.1)/.75;
            float strip=exp(-rail*rail);
            vec2 sampleAt=world.xz*.25;
            float scratches=texture2D(grain,sampleAt).r+texture2D(grain,sampleAt.yx*.38).g;
            vec2 joint=abs(fract(world.xz/4.1)-.5);
            float gap=1.-.6*smoothstep(.491,.499,max(joint.x,joint.y));
            float light=(spill+.11*strip)*gap*(.31+1.4*scratches);
            vec3 c=(vec3(.006,.004,.009)+wash*.044*light)*illumination;
            gl_FragColor=vec4(c,1.);
            ${displayColor}
          }`,
      });
      const floor = add(this.scene, new THREE.PlaneGeometry(96, 66), this.floorMat, 0, -2.55, -17);
      floor.rotation.x = -Math.PI / 2;
      this.stage = stage(this.scene, this.textures);
      this.stageFinale = new StageFinale(this.scene);
      this.perform = band(this.scene);
      this.fixtures = new MovingLights(this.scene);
      this.crowd = audience(this.scene);
      this.bars = equalizer(this.scene);
      this.motes = atmosphere(this.scene);
      this.highway = new Highway3D(this.scene, this.textures);
      this.notes = new NoteMeshes(this.scene);
      this.effects = new Effects3D(this.scene, this.textures);
      this.setVenue(this.venue);
      this.setAccessibility({ reducedMotion:this.reducedMotion, dimStage:this.dimStage, plainButtons:this.plainButtons });
      this.setGear();
      const qCfg = this._qualityConfig(this.quality);
      this.useBloom = qCfg.useBloom;
      this._currentSamples = Math.min(qCfg.samples, r.capabilities.maxSamples);
      const target = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        samples: this._currentSamples,
      });
      this.composer = new EffectComposer(r, target);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), .34, .34, 1.12);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
      this.initialized = true;
      this.resize(
        this.width || this.container.clientWidth || window.innerWidth,
        this.height || this.container.clientHeight || window.innerHeight,
      );
      this.highway.setLaneCount(this.laneCount);
      this.effects.setLaneCount(this.laneCount);
      if (typeof ResizeObserver !== 'undefined') {
        this.observer = new ResizeObserver((entries) => {
          const box = entries[0]?.contentRect;
          if (box?.width > 0 && box.height > 0) this.resize(box.width, box.height);
        });
        this.observer.observe(this.container);
      }
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  _qualityConfig(q) {
    if (q === 'performance') return { maxDpr: 1.0, samples: 0, useBloom: false, bloomScale: 0.5 };
    if (q === 'ultra') return { maxDpr: 2.0, samples: 4, useBloom: true, bloomScale: 0.75 };
    return { maxDpr: 1.35, samples: 2, useBloom: true, bloomScale: 0.5 };
  }

  setQuality(preset = 'balanced') {
    const next = ['performance', 'balanced', 'ultra'].includes(preset) ? preset : 'balanced';
    if (next === this.quality && this.initialized) return;
    this.quality = next;
    if (!this.initialized || this.disposed) return;
    this.budget = new FrameBudget();
    this._applyDetail();

    const qCfg = this._qualityConfig(next);
    this.useBloom = qCfg.useBloom;
    const targetSamples = Math.min(qCfg.samples, this.renderer.capabilities.maxSamples);
    if (targetSamples !== this._currentSamples && this.composer) {
      this._currentSamples = targetSamples;
      const rt = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        samples: targetSamples,
      });
      this.composer.reset(rt);
    }
    this.pixelRatio = 0; // force resize pass with new DPR & bloom scale
    this.resize(this.width || this.container.clientWidth || window.innerWidth, this.height || this.container.clientHeight || window.innerHeight);
  }

  _applyDetail() {
    if (this.budget.level === this.detailLevel) return;
    this.detailLevel = this.budget.level;
    this.crowd.setDetail(this.detailLevel);
    // Keep the same render target, MSAA, note materials and output transform.
    // Bypassing the blur avoids a shader recompile or resize during a riff.
    this.bloom.enabled = this.detailLevel < 2;
  }

  resize(width, height) {
    if (this.disposed || !Number.isFinite(width) || !Number.isFinite(height)) return;
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    if (!this.initialized) return;
    const qCfg = this._qualityConfig(this.quality);
    const ratio = Math.min(window.devicePixelRatio || 1, qCfg.maxDpr);
    if (
      this.renderWidth === this.width &&
      this.renderHeight === this.height &&
      this.pixelRatio === ratio
    )
      return;
    if (this.pixelRatio !== ratio) {
      this.renderer.setPixelRatio(ratio);
      this.composer.setPixelRatio(ratio);
    }
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setSize(this.width, this.height);
    if (this.bloom) {
      const bw = Math.max(1, Math.round(this.width * ratio * qCfg.bloomScale));
      const bh = Math.max(1, Math.round(this.height * ratio * qCfg.bloomScale));
      this.bloom.setSize(bw, bh);
    }
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.effects.sparks.material.uniforms.pixels.value = this.motes.uniforms.pixels.value =
      this.height * ratio;
    this.pixelRatio = ratio;
    this.renderWidth = this.width;
    this.renderHeight = this.height;
  }

  setHighwayConfig({ lookaheadSeconds = 1.65, laneCount = 5 } = {}) {
    this.lookahead = Number.isFinite(lookaheadSeconds) && lookaheadSeconds > 0 ? lookaheadSeconds : 1.65;
    this.laneCount = Number.isFinite(laneCount) ? THREE.MathUtils.clamp(Math.round(laneCount), 1, 5) : 5;
    this.highway?.setLaneCount(this.laneCount);
    this.effects?.setLaneCount(this.laneCount);
  }

  getLanePositions() {
    if (!this.initialized) return NO_LANES;
    this.positions.length = this.laneCount;
    for (let i = 0; i < this.laneCount; i++) {
      const { button } = this.highway.buttons[i];
      this.projection.setFromMatrixPosition(button.matrixWorld).project(this.camera);
      this.positions[i] = (this.projection.x + 1) * this.width / 2;
    }
    return this.positions;
  }

  setAccessibility({ reducedMotion = false, dimStage = false, plainButtons = false } = {}) {
    this.reducedMotion = !!reducedMotion;
    this.dimStage = !!dimStage;
    this.plainButtons = !!plainButtons;
    if (!this.effects) return;
    this.highway.marks.enabled = this.notes.marks.enabled = !this.plainButtons;
    this.effects.setReducedMotion(this.reducedMotion);
    this.effects.dimStage = this.dimStage;
    this.highway.reducedMotion = this.reducedMotion;
    this.notes.reducedMotion = this.reducedMotion;
  }

  setMenuCamera(isMenu) {
    this.menu = !!isMenu;
    if (!this.menu) this.setGearShowcase({ active: false });
    // Replaying immediately can interrupt a shot before its fireworks fade.
    this.effects?.reset();
    this.showCamera.start(null);
    this.stageFinale?.reset();
    this.hitPunch = this.reaction = 0;
    this.fret = this.fretTarget = .5;
  }

  startEntrance() {
    if (!this.reducedMotion) this.showCamera.start('entrance');
  }

  startFinale() {
    this.showCamera.start('finale');
    this.stageFinale?.trigger();
    if (!this.reducedMotion && !this.dimStage) this.effects?.bigRockFinish();
  }

  setVenue(venueId) {
    const name = Object.hasOwn(VENUES, venueId) ? venueId : 'arena';
    if (this.initialized && name === this.venue) return;
    this.venue = name;
    if (!this.stage) return;
    const v = VENUES[name];
    this.scene.fog.color.setHex(v.fog);
    this.scene.fog.density = v.density;
    this.scene.background.setHex(v.fog);
    this.stage.setVenue(name, this.textures.load(name));
    this.crowd.setVenue(name);
    this.key.color.setHex(name === 'garage' ? 0xffcc97 : 0xffdbaf);
    this.bars.count = v.eq;
    this.fixtures.setMounts(this.stage.fixtures[name], this.stage.deckTop.uniforms);
  }

  setGear({ fretboardSkin = this.fretboardSkin, flameTheme = this.flameTheme,
    guitar = this.guitar, noteGem = this.noteGem,
    stageRig = this.stageRig, finaleKit = this.finaleKit, emblem = this.emblem, bandName = this.bandName } = {}) {
    this.stageRig = stageRig;
    this.finaleKit = finaleKit;
    this.emblem = emblem;
    this.bandName = bandName;
    this.stage?.setGear(stageRig, emblem, bandName);
    this.stageFinale?.equip(finaleKit);
    this.guitar = guitarId(guitar);
    this.noteGem = noteKitId(noteGem);
    this.notes?.setKit(this.noteGem);
    this.highway?.setKit(this.noteGem);
    this.fretboardSkin = Object.hasOwn(SKINS, fretboardSkin) ? fretboardSkin : 'rosewood';
    this.flameTheme = Object.hasOwn(FX_THEMES, flameTheme) ? flameTheme : 'classic';
    this.highway?.setTheme(this.fretboardSkin, this.flameTheme);
    this.notes?.setTheme(this.flameTheme);
    if (this.highway && this.textures) this.highway.board.uniforms.wood.value = this.textures.load(SKINS[this.fretboardSkin]);
    this.effects?.setTheme(this.flameTheme);
  }

  setGearShowcase({ active, focus = 'guitar' } = {}) {
    const next = active ? focus : null;
    if (next === this.gearFocus) return;
    if (this.gearFocus === 'flameTheme') this.power = 0;
    this.gearFocus = next;
    this.stage?.setPreview(isStagePreview(next) ? next : null);
    this.stageFinale?.reset();
    if (next) this.showCamera.start(null);
    this.effects?.reset();
    this.previewBeat = null;
    this.previewPower = false;
    if (this.showcase) this.showcase.visible = false;
  }

  setModifier(modifierId) {
    this.modifier = MODIFIERS.has(modifierId) ? modifierId : 'none';
  }

  renderFrame(state = EMPTY) {
    if (!this.initialized || this.disposed) return;
    const dt = Number.isFinite(state.dt) ? clamp(state.dt, 0, 0.05) : 1 / 60;
    const still = this.reducedMotion;
    if (!still) this.clock += dt;
    const t = this.clock;
    if (state.isPlaying && !this.menu) {
      this.budget.sample(dt);
      this._applyDetail();
    }
    const vault = this.menu && !state.isPlaying && this.gearFocus;
    this.showCamera.update(this.camera, this.menu && !state.isPlaying, t, dt, still, this.venue, vault);
    const shot = this.showCamera.shot;
    const win = shot === 'finale';
    const onStage = isStagePreview(vault);
    this.highway.group.visible = this.notes.group.visible = !shot && !onStage;
    this.stageFinale?.update(dt, vault === 'finaleKit', still, this.dimStage);
    const phase = Number.isFinite(state.beatPhase)
      ? unit(state.beatPhase)
      : ((t * (Number.isFinite(state.bpm) ? clamp(state.bpm, 1, 1000) : 100)) / 60) % 1;
    const pulse = still ? .15 : Math.exp(-phase * 6);
    const energy = still ? .28 : unit(state.energy), rock = unit(state.rockMeter, .6);
    if (state.modifier !== undefined && state.modifier !== this.modifier) this.setModifier(state.modifier);
    const blackout = this.modifier === 'blackout', danger = this.modifier === 'suddendeath';
    const finale = win || !!state.bigRockActive, progress = unit(state.bigRockProgress);
    const v = VENUES[this.venue];
    this.heat = THREE.MathUtils.damp(this.heat, unit(state.heat, state.multiplier >= 4 ? 1 : 0), 5, dt);
    this.power = THREE.MathUtils.damp(this.power, state.starPowerActive ? 1 : 0, 9, dt);
    const power = this.power, heat = this.heat;
    const accent = this.effects.surgeColor;
    if (state.sectionName !== this.sectionName || finale !== this.finale) {
      this.sectionName = state.sectionName;
      this.finale = finale;
      this.cue = cueFor(state.sectionName, finale);
      if (!still && this.cue.lift && !win && (this.venue === 'arena' || this.venue === 'stadium')) this.effects.pyro = .84;
    }
    const cue = this.cue;
    this.accent = still ? 0 : THREE.MathUtils.damp(this.accent, cue.lift, 3, dt);
    this.focus = still ? 0 : THREE.MathUtils.damp(this.focus, cue.focus, 3, dt);
    this.haze = still ? .24 : THREE.MathUtils.damp(this.haze, cue.haze, 3, dt);
    this.spread = still ? 1 : THREE.MathUtils.damp(this.spread, cue.spread, 3, dt);
    if (!still) this.sweep += dt * cue.speed;
    this.hitPunch = still ? 0 : this.hitPunch * Math.exp(-14 * dt);
    this.reaction = still ? 0 : this.reaction * Math.exp(-2.7 * dt);
    if (vault === 'guitar') {
      if (!this.showcase) {
        this.showcase = new GearShowcase(this.textures.rail);
        this.scene.add(this.showcase);
      }
      this.showcase.visible = true;
      this.showcase.update(this.camera, this.guitar, t, pulse, energy, still);
    } else if (this.showcase) this.showcase.visible = false;
    if (vault === 'flameTheme' && !still) {
      const beat = Math.floor(t * 2);
      if (this.previewBeat !== beat) {
        if (state.starPowerActive && !this.previewPower) this.effects.activate();
        else if (beat % 8 === 7) this.effects.miss(3);
        else this.effects.hit(beat % this.laneCount, 'perfect', 0, 'none');
        this.previewPower = state.starPowerActive;
      }
      this.previewBeat = beat;
    }
    this.highway.update(state, dt, t, this.lookahead, power, heat, this.modifier, progress);
    this.notes.update(state, t, this.lookahead, power, this.laneCount);
    this.effects.update(state, dt, t, power, this.modifier, this.venue === 'stadium', progress);
    // Replace only the two backdrop jets during the selected stage cue.
    // The lane effects and the boss's ordinary pyro remain independent.
    if (this.stageFinale?.mesh.visible) {
      this.effects.stage[0].visible = this.effects.stage[1].visible = false;
    }
    this.motes.uniforms.power.value = power;
    this.motes.uniforms.clock.value = t;
    this.motes.visible = !still && !this.dimStage && this.detailLevel < 2;
    this.stage.backdrop.uniforms.power.value = power;
    this.stage.backdrop.uniforms.clock.value = t;
    this.stage.backdrop.uniforms.haze.value = this.detailLevel < 2 ? this.haze : 0;
    const rimPulse = danger ? .58 + .42 * Math.cos(t * 5) : 0;
    const dark = blackout ? .24 + (still ? 0 : .31 * this.hitPunch + .13 * pulse * heat) : 1;
    const illumination = dark * (this.dimStage ? .21 : 1);
    this.stage.setIllumination(illumination);
    this.floorMat.uniforms.illumination.value = illumination;
    this.floorMat.uniforms.wash.value.copy(v.colors[1]).lerp(BLUE,power);
    this.stage.deckTop.uniforms.wash.value.copy(v.colors[1]).lerp(BLUE,power);
    this.stage.backdrop.uniforms.wash.value.copy(v.colors[0]).lerp(v.colors[1], this.venue === 'stadium' ? .96 : this.accent*.67);
    this.crowd.wash.value.copy(v.colors[1]).lerp(BLUE,power);
    this.crowd.illumination.value = illumination;
    const salute = win && !still ? THREE.MathUtils.smoothstep(this.showCamera.age,0,.45) *
      (1-THREE.MathUtils.smoothstep(this.showCamera.age,1.4,2.2)) : 0;
    const drive = still ? 0 : (.63 + .34 * energy + .32 * this.accent) * (1 - salute*.93);
    const held = state.fretsHeldSustain?.indexOf(true) ?? -1;
    this.fretTarget = held < 0 ? THREE.MathUtils.damp(this.fretTarget,.5+.46*Math.sin(t*3.2),2,dt)
      : held / Math.max(this.laneCount - 1,1);
    this.fret = THREE.MathUtils.damp(this.fret, this.fretTarget, 17, dt);
    this.performance.fret = this.fret;
    this.performance.pick = this.hitPunch;
    this.performance.bend = still ? 0 : unit(state.whammyAmount);
    this.performance.salute = salute;
    this.performance.instrument = state.instrument;
    this.performance.guitar = this.guitar;
    this.performance.energy = energy;
    this.performance.pulse = pulse;
    this.perform(t, still ? 0 : phase, drive, this.performance);
    this.hemi.intensity = .84 * illumination;
    this.key.intensity = 1.65 * illumination;
    this.scene.environmentIntensity = .33 * illumination;
    this.rim.color.setHex(danger ? 0xff1932 : 0x8aafff);
    this.rim.intensity = (1.11 + rimPulse * 1.7) * illumination;
    this.highway.board.uniforms.illumination.value = Math.max(.33, dark);
    this.stage.backdrop.uniforms.danger.value = Math.max(rimPulse, 1 - THREE.MathUtils.smoothstep(rock, 0.1, 0.25));
    this.stage.badge.color.setScalar(
      (onStage ? 1.28 : 0.9 + 0.65 * clamp(state.starPowerCharge || 0, 0, 1) + power * 0.65) * illumination,
    );
    this.crowd.clock.value = t;
    this.crowd.beat.value = phase;
    const cheer = unit(.56 * this.accent + .84 * power + this.reaction + .43 * heat + (win ? 1 : 0));
    this.crowd.cheer.value = still ? 0 : THREE.MathUtils.damp(this.crowd.cheer.value, cheer, 8, dt);
    const hype = (.14 + .61 * rock + .55 * energy + .6 * heat + .72 * cheer + .4 * this.reaction) * v.hype;
    this.crowd.hype.value = still ? 0 : THREE.MathUtils.damp(this.crowd.hype.value, clamp(hype,0,2.15), 6, dt);
    this.stageFill.color.copy(v.colors[1]).lerp(WHITE,.29).lerp(accent, power).lerp(RED, rimPulse);
    this.stageFill.position.x = onStage ? -2.7 : -5.44 * this.focus;
    this.stageFill.intensity = (40 + energy * 40 + pulse * 14 + this.effects.pyro * 25 + heat * 18 + this.accent * 24) * illumination * v.light;
    if (onStage) {
      this.stageFill.color.setHex(0xffebd5);
      this.stageFill.intensity = 93 * illumination;
      this.scene.environmentIntensity = .61 * illumination;
    }
    const pose = this.pose;
    for (let i = 0; i < this.bars.count; i++) {
      const idle = 0.11 + 0.08 * Math.sin(t * 1.65 + i * 0.72);
      const level = unit(state.spectrum?.[Math.floor(i * 32 / this.bars.count)], this.menu ? idle : 0);
      this.levels[i] = THREE.MathUtils.damp(
        this.levels[i],
        level,
        level > this.levels[i] ? 30 : 9,
        dt,
      );
      const h = 0.1 + (still ? .4 : this.levels[i]) * 1.91;
      const half = this.bars.count / 2;
      const side = i < half ? -1 : 1;
      pose.position.set(side * (3.73 + (i % half) * .52), -.98, -32.7);
      pose.scale.set(1, h, 1);
      pose.updateMatrix();
      this.bars.setMatrixAt(i, pose.matrix);
      this.tint.copy(v.colors[i % 7 < 4 ? 0 : 1]).lerp(i % 3 ? accent : ICE, power).multiplyScalar(illumination);
      this.bars.setColorAt(i, this.tint);
    }
    if (this.bars.count > 0) {
      this.bars.instanceMatrix.needsUpdate = this.bars.instanceColor.needsUpdate = true;
    }
    const floor = this.stage.deckTop.uniforms;
    const mounts = this.stage.fixtures[this.venue];
    for (let i = 0; i < mounts.length; i++) {
      const origin = mounts[i];
      const angle = this.sweep + i * 1.37 + this.accent * Math.PI;
      const spread = this.spread * Math.sin(angle);
      const follow = origin.x < 0 ? this.focus : 0;
      const targetX = Math.sign(origin.x) * THREE.MathUtils.lerp(Math.max(4.08, Math.abs(origin.x)*.79 + spread), 5.44, follow);
      const targetZ = THREE.MathUtils.lerp(-25.3 + Math.cos(angle) * 2.72, -25.77, follow);
      this.tint.copy(v.colors[i % v.colors.length]).lerp(HOT, .26*heat);
      this.tint.lerp(WHITE, follow*.76 + this.accent*.13);
      if (rock < .25) this.tint.lerp(RED, .83);
      this.tint.lerp(i % 3 ? accent : ICE, power);
      if (finale) this.tint.lerp(i % 2 ? WHITE : HOT,.68);
      if (i < 2) this.highway.board.uniforms.spots.value[i].set(targetX, targetZ);
      const intensity = (.74 + energy*.43 + pulse*.57 + this.accent*.47) * v.light *
        (this.dimStage ? .18 : 1) * (blackout ? .56 : 1);
      const lensGain = (2.4 + pulse) * (this.dimStage ? .24 : 1);
      this.fixtures.aimAt(i, targetX, targetZ, this.tint, intensity, lensGain, floor);
    }
    this.fixtures.finish(t);
    if (this.useBloom && this.composer) {
      this.composer.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  triggerHit(lane, judgment = 'perfect', isStarPower = false) {
    if (!this.initialized || !Number.isInteger(lane) || lane < 0 || lane >= this.laneCount) return;
    this.hitPunch = judgment === 'perfect' ? 1 : 0.6;
    this.fretTarget = lane / Math.max(this.laneCount - 1, 1);
    this.reaction = Math.min(1, this.reaction + .43 * this.hitPunch);
    this.effects.hit(lane, judgment, isStarPower ? 1 : this.power, this.modifier);
  }
  triggerBigRockHit(lane) {
    if (!this.initialized || !Number.isInteger(lane) || lane < 0 || lane >= this.laneCount) return;
    this.hitPunch = 1.35;
    this.fretTarget = lane / Math.max(this.laneCount - 1, 1);
    this.reaction = 1;
    this.effects.bigRockHit(lane);
  }

  triggerBigRockFinish() {
    if (!this.initialized) return;
    this.stageFinale?.trigger();
    this.hitPunch = 1.5;
    this.reaction = 1;
    this.effects.bigRockFinish();
  }
  triggerMiss(lane) {
    if (!this.initialized || !Number.isInteger(lane) || lane < 0 || lane >= this.laneCount) return;
    this.highway.miss[lane] = 1;
    this.effects.miss(lane);
    this.reaction = -.68;
  }
  triggerStrum(pressedLanes = NO_LANES) {
    if (this.initialized) this.highway.strum(pressedLanes);
  }
  triggerStarPowerActivate() {
    if (this.initialized) {
      this.reaction = 1;
      this.stageFinale?.trigger();
      this.effects.activate();
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.initialized = false;
    this.observer?.disconnect();
    const geometries = new Set(),
      materials = new Set();
    this.scene?.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      if (o.geometry) geometries.add(o.geometry);
      if (Array.isArray(o.material)) for (const m of o.material) materials.add(m);
      else if (o.material) materials.add(o.material);
    });
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    this.stage?.dispose();
    this.stageFinale = null;
    this.textures?.dispose();
    this.scene?.clear();
    this.environment?.dispose();
    if (this.composer) {
      for (const pass of this.composer.passes) pass.dispose();
      // Three r174's bloom pass omits the bright-pass filter from its own disposal.
      this.bloom?.materialHighPassFilter.dispose();
      this.composer.dispose();
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      this.renderer.domElement.remove();
    }
    this.effects =
      this.highway =
      this.notes =
      this.stage =
      this.fixtures =
      this.bars =
      this.motes =
      this.floorMat =
      this.stageFill =
        null;
    this.scene = this.textures = this.environment = this.composer = this.bloom = this.renderer = null;
    this.showcase = this.perform = this.crowd = this.hemi = this.key = this.rim = null;
  }
}
