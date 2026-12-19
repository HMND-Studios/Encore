import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateOffset } from '../src/ui/Calibration.js';

test('taps preserve the offset sign, ignore an outlier and snap to the slider', () => {
  assert.equal(estimateOffset([100, 101, 102, 99, 97, 231]), 100);
  assert.equal(estimateOffset([-98, -101, -102, -97, -100, -98]), -100);
  assert.equal(estimateOffset([213, 202, 204, 207, 211]), 180);
});

test('insufficient or erratic taps leave the current value alone', () => {
  assert.equal(estimateOffset([1, 3, 0, 2]), null);
  assert.equal(estimateOffset([50, 100, -100, -240, 200, -270, 20, 90]), null);
});
