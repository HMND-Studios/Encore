import { RhythmEngine } from './RhythmEngine.js';

// The host supplies one audio clock. Only P1 owns the transport, campaign,
// gear and native feedback. P2 wraps the same chart in fresh note objects.
export class StageLinkCoopEngine {
  constructor(primary) {
    this.primary = primary;
    this.slot = null;
    this.reset();
  }

  reset() {
    this.second = null;
    this.bonus = 0;
    this.played = false;
    this.name = '';
    this.paused = false;
    this.gains = [];
  }

  get coop() { return this.slot === 'playerTwo'; }
  get player() { return this.coop ? this.second : this.primary; }

  assign(slot, name, { mode, hostApproved } = {}) {
    if (this.coop && slot === 'playerOne' && !hostApproved &&
        ['playing', 'paused', 'resuming', 'loading'].includes(mode)) return false;
    this.release();
    if (slot === 'playerOne') this.reset();
    this.slot = slot;
    this.paused = false;
    this.primary.callbacks.onPowerGain = null;
    this.gains = [];
    if (this.coop) this.name = name;
    return true;
  }

  begin() {
    const name = this.name;
    this.reset();
    if (this.coop) this.join(name);
  }

  join(name) {
    if (!this.coop) return;
    this.name = name;
    const p = this.primary;
    if (!this.second) {
      const q = this.second = new RhythmEngine({ onPhoneApplied: p.callbacks.onPhoneApplied });
      q.configure({
        difficulty: p.difficulty, playStyle: p.playStyle, modifier: p.modifier,
        calibrationMs: p.calibrationOffsetSec * 1000, isPracticeMode: p.isPracticeMode,
        noFail: true, speedMultiplier: p.speedMultiplier,
      });
      // Already wrapped notes have been mirrored once by the host.
      const notes = p.modifier === 'mirror'
        ? p.notes.map(n => ({ ...n, lane: p.laneCount - 1 - n.lane })) : p.notes;
      q.loadChart({ notes, sections: p.sections, bigRockEnding: p.bigRockWindow }, p.isLiveMode);
      q.noFail = true;
    }
    this.second.skipTo(p.songTime);
    p.callbacks.onPowerGain = this.second.callbacks.onPowerGain = (end, duration, extra) => {
      this.gains.push({ end, duration, extra });
    };
    this.played = true;
  }

  applySettings({ playStyle, noFail, calibrationMs, speedMultiplier }) {
    this.primary.configure({ playStyle, noFail, calibrationMs, speedMultiplier });
    if (this.second) {
      this.second.configure({ playStyle, calibrationMs, speedMultiplier });
      // P2 cannot fail the host's run, including during Sudden Death.
      this.second.noFail = true;
    }
  }

  // Keep both chart cursors and held input lifetimes on the same timeline.
  clearInputs() {
    this.primary.clearInputs();
    this.second?.clearInputs();
  }

  resetNotesFrom(start, resetStats, songTime) {
    this.primary.resetNotesFrom(start, resetStats, songTime);
    this.second?.resetNotesFrom(start, resetStats, songTime);
    this.gains.length = 0;
    if (resetStats) this.bonus = 0;
  }

  appendLiveNotes(notes) {
    this.primary.appendLiveNotes(notes);
    this.second?.appendLiveNotes(notes);
  }

  ignoreNotesBefore(time) {
    this.primary.ignoreNotesBefore(time);
    this.second?.ignoreNotesBefore(time);
  }

  release() {
    if (this.slot) this.player?.releasePhone();
  }

  input(edge, time) {
    const player = this.player;
    if (this.paused || !player || !this.slot || edge.slot !== this.slot || !Number.isFinite(time)) return false;
    if (edge.kind === 'strum' && !edge.pressed) return false;
    if (edge.kind === 'fret' || edge.kind === 'tapFret') {
      if (!Number.isInteger(edge.lane) || edge.lane < 0 || edge.lane >= player.laneCount) return false;
    }
    player.queueInput(time, edge.kind, edge.whammy ?? edge.lane, edge.pressed, edge);
    return true;
  }

  get overdrive() {
    const p = this.primary, q = this.second;
    return !!(this.coop && !this.paused && q?.starPowerActive && p.starPowerActive &&
      Math.abs(p.powerStarted - q.powerStarted) <= 1.5);
  }

  update(time) {
    const q = this.second;
    if (!this.coop || !q || this.paused) {
      this.gains.length = 0;
      return;
    }
    q.update(time);
    // Settle after both queues advance. Even a delayed frame can contain
    // notes before activation, an 8× hold and the end of the overlap.
    const p = this.primary;
    if (Math.abs(p.powerStarted - q.powerStarted) <= 1.5) {
      const start = Math.max(p.powerStarted, q.powerStarted);
      const stop = Math.min(p.powerEnded, q.powerEnded);
      for (const { end, duration, extra } of this.gains) {
        if (duration) this.bonus += extra * Math.max(0, Math.min(end, stop) - Math.max(end - duration, start));
        else if (end >= start && end < stop) this.bonus += extra;
      }
    }
    this.gains.length = 0;
  }

  togglePause() {
    this.release();
    this.paused = !this.paused;
    if (!this.paused) this.join(this.name);
  }

  get bandScore() { return this.primary.score + (this.second?.score ?? 0) + Math.round(this.bonus); }
}
