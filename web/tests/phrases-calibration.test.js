import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from 'three';
import { RhythmEngine } from '../src/game/RhythmEngine.js';
import { SessionTransport } from '../src/game/SessionTransport.js';
import { ShowAudio } from '../src/game/ShowAudio.js';
import { InputManager } from '../src/game/InputManager.js';
import { CampaignManager, GEAR_NOTE_GEMS } from '../src/game/CampaignManager.js';
import { NoteMeshes } from '../src/scene/NoteMeshes.js';
import { Calibration, estimateOffset } from '../src/ui/Calibration.js';

globalThis.document = new EventTarget();
globalThis.window = new EventTarget();
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
} });

const note = (time, lane = 0, isStarPower = true) => ({ time, lane, isStarPower });
function tap(r, n) {
  r.queueInput(n.time, 'fret', n.lane, true);
  r.queueInput(n.time + .03, 'fret', n.lane, false);
}

test('whole phrases pay once at the final fret, cap at full charge and announce readiness once', () => {
  for (const hz of [1, 60, 120]) {
    const bursts = [];
    let ready = 0;
    const r = new RhythmEngine({ onPhraseComplete: value => bursts.push(value), onStarPowerReady: () => ready++ });
    const notes = [note(1), note(2), note(2, 2), note(3, 1, false), note(4), note(5, 1, false), note(6)];
    r.loadChart({ notes });
    for (const n of notes) tap(r, n);
    r.update(1.99);
    assert.equal(r.starPowerCharge, 0);
    for (let frame = 2 * hz; frame <= 5 * hz; frame++) r.update(frame / hz);
    assert.equal(r.starPowerCharge, .5);
    assert.equal(r.notes[0].phrase.state, 'completed');
    r.starPowerCharge = .875;
    r.update(7);
    r.update(8);
    assert.equal(ready, 1);
    assert.equal(r.starPowerCharge, 1);
    assert.deepEqual(bursts, [.25, .25, .125]);
    assert.equal(notes[0].phrase, undefined);
  }
});

test('all five kits immediately clear star heads, chord links and trails on a missed phrase', () => {
  const mesh = new NoteMeshes(new Scene());
  for (const { id } of GEAR_NOTE_GEMS) {
    mesh.setKit(id);
    const r = new RhythmEngine();
    r.loadChart({ notes: [note(1), { ...note(1.6, 2), duration: .3 }, note(1.6, 3)] });
    const draw = () => mesh.update({ notes: r.getVisibleNotes(), songTime: r.songTime }, 0, 1.65, 0, 4);
    r.update(.9);
    draw();
    assert.equal(mesh.stars.count, 3);
    assert.equal(mesh.chordEnds.array[3], 1);
    const ribbon = mesh.ribbons.instanceColor.array.slice(0, 3);
    r.update(1.2);
    draw();
    assert.equal(r.notes[2].phrase.state, 'broken');
    assert.equal(mesh.stars.count, 0);
    assert.equal(mesh.chordEnds.array[3], 0);
    assert.notDeepEqual(mesh.ribbons.instanceColor.array.slice(0, 3), ribbon);
    tap(r, r.notes[1]);
    tap(r, r.notes[2]);
    r.update(2);
    assert.equal(r.starPowerCharge, 0);
  }
});

test('overstrums and penalized taps break only the current run, including a wrong opening fret', () => {
  for (const playStyle of ['tap', 'strum']) {
    for (const errorTime of [1, 1.5]) {
      const r = new RhythmEngine();
      r.configure({ playStyle });
      r.loadChart({ notes: [note(1), note(2), note(3, 0, false), note(4)] });
      tap(r, note(errorTime, 2));
      for (const n of r.notes) tap(r, n);
      if (playStyle === 'strum') {
        r.queueInput(errorTime, 'strum');
        for (const n of r.notes) r.queueInput(n.time + .01, 'strum');
      }
      r.update(5);
      assert.equal(r.notes[0].phrase.state, 'broken');
      assert.equal(r.notes[3].phrase.state, 'completed');
      assert.equal(r.starPowerCharge, .25);
    }
  }
});

test('Live batches cannot pay partial phrases, including resume skips and a split closing chord', () => {
  const r = new RhythmEngine();
  r.startLiveSession();
  r.appendLiveNotes([note(1)]);
  tap(r, note(1));
  r.update(1.2);
  assert.equal(r.starPowerCharge, 0);
  r.appendLiveNotes([note(2), { ...note(2, 1), endsPhrase: true }]);
  tap(r, note(2));
  tap(r, note(2, 1));
  r.update(2.1);
  assert.equal(r.starPowerCharge, .25);
  r.appendLiveNotes([note(3, 0, false), note(4)]);
  r.ignoreNotesBefore(4.1);
  r.appendLiveNotes([note(5), note(6, 1, false)]);
  tap(r, note(5));
  r.update(5.2);
  assert.equal(r.starPowerCharge, .25);
  r.resetLiveSongRound();
  r.appendLiveNotes([note(7), note(8, 1, false)]);
  tap(r, note(7));
  r.update(7.1);
  assert.equal(r.starPowerCharge, .25);
});

test('practice seeks cannot collect partial runs and Big Rock finish chords never pay', () => {
  const r = new RhythmEngine();
  r.loadChart({ notes: [note(1), note(2), note(5), note(5, 1)],
    bigRockEnding: { startTime: 3, endTime: 4, finishNoteTime: 5 } });
  assert.equal(r.notes[2].isStarPower, false);
  r.resetNotesFrom(1.5, true);
  for (const n of r.notes.slice(1)) tap(r, n);
  r.update(6);
  assert.equal(r.starPowerCharge, 0);
  r.resetNotesFrom(0, true);
  for (const n of r.notes) tap(r, n);
  r.update(6);
  assert.equal(r.starPowerCharge, .25);
});

test('only a streak of at least ten sounds a break, even on a missed chord', () => {
  const broken = [];
  const r = new RhythmEngine({ onStreakBreak: streak => broken.push(streak) });
  const notes = Array.from({ length: 21 }, (_, i) => note(i + 1, 0, false));
  r.loadChart({ notes: [...notes, note(21, 1, false)] });
  for (const n of notes) if (![10, 21].includes(n.time)) tap(r, n);
  r.update(22);
  assert.deepEqual(broken, [10]);
});

test('three distinct local cues respect mute and Live silence', () => {
  const pitches = [];
  const audio = Object.create(ShowAudio.prototype);
  audio.tone = pitch => pitches.push(pitch);
  audio.volume = 0;
  const play = () => { audio.phraseComplete(); audio.starPowerReady(); audio.streakBreak(); };
  play();
  audio.volume = 1;
  audio.silent = true;
  play();
  assert.deepEqual(pitches, []);
  audio.open = () => true;
  audio.silent = false;
  play();
  assert.deepEqual(pitches, [76, 83, 88, 64, 76, 52, 40]);
});

test('local preview debounce cancels selection, tab, blur, mute and launch without touching streams', t => {
  const calls = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const audio = new ShowAudio({ isNative: true, fire: (action, data) => calls.push([action, data?.trackId]) });
  audio.setVolume(1);
  const local = id => ({ id, sourceType: 'local' });
  audio.select(local('old'));
  audio.select(local('new'));
  t.mock.timers.tick(400);
  window.dispatchEvent(new Event('blur'));
  audio.select(local('cancelled'));
  audio.select({ id: 'stream', sourceType: 'apple_music' });
  t.mock.timers.tick(400);
  audio.setEnabled(false);
  audio.select(local('off'));
  t.mock.timers.tick(400);
  audio.setEnabled(true);
  audio.select(local('next'));
  t.mock.timers.tick(400);
  audio.begin('live', 'garage');
  assert.deepEqual(calls, [['previewLocalTrack', 'new'], ['stopLocalPreview', undefined],
    ['previewLocalTrack', 'next'], ['stopLocalPreview', undefined]]);
});

test('calibration measures remapped frets, Space, Enter and gamepad timestamps, then restores input', async () => {
  const nodes = {};
  const root = { querySelector: id => nodes[id] ??= {
    addEventListener() {}, classList: { add() {} }, animate() { return { cancel() {} }; },
  } };
  let normal = 0, stops = 0;
  const input = new InputManager({
    onCalibrationInput: (...args) => cal.input(...args),
    nativeTime: ms => ms, onMenuGamepadButton: () => ++normal,
  });
  input.bindings.keyboard.lanes[0] = ['KeyZ'];
  const cal = new Calibration(root, {
    startNative: async () => 1000, stopNative: () => stops++, lanes: () => input.bindings.keyboard.lanes,
  });
  await cal.start();
  const key = (code, timeStamp) => input._onKeyDown({ code, timeStamp, target: { tagName: 'BUTTON' }, preventDefault() {} });
  const pad = hostTime => input.handleNativeControllerEvent({ type: 'button', button: 'B', pressed: true, hostTime });
  key('Space', 1000);
  key('KeyZ', 1600);
  assert.equal(cal.samples.size, 0);
  key('KeyZ', 2235);
  key('Space', 2255);
  key('Space', 2837);
  key('Enter', 3436);
  pad(4035);
  pad(4637);
  pad(5420);
  assert.equal(normal, 0);
  assert.equal(cal.samples.size, 6);
  assert.equal(estimateOffset([...cal.samples.values()]), 35);
  assert.equal(estimateOffset([-120, -115, 0, 100, 105]), null);
  assert.equal(estimateOffset([-211, -221, -214, -218, -217]), -180);
  cal.stop();
  pad(6000);
  assert.equal(stops, 1);
  assert.equal(normal, 1);
});

test('WebAudio fallback schedules ten beats, honors mute and uses only the ring under Reduced Motion', async t => {
  const starts = [], animations = [];
  let closed = false;
  globalThis.AudioContext = class {
    currentTime = 4;
    async resume() {}
    async close() { closed = true; }
    createGain() {
      return { connect() {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } };
    }
    createOscillator() {
      return { frequency: {}, connect: node => node, start: time => starts.push(time), stop() {} };
    }
  };
  t.after(() => { delete globalThis.AudioContext; });
  const root = { querySelector: id => ({
    addEventListener() {}, classList: { add() {} },
    animate() { animations.push(id); return { cancel() {} }; },
  }) };
  const cal = new Calibration(root, {
    startNative: async () => { throw new Error('Unavailable'); },
    volume: () => 0, still: () => true,
  });
  await cal.start();
  assert.equal(cal.output.gain.value, 0);
  cal.setVolume(.7);
  assert.equal(cal.output.gain.value, .7);
  assert.deepEqual(animations, ['#calRing']);
  assert.equal(starts.length, 10);
  assert.equal(starts[0], 4.6);
  assert.ok(Math.abs(starts.at(-1) - 10) < .001);
  window.dispatchEvent(new Event('blur'));
  assert.ok(closed);
  assert.equal(cal.input('keyboard', 'Enter'), false);
});

test('a late calibration response after closing Settings cannot restart a stopped track', async () => {
  let resolve;
  const root = { querySelector: () => ({ addEventListener() {}, classList: { add() {} } }) };
  const cal = new Calibration(root, { startNative: () => new Promise(done => { resolve = done; }) });
  const starting = cal.start();
  cal.stop();
  resolve(1000);
  await starting;
  assert.equal(cal.samples, null);
  assert.equal(cal.running, null);
});

test('count-in is optional for songs and never added to practice', async () => {
  const request = [];
  const bridge = { call: async (_, config) => { request.push(config); return { track: {}, notes: [] }; } };
  for (const params of [{}, { localCountIn: true }, { practice: true, localCountIn: true }]) {
    await new SessionTransport(bridge, 'local', params).start();
  }
  assert.deepEqual(request.map(x => x.localCountIn), [false, true, false]);
});

test('local library sorts without mutating order, saves favorites, and forgets references without erasing records', () => {
  const c = new CampaignManager();
  const songs = [
    { id: 'house', sourceType: 'demo', bpm: 110, shredRating: 9 },
    { id: 'new', sourceType: 'local', bpm: 125, shredRating: 5, album: 'Festival' },
    { id: 'old', sourceType: 'local', bpm: 160, shredRating: 7 },
  ];
  c.setTourLibrary('Mac Library', [songs[2]]);
  c.recordSongHighScore({ trackKey: 'old', sourceType: 'local', summary: { score: 3000, stars: 4 } });
  const ids = () => c.localSongs(songs, {}).map(t => t.id);
  assert.deepEqual(ids(), ['new', 'old', 'house']);
  c.setLocalSort('BPM');
  assert.deepEqual(ids(), ['old', 'new', 'house']);
  c.setLocalSort('Shred');
  assert.deepEqual(ids(), ['house', 'old', 'new']);
  c.setLocalSort('Stars');
  assert.deepEqual(ids(), ['old', 'house', 'new']);
  assert.deepEqual(c.localSongs(songs, {}, 'festival'), [songs[1]]);
  c.toggleLocalFavorite('old');
  const restored = new CampaignManager();
  assert.equal(restored.state.localSort, 'Stars');
  assert.deepEqual(restored.localSongs(songs, {}, '', true), [songs[2]]);
  restored.forgetLocalTrack(songs[2]);
  assert.deepEqual(restored.state.localFavorites, []);
  assert.deepEqual(restored.state.customTourTracks, []);
  assert.equal(restored.getHighScore('old', {}).score, 3000);
  assert.deepEqual(songs.map(t => t.id), ['house', 'new', 'old']);
});
