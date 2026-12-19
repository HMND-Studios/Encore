import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioClock } from '../src/game/AudioClock.js';
import { RhythmEngine, liveDelaySeconds } from '../src/game/RhythmEngine.js';
import { InputManager } from '../src/game/InputManager.js';
import { ShowCoach } from '../src/ui/FirstShow.js';
import { hardestSection, rehearsalSection, sectionAt } from '../src/game/Sections.js';

const saved = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, value),
} });

const note = (time, lane, duration = 0) => ({ time, lane, duration });
const key = (code, timeStamp) => ({ code, timeStamp, preventDefault() {}, stopPropagation() {} });

function replay(playStyle, hz, stallMs, calibrationMs = 0) {
  const clock = new AudioClock();
  clock.sample({ songTime: 0, hostTime: 570, isPlaying: true }, 500);
  const judgments = [];
  const rhythm = new RhythmEngine({ onHit: (lane, judgment) => judgments.push(judgment) });
  rhythm.configure({ difficulty: 'expert', playStyle, calibrationMs });
  rhythm.loadChart({ notes: [note(1, 0, 1), note(2.2, 1), note(2.5, 2), note(3, 0)] });
  const input = new InputManager({
    nativeTime: (host) => clock.nativeTime(host, 3500 + stallMs),
    onFretChange: (lane, down, ms) => rhythm.queueInput(clock.at(ms), 'fret', lane, down),
    onStrum: (ms) => rhythm.queueInput(clock.at(ms), 'strum'),
  });
  const events = [];
  for (const [start, end, lane, pad] of [[1000, 2000, 0, false], [2245, 2250, 1, true], [2420, 2460, 2, false]]) {
    const action = (time, strum, down) => {
      const ms = time + calibrationMs;
      events.push([ms, () => {
        if (pad) input.handleNativeControllerEvent({
          type: 'button', button: strum ? 'X' : 'L1', deviceId: 'one', pressed: down, hostTime: 570 + ms / 1000,
        });
        else input[down ? '_onKeyDown' : '_onKeyUp'](key(strum ? 'Space' : ['KeyA', 'KeyS', 'KeyD'][lane], 500 + ms));
      }]);
    };
    action(start, false, true);
    if (playStyle === 'strum') action(start, true, true);
    action(end, false, false);
  }
  const frames = [];
  for (let ms = 0; ms < 3450; ms += 1000 / hz) {
    if (Math.abs(ms - 1000 - calibrationMs) > stallMs) frames.push(ms);
  }
  frames.push(3500);
  for (const ms of frames) {
    while (events.length && events[0][0] <= ms) events.shift()[1]();
    rhythm.update(clock.at(500 + ms));
  }
  const { score, missed, maxStreak } = rhythm.getSummary();
  return { judgments, score, missed, maxStreak };
}

for (const style of ['tap', 'strum']) {
  test(`${style} uses source timestamps even when a frame spans both sides of the Expert window`, () => {
    for (const hz of [30, 60, 120]) {
      for (const stall of [0, 16, 33, 70, 100, 200]) {
        for (const calibration of [-100, 0, 100]) {
          assert.deepEqual(replay(style, hz, stall, calibration), {
            judgments: ['perfect', 'great', 'good'], score: 140 + 75 + 50, missed: 1, maxStreak: 3,
          });
        }
      }
    }
  });
}

test('seek, rate and pause changes invalidate the old audio timeline', () => {
  const clock = new AudioClock();
  clock.sample({ songTime: 1, isPlaying: true, hostTime: 600 }, 100);
  clock.sample({ songTime: 1.1, isPlaying: true, hostTime: 600.1 }, 400);
  assert.equal(clock.at(400), 1.3);
  assert.equal(clock.at(clock.nativeTime(600.25, 500)), 1.25);
  clock.reset(1.3, 0, 400);
  assert.equal(clock.at(5000), 1.3);
  clock.reset(25, 0.5, 5000);
  assert.equal(clock.at(4500), null);
  assert.equal(clock.sample({ songTime: 2, isPlaying: true, hostTime: 603 }, 5500), false);
  assert.equal(clock.at(5500), 25.25);
  clock.reset(25.25, 1, 5500);
  assert.equal(clock.at(6500), 26.25);
});

test('the Exact Sync clock preserves the silent lead-in', () => {
  const clock = new AudioClock();
  clock.reset(-2.5, 1, 500);
  clock.sample({ songTime: -2.4, isPlaying: true, hostTime: 600 }, 600);
  assert.equal(clock.at(1000), -2);
  assert.equal(clock.at(3000), 0);
});

test('holds pay 140 points at every refresh rate and whammy only sends changes', () => {
  for (const hz of [30, 60, 120]) {
    const amounts = [];
    const r = new RhythmEngine({ onWhammyAudio: (amount) => amounts.push(amount) });
    r.loadChart({ notes: [note(1, 0, 1)] });
    r.queueInput(1, 'fret', 0, true);
    r.queueInput(1.1, 'whammy', 0.88);
    r.queueInput(2, 'fret', 0, false);
    for (let frame = 0; frame <= 3 * hz; frame++) r.update(frame / hz);
    assert.equal(r.score, 140);
    assert.deepEqual(amounts, [0.88, 0]);
  }
});

test('a practice seek drops pending inputs and skips lead-in notes without penalties', () => {
  const r = new RhythmEngine();
  r.loadChart({ notes: [note(3, 0), note(4.95, 0), note(5, 0, 1)] });
  r.queueInput(5, 'fret', 0, true);
  r.resetNotesFrom(5, true, 4);
  r.update(5);
  assert.equal(r.score, 0);
  assert.equal(r.missedCount, 0);
  r.queueInput(5, 'fret', 0, true);
  r.update(5.5);
  assert.equal(r.score, 120);
  r.clearInputs();
  r.update(6);
  assert.equal(r.score, 120);
});

test('only the complete finale chord pays the bonus, inactive lanes never bank points', () => {
  for (const playStyle of ['tap', 'strum']) {
    const r = new RhythmEngine();
    r.configure({ difficulty: 'easy', playStyle });
    r.loadChart({ notes: [note(3, 0), note(3, 2)], bigRockEnding: { startTime: 1, endTime: 2, finishNoteTime: 3 } });
    r.queueInput(1, 'fret', 4, true);
    r.queueInput(1.1, 'fret', 0, true);
    r.queueInput(1.2, 'fret', 0, false);
    r.queueInput(3, 'fret', 0, true);
    r.queueInput(3, 'strum');
    r.update(3);
    assert.equal(r.breBankedScore, 240);
    assert.equal(r.breAwarded, false);
    r.queueInput(3.01, 'fret', 2, true);
    r.queueInput(3.01, 'strum');
    r.update(3.1);
    assert.equal(r.breAwarded, true);
    assert.equal(r.score, 440);
  }
});

test('15 minutes of sparse Live audio prune independent beat and note histories', () => {
  const r = new RhythmEngine();
  r.startLiveSession();
  for (let beat = 0; beat < 1800; beat++) {
    if (beat % 90 === 0) r.appendLiveNotes([note(beat / 2, 0)]);
    r.appendLiveBeatLines([{ time: beat / 2 }]);
    r.update(beat / 2);
  }
  assert.equal(r.notes.length, 0);
  assert.equal(r.beatLines.length, 6);
  assert.equal(r.missedCount, 20);
});

test('Live honors No-Fail and uses the displayed delay even if the heat later changes', () => {
  for (const noFail of [true, false]) {
    const r = new RhythmEngine();
    const settings = { difficulty: 'expert', noFail, exactSync: true, speedMultiplier: 1.1, dynamicIntensity: true };
    r.configure(settings);
    r.startLiveSession();
    assert.equal(liveDelaySeconds(settings), r.lookaheadSeconds + 0.24);
    r.appendLiveNotes(Array.from({ length: 10 }, (_, i) => note(i, 0)));
    r.update(12);
    assert.equal(r.failed, !noFail);
  }
  assert.equal(liveDelaySeconds({ exactSync: false }), 0);
});

test('section timing ranks rough phrases, groups chord cues and finds the new fret', () => {
  const sections = [{ name: 'Intro', startTime: 0, endTime: 8 }, { name: 'Verse', startTime: 8, endTime: 15 }];
  const notes = [note(2, 0), note(8, 0), note(8, 3), note(9, 2), note(10, 1)];
  const played = notes.map((n, i) => ({ ...n, hit: i < 4, missed: i === 4, offset: i === 1 ? 0.07 : i === 3 ? -0.05 : 0 }));
  assert.deepEqual(hardestSection(sections, played), {
    ...sections[1], missed: 1, hits: 3, early: 1, late: 1, cues: 3, peakRate: 1, maxChord: 2,
  });
  assert.equal(sectionAt(sections, 8), sections[1]);
  assert.equal(rehearsalSection(notes, 15).startTime, 6);
});

const hopo = (time, lane) => ({ ...note(time, lane), isHopo: true });

function strumChain(notes, calibrationMs = 0, callbacks) {
  const r = new RhythmEngine(callbacks);
  r.configure({ playStyle: 'strum', difficulty: 'expert', calibrationMs });
  r.loadChart({ notes: [note(.5, 0), ...notes] });
  r.queueInput(.5 + calibrationMs / 1000, 'fret', 0, true);
  r.queueInput(.5 + calibrationMs / 1000, 'strum');
  return r;
}

test('pre-held hammer-ons arrive exactly on the calibrated beat, with lower anchors allowed', () => {
  for (const calibration of [-80, 0, 75]) {
    const r = strumChain([hopo(1, 2)], calibration);
    const arrival = 1 + calibration / 1000;
    r.queueInput(arrival - .18, 'fret', 2, true);
    r.update(arrival - .001);
    assert.equal(r.score, 100);
    assert.equal(r.notes[1].hit, false);
    r.update(arrival);
    assert.equal(r.notes[1].offset, 0);
    assert.equal(r.streak, 2);
    assert.equal(r.perfectCount, 2);
    r.update(2);
    assert.equal(r.score, 200);
  }
});

test('one long frame and 60/120 Hz replay agree on anchors, pull-offs and miss deadlines', () => {
  for (const hz of [0, 60, 120]) {
    const judgments = [];
    const r = strumChain([hopo(1, 3), hopo(1.18, 1), note(1.35, 2), hopo(1.55, 1)], 50, {
      onHit: (lane, judgment) => judgments.push([lane, judgment]),
      onMiss: lane => judgments.push([lane, 'miss']),
    });
    // Delivery order differs from the hardware timestamps. The top fret
    // survives the first arrival and lifts 45 ms before the second.
    r.queueInput(1.185, 'fret', 3, false);
    r.queueInput(.8, 'fret', 3, true);
    r.queueInput(.7, 'fret', 1, true);
    for (let f = 1; f <= 2 * hz; f++) r.update(f / hz);
    r.update(2);
    assert.deepEqual(judgments, [[0,'perfect'], [3,'perfect'], [1,'great'], [2,'miss'], [1,'miss']]);
    assert.equal(r.notes[1].offset, 0);
    assert.ok(Math.abs(r.notes[2].offset + .045) < 1e-9);
    assert.equal(r.score, 275);
    assert.equal(r.streak, 0);
  }
});

test('only exposing the highest held HOPO can pull off, and clearing inputs cannot play', () => {
  for (const release of [3, 4, 0, null]) {
    const r = strumChain([hopo(1, 1)]);
    r.queueInput(.7, 'fret', 3, true);
    r.queueInput(.93, 'fret', 1, true); // blocked by fret 3
    r.update(.94);
    assert.equal(r.streak, 1);
    if (release === null) r.clearInputs();
    else r.queueInput(.96, 'fret', release, false);
    r.update(1.2);
    assert.equal(r.notes[1].hit, release === 3);
    assert.equal(r.score, release === 3 ? 175 : 100);
  }
});

test('a broken chain needs a strum, and an on-beat strum on a held HOPO scores once', () => {
  for (const broken of [true, false]) {
    const r = strumChain([hopo(1, 2), hopo(1.2, 0)]);
    r.queueInput(.7, 'fret', 2, true);
    r.queueInput(broken ? .8 : 1, 'strum');
    r.queueInput(1.16, 'fret', 2, false);
    r.update(1.2);
    assert.equal(r.overstrums, Number(broken));
    assert.equal(r.streak, broken ? 0 : 3);
    if (broken) {
      assert.equal(r.notes[2].hit, false);
      r.queueInput(1.21, 'strum');
      r.update(1.25);
      assert.equal(r.streak, 1);
    }
  }
});

test('an anchor before an unresolved note expires changes the sustain multiplier at arrival only', () => {
  const r = strumChain([note(.8, 0, 1), note(.94, 3), hopo(1, 2)]);
  r.update(.6);
  r.streak = 8;
  r.queueInput(.8, 'strum');
  r.queueInput(.85, 'fret', 2, true);
  r.update(1.8);
  assert.equal(r.notes[3].offset, 0);
  assert.equal(r.maxStreak, 10);
  assert.equal(r.score, 100 + 100 + 200 + 42); // doubled from 1.00 until 1.05
  assert.equal(r.missedCount, 1);
});

test('empty taps break the streak with a lane miss and half drain only on Medium+ outside Practice', () => {
  for (const difficulty of ['easy', 'medium', 'hard', 'expert']) {
    for (const isPracticeMode of [true, false]) {
      const misses = [];
      const r = new RhythmEngine({ onMiss: lane => misses.push(lane) });
      r.configure({ difficulty, isPracticeMode });
      r.loadChart({ notes: [note(1, 0), note(2, 1)] });
      r.queueInput(1, 'fret', 0, true);
      r.update(1.1);
      const rock = r.rockMeter;
      r.queueInput(1.5, 'fret', 2, true);
      r.queueInput(1.52, 'fret', 2, false);
      r.update(1.6);
      const penalized = !isPracticeMode && difficulty !== 'easy';
      assert.equal(r.streak, penalized ? 0 : 1);
      assert.equal(r.missedCount, Number(penalized));
      assert.deepEqual(misses, penalized ? [2] : []);
      assert.equal(r.stemActive, !penalized);
      assert.equal(r.rockMeter, rock - (penalized ? r.profile.missDrain / 2 : 0));
      assert.equal(r.notes[1].missed, false);
    }
  }
});

test('Tap forgives a nearby bounce or rolled chord, without granting repeated empty sweeps', () => {
  const r = new RhythmEngine();
  r.configure({ difficulty: 'expert' });
  r.loadChart({ notes: [note(1, 0), note(2, 0), note(2.024, 2), note(2.024, 4)] });
  for (const [time, lane] of [[1,0], [1.13,0], [1.90,1], [1.95,0], [2.04,2], [2.10,4]]) {
    r.queueInput(time, 'fret', lane, true);
    r.queueInput(time + .01, 'fret', lane, false);
  }
  r.update(2.11);
  assert.equal(r.streak, 4);
  assert.equal(r.missedCount, 0);
  for (const lane of [3,1,0]) r.queueInput(2.12, 'fret', lane, true);
  r.update(2.13);
  assert.equal(r.streak, 0);
  assert.equal(r.missedCount, 2);
  assert.equal(r.score, 100 + 75 + 100 + 50);
});

test('first-use coaching follows the actual chord, sustain and readiness, then survives a reload', () => {
  saved.clear();
  const input = new InputManager();
  input.bindings.keyboard.whammy = ['KeyJ'];
  input.bindings.keyboard.starPower = ['Space'];
  const shown = [];
  const hud = { showHints: true, showBanner: (text, kind) => shown.push([text, kind]) };
  let coach = new ShowCoach(input, hud);
  const r = new RhythmEngine({ onStarPowerReady: () => coach.starPowerReady(r) });
  const chord = [note(2, 0), note(2.024, 3)];
  const sustain = [{ ...note(2, 1, 1), isStarPower: true }];
  coach.approach(r, chord, 0); // outside the visible highway
  coach.approach(r, [note(2, 0), note(2.025, 2)], 1);
  coach.approach(r, [note(2, 0, 1), { ...note(3, 1), isStarPower: true }], 1);
  coach.approach(r, [{ ...chord[0], hit: true }, chord[1]], 1);
  assert.deepEqual(shown, []);
  for (let i = 0; i < 2; i++) {
    coach.approach(r, chord, 1);
    coach.approach(r, sustain, 1);
    r.loadChart({ notes: sustain });
    r.starPowerCharge = .35;
    r.queueInput(2, 'fret', 1, true);
    r.queueInput(2, 'whammy', 1);
    r.update(3);
    assert.ok(r.starPowerCharge > .5);
    coach = new ShowCoach(input, hud);
  }
  assert.deepEqual(shown, [
    ['Tap the linked frets together', 'coach'],
    ['Use J on blue trails for bonus Star Power', 'coach'],
    ['Press SPACE for 2× Overdrive', 'coach'],
    ['STAR POWER READY!', 'starpower'],
  ]);
});

test('Practice, hidden hints and occupied banners do not consume coaching opportunities', () => {
  saved.clear();
  const messages = [];
  const hud = { showHints: false, showBanner(text, kind) { if (kind === 'coach') messages.push(text); } };
  const input = new InputManager();
  input.lastInputKind = 'gamepad';
  const coach = new ShowCoach(input, hud);
  const r = new RhythmEngine();
  const chord = [note(1, 0), note(1, 2)];
  const sustain = [{ ...note(1, 2, .6), isStarPower: true }];
  for (const enabled of [false, true]) {
    hud.showHints = enabled;
    r.configure({ playStyle: 'strum', isPracticeMode: enabled });
    coach.approach(r, chord, 0);
    coach.approach(r, sustain, 0);
    coach.starPowerReady(r);
  }
  r.configure({ difficulty: 'easy', isPracticeMode: false });
  coach.approach(r, chord, 0);
  r.configure({ difficulty: 'medium' });
  hud.bannerVisible = true;
  coach.approach(r, chord, 0);
  assert.equal(saved.size, 0);
  hud.bannerVisible = false;
  for (let i = 0; i < 2; i++) {
    coach.approach(r, chord, 0);
    coach.approach(r, sustain, 0);
    coach.starPowerReady(r);
  }
  assert.deepEqual(messages, [
    'Hold the linked frets and strum once',
    'Use the right stick on blue trails for bonus Star Power',
    'Press Y for 2× Overdrive',
  ]);
});
