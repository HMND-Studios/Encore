import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import * as THREE from 'three';
import {
  CampaignManager, GEAR, GEAR_STAGE_RIGS, GEAR_FINALES, GEAR_EMBLEMS, GEAR_TICKET_FOILS,
  sanitizeBandName, scoreRules,
} from '../src/game/CampaignManager.js';
import { RhythmEngine } from '../src/game/RhythmEngine.js';
import { SongRound } from '../src/game/SongRound.js';
import { readChallenge, sampleTicket, ticketWithPace } from '../src/game/ConcertTicket.js';
import { crc32, embedChallenge, extractChallenge } from '../src/game/TicketPNG.js';
import { GuitarArena3D } from '../src/scene/ArenaScene.js';
import { stage } from '../src/scene/Backline.js';
import { StageFinale } from '../src/scene/StageFinale.js';
import { ShowCamera } from '../src/scene/Show.js';

const saved = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
});
beforeEach(() => saved.clear());

const categories = { stageRig: GEAR_STAGE_RIGS, finaleKit: GEAR_FINALES, emblem: GEAR_EMBLEMS, ticketFoil: GEAR_TICKET_FOILS };
const summary = { score: 9800, perfect: 15, good: 0, great: 0, accuracy: 100, maxStreak: 15, stars: 5 };
const meta = { sourceType: 'demo', trackKey: 'demo-midnight-alley' };
const gig = { gigId: 'gig-garage-opener', tier: 1, difficulty: 'easy', venueId: 'garage' };
const result = { reason: 'completed', time: 60, difficulty: 'hard', instrument: 'bass', summary };
function earnStars(campaign) {
  for (let i = 0; i < 3; i++) campaign.state.completedGigs['show' + i] = { stars: 5 };
}

test('stars grant access, cash buys once and every stage and ticket choice survives relaunch', () => {
  for (const [kind, items] of Object.entries(categories)) {
    saved.clear();
    const c = new CampaignManager();
    assert.equal(c.equippedGear[kind], items[0].id);
    assert.equal(c.buyOrEquip(kind, items[1].id).ok, false);
    c.state.cash = 30000;
    assert.equal(c.buyOrEquip(kind, items.at(-1).id).ok, false);
    assert.equal(c.state.cash, 30000);
    earnStars(c);
    for (const item of items.slice(1)) {
      const balance = c.state.cash;
      assert.ok(c.buyOrEquip(kind, item.id).ok);
      c.buyOrEquip(kind, items[0].id);
      c.buyOrEquip(kind, item.id);
      const loaded = new CampaignManager();
      assert.equal(loaded.state.cash, balance - item.cost);
      assert.equal(loaded.equippedGear[kind], item.id);
      assert.equal(loaded.state[GEAR[kind].owned].filter(id => id === item.id).length, 1);
    }
  }
});

test('old profiles retain balance, gear and overall mastery without inventing a part', () => {
  saved.set('encore_campaign_v1', JSON.stringify({
    cash: 2870, ownedGuitars: ['crimson_v'], equippedGuitar: 'crimson_v',
    completedGigs: { [gig.gigId]: { mastery: 'expert', stars: 4 } },
    equippedStageRig: 'titanium', ownedEmblems: ['retired'], equippedTicketFoil: 'bad',
    bandName: ['unsafe'], encoreSet: [{ id: 'bogus', pay: -10 }],
  }));
  const c = new CampaignManager();
  assert.equal(c.state.cash, 2870);
  assert.equal(c.equippedGear.guitar, 'crimson_v');
  assert.equal(c.equippedGear.stageRig, 'tweed');
  assert.equal(c.equippedGear.ticketFoil, 'classic');
  assert.deepEqual(c.state.ownedEmblems, ['star']);
  assert.equal(c.state.bandName, '');
  assert.deepEqual(c.state.encoreSet, []);
  c.recordGigResult(gig, summary, 'easy', 'drums');
  const record = new CampaignManager().state.completedGigs[gig.gigId];
  assert.equal(record.mastery, 'expert');
  assert.deepEqual(record.masteryByInstrument, { drums: 'easy' });
});

test('band names normalize printable text, omit controls and never enter a challenge', () => {
  const c = new CampaignManager();
  assert.equal(sanitizeBandName('  Ro\u0301ck\t &  <Roll>\u202e\x00⚡ '), 'Róck & Roll');
  assert.equal(sanitizeBandName(' \t\n'), '');
  c.setBandName('Midnight Starlight Society');
  assert.equal(new CampaignManager().state.bandName, 'Midnight Starlight Socie');
  const sample = sampleTicket(c.equippedGear, 'arena');
  assert.ok(sample.text.includes(c.state.bandName));
  assert.equal(readChallenge(sample.text).code, sampleTicket({}, 'arena').code);
  assert.equal(sampleTicket({ ticketFoil: '../bad' }, 'arena').ticketFoil, 'classic');
});

test('Tour mastery is per instrument and only ranked gigs advance a three-show set', () => {
  const c = new CampaignManager();
  for (const [instrument, difficulty] of [['guitar','expert'], ['guitar','easy'], ['drums','easy'], ['bass','hard'], ['full','medium']]) {
    new SongRound({ type: 'local', meta, gig }).settle(c, { ...result, instrument, difficulty });
  }
  const before = new CampaignManager().state;
  assert.deepEqual(before.completedGigs[gig.gigId].masteryByInstrument,
    { guitar: 'expert', drums: 'easy', bass: 'hard', full: 'medium' });
  assert.equal(before.encoreSet.length, 1);
  const second = { ...gig, gigId: 'show-two' };
  new SongRound({ type: 'local', meta, gig: second, practice: true }).settle(c, result);
  new SongRound({ type: 'local', meta, gig: second }).settle(c, { ...result, reason: 'cancelled' });
  new SongRound({ type: 'local', meta }).settle(c, result);
  const changed = new SongRound({ type: 'local', meta, gig: second });
  changed.markRulesChanged();
  changed.settle(c, result);
  assert.deepEqual(c.state.encoreSet, before.encoreSet);
  assert.deepEqual(c.state.completedGigs[second.gigId].masteryByInstrument, {});
});

test('an Expert replay has identical hit windows, judgments, Overdrive multiplier and score in every preset', () => {
  function replay(gear) {
    const rhythm = new RhythmEngine();
    rhythm.configure({ difficulty: 'expert', playStyle: 'tap', ...gear });
    const notes = Array.from({ length: 48 }, (_, i) => ({ time: .25 + i * .2, duration: 0, lane: i % 5 }));
    rhythm.loadChart({ notes });
    for (const [index, note] of notes.entries()) {
      if (index === 35) {
        rhythm.starPowerCharge = 1;
        rhythm.onStarPowerTrigger();
      }
      const at = note.time + (index % 3) * .035;
      rhythm.queueInput(at, 'fret', note.lane, true);
      rhythm.queueInput(at + .05, 'fret', note.lane, false);
      rhythm.update(at + .06);
    }
    const { score, multiplier, perfect, great, good } = rhythm.getSummary();
    return { score, multiplier, perfect, great, good, windows: rhythm.profile };
  }
  const baseline = replay({});
  assert.ok(baseline.score > 0 && baseline.multiplier === 8);
  for (const [kind, items] of Object.entries(categories)) {
    for (const item of items) assert.deepEqual(replay({ [kind]: item.id }), baseline);
  }
});

test('the cumulative Encore bonus settles once, independent of gear, score rules or retries', () => {
  function tour(dressed) {
    saved.clear();
    const c = new CampaignManager();
    earnStars(c);
    c.state.cash = 25000;
    if (dressed) {
      for (const [kind, items] of Object.entries(categories)) c.buyOrEquip(kind, items.at(-1).id);
      c.setBandName('Midnight');
    }
    const start = c.state.cash;
    let show;
    for (let i = 1; i <= 3; i++) {
      show = new SongRound({ type: 'local', meta, gig: { ...gig, gigId: 'ranked' + i } });
      const settled = show.settle(c, result);
      assert.equal(settled.extras.setBonus, i === 3 ? Math.round(3 * 1118 * .25) : 0);
      assert.equal(show.settle(c, result), settled);
    }
    const loaded = new CampaignManager();
    assert.deepEqual(loaded.state.encoreSet, []);
    assert.equal(loaded.state.cash - start, 3 * 1118 + Math.round(3 * 1118 * .25));
    assert.deepEqual(scoreRules({ ...result, ...c.equippedGear }), scoreRules(result));
    const { extras } = show.result;
    assert.equal(extras.ticket.emblem, c.equippedGear.emblem);
    assert.equal(extras.ticket.ticketFoil, c.equippedGear.ticketFoil);
    return [extras.ticket.code, extras.rules, show.result.summary, loaded.state.cash - start, loaded.getTotalStars()];
  }
  assert.deepEqual(tour(false), tour(true));
});

test('a granted collector stamp appears on tickets without replacing the purchased emblem', () => {
  const c = new CampaignManager();
  const seal = { id: 'molten', mark: '◆', name: 'Molten Obsidian', color: '#ff7841' };
  c.state.equippedSeal = seal.id;
  assert.equal(c.equippedGear.seal, undefined);
  Object.defineProperty(c, 'collectorSeals', { value: [seal] });
  const ticket = sampleTicket(c.equippedGear, 'arena');
  assert.equal(ticket.seal, seal);
  assert.equal(ticket.emblem, 'star');
  assert.equal(c.state.cash, 0);
});

test('rig swaps reuse the stage batches and one active finale fits the original venue draw budget', () => {
  const arena = new GuitarArena3D({});
  const scene = arena.scene = new THREE.Scene();
  const rig = arena.stage = stage(scene, { rail: null, grille: null, star: null });
  const cue = arena.stageFinale = new StageFinale(scene);
  const resources = new Set();
  scene.traverse(o => {
    if (o.isInstancedMesh) resources.add(o);
    if (o.geometry) resources.add(o.geometry);
    if (o.material) resources.add(o.material);
  });
  const budget = { garage: 30, club: 28, theater: 28, arena: 29, stadium: 28 };
  for (const [venue, calls] of Object.entries(budget)) {
    rig.setVenue(venue, null);
    for (const item of GEAR_STAGE_RIGS) {
      arena.setGear({ stageRig: item.id });
      cue.trigger();
      cue.update(.25, false, false, false);
      let count = 0;
      scene.traverseVisible(o => {
        if (!o.isMesh) return;
        assert.ok(resources.has(o.geometry) && resources.has(o.material));
        if (o.instanceColor) assert.ok(o.instanceColor.array.every(Number.isFinite));
        count++;
      });
      assert.equal(count, calls, venue + ' ' + item.id);
    }
  }
  let disposed = 0;
  for (const resource of resources) resource.addEventListener('dispose', () => disposed++);
  arena.dispose();
  arena.dispose();
  assert.equal(disposed, resources.size);
});

test('all five stage cues share a pool, pause in the shop and stop in Reduced Motion gameplay', () => {
  const scene = new THREE.Scene();
  const cue = new StageFinale(scene);
  const pool = cue.mesh;
  for (const item of GEAR_FINALES) {
    cue.equip(item.id);
    cue.trigger();
    cue.update(.2, false, false, false);
    assert.ok(pool.visible && pool.count <= pool.instanceMatrix.count);
    cue.update(2, false, false, false);
    assert.ok(!pool.visible);
    cue.update(.1, true, true, false);
    const age = cue.age;
    cue.update(.3, true, true, false);
    assert.ok(pool.visible && cue.age === age);
    cue.update(.1, false, true, false);
    assert.ok(!pool.visible);
    cue.trigger();
    cue.update(.1, true, false, true);
    assert.ok(!pool.visible);
  }
  assert.deepEqual(scene.children, [pool]);
});

test('stage focus releases the lens and restores lane registration before the first note', () => {
  const camera = new THREE.PerspectiveCamera(46, 1.6, .08, 155);
  const show = new ShowCamera();
  const frame = focus => show.update(camera, !!focus, 0, .04, false, 'stadium', focus);
  frame(null);
  const projection = camera.projectionMatrix.clone();
  const position = camera.position.clone();
  for (const kind of ['stageRig', 'emblem', 'finaleKit']) {
    frame(kind);
    assert.ok(camera.position.z < 0 && camera.filmOffset < 0);
    frame(null);
    assert.deepEqual(camera.position, position);
    assert.deepEqual(camera.projectionMatrix, projection);
  }
});

function chunk(name, payload) {
  const bytes = Buffer.concat([Buffer.alloc(4), Buffer.from(name), payload, Buffer.alloc(4)]);
  bytes.writeUInt32BE(payload.length);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

test('Astra masters are byte-identical and each ticket carries the same pace through PNG tEXt', () => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1440);
  header.writeUInt32BE(800, 4);
  header[8] = 8;
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc(800 * 1441))), chunk('IEND', Buffer.alloc(0))]);
  const points = Array.from({ length: 15 }, (_, i) => 1000 * (i + 1));
  for (const { id } of GEAR_TICKET_FOILS) {
    if (id !== 'classic') {
      const file = 'ticket-foil-' + id + '.jpg';
      assert.deepEqual(readFileSync('web/public/assets/' + file), readFileSync('docs/concepts/astra-ui/' + file));
    }
    const ticket = ticketWithPace(sampleTicket({ ticketFoil: id, bandName: 'Moon', emblem: 'crown' }, 'stadium'), points);
    const code = extractChallenge(embedChallenge(png, ticket.challengeCode));
    assert.deepEqual(readChallenge(code).checkpoints, points);
    assert.equal(ticket.ticketFoil, id);
    assert.ok(ticket.text.length <= 512 && ticket.text.includes('Moon'));
  }
});
