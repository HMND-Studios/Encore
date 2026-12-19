import { StageLink } from './ui/StageLink.js';
import { GuitarArena3D } from './scene/ArenaScene.js';
import { InputManager } from './game/InputManager.js';
import { DIFFICULTY_PROFILES, RhythmEngine, liveDelaySeconds, initialTravel } from './game/RhythmEngine.js';
import { AudioClock } from './game/AudioClock.js';
import { SessionTransport, launchConfig, effectiveModifier, fullSongConfig } from './game/SessionTransport.js';
import { SongRound } from './game/SongRound.js';
import { hardestSection, masteryRate, rehearsalSection, sectionAt } from './game/Sections.js';
import { hitTiming, sectionAccuracy, PaceRecorder, ghostPace } from './game/ResultsBreakdown.js';
import { readChallenge, setupLabel, ticketWithPace } from './game/ConcertTicket.js';
import { CampaignManager } from './game/CampaignManager.js';
import { GameHUD } from './ui/HUD.js';
import { GameMenus } from './ui/Menus.js';
import { FirstShow, ShowCoach, firstRun, revealStage } from './ui/FirstShow.js';
import { OPENING_TRACK } from './game/Soundcheck.js';
import { ShowAudio } from './game/ShowAudio.js';
import { needsCalibration } from './ui/Calibration.js';
import { restoreLegacySave } from './game/LegacySave.js';

// MARK: - Native Swift <-> JS Bridge

class NativeBridge {
  constructor() {
    this.isNative = !!window.webkit?.messageHandlers?.encore;
    this._nextReqId = 1;
    this._pending = new Map();

    window.__resolveNativeCall = (reqId, value, error) => {
      const entry = this._pending.get(reqId);
      if (!entry) return;
      this._pending.delete(reqId);
      if (error) entry.reject(new Error(error));
      else entry.resolve(value);
    };
  }

  call(action, payload = {}) {
    if (!this.isNative) return Promise.resolve(null);
    const reqId = this._nextReqId++;
    return new Promise((resolve, reject) => {
      this._pending.set(reqId, { resolve, reject });
      window.webkit.messageHandlers.encore.postMessage({ action, reqId, payload });
    });
  }

  fire(action, payload = {}) {
    if (!this.isNative) return;
    window.webkit.messageHandlers.encore.postMessage({ action, payload });
  }
}

// MARK: - Decorative Menu Attract-Mode Highway Pattern (Concept 1 Open 3D Stage)

const ATTRACT_PATTERN = [
  { beat: 0.0, lane: 0, dur: 0.0 },
  { beat: 0.5, lane: 2, dur: 0.0 },
  { beat: 1.0, lane: 1, dur: 0.0 },
  { beat: 1.5, lane: 3, dur: 0.35 },
  { beat: 2.25, lane: 4, dur: 0.0 },
  { beat: 2.75, lane: 2, dur: 0.45 },
  { beat: 3.5, lane: 0, dur: 0.0 },
  { beat: 4.0, lane: 1, dur: 0.0 },
  { beat: 4.5, lane: 3, dur: 0.0 },
  { beat: 5.0, lane: 4, dur: 0.55 },
  { beat: 6.0, lane: 2, dur: 0.0 },
  { beat: 6.5, lane: 0, dur: 0.35 },
  { beat: 7.25, lane: 1, dur: 0.0 },
  { beat: 7.75, lane: 3, dur: 0.0 },
];

// MARK: - Main ENCORE Application

class EncoreApp {
  constructor(bridge) {
    this.bridge = bridge;
    this.audio = new ShowAudio(bridge);
    this.campaign = new CampaignManager();
    this.arena = new GuitarArena3D(document.getElementById('stageViewport'), './assets');

    this.mode = 'menu';
    this.sessionType = null; // 'local' | 'live'
    this.isPractice = false;
    this.activeGig = null;
    this.lastLaunchParams = null;
    this.currentTrackMeta = { trackKey: '', title: '', artist: '', sourceType: 'demo' };

    this.clock = new AudioClock();
    this.transport = null;
    this.round = null;
    this._activeInstrument = 'guitar';
    this._lastMenuRenderMs = 0;

    // Pre-allocated attract-mode pools (zero per-frame GC allocations on Menu!)
    this._attractNotesPool = Array.from({ length: 32 }, () => ({
      id: 0, time: 0, lane: 0, duration: 0, isStarPower: false, isHopo: false,
      hit: false, missed: false, holding: false, holdProgress: 0,
    }));
    // Dedicated demo sustain never shares hit/hold state with pooled menu gems.
    this._demoHold = { lane: 1, time: 0, duration: 1.2, hit: true, holding: true };
    this._attractBeatsPool = Array.from({ length: 16 }, () => ({ time: 0, isMeasure: false }));
    this._attractNotesOut = [];
    this._attractBeatsOut = [];

    // Smooth 120Hz audio clock interpolation
    this.telemetry = {
      songTime: 0,
      duration: 0,
      bpm: 124,
      beatPhase: 0,
      energy: 0.18,
      peakLevel: 0,
      bufferFill: 1,
      playbackRate: 1.0,
      spectrum: new Float32Array(32),
      isPlaying: false,
    };
    this.lastFramePerfMs = performance.now();
    this.idlePhase = 0;
    this._lastTelemetrySongTime = 0;

    this.rhythm = new RhythmEngine({
      onPhoneApplied: edge => this.stageLink.applied(edge),
      onHit: (lane, judgment, isSP, isChord) => {
        this.paceRecorder?.record(this.rhythm.score);
        this.arena.triggerHit(lane, judgment, isSP);
        const label = judgment === 'perfect' ? 'PERFECT' : judgment === 'great' ? 'GREAT' : 'GOOD';
        this.hud.showJudgment(label, judgment, this.rhythm.lastHitOffset, this.rhythm.profile.good);
        this.bridge.fire('playSFX', { kind: isChord ? 'chord' : 'hit' });
      },
      onMiss: (lane) => {
        this.paceRecorder?.record(this.rhythm.score);
        if (lane >= 0) this.arena.triggerMiss(lane);
        this.hud.showJudgment('MISS', 'miss');
        this.bridge.fire('playSFX', { kind: 'miss' });
      },
      onStemActiveChange: (active) => {
        this.hud.setStemActive(active);
        if (!active && this._teachMute && this.mode === 'playing' && !this.rhythm.bigRockActive) {
          this._teachMute = false;
          this.hud.showBanner('Hit the next note to bring your part back', 'coach');
        }
        this.bridge.fire('setStemActive', { active });
      },
      onStrumVisual: (lanes) => {
        this.arena.triggerStrum(lanes);
      },
      onStarPowerActivate: () => {
        this.audio.surge();
        this.arena.triggerStarPowerActivate();
        this.hud.showBanner('STAR POWER OVERDRIVE!', 'starpower');
        this.bridge.fire('playSFX', { kind: 'starPower' });
      },
      onPhraseComplete: gain => {
        this.audio.phraseComplete();
        this.arena.effects?.phraseComplete();
        this.hud.showPhrase(gain, this.arena.reducedMotion);
      },
      onStreakBreak: () => this.audio.streakBreak(),
      onStarPowerReady: () => {
        this.audio.starPowerReady();
        this.coach.starPowerReady(this.rhythm);
      },
      onStreakMilestone: (streak) => {
        this.audio.crowd(Math.min(1, .42 + streak / 160));
        this.hud.showBanner(`${streak} NOTE STREAK!`, 'streak');
      },
      onSoloFinish: (result, age) => {
        this.hud.showSoloFinish(result, age);
        if (age < .5) this.arena.stageFinale?.trigger();
      },
      onDynamicHeatChange: (heat, newLookahead) => {
        this.arena.setHighwayConfig({ lookaheadSeconds: newLookahead, laneCount: this.rhythm.laneCount });
        if (this.sessionType === 'live') {
          this.bridge.fire('setDynamicHeat', { heat });
        }
      },
      onBigRockStart: () => {
        this.arena.stageFinale?.trigger();
        this.audio.crowd(.68);
      },
      onBigRockHit: (lane) => {
        this.arena.triggerBigRockHit(lane);
        this.bridge.fire('playSFX', { kind: 'hit' });
      },
      onBigRockFinish: (bonus) => {
        this.audio.crowd();
        this.arena.triggerBigRockFinish();
        this.hud.showBanner(`BIG ROCK BONUS +${bonus.toLocaleString()}!`, 'bre');
        this.bridge.fire('playSFX', { kind: 'breFinish' });
      },
      onWhammyAudio: (amount) => {
        this.bridge.fire('setWhammy', { amount });
      },
      onSongFailed: () => {
        this._finishSession('failed');
      },
    });

    this.input = new InputManager({
      nativeTime: (hostTime) => this.clock.nativeTime(hostTime),
      isStale: (ms) => this.mode === 'playing' && (this._seeking || ms < this.clock.startMs),
      onFretChange: (lane, pressed, ms) => this._input(ms, 'fret', lane, pressed),
      onStrum: (ms) => this._input(ms, 'strum'),
      onStarPower: (ms) => this._input(ms, 'starPower'),
      onWhammy: (amount, ms) => this._input(ms, 'whammy', amount),
      onInputKindChanged: () => {
        this._syncHintLabels();
        this.menus._renderFooterHints();
      },
      onSettings: () => this.openSettings(),
      onCalibrationInput: (device, code, ms) => this.menus.calibration.input(device, code, ms),
      performanceMode: () => {
        if (this.mode !== 'playing' || this._drainUntil != null) return null;
        return this.isPractice ? 'practice' : 'ranked';
      },
      onPracticeCommand: command => this.hud.practiceCommand(command),
      onRestartProgress: ms => this.hud.showRestartProgress(ms),
      onQuickRestart: () => this.restartSession(),
      onPause: () => {
        // Top modal consumes Escape first — never resume gameplay behind an open Controls modal!
        if (this.menus.isSettingsOpen()) {
          this.menus.closeSettings();
          return;
        }
        if (this.mode === 'playing') this.pauseGame();
        else if (this.mode === 'paused') this.resumeGame();
      },
      onMenuGamepadButton: (btn) => {
        if (this.stageLink.panel.open) {
          if (btn === 'B') this.stageLink.panel.close();
          return true;
        }
        if (this.mode === 'soundcheck') return this.firstShow.control(btn, true);
        if (this.mode === 'menu') {
          window.dispatchEvent(new Event('encore:controller'));
          this.audio.tick();
        }
        return !['menu', 'playing', 'paused', 'results'].includes(this.mode)
          || this.menus.handleConsoleNav(btn, this.mode);
      },
      onMenuKeyDown: (code) => {
        if (this.mode === 'soundcheck') return this.firstShow.control(code, false);
        if (this.mode === 'loading' || this.mode === 'stopping' || this.mode === 'resuming') return true;
        if (this.menus.isSettingsOpen()) {
          if (code === 'Escape') {
            this.menus.closeSettings();
            return true;
          }
          return false;
        }
        if (this.mode === 'menu') return this.menus.handleHubKey(code);
        if (code === 'KeyR' && (this.mode === 'paused' || this.mode === 'results')) {
          this.restartSession();
          return true;
        }
        if (code === 'KeyX' && this.mode === 'paused' && this.isPractice) {
          this.playFullSong();
          return true;
        }
        if (this.mode === 'results') {
          if (code.startsWith('Arrow')) return this.menus.handleConsoleNav('DPad' + code.slice(5), this.mode);
          if (code === 'Enter') {
            this.menus.playResultsPrimary();
            return true;
          }
          if (code === 'Escape') {
            this.returnToMenu();
            return true;
          }
        }
        return false;
      },
      onControllersChanged: (ctrls) => {
        this.menus.setControllers(ctrls);
        this._syncHintLabels();
      },
      onBindingsChanged: () => this._syncHintLabels(),
    });

    this.hud = new GameHUD(document.getElementById('hudMount'), {
      onPause: () => this.pauseGame(),
      onLiveInstrumentChange: inst => this._chooseLiveInstrument(inst),
      onPracticeSectionChange: (section, loopOn) => this._practiceLoop(section, loopOn, true),
      onPracticeLoopToggle: (section, loopOn) => this._practiceLoop(section, loopOn, false),
      onPracticeRestartSection: (section) => this._practiceLoop(section, this.practiceLoopOn, true),
      onPracticeRateChange: (rate) => this._practiceRate(rate),
      onFullSong: () => this.playFullSong(),
    });

    this.menus = new GameMenus(document.getElementById('menuMount'), this.campaign, {
      onRefreshApps: background => this.refreshAudioApps(background),
      onPreviewNowPlaying: sourceId => this.bridge.call('previewNowPlaying', { sourceId }),
      onTrackArtwork: request => this.bridge.call('trackArtwork', request),
      startCalibration: async () => {
        this.audio.stopPreview();
        const track = await this.bridge.call('startCalibrationTrack');
        if (track?.start) return this.clock.nativeTime(track.hostTime) + (track.start - track.hostTime) * 1000;
      },
      stopCalibration: () => this.bridge.fire('stopCalibrationTrack'),
      onImportFile: () => this.importAudioFile(),
      onScanMusicFolder: () => this.scanMusicFolderForTour(),
      onFetchAppleMusic: (opts) => this.fetchAppleMusicForTour(opts),
      onApplyAppleMusicPlaylist: (pl) => this.applyAppleMusicPlaylist(pl),
      onBrowseAppleMusicPlaylist: (pl) => this.browseAppleMusicPlaylist(pl),
      onStartAppleMusicSong: (track, settings) => this.startAppleMusicSong(track, settings, null),
      onStartCampaignGig: (gig, settings) => this.playTour(gig, settings),
      onTicket: payload => this.bridge.call('concertTicket', payload),
      onStopPreview: () => this.audio.stopPreview(),
      onRemoveTrack: trackId => this.bridge.call('removeLocalTrack', { trackId }),
      onMenuSelection: (track) => {
        if (this.menuReady && this.mode === 'menu' && !this.menus.isSettingsOpen()) this.audio.select(track);
      },
      onStartLive: (params) => this.startLiveSession(params, null),
      onStartTrack: (params) => this.startLocalTrack(params, null),
      onPreviewVenue: (venueId) => {
        const moved = venueId !== this.arena.venue;
        this.arena.setVenue(venueId);
        if (this.mode === 'menu') {
          this.audio.setVenue(venueId);
          if (moved && this.menuReady) this.arena.startEntrance();
        }
      },
      onPreviewModifier: (mod) => this.arena.setModifier(mod),
      onGearChanged: (gear) => this.arena.setGear(gear),
      onGearShowcase: (options) => this.arena.setGearShowcase(options),
      onResume: () => this.resumeGame(),
      onRestart: () => this.restartSession(),
      onFullSong: () => this.playFullSong(),
      onPracticeSection: section => this._practiceSection(section),
      onRequestAutomation: async (sourceId) => {
        const result = await this.bridge.call('requestAutomation', { sourceId });
        await this.refreshPermissions();
        return result;
      },
      onQuitToMenu: () => this.returnToMenu(),
      onToggleFullscreen: () => this.bridge.call('toggleFullscreen'),
      onOpenPrivacy: () => this.bridge.call('openAudioPrivacySettings'),
      onOpenAutomationPrivacy: () => this.bridge.call('openAutomationPrivacySettings'),
      onSettingsChanged: (settings) => this._applySettings(settings),
      getBindings: () => this.input.bindings,
      getInputKind: () => this.input.lastInputKind,
      onPreset: (device, preset) => this.input.applyPreset(device, preset),
      onStartRemap: (dev, action, laneIdx) => this.input.startRemapCapture(dev, action, laneIdx),
      onCancelRemap: () => this.input.cancelRemapCapture(),
      onResetBindings: () => this.input.resetBindings(),
    });
    this.firstShow = new FirstShow(this.arena, this.input, this.audio);
    this.stageLink = new StageLink(this);
    this.coach = new ShowCoach(this.input, this.hud);
    this.needsCheck = firstRun() && !this.campaign.hasPlayed(OPENING_TRACK);
    this.menus.root.querySelector('#gigCoach').onclick = () => {
      this.needsCheck = true;
      this.menus.triggerPrimaryAction();
    };
    const menuAudio = this.menus.root.querySelector('#menuAudioCheck');
    menuAudio.checked = this.audio.enabled;
    menuAudio.onchange = () => this.audio.setEnabled(menuAudio.checked);
    this.menus.root.addEventListener('click', event => {
      if (!event.target.closest('button')) return;
      if (this.mode === 'menu' && !this.menus.isSettingsOpen()) this.audio.tick();
      else this.audio.stopPreview();
    });
  }

  async init() {
    this.arena.quality = this.menus.settings.graphicsQuality || 'balanced';
    this.arena.setVenue(this.menus.selectedVenueId || 'garage');
    this.arena.setGear(this.campaign.equippedGear);
    await this.arena.init();
    this.arena.setMenuCamera(true);
    this._previewHighway();
    this.input.init();

    // Register native callbacks
    window.__onNativeSettings = () => this.openSettings();
    window.__onNativeTelemetry = (t) => this._handleNativeTelemetry(t);
    window.__onNativeNowPlaying = (info) => this._handleNowPlayingUpdate(info);
    window.__onNativeAudioDrag = active => this.menus.root.querySelector('#audioDrop').classList.toggle('hidden', !active);
    window.__onNativeTracksImported = (added) => {
      if (Array.isArray(added) && added.length > 0) this._refreshTracksAndSelect(added[0].id);
    };
    window.__onNativeFolderScanned = (scanned) => {
      if (Array.isArray(scanned) && scanned.length > 0) {
        this.campaign.setTourLibrary(`Mac Library (${scanned.length} tracks)`, scanned);
        this._refreshTracksAndSelect(null);
        this.menus.switchTab('tour');
      }
    };

    // Automated visual verification hooks (--capture-mode <menu|live|library|apple_music|automix|gear|gameplay|practice|bre|stadium>)
    window.__encoreDebugMode = async (captureMode) => {
      if (captureMode === 'gear' || captureMode === 'live' || captureMode === 'library') {
        this.menus.switchTab(captureMode);
      } else if (captureMode === 'apple_music') {
        this.menus.switchTab('library');
        this.menus.switchLibrarySource('apple_music');
        await this.fetchAppleMusicForTour({ target: 'library', silent: true });
      } else if (captureMode === 'automix') {
        this.menus.openAutomixGuide();
      } else if (captureMode === 'settings') {
        this.menus.root.querySelector('#openSettingsBtn')?.click();
      } else if (captureMode === 'gameplay' || captureMode === 'stadium') {
        await this.startLocalTrack({
          trackId: 'demo-overdrive-apex',
          venueId: 'garage',
          instrument: 'guitar',
          difficulty: 'expert',
          playStyle: 'tap',
          modifier: captureMode === 'stadium' ? 'pyro' : 'none',
          dynamicIntensity: true,
          noFail: true,
          calibrationMs: 0,
          speedMultiplier: 1.0,
          volume: 0.0,
          showHints: true,
          practice: false,
        }, null);
        this.arena.setGear({ fretboardSkin: captureMode === 'stadium' ? 'obsidian' : 'maple', flameTheme: 'classic' });
      } else if (captureMode === 'practice') {
        await this.startLocalTrack({
          trackId: 'demo-cinder-chrome',
          venueId: 'garage',
          instrument: 'guitar',
          difficulty: 'hard',
          playStyle: 'tap',
          modifier: 'none',
          dynamicIntensity: false,
          noFail: true,
          calibrationMs: 0,
          speedMultiplier: 1.0,
          volume: 0.0,
          showHints: true,
          practice: true,
        }, null);
      } else if (captureMode === 'bre') {
        await this.startLocalTrack({
          trackId: 'demo-cinder-chrome',
          venueId: 'garage',
          instrument: 'guitar',
          difficulty: 'hard',
          playStyle: 'tap',
          modifier: 'pyro',
          dynamicIntensity: true,
          noFail: true,
          calibrationMs: 0,
          speedMultiplier: 1.0,
          volume: 0.0,
          showHints: true,
          practice: false,
        }, null);
      }
      // Debug captures can preview locked scenery without changing campaign saves.
      const venues = { gameplay: 'arena', stadium: 'stadium', practice: 'theater', bre: 'stadium' };
      if (venues[captureMode]) this.arena.setVenue(venues[captureMode]);
    };

    window.__encoreForceRender = (captureMode = 'menu') => {
      if (captureMode === 'gameplay' || captureMode === 'stadium' || captureMode === 'practice') {
        this.rhythm.score = 48250;
        this.rhythm.streak = 42;
        this.rhythm.maxStreak = 42;
        this.rhythm.perfectCount = 39;
        this.rhythm.greatCount = 3;
        this.rhythm.missedCount = 0;
        this.rhythm.multiplier = 4;
        this.rhythm.rockMeter = 0.86;
        this.rhythm.starPowerCharge = 0.72;
        this.rhythm.heat = 0.85;
        this.rhythm.fretsPressed[0] = true;
        this.rhythm.fretsPressed[2] = true;
        this.arena.triggerHit(2, 'perfect', false);
        this.hud.showJudgment('PERFECT', 'perfect');
      } else if (captureMode === 'bre') {
        this.rhythm.bigRockWindow = { startTime: 0, endTime: 100, finishNoteTime: 105 };
        this.rhythm.notes = [];
        this.rhythm.bigRockActive = true;
        this.rhythm.bigRockProgress = 0.65;
        this.rhythm.breBankedScore = 14880;
        this.rhythm.score = 86400;
        this.rhythm.streak = 58;
        this.rhythm.perfectCount = 54;
        this.rhythm.greatCount = 4;
        this.rhythm.missedCount = 0;
        this.rhythm.multiplier = 4;
        this.rhythm.rockMeter = 0.94;
        this.rhythm.starPowerCharge = 0.85;
        this.arena.triggerBigRockHit(1);
        this.arena.triggerBigRockHit(3);
      }
      for (let i = 0; i < 40; i++) {
        this._renderStep(performance.now() + i * 16.67, 1 / 60);
      }
    };

    if (this.bridge.isNative) {
      const initData = await this.bridge.call('getInitialState');
      if (initData) {
        this.campaign.reconcileLocalTracks(initData.tracks || []);
        this.menus.setTracks(initData.tracks || []);
        this.menus.setAudioApps(initData.audioApps || []);
        this.input.setControllers(initData.controllers || []);
      }
      await this.refreshPermissions();

      // Re-check permissions & Mac audio apps automatically when returning from System Settings!
      window.addEventListener('focus', () => {
        if (this.mode === 'menu') {
          this.refreshAudioApps();
        }
      });
    }

    this._applySettings(this.menus.settings);
    this._syncHintLabels();
    this._startRenderLoop();
    this.menuReady = true;
    window.__onNativeChallenge = code => {
      if (!code || readChallenge(code)?.code !== code) return;
      // A link opened during a song waits for the Hub. Never stop playback
      // or launch from a URL without the player's confirmation.
      this.pendingChallenge = code;
      if (this.mode === 'menu' || this.mode === 'results') this._previewChallenge();
    };
    this.bridge.fire('challengeReady');
    this.arena.startEntrance();
    revealStage(this.audio, this.menus.settings.reducedMotion);
  }

  _previewChallenge() {
    if (!this.pendingChallenge) return;
    this.menus.closeSettings();
    this.menus.tickets.openChallenge(this.pendingChallenge);
    this.pendingChallenge = null;
  }

  async refreshPermissions() {
    if (!this.bridge.isNative) return;
    try {
      const perm = await this.bridge.call('getPermissionStatus');
      if (perm) this.menus.setPermissionStatus(perm);
    } catch (_) {}
  }

  async refreshAudioApps(background = false) {
    if (!this.bridge.isNative) return;
    const apps = await this.bridge.call('listAudioApps').catch(() => null);
    if (background && !this.menus.sources.visible) return;
    if (Array.isArray(apps)) this.menus.setAudioApps(apps);
    if (!background) this.refreshPermissions();
  }

  async importAudioFile() {
    if (!this.bridge.isNative) return;
    this.menus.showLoading('Importing & Analyzing Audio...', 'Computing BPM & Shred Rating');
    const added = await this.bridge.call('pickAudioFile');
    this.menus.hideLoading();
    if (Array.isArray(added) && added.length > 0) {
      await this._refreshTracksAndSelect(added[0].id);
    }
  }

  async scanMusicFolderForTour() {
    if (!this.bridge.isNative) return;
    this.menus.showLoading('Scanning Music Library for World Tour...', 'Analyzing BPM & guitar shred intensity to craft 5 ascending venues');
    try {
      const scanned = await this.bridge.call('scanMusicFolder', { useDefaultMusic: false });
      this.menus.hideLoading();
      if (Array.isArray(scanned) && scanned.length > 0) {
        this.campaign.setTourLibrary(`Mac Library (${scanned.length} tracks)`, scanned);
        const initData = await this.bridge.call('getInitialState');
        if (initData?.tracks) this.menus.setTracks(initData.tracks);
        this.menus.switchTab('tour');
      }
    } catch (err) {
      this.menus.hideLoading();
      this.menus.showError(err?.message || 'Folder scan failed.');
    }
  }

  async fetchAppleMusicForTour({ target = 'tour', silent = false } = {}) {
    if (!this.bridge.isNative) return;
    this.menus.clearError();
    if (!silent) {
      this.menus.showLoading('Connecting to Apple Music...', 'Checking macOS Automation permission & loading your playlists');
    }
    try {
      const resp = await this.bridge.call('fetchAppleMusicPlaylists');
      if (!silent) this.menus.hideLoading();
      this.refreshPermissions();
      if (!resp || !resp.ok) {
        const permKind = (resp?.permissionStatus === 'denied' || resp?.permissionStatus === 'notDetermined')
          ? 'automation'
          : 'general';
        if (!silent) {
          this.menus.showError(
            resp?.error || 'Could not connect to Apple Music. Allow Automation permission for Encore in System Settings.',
            { kind: permKind, onRetry: () => this.fetchAppleMusicForTour({ target }) }
          );
        }
        return;
      }
      this.menus.showAppleMusicPlaylists(resp.playlists || [], { target });
    } catch (err) {
      if (!silent) this.menus.hideLoading();
      if (!silent) {
        this.menus.showError(err?.message || 'Could not read Apple Music playlists.', {
          kind: 'automation',
          onRetry: () => this.fetchAppleMusicForTour({ target }),
        });
      }
    }
  }

  async browseAppleMusicPlaylist(pl) {
    if (!this.bridge.isNative || !pl) return;
    this.menus.clearError();
    this.menus.showLoading(`Loading "${pl.name}"...`, 'Fetching tracks from Apple Music');
    try {
      const resp = await this.bridge.call('loadAppleMusicPlaylistTracks', {
        playlistId: pl.id || '__LIBRARY__',
        playlistName: pl.name || 'Apple Music',
      });
      this.menus.hideLoading();
      if (!resp || !resp.ok) {
        const permKind = resp?.permissionStatus === 'denied' ? 'automation' : 'general';
        this.menus.showError(resp?.error || 'Could not load tracks from that Apple Music playlist.', {
          kind: permKind,
          onRetry: () => this.browseAppleMusicPlaylist(pl),
        });
        return;
      }
      this.menus.setAppleMusicBrowserTracks(pl.id || '__LIBRARY__', resp.playlistName, resp.tracks || []);
    } catch (err) {
      this.menus.hideLoading();
      this.menus.showError(err?.message || 'Failed to load Apple Music playlist tracks.', {
        kind: 'automation',
        onRetry: () => this.browseAppleMusicPlaylist(pl),
      });
    }
  }

  async applyAppleMusicPlaylist(pl) {
    if (!this.bridge.isNative || !pl) return;
    this.menus.clearError();
    this.menus.showLoading(`Loading "${pl.name}"...`, 'Analyzing tracks to build your 5-venue World Tour');
    try {
      const resp = await this.bridge.call('loadAppleMusicPlaylistTracks', {
        playlistId: pl.id || '__LIBRARY__',
        playlistName: pl.name || 'Apple Music',
      });
      this.menus.hideLoading();
      if (!resp || !resp.ok || !Array.isArray(resp.tracks) || !resp.tracks.length) {
        const permKind = resp?.permissionStatus === 'denied' ? 'automation' : 'general';
        this.menus.showError(resp?.error || 'Could not load tracks from that Apple Music playlist.', {
          kind: permKind,
          onRetry: () => this.applyAppleMusicPlaylist(pl),
        });
        return;
      }
      this.campaign.setTourLibrary(`Apple Music: ${resp.playlistName}`, resp.tracks);
      this.menus.setAppleMusicBrowserTracks(pl.id || '__LIBRARY__', resp.playlistName, resp.tracks);
      this.menus.hideAppleMusicPlaylistBar();
      this.menus.refreshCampaignViews();
    } catch (err) {
      this.menus.hideLoading();
      this.menus.showError(err?.message || 'Failed to load Apple Music playlist tracks.', {
        kind: 'automation',
        onRetry: () => this.applyAppleMusicPlaylist(pl),
      });
    }
  }

  async _refreshTracksAndSelect(trackId) {
    const initData = await this.bridge.call('getInitialState');
    if (initData?.tracks) {
      this.campaign.reconcileLocalTracks(initData.tracks);
      this.menus.setTracks(initData.tracks, trackId);
      if (trackId) this.menus.switchToLibraryTab(trackId);
    }
  }

  _applySettings(settings) {
    const { reducedMotion, dimStage, graphicsQuality, volume, playStyle, noFail, calibrationMs, speedMultiplier } = settings;
    this.arena.setAccessibility({ reducedMotion, dimStage, plainButtons: settings.plainButtons });
    this.audio.setVolume(volume);
    document.body.classList.toggle('reduced-motion', reducedMotion);
    if (graphicsQuality) this.arena.setQuality(graphicsQuality);
    this.bridge.fire('setVolume', { volume });
    if (this.mode === 'menu') {
      this._previewHighway();
      if (this.menus.activeTab !== 'tour') this.arena.setModifier(settings.modifier || 'none');
    } else if (this.mode === 'paused' || this.mode === 'playing') {
      // Chart, Tour tier, modifier, venue and practice state stay locked until a new launch.
      const challenge = this.transport.params.challenge;
      const style = challenge ? this.transport.params.playStyle : playStyle;
      const failRule = challenge ? this.transport.params.noFail : noFail;
      const oldStyle = this.rhythm.playStyle, oldFail = this.rhythm.noFail;
      this.stageLink.engine.applySettings({ playStyle: style, noFail: failRule, calibrationMs, speedMultiplier });
      if (oldStyle !== this.rhythm.playStyle || oldFail !== this.rhythm.noFail) this.round?.markRulesChanged();
      this.hud.setPlayStyle(style);
      this.transport.autoPause = settings.autoPauseStreaming !== false;
      this.arena.setHighwayConfig(this.rhythm);
      this._showLiveMeta();
      this._redrawPaused = this.mode === 'paused';
    }
    this._syncHintLabels();
  }

  _previewHighway() {
    const gig = this.menus.activeTab === 'tour' && this.menus._getSelectedGig();
    const settings = this.menus.settings;
    const difficulty = gig ? this.menus.tourSetup(gig).difficulty : settings.difficulty;
    const profile = DIFFICULTY_PROFILES[difficulty] || DIFFICULTY_PROFILES.medium;
    const laneCount = this.arena.gearFocus ? 5 : profile.lanes;
    const lookaheadSeconds = this.arena.gearFocus ? 3.4 : initialTravel(profile, settings);
    if (this._previewLanes !== laneCount || this._previewLookahead !== lookaheadSeconds) {
      this._previewLanes = laneCount;
      this._previewLookahead = lookaheadSeconds;
      this.arena.setHighwayConfig({ lookaheadSeconds, laneCount });
    }
  }

  _syncHintLabels() {
    const { showHints, plainButtons, showTimingBar } = this.menus.settings;
    if (this.isPractice) this.hud.setPracticeHints(this.input.bindings);
    this.hud.setTimingBar(showTimingBar);
    this.hud.setLaneHints(this.input.getLaneHintLabels(), showHints, this.rhythm.laneCount, plainButtons);
    this.hud.setStarPowerHintKey(this.input.getActionHint('starPower'));
  }

  _input(ms, action, value, pressed) {
    if (this.mode === 'soundcheck') return this.firstShow.handle(action, value, pressed);
    if (this.mode !== 'playing' || this._seeking) return;
    const time = this.clock.at(ms);
    if (time != null && !(this._localCountIn && time < 0)) this.rhythm.queueInput(time, action, value, pressed);
  }

  // MARK: - Session launch

  playTour(gig, settings) {
    if (settings.practice || this.mode !== 'menu' || !this.needsCheck || gig.track?.id !== OPENING_TRACK) {
      return this.startCampaignGig(gig, settings);
    }
    this.mode = 'soundcheck';
    this.menus.hideMainMenu();
    this._previewLanes = null;
    this.firstShow.begin(settings, play => {
      if (!play) return this.returnToMenu();
      this.needsCheck = false;
      this.mode = 'menu';
      this.startCampaignGig(gig, settings);
    });
  }

  startCampaignGig(gig, settings) {
    if (gig.isLiveContract) return this.startLiveSession(settings, gig);
    const track = gig.track;
    if (track?.sourceType === 'apple_music') return this.startAppleMusicSong(track, settings, gig);
    if (track?.id) return this.startLocalTrack({ ...settings, trackId: track.id, filePath: track.filePath }, gig);
  }

  startAppleMusicSong(track, settings, gig = null) {
    if (!track?.persistentId) return;
    return this.startLiveSession({
      ...settings,
      sourceId: 'app:com.apple.Music',
      sourceName: 'Apple Music',
      singleTrack: {
        expectedTrackKey: `live::${(track.artist || '').toLowerCase()}::${track.title.toLowerCase()}`,
        title: track.title,
        artist: track.artist,
        persistentId: track.persistentId,
        duration: track.duration,
      },
    }, gig);
  }

  startLocalTrack(params, gig = null) {
    const track = this.menus.tracks.find((t) => t.id === params.trackId);
    const filePath = params.filePath || track?.filePath || gig?.track?.filePath || null;
    return this._launch('local', { ...params, filePath }, gig);
  }

  startLiveSession(params, gig = null) {
    return this._launch('live', params, gig);
  }

  async _launch(type, settings, gig, replacing = false) {
    if (!['menu', 'paused', 'results'].includes(this.mode) && !(replacing && this.mode === 'playing')) return;
    this.menus.calibration.stop();
    const launch = this._pendingLaunch = {};
    const previous = this.transport;
    this.audio.stopPreview();
    this.mode = 'loading';
    this._controllerFeedback();
    this.input.clearInputs();
    this.stageLink.engine.clearInputs();
    this.menus.showLoading(
      type === 'live' ? 'Connecting to Mac Audio…' : settings.practice ? 'Preparing Riff Repeater…' : 'Preparing your track…',
      type === 'live' ? settings.sourceName : 'Separating stems and charting notes'
    );
    try {
      await previous?.close();
      if (launch !== this._pendingLaunch) return;
      const params = launchConfig(type, settings, gig, this.campaign);
      params.localCountIn = type === 'local' && !params.practice && this.menus.settings.localCountIn;
      const transport = this.transport = new SessionTransport(this.bridge, type, params);
      this.lastLaunchParams = { type, params, gig };
      this._activeInstrument = params.instrument;
      this.activeGig = gig;
      this.isPractice = params.practice;
      this._seeking = null;
      this._drainUntil = null;
      this._playFrame = null;
      this._pendingLiveResumeIgnore = false;
      this.practiceSection = null;
      this.practiceLoopOn = true;
      this.paceRecorder = null;
      this._setCountIn('');
      this.rhythm.reset();
      this.rhythm.configure(params);
      this.arena.setVenue(params.venueId);
      this.arena.setGear(this.campaign.equippedGear);
      this.arena.setModifier(this.rhythm.modifier);
      this.arena.setHighwayConfig(this.rhythm);
      this._previewLanes = null;
      this.bridge.fire('setVolume', { volume: params.volume });
      this._delaySeconds = liveDelaySeconds(params);
      const payload = await transport.start(this._delaySeconds || this.rhythm.lookaheadSeconds);
      if (transport.closed || this.transport !== transport) return;
      if (launch.error) throw launch.error;
      this.sessionType = type;
      this.audio.begin(type, params.venueId);
      const isLive = type === 'live';
      const track = payload.track;
      this._teachMute = !!payload.stemSeparated && track?.id === OPENING_TRACK && params.showHints && !this.isPractice;
      this._lastSection = null;
      const single = params.singleTrack;
      if (isLive) {
        this.rhythm.startLiveSession();
        this.currentTrackMeta = single ? {
          trackKey: single.expectedTrackKey, title: single.title, artist: single.artist || 'Apple Music',
          sourceType: 'live', isNowPlaying: true,
        } : this._liveMeta();
      } else {
        this.rhythm.loadChart(payload);
        this.currentTrackMeta = { trackKey: track.id, title: track.title, artist: track.artist, sourceType: track.sourceType };
      }

      this._localCountIn = params.localCountIn && track?.sourceType === 'local';
      const startTime = this.isPractice ? await this._setupPractice(params, track.duration)
        : this._localCountIn ? -240 / track.bpm : -this._delaySeconds;
      if (transport.closed || this.transport !== transport) return;
      this.rhythm.songTime = startTime;
      this._newRound(Math.max(0, startTime));
      this.telemetry.spectrum.fill(0);
      this.telemetry = {
        ...this.telemetry,
        energy: 0, peakLevel: 0,
        songTime: startTime, duration: track?.duration || 0, bpm: track?.bpm || 120,
        playbackRate: params.playbackRate, isPlaying: true, bufferFill: this._delaySeconds ? 0 : 1,
      };
      this._lastTelemetrySongTime = startTime;
      this.clock.reset(startTime, params.playbackRate);
      this.input.clearInputs();
      this.menus.hideMainMenu();
      this.menus.hideLoading();
      this.menus.hideResults();
      this.menus.hidePause();
      this.arena.setMenuCamera(false);
      this.mode = 'playing';
      const house = !this.isPractice && this.currentTrackMeta.sourceType === 'demo';
      if (house) this.paceRecorder = new PaceRecorder(this.rhythm.notes);
      const rival = house && params.challenge;
      if (rival) this.campaign.recordRival(rival, setupLabel(rival.rules));
      this.hud.show({
        ...params,
        hudTrim: this.campaign.state.equippedHudTrim,
        seal: this.campaign.state.equippedSeal,
        pace: rival ? ghostPace(this.rhythm.notes, rival) : null,
        ...this.currentTrackMeta,
        isLive,
        delaySeconds: this._delaySeconds,
        isPractice: this.isPractice,
        duration: this.telemetry.duration,
        sections: this.rhythm.sections,
        bigRockWindow: this.rhythm.bigRockWindow,
        practiceSectionIndex: this.practiceSectionIndex,
        practiceLoopOn: this.practiceLoopOn,
        stemSeparated: !!payload.stemSeparated,
      });
      this._syncHintLabels();
      // Present the new chart and matching HUD together, even when WebKit
      // defers the next animation frame after a focus or window change.
      this._renderStep(performance.now(), 0);
      if (params.challenge && !this.isPractice) {
        this.hud.showBanner('Beat ' + params.challenge.score.toLocaleString() + ' points', 'coach');
      }
      if (isLive) {
        this._showLiveMeta();
        if (!params.exactSync) this.hud.showBanner(gig ? gig.title.toUpperCase() : 'LIVE BEAT-LOCK ACTIVE!', 'starpower');
      }
    } catch (err) {
      if (launch !== this._pendingLaunch) return;
      await this.returnToMenu();
      const kind = err.kind || (/screen|recording|system audio|OSStatus|audio tap/i.test(err.message) ? 'audio' : 'general');
      this.menus.showError(err.message || 'Could not start the song.', {
        kind, onRetry: () => this._launch(type, settings, gig),
      });
    }
  }

  _currentParams() {
    const { playStyle, noFail, calibrationMs, speedMultiplier, volume, showHints, autoPauseStreaming } = this.menus.settings;
    const { params } = this.lastLaunchParams;
    return {
      ...params,
      playStyle: params.challenge ? params.playStyle : playStyle,
      noFail: params.challenge ? params.noFail : noFail,
      calibrationMs, speedMultiplier, volume, showHints, autoPauseStreaming,
      instrument: this._activeInstrument,
      playbackRate: this.telemetry.playbackRate,
      practiceSection: this.practiceSection,
      practiceLoopOn: this.practiceLoopOn,
    };
  }

  restartSession() {
    if (!this.lastLaunchParams) return this.returnToMenu();
    const { type, gig } = this.lastLaunchParams;
    return this._launch(type, this._currentParams(), gig, true);
  }

  // MARK: - Riff Repeater

  playFullSong() {
    if (!this.isPractice || !['playing', 'paused'].includes(this.mode)) return;
    return this._launch('local', fullSongConfig(this._currentParams()), this.activeGig, true);
  }

  _practiceSection(section) {
    if (this.mode !== 'results' || !section) return;
    return this.startLocalTrack({
      ...this._currentParams(), practice: true, practiceSection: section,
      practiceLoopOn: true, playbackRate: 0.7,
    }, this.activeGig);
  }

  async _setupPractice(params, duration) {
    const sections = this.rhythm.sections;
    const rehearsal = params.rehearsal && rehearsalSection(this.rhythm.notes, duration);
    if (rehearsal) sections.unshift(rehearsal);
    const target = params.practiceSection || rehearsal;
    const selected = target && target.id !== 'full'
      && (sections.find((s) => s.id === target.id) || sectionAt(sections, target.startTime));
    const section = selected || { id: 'full', startTime: 0, endTime: duration > 2 ? duration - 0.15 : null };
    this.practiceSectionIndex = selected ? sections.indexOf(selected) + 1 : 0;
    return this._practiceLoop(section, params.practiceLoopOn !== false, !!selected);
  }

  async _practiceLoop(section, loopOn, seek) {
    if (!this.isPractice || !section) return 0;
    const transport = this.transport;
    this.practiceSection = section;
    this.practiceLoopOn = loopOn;
    const loopStart = Math.max(0, section.startTime - 1);
    const request = this.bridge.call('setPracticeLoop', {
      loopStart, loopEnd: loopOn ? section.endTime : null, seekNow: seek,
    });
    if (seek) {
      this._seeking = request;
      this.input.clearInputs();
      this.stageLink.engine.resetNotesFrom(section.startTime, true, loopStart);
      this.hud.clearHitFeedback();
      this.clock.reset(loopStart, 0);
    }
    try {
      await request;
    } catch (err) {
      if (transport.closed || (seek && request !== this._seeking)) return;
      this._seeking = null;
      if (this.mode === 'loading') throw err;
      return this._finishSession('interrupted', err.message);
    }
    if (!transport.closed && seek && request === this._seeking) {
      this._seeking = null;
      this._lastTelemetrySongTime = this.telemetry.songTime = loopStart;
      this.clock.reset(loopStart, this.mode === 'playing' ? this.telemetry.playbackRate : 0);
    }
    return loopStart;
  }

  _practiceRate(rate) {
    if (!this.isPractice || this.mode !== 'playing') return;
    const now = performance.now();
    const time = this.clock.at(now);
    this._advancePlayers(time);
    this.clock.reset(time, rate, now);
    this.telemetry.playbackRate = rate;
    const transport = this.transport;
    this.bridge.call('setPracticeRate', { rate }).catch((err) => {
      if (!transport.closed) this._finishSession('interrupted', err.message);
    });
  }

  _finishPracticePass(sample) {
    // Native looping seeks the audio first. Flush the last queued frets
    // against the old pass before clearing notes for the new count-in.
    const section = this.practiceSection;
    this._advancePlayers(section.endTime);
    const accuracy = this.hud.stepUp ? this.rhythm.practiceAccuracy(section) : null;
    const rate = masteryRate(sample.playbackRate, accuracy, this.practiceLoopOn, this.hud.stepUp);
    this.input.clearInputs();
    this.stageLink.engine.resetNotesFrom(section.startTime, false, sample.songTime);
    this.hud.clearHitFeedback();
    this.clock.reset(sample.songTime, sample.playbackRate, this.clock.sampleMs);
    if (rate !== sample.playbackRate) {
      this._practiceRate(rate);
      this.hud.setPracticeRateUI(rate);
      this.hud.showBanner(`STEPPING UP TO ${Math.round(rate * 100)}%!`, 'starpower');
    }
    return rate;
  }

  _setCountIn(text) {
    if (this._countIn === text) return;
    this._countIn = text;
    this.hud.showCountIn(text);
  }

  // MARK: - One round per song

  _chooseLiveInstrument(requested = this._activeInstrument) {
    if (this.mode !== 'playing' || this.sessionType !== 'live' || this._drainUntil != null) return;
    const { queuedInstrument } = this.round;
    const choice = this.round.requestInstrument(this._activeInstrument, requested, this.rhythm.getSummary());
    if (choice !== this._activeInstrument) this._applyLiveInstrument(choice);
    this.hud.setLiveSwitch(this.round.queuedInstrument, this.round.rulesChanged, !!(queuedInstrument || this.round.queuedInstrument));
  }

  _applyLiveInstrument(instrument) {
    this._activeInstrument = this.menus.settings.instrument = instrument;
    this.hud.setInstrument(instrument);
    this.bridge.fire('updateLiveSettings', {
      instrument, difficulty: this.rhythm.difficulty, dynamicIntensity: this.rhythm.dynamicIntensity,
    });
  }

  _liveMeta(info) {
    const { sourceId, sourceName, exactSync } = this.transport.params;
    return info ? {
      trackKey: info.trackKey, title: info.title, artist: [info.artist, info.app].filter(Boolean).join(' • '),
      sourceType: 'live', isNowPlaying: true,
    } : {
      trackKey: `live::${sourceId}`, title: `Live · ${sourceName}`,
      artist: exactSync ? 'Exact Sync' : 'Unmuted Live', sourceType: 'live', isNowPlaying: false,
    };
  }

  _newRound(startTime) {
    this.stageLink.engine.begin();
    this.round = new SongRound({
      type: this.sessionType, gig: this.activeGig, practice: this.isPractice,
      meta: this.currentTrackMeta, singleTrack: this.transport.params.singleTrack,
      noteCount: this.rhythm.notes.length, startTime, delaySeconds: this._delaySeconds,
    });
  }

  _showLiveMeta() {
    if (this.sessionType !== 'live') return;
    const { title, artist } = this.currentTrackMeta;
    const manual = !this.transport.player || !this.transport.autoPause;
    this.hud.setTrackMeta(title, this.currentTrackMeta.isNowPlaying ? artist : '', manual);
    this.hud.setLiveSwitch(this.round.queuedInstrument, this.round.rulesChanged);
  }

  _settle(reason, error) {
    const result = this.round.settle(this.campaign, {
      reason, error, time: this.telemetry.songTime, summary: this.rhythm.getSummary(),
      difficulty: this.rhythm.difficulty, instrument: this._activeInstrument, modifier: this.rhythm.modifier,
      playStyle: this.rhythm.playStyle, noFail: this.rhythm.noFail, dynamicIntensity: this.rhythm.dynamicIntensity,
      exactSync: this.transport.params.exactSync,
      venueId: this.transport.params.venueId, challenge: this.transport.params.challenge,
    });
    // A single Apple Music song or a completed contract ends at Results.
    if (result.extras.nextInstrument) this.menus.settings.instrument = result.extras.nextInstrument;
    return result;
  }

  _handleNowPlayingUpdate(info) {
    if (this.mode !== 'playing' || this.sessionType !== 'live' || this._drainUntil != null) return;
    if (info && !this.transport.matches(info)) return;
    const reason = this.round.observe(info, this.telemetry.songTime);
    // Music can still report the previous song while switching to a library
    // selection. Only display artwork for the round that owns the HUD.
    if (reason) return this._liveBoundary(reason, info);
    if (info && this.round.singleTrack && info.trackKey !== this.currentTrackMeta.trackKey) return;
    this.menus.setNowPlaying(info);
    // First identification names the already-playing song. Keep its opening notes.
    if (info && !this.currentTrackMeta.isNowPlaying) {
      this.currentTrackMeta = this.round.meta = this._liveMeta(info);
      this._showLiveMeta();
    }
  }

  _liveBoundary(reason, nextInfo) {
    if (reason === 'completed') {
      // Stop further capture of notes, but let the already-buffered finale play.
      this.transport.pauseExternal();
      this._drainUntil = this.telemetry.songTime + this._delaySeconds + 0.45;
      return;
    }
    if (reason === 'interrupted') {
      this._finishSession(reason, 'The selected song ended early or could no longer be identified.');
      return;
    }
    this._advancePlayers(this.telemetry.songTime);
    if (this.mode !== 'playing') return;
    const { summary, extras } = this._settle(reason);
    if (this.activeGig && extras.eligible) return this._finishSession(reason);
    this.hud.clearHitFeedback();
    if (this.activeGig) this.hud.showBanner(extras.rule, 'streak');
    else if (extras.eligible) {
      this.hud.showLiveSongToast({ ...this.currentTrackMeta, summary, isNewRecord: extras.isNewRecord, rulesChanged: extras.rulesChanged });
    }
    this.rhythm.resetLiveSongRound();
    if (extras.nextInstrument) this._applyLiveInstrument(extras.nextInstrument);
    this.input.clearInputs();
    this.currentTrackMeta = this._liveMeta(nextInfo);
    this.menus.setNowPlaying(nextInfo);
    this._newRound(this.telemetry.songTime);
    this._showLiveMeta();
  }

  openSettings() {
    if (this.menus.isSettingsOpen() || this.menus.loading) return;
    if (this.mode === 'playing') this.pauseGame();
    if (this.mode === 'menu' || this.mode === 'paused') {
      this.menus.root.querySelector(this.mode === 'paused' ? '#pauseSettingsBtn' : '#openSettingsBtn').click();
    }
  }

  pauseGame() {
    if (this.mode !== 'playing' || this._drainUntil != null) return;
    const time = this.clock.at();
    this._advancePlayers(time);
    if (this.mode !== 'playing') return;
    this.mode = 'paused';
    this._controllerFeedback();
    this.hud.hideLiveLock();
    this.clock.reset(time, 0);
    this.telemetry.songTime = time;
    this.telemetry.isPlaying = false;
    this.input.clearInputs();
    this.stageLink.engine.clearInputs();
    this._setCountIn('');
    this.menus.showPause(this.currentTrackMeta.title, this.isPractice);
    const transport = this.transport;
    transport.pause().catch((err) => {
      if (!transport.closed) this._finishSession('interrupted', err.message);
    });
  }

  async resumeGame() {
    if (this.mode !== 'paused') return;
    const transport = this.transport;
    this.mode = 'resuming';
    if (this.menus.isSettingsOpen()) this.menus.closeSettings();
    this.menus.hidePause();
    try {
      const [, pausedPlayer] = await transport.pause();
      if ((this.sessionType === 'local' && this.telemetry.songTime >= 0) || pausedPlayer) {
        const beatMs = 60000 / Math.max(80, this.telemetry.bpm);
        for (const beat of ['2', '1']) {
          if (transport.closed) return;
          this._setCountIn(beat);
          await new Promise((resolve) => setTimeout(resolve, beatMs));
        }
      }
      this._setCountIn('');
      await transport.resume();
      if (transport.closed) return;
      this.input.clearInputs();
      this._pendingLiveResumeIgnore = this.sessionType === 'live' && !pausedPlayer;
      if (this.round.missingSince != null) this.round.missingMs = performance.now();
      this.clock.reset(this.telemetry.songTime, this.telemetry.playbackRate);
      this.telemetry.isPlaying = true;
      this.mode = 'playing';
    } catch (err) {
      if (!transport.closed) this._finishSession('interrupted', err.message);
    }
  }

  async returnToMenu() {
    if (this.mode === 'stopping') return;
    this._pendingLaunch = null;
    if (['playing', 'paused'].includes(this.mode) && this.round) {
      this._settle(this.round.openLive ? 'stopped' : 'cancelled');
    }
    this.mode = 'stopping';
    this._controllerFeedback();
    this.telemetry.isPlaying = false;
    this._seeking = null;
    this._setCountIn('');
    this.input.clearInputs();
    this.stageLink.engine.clearInputs();
    let stopError;
    try {
      await this.transport?.close();
    } catch (err) {
      stopError = err;
    }
    this.transport = this.round = this.sessionType = this.activeGig = null;
    this.isPractice = false;
    this.mode = 'menu';
    this.audio.begin('menu', this.arena.venue);
    this.hud.hide();
    this.menus.hideLoading();
    this.menus.hidePause();
    this.menus.hideResults();
    this.menus.closeSettings();
    this.menus.setNowPlaying(null);
    this.menus.showMainMenu();
    this._previewChallenge();
    this.arena.setMenuCamera(true);
    this._previewHighway();
    const activeGig = this.menus.activeTab === 'tour' ? this.menus._getSelectedGig() : null;
    this.arena.setVenue(activeGig?.venueId || this.campaign.state.equippedVenue);
    this.arena.setModifier(effectiveModifier(activeGig, this.menus.settings));
    this.refreshAudioApps();
    if (stopError) this.menus.showError(stopError.message);
  }

  _finishSession(reason, error) {
    if (!['playing', 'paused', 'resuming'].includes(this.mode)) return;
    this.mode = 'results';
    this._controllerFeedback();
    this.telemetry.isPlaying = false;
    this._setCountIn('');
    this.input.clearInputs();
    this.stageLink.engine.clearInputs();
    this.transport.close().catch((err) => this.menus.showError(err.message));
    this.hud.hide();
    this.menus.hidePause();
    this.arena.setMenuCamera(true);
    this._previewHighway();
    const { summary, extras } = this._settle(reason, error);
    const victory = extras.eligible && reason === 'completed';
    if (victory) {
      this.arena.startFinale();
      this.audio.crowd();
    }
    this.menus.root.querySelector('#resultsOverlay').classList.toggle('show-finish', victory);
    this.menus.root.querySelector('#resultsCalibrateBtn').classList.toggle('hidden',
      this.sessionType !== 'local' || !needsCalibration(this.rhythm.notes, this.rhythm.profile.perfect));
    const { notes, sections, profile } = this.rhythm;
    const local = this.sessionType === 'local';
    if (extras.ticket?.code) extras.ticket = ticketWithPace(extras.ticket, this.paceRecorder?.points);
    if (extras.targetScore) {
      const rival = this.transport.params.challenge;
      this.campaign.recordRival(rival, setupLabel(rival.rules), summary.score);
    }
    this.stageLink.results();
    this.menus.showResults(this.currentTrackMeta.title, summary, reason === 'failed', {
      ...extras, hardestSection: local && !this.isPractice ? hardestSection(sections, notes, profile.perfect) : null,
      sections: local ? sectionAccuracy(sections, notes, this.practiceSection?.startTime) : [],
      timing: hitTiming(notes, profile),
    });
  }

  // MARK: - Native audio timeline

  _handleNativeTelemetry(t) {
    if (!t || !this.transport || this.transport.closed) return;
    if (this.mode === 'loading') {
      if (t.error && t.mode === this.transport.type) this._pendingLaunch.error = new Error(t.error);
      return;
    }
    if (t.mode && t.mode !== this.sessionType && !(t.finished && t.mode === 'idle')) return;
    if (t.error) return this._finishSession('interrupted', t.error);
    if (this.mode !== 'playing' || this._seeking || !this.clock.sample(t)) return;
    const looped = this.isPractice && this.practiceLoopOn && this._lastTelemetrySongTime - t.songTime > 0.45;
    const playbackRate = looped ? this._finishPracticePass(t) : t.playbackRate;
    this._lastTelemetrySongTime = t.songTime;
    this.telemetry.songTime = t.songTime;
    this.telemetry.duration = t.duration || 0;
    this.telemetry.bpm = t.bpm || 120;
    this.telemetry.beatPhase = t.beatPhase || 0;
    this.telemetry.energy = t.energy || 0;
    this.telemetry.peakLevel = t.peakLevel || 0;
    this.telemetry.bufferFill = t.bufferFill ?? 1;
    this.telemetry.playbackRate = playbackRate || 1;
    this.telemetry.isPlaying = !!t.isPlaying;
    if (t.spectrum?.length === 32) this.telemetry.spectrum.set(t.spectrum);

    if (this.sessionType === 'live') {
      if (t.finished) return this._finishSession('interrupted', 'Mac audio capture stopped.');
      if (this._drainUntil != null) {
        if (t.songTime >= this._drainUntil) {
          this._advancePlayers(t.songTime);
          this._finishSession('completed');
        }
        return;
      }
      this.stageLink.engine.appendLiveNotes(t.newNotes);
      this.rhythm.appendLiveBeatLines(t.newBeatLines);
      if (this._pendingLiveResumeIgnore) {
        this._pendingLiveResumeIgnore = false;
        this.stageLink.engine.ignoreNotesBefore(t.songTime + 0.18);
      }
      const reason = this.round.tick(t.songTime);
      if (reason) this._liveBoundary(reason);
    } else if (t.finished) {
      this._advancePlayers(t.songTime);
      this._finishSession('completed');
    }
  }

  _buildAttractHighwayFrame(songTime) {
    const beatPeriod = 60 / 122;
    const loopBeats = 8;
    const loopDuration = loopBeats * beatPeriod;
    const baseLoop = Math.floor(songTime / loopDuration);
    const notes = this._attractNotesOut;
    const beatLines = this._attractBeatsOut;
    notes.length = 0;
    beatLines.length = 0;
    let nIdx = 0;
    let bIdx = 0;

    // Alternate full chords with sparse rows so all five finishes can be
    // compared. These notes never enter the scoring engine.
    if (this.arena.gearFocus) {
      const fx = this.arena.gearFocus === 'flameTheme';
      if (fx) {
        this._demoHold.time = songTime;
        notes.push(this._demoHold);
      }
      const beat = Math.floor(songTime / beatPeriod);
      for (let row = 0; row < 8; row++) {
        const time = (beat + row) * beatPeriod;
        const line = this._attractBeatsPool[bIdx++];
        line.time = time;
        line.isMeasure = (beat + row) % 4 === 0;
        beatLines.push(line);
        if (time <= songTime + .04) continue;
        for (let lane = 0; lane < 5; lane++) {
          if (fx && lane === 1 && time <= songTime + 1.28) continue;
          if ((beat+row)%2 && (lane+beat+row)%3) continue;
          const note = this._attractNotesPool[nIdx++];
          note.time = time;
          note.lane = lane;
          note.isStarPower = lane === 2 && (beat+row)%4 === 0;
          note.isHopo = lane === 1 && (beat+row)%4 === 2;
          note.duration = 0;
          notes.push(note);
        }
      }
      return { notes, beatLines };
    }

    for (let cyc = baseLoop; cyc <= baseLoop + 1; cyc++) {
      const cycStart = cyc * loopDuration;
      for (let idx = 0; idx < ATTRACT_PATTERN.length; idx++) {
        const p = ATTRACT_PATTERN[idx];
        const t = cycStart + p.beat * beatPeriod;
        if (t > songTime + 0.04 && t < songTime + 2.1 && nIdx < this._attractNotesPool.length) {
          const slot = this._attractNotesPool[nIdx++];
          slot.id = cyc * 100 + idx;
          slot.time = t;
          slot.lane = p.lane % this._previewLanes;
          slot.duration = p.dur;
          slot.isStarPower = idx === 5 || idx === 9;
          slot.isHopo = idx === 1 || idx === 7;
          notes.push(slot);
        }
      }
      for (let b = 0; b < loopBeats; b++) {
        const bt = cycStart + b * beatPeriod;
        if (bt > songTime - 0.1 && bt < songTime + 2.1 && bIdx < this._attractBeatsPool.length) {
          const bSlot = this._attractBeatsPool[bIdx++];
          bSlot.time = bt;
          bSlot.isMeasure = b % 4 === 0;
          beatLines.push(bSlot);
        }
      }
    }
    return { notes, beatLines };
  }

  _startRenderLoop() {
    const tick = (nowMs) => {
      requestAnimationFrame(tick);
      // Zero GPU/CPU work while window is hidden or minimized
      if (document.hidden) {
        this.lastFramePerfMs = nowMs;
        return;
      }
      // Smoothly cap menu/results idle rendering to ~40fps to keep Mac cool & snappy;
      // active gameplay stays uncapped at full 60/120Hz native refresh rate!
      if (this.mode !== 'playing') {
        if (nowMs - this._lastMenuRenderMs < 24) return;
        this._lastMenuRenderMs = nowMs;
      }
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFramePerfMs) / 1000));
      this.lastFramePerfMs = nowMs;
      this._renderStep(nowMs, dt);
    };
    this._renderStep(performance.now(), 1 / 60);
    requestAnimationFrame(tick);
  }

  _advancePlayers(time) {
    this.rhythm.update(time);
    this.stageLink.engine.update(time);
  }

  _renderStep(nowMs, dt) {
    try {
      this.stageLink.tick(nowMs);
      if (this.mode === 'soundcheck') return this.firstShow.render(nowMs, dt);
      // Preserve the exact playable frame under the pause overlay and count-in.
      if (this.mode === 'paused' && this._playFrame &&
          (this._redrawPaused || this._playWidth !== this.arena.width || this._playHeight !== this.arena.height)) {
        this._renderHighway({ ...this._playFrame, dt: 0 });
        this._redrawPaused = false;
      }
      if (!['playing', 'menu', 'results'].includes(this.mode)) return;
      if (this.mode === 'playing') {
        const smoothSongTime = this.clock.at(nowMs);
        if (smoothSongTime == null) return;
        this._advancePlayers(smoothSongTime);
        if (this.mode !== 'playing') return;
        if (this.isPractice) {
          const remaining = this.practiceSection.startTime - smoothSongTime;
          const beats = Math.ceil(remaining * this.telemetry.bpm / 60);
          this._setCountIn(beats > 0 ? String(beats) : '');
        } else if (this._localCountIn) {
          const beats = Math.min(4, Math.ceil(-smoothSongTime * this.telemetry.bpm / 60));
          this._setCountIn(beats > 0 ? String(beats) : '');
        } else if (this.currentTrackMeta.sourceType === 'demo') {
          const beat = Math.floor(smoothSongTime * this.telemetry.bpm / 60);
          this._setCountIn(beat >= 0 && beat < 4 ? String(4 - beat) : '');
        }
        const adjTime = this.rhythm.getAdjustedTime(smoothSongTime);
        const summary = this.rhythm.getSummary();
        this._controllerFeedback(summary);
        const sectionName = sectionAt(this.rhythm.sections, smoothSongTime)?.name;
        if (sectionName !== this._lastSection) {
          if (/chorus|solo/i.test(sectionName) && !this.isPractice) this.audio.crowd(.56);
          this._lastSection = sectionName;
        }

        const notes = this.rhythm.getVisibleNotes();
        this.coach.approach(this.rhythm, notes, adjTime);
        this._renderHighway({
          dt,
          songTime: adjTime,
          sectionName,
          instrument: this._activeInstrument,
          isPlaying: true,
          starPowerActive: summary.starPowerActive,
          starPowerCharge: summary.starPowerCharge,
          rockMeter: summary.rockMeter,
          multiplier: summary.multiplier,
          streak: summary.streak,
          bpm: this.telemetry.bpm,
          beatPhase: this.telemetry.beatPhase,
          spectrum: this.telemetry.spectrum,
          energy: this.telemetry.energy,
          heat: summary.heat,
          bigRockActive: summary.bigRockActive,
          bigRockProgress: summary.bigRockProgress,
          modifier: this.rhythm.modifier,
          fretsPressed: this.rhythm.fretsPressed,
          fretsHeldSustain: this.rhythm.fretsHeldSustain,
          whammyAmount: this.rhythm.whammyAmount,
          notes,
          beatLines: this.rhythm.getVisibleBeatLines(),
        });

        this.hud.update({
          summary,
          sectionName,
          bpm: this.telemetry.bpm,
          songTime: smoothSongTime,
          duration: this.telemetry.duration,
          isLive: this.sessionType === 'live',
          bufferFill: this.telemetry.bufferFill,
          spectrum: this.telemetry.spectrum,
          energy: this.telemetry.energy,
          fretsPressed: this.rhythm.fretsPressed,
        });
      } else {
        this._previewHighway();
        this.idlePhase += dt;
        const beatPhase = (this.idlePhase * (122 / 60)) % 1;
        const idleSpec = this.telemetry.spectrum;
        for (let i = 0; i < 32; i++) {
          idleSpec[i] = 0.18 + 0.20 * Math.sin(this.idlePhase * 3.1 + i * 0.42) * Math.sin(this.idlePhase * 1.3 + i * 0.15) ** 2;
        }
        const attractTime = this.arena.gearFocus
          ? (this.arena.reducedMotion ? .79 : this.idlePhase * .55)
          : this.idlePhase;
        const attract = this._buildAttractHighwayFrame(attractTime);
        const demoFX = this.arena.gearFocus === 'flameTheme';
        const previewMod = this.menus.activeTab === 'tour'
          ? effectiveModifier(this.menus._getSelectedGig(), this.menus.settings)
          : (this.menus.activeTab === 'gear' ? 'none' : (this.menus.settings.modifier || 'none'));

        this.arena.renderFrame({
          dt,
          songTime: attractTime,
          isPlaying: false,
          starPowerActive: demoFX && (this.arena.reducedMotion || attractTime % 4 >= 2),
          starPowerCharge: demoFX && attractTime % 4 >= 1 ? .75 : 0,
          rockMeter: 0.78,
          multiplier: 2,
          streak: 0,
          bpm: 122,
          beatPhase,
          spectrum: idleSpec,
          energy: 0.34 + 0.18 * Math.sin(beatPhase * Math.PI),
          heat: 0.35,
          bigRockActive: false,
          bigRockProgress: 0,
          modifier: previewMod,
          fretsPressed: [false, false, false, false, false],
          fretsHeldSustain: [false, demoFX, false, false, false],
          whammyAmount: demoFX ? .8 : 0,
          notes: attract.notes,
          beatLines: attract.beatLines,
        });
      }
    } catch (frameErr) {
      console.error('Frame error:', frameErr);
    }
  }

  _controllerFeedback(summary) {
    const state = !summary ? 'off' : summary.rockMeter < .25 ? 'danger'
      : summary.starPowerActive ? 'overdrive' : this.transport.params.venueId;
    if (state === this._controllerState) return;
    this._controllerState = state;
    this.bridge.fire('controllerFeedback', { state });
  }

  _renderHighway(frame) {
    this._playFrame = frame;
    this._playWidth = this.arena.width;
    this._playHeight = this.arena.height;
    this.arena.renderFrame(frame);
    this.hud.setLanePositions(this.arena.getLanePositions());
  }
}

const bridge = new NativeBridge();
let restoreFailed = false;
if (bridge.isNative) {
  try { await restoreLegacySave(bridge, localStorage); }
  catch { restoreFailed = true; }
}
const app = new EncoreApp(bridge);
if (restoreFailed) app.menus.showError('Could not restore your previous save. Quit both versions and reopen Encore before starting a new Tour. Your old save is unchanged.');
app.init().catch((err) => console.error('Encore init error:', err));
