import { scoreRules } from './CampaignManager.js';
import { createTicket } from './ConcertTicket.js';

const METADATA_GRACE = 2;
const MIN_LIVE_SECONDS = 15;
const MIN_HITS = 5;
const hitCount = summary => summary.perfect + summary.great + summary.good;

// One object per song per launch, including repeats of the same track.
// A pause is not a boundary. Only settle() commits a score and rewards.
export class SongRound {
  constructor({ type, meta, gig, practice, singleTrack, startTime = 0, noteCount, delaySeconds = 0 }) {
    this.meta = meta;
    this.gig = gig;
    this.practice = practice;
    this.singleTrack = singleTrack;
    this.openLive = type === 'live' && !singleTrack;
    this.startTime = startTime;
    this.delaySeconds = delaySeconds;
    this.minHits = type === 'local' ? Math.max(1, Math.min(noteCount ?? MIN_HITS, MIN_HITS)) : MIN_HITS;
    this.missingSince = null;
    this.result = null;
    this.rulesChanged = false;
    this.queuedInstrument = null;
  }

  markRulesChanged() {
    this.rulesChanged = true;
  }

  // Only an explicit repeat of the pending choice can forfeit a ranked run.
  // Choosing the current part cancels, choosing a third part replaces the queue.
  requestInstrument(current, requested, summary) {
    if (requested === current) {
      this.queuedInstrument = null;
      return current;
    }
    if (!this.rulesChanged && hitCount(summary) > 0) {
      if (requested !== this.queuedInstrument) {
        this.queuedInstrument = requested;
        return current;
      }
      this.markRulesChanged();
    }
    this.queuedInstrument = null;
    return requested;
  }

  observe(info, time, nowMs = performance.now()) {
    if (this.result) return null;
    if (!info) {
      if (this.meta.isNowPlaying && this.missingSince == null) {
        this.missingSince = time;
        this.missingMs = nowMs;
      }
      return null;
    }
    this.missingSince = null;
    if (this.singleTrack) {
      // Music may still report its previous title while switching tracks.
      if (info.trackKey !== this.meta.trackKey) {
        if (!this.lastPlaying && time - this.startTime < 3) return null;
        return this._nearEnd(time) ? 'completed' : 'interrupted';
      }
      this.lastPlaying = info;
      if (info.duration > 0 && info.position >= info.duration - 0.55 && this._nearEnd(time)) {
        return 'completed';
      }
    } else if (this.meta.isNowPlaying && info.trackKey !== this.meta.trackKey) {
      return 'switched';
    }
    return null;
  }

  tick(time, nowMs = performance.now()) {
    if (this.result) return null;
    // Some players stop providing frames when paused. The audio position may
    // be frozen even though the app remains active and the grace period passed.
    if (this.missingSince != null && Math.max(time - this.missingSince, (nowMs - this.missingMs) / 1000) >= METADATA_GRACE) {
      if (this.openLive) return 'stopped';
      return this._nearEnd(this.missingSince) ? 'completed' : 'interrupted';
    }
    // A monitor that disappears without a stop event must never hang a gig.
    const duration = this.lastPlaying?.duration || this.singleTrack?.duration;
    if (this.singleTrack && duration && time - this.startTime >= duration + METADATA_GRACE) {
      return this._nearEnd(time) ? 'completed' : 'interrupted';
    }
    return null;
  }

  _nearEnd(time) {
    const duration = this.lastPlaying?.duration || this.singleTrack?.duration;
    // Require both a nearly complete run and independent player progress.
    // Skipping to the last seconds or losing Automation cannot fake a finish.
    return !!duration && time - this.startTime + this.delaySeconds >= duration - 2
      && this.lastPlaying?.position >= duration - 2;
  }

  settle(campaign, { reason, time, summary, error, challenge, venueId, ...setup }) {
    if (this.result) return this.result;
    const hits = hitCount(summary);
    const elapsed = (this.missingSince ?? time) - this.startTime;
    const finished = this.openLive
      ? ['switched', 'stopped'].includes(reason) && elapsed >= MIN_LIVE_SECONDS
      : reason === 'completed';
    const contract = this.gig?.contract;
    const met = !contract || (summary.accuracy >= contract.minAcc && summary.maxStreak >= contract.minStreak);
    const participated = finished && !this.practice && !summary.failed && hits >= this.minHits;
    const eligible = participated && met;
    const rule = this.practice ? 'Practice runs earn no stars or cash.'
      : this.openLive ? `Play ${MIN_LIVE_SECONDS}s and hit ${MIN_HITS} notes${contract ? ` with ${contract.minAcc}% accuracy and a ${contract.minStreak} streak` : ''}.`
      : `Finish the song and hit at least ${this.minHits} ${this.minHits === 1 ? 'note' : 'notes'}.`;
    const rules = scoreRules({ ...setup, sourceType: this.meta.sourceType });
    const mode = this.practice ? 'Practice' : challenge ? 'Challenge'
      : this.gig ? 'World Tour' : this.openLive ? 'Live' : 'Free Play';
    const extras = {
      reason, eligible, rule, error, rules, rulesChanged: this.rulesChanged, mode,
      venueId: this.gig?.venueId || venueId || campaign.state.equippedVenue,
      isNewRecord: false, cashEarned: 0, newlyUnlockedVenues: [],
    };
    if (this.queuedInstrument && ['switched', 'stopped', 'completed'].includes(reason)) {
      extras.nextInstrument = this.queuedInstrument;
    }
    this.result = { summary: eligible ? { ...summary }
      : { ...summary, stars: 0, starProgress: 0, goldStars: false }, extras };
    if (participated) {
      if (!this.rulesChanged) {
        // Unidentified streams use the source ID as a placeholder. It can
        // cover many different songs so it cannot identify a personal best.
        if (this.meta.sourceType !== 'live' || this.meta.isNowPlaying) {
          const record = campaign.recordSongHighScore({ ...this.meta, ...rules, summary });
          extras.isNewRecord = record.isNewRecord;
          extras.previousScore = record.previousScore;
        }
        if (eligible && challenge) extras.targetScore = challenge.score;
        extras.ticket = createTicket(this.meta, summary, extras, campaign.equippedGear);
      }
      if (eligible && this.gig) Object.assign(extras, campaign.recordGigResult(this.gig, summary, setup.difficulty,
        this.rulesChanged ? null : rules.instrument));
      else if (!this.gig && !this.openLive) Object.assign(extras, campaign.recordFreePlayResult(summary));
    }
    return this.result;
  }
}
