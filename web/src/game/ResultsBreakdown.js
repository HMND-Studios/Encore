// Only judged notes contribute. A failed show can still rehearse a later,
// unplayed section, without reporting it as a string of misses.
export function sectionAccuracy(sections, notes, fromTime = -Infinity) {
  const rows = [];
  for (const section of sections) {
    let hits = 0, total = 0, playable = false;
    for (const note of notes) {
      if (note.time >= section.endTime) break;
      if (note.time < section.startTime) continue;
      playable = true;
      // Seeking in Riff Repeater flags earlier notes as hit to skip them.
      if (note.time < fromTime) continue;
      if (note.hit) hits++;
      if (note.hit || note.missed) total++;
    }
    if (!playable) continue;
    const accuracy = total ? hits * 100 / total : 0;
    const tier = accuracy >= 95 ? 'high' : accuracy >= 85 ? 'mid' : 'low';
    rows.push({ section, hits, total, accuracy, tier });
  }
  return rows;
}

export function hitTiming(notes, { good = .132, perfect = .046 } = {}) {
  const offsets = notes.filter(n => n.hit && Number.isFinite(n.offset)).map(n => n.offset).sort((a, b) => a - b);
  const count = offsets.length;
  const bins = Array(25).fill(0);
  const centerRadius = Math.round(perfect / good * 12);
  let sum = 0, early = 0, late = 0;
  for (const offset of offsets) {
    sum += offset;
    if (offset < -perfect) early++;
    if (offset > perfect) late++;
    // A hit just outside the Perfect window must not round into a green bar.
    const distance = Math.round(Math.abs(offset) / good * 12);
    const bin = Math.abs(offset) <= perfect ? distance : Math.max(distance, centerRadius + 1);
    bins[12 + Math.sign(offset) * Math.min(12, bin)]++;
  }
  const middle = Math.floor(count / 2);
  return {
    bins, count, early, onBeat: count - early - late, late,
    centerRadius,
    meanMs: count ? Math.round(sum * 1000 / count) : null,
    medianMs: count ? Math.round((offsets[middle] + offsets[(count - 1) >> 1]) * 500) : null,
  };
}

// The final point is the ticket score, including any ending and solo bonuses.
// The other 15 are exact scores at ceil(k * noteCount / 16) resolved frets.
export const PACE_INTERVALS = 16;

export class PaceRecorder {
  constructor(notes) {
    this.notes = notes;
    this.index = 0;
    this.points = [];
  }

  // Called on hit/miss, including across dropped frames. Stray taps can emit
  // misses without resolving a note, and frets can be played out of order.
  record(score) {
    while (this.index < this.notes.length) {
      const note = this.notes[this.index];
      if (!note.hit && !note.missed) break;
      this.index++;
      while (this.points.length < PACE_INTERVALS - 1 &&
        this.index * PACE_INTERVALS >= (this.points.length + 1) * this.notes.length) {
        this.points.push(score);
      }
    }
  }
}

// Build once per launch. Group simultaneous frets and interpolate toward the
// next cue over at most 220 ms, holding still through long rests.
export function ghostPace(notes, { score, checkpoints }) {
  const cues = [];
  const n = notes.length;
  const points = checkpoints && [0, ...checkpoints, score];
  for (let count = 1; count <= n; count++) {
    const time = notes[count - 1].time;
    if (time === notes[count]?.time) continue;
    let target = score * count / n;
    if (points && count < n) {
      const i = Math.floor(count * PACE_INTERVALS / n);
      const left = Math.ceil(i * n / PACE_INTERVALS);
      const right = Math.ceil((i + 1) * n / PACE_INTERVALS);
      target = points[i] + (points[i + 1] - points[i]) * (count - left) / (right - left);
    }
    cues.push({ time, target });
  }
  return time => {
    if (!cues.length || time < cues[0].time) return 0;
    if (time >= cues.at(-1).time) return score;
    let lo = 0, hi = cues.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].time <= time) lo = mid + 1;
      else hi = mid;
    }
    const prev = cues[lo - 1], next = cues[lo];
    const start = Math.max(prev.time, next.time - .22);
    const progress = Math.max(0, (time - start) / (next.time - start));
    return Math.round(prev.target + (next.target - prev.target) * progress);
  };
}
