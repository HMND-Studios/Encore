import { tourDifficulty } from './CampaignManager.js';

export function effectiveModifier(gig, settings) {
  return gig?.modifier && gig.modifier !== 'none' ? gig.modifier : (settings.modifier || 'none');
}

export function launchConfig(type, params, gig, campaign) {
  const practice = type === 'local' && !!params.practice;
  const venueId = gig?.venueId || params.venueId || campaign.state.equippedVenue;
  if (!campaign.canPlayVenue(venueId)) throw new Error('Unlock this venue in World Tour before playing here.');
  if (type === 'live' && !params.sourceId) throw new Error('Select a Mac audio source before starting.');
  return {
    ...params,
    exactSync: type === 'live' && params.exactSync !== false,
    venueId,
    instrument: params.instrument || 'guitar',
    difficulty: gig ? tourDifficulty(gig, params.difficulty).difficulty : params.difficulty || 'medium',
    ...(practice && { rankedRules: params.rankedRules ?? {
      modifier: effectiveModifier(gig, params), dynamicIntensity: !!params.dynamicIntensity,
    } }),
    modifier: practice ? 'none' : effectiveModifier(gig, params),
    dynamicIntensity: !practice && !!params.dynamicIntensity,
    playbackRate: practice ? (params.playbackRate || (params.rehearsal ? 0.7 : 1)) : 1,
    practice,
    isPracticeMode: practice,
  };
}

export function fullSongConfig(params) {
  const { practiceSection, practiceLoopOn, rehearsal, rankedRules, ...song } = params;
  return { ...song, ...rankedRules, practice: false, isPracticeMode: false, playbackRate: 1 };
}

function playerFor(sourceId) {
  if (sourceId === 'app:com.apple.Music') return 'Apple Music';
  if (sourceId === 'app:com.spotify.client') return 'Spotify';
  return null;
}

// One native lifetime. Startup, pause, and teardown are promises so repeated
// controller presses and asynchronous callbacks can join the same operation.
export class SessionTransport {
  constructor(bridge, type, params) {
    this.bridge = bridge;
    this.type = type;
    this.params = params;
    this.player = type === 'live' && playerFor(params.sourceId);
    this.autoPause = params.autoPauseStreaming !== false;
    this.closed = false;
  }

  matches(info) {
    return !!this.player && info?.sourceId === this.params.sourceId && info.app === this.player;
  }

  start(lookahead) {
    return this.starting ??= this._start(lookahead);
  }

  async _start(lookahead) {
    if (this.closed) return null;
    const { trackId, filePath, practice, playbackRate, instrument, difficulty, dynamicIntensity,
      sourceId, sourceName, exactSync, singleTrack } = this.params;
    if (this.type === 'local') {
      this.acquired = true;
      const chart = await this.bridge.call('startLocalTrack', {
        trackId, filePath, instrument, difficulty, practice, playbackRate, enableBigRockEnding: !practice,
        localCountIn: !practice && !!this.params.localCountIn,
      });
      if (!chart?.track || !Array.isArray(chart.notes)) throw new Error('Could not load the chart. Check the track file and try again.');
      return chart;
    }

    if (this.player && (singleTrack || this.autoPause)) {
      const permission = await this.bridge.call('requestAutomation', { sourceId });
      if (!permission?.ok) {
        if (singleTrack) {
          const error = new Error(permission?.error || `Allow Automation for ${this.player} in System Settings.`);
          error.kind = 'automation';
          throw error;
        }
        // A live tap can still work without permission to control the app.
        this.player = null;
      }
      if (this.closed) return null;
    }

    this.acquired = true;
    const tap = await this.bridge.call('startLiveTap', {
      sourceId, sourceName, exactSync, instrument, difficulty, dynamicIntensity,
      lookaheadSeconds: lookahead,
    });
    if (!tap?.ok || tap.sourceId !== sourceId) throw new Error(tap?.error || 'Could not capture the selected Mac audio source.');
    if (this.closed) return null;
    if (singleTrack) {
      this.playbackRequested = true;
      const play = await this.bridge.call('playAppleMusicTrack', { persistentId: singleTrack.persistentId });
      if (!play?.ok) throw new Error(play?.error || 'Apple Music could not start the selected song.');
    }
    this.ready = true;
    return tap;
  }

  pauseExternal() {
    if (!this.ready || !this.player || !this.autoPause) return;
    return this.externalPause ??= this.bridge.call('controlExternalPlayer', { app: this.player, action: 'pause' })
      .then((response) => response?.ok === true, () => false);
  }

  pause() {
    return this.pausing ??= Promise.all([this.bridge.call('pause'), this.pauseExternal()]);
  }

  async resume() {
    await this.pausing;
    if (this.closed) return;
    await this.bridge.call('resume');
    if (await this.externalPause && !this.closed) {
      const play = await this.bridge.call('controlExternalPlayer', { app: this.player, action: 'play' });
      if (!play?.ok) throw new Error(play?.error || 'Could not resume the selected player.');
    }
    this.pausing = this.externalPause = null;
  }

  close() {
    this.closed = true;
    return this.stopping ??= this._stop();
  }

  async _stop() {
    if (!this.acquired) return;
    // Cancel pending analysis or tap setup immediately. If a Music playback
    // request is already in flight, wait for its result before releasing control.
    if (this.playbackRequested) await this.starting.catch(() => {});
    try {
      await this.pauseExternal();
    } finally {
      await this.bridge.call('stop');
    }
  }
}
