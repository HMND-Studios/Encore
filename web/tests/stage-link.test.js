import test from 'node:test';
import assert from 'node:assert/strict';
import { RhythmEngine } from '../src/game/RhythmEngine.js';
import { StageLinkCoopEngine } from '../src/game/StageLinkCoopEngine.js';
import { StageLink, stageTemplate } from '../src/ui/StageLink.js';
import { menuTemplate } from '../src/ui/MenuTemplate.js';

function show(slot = 'playerTwo', playStyle = 'tap') {
  const p = new RhythmEngine();
  p.configure({ difficulty: 'hard', playStyle });
  p.loadChart({ notes: [{ time: 1, lane: 1, duration: 1 }, { time: 3, lane: 3 }] });
  const link = new StageLinkCoopEngine(p);
  link.assign(slot, 'River');
  link.begin();
  const play = (time, kind, lane, pressed, whammy) => link.input({ slot, kind, lane, pressed, whammy }, time);
  const advance = time => { p.update(time); link.update(time); };
  return { p, q: link.second, link, play, advance };
}

test('simultaneous P1 keyboard and P2 taps use separate note, hold, rock and score state', () => {
  const { p, q, play, advance } = show();
  assert.notEqual(p.notes[0], q.notes[0]);
  p.queueInput(1, 'fret', 1, true);
  play(1, 'tapFret', 1, true);
  play(1.1, 'whammy', null, null, .7);
  play(1.4, 'tapFret', 1, false);
  advance(1.5);
  assert.equal(p.score, 120);
  assert.equal(q.score, 116);
  assert.equal(p.whammyAmount, 0);
  assert.equal(q.whammyAmount, .7);
  assert.equal(p.fretsHeldSustain[1], true);
  assert.equal(q.fretsHeldSustain[1], false);
  play(3, 'tapFret', 3, true);
  advance(3.5);
  assert.ok(q.score > p.score && q.rockMeter > p.rockMeter);
});

test('releasing either P1 source preserves the other held fret, sustain and stick', () => {
  for (const phoneFirst of [true, false]) {
    const { p, link, play, advance } = show('playerOne');
    p.queueInput(1, 'fret', 1, true);
    p.queueInput(1, 'whammy', .3);
    play(1, 'tapFret', 1, true);
    play(1, 'whammy', null, null, .9);
    advance(1.1);
    if (phoneFirst) link.release();
    else {
      p.queueInput(1.2, 'fret', 1, false);
      p.queueInput(1.2, 'whammy', 0);
    }
    advance(1.3);
    assert.equal(p.whammyAmount, phoneFirst ? .3 : .9);
    assert.ok(p.fretsPressed[1] && p.fretsHeldSustain[1]);
    assert.equal(p.score, 112);
  }
});

test('phone strum needs a bar stroke even on a tap chart, tap mode hits a strum chart', () => {
  for (const slot of ['playerOne', 'playerTwo']) {
    const { link, play, advance } = show(slot);
    play(.95, 'fret', 1, true);
    advance(.99);
    assert.equal(link.player.score, 0);
    play(1, 'strum', null, true);
    advance(1);
    assert.equal(link.player.score, 100);
    const tap = show(slot, 'strum');
    tap.play(1, 'tapFret', 1, true);
    tap.advance(1);
    assert.equal(tap.link.player.score, 100);
  }
});

test('disconnect clears remote holds, queued edges and whammy without clearing P1', () => {
  const { p, q, play, advance, link } = show();
  p.queueInput(1, 'fret', 1, true);
  play(1, 'tapFret', 1, true);
  play(1, 'whammy', null, null, .9);
  play(3, 'tapFret', 3, true);
  advance(1);
  link.assign(null);
  assert.deepEqual(q.pendingInput, []);
  assert.equal(q.whammyAmount, 0);
  assert.equal(q.fretsPressed.some(Boolean), false);
  assert.ok(p.fretsPressed[1]);
  link.assign('playerTwo', 'River');
  link.join('River');
  assert.equal(link.second.score, 100);
});

test('switching to P1 rejects stale P2 packets and resets co-op for a new song', () => {
  const { link, p, q, play, advance } = show();
  play(1, 'tapFret', 1, true);
  advance(1);
  link.assign('playerOne');
  assert.equal(play(3, 'tapFret', 3, true), false);
  advance(3);
  assert.equal(p.score, 0);
  assert.equal(q.fretsPressed[1], false);
  link.begin();
  assert.equal(link.second, null);
  assert.equal(link.played, false);
});

test('Band Overdrive raises combined hits to 8× within 1.5 seconds only, preserving both solo totals', () => {
  for (const gap of [1.5, 1.501]) {
    const { p, q, link, play, advance } = show();
    p.starPowerCharge = q.starPowerCharge = 1;
    p.queueInput(.5, 'starPower');
    play(.5 + gap, 'starPower');
    p.queueInput(3, 'fret', 3, true);
    play(3, 'tapFret', 3, true);
    advance(3);
    assert.equal(link.overdrive, gap === 1.5);
    assert.equal(link.bandScore, gap === 1.5 ? 1600 : 400);
    assert.equal(p.score, 200);
    assert.equal(q.score, 200);
    advance(15);
    assert.equal(link.overdrive, false);
  }
});

test('bridge sends the assigned player status at most once per 100 ms', () => {
  const { p, link, play, advance } = show();
  const ui = Object.create(StageLink.prototype);
  const sent = [];
  Object.assign(ui, { hosting: true, engine: link, lastSent: -Infinity,
    game: { rhythm: p, mode: 'playing', currentTrackMeta: { title: 'Alley' } },
    $: () => ({ classList: { toggle() {} } }), draw() {}, send(command, data) { sent.push(data); } });
  ui.tick(0);
  play(1, 'tapFret', 1, true);
  advance(1);
  ui.tick(92);
  ui.tick(100);
  ui.tick(220);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].slot, 'playerTwo');
  assert.equal(sent[1].score, 100);
  assert.equal(sent[1].songTitle, 'Alley');
});

test('Hub and Settings reach Stage Link with a separate band summary and compact neck', () => {
  for (const id of ['stageHub', 'stageSettings', 'stageSummary']) assert.ok(menuTemplate.includes('id="' + id + '"'));
  for (const id of ['stageSlot', 'stageCode', 'stageDisconnect', 'stageLoss', 'stageNeck']) {
    assert.ok(stageTemplate.includes('id="' + id + '"'));
  }
});

test('P2 can pause and resume the phone without pausing or releasing P1', () => {
  const { link, p, q, play, advance } = show();
  p.queueInput(1, 'fret', 1, true);
  play(1, 'tapFret', 1, true);
  advance(1);
  link.togglePause();
  assert.ok(p.fretsPressed[1] && !q.fretsPressed[1]);
  assert.equal(play(1.1, 'tapFret', 1, true), false);
  advance(2);
  assert.equal(p.score, 140);
  assert.equal(q.score, 100);
  link.togglePause();
  assert.equal(q.songTime, p.songTime);
});

test('8× applies only to the overlapping portion of a sustain across a stalled frame', () => {
  const { link, p, q, play, advance } = show();
  p.starPowerCharge = q.starPowerCharge = .5;
  p.queueInput(.5, 'starPower');
  p.queueInput(1, 'fret', 1, true);
  play(1.5, 'starPower');
  advance(8);
  assert.equal(p.score, 280);
  assert.equal(link.bandScore, 280 + .5 * 40 * 6);
});

test('Practice rewind clears both power intervals, even when retaining pass scores', () => {
  for (const resetStats of [false, true]) {
    const { link, p, q, play, advance } = show();
    p.starPowerCharge = q.starPowerCharge = 1;
    p.queueInput(.5, 'starPower');
    play(.5, 'starPower');
    advance(.75);
    assert.equal(link.overdrive, true);
    link.resetNotesFrom(0, resetStats, 0);
    for (const player of [p, q]) {
      assert.equal(player.starPowerActive, false);
      assert.equal(player.powerStarted, -Infinity);
      assert.equal(player.powerEnded, -Infinity);
    }
    p.starPowerCharge = 1;
    p.queueInput(.5, 'starPower');
    p.queueInput(1, 'fret', 1, true);
    advance(1);
    assert.equal(link.bonus, 0);
    assert.equal(link.overdrive, false);
    p.resetLiveSongRound();
    assert.deepEqual([p.starPowerActive, p.powerStarted, p.powerEnded], [false, -Infinity, -Infinity]);
  }
});

test('P2 cannot take P1 during a show, host reassignment clears partial band credit', () => {
  const { link, p, q, play, advance } = show();
  play(1, 'tapFret', 1, true);
  advance(1);
  for (const mode of ['playing', 'paused', 'resuming', 'loading']) {
    assert.equal(link.assign('playerOne', 'River', { mode, hostApproved: false }), false);
    assert.equal(link.player, q);
  }
  assert.equal(link.assign('playerOne', 'River', { mode: 'playing', hostApproved: true }), true);
  assert.equal(link.player, p);
  assert.equal(link.played, false);
  assert.equal(link.second, null);
  assert.equal(link.bandScore, p.score);
});

test('co-op lifecycle keeps both note queues aligned and labels interrupted results', () => {
  const { link, p, q, play, advance } = show();
  link.appendLiveNotes([{ time: 7, lane: 1 }]);
  link.ignoreNotesBefore(2);
  p.queueInput(3, 'fret', 3, true);
  play(3, 'tapFret', 3, true);
  advance(3);
  link.clearInputs();
  for (const player of [p, q]) {
    assert.equal(player.notes.at(-1).time, 7);
    assert.equal(player.notes[0].hit, true);
    assert.ok(!player.fretsPressed.some(Boolean));
  }
  link.assign(null);
  const labels = {};
  StageLink.prototype.results.call({ engine: link, $: id => labels[id] ??= {} });
  assert.match(labels.stageTwo.textContent, /Partial/);
  assert.ok(!labels.stageSummary.hidden);
});

function stageUI(engine, mode) {
  const elements = {};
  const game = { rhythm: engine.primary, mode, clock: { startMs: 0, nativeTime: () => 1000, at: ms => ms / 1000 } };
  return Object.assign(Object.create(StageLink.prototype), {
    game, engine, panel: { open: false }, hosting: true, lastSent: -Infinity,
    $: id => elements[id] ??= { classList: { toggle() {} } },
    draw() {}, send(command, data) { if (command === 'status') this.status = data; },
  });
}

test('clock offset restores a perfect hit and status integers survive the native decoder', () => {
  const { link, q, advance } = show();
  const ui = stageUI(link, 'playing');
  ui.game.clock.nativeTime = t => { assert.equal(t, 7); return 1075; };
  ui.receive({ type: 'input', receivedAt: 7, hostTime: 6.925,
    input: { slot: 'playerTwo', kind: 'tapFret', lane: 1, pressed: true } });
  advance(1.075);
  assert.equal(q.perfectCount, 1);
  Object.assign(q, { score: 99.8, streak: 2.1, multiplier: 1.7 });
  ui.tick(100);
  assert.deepEqual([ui.status.score, ui.status.streak, ui.status.multiplier], [100, 2, 2]);
});

test('countdown connections and slot changes attach a scoring P2 and show the HUD on resume', () => {
  for (const type of ['connected', 'slot']) {
    const { link, advance } = show('playerOne');
    const ui = stageUI(link, 'resuming');
    if (type === 'connected') link.assign(null);
    ui.receive({ type, slot: 'playerTwo', name: 'River' });
    assert.ok(link.second);
    ui.tick(0);
    assert.equal(ui.$('stageWing').hidden, true);
    ui.game.mode = 'playing';
    ui.tick(10);
    assert.equal(ui.$('stageWing').hidden, false);
    ui.receive({ type: 'input', input: { slot: 'playerTwo', kind: 'tapFret', lane: 1, pressed: true } });
    advance(1);
    ui.tick(120);
    assert.equal(ui.status.score, 100);
    assert.equal(ui.$('stagePoints').textContent, '100');
  }
});

test('entry to play reconciles an unattached P2 without resetting an attached player', () => {
  const { link } = show('playerOne');
  const ui = stageUI(link, 'loading');
  ui.receive({ type: 'connected', slot: 'playerTwo', name: 'River' });
  ui.game.mode = 'playing';
  ui.tick(0);
  assert.ok(link.second);
  const player = link.second;
  ui.tick(100);
  assert.equal(link.second, player);
});

test('mid-show +180 ms calibration gives both players the same perfect judgment', () => {
  const { link, p, q, play, advance } = show();
  advance(.5);
  link.applySettings({ calibrationMs: 180, noFail: false });
  p.queueInput(1.18, 'fret', 1, true);
  play(1.18, 'tapFret', 1, true);
  advance(1.18);
  assert.deepEqual([p.score, q.score], [100, 100]);
  assert.deepEqual([p.perfectCount, q.perfectCount], [1, 1]);
  assert.equal(q.noFail, true);
});

test('P2 power drains through skipped playback without scoring skipped notes or misses', () => {
  for (const disconnect of [false, true]) {
    const { link, q, play, advance } = show();
    const ui = stageUI(link, 'playing');
    q.starPowerCharge = .5;
    play(0, 'starPower');
    advance(.5);
    assert.equal(q.starPowerActive, true);
    if (disconnect) ui.receive({ type: 'lost' });
    else link.togglePause();
    advance(11.5);
    if (disconnect) {
      ui.receive({ type: 'connected', slot: 'playerTwo', name: 'River' });
    } else link.togglePause();
    assert.equal(link.second, q);
    assert.equal(q.starPowerActive, false);
    assert.equal(q.starPowerCharge, 0);
    assert.equal(q.multiplier, 1);
    assert.equal(q.powerEnded, 5.75);
    assert.equal(q.score, 0);
    assert.ok(q.notes.every(n => !n.missed));
  }
});

test('a short P2 break preserves only the remaining Star Power and reports who can resume', () => {
  const { link, q, play, advance } = show();
  const ui = stageUI(link, 'playing');
  q.starPowerCharge = .5;
  play(0, 'starPower');
  advance(.5);
  link.togglePause();
  ui.tick(0);
  assert.equal(ui.status.state, 'paused');
  assert.equal(ui.status.playerPaused, true);
  ui.game.mode = 'paused';
  ui.tick(20);
  assert.equal(ui.status.state, 'paused');
  assert.equal(ui.status.playerPaused, false);
  ui.game.mode = 'playing';
  advance(2.3);
  link.togglePause();
  assert.ok(Math.abs(q.starPowerCharge - .3) < 1e-9);
  assert.equal(q.starPowerActive, true);
});
