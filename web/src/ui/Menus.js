import { drawEmblem } from './BandArt.js';
import { AlbumArtwork } from './AlbumArtwork.js';
import { durationLabel, renderSetlist, tempoLabel } from './Setlist.js';
import { Calibration } from './Calibration.js';
import { LiveSources } from './LiveSources.js';
import { menuTemplate } from './MenuTemplate.js';
import { installDialogs } from './Dialogs.js';
import { TicketDialogs } from './TicketDialogs.js';
import { setupLabel } from '../game/ConcertTicket.js';
import { OPENING_TRACK } from '../game/Soundcheck.js';
import { formatKeyCode, INPUT_PRESETS, isBound, LANE_NAMES, matchesPreset } from '../game/InputManager.js';
import {
  BOSS_MODIFIERS,
  GEAR,
  COLLECTOR_SETS,
  TOUR_LEVELS,
  tourDifficulty,
  VENUES,
} from '../game/CampaignManager.js';
import { DIFFICULTY_PROFILES, initialTravel } from '../game/RhythmEngine.js';

const INSTRUMENTS = [
  { id: 'guitar', label: 'Guitar' },
  { id: 'bass', label: 'Bass' },
  { id: 'drums', label: 'Drums' },
  { id: 'full', label: 'Full Mix' },
];

const DIFFICULTIES = TOUR_LEVELS.map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) }));

const MODIFIER_ORDER = ['none', 'pyro', 'blackout', 'mirror', 'suddendeath'];
const STAGE_VIEWS = ['stageRig', 'finaleKit', 'emblem'];
const TAB_ORDER = ['tour', 'library', 'live', 'gear'];
const PREFS_KEY = 'encore_ui_prefs_v1';
const GAME_SWITCHES = ['localCountIn', 'noFail', 'showHints', 'showTimingBar', 'plainButtons', 'reducedMotion', 'dimStage'];

export class GameMenus {
  constructor(rootEl, campaignManager, callbacks = {}) {
    this.root = rootEl;
    this.campaign = campaignManager;
    this.callbacks = callbacks;

    this.activeTab = 'tour'; // 'tour' | 'library' | 'live' | 'gear'
    this.activeLibrarySource = 'local'; // 'local' | 'apple_music'
    this.activeGearSubtab = 'guitar';
    this.selectedVenueId = 'garage';
    this.selectedGigId = null;
    this.tourLevels = new Map();
    this._autoSelectedLiveOnly = false;
    this.selectedTrackId = null;

    // Unified Apple Music browser state (shared cleanly by World Tour & Songs)
    this.appleMusicPlaylists = [];
    this.selectedAmPlaylistId = null;
    this.selectedAmPlaylistName = '';
    this.appleMusicTracks = [];
    this.selectedAmTrackId = null;
    this.amSearchQuery = '';
    this.localSearchQuery = '';

    this.tracks = [];
    this.controllers = [];
    this.livePreview = null;
    this.tourVenues = [];
    this._permissionStatus = null;
    this._tourSourceOpen = false;
    this._retryErrorHandler = null;

    const savedPrefs = this._loadPrefs();
    this.automixTipDismissed = !!savedPrefs.automixTipDismissed;

    this.settings = {
      instrument: 'guitar',
      difficulty: 'medium',
      playStyle: savedPrefs.playStyle === 'strum' ? 'strum' : 'tap',
      exactSync: true,
      dynamicIntensity: true,
      modifier: 'none',
      noFail: savedPrefs.noFail ?? true,
      reducedMotion: savedPrefs.reducedMotion ?? window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      dimStage: savedPrefs.dimStage ?? false,
      calibrationMs: savedPrefs.calibrationMs ?? 0,
      localCountIn: savedPrefs.localCountIn === true,
      speedMultiplier: savedPrefs.speedMultiplier ?? 1.0,
      volume: savedPrefs.volume ?? 0.92,
      showHints: savedPrefs.showHints ?? true,
      showTimingBar: savedPrefs.showTimingBar ?? true,
      plainButtons: savedPrefs.plainButtons === true,
      graphicsQuality: savedPrefs.graphicsQuality || 'balanced', // 'performance' | 'balanced' | 'ultra'
      autoPauseStreaming: savedPrefs.autoPauseStreaming ?? true,
    };

    this._build();
  }

  _loadPrefs() {
    try {
      return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {};
    } catch (_) {
      return {};
    }
  }

  _savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        playStyle: this.settings.playStyle,
        noFail: this.settings.noFail,
        reducedMotion: this.settings.reducedMotion,
        dimStage: this.settings.dimStage,
        calibrationMs: this.settings.calibrationMs,
        localCountIn: this.settings.localCountIn,
        speedMultiplier: this.settings.speedMultiplier,
        volume: this.settings.volume,
        showHints: this.settings.showHints,
        showTimingBar: this.settings.showTimingBar,
        plainButtons: this.settings.plainButtons,
        graphicsQuality: this.settings.graphicsQuality,
        autoPauseStreaming: this.settings.autoPauseStreaming,
        automixTipDismissed: this.automixTipDismissed,
      }));
    } catch (_) {}
  }

  _build() {
    this.root.innerHTML = menuTemplate;
    this.artwork = new AlbumArtwork(this.callbacks.onTrackArtwork);
    this.songCover = this.root.querySelector('#songCover');
    this.sources = new LiveSources(this.root, {
      ...this.callbacks, onShowPreview: info => this._showLivePreview(info),
    });
    document.addEventListener('visibilitychange', () => this._syncLiveVisibility());
    window.addEventListener('pagehide', () => this.sources.setVisible(false));
    window.addEventListener('pageshow', () => this._syncLiveVisibility());
    this.calibration = new Calibration(this.root, {
      lanes: () => this.callbacks.getBindings().keyboard.lanes,
      still: () => this.settings.reducedMotion,
      volume: () => this.settings.volume,
      startNative: this.callbacks.startCalibration,
      stopNative: this.callbacks.stopCalibration,
    });
    this.tickets = new TicketDialogs(this.root, {
      onTicket: this.callbacks.onTicket,
      recentRivals: () => this.campaign.state.rivalHistory,
      onChallenge: challenge => {
        const track = this.tracks.find(t => t.sourceType === 'demo' && t.id === challenge.trackId);
        if (!track) return this.showError('This house song is unavailable.');
        this.callbacks.onStartTrack?.({
          ...this.settings, ...challenge.rules, trackId: track.id,
          venueId: this.campaign.state.equippedVenue, challenge,
        });
      },
    });
    installDialogs(this.root);
    this._bindEvents();
  }

  _bindEvents() {
    // Left Navigation Blades
    this.root.querySelectorAll('.nav-blade').forEach((btn) => {
      btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
    });

    this.root.querySelector('#librarySource').onchange = e => this.switchLibrarySource(e.target.value);
    this.root.querySelector('#toggleTourSourceBtn').onclick = () => this._showSourceDrawer(!this._tourSourceOpen);
    this.root.querySelector('#resetHouseTourBtn').onclick = () => {
      this.campaign.setTourLibrary('Encore House Setlist', []);
      this._showSourceDrawer(false);
      this.refreshCampaignViews();
    };

    // Gear Subtabs
    this.root.querySelectorAll('.gear-subtab').forEach((btn) => {
      btn.addEventListener('click', () => this._switchGearSubtab(btn.dataset.sub));
    });

    for (const button of this.root.querySelectorAll('[data-stage], [data-vault-view]')) {
      button.onclick = () => this._switchGearSubtab(button.dataset.stage || button.dataset.vaultView);
    }
    const name = this.root.querySelector('#bandName');
    name.value = this.campaign.state.bandName;
    name.oninput = () => {
      this.campaign.setBandName(name.value);
      this.callbacks.onGearChanged?.(this.campaign.equippedGear);
      this.root.querySelectorAll('.gear-card').forEach(card => card.classList.toggle('preview', card.classList.contains('equipped')));
    };
    name.onblur = () => { name.value = this.campaign.state.bandName; };
    name.onkeydown = event => {
      if (event.isComposing || !['Enter', 'Escape', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      this.root.querySelector('.gear-card.equipped')?.focus();
    };

    for (const toggle of this.root.querySelectorAll('.rig-expand')) {
      toggle.onclick = () => {
        const rig = this.root.querySelector('#' + toggle.getAttribute('aria-controls'));
        toggle.setAttribute('aria-expanded', !rig.classList.toggle('hidden'));
      };
    }

    // Inline Cycle Steppers
    this.root.querySelector('#stepInstrumentBtn').addEventListener('click', () => this.cycleInstrument());
    this.root.querySelector('#stepDiffBtn').addEventListener('click', () => this.cycleTourDifficulty());
    this.root.querySelector('#stepStyleBtn').addEventListener('click', () => this.togglePlayStyle());

    this.root.querySelectorAll('[data-sync-step="instrument"]').forEach((b) => b.addEventListener('click', () => this.cycleInstrument()));
    this.root.querySelectorAll('[data-sync-step="difficulty"]').forEach((b) => b.addEventListener('click', () => this.cycleDifficulty()));
    this.root.querySelectorAll('[data-sync-step="playStyle"]').forEach((b) => b.addEventListener('click', () => this.togglePlayStyle()));
    this.root.querySelectorAll('[data-sync-step="modifier"]').forEach((b) => b.addEventListener('click', () => this.cycleModifier()));
    this.root.querySelectorAll('[data-sync-toggle="heat"]').forEach((b) => b.addEventListener('click', () => this.toggleDynamicHeat()));
    this.root.querySelector('#toggleHeatBtn').addEventListener('click', () => this.toggleDynamicHeat());

    this.root.querySelector('#cycleModifierBtn').addEventListener('click', () => this.cycleModifier());

    // Sync mode toggle
    this.root.querySelectorAll('#syncModeGroup .seg-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.settings.exactSync = btn.dataset.sync === 'exact';
        this._syncRigDisplays();
        this.root.querySelectorAll('#syncModeGroup .seg-chip').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    // Apple Music, Folder Scan & Search Controls
    this.root.querySelector('#scanFolderBtn').addEventListener('click', () => this.callbacks.onScanMusicFolder?.());
    this.root.querySelector('#libScanFolderBtn').addEventListener('click', () => this.callbacks.onScanMusicFolder?.());
    this.root.querySelector('#connectAppleMusicBtn').addEventListener('click', () => this.callbacks.onFetchAppleMusic?.({ target: 'tour' }));
    this.root.querySelector('#libConnectAmBtn').addEventListener('click', () => {
      if (this._permissionStatus?.appleMusicAutomation === 'denied') {
        this.callbacks.onOpenAutomationPrivacy?.();
      } else {
        this.callbacks.onFetchAppleMusic?.({ target: 'library' });
      }
    });
    this.root.querySelector('#amRefreshBtn').addEventListener('click', () => this.callbacks.onFetchAppleMusic?.({ target: 'library' }));

    this.root.querySelector('#applyAmPlaylistBtn').addEventListener('click', () => {
      const idx = Number(this.root.querySelector('#amPlaylistSelect').value);
      const pl = this.appleMusicPlaylists[idx];
      if (pl) this.callbacks.onApplyAppleMusicPlaylist?.(pl);
    });

    this.root.querySelector('#libAmPlaylistSelect').addEventListener('change', (e) => {
      const idx = Number(e.target.value);
      const pl = this.appleMusicPlaylists[idx];
      if (pl) this.callbacks.onBrowseAppleMusicPlaylist?.(pl);
    });

    this.root.querySelector('#amUseInTourBtn').addEventListener('click', () => {
      if (this.appleMusicTracks.length > 0 && this.selectedAmPlaylistName) {
        this.campaign.setTourLibrary(`Apple Music: ${this.selectedAmPlaylistName}`, this.appleMusicTracks);
        this.refreshCampaignViews();
        this.switchTab('tour');
      }
    });

    for (const button of this.root.querySelectorAll('[data-local-sort]')) {
      button.onclick = () => {
        this.campaign.setLocalSort(button.dataset.localSort);
        this._renderLocalTrackList();
      };
    }
    this.root.querySelector('#localFavoritesOnly').onclick = () => {
      this.localFavoritesOnly = !this.localFavoritesOnly;
      this._renderLocalTrackList();
    };
    this.root.querySelector('#localFavorite').onclick = () => {
      if (!this.selectedTrackId) return;
      this.campaign.toggleLocalFavorite(this.selectedTrackId);
      this._renderLocalTrackList();
      if (!this.selectedTrackId) this.root.querySelector('#localFavoritesOnly').focus();
    };
    this.root.querySelector('#localRemove').onclick = () => this._removeLocalTrack();
    this.root.querySelector('#localSearchInput').addEventListener('input', (e) => {
      this.localSearchQuery = e.target.value || '';
      this._renderLocalTrackList();
    });

    this.root.querySelector('#amSearchInput').addEventListener('input', (e) => {
      this.amSearchQuery = e.target.value || '';
      this._renderAppleMusicTrackList();
    });
    for (const search of this.root.querySelectorAll('.song-search-input')) {
      search.addEventListener('keydown', event => {
        if (event.code !== 'Escape' || event.isComposing) return;
        event.stopPropagation();
        search.blur();
      });
    }

    this.root.querySelector('#refreshAppsBtn').addEventListener('click', () => this.callbacks.onRefreshApps?.());
    this.root.querySelector('#importFileBtn').addEventListener('click', () => this.callbacks.onImportFile?.());
    this.root.querySelector('#fullscreenBtn').addEventListener('click', () => this.callbacks.onToggleFullscreen?.());
    this.root.querySelector('#openPrivacyBtn').addEventListener('click', () => this.callbacks.onOpenPrivacy?.());
    this.root.querySelector('#openAutomationPrivacyBtn').addEventListener('click', () => this.callbacks.onOpenAutomationPrivacy?.());
    this.root.querySelector('#retryErrorBtn').addEventListener('click', () => {
      if (typeof this._retryErrorHandler === 'function') this._retryErrorHandler();
    });
    // AutoMix & Crossfade Guide Modal
    this.root.querySelectorAll('[data-open-automix]').forEach((b) => {
      b.addEventListener('click', () => this.openAutomixGuide());
    });
    this.root.querySelectorAll('[data-dismiss-automix]').forEach((b) => {
      b.addEventListener('click', () => this.dismissAutomixTips());
    });
    this.root.querySelector('#closeAutomixGuideBtn').addEventListener('click', () => this.closeAutomixGuide());
    this.root.querySelector('#dismissAutomixForeverBtn').addEventListener('click', () => {
      this.dismissAutomixTips();
      this.closeAutomixGuide();
    });
    this.root.querySelector('#settingsAutomixBtn').addEventListener('click', e => {
      e.currentTarget.focus();
      this.calibration.stop();
      this.openAutomixGuide();
    });
    this.root.querySelector('#automixGuideOverlay').addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      this.closeAutomixGuide();
    });

    this.root.querySelector('#rehearseBtn').addEventListener('click', () => this.triggerPrimaryAction(true, true));

    // Launch CTAs
    this.root.querySelector('#tourPlayBtn').addEventListener('click', () => this.triggerPrimaryAction(false));
    this.root.querySelector('#tourPracticeBtn').addEventListener('click', () => this.triggerPrimaryAction(true));
    this.root.querySelector('#livePlayBtn').addEventListener('click', () => this.triggerPrimaryAction(false));
    this.root.querySelector('#libPlayBtn').addEventListener('click', () => this.triggerPrimaryAction(false));
    this.root.querySelector('#libPracticeBtn').addEventListener('click', () => this.triggerPrimaryAction(true));

    // Pause & Results modals
    this.root.querySelector('#resumeBtn').addEventListener('click', () => this.callbacks.onResume?.());
    this.root.querySelector('#restartBtn').addEventListener('click', () => this.callbacks.onRestart?.());
    this.root.querySelector('#pauseFullSongBtn').onclick = () => this.callbacks.onFullSong?.();
    this.root.querySelector('#quitToMenuBtn').addEventListener('click', () => this.callbacks.onQuitToMenu?.());
    this.root.querySelector('#replayTrackBtn').addEventListener('click', () => this.callbacks.onRestart?.());
    this.root.querySelector('#resultsMenuBtn').addEventListener('click', () => this.callbacks.onQuitToMenu?.());

    // Settings Modal
    const tabs = [...this.root.querySelectorAll('[data-settings-tab]')];
    const selectCategory = tab => {
      this.calibration.stop();
      this.callbacks.onCancelRemap?.();
      for (const button of tabs) {
        button.tabIndex = button === tab ? 0 : -1;
        button.setAttribute('aria-selected', String(button === tab));
      }
      for (const panel of this.root.querySelectorAll('[data-settings-panel]')) {
        panel.hidden = panel.dataset.settingsPanel !== tab.dataset.settingsTab;
      }
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => {
        selectCategory(tab);
        tab.focus();
      });
      tab.addEventListener('keydown', e => {
        const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (next == null) return;
        e.preventDefault();
        e.stopPropagation();
        tabs[(next + tabs.length) % tabs.length].click();
      });
    });
    const devices = this.root.querySelectorAll('.remap-tabs [data-device]');
    const selectDevice = device => {
      this.callbacks.onCancelRemap?.();
      this._remapDevice = device;
      for (const button of devices) button.setAttribute('aria-pressed', String(button.dataset.device === device));
      this.root.querySelector('#remapStatusText').textContent = device === 'keyboard'
        ? 'Select a binding, then press a key.' : 'Select a binding, then press a controller button.';
      this.renderRemapList(this.callbacks.getBindings?.());
    };
    for (const button of devices) button.addEventListener('click', () => selectDevice(button.dataset.device));
    this.root.querySelector('#inputPresets').onclick = event => {
      const button = event.target.closest('[data-preset]');
      if (!button) return;
      const device = this._remapDevice;
      const preset = INPUT_PRESETS[device][button.dataset.preset];
      const bindings = this.callbacks.onPreset(device, preset);
      this.settings.playStyle = preset.style || 'tap';
      this._savePrefs();
      this._syncRigDisplays();
      this.callbacks.onSettingsChanged?.({ ...this.settings });
      this.renderRemapList(bindings);
      this.root.querySelector(`[data-preset="${button.dataset.preset}"]`).focus({ preventScroll: true });
      const style = preset.style === 'strum' ? 'Strum' : 'Tap';
      this.root.querySelector('#remapStatusText').textContent = preset.name + ' applied · ' + style + ' mode';
    };
    const openSettings = event => {
      selectCategory(tabs[0]);
      selectDevice(this.callbacks.getInputKind());
      this._syncSettingsModalUI();
      // The dialog observer applies focus once the panel is no longer inert.
      this.root.querySelector('#calTap').toggleAttribute('data-dialog-focus', event.currentTarget.id === 'resultsCalibrateBtn');
      this.root.querySelector('#settingsOverlay').classList.remove('hidden');
    };
    this.root.querySelector('#resultsCalibrateBtn').addEventListener('click', openSettings);
    this.root.querySelector('#openSettingsBtn').addEventListener('click', openSettings);
    this.root.querySelector('#pauseSettingsBtn').addEventListener('click', openSettings);
    this.root.querySelector('#closeSettingsBtn').addEventListener('click', () => this.closeSettings());

    this.root.querySelectorAll('#qualityGroup [data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.settings.graphicsQuality = btn.dataset.quality;
        this._savePrefs();
        this._syncSettingsModalUI();
        this.callbacks.onSettingsChanged?.({ ...this.settings });
      });
    });

    this.root.querySelector('#resetBindingsBtn').addEventListener('click', () => {
      this.callbacks.onCancelRemap?.();
      const reset = this.callbacks.onResetBindings?.();
      this.renderRemapList(reset);
      this.root.querySelector('#remapStatusText').textContent = 'Default bindings restored.';
      this._renderFooterHints();
    });

    const calSlider = this.root.querySelector('#calSlider');
    calSlider.addEventListener('input', () => {
      this.settings.calibrationMs = Number(calSlider.value);
      this._savePrefs();
      this._syncSettingsModalUI();
      this.callbacks.onSettingsChanged?.({ ...this.settings });
    });

    const speedSlider = this.root.querySelector('#speedSlider');
    speedSlider.addEventListener('input', () => {
      this.settings.speedMultiplier = Number(speedSlider.value);
      this._savePrefs();
      this._syncSettingsModalUI();
      this._syncRigDisplays();
      this.callbacks.onSettingsChanged?.({ ...this.settings });
    });

    const volSlider = this.root.querySelector('#volSlider');
    volSlider.addEventListener('input', () => {
      this.settings.volume = Number(volSlider.value) / 100;
      this.calibration.setVolume(this.settings.volume);
      this._savePrefs();
      this._syncSettingsModalUI();
      this.callbacks.onSettingsChanged?.({ ...this.settings });
    });

    this.root.querySelector('#autoPauseStreamCheck').addEventListener('change', (e) => {
      this.settings.autoPauseStreaming = e.target.checked;
      this._savePrefs();
      this.callbacks.onSettingsChanged?.({ ...this.settings });
    });

    for (const key of GAME_SWITCHES) {
      this.root.querySelector('#' + key + 'Check').addEventListener('change', (e) => {
        this.settings[key] = e.target.checked;
        this._savePrefs();
        this._syncSettingsModalUI();
        if (key === 'noFail') this._syncRigDisplays();
        this.callbacks.onSettingsChanged?.({ ...this.settings });
      });
    }

    this._syncSettingsModalUI();
    this._syncAutomixTips();
    this._syncRigDisplays();
    this._renderFooterHints();
    this.refreshCampaignViews();
  }

  _syncSettingsModalUI() {
    const qNames = { performance: 'Performance', balanced: 'Balanced', ultra: 'Ultra' };
    this.root.querySelector('#qualityValLabel').textContent = qNames[this.settings.graphicsQuality] || 'Balanced';
    this.root.querySelectorAll('#qualityGroup [data-quality]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.quality === this.settings.graphicsQuality));
    });
    const syncRange = (name, value, label) => {
      const slider = this.root.querySelector('#' + name + 'Slider');
      slider.value = String(value);
      slider.setAttribute('aria-valuetext', label);
      slider.style.setProperty('--fill', 100 * (slider.value - slider.min) / (slider.max - slider.min) + '%');
      this.root.querySelector('#' + name + 'ValLabel').textContent = label;
    };
    const { calibrationMs, speedMultiplier, volume } = this.settings;
    syncRange('cal', calibrationMs, `${calibrationMs > 0 ? '+' : ''}${calibrationMs} ms`);
    syncRange('speed', speedMultiplier, speedMultiplier.toFixed(2) + '×');
    syncRange('vol', Math.round(volume * 100), Math.round(volume * 100) + '%');
    this.root.querySelector('#autoPauseStreamCheck').checked = !!this.settings.autoPauseStreaming;
    for (const key of GAME_SWITCHES) {
      this.root.querySelector('#' + key + 'Check').checked = !!this.settings[key];
    }
    document.body.classList.toggle('reduced-motion', this.settings.reducedMotion);
  }

  // MARK: - Modals & AutoMix Guide

  isSettingsOpen() {
    return !!this.tickets.active || !this.root.querySelector('#settingsOverlay').classList.contains('hidden')
      || !this.root.querySelector('#automixGuideOverlay').classList.contains('hidden');
  }

  closeSettings() {
    this.tickets.close();
    this.calibration.stop();
    this.callbacks.onCancelRemap?.();
    this.root.querySelector('#settingsOverlay').classList.add('hidden');
    this.root.querySelector('#automixGuideOverlay').classList.add('hidden');
  }

  openAutomixGuide() {
    this.root.querySelector('#automixGuideOverlay').classList.remove('hidden');
  }

  closeAutomixGuide() {
    this.root.querySelector('#automixGuideOverlay').classList.add('hidden');
  }

  dismissAutomixTips() {
    this.automixTipDismissed = true;
    this._savePrefs();
    this._syncAutomixTips();
  }

  _syncAutomixTips() {
    const show = !this.automixTipDismissed;
    this.root.querySelector('#amAutomixTipBar')?.classList.toggle('hidden', !show);
  }

  // MARK: - Xbox / PlayStation Console Controller Navigation

  handleHubKey(code) {
    if (this.loading || this.isSettingsOpen()) return false;
    const tab = /^Digit[1-4]$/.test(code) && TAB_ORDER[Number(code.at(-1)) - 1];
    if (tab) this.switchTab(tab);
    else if (code.startsWith('Arrow')) return this.handleConsoleNav('DPad' + code.slice(5), 'menu');
    else if (code === 'Slash' && this.activeTab === 'library') {
      const apple = this.activeLibrarySource === 'apple_music';
      const search = this.root.querySelector(apple ? '#amSearchInput' : '#localSearchInput');
      search.focus();
      if (apple && !search.offsetWidth) this.root.querySelector('#libConnectAmBtn').focus();
    } else if (code === 'KeyP') this.triggerPrimaryAction(true);
    else if (code === 'Enter' && this.activeTab !== 'gear') this.triggerPrimaryAction();
    else return false;
    return true;
  }

  handleConsoleNav(btn, appMode) {
    if (this.loading) return true;
    const overlay = this.tickets.active || (appMode === 'results' && this.root.querySelector('#resultsOverlay'));
    if (overlay && !this.root.querySelector('#settingsOverlay:not(.hidden)')) {
      const buttons = [...overlay.querySelectorAll('button:not(:disabled), input[type=checkbox]')].filter(b => b.offsetWidth);
      const current = buttons.indexOf(document.activeElement);
      if (btn.startsWith('DPad')) {
        const dir = btn === 'DPadLeft' || btn === 'DPadUp' ? -1 : 1;
        buttons[current < 0 ? (dir < 0 ? buttons.length - 1 : 0) : (current + dir + buttons.length) % buttons.length]?.focus();
      } else if (btn === 'A') {
        (buttons[current] || overlay.querySelector('#challengePlayBtn') || buttons[0])?.click();
      } else if (this.tickets.active) {
        if (btn === 'B' || btn === 'Menu') this.tickets.close();
      } else if (btn === 'X') this.root.querySelector('#resultsTicketBtn:not(.hidden)')?.click();
      else if (btn === 'Y') this.root.querySelector('#resultsPracticeBtn:not(.hidden)')?.click();
      else if (btn === 'B') this.callbacks.onQuitToMenu?.();
      return true;
    }
    if (this.isSettingsOpen()) {
      if (btn === 'B' || btn === 'Menu') {
        if (!this.root.querySelector('#automixGuideOverlay').classList.contains('hidden')) this.closeAutomixGuide();
        else this.closeSettings();
        return true;
      }
      if (this.root.querySelector('#automixGuideOverlay.hidden')) {
        const settings = this.root.querySelector('#settingsOverlay');
        if (btn === 'L1' || btn === 'R1') {
          const tabs = [...settings.querySelectorAll('[data-settings-tab]')];
          const i = tabs.findIndex(t => t.getAttribute('aria-selected') === 'true');
          tabs[(i + (btn === 'L1' ? -1 : 1) + tabs.length) % tabs.length].click();
        } else if (btn.startsWith('DPad')) {
          const controls = [...settings.querySelectorAll('button, input')].filter(b => b.offsetWidth && b.tabIndex >= 0 && !b.disabled);
          const dir = ['DPadUp', 'DPadLeft'].includes(btn) ? -1 : 1;
          controls[(controls.indexOf(document.activeElement) + dir + controls.length) % controls.length]?.focus();
        } else if (btn === 'A') settings.querySelector(':focus')?.click();
      }
      return true;
    }

    if (appMode === 'paused') {
      if (btn === 'X') this.root.querySelector('#pauseFullSongBtn:not(.hidden)')?.click();
      if (btn === 'A' || btn === 'Menu') { this.callbacks.onResume?.(); return true; }
      if (btn === 'B') { this.callbacks.onQuitToMenu?.(); return true; }
      if (btn === 'Y') { this.callbacks.onRestart?.(); return true; }
      return true;
    }

    if (appMode !== 'menu') return false;

    if (btn === 'Menu') { this.root.querySelector('#openSettingsBtn').click(); return true; }
    if (btn === 'Options') { this.triggerPrimaryAction(true); return true; }
    if (btn === 'R2' && this.activeTab === 'tour') { this.cycleTourDifficulty(); return true; }

    if (btn === 'L1' || btn === 'R1') {
      const idx = TAB_ORDER.indexOf(this.activeTab);
      const next = (idx + (btn === 'R1' ? 1 : -1) + TAB_ORDER.length) % TAB_ORDER.length;
      this.switchTab(TAB_ORDER[next]);
      return true;
    }

    if (this.activeTab === 'gear' && (btn === 'X' || btn === 'Y')) {
      this._switchGearSubtab(btn === 'X' ? 'hof' : 'venues');
      return true;
    }
    if (btn === 'Y') {
      if (this.activeTab === 'tour' && this._getSelectedGig()?.isLiveContract) this.sources.cycle(1);
      else this.cycleInstrument();
      return true;
    }
    if (btn === 'X') {
      if (this.activeTab === 'tour') this.togglePlayStyle();
      else this.cycleDifficulty();
      return true;
    }
    if (btn === 'B' && this.activeTab !== 'tour') { this.switchTab('tour'); return true; }

    if (btn === 'DPadLeft' || btn === 'DPadRight') {
      const dir = btn === 'DPadRight' ? 1 : -1;
      if (this.activeTab === 'gear') {
        const subs = [...this.root.querySelectorAll('.gear-subtab')].map(b => b.dataset.sub);
        const i = subs.indexOf(STAGE_VIEWS.includes(this.activeGearSubtab) ? 'stageRig' : this.activeGearSubtab);
        if (i < 0) { this._switchGearSubtab(dir > 0 ? subs[0] : subs.at(-1)); return true; }
        this._switchGearSubtab(subs[(i + dir + subs.length) % subs.length]);
      } else if (this.activeTab === 'library') {
        this.switchLibrarySource(this.activeLibrarySource === 'local' ? 'apple_music' : 'local');
      } else {
        this._cycleUnlockedVenue(dir);
      }
      return true;
    }

    if (btn === 'DPadUp' || btn === 'DPadDown' || btn === 'LeftStickUp' || btn === 'LeftStickDown') {
      const dir = (btn === 'DPadDown' || btn === 'LeftStickDown') ? 1 : -1;
      if (this.activeTab === 'tour') this._cycleVenueGig(dir);
      else if (this.activeTab === 'live') this.sources.cycle(dir);
      else if (this.activeTab === 'gear') {
        if (this.activeGearSubtab === 'hof') {
          const pane = this.root.querySelector('#gearHofPane');
          pane.scrollBy(0, dir * pane.clientHeight * .72);
          return true;
        }
        const selector = this.activeGearSubtab === 'venues' ? '#venueStrip button'
          : '#stageControls button, #bandName, #gearItemsPane button';
        const items = [...this.root.querySelectorAll(selector)].filter(b => b.offsetWidth && !b.matches('.gear-subtab'));
        const current = items.indexOf(document.activeElement);
        items[(current < 0 && dir < 0 ? items.length - 1 : current + dir + items.length) % items.length]?.focus();
      }
      else if (this.activeTab === 'library') this._cycleTrack(dir);
      return true;
    }

    if (btn === 'A') {
      if (this.activeTab === 'gear') {
        if (document.activeElement.matches('.gear-card, .seal-card, .venue-photo-card, [data-stage], [data-vault-view]')) document.activeElement.click();
        return true;
      } else {
        this.triggerPrimaryAction(false);
        return true;
      }
    }

    return false;
  }

  _cycleUnlockedVenue(dir) {
    const unlocked = this.tourVenues.filter((v) => v.unlocked);
    if (unlocked.length <= 1) return;
    const tour = this.activeTab === 'tour';
    const idx = unlocked.findIndex(v => v.id === (tour ? this.selectedVenueId : this.campaign.state.equippedVenue));
    const next = unlocked[(idx + dir + unlocked.length) % unlocked.length];
    if (tour) this._selectVenue(next);
    else this._equipVenue(next);
  }

  _cycleVenueGig(dir) {
    const v = this.tourVenues.find((x) => x.id === this.selectedVenueId);
    if (!v || !v.gigs.length) return;
    const idx = v.gigs.findIndex((g) => g.gigId === this.selectedGigId);
    const next = v.gigs[(idx + dir + v.gigs.length) % v.gigs.length];
    this._selectGig(next, v);
  }

  _equipVenue(venue) {
    if (!venue.unlocked) {
      this._previewOnly = true;
      this.callbacks.onPreviewVenue?.(venue.id);
      return this.showError(venue.name + ' preview only · Unlock at ' + venue.unlockStars + ' stars.');
    }
    this.clearError();
    this.campaign.setFreePlayVenue(venue.id);
    this.callbacks.onPreviewVenue?.(venue.id);
    this.refreshCampaignViews();
    if (this.activeTab === 'gear' && ['venues', 'ticketFoil'].includes(this.activeGearSubtab)) this.renderGearShop();
  }

  _cycleTrack(dir) {
    const list = this.root.querySelector(this.activeLibrarySource === 'apple_music' ? '#amTrackList' : '#trackList');
    const selected = list.querySelector('.selected');
    const next = dir > 0 ? selected?.nextElementSibling || list.firstElementChild
                         : selected?.previousElementSibling || list.lastElementChild;
    if (next?.matches('.track-card')) next.click();
  }

  // MARK: - Rig Steppers

  cycleInstrument() {
    const idx = INSTRUMENTS.findIndex((x) => x.id === this.settings.instrument);
    this.settings.instrument = INSTRUMENTS[(idx + 1) % INSTRUMENTS.length].id;
    this._syncRigDisplays();
    this.callbacks.onSettingsChanged?.({ ...this.settings });
  }

  cycleDifficulty() {
    const idx = DIFFICULTIES.findIndex((x) => x.id === this.settings.difficulty);
    this.settings.difficulty = DIFFICULTIES[(idx + 1) % DIFFICULTIES.length].id;
    this._syncRigDisplays();
    this.callbacks.onSettingsChanged?.({ ...this.settings });
  }

  tourSetup(gig = this._getSelectedGig()) {
    return gig ? tourDifficulty(gig, this.tourLevels.get(gig.venueId)) : { difficulty: this.settings.difficulty, cashPct: 0 };
  }

  cycleTourDifficulty() {
    const gig = this._getSelectedGig();
    if (!gig) return;
    const levels = TOUR_LEVELS.slice(TOUR_LEVELS.indexOf(gig.difficulty));
    const current = levels.indexOf(this.tourSetup(gig).difficulty);
    this.tourLevels.set(gig.venueId, levels[(current + 1) % levels.length]);
    this._syncRigDisplays();
    this.callbacks.onSettingsChanged?.({ ...this.settings });
  }

  togglePlayStyle() {
    this.settings.playStyle = this.settings.playStyle === 'tap' ? 'strum' : 'tap';
    this._savePrefs();
    this._syncRigDisplays();
    this.callbacks.onSettingsChanged?.({ ...this.settings });
  }

  toggleDynamicHeat() {
    this.settings.dynamicIntensity = !this.settings.dynamicIntensity;
    this._syncRigDisplays();
    this.callbacks.onSettingsChanged?.({ ...this.settings });
  }

  cycleModifier() {
    const idx = MODIFIER_ORDER.indexOf(this.settings.modifier);
    this.settings.modifier = MODIFIER_ORDER[(idx + 1) % MODIFIER_ORDER.length];
    this._syncRigDisplays();
    this.callbacks.onSettingsChanged?.({ ...this.settings });
    this.callbacks.onPreviewModifier?.(this.settings.modifier);
  }

  _syncRigDisplays() {
    if (this.activeTab === 'library') {
      if (this.activeLibrarySource === 'local') this._renderLocalTrackList();
      else this._renderAppleMusicTrackList();
    } else if (this.livePreview) this._showLivePreview(this.livePreview);
    const instLabel = INSTRUMENTS.find((x) => x.id === this.settings.instrument)?.label || 'Guitar';
    const freeDiffLabel = DIFFICULTIES.find((x) => x.id === this.settings.difficulty)?.label || 'Medium';
    const styleLabel = this.settings.playStyle === 'strum' ? 'Strum' : 'Tap';
    const freeModInfo = BOSS_MODIFIERS[this.settings.modifier] || BOSS_MODIFIERS.none;
    const freeModText = this.settings.modifier === 'none' ? 'Standard' : `${freeModInfo.name} +${freeModInfo.bonusPct}%`;

    const gig = this._getSelectedGig();
    if (gig) this._renderGigBadges(gig);
    const { difficulty: tourDiffId, cashPct } = this.tourSetup(gig);
    const tourDiffLabel = DIFFICULTIES.find((x) => x.id === tourDiffId)?.label || freeDiffLabel;
    const tourModId = (gig && gig.modifier && gig.modifier !== 'none') ? gig.modifier : this.settings.modifier;
    const tourModInfo = BOSS_MODIFIERS[tourModId] || BOSS_MODIFIERS.none;
    const tourModLocked = !!(gig && gig.modifier && gig.modifier !== 'none');

    this.root.querySelector('#stepInstrumentVal').textContent = instLabel;
    this.root.querySelector('#stepDiffVal').textContent = tourDiffLabel;
    const step = this.root.querySelector('#stepDiffBtn');
    step.disabled = !gig || gig.difficulty === 'expert';
    step.classList.toggle('above-minimum', cashPct > 0);
    const minimum = gig?.difficulty || tourDiffId;
    const locked = TOUR_LEVELS.slice(0, TOUR_LEVELS.indexOf(minimum));
    const detail = cashPct ? '+' + cashPct + '% cash' : locked.length ? locked.length + ' locked' : '';
    this.root.querySelector('#stepDiffMin').textContent = minimum + ' min' + (detail ? ' · ' + detail : '');
    step.title = `Minimum ${minimum}. ${locked.length ? locked.join(', ') + ' locked. ' : ''}+15% Tour Cash per tier above minimum.`;
    step.setAttribute('aria-label', tourDiffLabel + '. ' + step.title + (cashPct ? ' +' + cashPct + '% cash.' : ''));
    this.sources.settings = this.settings;
    this.sources.gig = gig && { ...gig, difficulty: tourDiffId };
    this.sources.render();
    this.root.querySelector('#stepStyleVal').textContent = styleLabel;

    this.root.querySelectorAll('[data-bind="instrument"]').forEach((el) => { el.textContent = instLabel; });
    this.root.querySelectorAll('[data-bind="difficulty"]').forEach((el) => { el.textContent = freeDiffLabel; });
    this.root.querySelectorAll('[data-bind="playStyle"]').forEach((el) => { el.textContent = styleLabel; });
    this.root.querySelectorAll('[data-bind="modifier"]').forEach((el) => { el.textContent = freeModText; });
    this.root.querySelectorAll('[data-sync-toggle="heat"]').forEach((el) => el.classList.toggle('active', !!this.settings.dynamicIntensity));
    this.root.querySelectorAll('[data-sync-step="modifier"]').forEach((el) => el.classList.toggle('active', this.settings.modifier !== 'none'));

    this.root.querySelector('#toggleHeatBtn').classList.toggle('active', !!this.settings.dynamicIntensity);
    for (const button of this.root.querySelectorAll('#toggleHeatBtn, [data-sync-toggle="heat"]')) {
      button.setAttribute('aria-pressed', this.settings.dynamicIntensity);
    }
    const modBtn = this.root.querySelector('#cycleModifierBtn');
    modBtn.classList.toggle('active', tourModId !== 'none');
    modBtn.classList.toggle('locked-tier', tourModLocked);
    modBtn.disabled = tourModLocked;
    modBtn.title = tourModInfo.desc || tourModInfo.name;
    this.root.querySelector('#cycleModifierVal').textContent = tourModId === 'none'
      ? 'Standard'
      : `${tourModInfo.name} +${tourModInfo.bonusPct}%`;

    const tourProf = DIFFICULTY_PROFILES[tourDiffId] || DIFFICULTY_PROFILES.medium;
    const tourScroll = initialTravel(tourProf, this.settings).toFixed(2);
    this.root.querySelector('#diffMetaHint').textContent = `${tourProf.lanes} Lanes · ${tourScroll}s · ±${Math.round(tourProf.perfect * 1000)}ms`;

    const freeProf = DIFFICULTY_PROFILES[this.settings.difficulty] || DIFFICULTY_PROFILES.medium;
    const freeScroll = initialTravel(freeProf, this.settings).toFixed(2);
    const freeMeta = `${freeProf.lanes} Lanes · ${freeScroll}s · ±${Math.round(freeProf.perfect * 1000)}ms`;
    this.root.querySelectorAll('[data-bind="diffMeta"]').forEach((el) => { el.textContent = freeMeta; });

    this._renderFooterHints();
  }

  // MARK: - Tab Switching & Unified Songs / Apple Music Browser

  switchTab(tab) {
    if (this.activeTab === 'gear' && tab !== 'gear') {
      this.tickets.sample.classList.add('hidden');
      this.callbacks.onGearShowcase?.({ active: false });
      this.callbacks.onGearChanged?.(this.campaign.equippedGear);
    }
    if (tab !== this.activeTab) this.callbacks.onStopPreview?.();
    this.activeTab = tab;
    this.root.querySelectorAll('.nav-blade').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === tab);
      b.setAttribute('aria-pressed', b.dataset.tab === tab);
    });
    this.root.querySelector('#tourTabPanel').classList.toggle('hidden', tab !== 'tour');
    this.root.querySelector('#liveTabPanel').classList.toggle('hidden', tab !== 'live');
    this.root.querySelector('#libraryTabPanel').classList.toggle('hidden', tab !== 'library');
    this.root.querySelector('#gearTabPanel').classList.toggle('hidden', tab !== 'gear');
    this._syncLiveVisibility();
    this._showSourceDrawer(false);
    if (tab === 'library') this._revealSong();

    if (tab === 'gear') {
      this.callbacks.onPreviewVenue?.(this.campaign.state.equippedVenue);
      this._switchGearSubtab(this.activeGearSubtab);
      this.callbacks.onPreviewModifier?.('none');
    } else if (tab === 'tour') {
      const activeGig = this._getSelectedGig();
      this.callbacks.onPreviewVenue?.(this.selectedVenueId);
      this.callbacks.onPreviewModifier?.((activeGig?.modifier && activeGig.modifier !== 'none') ? activeGig.modifier : (this.settings.modifier || 'none'));
    } else {
      this.callbacks.onPreviewModifier?.(this.settings.modifier || 'none');
      this.callbacks.onPreviewVenue?.(this.campaign.state.equippedVenue);
    }
    this.clearError();
    this.refreshCampaignViews();
  }

  _revealSong() {
    const list = this.activeLibrarySource === 'apple_music' ? '#amTrackList' : '#trackList';
    this.root.querySelector(list + ' .selected')?.scrollIntoView({ block: 'nearest' });
  }

  switchLibrarySource(src) {
    this.activeLibrarySource = src === 'apple_music' ? 'apple_music' : 'local';
    const isAM = this.activeLibrarySource === 'apple_music';

    this.root.querySelector('#librarySource').value = this.activeLibrarySource;
    this.root.querySelector('#localTracksPane').classList.toggle('hidden', isAM);
    this.root.querySelector('#amTracksPane').classList.toggle('hidden', !isAM);
    this.root.querySelector('#localLibTools').classList.toggle('hidden', isAM);
    this.root.querySelector('#amLibTools').classList.toggle('hidden', !isAM);
    this.root.querySelector('#libPracticeBtn').classList.toggle('hidden', isAM);
    this.root.querySelector('#libPlayBtn').disabled = isAM
      ? !!this.selectedAmPlaylistId && !this.selectedAmTrackId : !this.selectedTrackId;
    this.root.querySelector('#libPracticeBtn').disabled = !isAM && !this.selectedTrackId;
    this.root.querySelector('#libPlayLabel').textContent = isAM ? 'PLAY APPLE MUSIC' : 'PLAY';
    if (isAM) this._renderAppleMusicTrackList();
    else this._renderLocalTrackList();

    this._revealSong();
    this._renderFooterHints();
    this._syncArtwork();
    if (isAM && this.appleMusicPlaylists.length === 0 && this._permissionStatus?.appleMusicAutomation === 'authorized') {
      this.callbacks.onFetchAppleMusic?.({ target: 'library', silent: true });
    } else if (isAM && !this.selectedAmPlaylistId && this.appleMusicPlaylists.length) {
      const index = this.root.querySelector('#libAmPlaylistSelect').selectedIndex;
      this.callbacks.onBrowseAppleMusicPlaylist?.(this.appleMusicPlaylists[index]);
    }
  }

  _switchGearSubtab(sub) {
    this.clearError();
    this.activeGearSubtab = sub;
    const stage = STAGE_VIEWS.includes(sub);
    this.root.querySelectorAll('.gear-subtab, [data-stage], [data-vault-view]').forEach(b => {
      const active = b.dataset.sub === (stage ? 'stageRig' : sub) || b.dataset.stage === sub || b.dataset.vaultView === sub;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', active);
    });
    this.root.querySelector('#stageControls').classList.toggle('hidden', !stage);
    this.root.querySelector('#bandEditor').classList.toggle('hidden', sub !== 'emblem');
    this.tickets.sample.classList.toggle('hidden', sub !== 'ticketFoil');
    this.root.querySelector('#gearItemsPane').scrollTop = 0;
    const shopping = Object.hasOwn(GEAR, sub);
    this.root.querySelector('#gearItemsPane').classList.toggle('hidden', !shopping);
    this.root.querySelector('#gearVenuesPane').classList.toggle('hidden', sub !== 'venues');
    this.root.querySelector('#gearHofPane').classList.toggle('hidden', sub !== 'hof');
    this.callbacks.onGearChanged?.(this.campaign.equippedGear);
    this.callbacks.onGearShowcase?.({ active: shopping && sub !== 'ticketFoil', focus: sub });
    if (sub === 'hof') this.renderHallOfFame();
    else this.renderGearShop();
  }

  triggerPrimaryAction(practice = false, rehearsal = false) {
    if (this.loading || this.isSettingsOpen()) return;
    if (practice && this.activeTab !== 'tour' && !(this.activeTab === 'library' && this.activeLibrarySource === 'local')) return;
    this.clearError();
    const src = this.sources.selection;
    if (this.activeTab === 'tour') {
      const gig = this._getSelectedGig();
      if (!gig) return;
      if (practice && (!gig.track || gig.track.sourceType === 'apple_music')) return;
      if (gig.isLiveContract && !src) {
        this.sources.picker.focus();
        return;
      }
      this.callbacks.onStartCampaignGig?.(gig, {
        ...this.settings, difficulty: this.tourSetup(gig).difficulty, practice, rehearsal,
        ...(gig.isLiveContract ? { sourceId: src.id, sourceName: src.name } : {}),
      });
    } else if (this.activeTab === 'live') {
      if (!src) return this.sources.message('Choose a source before starting.');
      this.callbacks.onStartLive?.({
        ...this.settings,
        sourceId: src.id,
        sourceName: src.name,
        venueId: this.campaign.state.equippedVenue,
      });
    } else if (this.activeTab === 'library') {
      if (this.activeLibrarySource === 'apple_music') {
        const amTrack = this._filteredAppleMusicTracks().find((t) => t.id === this.selectedAmTrackId);
        if (!amTrack && this.appleMusicTracks.length) return this.showError('Select a matching song.');
        if (!amTrack) {
          this.callbacks.onFetchAppleMusic?.({ target: 'library' });
          return;
        }
        this.callbacks.onStartAppleMusicSong?.(amTrack, {
          ...this.settings,
          venueId: this.campaign.state.equippedVenue,
        });
        return;
      }
      const tr = this._filteredLocalTracks().find((t) => t.id === this.selectedTrackId);
      if (!tr) return this.showError('Select a track or import a file.');
      this.callbacks.onStartTrack?.({
        ...this.settings,
        trackId: this.selectedTrackId,
        filePath: tr?.filePath || null,
        venueId: this.campaign.state.equippedVenue,
        practice: !!practice,
      });
    }
  }

  // MARK: - World Tour Campaign & Bottom 5-Venue Photo Strip

  refreshCampaignViews() {
    this.tourVenues = this.campaign.buildTourVenues(this.tracks);
    this.root.querySelector('#topStarsCount').textContent = String(this.campaign.getTotalStars());
    this.root.querySelector('#topCashCount').textContent = this.campaign.state.cash.toLocaleString();
    this.root.querySelector('#tourSourceLabel').textContent = (this.campaign.state.tourSourceName || 'House Setlist').replace(/^Encore House Setlist$/, 'House Setlist');

    const curVenue = this.tourVenues.find((v) => v.id === this.selectedVenueId && v.unlocked)
      || this.tourVenues.find((v) => v.unlocked)
      || this.tourVenues[0];
    this.selectedVenueId = curVenue.id;

    // Bottom Full-Width 5-Venue Photo Strip
    const strip = this.root.querySelector('#venueStrip');
    const focusedVenue = [...strip.children].indexOf(document.activeElement);
    strip.innerHTML = '';
    for (const v of this.tourVenues) {
      const btn = document.createElement('button');
      const isSelected = this.activeTab === 'tour'
        ? v.id === this.selectedVenueId
        : v.id === this.campaign.state.equippedVenue;

      btn.setAttribute('aria-pressed', isSelected);
      btn.title = v.unlocked ? v.tagline : 'Preview · Unlock at ' + v.unlockStars + ' stars';
      btn.className = `venue-photo-card ${isSelected ? 'selected' : ''} ${v.unlocked ? 'unlocked' : 'locked'}`;
      btn.style.backgroundImage = `linear-gradient(180deg, rgba(8,8,14,0.08) 0%, rgba(8,8,14,0.22) 55%, rgba(6,6,10,0.92) 100%), url('${v.previewImg}')`;
      btn.innerHTML = `
        <div class="vp-top">
          <span class="vp-tier">T${v.tier}</span>
          <span class="vp-stars">${v.unlocked ? `★ ${v.venueStars}/${v.maxStars}` : `🔒 ${v.unlockStars} ★`}</span>
        </div>
        <div class="vp-name">${this._esc(v.name.replace(/^The\s+/i, ''))}</div>
      `;
      btn.addEventListener('click', () => {
        if (v.unlocked && this.activeTab === 'tour') {
          this.clearError();
          this._selectVenue(v);
        } else {
          this._equipVenue(v);
        }
      });
      strip.appendChild(btn);
    }

    if (focusedVenue >= 0) strip.children[focusedVenue]?.focus({ preventScroll: true });

    // Populate Hero Gig Card
    const venue = this.tourVenues.find((v) => v.id === this.selectedVenueId) || this.tourVenues[0];
    if (!venue.gigs.some((g) => g.gigId === this.selectedGigId)
      || (this._autoSelectedLiveOnly && venue.gigs.some((g) => !g.isLiveContract))) {
      this.selectedGigId = venue.gigs[0]?.gigId || null;
      this._autoSelectedLiveOnly = !!venue.gigs[0]?.isLiveContract;
    }

    const gig = this._getSelectedGig();
    if (gig) {
      this._renderHeroGigCard(venue, gig);
    }
    this._syncArtwork();
    this._syncRigDisplays();
  }

  _selectVenue(venue) {
    this.clearError();
    this.selectedVenueId = venue.id;
    const firstGig = venue.gigs[0] || null;
    this.selectedGigId = firstGig?.gigId || null;
    this._autoSelectedLiveOnly = !!firstGig?.isLiveContract;
    this.callbacks.onPreviewVenue?.(venue.id);
    this.callbacks.onPreviewModifier?.((firstGig?.modifier && firstGig.modifier !== 'none') ? firstGig.modifier : (this.settings.modifier || 'none'));
    this.refreshCampaignViews();
  }

  _selectGig(gig, venue) {
    this.clearError();
    this.selectedGigId = gig.gigId;
    this._autoSelectedLiveOnly = !!gig.isLiveContract;
    this.callbacks.onPreviewModifier?.((gig.modifier && gig.modifier !== 'none') ? gig.modifier : (this.settings.modifier || 'none'));
    this._renderHeroGigCard(venue, gig);
    this._syncArtwork();
    this._syncRigDisplays();
  }

  _renderGigBadges(gig) {
    const clear = gig.completion?.masteryByInstrument?.[this.settings.instrument];
    this.root.querySelector('#heroGigBadges').textContent = [
      gig.isBoss && 'Boss encore',
      gig.modifier !== 'none' && BOSS_MODIFIERS[gig.modifier]?.name,
      gig.completion?.stars && '★'.repeat(gig.completion.stars),
      clear && clear + ' clear',
    ].filter(Boolean).join(' · ');
  }

  _renderHeroGigCard(venue, gig) {
    const { track, isLiveContract } = gig;
    const title = this.root.querySelector('#heroGigTitle');
    title.textContent = isLiveContract ? 'Live Gig' : gig.title;
    title.title = gig.title;
    title.classList.toggle('long-title', title.textContent.length > 16);
    const artist = this.root.querySelector('#heroGigVenueName');
    artist.textContent = isLiveContract ? venue.name : gig.artist || venue.name;
    artist.title = artist.textContent;
    this.root.querySelector('#heroTrackTime').textContent = isLiveContract
      ? gig.contract.minAcc + '% accuracy   /   ' + gig.contract.minStreak + ' streak'
      : [tempoLabel(track?.bpm), durationLabel(track?.duration)].filter(Boolean).join('   /   ');
    const pillsWrap = this.root.querySelector('#heroGigPills');
    const restoreFocus = pillsWrap.contains(document.activeElement);
    pillsWrap.replaceChildren();
    venue.gigs.forEach((g, idx) => {
      const p = document.createElement('button');
      p.className = `hero-gig-pill ${g.gigId === gig.gigId ? 'active' : ''}`;
      const shortTitle = g.isLiveContract ? 'Live Gig' : g.title;
      p.title = g.isLiveContract ? g.contract.label : g.title + ' · ' + g.artist;
      p.setAttribute('aria-label', p.title);
      p.setAttribute('aria-pressed', g.gigId === gig.gigId);
      const number = document.createElement('span');
      number.textContent = String(idx + 1).padStart(2, '0');
      p.append(number, shortTitle);
      p.addEventListener('click', () => this._selectGig(g, venue));
      pillsWrap.appendChild(p);
    });

    if (restoreFocus) pillsWrap.querySelector('.active')?.focus({ preventScroll: true });
    const playLabel = this.root.querySelector('#tourPlayLabel');
    playLabel.classList.toggle('encore-label', gig.isBoss);
    playLabel.textContent = gig.isLiveContract ? 'TAP & PLAY' : (gig.isBoss ? 'PLAY ENCORE' : 'PLAY');
    const canPractice = !!gig.track && gig.track.sourceType !== 'apple_music';
    this.root.querySelector('#tourPracticeBtn').classList.toggle('hidden', !canPractice);
    this.root.querySelector('#rehearseBtn').classList.toggle('hidden', !canPractice || venue.tier > 2);
  }

  _getSelectedGig() {
    const venue = this.tourVenues.find((v) => v.id === this.selectedVenueId);
    if (!venue) return null;
    return venue.gigs.find((g) => g.gigId === this.selectedGigId) || venue.gigs[0] || null;
  }

  // MARK: - Apple Music Playlist & Direct Track Browser

  showAppleMusicPlaylists(playlists, { target = 'tour' } = {}) {
    this.appleMusicPlaylists = playlists || [];
    if (!this.appleMusicPlaylists.length) {
      this.showError('No Apple Music playlists found. Make sure Apple Music has songs and Automation permission is allowed.', {
        kind: 'automation',
        onRetry: () => this.callbacks.onFetchAppleMusic?.({ target }),
      });
      return;
    }

    const optsHtml = this.appleMusicPlaylists
      .map((pl, idx) => {
        const cnt = typeof pl.trackCount === 'number' ? pl.trackCount : (pl.tracks?.length || 0);
        return `<option value="${idx}">${this._esc(pl.name)} (${cnt.toLocaleString()} ${cnt === 1 ? 'track' : 'tracks'})</option>`;
      })
      .join('');

    // Populate BOTH Tour Source dropdown and Unified Songs Apple Music dropdown
    const tourSel = this.root.querySelector('#amPlaylistSelect');
    const libSel = this.root.querySelector('#libAmPlaylistSelect');
    tourSel.innerHTML = optsHtml;
    libSel.innerHTML = optsHtml;
    this.root.querySelector('#amPlaylistBar').classList.remove('hidden');

    // Show the connected Apple Music browser inside Songs & Apple Music
    this.root.querySelector('#amConnectHero').classList.add('hidden');
    this.root.querySelector('#amBrowserPane').classList.remove('hidden');
    this.root.querySelector('#amUseInTourBtn').classList.remove('hidden');
    this._syncAutomixTips();

    if (target === 'tour') {
      this._showSourceDrawer(true);
    } else {
      // Automatically browse the first playlist in Songs -> Apple Music!
      const defaultIdx = this.appleMusicPlaylists.length > 1 ? 1 : 0;
      libSel.value = String(defaultIdx);
      this.callbacks.onBrowseAppleMusicPlaylist?.(this.appleMusicPlaylists[defaultIdx]);
    }
  }

  setAppleMusicBrowserTracks(playlistId, playlistName, tracks) {
    if (this.selectedAmPlaylistId !== playlistId) {
      this.amSearchQuery = '';
      this.root.querySelector('#amSearchInput').value = '';
    }
    const index = this.appleMusicPlaylists.findIndex(p => (p.id || '__LIBRARY__') === playlistId);
    if (index >= 0) this.root.querySelector('#libAmPlaylistSelect').selectedIndex = index;
    this.selectedAmPlaylistId = playlistId;
    this.selectedAmPlaylistName = playlistName;
    this.appleMusicTracks = tracks || [];
    if (!this.appleMusicTracks.some((t) => t.id === this.selectedAmTrackId)) {
      this.selectedAmTrackId = this.appleMusicTracks[0]?.id || null;
    }
    this._renderAppleMusicTrackList();
  }

  _filteredAppleMusicTracks() {
    const q = this.amSearchQuery.trim().toLowerCase();
    if (!q) return this.appleMusicTracks;
    return this.appleMusicTracks.filter((t) =>
      `${t.title} ${t.artist}`.toLowerCase().includes(q)
    );
  }

  _renderAppleMusicTrackList() {
    this._renderSongs(true, this._filteredAppleMusicTracks());
  }

  _renderSongs(apple, tracks) {
    const id = apple ? 'selectedAmTrackId' : 'selectedTrackId';
    if (!tracks.some(t => t.id === this[id])) this[id] = tracks[0]?.id ?? null;
    const list = this.root.querySelector(apple ? '#amTrackList' : '#trackList');
    const rules = apple ? { ...this.settings, sourceType: 'live' } : this.settings;
    renderSetlist(list, tracks, this[id], track => {
      const key = apple && `live::${(track.artist || '').toLowerCase()}::${(track.title || '').toLowerCase()}`;
      return this.campaign.getHighScore(key || track.id, rules);
    }, value => {
      this[id] = value;
      if (!apple) this._syncLocalActions();
      this._syncArtwork();
    }, () => this.triggerPrimaryAction(false));
    if (apple === (this.activeLibrarySource === 'apple_music')) {
      this.root.querySelector('#libPlayBtn').disabled = !tracks.length;
      this.root.querySelector('#libPracticeBtn').disabled = !tracks.length;
      this._syncArtwork();
    }
  }

  _syncArtwork() {
    if (this.root.querySelector('#mainMenuOverlay').classList.contains('hidden')) return;
    let track;
    if (this.activeTab === 'tour') {
      track = this._getSelectedGig()?.track;
      this.artwork.show(this.root.querySelector('#heroCover'), track);
    } else if (this.activeTab === 'library') {
      const apple = this.activeLibrarySource === 'apple_music';
      const id = apple ? this.selectedAmTrackId : this.selectedTrackId;
      track = (apple ? this.appleMusicTracks : this.tracks).find(t => t.id === id);
      const row = this.root.querySelector(apple ? '#amTrackList .selected' : '#trackList .selected');
      if (row && row !== this.songCover.parentElement) row.prepend(this.songCover);
      this.artwork.show(this.songCover, track);
    } else if (this.activeTab === 'live') {
      this.artwork.show(this.root.querySelector('#npCover'), this.livePreview);
    } else {
      this.artwork.clear();
    }
    if (track?.id !== this._previewTrackId) {
      this._previewTrackId = track?.id;
      this.callbacks.onMenuSelection?.(track || null);
    }
  }

  _showSourceDrawer(open) {
    this._tourSourceOpen = open;
    this.root.querySelector('#tourSourceDrawer').classList.toggle('hidden', !open);
    this.root.querySelector('#toggleTourSourceBtn').setAttribute('aria-expanded', open);
  }

  hideAppleMusicPlaylistBar() {
    this._showSourceDrawer(false);
  }

  setPermissionStatus(status) {
    this._permissionStatus = status || null;
    this.sources.status = status;
    this.sources.render();
    const tourSub = this.root.querySelector('#tourAmStatusSub');
    const heroBtn = this.root.querySelector('#libConnectAmLabel');
    const heroSub = this.root.querySelector('#amHeroSub');

    if (!status) return;
    const am = status.appleMusicAutomation;
    if (am === 'authorized' && !this.root.querySelector('#mainMenuOverlay').classList.contains('hidden')) {
      this.artwork.retryMusic();
      this._syncArtwork();
    }

    if (tourSub) {
      tourSub.textContent = am === 'authorized'
        ? (this.appleMusicPlaylists.length ? `${this.appleMusicPlaylists.length} playlists` : 'Connected · Pick playlist')
        : am === 'denied' ? 'Needs permission' : 'Connect Apple Music';
    }

    if (am === 'authorized') {
      if (heroBtn) heroBtn.textContent = 'LOAD APPLE MUSIC PLAYLISTS';
      if (heroSub) heroSub.textContent = 'Apple Music is connected! Click below to load your playlists and browse individual songs.';
    } else if (am === 'denied') {
      if (heroBtn) heroBtn.textContent = 'OPEN AUTOMATION SETTINGS';
      if (heroSub) heroSub.textContent = 'Enable Music under System Settings → Privacy & Security → Automation → Encore, then return here.';
    } else {
      if (heroBtn) heroBtn.textContent = 'CONNECT APPLE MUSIC';
    }
  }

  // MARK: - Gear Shop & Hall of Fame

  _renderSeals(grid) {
    const seals = this.campaign.collectorSeals;
    const section = document.createElement('div');
    section.className = 'collector-seals';
    section.innerHTML = '<div class="gear-section-title">Collector seals</div><span role="status"></span>';
    const help = section.querySelector('span');
    const hint = 'Own all three pieces to unlock';
    help.textContent = hint;
    section.addEventListener('mouseleave', () => { help.textContent = hint; });
    section.addEventListener('focusout', () => { help.textContent = hint; });
    for (const set of COLLECTOR_SETS) {
      const owned = seals.includes(set);
      const wearing = this.campaign.state.equippedSeal === set.id;
      const missing = Object.entries(set.pieces)
        .filter(([kind,id]) => !this.campaign.state[GEAR[kind].owned].includes(id))
        .map(([kind,id]) => GEAR[kind].catalog.find(item => item.id === id).name);
      const button = document.createElement('button');
      button.className = 'seal-card';
      button.style.setProperty('--seal', set.color);
      button.dataset.seal = set.id;
      button.setAttribute('aria-pressed', wearing);
      button.setAttribute('aria-disabled', !owned);
      button.title = owned ? (wearing ? 'Remove from score plate' : 'Equip on score plate')
        : 'Still needed — ' + missing.join(' · ');
      button.innerHTML = `<span class="set-seal" aria-hidden="true">${set.mark}</span>
        <span>${set.name}<small>${wearing ? 'Equipped' : owned ? 'Equip seal' : (3 - missing.length) + ' / 3'}</small></span>`;
      const describe = () => {
        help.textContent = owned ? button.title : 'Next · ' + missing[0];
      };
      button.addEventListener('focus', describe);
      button.addEventListener('mouseenter', describe);
      button.addEventListener('click', () => {
        if (!owned) return describe();
        this.campaign.equipSeal(wearing ? null : set.id);
        this.callbacks.onGearChanged?.(this.campaign.equippedGear);
        this.renderGearShop();
        grid.querySelector(`[data-seal="${set.id}"]`).focus({ preventScroll: true });
      });
      section.append(button);
    }
    grid.append(section);
  }

  renderGearShop() {
    const st = this.campaign.state;

    const sub = this.activeGearSubtab;
    const grid = this.root.querySelector('#gearItemsPane');
    const focused = grid.contains(document.activeElement) ? document.activeElement.dataset.item : null;
    grid.replaceChildren();
    grid.dataset.kind = sub;
    grid.dataset.category = sub;
    if (sub === 'fretboardSkin') this._renderSeals(grid);
    let sample;
    if (sub === 'flameTheme') {
      sample = document.createElement('div');
      sample.className = 'trim-preview hidden';
      sample.setAttribute('aria-hidden', 'true');
      sample.innerHTML = `
        <div class="score-panel"><div class="panel-label">HUD PREVIEW</div></div>
        <div class="mult-dial full-combo" data-multiplier="4">
          <img class="mult-dial-art" src="./assets/ui-mult-dial-ring.png" alt="">
          <div class="mult-inner"><div class="mult-num">4×</div></div>
          <div class="combo-badge">FULL COMBO</div>
        </div>`;
      grid.append(sample);
    }
    const categories = sub === 'flameTheme' ? [sub, 'hudTrim'] : [sub];
    for (const kind of categories) {
      if (!Object.hasOwn(GEAR, kind)) continue;
      const trim = kind === 'hudTrim';
      const display = item => {
        const gear = { ...this.campaign.equippedGear, [kind]: item.id };
        if (kind === 'ticketFoil') this.tickets.previewFoil(gear, st.equippedVenue, item.name);
        else this.callbacks.onGearChanged?.(gear);
      };
      if (trim) {
        const heading = document.createElement('div');
        heading.className = 'gear-section-title';
        heading.innerHTML = 'HUD trim &amp; auras <span>4× · 8× · Full Combo</span>';
        grid.append(heading);
      }
      const { catalog, owned, equipped } = GEAR[kind];
      for (const item of catalog) {
        const wearing = st[equipped] === item.id;
        const bought = st[owned].includes(item.id);
        const gate = !bought && item.unlockStars > this.campaign.getTotalStars();
        const price = '$' + item.cost.toLocaleString();
        const action = wearing ? 'Equipped' : bought ? 'Equip' : gate ? item.unlockStars+' ★' : 'Buy';
        const card = document.createElement('button');
        card.className = 'gear-card';
        card.dataset.item = item.id;
        card.classList.toggle('equipped', wearing);
        card.classList.toggle('preview', wearing && !trim);
        card.classList.toggle('available', !wearing && (bought || (!gate && st.cash >= item.cost)));
        card.setAttribute('aria-pressed', wearing);
        if (trim) card.dataset.hudTrim = item.id;
        if (kind === 'flameTheme') card.title = 'Includes hit flames, Whammy trails, Overdrive and free miss smoke';
        const art = kind === 'emblem' ? '<canvas width="180" height="180" aria-hidden="true"></canvas>'
          : kind === 'stageRig' ? '<span class="amp-swatch" aria-hidden="true"></span>'
          : kind === 'ticketFoil' ? `<img class="foil-swatch" alt="" src="./assets/${item.cost ? 'ticket-foil-' + item.id + '.jpg' : 'stage-garage.jpg'}">`
          : kind === 'finaleKit' ? '<span class="finale-swatch" aria-hidden="true"></span>'
          : trim ? '<span class="trim-sample" aria-hidden="true">4×</span>'
          : kind === 'flameTheme' ? '<span class="flame-swatch"></span>'
          : `<img class="gear-thumb" src="${item.preview || './assets/thumb-gear-' + item.id + '.png'}" alt="">`;
        card.style.setProperty('--finish', item.color || '#ffb762');
        card.innerHTML = `
          ${art}
          <span class="gear-copy">
            <span class="gear-name">${this._esc(item.name)}</span>
            ${trim ? '' : `<span class="gear-desc">${this._esc(item.desc)}</span>`}
          </span>
          <span class="gear-status">${action}${bought ? '' : '<strong>' + price + '</strong>'}</span>`;
        if (kind === 'emblem') drawEmblem(card.querySelector('canvas').getContext('2d'), item.id, 90, 90, 175, item.color);
        if (wearing && kind === 'ticketFoil') display(item);
        const preview = () => {
          if (card.classList.contains('preview')) return;
          this.clearError();
          grid.querySelector('.preview')?.classList.remove('preview');
          card.classList.add('preview');
          if (sample) {
            sample.classList.toggle('hidden', !trim);
            if (trim) sample.dataset.hudTrim = item.id;
          }
          display(item);
        };
        card.addEventListener('mouseenter', preview);
        card.addEventListener('focus', preview);
        card.addEventListener('click', () => {
          preview();
          if (wearing) return;
          const result = this.campaign.buyOrEquip(kind, item.id);
          if (!result.ok) return this.showError(result.reason);
          this.clearError();
          this.callbacks.onGearChanged?.(this.campaign.equippedGear);
          this.refreshCampaignViews();
          this.renderGearShop();
        });
        grid.appendChild(card);
      }
    }

    if (focused) grid.querySelector(`[data-item="${focused}"]`)?.focus({ preventScroll: true });
    const venue = VENUES.find(v => v.id === st.equippedVenue) || VENUES[0];
    this.root.querySelector('#equippedVenueName').textContent = venue.name;
    this.root.querySelector('#equippedVenueInfo').textContent = venue.tagline;
  }

  renderHallOfFame() {
    const list = this.root.querySelector('#hofList');
    const entries = this.campaign.getHallOfFame(25);
    if (!entries.length) {
      list.innerHTML = `<div class="empty-hof">No personal high scores yet. Play any track or Apple Music / Spotify song to enter the Hall of Fame!</div>`;
      return;
    }
    list.innerHTML = entries
      .map((e, i) => `
        <div class="hof-row">
          <div class="hof-rank">#${i + 1}</div>
          <div class="hof-meta">
            <div class="hof-title">${this._esc(e.title)}</div>
            <div class="hof-sub">${e.legacy ? 'Legacy score · Setup unknown' : this._esc(setupLabel(e))}${e.difficulty === 'medium' && e.instrument === 'full' && !e.chart ? ' · Earlier chart' : ''}</div>
          </div>
          <div class="hof-stars">${e.legacy ? '' : '★'.repeat(e.stars) + '☆'.repeat(5 - e.stars)}</div>
          <div class="hof-score-col">
            <strong>${e.score.toLocaleString()}</strong>
            <span>${e.legacy ? 'Score only' : e.accuracy.toFixed(1) + '% · ' + e.maxStreak + ' streak'}</span>
          </div>
        </div>
      `)
      .join('');
  }

  // MARK: - Live Audio, Tracks, Controllers & Footer Hints

  setNowPlaying(info) {
    if (this.root.querySelector('#mainMenuOverlay').classList.contains('hidden')) {
      this.artwork.show(document.getElementById('hudLiveCover'), info);
    }
  }

  _syncLiveVisibility() {
    this.sources.setVisible(this.activeTab === 'live' && !document.hidden && !this.loading &&
      !this.root.querySelector('#mainMenuOverlay').classList.contains('hidden'));
  }

  _showLivePreview(info) {
    this.livePreview = info;
    this.artwork.show(this.root.querySelector('#npCover'), info);
    const card = this.root.querySelector('#menuNowPlayingCard');
    const title = this.root.querySelector('#npSongTitle');
    const label = this.root.querySelector('#npAppLabel');
    const badge = this.root.querySelector('#npBestBadge');
    card.classList.toggle('hidden', !info);
    if (!info) {
      title.title = title.textContent = label.textContent = badge.textContent = '';
      return;
    }
    label.textContent = `NOW PLAYING · ${info.app.toUpperCase()}`;
    title.title = title.textContent = [info.title, info.artist].filter(Boolean).join(' — ');
    const best = this.campaign.getHighScore(info.trackKey, { ...this.settings, sourceType: 'live' });
    badge.textContent = best
      ? `BEST ${'★'.repeat(best.stars)}\n${best.score.toLocaleString()}`
      : 'UNPLAYED';
  }

  setAudioApps(apps) {
    this.sources.refresh(apps);
  }

  setTracks(tracks, selectTrackId = null) {
    // Imported file IDs are path-based, so replacing a file can change its
    // artwork without changing its ID.
    if (this.tracks.length) this.artwork.invalidateLocal();
    this.tracks = tracks || [];
    if (selectTrackId) {
      this.selectedTrackId = selectTrackId;
      this.localFavoritesOnly = false;
      this.localSearchQuery = '';
      this.root.querySelector('#localSearchInput').value = '';
    }
    this._renderLocalTrackList();
    this.refreshCampaignViews();
  }

  _filteredLocalTracks() {
    return this.campaign.localSongs(this.tracks, this.settings, this.localSearchQuery, this.localFavoritesOnly);
  }

  _renderLocalTrackList() {
    const tracks = this._filteredLocalTracks();
    this._renderSongs(false, tracks);
    const { localFavorites, localSort } = this.campaign.state;
    for (const button of this.root.querySelectorAll('[data-local-sort]')) {
      button.setAttribute('aria-pressed', String(localSort === button.dataset.localSort));
    }
    this.root.querySelector('#localFavoritesOnly').setAttribute('aria-pressed', String(!!this.localFavoritesOnly));
    const favorites = new Set(localFavorites);
    this.root.querySelectorAll('#trackList .track-card').forEach((row, index) => {
      const track = tracks[index];
      if (favorites.has(track.id)) {
        row.querySelector('.track-number').textContent = '★';
        row.classList.add('favorite');
      }
      if (track.album) row.querySelector('.track-sub').append(' · ' + track.album);
      if (localSort === 'Shred') row.querySelector('.track-bpm').textContent = 'Shred ' + (track.shredRating || 0).toFixed(1);
      if (localSort === 'Stars') row.querySelector('.track-bpm').textContent =
        (this.campaign.getHighScore(track.id, this.settings)?.stars || 0) + ' ★';
    });
    this._syncLocalActions();
  }

  _syncLocalActions() {
    const track = this.tracks.find(t => t.id === this.selectedTrackId);
    const button = this.root.querySelector('#localFavorite');
    const favorite = !!track && this.campaign.state.localFavorites.includes(track.id);
    button.disabled = !track;
    button.setAttribute('aria-pressed', String(favorite));
    button.textContent = favorite ? '★ Favorite' : '☆ Favorite';
    this.root.querySelector('#localRemove').disabled = this._removing || track?.sourceType !== 'local';
  }

  async _removeLocalTrack() {
    const track = this.tracks.find(t => t.id === this.selectedTrackId);
    if (track?.sourceType !== 'local' || this._removing) return;
    this._removing = true;
    this._syncLocalActions();
    this.callbacks.onStopPreview?.();
    try {
      const result = await this.callbacks.onRemoveTrack(track.id);
      if (!result?.ok) throw new Error('Could not remove this song from Encore.');
      this.campaign.forgetLocalTrack(track);
      this.setTracks(this.tracks.filter(t => t.id !== track.id));
      if (this.activeTab === 'library' && this.activeLibrarySource === 'local') {
        (this.root.querySelector('#trackList .selected') || this.root.querySelector('#localSearchInput')).focus();
      }
    } catch (error) {
      this.showError(error.message);
    } finally {
      this._removing = false;
      this._syncLocalActions();
    }
  }

  switchToLibraryTab(selectTrackId) {
    if (selectTrackId) this.setTracks(this.tracks, selectTrackId);
    this.switchLibrarySource('local');
    this.switchTab('library');
  }

  setControllers(controllers) {
    this.controllers = controllers || [];
    const pill = this.root.querySelector('#controllerPill');
    const txt = this.root.querySelector('#controllerPillText');
    if (this.controllers.length > 0) {
      const c = this.controllers[0];
      pill.classList.add('connected');
      txt.textContent = `${c.name}${c.hasHaptics ? ' · Haptics' : ''}`;
    } else {
      pill.classList.remove('connected');
      txt.textContent = 'Keyboard';
    }
    this._renderFooterHints();
  }

  _renderFooterHints() {
    const el = this.root.querySelector('#consoleFooterHints');
    if (!el) return;
    const usePad = this.callbacks.getInputKind() === 'gamepad';
    if (this.activeTab === 'gear') {
      el.textContent = usePad ? '◀ ▶ Category    ·    ▲ ▼ Item    ·    A Select    ·    X Scores    ·    Y Venues    ·    B World Tour'
        : '1–4 Tabs    ·    ← → Category    ·    ↑ ↓ Item    ·    Enter Select    ·    ⌘, Settings';
      return;
    }
    const gig = this._getSelectedGig();
    const tour = this.activeTab === 'tour';
    const library = this.activeTab === 'library';
    const canPractice = tour ? gig?.track && gig.track.sourceType !== 'apple_music' : library && this.activeLibrarySource === 'local';
    const difficulty = tour ? this.tourSetup(gig).difficulty : this.settings.difficulty;
    const profile = DIFFICULTY_PROFILES[difficulty];
    const b = this.callbacks.getBindings?.()?.[usePad ? 'gamepad' : 'keyboard'];
    const keys = b?.lanes.slice(0, profile?.lanes).map(a => formatKeyCode(a[0])).join(' ') || '';
    const coach = this.root.querySelector('#gigCoach');
    coach.disabled = gig?.track?.id !== OPENING_TRACK;
    coach.textContent = !coach.disabled ? keys + ' · Soundcheck ›'
      : gig?.isLiveContract ? 'Play 15s · Hit 5 notes'
      : this.settings.playStyle === 'strum' ? 'Hold ' + keys + ' · Strum with ' + formatKeyCode(b?.strum?.[0])
      : difficulty === 'medium' && this.settings.instrument === 'full' ? keys + ' · One fret at a time'
      : gig?.tier === 2 ? keys + ' · Tap pairs together'
      : keys + ' · Tap at the rings';
    if (usePad) {
      el.innerHTML = `
        <span><kbd>L1 R1</kbd> Tabs</span>
        <span><kbd>◀ ▶</kbd> ${library ? 'Source' : 'Venue'}</span>
        <span><kbd>▲ ▼</kbd> Browse</span>
        <span><kbd>Y</kbd> ${tour && gig?.isLiveContract ? 'Source' : 'Instrument'}</span>
        <span><kbd>X</kbd> ${tour ? 'Play style' : 'Difficulty'}</span>
        ${tour ? '<span><kbd>R2</kbd> Difficulty</span>' : ''}
        ${canPractice ? '<span><kbd>Options</kbd> Practice</span>' : ''}
        <span><kbd class="a-btn">A</kbd> Play</span>
      `;
    } else {
      const lanes = b?.lanes || [['KeyA'], ['KeyS'], ['KeyD'], ['KeyF'], ['KeyG']];
      const chips = lanes.slice(0, profile?.lanes).map((a, i) => `<span class="mini-fret lane-${i}">${this._esc(formatKeyCode(a[0]))}</span>`).join('');
      el.innerHTML = `
        <span class="hint-frets">Frets ${chips}</span>
        <span><kbd>1–4</kbd> Tabs</span>
        <span><kbd>↑ ↓</kbd> Browse</span>
        <span><kbd>← →</kbd> ${library ? 'Source' : 'Venue'}</span>
        ${library ? '<span><kbd>/</kbd> Search</span>' : ''}
        ${canPractice ? '<span><kbd>P</kbd> Practice</span>' : ''}
        <span><kbd>Enter</kbd> Play</span>
        <span><kbd>⌘,</kbd> Settings</span>
      `;
    }
  }

  _renderPresets(device, bindings) {
    const presets = this.root.querySelector('#inputPresets');
    presets.innerHTML = INPUT_PRESETS[device].map((p, i) => {
      const active = matchesPreset(device, bindings, p) && this.settings.playStyle === (p.style || 'tap');
      return `<button data-preset="${i}" aria-pressed="${active}">${p.name}<small>${p.hint}</small></button>`;
    }).join('');
    const restart = device === 'keyboard' ? 'KeyR' : 'Options';
    this.root.querySelector('#restartHelp').textContent = isBound(bindings, restart)
      ? 'Quick restart unavailable · ' + formatKeyCode(restart) + ' assigned'
      : 'Hold ' + formatKeyCode(restart) + ' to restart a run';
  }

  renderRemapList(bindings) {
    if (!bindings) return;
    const dev = this._remapDevice || 'gamepad';
    const b = bindings[dev];
    this._renderPresets(dev, b);
    const container = this.root.querySelector('#remapList');
    const status = this.root.querySelector('#remapStatusText');
    container.innerHTML = '';

    const rows = [
      ...LANE_NAMES.map((name, idx) => ({
        label: `Fret ${idx + 1} (${name})`,
        action: 'lane',
        laneIndex: idx,
        current: formatKeyCode(b.lanes[idx]?.[0]),
        laneClass: `lane-${idx}`,
      })),
      { label: 'Strum bar', action: 'strum', laneIndex: null, current: formatKeyCode(b.strum?.[0]) },
      { label: 'Star Power', action: 'starPower', laneIndex: null, current: formatKeyCode(b.starPower?.[0]) },
      ...(b.whammy ? [{ label: 'Whammy', action: 'whammy', laneIndex: null, current: formatKeyCode(b.whammy[0]) }] : []),
      { label: 'Pause Menu', action: 'pause', laneIndex: null, current: formatKeyCode(b.pause?.[0]) },
    ];

    for (const r of rows) {
      const row = document.createElement('div');
      row.className = 'remap-row';
      row.innerHTML = `
        <span class="remap-label ${r.laneClass || ''}" id="binding-${r.laneClass || r.action}">${r.label}</span>
        <button class="remap-key-btn" id="key-${r.laneClass || r.action}"
          aria-labelledby="binding-${r.laneClass || r.action} key-${r.laneClass || r.action}">${this._esc(r.current)}</button>
      `;
      const btn = row.querySelector('button');
      btn.addEventListener('click', async () => {
        if (btn.classList.contains('listening')) return;
        btn.classList.add('listening');
        btn.textContent = '…';
        status.textContent = `Listening for ${dev === 'gamepad' ? 'controller button' : 'keyboard key'} for "${r.label}"...`;
        const bound = await this.callbacks.onStartRemap?.(dev, r.action, r.laneIndex);
        if (!btn.isConnected) return;
        btn.classList.remove('listening');
        btn.textContent = bound ? formatKeyCode(bound) : r.current;
        if (container.querySelector('.listening')) return;
        if (bound) {
          r.current = btn.textContent;
          this._renderPresets(dev, b);
          status.textContent = `Bound "${r.label}" to ${formatKeyCode(bound)}!`;
          this._renderFooterHints();
        } else {
          status.textContent = bound === false ? 'Already assigned or reserved. Choose a different button.' : 'Remap cancelled.';
        }
      });
      container.appendChild(row);
    }
  }

  showMainMenu() {
    this.root.querySelector('#mainMenuOverlay').classList.remove('hidden');
    if (this.activeTab === 'gear') this._switchGearSubtab(this.activeGearSubtab);
    this.refreshCampaignViews();
    this.root.querySelector('#pauseOverlay').classList.add('hidden');
    this.root.querySelector('#resultsOverlay').classList.add('hidden');
    this.loading = false;
    this.root.querySelector('#loadingOverlay').classList.add('hidden');
    this._syncLiveVisibility();
  }

  hideMainMenu() {
    this.sources.setVisible(false);
    this._previewTrackId = undefined;
    this.callbacks.onMenuSelection?.(null);
    this.artwork.clear();
    this.root.querySelector('#mainMenuOverlay').classList.add('hidden');
  }

  showLoading(title, sub) {
    this.loading = true;
    this.sources.setVisible(false);
    this.root.querySelector('#loadingTitle').textContent = title;
    this.root.querySelector('#loadingSub').textContent = sub || '';
    this.root.querySelector('#loadingOverlay').classList.remove('hidden');
  }

  hideLoading() {
    this.loading = false;
    this.root.querySelector('#loadingOverlay').classList.add('hidden');
    this._syncLiveVisibility();
  }

  showPause(trackTitle, practice = false) {
    this.root.querySelector('#pauseFullSongBtn').classList.toggle('hidden', !practice);
    this.root.querySelector('#pauseTrackName').textContent = trackTitle || 'Live session';
    this.root.querySelector('#pauseOverlay').classList.remove('hidden');
  }

  hidePause() {
    this.root.querySelector('#pauseOverlay').classList.add('hidden');
  }

  _showBreakdown(rows = [], timing) {
    const list = this.root.querySelector('#sectionRows');
    this.root.querySelector('#resultsSections').classList.toggle('hidden', !rows.length);
    list.replaceChildren();
    for (const { section, hits, total, accuracy, tier } of rows) {
      const row = document.createElement('button');
      row.className = 'section-row ' + (total ? tier : 'unplayed');
      const label = document.createElement('span');
      label.textContent = section.name;
      const bar = document.createElement('i');
      bar.style.setProperty('--accuracy', accuracy + '%');
      const percent = document.createElement('strong');
      percent.textContent = total ? Math.floor(accuracy) + '%' : '—';
      row.append(label, bar, percent);
      row.title = total ? `${hits} of ${total} notes hit` : 'Not played';
      row.setAttribute('aria-label', `${section.name}, ${percent.textContent}, ${row.title}. Practice at 70% with loop on`);
      row.onclick = () => this.callbacks.onPracticeSection(section);
      list.append(row);
    }

    const plot = this.root.querySelector('#timingPlot');
    const offset = this.root.querySelector('#timingOffset');
    const signed = n => (n < 0 ? '−' : '+') + Math.abs(n) + ' ms';
    offset.textContent = timing?.count ? signed(timing.medianMs) + ' median · ' + signed(timing.meanMs) + ' mean' : '';
    plot.replaceChildren();
    if (!timing || timing.count < 3) {
      plot.textContent = timing?.count ? 'Hit 3 notes to see your timing spread.' : 'No timed hits this run.';
      plot.setAttribute('aria-label', plot.textContent + ' ' + offset.textContent);
      return;
    }
    const { early, onBeat, late, bins, centerRadius } = timing;
    plot.setAttribute('aria-label', `Hit timing, ${early} early, ${onBeat} on beat, ${late} late. ${offset.textContent}`);
    const peak = Math.max(...bins);
    bins.forEach((count, i) => {
      const bar = document.createElement('i');
      const distance = i - Math.floor(bins.length / 2);
      bar.className = Math.abs(distance) <= centerRadius ? 'on-beat' : distance < 0 ? 'early' : 'late';
      bar.style.height = count * 100 / peak + '%';
      plot.append(bar);
    });
  }

  showResults(trackTitle, summary, failed = false, extras = {}) {
    if (this.isSettingsOpen()) this.closeSettings();
    const allPerfect = extras.eligible && extras.reason === 'completed' && !extras.rulesChanged
      && summary.fullCombo && summary.perfect > 0
      && !summary.missed && !summary.good && !summary.great;
    const section = allPerfect ? null : extras.hardestSection;
    const practice = this.root.querySelector('#resultsPracticeBtn');
    practice.classList.toggle('hidden', !section);
    practice.onclick = () => this.callbacks.onPracticeSection(section);
    this._showBreakdown(extras.sections, extras.timing);
    const feedback = [];
    if (extras.error) feedback.push(extras.error);
    if (extras.eligible === false && extras.rule) feedback.push(extras.rule);
    if (extras.rulesChanged) feedback.push('Setup changed during the song. Play again for a ranked score.');
    if (section) {
      practice.textContent = 'Practice ' + section.name + ' at 70%';
      feedback.push(`${section.name} · ${section.missed} missed · ${section.early} early · ${section.late} late`);
    }
    this.root.querySelector('#resultsNote').textContent = feedback.join('\n');
    const outcome = { interrupted: 'SESSION INTERRUPTED', switched: 'TRACK CHANGED', stopped: 'SESSION ENDED', cancelled: 'CANCELLED' };
    this.root.querySelector('#resultsKicker').textContent = failed ? 'GIG FAILED' : outcome[extras.reason]
      || (extras.eligible === false ? 'SET INCOMPLETE' : allPerfect ? 'EVERY NOTE PERFECT' : 'ENCORE COMPLETE');
    this.root.querySelector('#resultsTrackTitle').textContent = trackTitle || 'Session Results';
    this.root.querySelector('#resultsTrackTitle').classList.toggle('long-title', trackTitle?.length > 25);
    this.root.querySelector('#resultsMode').textContent = [
      extras.mode, !extras.rulesChanged && extras.rules && setupLabel(extras.rules),
    ].filter(Boolean).join('  /  ');
    this.root.querySelector('#resultsScore').textContent = summary.score.toLocaleString();
    const judged = summary.perfect + summary.great + summary.good + summary.missed;
    this.root.querySelector('#resAcc').textContent = judged ? summary.accuracy.toFixed(1) + '%' : '—';
    this.root.querySelector('#resStreak').textContent = String(summary.maxStreak);
    this.root.querySelector('#resPerfect').textContent = String(summary.perfect);
    this.root.querySelector('#resGreat').textContent = String(summary.great);
    this.root.querySelector('#resGood').textContent = String(summary.good);
    this.root.querySelector('#resMiss').textContent = String(summary.missed);

    const recBadge = this.root.querySelector('#resultsRecordBadge');
    recBadge.classList.toggle('hidden', !extras.isNewRecord || failed);
    const delta = this.root.querySelector('#resultsDelta');
    const previous = extras.previousScore;
    const difference = summary.score - previous;
    delta.textContent = previous == null ? 'points'
      : difference === 0 ? 'Tied personal best'
      : (difference > 0 ? '+' : '') + difference.toLocaleString() + ' vs best of ' + previous.toLocaleString();
    const ticket = this.root.querySelector('#resultsTicketBtn');
    ticket.classList.toggle('hidden', !extras.ticket);
    ticket.onclick = () => this.tickets.show(extras.ticket);

    const rewardsEl = this.root.querySelector('#resultsRewards');
    const chips = [];
    if (extras.eligible && summary.fullCombo) chips.push(summary.goldStars ? 'Gold Stars · Full Combo' : 'Full Combo');
    if (extras.newStars > 0) chips.push(`+${extras.newStars} ★ on Tour`);
    if (extras.cashEarned > 0) chips.push(`+$${extras.cashEarned.toLocaleString()} Tour Cash` +
      (extras.cashPct ? ` (includes +${extras.cashPct}%)` : ''));
    if (extras.setBonus) chips.push(`Encore set · includes $${extras.setBonus.toLocaleString()} bonus`);
    else if (extras.setCount) chips.push(`Encore set · ${extras.setCount}/3 gigs · +25% at 3`);
    if (summary.breAwarded && summary.breBankedScore > 0) chips.push(`Big Rock Ending +${summary.breBankedScore.toLocaleString()}`);
    if (extras.mode === 'World Tour' && !extras.newlyUnlockedVenues?.length) {
      const needed = VENUES.find(v => !this.campaign.isVenueUnlocked(v));
      if (needed) {
        const gap = needed.unlockStars - this.campaign.getTotalStars();
        chips.push(`${gap} more ${gap === 1 ? 'star' : 'stars'} to ${needed.name.split(' ').at(-1)}`);
      }
    }
    rewardsEl.replaceChildren();
    if (chips.length) {
      rewardsEl.innerHTML = chips.map((c) => `<span class="reward-chip">${this._esc(c)}</span>`).join('');
      rewardsEl.classList.remove('hidden');
    } else {
      rewardsEl.classList.add('hidden');
    }
    this._showNextGig(summary.score, extras);

    const starsEl = this.root.querySelector('#resultsStars');
    const earned = failed || extras.eligible === false ? 0 : summary.stars;
    const gold = earned === 5 && summary.goldStars;
    starsEl.classList.toggle('gold', !!gold);
    starsEl.setAttribute('aria-label', gold ? '5 gold stars' : `${earned} of 5 stars`);
    starsEl.innerHTML = '';
    for (let i = 1; i <= 5; i++) {
      const s = document.createElement('span');
      s.className = `result-star ${i <= earned ? 'earned' : ''}`;
      s.textContent = '★';
      starsEl.appendChild(s);
    }
    this.root.querySelector('#resultsOverlay').classList.remove('hidden');
  }

  _showNextGig(score, extras) {
    const { newlyUnlockedVenues = [], targetScore } = extras;
    const venue = newlyUnlockedVenues.length && this.campaign.buildTourVenues(this.tracks)
      .find(v => v.unlocked && newlyUnlockedVenues.includes(v.name));
    const next = venue && venue.gigs.find(g => g.track);
    const title = this.root.querySelector('#resultsEncoreTitle');
    const detail = this.root.querySelector('#resultsEncoreDetail');
    const button = this.root.querySelector('#resultsNextBtn');
    this.root.querySelector('#resultsEncore').classList.toggle('hidden', !venue && !targetScore);
    button.classList.toggle('hidden', !next);
    button.toggleAttribute('data-dialog-focus', !!next);
    const replay = this.root.querySelector('#replayTrackBtn');
    replay.classList.toggle('amp-primary', !next);
    replay.toggleAttribute('data-dialog-focus', !next);
    if (targetScore) {
      title.textContent = score > targetScore ? 'Challenge won' : score === targetScore ? 'Tie game' : 'Try again';
      detail.textContent = 'Target ' + targetScore.toLocaleString() + ' · ' +
        (score > targetScore ? (score - targetScore).toLocaleString() + ' ahead'
          : score === targetScore ? 'Tied' : (targetScore - score).toLocaleString() + ' behind');
    } else if (venue) {
      title.textContent = newlyUnlockedVenues.join(' + ') + ' unlocked';
      detail.textContent = next ? [next.title, next.difficulty,
        DIFFICULTY_PROFILES[next.difficulty].lanes + ' lanes', BOSS_MODIFIERS[next.modifier].name,
      ].join(' · ') : 'Choose your next show in Tour.';
    }
    button.onclick = next ? () => {
      if (this.loading) return;
      this.selectedVenueId = venue.id;
      this.selectedGigId = next.gigId;
      this.refreshCampaignViews();
      this.callbacks.onStartCampaignGig?.(next, { ...this.settings, difficulty: next.difficulty });
    } : null;
  }

  playResultsPrimary() {
    this.root.querySelector('#resultsOverlay .amp-primary:not(.hidden)')?.click();
  }

  hideResults() {
    this.tickets.close();
    this.root.querySelector('#resultsOverlay').classList.add('hidden');
  }

  showError(msg, opts = {}) {
    const box = this.root.querySelector('#menuErrorBanner');
    this.root.querySelector('#menuErrorText').textContent = msg;

    const kind = opts.kind
      || (/automation|apple events|-1743|apple music/i.test(msg) ? 'automation'
        : /system audio|screen|recording|OSStatus|audio tap/i.test(msg) ? 'audio'
        : 'general');

    const autoBtn = this.root.querySelector('#openAutomationPrivacyBtn');
    const audioBtn = this.root.querySelector('#openPrivacyBtn');
    const retryBtn = this.root.querySelector('#retryErrorBtn');

    autoBtn.classList.toggle('hidden', kind !== 'automation');
    audioBtn.classList.toggle('hidden', kind !== 'audio');
    this._retryErrorHandler = typeof opts.onRetry === 'function' ? opts.onRetry : null;
    retryBtn.classList.toggle('hidden', !this._retryErrorHandler);

    box.classList.remove('hidden');
  }

  clearError() {
    this._retryErrorHandler = null;
    if (this._previewOnly) {
      this.callbacks.onPreviewVenue?.(this.activeTab === 'tour' ? this.selectedVenueId : this.campaign.state.equippedVenue);
      this._previewOnly = false;
    }
    this.root.querySelector('#menuErrorBanner').classList.add('hidden');
  }

  _esc(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
}
