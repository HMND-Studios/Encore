import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Soundcheck, HOLD_MS } from '../src/game/Soundcheck.js';
import { needsCalibration } from '../src/ui/Calibration.js';

test('coaching waits at the ring and counts only a continuous final hold', () => {
  const check = new Soundcheck(false, 0);
  const tap = (now, lane, pressed = true) => check.handle(now, 'fret', lane, pressed, []);
  tap(100, 0);
  assert.equal(check.lane, 0);
  assert.equal(check.time(15000), 0);
  tap(15000, 1);
  assert.equal(check.lane, 0);
  assert.equal(tap(15100, 0), 'hit');
  assert.equal(tap(16500, 1), 'hit');
  assert.equal(tap(18000, 2), 'hold');
  tap(18100, 2, false);
  assert.equal(check.update(28000), undefined);
  assert.equal(check.done, false);
  assert.equal(tap(28100, 2), 'hold');
  assert.equal(check.update(28100 + HOLD_MS), 'complete');
  assert.equal(check.done, true);
  assert.deepEqual(check.notes, []);
  assert.equal(tap(30000, 2, false), undefined);
});

test('strum training respects the current fret and a release between frames', () => {
  const check = new Soundcheck(true, 100, true);
  assert.equal(check.time(100), 0);
  const stroke = (now, frets) => check.handle(now, 'strum', null, null, frets);
  check.handle(105, 'fret', 0, true, [true]);
  assert.equal(check.lane, 0);
  assert.equal(stroke(110, [false]), undefined);
  assert.equal(stroke(115, [true]), 'hit');
  assert.equal(stroke(220, [false,true]), 'hit');
  assert.equal(stroke(500, [false,false,true]), 'hold');
  assert.equal(check.handle(1500, 'fret', 2, false, []), 'complete');
});

test('recommend calibration for sustained bias and count simultaneous notes only once', () => {
  const notes = Array.from({length: 16}, (_, time) => ({time, hit:true, offset:-.063}));
  assert.equal(needsCalibration(notes, .04), true);
  assert.equal(needsCalibration(notes.slice(0, 10).flatMap(n => [n,n,n]), .04), false);
  assert.equal(needsCalibration(notes.map((n,i)=>({...n, offset:i%2?.07:-.07})), .04), false);
  assert.equal(needsCalibration(notes.map(n=>({...n, offset:.01})), .04), false);
  assert.equal(needsCalibration(notes.map(n=>({...n, hit:false})), .04), false);
});
