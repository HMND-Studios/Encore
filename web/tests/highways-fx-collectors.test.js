import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CampaignManager, COLLECTOR_SETS, GEAR, GEAR_FLAMES, GEAR_FRETBOARDS,
  GEAR_HUD_TRIMS, scoreRules } from '../src/game/CampaignManager.js';
import { RhythmEngine } from '../src/game/RhythmEngine.js';
import { GuitarArena3D, LANE_COLORS } from '../src/scene/ArenaScene.js';
import { Highway3D } from '../src/scene/Highway3D.js';
import { NoteMeshes } from '../src/scene/NoteMeshes.js';
import { Effects3D } from '../src/scene/Effects3D.js';
import { FX_THEMES, HIGHWAY_THEMES } from '../src/scene/HighwayThemes.js';

const saved = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
});
beforeEach(() => saved.clear());

function arenaFixture() {
  const arena = new GuitarArena3D({});
  const scene = arena.scene = new THREE.Scene();
  arena.highway = new Highway3D(scene, {});
  arena.notes = new NoteMeshes(scene);
  arena.effects = new Effects3D(scene, {});
  return arena;
}

test('Expert decks cap linear luminance at 5% after lighting, with separate rails and readable markers', () => {
  const arena = arenaFixture(), { highway } = arena;
  const finishes = new Set(), inlays = new Set(), wires = new Set();
  const sockets = highway.sockets.material.color.getHex();
  for (const { id } of GEAR_FRETBOARDS) {
    arena.setGear({ fretboardSkin: id });
    assert.equal(highway.theme, HIGHWAY_THEMES[id]);
    finishes.add(highway.rails[0].edge.material.color.getHex());
    inlays.add(highway.theme.inlay);
    wires.add(highway.wires[0].material.color.getHex());
    assert.equal(highway.sockets.material.color.getHex(), sockets);
    for (const power of [0, .5, 1]) {
      highway.update({ starPowerActive: !!power, starPowerCharge: .8 }, 1/60, 2, 1.18, power);
      const [r,g,b] = highway.board.uniforms.ceiling.value.toArray();
      const maxLuminance = .2126*r + .7152*g + .0722*b;
      assert.ok(maxLuminance > 0 && maxLuminance <= .05, id);
      assert.ok(Math.max(r,g,b) < .09);
      assert.equal(highway.light.uniforms.power.value, power);
      assert.equal(!!highway.light.uniforms.ready.value, !power);
    }
  }
  assert.deepEqual([finishes.size, inlays.size, wires.size], [5,5,5]);
  arena.dispose();
});

test('replacing a finish retires each inlay geometry once and reuses rail hardware', () => {
  const arena = arenaFixture(), { highway } = arena;
  const released = new Map();
  function observe(resource) {
    released.set(resource, 0);
    resource.addEventListener('dispose', () => released.set(resource, released.get(resource) + 1));
  }
  const batch = highway.inlays;
  for (const resource of [batch, highway.studs, highway.binding, highway.railFinish, highway.light]) observe(resource);
  for (const { id } of GEAR_FRETBOARDS) {
    arena.setGear({ fretboardSkin: id });
    const geo = batch.geometry;
    observe(geo);
    arena.setGear({ fretboardSkin: id, flameTheme: 'violet' });
    assert.equal(batch.geometry, geo);
    assert.equal(released.get(geo), 0);
  }
  assert.equal(released.size, 10);
  arena.dispose();
  arena.dispose();
  for (const count of released.values()) assert.equal(count, 1);
});

test('every Whammy pattern preserves all five lane colors and Star Power cyan on a shared ribbon batch', () => {
  const arena = arenaFixture(), { notes } = arena;
  const state = { whammyAmount: .87, notes: [
    ...LANE_COLORS.map((_,lane) => ({ lane, time: 0, duration: .4, holding: true })),
    { lane: 4, time: .6, duration: .3, isStarPower: true },
  ] };
  const patterns = new Set(), color = new THREE.Color(), ribbons = notes.ribbons;
  for (const { id } of GEAR_FLAMES) {
    arena.setGear({ flameTheme: id });
    patterns.add(notes.ribbonMaterial.uniforms.pattern.value);
    for (const reducedMotion of [false, true]) {
      arena.setAccessibility({ reducedMotion, plainButtons: true });
      notes.update(state, 2, 1.18, 1, 5);
      assert.equal(notes.ribbons, ribbons);
      assert.equal(ribbons.count, 6);
      assert.equal(notes.marks.count, 0);
      assert.equal(notes.ribbonMaterial.uniforms.clock.value, reducedMotion ? 0 : 2);
      for (const [i, expected] of [...LANE_COLORS, 0x74eeff].entries()) {
        ribbons.getColorAt(i, color);
        assert.equal(color.getHex(), expected);
        assert.equal(notes.attributes.getX(i), !reducedMotion && i < 5 ? Math.fround(.87) : 0);
      }
    }
  }
  assert.equal(patterns.size, 5);
  arena.dispose();
});

test('Overdrive accents match the pack, the activation wave clears the deck and free smoke expires quietly', () => {
  const arena = arenaFixture(), { effects, highway } = arena;
  const smoke = new Set(), surge = new Set();
  for (const { id } of GEAR_FLAMES) {
    const fx = FX_THEMES[id];
    arena.setAccessibility({ reducedMotion: false });
    arena.setGear({ flameTheme: id });
    effects.activate();
    effects.miss(2);
    effects.update({}, .01, 1, 1);
    const puff = effects.smoke[2].mesh;
    const light = highway.light.uniforms;
    assert.equal(effects.flameColor.getHex(), fx.hit);
    assert.equal(light.pattern.value, fx.pattern);
    assert.equal(light.surge.value.getHex(), fx.surge);
    assert.equal(effects.arcs[0].material.uniforms.tint.value.getHex(), fx.surge);
    assert.equal(effects.stage[0].material.uniforms.tint.value.getHex(), fx.surge);
    surge.add(effects.surge.material.color.getHex());
    const { position, color } = effects.surge.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      if (color.getW(i) > 0) assert.ok(Math.abs(position.getX(i) * effects.surge.scale.x) > 2.5);
    }
    assert.ok(puff.visible && puff.scale.y < .7);
    assert.ok(puff.material.uniforms.power.value < .5);
    assert.equal(puff.material.blending, THREE.NormalBlending);
    smoke.add(puff.material.uniforms.tint.value.getHex());
    effects.miss(2);
    effects.update({}, .24, 1.24, 1);
    assert.equal(puff.visible, false);
    arena.setAccessibility({ reducedMotion: true });
    effects.miss(2);
    effects.activate();
    effects.update({}, .01, 2, 1);
    assert.ok(!puff.visible && !effects.surge.visible && !effects.sparks.visible);
  }
  assert.equal(smoke.size, 5);
  assert.equal(surge.size, 5);
  assert.ok(!Object.hasOwn(GEAR, 'smoke'));
  arena.dispose();
});

test('trim is charged once and relaunch restores valid purchases, balances and legacy seals', () => {
  saved.set('encore_campaign_v1', JSON.stringify({
    cash: 1100, ownedGuitars: ['molten_obsidian'], ownedFretboards: ['obsidian'], equippedFretboard: 'obsidian',
    ownedFlames: ['crimson'], equippedFlame: 'crimson', equippedSeal: 'titanium',
    ownedHudTrims: ['retired'], equippedHudTrim: 'platinum',
  }));
  const campaign = new CampaignManager();
  assert.equal(campaign.state.equippedSeal, null);
  assert.deepEqual(campaign.collectorSeals.map(s => s.id), ['molten']);
  assert.equal(campaign.equippedGear.hudTrim, 'gunmetal');
  assert.equal(campaign.buyOrEquip('hudTrim', 'platinum').ok, false);
  assert.equal(campaign.buyOrEquip('hudTrim', 'racing').ok, true);
  assert.equal(campaign.buyOrEquip('hudTrim', 'gunmetal').ok, true);
  assert.equal(campaign.buyOrEquip('hudTrim', 'racing').ok, true);
  assert.ok(campaign.equipSeal('molten'));
  const loaded = new CampaignManager();
  assert.equal(loaded.state.cash, 0);
  assert.equal(loaded.state.equippedSeal, 'molten');
  assert.equal(loaded.equippedGear.fretboardSkin, 'obsidian');
  assert.equal(loaded.equippedGear.flameTheme, 'crimson');
  assert.equal(loaded.equippedGear.hudTrim, 'racing');
  assert.deepEqual(loaded.state.ownedHudTrims, ['gunmetal','racing']);
  assert.deepEqual(GEAR_HUD_TRIMS.map(item => item.cost), [0,500,1100,2000]);
});

test('every set unlocks once on ownership, independently of what is worn or how much cash remains', () => {
  const campaign = new CampaignManager();
  for (let i = 0; i < 5; i++) campaign.state.completedGigs[i] = { stars: 5 };
  for (const [index, set] of COLLECTOR_SETS.entries()) {
    for (const [kind,id] of Object.entries(set.pieces)) {
      assert.equal(campaign.equipSeal(set.id), false);
      const catalog = GEAR[kind].catalog;
      campaign.state.cash = catalog.find(item => item.id === id).cost;
      assert.ok(campaign.buyOrEquip(kind,id).ok);
      assert.ok(campaign.buyOrEquip(kind,catalog[0].id).ok);
    }
    assert.ok(campaign.equipSeal(set.id));
    assert.ok(campaign.equipSeal(set.id));
    assert.equal(campaign.state.cash, 0);
    assert.equal(new CampaignManager().collectorSeals.length, index + 1);
  }
  assert.ok(campaign.equipSeal(null));
  assert.equal(new CampaignManager().state.equippedSeal, null);
});

test('same Expert replay pays identical score, stars, cash and Overdrive across full cosmetic sets', () => {
  function replay(set) {
    saved.clear();
    const campaign = new CampaignManager();
    campaign.state.cash = 15000;
    for (let i = 0; i < 5; i++) campaign.state.completedGigs[i] = { stars: 5 };
    if (set) {
      for (const [kind,id] of Object.entries(set.pieces)) assert.ok(campaign.buyOrEquip(kind,id).ok);
      assert.ok(campaign.equipSeal(set.id));
    }
    const rules = { difficulty: 'expert', playStyle: 'tap', ...campaign.equippedGear, seal: campaign.state.equippedSeal };
    const engine = new RhythmEngine();
    engine.configure(rules);
    engine.loadChart({ notes: Array.from({length: 50}, (_,i) => ({
      time: i * .2 + 1, lane: i % 5, isStarPower: i < 3 || (i > 6 && i < 10),
    })) });
    for (const n of engine.notes) {
      engine.queueInput(n.time, 'fret', n.lane, true);
      engine.queueInput(n.time + .04, 'fret', n.lane, false);
    }
    engine.queueInput(7.1, 'starPower');
    engine.update(11);
    const summary = engine.getSummary();
    assert.equal(summary.multiplier, 8);
    const reward = campaign.recordGigResult({gigId: 'test', tier: 4, difficulty: 'hard'}, summary, 'expert');
    assert.ok(summary.score && reward.newStars && reward.cashEarned);
    return { summary, reward, rules: scoreRules(rules) };
  }
  const standard = replay();
  for (const set of COLLECTOR_SETS) assert.deepEqual(replay(set), standard);
});

test('60 and 120 Hz updates reuse the same draw batches and end on the same Expert frame', () => {
  const frames = [];
  for (const hz of [60, 120]) {
    const arena = arenaFixture(), { notes, highway, effects } = arena;
    arena.setGear({ fretboardSkin: 'obsidian', flameTheme: 'plasma' });
    const state = { starPowerActive: true, whammyAmount: .9, fretsHeldSustain: [false,true],
      notes: [{ lane: 1, time: 0, duration: 2, holding: true, hit: true },
        { lane: 0, time: 1.1 }, { lane: 4, time: 1.1 }, { lane: 2, time: 1.25, isStarPower: true }] };
    const batch = notes.ribbons, marks = highway.inlays.instanceMatrix, pool = effects.sparks.geometry;
    effects.activate();
    effects.miss(3);
    for (let i = 1; i <= hz; i++) {
      state.songTime = i / hz;
      highway.update(state, 1/hz, state.songTime, 1.18, 1);
      notes.update(state, state.songTime, 1.18, 1, 5);
      effects.update(state, 1/hz, state.songTime, 1);
      assert.equal(notes.ribbons, batch);
      assert.equal(highway.inlays.instanceMatrix, marks);
      assert.equal(effects.sparks.geometry, pool);
    }
    frames.push([marks.array, batch.instanceMatrix.array, notes.chords.count, notes.stars.count,
      effects.surge.visible, effects.smoke[3].mesh.visible, notes.ribbonMaterial.uniforms.clock.value]);
    arena.dispose();
  }
  assert.deepEqual(frames[0], frames[1]);
});
