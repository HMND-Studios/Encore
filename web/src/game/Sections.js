export const PRACTICE_RATES = [.5, .7, .85, 1, 1.15];

export function stepPracticeRate(rate, direction) {
  // Native playbackRate is a Float, including on the first sample after a loop.
  const index = PRACTICE_RATES.findIndex(r => Math.abs(r - rate) < .001);
  return PRACTICE_RATES[index + direction] ?? rate;
}

export function masteryRate(rate, accuracy, loopOn, stepUp) {
  if (!loopOn || !stepUp || rate >= 1 || !(accuracy >= 90)) return rate;
  return Math.min(1, stepPracticeRate(rate, 1));
}

// Compare against the first fret of a chord. Allow for subtraction rounding
// when chart timestamps land exactly 24 ms apart.
export function sameChord(a, b) {
  return Math.abs(a - b) <= 0.024 + 1e-9;
}

export function sectionAt(sections, time) {
  return sections.find((s) => s.startTime <= time && time < s.endTime);
}

// Count by chart time, even if a player hits across a section boundary.
// Index once per chart/seek so the render loop never scans the note list.
export class SoloTracker {
  constructor(sections, notes, fromTime = 0) {
    this.solos = [];
    this.byNote = new Map();
    this.next = 0;
    for (const { name, startTime, endTime } of sections) {
      if (!/solo/i.test(name) || endTime <= fromTime) continue;
      const solo = { startTime, endTime, hits: 0, total: 0 };
      for (const note of notes) {
        if (note.time >= endTime) break;
        if (note.time < startTime || note.time < fromTime) continue;
        this.byNote.set(note, solo);
        solo.total++;
        solo.lastNoteTime = note.time;
      }
      if (solo.total) {
        solo.progress = { hits: 0, total: solo.total, percent: 0 };
        this.solos.push(solo);
      }
    }
  }

  hit(note) {
    const solo = this.byNote.get(note);
    if (!solo) return;
    const { total } = solo;
    const hits = ++solo.hits;
    solo.progress = { hits, total, percent: Math.floor(hits * 100 / total) };
  }

  active(time) {
    // The previous solo could still be waiting for its late window to close.
    for (let i = this.next; i < this.solos.length; i++) {
      const solo = this.solos[i];
      if (time < solo.startTime) break;
      if (time < solo.endTime) return solo.progress;
    }
    return null;
  }

  finish(time, adjustedTime, goodWindow, onFinish) {
    while (this.next < this.solos.length) {
      const { hits, total, endTime, lastNoteTime } = this.solos[this.next];
      if (time < endTime) break;
      // A final note may still be legally hittable after the section ends.
      if (hits < total && adjustedTime <= lastNoteTime + goodWindow) break;
      this.next++;
      onFinish(hits, total, endTime);
    }
  }
}

// Group simultaneous frets into one cue and measure the busiest three seconds.
// Rank actual mistakes first, with density and chord size as tie breakers.
export function hardestSection(sections, notes, perfectWindow = 0.03) {
  let hardest = null;
  let hardestWeight = -1;
  for (const section of sections) {
    const cues = [];
    let missed = 0, hits = 0, early = 0, late = 0, maxChord = 0, peak = 0, first = 0;
    for (const note of notes) {
      if (note.time >= section.endTime) break;
      if (note.time < section.startTime || !(note.hit || note.missed)) continue;
      if (note.missed) missed++;
      else {
        hits++;
        if (note.offset < -perfectWindow) early++;
        if (note.offset > perfectWindow) late++;
      }
      if (!cues.length || !sameChord(note.time, cues.at(-1).time)) {
        cues.push({ time: note.time, size: 0 });
        while (note.time - cues[first].time >= 3) first++;
        peak = Math.max(peak, cues.length - first);
      }
      maxChord = Math.max(maxChord, ++cues.at(-1).size);
    }
    if (!cues.length) continue;
    const peakRate = peak / 3;
    const weight = missed * 10 + early + late + peakRate + maxChord;
    if (weight > hardestWeight) {
      hardestWeight = weight;
      hardest = { ...section, missed, hits, early, late, cues: cues.length, peakRate, maxChord };
    }
  }
  return hardest;
}

export function rehearsalSection(notes, duration) {
  const chords = notes.filter((note, i) => i > 0 && sameChord(note.time, notes[i - 1].time));
  const target = chords.find((n) => n.lane === 3) || chords[0] || notes.find((n) => n.lane === 3) || notes[0];
  if (!target) return null;
  const startTime = Math.max(0, target.time - 2);
  return { id: 'rehearsal', name: 'Rehearsal', startTime, endTime: Math.min(duration, startTime + 9) };
}
