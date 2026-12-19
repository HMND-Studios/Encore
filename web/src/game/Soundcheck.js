// Unscored and independent of the real audio clock. Notes wait at the ring,
// so a new player can look down for the right key without failing.
export const OPENING_TRACK = 'demo-midnight-alley';
export const CHECK_KEY = 'encore_soundcheck_v1';
export const HOLD_MS = 920;
const APPROACH_MS = 1120;

export class Soundcheck {
  constructor(strum, startMs, reducedMotion = false) {
    this.strum = strum;
    this.reducedMotion = reducedMotion;
    this.lane = 0;
    this.approach(startMs);
  }

  approach(now) {
    this.readyAt = now + (this.reducedMotion ? 0 : APPROACH_MS);
    this.holdingAt = null;
    this.note = { time: 0, lane: this.lane, duration: this.lane === 2 ? HOLD_MS / 1000 : 0 };
    this.notes = [this.note];
    this.feedback = '';
  }

  get done() { return this.lane === 3; }

  hit(now) {
    this.lane++;
    this.approach(now);
    if (this.done) this.notes = [];
    return this.done ? 'complete' : 'hit';
  }

  update(now) {
    if (this.done || this.holdingAt === null) return;
    this.note.holdProgress = Math.max(0, Math.min(1, (now - this.holdingAt) / HOLD_MS));
    if (this.note.holdProgress === 1) return this.hit(now);
  }

  handle(now, action, lane, down, frets) {
    if (this.done) return;
    if (this.holdingAt !== null) {
      if (action !== 'fret' || lane !== this.lane || down) return;
      if (this.update(now) === 'complete') return 'complete';
      this.approach(now);
      this.feedback = 'Hold until the trail runs out';
      return;
    }
    if (action === 'fret' && !down) return;
    if (action !== 'fret' && action !== 'strum') return;
    if (this.strum && action === 'fret') return;
    if (!this.strum && action === 'strum') return;
    if (this.strum ? !frets[this.lane] : lane !== this.lane) {
      this.feedback = 'Try the highlighted fret';
      return;
    }
    if (now + 160 < this.readyAt) {
      this.feedback = 'A little early. Try again at the ring';
      return;
    }
    if (this.lane !== 2) return this.hit(now);
    this.holdingAt = now;
    this.note.hit = this.note.holding = true;
    this.feedback = '';
    return 'hold';
  }

  time(now) {
    return this.holdingAt !== null
      ? (now - this.holdingAt) / 1000 : Math.min(0, (now - this.readyAt) / 1000);
  }
}
