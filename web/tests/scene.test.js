import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GEAR_NOTE_GEMS } from '../src/game/CampaignManager.js';
import { GuitarArena3D, LANE_COLORS } from '../src/scene/ArenaScene.js';
import { Highway3D } from '../src/scene/Highway3D.js';
import { Effects3D } from '../src/scene/Effects3D.js';
import { NoteMeshes } from '../src/scene/NoteMeshes.js';
import { stage } from '../src/scene/Backline.js';
import { band } from '../src/scene/Band.js';
import { audience } from '../src/scene/Crowd.js';
import { VENUES } from '../src/scene/Venues.js';
import { MovingLights } from '../src/scene/MovingLights.js';

function laneFixture() {
  const arena = new GuitarArena3D({});
  const scene = arena.scene = new THREE.Scene();
  const textures = {};
  arena.highway = new Highway3D(scene, textures);
  arena.notes = new NoteMeshes(scene);
  arena.effects = new Effects3D(scene, textures);
  arena.camera = new THREE.PerspectiveCamera(46, 1, .08, 155);
  arena.camera.position.set(0, 5.65, 7.4);
  arena.camera.lookAt(arena.cameraTarget);
  arena.camera.updateMatrixWorld();
  arena.initialized = true;
  return arena;
}

function batchX(batch) {
  return Array.from({length:batch.count}, (_,i)=>batch.instanceMatrix.array[16*i+12]);
}

test('plain buttons disable both symbol batches without hiding notes or sustain trails', () => {
  const arena = laneFixture();
  const { highway, notes } = arena;
  arena.setHighwayConfig({laneCount:4});
  const state = {notes:[{lane:3,time:.4,duration:.45}]};
  for (const plainButtons of [false, true, false]) {
    arena.setAccessibility({plainButtons});
    highway.update(state,1/60,2,1.6,0);
    notes.update(state,2,1.6,1,4);
    assert.equal(notes.marks.visible, !plainButtons);
    assert.equal(highway.marks.visible, !plainButtons);
    assert.equal(highway.marks.count, plainButtons ? 0 : 4);
    assert.equal(notes.marks.count, plainButtons ? 0 : 1);
    assert.equal(notes.ribbons.count,1);
    assert.equal(notes.normal.parts[0].mesh.count,1);
  }
});

test('one reusable chord batch joins only the visible outer frets on every kit and lane count', () => {
  const arena = laneFixture();
  const { notes } = arena;
  const { chords, chordEnds } = notes;
  const matrices = chords.instanceMatrix.array;
  const ends = chordEnds.array;
  assert.ok(chords.isInstancedMesh);
  for (const { id } of GEAR_NOTE_GEMS) {
    arena.setGear({ noteGem: id });
    for (const count of [3, 4, 5]) {
      arena.setHighwayConfig({ laneCount: count });
      for (const plainButtons of [false, true]) {
        arena.setAccessibility({ plainButtons, reducedMotion: plainButtons });
        const chart = { songTime: 1, notes: [
          { lane: count - 1, time: 1.1 }, { lane: 1, time: 1.124 },
          { lane: 1, time: 1.3, isStarPower: true }, { lane: count - 1, time: 1.3 }, { lane: 0, time: 1.3 },
          { lane: 0, time: 1.6 }, { lane: 1, time: 1.625 },
          { lane: 0, time: 1.8, hit: true }, { lane: 2, time: 1.8 },
          { lane: 0, time: 2 }, { lane: count, time: 2 },
          { lane: 0, time: 2.3 }, { lane: 0, time: 2.3 },
          { lane: 0, time: 3 }, { lane: 2, time: 3 },
        ] };
        notes.update(chart, 5, 1.7, .6, count);
        assert.equal(notes.chords, chords);
        assert.equal(chords.instanceMatrix.array, matrices);
        assert.equal(chords.geometry.getAttribute('otherEnd').array, ends);
        assert.equal(chords.count, 2);
        assert.equal(chords.material.uniforms.power.value, .6);
        assert.equal(chords.visible, true);
        assert.deepEqual(batchX(chords), [.5, 0]);
        assert.equal(matrices[0], count - 2);
        assert.equal(matrices[16], count - 1);
        assert.ok(Math.abs(matrices[14] - matrices[2] / 2 + 2.48) < 1e-6);
        assert.ok(Math.abs(matrices[14] + matrices[2] / 2 + 2) < 1e-6);
        assert.equal(ends[3], 0);
        assert.equal(ends[7], 1);
        assert.equal(notes.marks.visible, !plainButtons);
      }
    }
  }
  notes.update({ notes: [{ lane: 0, time: 0, missed: true }, { lane: 1, time: 0 }] }, 0, 1.7, 0, 3);
  assert.equal(chords.count, 1);
  assert.equal(ends[3], -1);
  notes.update({ notes: [] }, 0, 1.7, 0, 3);
  assert.equal(chords.count, 0);
  assert.equal(chords.visible, false);

  const disposed = [];
  for (const resource of [chords, chords.geometry, chords.material]) {
    resource.addEventListener('dispose', () => disposed.push(resource));
  }
  arena.dispose();
  arena.dispose();
  assert.deepEqual(disposed, [chords, chords.geometry, chords.material]);
});

test('targets, normal notes, holds, bursts, key hints and finale stripes share a centered layout', () => {
  const arena = laneFixture();
  const { highway, notes, effects } = arena;
  for (const xs of [[-1,0,1],[-1.5,-.5,.5,1.5],[-2,-1,0,1,2],[-1,0,1]]) {
    const laneCount = xs.length;
    arena.setHighwayConfig({ laneCount });
    const state = { notes: xs.map((_,lane)=>({lane,time:.4,duration:.24})), bigRockActive:true };
    highway.update(state, 1/60, 2, 1.6, 0);
    notes.update(state, 2, 1.6, 1, laneCount);
    arena.triggerBigRockHit(laneCount-1);
    const cursor = effects.burstCursor;
    arena.triggerBigRockHit(laneCount);
    assert.equal(effects.burstCursor, cursor);
    assert.equal(effects.bursts[cursor-1].plume.position.x, xs.at(-1));
    assert.equal(effects.flames[0].position.x, xs[0]);
    assert.deepEqual(batchX(notes.normal.parts[0].mesh), xs);
    assert.deepEqual(batchX(notes.ribbons), xs);
    assert.deepEqual(batchX(notes.marks), xs);
    assert.deepEqual(batchX(highway.marks), xs);
    assert.deepEqual(batchX(highway.sockets), xs);
    assert.deepEqual(batchX(highway.dishes), xs);
    assert.equal(highway.shred.material.uniforms.lanes.value, laneCount);
    assert.equal(highway.shred.scale.x * 5, laneCount);
    assert.deepEqual(highway.buttons.filter(b=>b.base.visible).map(b=>b.base.position.x),xs);
    assert.deepEqual(highway.wires.filter(w=>w.visible).map(w=>w.position.x),xs.slice(1).map(x=>x-.5));
    arena.scene.updateMatrixWorld();
    for (const [width,height] of [[1440,900],[1024,680]]) {
      arena.width=width;
      arena.camera.aspect=width/height;
      arena.camera.updateProjectionMatrix();
      const hints = arena.getLanePositions();
      assert.equal(hints.length,laneCount);
      assert.ok(Math.abs(hints[0]+hints.at(-1)-width)<.001);
      for (const [i,x] of xs.entries()) {
        const target = new THREE.Vector3(x,.252,0).project(arena.camera);
        assert.ok(Math.abs(hints[i] - (1+target.x)*width/2)<.001);
      }
    }
  }
});

test('venue changes reuse hardware, mount every moving head off the highway and simplify far rows', () => {
  const scene = new THREE.Scene();
  const rig = stage(scene, { rail:null, grille:null, star:null });
  const fans = audience(scene);
  const lights = new MovingLights(scene);
  const perform = band(scene);
  const children = scene.children.length;
  let previous = 0;
  for (const name of Object.keys(VENUES)) {
    rig.setVenue(name, null);
    fans.setVenue(name);
    perform(1,.5,1);
    assert.equal(scene.children.length,children);
    const mounts = rig.fixtures[name];
    assert.ok(mounts.length > 0 && mounts.length <= rig.deckTop.uniforms.pools.value.length);
    const floor = rig.deckTop.uniforms;
    lights.setMounts(mounts, floor);
    rig.setIllumination(.3);
    assert.equal(floor.illumination.value, .3);
    rig.setIllumination(1);
    assert.equal(lights.beam.count, mounts.length);
    for (const [i, mount] of mounts.entries()) {
      assert.ok(Math.abs(mount.x) > 3);
      lights.aimAt(i, mount.x, -26, new THREE.Color('white'), 1, 1, floor);
      assert.equal(floor.pools.value[i].x, mount.x);
    }
    lights.finish(1);
    const count = fans.sections.reduce((n,m)=>n+m.count,0);
    assert.ok(count>previous);
    previous=count;
    scene.traverseVisible((object)=>{
      if (object.isInstancedMesh) {
        assert.ok(object.count<=object.instanceMatrix.count);
        assert.ok(object.instanceMatrix.array.every(Number.isFinite));
      }
    });
  }
  const triangles = fans.sections.reduce((n,m)=>n+m.count*m.geometry.index.count/3,0);
  assert.ok(triangles < 175350, 'keep Stadium crowd below half its original 350,700 triangles');
  assert.equal(fans.phones.visible,true);
  fans.setVenue('garage');
  assert.equal(fans.phones.visible,false);
});

test('reduced motion suppresses sparks, moving arcs, fire jets and smoke with hit feedback intact', () => {
  const arena=laneFixture();
  const { effects } = arena;
  arena.setAccessibility({ reducedMotion:true, dimStage:true });
  arena.triggerStarPowerActivate();
  arena.triggerHit(0);
  arena.triggerMiss(1);
  effects.update({ bigRockActive:true, fretsHeldSustain:[true] },1/60,3,1,'pyro');
  assert.equal(effects.sparks.visible,false);
  assert.equal(effects.smoke[1].mesh.visible,false);
  assert.equal(effects.stage[0].visible,false);
  assert.equal(effects.arcs[0].visible,false);
  assert.equal(effects.flames[0].visible,false);
  assert.equal(effects.bursts[0].wave.visible,true);
  assert.equal(arena.highway.miss[1],1);
});

test('swapping kits preserves all five colors, HOPOs, stars, holds and the centered socket batches', () => {
  const arena = laneFixture();
  const { notes, highway } = arena;
  const chart = { notes: [
    ...LANE_COLORS.map((_,lane) => ({ lane, time:.4 })),
    { lane:2, time:.7, isHopo:true, duration:.3 },
    { lane:1, time:1.1, isStarPower:true },
  ] };
  const sockets = new Set();
  const starPool = notes.stars;
  for (const { id } of GEAR_NOTE_GEMS) {
    arena.setGear({noteGem:id});
    assert.equal(highway.kit,id);
    assert.equal(notes.kit,id);
    sockets.add(highway.sockets);
    for (const plainButtons of [true, false]) {
      arena.setAccessibility({plainButtons,reducedMotion:true});
      highway.update(chart,1/60,2,1.6,0);
      notes.update(chart,2,1.6,0,5);
      assert.equal(notes.normal.count,5);
      assert.equal(notes.hopo.count,1);
      assert.equal(notes.hopo.parts.at(-1).finish,'white');
      assert.equal(notes.stars,starPool);
      assert.equal(starPool.count,1);
      assert.equal(notes.ribbons.count,1);
      assert.equal(notes.marks.count,plainButtons ? 0 : 7);
      assert.equal(highway.marks.count,plainButtons ? 0 : 5);
      const mesh = notes.normal.parts.find(p => p.finish === 'gem').mesh;
      const color = new THREE.Color();
      for (let lane=0; lane<5; lane++) {
        mesh.getColorAt(lane,color);
        assert.equal(color.getHex(),LANE_COLORS[lane]);
      }
      assert.deepEqual(batchX(highway.sockets),[-2,-1,0,1,2]);
      assert.equal([...sockets].filter(o => o.visible).length,1);
      assert.equal([...notes.kits.values()].filter(k => k.group.visible).length,1);
    }
  }
  assert.equal(sockets.size,5);
  arena.setHighwayConfig({laneCount:3});
  arena.setGear({noteGem:'retired',guitar:'retired'});
  assert.equal(arena.guitar,'sunburst');
  assert.equal(notes.kit,'classic');
  assert.equal(highway.sockets,[...sockets][0]);
  assert.deepEqual(batchX(highway.sockets),[-1,0,1]);
  assert.equal(notes.kits.size,5);
});

test('ready rails pulse only above the threshold and stay steady with Reduced Motion', () => {
  const arena = laneFixture();
  const { highway } = arena;
  const glow = (charge, active, clock) => {
    highway.update({ starPowerCharge: charge, starPowerActive: active }, 1 / 60, clock, 1.6, active ? 1 : 0);
    return highway.light.uniforms.ready.value;
  };
  assert.equal(glow(.4999, false, 1), 0);
  assert.ok(glow(.5, false, 1) > 0);
  assert.notEqual(glow(.5, false, 1), glow(.5, false, 2));
  assert.equal(glow(1, true, 2), 0);
  arena.setAccessibility({ dimStage: true, reducedMotion: true });
  assert.ok(glow(.5, false, 1) > 0);
  assert.equal(glow(.5, false, 1), glow(.5, false, 2));
});
