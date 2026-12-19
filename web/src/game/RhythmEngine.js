import { sameChord } from './Sections.js';
import { BOSS_MODIFIERS } from './CampaignManager.js';
import { SoloTracker } from './Sections.js';

export const DIFFICULTY_PROFILES = {
  easy: {
    lanes: 3,
    lookahead: 1.95,
    perfect: 0.056,
    great: 0.105,
    good: 0.155,
    missAfter: 0.175,
    missDrain: 0.032,
    hitGain: 0.028,
  },
  medium: {
    lanes: 4,
    lookahead: 1.65,
    perfect: 0.046,
    great: 0.088,
    good: 0.132,
    missAfter: 0.148,
    missDrain: 0.048,
    hitGain: 0.024,
  },
  hard: {
    lanes: 5,
    lookahead: 1.40,
    perfect: 0.038,
    great: 0.074,
    good: 0.114,
    missAfter: 0.128,
    missDrain: 0.062,
    hitGain: 0.020,
  },
  expert: {
    lanes: 5,
    lookahead: 1.18,
    perfect: 0.031,
    great: 0.062,
    good: 0.096,
    missAfter: 0.110,
    missDrain: 0.078,
    hitGain: 0.017,
  },
};

const TAP_GRACE = 0.14;

function travelSeconds(baseLookahead, speedMultiplier, dynamicIntensity, heat = 0) {
  const speed = Math.max(0.7, Math.min(1.4, speedMultiplier ?? 1));
  const heatFactor = dynamicIntensity ? 1.05 - heat * 0.16 : 1;
  return Math.max(0.88, Math.min(2.35, baseLookahead / speed * heatFactor));
}

export function initialTravel(profile, { speedMultiplier, dynamicIntensity }) {
  return travelSeconds(profile.lookahead, speedMultiplier, dynamicIntensity);
}

export function liveDelaySeconds({ exactSync, difficulty, speedMultiplier, dynamicIntensity }) {
  const profile = DIFFICULTY_PROFILES[difficulty] || DIFFICULTY_PROFILES.medium;
  return exactSync ? travelSeconds(profile.lookahead, speedMultiplier, dynamicIntensity) + 0.24 : 0;
}

function accuracy(perfect, great, good, total) {
  const weighted = perfect + great * .88 + good * .65;
  return Math.round(weighted / total * 1000) / 10;
}

export class RhythmEngine {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this._finishSolo = (hits, total, endTime) => {
      const bonus = !this.isPracticeMode && hits / total >= .95 ? hits * 100 : 0;
      this.score += bonus;
      this.callbacks.onSoloFinish?.({ hits, total, bonus }, this.songTime - endTime);
    };
    this.reset();
  }

  reset() {
    this.notes = [];
    this._finishNoteTime = null;
    this._openPhrase = null;
    this._playingPhrases = new Set();
    this.beatLines = [];
    this.sections = [];
    this.solos = null;
    this.lastHitOffset = null;
    this._starBoost = 0;
    this.bigRockWindow = null;

    this.isLiveMode = false;
    this.isPracticeMode = false;
    this.playStyle = 'tap';
    this.difficulty = 'medium';
    this.profile = DIFFICULTY_PROFILES.medium;
    this.laneCount = 4;
    this.noFail = true;
    this._noFailPreference = true;
    this.calibrationOffsetSec = 0.0;
    this.speedMultiplier = 1.0; // User fine-tune multiplier over tiered base speed
    this.baseLookahead = 1.65;
    this.lookaheadSeconds = 1.65;
    this.dynamicIntensity = false;
    this.modifier = 'none';
    this.playbackRate = 1.0;

    this.songTime = 0;
    this.pendingInput = [];
    this.localFrets = new Set();
    this.phoneFrets = new Set();
    this.localDepth = this.phoneDepth = 0;
    this._lastTapHit = this._lastForgivenTap = -Infinity;
    this._lastWhammySent = 0;
    this.score = 0;
    this.streak = 0;
    this.maxStreak = 0;
    this.multiplier = 1;
    this.rockMeter = 0.62;
    this.starPowerCharge = 0.0;
    this._endStarPower();
    this.heat = 0.0; // 0..1 Dynamic Intensity Heat

    // Big Rock Ending live state
    this.bigRockActive = false;
    this.bigRockProgress = 0;
    this.breBankedScore = 0;
    this.breHits = 0;
    this.breAwarded = false;

    this.perfectCount = 0;
    this.greatCount = 0;
    this.goodCount = 0;
    this.missedCount = 0;
    this.overstrums = 0;

    this.fretsPressed = [false, false, false, false, false];
    this.fretsHeldSustain = [false, false, false, false, false];
    this.activeSustains = [null, null, null, null, null];
    this.whammyAmount = 0;
    this.stemActive = true;
    this.failed = false;

    this._lastMilestone = 0;
    this._lastHeatSent = -1;
    this._breAnnounced = false;
    this._sustainPointFrac = 0;
  }

  configure({
    playStyle,
    difficulty,
    noFail,
    calibrationMs,
    speedMultiplier,
    dynamicIntensity,
    modifier,
    isPracticeMode,
  }) {
    if (playStyle) this.playStyle = playStyle;
    if (difficulty && DIFFICULTY_PROFILES[difficulty]) {
      this.difficulty = difficulty;
      this.profile = DIFFICULTY_PROFILES[difficulty];
      this.laneCount = this.profile.lanes;
      this.baseLookahead = this.profile.lookahead;
    }
    if (typeof speedMultiplier === 'number') {
      this.speedMultiplier = Math.max(0.7, Math.min(1.4, speedMultiplier));
    }
    if (typeof dynamicIntensity === 'boolean') this.dynamicIntensity = dynamicIntensity;
    if (modifier && BOSS_MODIFIERS[modifier]) this.modifier = modifier;
    if (typeof isPracticeMode === 'boolean') this.isPracticeMode = isPracticeMode;
    if (typeof noFail === 'boolean') this._noFailPreference = noFail;
    this.noFail = this.isPracticeMode || (this.modifier !== 'suddendeath' && this._noFailPreference);
    if (typeof calibrationMs === 'number') this.calibrationOffsetSec = calibrationMs / 1000.0;

    this._recomputeLookahead();
  }

  _recomputeLookahead() {
    // Tiered highway speed * user fine-tune * dynamic Heat ramp!
    this.lookaheadSeconds = travelSeconds(this.baseLookahead, this.speedMultiplier, this.dynamicIntensity, this.heat);
  }

  getModifierScoreBonus() {
    const pct = BOSS_MODIFIERS[this.modifier]?.bonusPct || 0;
    return 1.0 + pct / 100.0;
  }

  loadChart(chartPayload, isLiveMode = false) {
    const savedConfig = {
      playStyle: this.playStyle,
      difficulty: this.difficulty,
      noFail: this._noFailPreference,
      calibrationMs: this.calibrationOffsetSec * 1000,
      speedMultiplier: this.speedMultiplier,
      dynamicIntensity: this.dynamicIntensity,
      modifier: this.modifier,
      isPracticeMode: this.isPracticeMode,
    };
    this.reset();
    this.configure(savedConfig);
    this.isLiveMode = isLiveMode;
    this._finishNoteTime = chartPayload.bigRockEnding?.finishNoteTime;
    this.appendLiveNotes(chartPayload.notes);
    if (!isLiveMode) this._closePhrase();
    this.beatLines = (chartPayload.beatLines || []).slice();
    this.sections = (chartPayload.sections || []).slice();
    this.solos = new SoloTracker(this.sections, this.notes);
    this.bigRockWindow = this.isPracticeMode ? null : (chartPayload.bigRockEnding || null);
    this.finaleLanes = this.bigRockWindow ? this.notes
      .filter(n => Math.abs(n.time - this.bigRockWindow.finishNoteTime) < 0.08)
      .map(n => n.lane).sort((a, b) => a - b) : [];
  }

  startLiveSession() {
    this.isPracticeMode = false;
    this.loadChart({}, true);
  }

  resetLiveSongRound() {
    this.clearInputs();
    this.lastHitOffset = null;
    this._starBoost = 0;
    this.notes.length = 0;
    this._openPhrase = null;
    this._playingPhrases.clear();
    this.beatLines.length = 0;
    this.heat = 0;
    this.failed = false;
    this.score = 0;
    this.streak = 0;
    this.maxStreak = 0;
    this.multiplier = 1;
    this.rockMeter = 0.65;
    this.starPowerCharge = 0;
    this._endStarPower();
    this.perfectCount = 0;
    this.greatCount = 0;
    this.goodCount = 0;
    this.missedCount = 0;
    this.overstrums = 0;
    this._lastMilestone = 0;
    this._sustainPointFrac = 0;
    this._setStemActive(true);
  }

  /** Marks notes prior to `cutoffTime` as skipped (not missed) — used on Live Resume */
  ignoreNotesBefore(cutoffTime) {
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (!n.hit && !n.missed && n.time < cutoffTime) {
        n.hit = true;
        this._breakPhrase(n.phrase);
      }
    }
  }

  /** Resets notes for Practice Mode section jumps & A-B loops without penalizing earlier skipped notes! */
  resetNotesFrom(fromTime, resetStats = false, songTime = fromTime) {
    this.clearInputs();
    this.songTime = songTime;
    this._endStarPower();
    this.lastHitOffset = null;
    this.solos = new SoloTracker(this.sections, this.notes, fromTime);
    this._playingPhrases.clear();
    for (const n of this.notes) {
      n.hit = n.time < fromTime;
      if (n.phrase) {
        n.phrase.state = n.phrase.start < fromTime ? 'broken' : 'active';
        n.phrase.hits = 0;
      }
      n.missed = false;
      n.holding = false;
      n.holdProgress = 0;
      n.offset = undefined;
      n.judgment = undefined;
      n._scoredUntilTime = undefined;
    }
    this._sustainPointFrac = 0;
    if (resetStats) {
      this._starBoost = 0;
      this.starPowerCharge = 0;
      this.rockMeter = 0.62;
      this.score = 0;
      this.streak = 0;
      this.maxStreak = 0;
      this.multiplier = 1;
      this.perfectCount = 0;
      this.greatCount = 0;
      this.goodCount = 0;
      this.missedCount = 0;
      this.overstrums = 0;
      this._lastMilestone = 0;
    }
    this._setStemActive(true);
  }

  appendLiveNotes(newNotes) {
    if (!newNotes || !newNotes.length) return;
    for (const n of newNotes) {
      const note = this._wrapNote(n);
      this.notes.push(note);
      if (!note.isStarPower) {
        this._closePhrase();
        continue;
      }
      const phrase = this._openPhrase ??= {
        start: note.time, count: 0, hits: 0, state: 'active', closed: false,
      };
      note.phrase = phrase;
      phrase.count++;
      // Native Live can mark the last fret even when the next batch is empty.
      // Older charts simply end a run at the next ordinary note.
      if (n.endsPhrase) this._closePhrase();
    }
  }

  _closePhrase() {
    const phrase = this._openPhrase;
    if (!phrase) return;
    this._openPhrase = null;
    phrase.closed = true;
    this._checkPhrase(phrase);
  }

  _checkPhrase(phrase) {
    if (phrase.state !== 'active' || !phrase.closed || phrase.hits !== phrase.count) return;
    this._playingPhrases.delete(phrase);
    phrase.state = 'completed';
    const before = this.starPowerCharge;
    this._charge(.25);
    this.callbacks.onPhraseComplete?.(this.starPowerCharge - before);
  }

  _charge(amount) {
    const previous = this.starPowerCharge;
    this.starPowerCharge = Math.min(1, previous + amount);
    if (previous < .5 && this.starPowerCharge >= .5 && !this.starPowerActive) {
      this.callbacks.onStarPowerReady?.();
    }
  }

  _breakPhrase(phrase) {
    if (phrase?.state !== 'active') return;
    phrase.state = 'broken';
    this._playingPhrases.delete(phrase);
  }

  _breakCombo() {
    for (const phrase of this._playingPhrases) this._breakPhrase(phrase);
    if (this.streak >= 10) this.callbacks.onStreakBreak?.(this.streak);
    this.streak = 0;
    this._lastMilestone = 0;
    this.multiplier = this.getEffectiveMultiplier();
  }

  appendLiveBeatLines(newLines) {
    if (!newLines || !newLines.length) return;
    for (const b of newLines) {
      this.beatLines.push(b);
    }
  }

  _wrapNote(n) {
    let lane = Math.max(0, Math.min(this.laneCount - 1, n.lane));
    // Mirror Highway Boss Modifier flips lanes left-to-right!
    if (this.modifier === 'mirror') {
      lane = (this.laneCount - 1) - lane;
    }
    return {
      id: n.id,
      time: n.time,
      lane,
      duration: n.duration || 0,
      isHopo: !!n.isHopo,
      isStarPower: !!n.isStarPower && (this._finishNoteTime == null || Math.abs(n.time - this._finishNoteTime) >= .08),
      hit: false,
      missed: false,
      holding: false,
      holdProgress: 0,
    };
  }

  _setStemActive(active) {
    if (this.stemActive !== active) {
      this.stemActive = active;
      this.callbacks.onStemActiveChange?.(active);
    }
  }

  getEffectiveMultiplier() {
    const base = this.streak >= 30 ? 4 : this.streak >= 20 ? 3 : this.streak >= 10 ? 2 : 1;
    return this.starPowerActive ? base * 2 : base;
  }

  getAccuracy() {
    const total = this.perfectCount + this.greatCount + this.goodCount + this.missedCount;
    if (total === 0) return 100;
    return accuracy(this.perfectCount, this.greatCount, this.goodCount, total);
  }

  // Practice stats accumulate across loops. Count just this pass, including
  // any unplayed notes whose late window extends beyond the loop boundary.
  practiceAccuracy({ startTime, endTime }) {
    let perfect = 0, great = 0, good = 0, total = 0;
    for (const note of this.notes) {
      if (note.time < startTime) continue;
      if (note.time >= endTime) break;
      total++;
      if (note.judgment === 'perfect') perfect++;
      if (note.judgment === 'great') great++;
      if (note.judgment === 'good') good++;
    }
    return total ? accuracy(perfect, great, good, total) : null;
  }

  getStarRating() {
    const acc = this.getAccuracy();
    const hitNotes = this.perfectCount + this.greatCount + this.goodCount;
    if (hitNotes === 0) return 0;
    if (acc >= 95 && this.maxStreak >= 30) return 5;
    if (acc >= 88) return 4;
    if (acc >= 78) return 3;
    if (acc >= 64) return 2;
    return 1;
  }

  getAdjustedTime(rawSongTime) {
    return rawSongTime - this.calibrationOffsetSec;
  }

  // MARK: - Input Handlers

  queueInput(time, action, value, pressed, phone = null) {
    if (!Number.isFinite(time) || this.failed) return;
    this.pendingInput.push({ time, action, value, pressed, phone });
  }

  // Discard even future edges from a departed phone. A synthetic release
  // must not trigger a pull-off, end a local hold or silence a local stick.
  releasePhone() {
    this.pendingInput = this.pendingInput.filter(edge => !edge.phone);
    for (const lane of this.phoneFrets) {
      if (!this.localFrets.has(lane)) this.onFretChange(lane, false, this.songTime, 'release');
    }
    this.phoneFrets.clear();
    this.phoneDepth = 0;
    this.onWhammy(this.localDepth);
    if (!this.localDepth) this._sendWhammy(0);
  }

  clearInputs() {
    this.localFrets.clear();
    this.phoneFrets.clear();
    this.localDepth = this.phoneDepth = 0;
    this.pendingInput.length = 0;
    this._lastTapHit = this._lastForgivenTap = -Infinity;
    // Clearing a device or seeking must never expose a playable pull-off.
    this.fretsPressed.fill(false);
    for (let lane = 0; lane < this.fretsPressed.length; lane++) {
      this.onFretChange(lane, false);
    }
    this.whammyAmount = 0;
    this._sendWhammy(0);
  }

  onFretChange(lane, pressed, rawSongTime = this.songTime, style = this.playStyle) {
    if (pressed && (lane < 0 || lane >= this.laneCount)) return;
    const wasPressed = this.fretsPressed[lane];
    this.fretsPressed[lane] = pressed;

    if (!pressed) {
      const active = this.activeSustains[lane];
      if (active) {
        active.holding = false;
        this.activeSustains[lane] = null;
        this.fretsHeldSustain[lane] = false;
      }
      if (wasPressed && style === 'strum' && this.streak && !this.bigRockActive) {
        const exposed = this.fretsPressed.lastIndexOf(true);
        if (exposed >= 0 && exposed < lane) this._tryHitLane(exposed, true, rawSongTime);
      }
      return;
    }
    if (wasPressed) return;

    // Free-shred Big Rock Ending hits on ANY fret press!
    if (this.bigRockActive) {
      this._registerBigRockShred(lane);
      return;
    }

    if (style === 'tap') {
      this._tryHitLane(lane, false, rawSongTime);
    } else if (this.streak >= 1 && this.fretsPressed.lastIndexOf(true) === lane) {
      this._tryHitLane(lane, true, rawSongTime);
    }
  }

  onStrum(rawSongTime = this.songTime, style = this.playStyle) {
    const pressedLanes = [];
    for (let i = 0; i < this.laneCount; i++) {
      if (this.fretsPressed[i]) pressedLanes.push(i);
    }
    this.callbacks.onStrumVisual?.(pressedLanes);

    if (this.bigRockActive) {
      const targetLane = pressedLanes.length ? pressedLanes[pressedLanes.length - 1] : Math.floor(Math.random() * this.laneCount);
      this._registerBigRockShred(targetLane);
      return;
    }

    if (style !== 'strum') return;

    const t = this.getAdjustedTime(rawSongTime);
    const candidates = this._findChordGroupInWindow(t);

    if (!candidates.length) {
      this._registerOverstrum();
      return;
    }

    const requiredLanes = candidates.map((n) => n.lane).sort((a, b) => a - b);
    const highestReq = requiredLanes[requiredLanes.length - 1];

    let valid = false;
    if (requiredLanes.length === 1) {
      const highestPressed = pressedLanes.length ? pressedLanes[pressedLanes.length - 1] : -1;
      valid = highestPressed === highestReq;
    } else {
      valid = pressedLanes.length === requiredLanes.length
        && requiredLanes.every((l, idx) => pressedLanes[idx] === l);
    }

    if (valid) {
      const delta = Math.abs(candidates[0].time - t);
      this._scoreNoteHits(candidates, delta, t);
    } else {
      for (const note of candidates) this._breakPhrase(note.phrase);
      this._registerOverstrum();
    }
  }

  // Natural expiry keeps the completed interval for this frame's band
  // scoring. A discontinuity discards it, including on a retained-stats loop.
  _endStarPower(time = -Infinity) {
    this.starPowerActive = false;
    if (time === -Infinity) this.powerStarted = -Infinity;
    this.powerEnded = time;
    this.multiplier = this.getEffectiveMultiplier();
  }

  onStarPowerTrigger() {
    if (this.starPowerActive || this.starPowerCharge < 0.5) return false;
    this.starPowerActive = true;
    this.powerStarted = this.songTime;
    this.powerEnded = Infinity;
    this.multiplier = this.getEffectiveMultiplier();
    this.callbacks.onStarPowerActivate?.();
    return true;
  }

  onWhammy(amount) {
    this.whammyAmount = amount;
  }

  _registerBigRockShred(lane) {
    this.breHits += 1;
    const pts = Math.round(240 * this.getModifierScoreBonus());
    this.breBankedScore = Math.min(25000, this.breBankedScore + pts);
    this.rockMeter = Math.min(1.0, this.rockMeter + 0.015);
    this._setStemActive(true);
    this.callbacks.onBigRockHit?.(lane, this.breBankedScore);
  }

  // MARK: - Frame Update

  update(rawSongTime) {
    if (this.failed) return;
    // Replay actions in audio order before expiring any notes at frame time.
    // Calibration belongs to getAdjustedTime and is never baked into the queue.
    const queue = this.pendingInput;
    if (queue.length > 1) queue.sort((a, b) => a.time - b.time);
    while (queue.length && queue[0].time <= rawSongTime) {
      const { time, action, value, pressed, phone } = queue.shift();
      // A strum or fret change exactly on the beat gets first choice. Resolve
      // held arrivals after all inputs sharing that source timestamp.
      this._advance(time, false);
      if (this.failed) return;
      switch (action) {
        case 'fret':
        case 'tapFret': {
          const held = phone ? this.phoneFrets : this.localFrets;
          const other = phone ? this.localFrets : this.phoneFrets;
          if (pressed) held.add(value);
          else held.delete(value);
          const style = phone ? (action === 'tapFret' ? 'tap' : 'strum') : this.playStyle;
          if (!other.has(value)) this.onFretChange(value, pressed, time, style);
          break;
        }
        case 'strum': this.onStrum(time, phone ? 'strum' : this.playStyle); break;
        case 'starPower': this.onStarPowerTrigger(); break;
        case 'whammy':
          if (phone) this.phoneDepth = value;
          else this.localDepth = value;
          this.onWhammy(Math.max(this.localDepth, this.phoneDepth));
          break;
      }
      if (phone) this.callbacks.onPhoneApplied?.(phone);
      if (this.failed) return;
    }
    this._advance(rawSongTime);
    if (!this.failed) {
      this.solos?.finish(this.songTime, this.getAdjustedTime(this.songTime), this.profile.good, this._finishSolo);
    }
  }

  _advance(rawSongTime, includeArrival = true) {
    const now = Math.max(this.songTime, rawSongTime);
    const t = this.getAdjustedTime(now);
    const safeDt = now - this.songTime;

    // Update Big Rock Ending window
    if (this.bigRockWindow && !this.isPracticeMode) {
      const { startTime, endTime } = this.bigRockWindow;
      const inBRE = t >= startTime && t <= endTime;
      if (inBRE && !this._breAnnounced) {
        this._breAnnounced = true;
        this.callbacks.onBigRockStart?.();
      }
      this.bigRockActive = inBRE;
      if (inBRE) {
        this.bigRockProgress = Math.max(0, Math.min(1, (t - startTime) / Math.max(0.1, endTime - startTime)));
      } else {
        this.bigRockProgress = 0;
      }
    } else {
      this.bigRockActive = false;
      this.bigRockProgress = 0;
    }

    // Smoothly cool/update Dynamic Intensity Heat
    if (this.dynamicIntensity) {
      const targetHeat = Math.min(1.0, (this.streak / 42.0) * 0.72 + Math.max(0, this.rockMeter - 0.45) * 0.52);
      this.heat += (targetHeat - this.heat) * Math.min(1, safeDt * 2.2);
      this._recomputeLookahead();
      if (Math.abs(this.heat - this._lastHeatSent) > 0.04) {
        this._lastHeatSent = this.heat;
        this.callbacks.onDynamicHeatChange?.(this.heat, this.lookaheadSeconds);
      }
    } else {
      this.heat = Math.min(1.0, this.streak / 50.0);
    }

    // Between two inputs the highest held fret is constant. Merge arrivals
    // with miss deadlines so both change the multiplier at exact audio times.
    let expired = 0;
    if (this.playStyle === 'strum' && this.streak) {
      const highest = this.fretsPressed.lastIndexOf(true);
      for (let i = 0; highest >= 0 && i < this.notes.length; i++) {
        const note = this.notes[i];
        const arrival = note.time + this.calibrationOffsetSec;
        if (arrival > now || (!includeArrival && arrival === now)) break;
        if (arrival < this.songTime || !note.isHopo || note.hit || note.missed || note.lane !== highest) continue;
        if (this.bigRockWindow && note.time >= this.bigRockWindow.startTime && note.time <= this.bigRockWindow.endTime) continue;
        expired = this._expireBefore(note.time, expired);
        if (this.failed) return;
        if (!this.streak) break;
        this._scoreUntil(arrival);
        this._scoreNoteHits([note], 0, note.time);
      }
    }
    this._expireBefore(t, expired);
    if (this.failed) return;
    this._scoreUntil(now);
    if (this.isLiveMode) {
      const cutoff = t - 2.5;
      while (this.notes.length && this.notes[0].time + this.notes[0].duration < cutoff) this.notes.shift();
      while (this.beatLines.length && this.beatLines[0].time < cutoff) this.beatLines.shift();
    }
  }

  _expireBefore(t, index) {
    for (; index < this.notes.length; index++) {
      const note = this.notes[index];
      const deadline = note.time + this.profile.missAfter;
      if (deadline >= t) break;
      if (note.hit || note.missed) continue;
      this._scoreUntil(Math.max(this.songTime, deadline + this.calibrationOffsetSec));
      note.missed = true;
      this._breakPhrase(note.phrase);
      this._registerMiss(note.lane);
      if (this.failed) break;
    }
    return index;
  }

  // Rejoining skips judgments and hold credit, but power still uses song time.
  skipTo(rawSongTime) {
    if (rawSongTime > this.songTime) this._advancePower(rawSongTime, false);
    this.songTime = rawSongTime;
    this.ignoreNotesBefore(this.getAdjustedTime(rawSongTime) - this.profile.good);
  }

  _advancePower(rawSongTime, scoreSustains) {
    if (!this.starPowerActive) return;
    const activeTime = Math.min(this.starPowerCharge * 11.5, rawSongTime - this.songTime);
    const end = this.songTime + activeTime;
    if (scoreSustains) this._scoreSustains(this.getAdjustedTime(end));
    this.starPowerCharge = Math.max(0, this.starPowerCharge - activeTime / 11.5);
    if (this.starPowerCharge < 1e-9) {
      this.starPowerCharge = 0;
      this._endStarPower(end);
    }
  }

  _scoreUntil(rawSongTime) {
    this._advancePower(rawSongTime, true);
    this.songTime = rawSongTime;
    this._scoreSustains(this.getAdjustedTime(rawSongTime));
  }

  _scoreSustains(t) {
    // Update active sustains
    let anySustainHeld = false;
    for (let lane = 0; lane < 5; lane++) {
      const note = this.activeSustains[lane];
      if (!note) {
        this.fretsHeldSustain[lane] = false;
        continue;
      }

      if (!this.fretsPressed[lane] || note.duration <= 0) {
        note.holding = false;
        this.activeSustains[lane] = null;
        this.fretsHeldSustain[lane] = false;
        continue;
      }

      const endTime = note.time + note.duration;
      const prevScored = typeof note._scoredUntilTime === 'number' ? note._scoredUntilTime : note.time;
      const clampedT = Math.min(t, endTime);
      const heldDelta = Math.max(0, clampedT - prevScored);
      note._scoredUntilTime = Math.max(prevScored, clampedT);

      if (heldDelta > 0) {
        // Exact song-time sustain scoring — 100% identical across 30Hz / 60Hz / 120Hz / 240Hz!
        const rate = 40 * this.getModifierScoreBonus();
        this._sustainPointFrac += rate * heldDelta * this.multiplier;
        if (this.starPowerActive && this.multiplier < 8) {
          this.callbacks.onPowerGain?.(clampedT + this.calibrationOffsetSec, heldDelta, rate * (8 - this.multiplier));
        }
        const wholePts = Math.floor(this._sustainPointFrac + 1e-6);
        if (wholePts > 0) {
          this.score += wholePts;
          this._sustainPointFrac = Math.max(0, this._sustainPointFrac - wholePts);
        }
        if (note.isStarPower && note.phrase.state !== 'broken' && this.whammyAmount > 0.15) {
          this._charge(heldDelta * .15 * this.whammyAmount);
        }
      }

      if (t >= endTime) {
        note.holdProgress = 1;
        note.holding = false;
        this.activeSustains[lane] = null;
        this.fretsHeldSustain[lane] = false;
      } else {
        anySustainHeld = true;
        this.fretsHeldSustain[lane] = true;
        note.holding = true;
        note.holdProgress = Math.max(0, Math.min(1, (t - note.time) / note.duration));
      }
    }

    this._sendWhammy(anySustainHeld ? this.whammyAmount : 0);
  }

  _sendWhammy(amount) {
    if (this._lastWhammySent === amount) return;
    this._lastWhammySent = amount;
    this.callbacks.onWhammyAudio?.(amount);
  }

  getVisibleNotes() {
    const t = this.getAdjustedTime(this.songTime);
    const minT = t - 0.35;
    const maxT = t + this.lookaheadSeconds + 0.35;
    const visible = [];
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      const endT = n.time + n.duration;
      if (endT < minT) continue;
      if (n.time > maxT) break;
      if (n.hit && !n.holding) continue;
      visible.push(n);
    }
    return visible;
  }

  getVisibleBeatLines() {
    const t = this.getAdjustedTime(this.songTime);
    const minT = t - 0.25;
    const maxT = t + this.lookaheadSeconds + 0.35;
    const visible = [];
    for (let i = 0; i < this.beatLines.length; i++) {
      const b = this.beatLines[i];
      if (b.time < minT) continue;
      if (b.time > maxT) break;
      visible.push(b);
    }
    return visible;
  }

  getSummary() {
    const hits = this.perfectCount + this.greatCount + this.goodCount;
    const fullCombo = hits > 0 && this.missedCount === 0 && this.overstrums === 0;
    const stars = this.getStarRating();
    // Pace the meter across a known chart. Boosted hits light it sooner,
    // but only the existing accuracy/streak rules can award a star.
    const complete = hits + this.missedCount >= this.notes.length;
    const starProgress = this.isLiveMode || complete ? stars
      : Math.min(stars, 5 * (hits + this._starBoost) / this.notes.length);
    return {
      score: this.score,
      streak: this.streak,
      streakProgress: this.streak >= 30 ? 10 : this.streak % 10,
      lastHitOffset: this.lastHitOffset,
      fullCombo,
      starProgress,
      goldStars: fullCombo && starProgress === 5,
      soloState: this.solos?.active(this.songTime) ?? null,
      maxStreak: this.maxStreak,
      multiplier: this.multiplier,
      rockMeter: this.rockMeter,
      starPowerCharge: this.starPowerCharge,
      starPowerActive: this.starPowerActive,
      heat: this.heat,
      bigRockActive: this.bigRockActive,
      finaleLanes: this.bigRockActive && this.bigRockProgress >= 0.7 ? this.finaleLanes : null,
      bigRockProgress: this.bigRockProgress,
      breBankedScore: this.breBankedScore,
      breAwarded: this.breAwarded,
      perfect: this.perfectCount,
      great: this.greatCount,
      good: this.goodCount,
      missed: this.missedCount,
      accuracy: this.getAccuracy(),
      stars,
      failed: this.failed,
    };
  }

  // MARK: - Internal Hit / Miss Logic

  _tryHitLane(lane, hopoOnly, rawSongTime) {
    const t = this.getAdjustedTime(rawSongTime);
    const goodWin = this.profile.good;
    let best = null;
    let bestDelta = Infinity;

    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.hit || n.missed) continue;
      if (n.time < t - goodWin) continue;
      if (n.time > t + goodWin) break;
      if (n.lane !== lane) continue;
      if (hopoOnly && !n.isHopo) continue;

      const delta = Math.abs(n.time - t);
      if (delta < bestDelta) {
        bestDelta = delta;
        best = n;
      }
    }

    if (best) {
      if (!hopoOnly) this._lastTapHit = t;
      this._scoreNoteHits([best], bestDelta, t);
    } else if (!hopoOnly && !this.isPracticeMode && this.difficulty !== 'easy') {
      if (this._forgiveTap(lane, t)) this._lastForgivenTap = t;
      else {
        // A wrong fret on the first beat can break a phrase before its first hit.
        for (const note of this.notes) {
          if (note.time > t + goodWin) break;
          if (!note.hit && !note.missed && note.time >= t - goodWin) this._breakPhrase(note.phrase);
        }
        this._registerMiss(lane, 0.5);
      }
    }
  }

  _forgiveTap(lane, t) {
    // Allow a stray contact, not a sweep of every fret under one grace window.
    if (t < this._lastForgivenTap + TAP_GRACE) return false;
    if (t <= this._lastTapHit + TAP_GRACE) return true;
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.time < t - TAP_GRACE) continue;
      if (n.time > t + TAP_GRACE) break;
      if (n.lane === lane) return true;
      const next = this.notes[i + 1];
      if (next && next.lane !== n.lane && sameChord(n.time, next.time)) return true;
    }
    return false;
  }

  _findChordGroupInWindow(t) {
    const goodWin = this.profile.good;
    let anchor = null;
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.hit || n.missed) continue;
      if (n.time < t - goodWin) continue;
      if (n.time > t + goodWin) break;
      anchor = n;
      break;
    }
    if (!anchor) return [];

    const group = [];
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.hit || n.missed) continue;
      if (sameChord(n.time, anchor.time)) {
        group.push(n);
      } else if (n.time > anchor.time + 0.05) {
        break;
      }
    }
    return group;
  }

  _scoreNoteHits(hitGroup, delta, hitTime) {
    // Restore separated guitar stem cleanly on hit!
    this._setStemActive(true);

    let judgment = 'good';
    let basePts = 50;
    if (delta <= this.profile.perfect) {
      judgment = 'perfect';
      basePts = 100;
      this.perfectCount += hitGroup.length;
    } else if (delta <= this.profile.great) {
      judgment = 'great';
      basePts = 75;
      this.greatCount += hitGroup.length;
    } else {
      this.goodCount += hitGroup.length;
    }

    this.streak += 1;
    if (this.streak > this.maxStreak) this.maxStreak = this.streak;
    this.multiplier = this.getEffectiveMultiplier();

    const gain = this.profile.hitGain * (this.starPowerActive ? 1.65 : 1.0);
    this.rockMeter = Math.min(1.0, this.rockMeter + gain);

    const modBonus = this.getModifierScoreBonus();
    let landedBREFinish = false;

    for (const n of hitGroup) {
      n.hit = true;
      if (this.isPracticeMode) n.judgment = judgment;
      n.offset = hitTime - n.time;
      this.lastHitOffset = n.offset;
      this._starBoost += (this.multiplier - 1) * .05;
      this.solos?.hit(n);
      const points = Math.round(basePts * this.multiplier * modBonus);
      this.score += points;
      if (this.starPowerActive && this.multiplier < 8) {
        this.callbacks.onPowerGain?.(this.songTime, 0, Math.round(basePts * 8 * modBonus) - points);
      }
      if (n.phrase?.state === 'active') {
        this._playingPhrases.add(n.phrase);
        n.phrase.hits++;
        this._checkPhrase(n.phrase);
      }
      if (n.duration > 0.05) {
        n.holding = true;
        n.holdProgress = 0;
        this.activeSustains[n.lane] = n;
        this.fretsHeldSustain[n.lane] = true;
      }
      if (this.bigRockWindow && !this.breAwarded && Math.abs(n.time - this.bigRockWindow.finishNoteTime) < 0.25) {
        landedBREFinish = true;
      }
      this.callbacks.onHit?.(n.lane, judgment, (n.isStarPower && n.phrase.state !== 'broken') || this.starPowerActive, hitGroup.length > 1);
    }

    // Pay out the Big Rock Ending Bonus ONLY when ALL notes of the finale crash chord are hit!
    if (landedBREFinish && this.breBankedScore > 0 && this.bigRockWindow) {
      const finaleTime = this.bigRockWindow.finishNoteTime;
      const finaleNotes = this.notes.filter((x) => Math.abs(x.time - finaleTime) < 0.08);
      const allFinaleHit = finaleNotes.length > 0 && finaleNotes.every((x) => x.hit);
      if (allFinaleHit) {
        this.breAwarded = true;
        this.score += this.breBankedScore;
        this.callbacks.onBigRockFinish?.(this.breBankedScore);
      }
    }

    if (this.streak >= 50 && this.streak % 50 === 0 && this.streak !== this._lastMilestone) {
      this._lastMilestone = this.streak;
      this.callbacks.onStreakMilestone?.(this.streak);
    }
  }

  _registerMiss(lane, severity = 1) {
    this.missedCount += 1;
    this._breakCombo();

    // Authentic Guitar Hero: missing a note mutes the isolated guitar/target stem!
    this._setStemActive(false);

    const suddenMult = this.modifier === 'suddendeath' ? 2.0 : 1.0;
    const drain = this.profile.missDrain * severity * suddenMult * (this.starPowerActive ? 0.55 : 1.0);
    this.rockMeter = Math.max(0, this.rockMeter - drain);
    this.callbacks.onMiss?.(lane);

    if (!this.noFail && !this.isPracticeMode && this.rockMeter <= 0.001 && !this.failed) {
      this.failed = true;
      this.callbacks.onSongFailed?.();
    }
  }

  _registerOverstrum() {
    this.overstrums += 1;
    this._breakCombo();
    this._setStemActive(false);

    const suddenMult = this.modifier === 'suddendeath' ? 2.0 : 1.0;
    this.rockMeter = Math.max(0, this.rockMeter - this.profile.missDrain * 0.78 * suddenMult);
    this.callbacks.onMiss?.(-1);

    if (!this.noFail && !this.isPracticeMode && this.rockMeter <= 0.001 && !this.failed) {
      this.failed = true;
      this.callbacks.onSongFailed?.();
    }
  }
}
