import test from 'node:test';
import assert from 'node:assert/strict';
import { RhythmEngine } from '../src/game/RhythmEngine.js';
import { SongRound } from '../src/game/SongRound.js';

const notes = count => Array.from({ length: count }, (_, i) => ({ time: i + 1, lane: i % 3 }));
const tap = (engine, note, offset = 0) => {
  engine.queueInput(note.time + offset, 'fret', note.lane, true);
  engine.queueInput(note.time + offset + .01, 'fret', note.lane, false);
};
const solo = { name: 'Guitar SOLO', startTime: 1, endTime: 21 };

test('hit offsets are signed, calibrated seconds and reset on seek, reload and Live switch', () => {
  const seen = [];
  const r = new RhythmEngine({ onHit: () => seen.push(Math.round(r.lastHitOffset * 1000)) });
  r.configure({ calibrationMs: 40 });
  r.loadChart({ notes: notes(3) });
  assert.equal(r.getSummary().lastHitOffset, null);
  tap(r, r.notes[0], -.02);
  tap(r, r.notes[1], .04);
  tap(r, r.notes[2], .15);
  r.update(4);
  assert.deepEqual(seen, [-60, 0, 110]);
  assert.equal(r.getSummary().lastHitOffset, r.notes[2].offset);
  r.resetNotesFrom(2, true);
  assert.equal(r.getSummary().lastHitOffset, null);
  r.startLiveSession();
  r.appendLiveNotes(notes(1));
  tap(r, r.notes[0], .04);
  r.update(1.1);
  assert.equal(r.getSummary().fullCombo, true);
  r.resetLiveSongRound();
  assert.equal(r.getSummary().lastHitOffset, null);
  assert.equal(r.getSummary().fullCombo, false);
});

test('ten streak lights roll over at tier boundaries and stay lit at 4× and 8×', () => {
  const r = new RhythmEngine();
  r.loadChart({ notes: notes(33) });
  assert.equal(r.getSummary().fullCombo, false);
  for (const n of r.notes.slice(0, 31)) tap(r, n);
  for (const [count, pips, mult] of [[1,1,1],[9,9,1],[10,0,2],[19,9,2],[20,0,3],[29,9,3],[30,10,4]]) {
    r.update(count);
    const s = r.getSummary();
    assert.deepEqual([s.fullCombo, s.streakProgress, s.multiplier], [true, pips, mult]);
  }
  r.starPowerCharge = 1;
  r.onStarPowerTrigger();
  r.update(31);
  assert.equal(r.getSummary().multiplier, 8);
  assert.equal(r.getSummary().streakProgress, 10);
  r.update(32.3);
  assert.equal(r.getSummary().streakProgress, 0);
  assert.equal(r.getSummary().fullCombo, false);
  tap(r, r.notes[32]);
  r.update(33);
  assert.equal(r.getSummary().fullCombo, false);
  r.loadChart({ notes: notes(1) });
  tap(r, r.notes[0]);
  r.update(1);
  assert.equal(r.getSummary().fullCombo, true);
});

test('even an overstrum before the first note prevents Full Combo and gold', () => {
  const r = new RhythmEngine();
  r.configure({ playStyle: 'strum' });
  for (const when of [0, 31]) {
    r.loadChart({ notes: notes(30) });
    r.queueInput(when, 'strum');
    for (const n of r.notes) {
      tap(r, n);
      r.queueInput(n.time, 'strum');
    }
    r.update(30);
    assert.equal(r.getSummary().fullCombo, when === 31);
    r.update(31);
    const s = r.getSummary();
    assert.deepEqual([s.stars, s.accuracy, s.fullCombo, s.goldStars], [5, 100, false, false]);
  }
});

test('star progress reflects boosted hits without changing rating or awarding a sixth star', () => {
  const run = power => {
    const r = new RhythmEngine();
    r.loadChart({ notes: notes(40) });
    for (const n of r.notes) tap(r, n);
    assert.equal(r.getSummary().starProgress, 0);
    r.update(1);
    assert.equal(r.getSummary().starProgress, .125);
    if (power) {
      r.starPowerCharge = 1;
      r.onStarPowerTrigger();
    }
    r.update(10);
    const progress = r.getSummary().starProgress;
    assert.ok(progress > 1.25 && progress < 2);
    assert.equal(r.getSummary().goldStars, false);
    r.update(40);
    const s = r.getSummary();
    assert.deepEqual([s.starProgress, s.stars, s.goldStars], [5, 5, true]);
    return progress;
  };
  assert.ok(run(true) > run(false));
  const r = new RhythmEngine();
  r.loadChart({ notes: notes(40) });
  for (const n of r.notes) tap(r, n, .12);
  r.update(41);
  const s = r.getSummary();
  assert.deepEqual([s.starProgress, s.stars, s.fullCombo, s.goldStars], [2, 2, true, false]);
});

test('solo counts chart notes, pays 95% once, and excludes the next section', () => {
  const finished = [];
  const r = new RhythmEngine({ onSoloFinish: result => finished.push(result) });
  r.loadChart({ sections: [solo], notes: notes(21) });
  for (const n of r.notes) if (n.time !== 20) tap(r, n, -.06);
  r.update(.95);
  assert.equal(r.getSummary().soloState, null);
  r.update(10);
  assert.deepEqual(r.getSummary().soloState, { hits: 10, total: 20, percent: 50 });
  r.update(20.96);
  assert.deepEqual(r.getSummary().soloState, { hits: 19, total: 20, percent: 95 });
  const score = r.score;
  r.update(21);
  r.update(21);
  r.update(29);
  assert.equal(r.getSummary().soloState, null);
  assert.deepEqual(finished, [{ hits: 19, total: 20, bonus: 1900 }]);
  assert.equal(r.score, score + 1900);
});

test('solos handle a late last hit, skipped frames, empty sections and unranked loops', () => {
  for (const practice of [false, true]) {
    const finished = [];
    const r = new RhythmEngine({ onSoloFinish: s => finished.push(s) });
    r.configure({ isPracticeMode: practice });
    const sections = [solo, { ...solo, startTime: 22, endTime: 24 }, { ...solo, startTime: 25, endTime: 26 }];
    r.loadChart({ sections, notes: [{ time: 20.99, lane: 0 }, { time: 22, lane: 1 }] });
    tap(r, r.notes[0], .06);
    r.update(21);
    assert.equal(finished.length, 0);
    r.update(27);
    assert.deepEqual(finished, [{ hits: 1, total: 1, bonus: practice ? 0 : 100 }, { hits: 0, total: 1, bonus: 0 }]);
    if (practice) {
      r.resetNotesFrom(22, true, 21);
      r.update(22);
      assert.deepEqual(r.getSummary().soloState, { hits: 0, total: 1, percent: 0 });
      assert.equal(finished.length, 2);
      r.resetNotesFrom(1, false);
      r.update(10);
      assert.deepEqual(r.getSummary().soloState, { hits: 0, total: 1, percent: 0 });
    }
  }
});

test('back-to-back solos keep separate chord counts and allow a late boundary hit', () => {
  const bonuses = [];
  const r = new RhythmEngine({ onSoloFinish: s => bonuses.push(s.bonus) });
  r.configure({ calibrationMs: 90 });
  r.loadChart({
    sections: [solo, { name: 'Solo B', startTime: 21, endTime: 22 }],
    notes: [{ time: 20.98, lane: 0 }, { time: 21, lane: 1 }, { time: 21, lane: 2 }],
  });
  tap(r, r.notes[0], .16);
  tap(r, r.notes[1], .09);
  tap(r, r.notes[2], .09);
  r.update(21.1);
  const progress = r.getSummary().soloState;
  assert.deepEqual(progress, { hits: 2, total: 2, percent: 100 });
  assert.equal(bonuses.length, 0);
  r.update(22);
  assert.deepEqual(bonuses, [100, 200]);
});

test('a rounded solo percentage cannot earn a bonus below 95%', () => {
  const bonuses = [];
  const r = new RhythmEngine({ onSoloFinish: s => bonuses.push(s.bonus) });
  r.loadChart({ sections: [{ ...solo, endTime: 40 }], notes: notes(39) });
  for (const n of r.notes.slice(0, 37)) tap(r, n);
  r.update(39.5);
  assert.equal(r.getSummary().soloState.percent, 94);
  r.update(40);
  assert.deepEqual(bonuses, [0]);
});

test('settlement keeps Gold Stars out of practice and interrupted results', () => {
  const r = new RhythmEngine();
  r.loadChart({ notes: notes(30) });
  for (const n of r.notes) tap(r, n);
  r.update(30);
  const summary = r.getSummary();
  for (const practice of [true, false]) {
    const round = new SongRound({ type: 'local', meta: {}, practice, noteCount: 30 });
    const result = round.settle({ state: {} }, { reason: practice ? 'completed' : 'interrupted', summary });
    assert.equal(result.summary.stars, 0);
    assert.equal(result.summary.goldStars, false);
    assert.equal(result.summary.starProgress, 0);
    assert.equal(summary.goldStars, true);
  }
});
