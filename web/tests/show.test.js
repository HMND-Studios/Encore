import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GEAR_GUITARS, GEAR_NOTE_GEMS } from '../src/game/CampaignManager.js';
import { GuitarArena3D } from '../src/scene/ArenaScene.js';
import { stage } from '../src/scene/Backline.js';
import { band } from '../src/scene/Band.js';
import { audience } from '../src/scene/Crowd.js';
import { Effects3D } from '../src/scene/Effects3D.js';
import { Highway3D } from '../src/scene/Highway3D.js';
import { MovingLights } from '../src/scene/MovingLights.js';
import { NoteMeshes } from '../src/scene/NoteMeshes.js';
import { FrameBudget } from '../src/scene/Show.js';
import { VENUES } from '../src/scene/Venues.js';

function triangles(meshes) {
  return meshes.reduce((sum,m) => sum + m.count*(m.geometry.index ?? m.geometry.attributes.position).count/3, 0);
}

test('the band holds a pose, picks and salutes without allocating more draws or losing joints', () => {
  const scene = new THREE.Scene();
  const perform = band(scene);
  perform(1,.25,1);
  const meshes = scene.children;
  assert.ok(meshes.length <= 6);
  assert.ok(triangles(meshes) < 10000);
  for (const {id} of GEAR_GUITARS) {
    perform(1,.25,1,{guitar:id});
    assert.equal(meshes.length,6);
    assert.ok(triangles(meshes) < 10000, id);
    assert.equal(meshes.at(-1).count, 2);
    assert.ok(meshes.at(-1).geometry.attributes.position.array.every(Number.isFinite));
  }
  perform(1,.25,1);
  const snapshot = () => meshes.map(m => m.instanceMatrix.array.slice());
  const base = snapshot();
  perform(1,.25,1,{fret:1,pick:1,bend:.8});
  assert.notDeepEqual(base,snapshot());
  const lead = snapshot();
  perform(1,.25,1,{instrument:'bass',fret:1,pick:1,bend:.8});
  assert.notDeepEqual(lead,snapshot());
  perform(1,.25,1);
  assert.deepEqual(base,snapshot());
  perform(1,.25,0,{salute:1});
  assert.notDeepEqual(base,snapshot());
  for (const m of meshes) {
    assert.ok(m.count <= m.instanceMatrix.count);
    assert.ok(m.instanceMatrix.array.every(Number.isFinite));
  }
});

test('detail changes reuse audience seats, preserve room size order and reduce triangles', () => {
  const crowd = audience(new THREE.Scene());
  let previous=0;
  for (const room of Object.keys(VENUES)) {
    crowd.setVenue(room);
    const count = () => crowd.sections.reduce((n,m)=>n+m.count,0);
    const seats = () => crowd.sections.map(m => m.instanceMatrix.array.slice(0,m.count*16));
    const start = seats(), full = triangles(crowd.sections), size = count();
    assert.ok(size > previous);
    previous=size;
    assert.ok(full < 130000);
    crowd.setDetail(1);
    assert.equal(count(),size);
    const light = triangles(crowd.sections);
    assert.ok(light < full);
    crowd.setDetail(2);
    assert.ok(triangles(crowd.sections) < light);
    assert.equal(count(),size);
    crowd.setDetail(0);
    assert.deepEqual(seats(),start);
  }
});

test('one stall is ignored, two sustained slow windows shed work and recovery waits for headroom', () => {
  const budget = new FrameBudget();
  const run = (n,dt) => { for(let i=0;i<n;i++) budget.sample(dt); };
  budget.sample(.04);
  run(98,.02);
  run(240,0);
  assert.equal(budget.level,0);
  run(50,.04);
  assert.equal(budget.level,1);
  run(50,.04);
  assert.equal(budget.level,2);
  run(300,.02);
  assert.equal(budget.level,2);
  run(100,.02);
  assert.equal(budget.level,1);
  run(400,.02);
  assert.equal(budget.level,0);
});

// Exercise the real frame adapter, replacing only the WebGL renderer, its
// screen passes and the decorative shaders that need a browser canvas.
function fixture() {
  const a = new GuitarArena3D({});
  const scene = a.scene = new THREE.Scene();
  const textures = { rail:null, grille:null, star:null, load:()=>null };
  scene.background = new THREE.Color();
  scene.fog = new THREE.FogExp2();
  Object.assign(a,{
    camera:new THREE.PerspectiveCamera(46,1.55,.08,155), textures,
    width:1024, height:680,
    stage:stage(scene,textures), perform:band(scene), crowd:audience(scene),
    fixtures:new MovingLights(scene), highway:new Highway3D(scene,textures),
    notes:new NoteMeshes(scene), effects:new Effects3D(scene,textures),
    bars:new THREE.InstancedMesh(new THREE.PlaneGeometry(),new THREE.MeshBasicMaterial(),32),
    key:new THREE.DirectionalLight(), rim:new THREE.DirectionalLight(),
    stageFill:new THREE.PointLight(), hemi:new THREE.HemisphereLight(),
    floorMat:{ uniforms:{illumination:{}, wash:{value:new THREE.Color()}} },
    motes:{ uniforms:{power:{}, clock:{}} },
    bloom:{enabled:true}, composer:{render(){ scene.updateMatrixWorld(); a.camera.updateMatrixWorld(); }},
  });
  a.setVenue('stadium');
  a.initialized=true;
  return a;
}

test('entrance and finale frame the band, with exact lane registration from the first playable frame', () => {
  const a=fixture();
  const menu={dt:1/30, isPlaying:false, notes:[{ lane:2, time:.5 }]};
  a.setMenuCamera(true);
  a.startEntrance();
  for (let i=0;i<12;i++) a.renderFrame(menu);
  assert.equal(a.notes.group.visible,false);
  assert.ok(a.camera.position.z<0);
  a.setMenuCamera(false);
  const play={dt:0, isPlaying:true, sectionName:'Opening Riff', rockMeter:.93, beatPhase:.4};
  a.renderFrame(play);
  assert.equal(a.notes.group.visible,true);
  const lanes=[...a.getLanePositions()];
  const view=a.camera.matrixWorld.clone();
  play.dt=1/60;
  play.sectionName='Chorus';
  play.starPowerActive=true;
  a.triggerHit(4);
  a.triggerStarPowerActivate();
  for(let i=0;i<60;i++) a.renderFrame(play);
  assert.ok(a.crowd.cheer.value>.8);
  assert.ok(a.stage.backdrop.uniforms.haze.value>.7);
  a.triggerMiss(1);
  play.sectionName='Guitar Solo';
  play.starPowerActive=false;
  for(let i=0;i<60;i++) a.renderFrame(play);
  assert.ok(a.stageFill.position.x<-5);
  a.triggerBigRockFinish();
  a.renderFrame({...play,bigRockActive:true});
  assert.deepEqual(a.getLanePositions(),lanes);
  assert.deepEqual(a.camera.matrixWorld,view);
  a.setMenuCamera(true);
  a.startFinale();
  for(let i=0;i<15;i++) a.renderFrame(menu);
  assert.equal(a.highway.group.visible,false);
  assert.equal(a.notes.group.visible,false);
  for(let i=0;i<68;i++) a.renderFrame(menu);
  assert.equal(a.highway.group.visible,true);
  assert.equal(a.detailLevel,0,'menu cadence must not count as game stalls');
  a.startFinale();
  a.renderFrame(menu);
  assert.equal(a.effects.sparks.visible,true);
  a.setMenuCamera(false);
  a.renderFrame({...play,dt:0,sectionName:'Opening Riff'});
  assert.equal(a.effects.sparks.visible,false);
  assert.equal(a.highway.group.visible,true);
});

test('reduced motion fixes the rig and camera, and adaptive rendering leaves the selected preset alone', () => {
  const a=fixture();
  a.setAccessibility({reducedMotion:true,dimStage:true});
  a.setMenuCamera(true);
  a.renderFrame({dt:.04});
  const menuView=a.camera.matrixWorld.clone();
  a.startFinale();
  a.renderFrame({dt:.04});
  assert.deepEqual(a.camera.matrixWorld,menuView);
  a.setMenuCamera(false);
  const play={dt:1/30,isPlaying:true};
  a.renderFrame(play);
  const lanes=[...a.getLanePositions()];
  const lights=a.fixtures.beam.instanceMatrix.array.slice();
  a.triggerHit(0);
  a.triggerStarPowerActivate();
  for(let i=0;i<125;i++) {
    a.renderFrame({...play, beatPhase:i%8/8, sectionName:'Chorus'});
  }
  assert.equal(a.crowd.cheer.value,0);
  assert.equal(a.crowd.hype.value,0);
  assert.equal(a.effects.sparks.visible,false);
  assert.equal(a.motes.visible,false);
  assert.deepEqual(a.fixtures.beam.instanceMatrix.array,lights);
  assert.equal(a.detailLevel,2);
  assert.equal(a.bloom.enabled,false);
  assert.equal(a.quality,'balanced');
  assert.deepEqual(a.getLanePositions(),lanes);
});

test('vault frames every model, freezes under Reduced Motion and returns to the gameplay camera', () => {
  const arena = fixture();
  arena.renderFrame({isPlaying:true});
  const gameplay = arena.camera.projectionMatrix.clone();
  arena.setMenuCamera(true);
  arena.setGearShowcase({active:true, focus:'guitar'});
  for (const {id} of GEAR_GUITARS) {
    arena.setGear({guitar:id});
    arena.renderFrame({dt:.04});
    const { rack } = arena.showcase;
    const model = rack.current.group;
    assert.equal(arena.performance.guitar,id);
    assert.equal(model.name,id);
    assert.deepEqual(rack.children.filter(child => child.visible),[model]);
    assert.ok(model.children.length <= 4);
    const point = new THREE.Vector3();
    for (const child of model.children) {
      const positions = child.geometry.attributes.position;
      for (let i=0; i<positions.count; i++) {
        point.fromBufferAttribute(positions,i).applyMatrix4(child.matrixWorld).project(arena.camera);
        assert.ok(point.x > -.12 && point.x < .9 && point.y > -.55 && point.y < .87, id);
      }
    }
  }
  const { disc, rack } = arena.showcase;
  const spin = disc.rotation.y;
  arena.renderFrame({dt:.04});
  assert.notEqual(disc.rotation.y,spin);
  arena.setAccessibility({reducedMotion:true});
  arena.renderFrame({dt:.04});
  const frozen = rack.matrixWorld.clone();
  arena.renderFrame({dt:.04, beatPhase:.87, energy:1});
  assert.deepEqual(rack.matrixWorld, frozen);
  assert.equal(disc.rotation.y,0);
  arena.setGearShowcase({active:true,focus:'noteGem'});
  arena.renderFrame({dt:.04});
  assert.equal(arena.showcase.visible,false);
  assert.ok(arena.notes.group.visible && arena.highway.group.visible);
  for (const { button } of arena.highway.buttons) {
    const center = new THREE.Vector3().setFromMatrixPosition(button.matrixWorld).project(arena.camera);
    assert.ok(center.x > -.12 && center.x < .97 && center.y > -.56);
  }
  arena.setMenuCamera(false);
  arena.renderFrame({isPlaying:true});
  assert.deepEqual(arena.camera.projectionMatrix,gameplay);
  assert.equal(arena.gearFocus,null);
});

test('disposal visits cached instruments, socket hardware and every note batch exactly once', () => {
  const arena = fixture();
  arena.setMenuCamera(true);
  arena.setGearShowcase({active:true});
  for (let i=0; i<5; i++) {
    arena.setGear({guitar:GEAR_GUITARS[i].id, noteGem:GEAR_NOTE_GEMS[i].id});
    arena.renderFrame({});
  }
  const resources = new Set();
  for (const group of [arena.showcase, arena.highway.group, arena.notes.group]) {
    group.traverse(o => {
      if (o.isInstancedMesh) resources.add(o);
      if (o.geometry) resources.add(o.geometry);
      if (o.material) resources.add(o.material);
    });
  }
  let released = 0;
  for (const resource of resources) resource.addEventListener('dispose', () => released++);
  arena.textures.dispose = () => {};
  arena.composer = null;
  arena.dispose();
  arena.dispose();
  assert.equal(released,resources.size);
  assert.equal(arena.showcase,null);
});
