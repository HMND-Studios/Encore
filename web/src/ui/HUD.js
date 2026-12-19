import { LANE_MARKS } from '../game/LaneMarks.js';
import { isBound, LANE_NAMES } from '../game/InputManager.js';
import { BOSS_MODIFIERS, COLLECTOR_SETS } from '../game/CampaignManager.js';
import { PRACTICE_RATES, stepPracticeRate } from '../game/Sections.js';

const instrumentNames = { guitar: 'Guitar', bass: 'Bass', drums: 'Drums', full: 'Full Mix' };

export function liveLockProgress(isLive, exactSync, bufferFill, delaySeconds) {
  if (!isLive || !exactSync || !(bufferFill < .99)) return null;
  const fill = Math.max(0, bufferFill);
  return { percent: Math.round(fill * 100), seconds: (1 - fill) * delaySeconds };
}

const streakLights = Array.from({ length: 10 }, (_, i) => {
  const angle = (i * 17 - 76.5) * Math.PI / 180;
  return `<circle cx="${50 + 29 * Math.sin(angle)}" cy="${50 - 29 * Math.cos(angle)}" r="2.3"/>`;
}).join('');

export class GameHUD {
  constructor(rootEl, callbacks = {}) {
    this.root = rootEl;
    this.callbacks = callbacks;
    this.visible = false;
    this.showHints = true;
    this._popupTimer = null;
    this._bannerTimer = null;
    this._toastTimer = null;
    this._lastScore = -1;
    this._lastStreak = -1;
    this._lastMult = -1;
    this._lastSP = -1;
    this._lastRock = -1;
    this._lastAcc = -1;
    this._lastBpm = -1;
    this._lastSpActive = false;
    this._lastSpActiveBar = false;
    this._lastHeatPct = -1;
    this._practiceSections = [];
    this._practiceLoopOn = true;
    this._practiceRate = 1.0;
    this._build();
  }

  _build() {
    this.root.innerHTML = `
      <div class="hud-layer hidden" id="hudLayer" tabindex="-1">
        <div class="hud-danger" aria-hidden="true"></div>
        <div class="count-in" id="countIn" role="status"></div>
        <div class="restart-hold hidden" id="restartHold" role="status">Hold to restart</div>
        <div class="live-lock hidden" id="hudLiveLock" role="progressbar" aria-label="Locking live audio" aria-valuenow="0">
          <div class="lock-dial" id="hudLockPercent"></div>
          <div class="lock-details">
            <strong>LOCKING LIVE AUDIO…</strong>
            <div class="lock-signal">
              <div class="lock-wave" aria-hidden="true">${'<i></i>'.repeat(32)}</div>
              <span id="hudLockDelay"></span>
            </div>
          </div>
        </div>
        <!-- Top Track / Live Status Strip -->
        <div class="hud-top-bar">
          <div class="hud-track-plate">
            <div class="hud-live-cover" id="hudLiveArt">
              <svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.5">
                <path d="M4 13v6m5-10v14m5-19v24m5-17v10m5-14v18m5-12v6"/>
              </svg>
              <img id="hudLiveCover" alt="" hidden>
            </div>
            <div class="hud-track-meta">
              <div class="hud-title-row">
                <div class="hud-track-title" id="hudTrackTitle" dir="auto"></div>
                <span class="hud-stem-status hidden" id="hudStemStatus" title="Instrument stem muted">
                  <svg viewBox="0 0 20 20" aria-hidden="true" fill="currentColor">
                    <path d="M2 7h3l5-4v14l-5-4H2z"/>
                    <path d="m13 7 6 6m0-6-6 6" stroke="currentColor" stroke-width="2"/>
                  </svg>
                  PART MUTED
                </span>
              </div>
              <div class="hud-track-sub">
                <span id="hudTrackArtist" dir="auto"></span>
                <span class="hud-track-setup">
                  <span class="hud-track-instrument">
                    <span id="hudInstrumentBadge"></span>
                    <span aria-hidden="true">/</span>
                  </span>
                  <span id="hudDiffBadge"></span>
                  <span aria-hidden="true">/</span>
                  <span id="hudStyleBadge"></span>
                </span>
              </div>
            </div>
            <div class="hud-heat hidden" id="hudHeat" role="meter" aria-label="Heat"
                 aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
              <span id="hudHeatBadge">HEAT 0%</span>
              <span class="hud-heat-meter"></span>
            </div>
          </div>

          <div class="hud-top-right">
            <div class="hud-bpm-box">
              <div><span class="hud-bpm-val" id="hudBpmVal"></span> BPM</div>
              <span class="hidden" id="hudModBadge"></span>
            </div>
            <div class="hud-live-controls" id="hudLiveControls">
              <div class="hud-live-status">
                <span id="hudSyncText"></span>
                <span id="hudManualPause" class="hidden">Pause source manually</span>
              </div>
              <div class="hud-live-focus" id="hudLiveFocus" role="group" aria-label="Live instrument">
                <button data-inst="guitar">Guitar</button>
                <button data-inst="bass">Bass</button>
                <button data-inst="drums">Drums</button>
                <button data-inst="full">Full mix</button>
                <div class="live-switch hidden" id="hudLiveSwitch" role="status">
                  <span id="hudNextInstrument"></span>
                  <span id="hudUnranked">UNRANKED</span>
                  <button id="hudCancelSwitch">Cancel</button>
                  <span id="hudSwitchWarning"></span>
                </div>
              </div>
            </div>
            <button id="hudPauseBtn" aria-label="Pause game" title="Pause (Esc)">
              <svg viewBox="0 0 20 20" aria-hidden="true" fill="currentColor"><path d="M4 3h4v14H4zm8 0h4v14h-4z"/></svg>
            </button>
          </div>
        </div>

        <!-- Practice Riff Repeater Dock -->
        <div class="practice-dock hidden" id="practiceDock">
          <span class="practice-tag">RIFF REPEATER</span>
          <select class="practice-select" id="practiceSectionSelect" aria-label="Practice section"></select>
          <button class="practice-btn active" id="practiceLoopBtn">Loop</button>
          <button class="practice-btn" id="practiceRestartSecBtn" aria-label="Restart section">↻</button>
          <div class="practice-speeds" id="practiceSpeedGroup">
            ${PRACTICE_RATES.map(rate => `<button class="practice-spd" data-rate="${rate}">${Math.round(rate * 100)}%</button>`).join('')}
          </div>
          <button class="practice-btn" id="practiceStepUpBtn" aria-pressed="false">Step-Up</button>
          <button class="practice-btn" id="practiceFullSongBtn" title="Start a new ranked run at full speed">Play Full Song</button>
        </div>

        <!-- Progress Bar (for Local/Demo tracks) -->
        <div class="hud-progress-track" id="hudProgressWrap">
          <div class="hud-progress-fill" id="hudProgressFill"></div>
          <div id="hudMarkers" aria-hidden="true"></div>
        </div>
        <div class="hud-section" id="hudSection">
          <span id="hudSectionName"></span>
          <span id="hudSoloFinish" role="status"></span>
        </div>

        <!-- Live Song Complete Scorecard Toast -->
        <div class="live-score-toast hidden" id="liveScoreToast">
          <div class="toast-kicker" id="toastKicker">SONG COMPLETE</div>
          <div class="toast-title" id="toastTitle">Song Name</div>
          <div class="toast-stats" id="toastStats">★★★★★ • 42,500 • 96%</div>
        </div>

        <!-- Big Rock Ending Free-Shred Overlay -->
        <div class="bre-overlay hidden" id="breOverlay">
          <div class="bre-title">BIG ROCK ENDING!</div>
          <div class="bre-sub">Tap the active frets to build your bonus</div>
          <div class="bre-bonus" id="breBonusVal">+0</div>
        </div>

        <!-- Left Side: Codex Forged Analog Rock Meter + Star Power Plaque -->
        <div class="hud-left-cluster">
          <div class="rock-meter-art-wrap">
            <img src="./assets/ui-rock-meter-face.png" class="rock-meter-face-img" alt="" />
            <svg viewBox="0 0 200 124" class="rock-needle-svg">
              <defs>
                <linearGradient id="needleMetal" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stop-color="#fff8eb"/>
                  <stop offset="50%" stop-color="#ffcf88"/>
                  <stop offset="100%" stop-color="#c98f4a"/>
                </linearGradient>
                <filter id="needleShadow" x="-30%" y="-30%" width="160%" height="160%">
                  <feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="#000" flood-opacity="0.85"/>
                </filter>
              </defs>
              <g id="rockNeedleGroup" transform="rotate(14, 100, 102)" filter="url(#needleShadow)">
                <polygon points="96.5,102 103.5,102 100,26" fill="url(#needleMetal)" />
                <polygon points="99,100 101,100 100,28" fill="#ffffff" opacity="0.85" />
                <circle cx="100" cy="102" r="11" fill="#1e2028" stroke="#d8c3a5" stroke-width="2.6"/>
                <circle cx="100" cy="102" r="4.5" fill="#f7e2be"/>
              </g>
            </svg>
            <div class="rock-meter-caption">ROCK METER</div>
          </div>

          <div class="sp-panel" id="spPanel">
            <svg class="phrase-arc" aria-hidden="true" viewBox="0 0 100 50" preserveAspectRatio="none">
              <path pathLength="100" d="M100 40 Q45 -23 0 49" fill="none" stroke-linecap="round"/>
            </svg>
            <span class="phrase-reward" role="status"></span>
            <div class="sp-header">
              <img src="./assets/star-emblem.png" class="sp-star-icon" alt="" />
              <span class="panel-label">STAR POWER</span>
            </div>
            <div class="sp-tube">
              <div class="sp-tube-fill" id="spTubeFill"></div>
              <div class="sp-half-mark"></div>
            </div>
            <div class="sp-prompt" id="spPrompt">CHARGE 50% TO UNLEASH</div>
          </div>
        </div>

        <!-- Right Side: Forged Chrome Score Plaque & Geared Multiplier Dial -->
        <div class="hud-right-cluster">
          <div class="hidden" id="hudGhostPace"><span></span><strong></strong></div>
          <div class="score-panel">
            <div class="panel-label">SCORE<span id="hudSeal" class="set-seal" hidden></span></div>
            <div class="score-value" id="hudScoreVal">0</div>
            <div class="score-sub-row">
              <span>ACC <strong id="hudAccVal">100%</strong></span>
              <span>STREAK <strong id="hudStreakVal">0</strong></span>
            </div>
          </div>
          <div class="hud-stars" id="hudStars" role="img">
            ${'<span></span>'.repeat(5)}
          </div>

          <div class="mult-dial" id="hudMultDial">
            <img src="./assets/ui-mult-dial-ring.png" class="mult-dial-art" alt="" />
            <svg class="streak-lights" viewBox="0 0 100 100" aria-hidden="true">${streakLights}</svg>
            <div class="mult-inner">
              <div class="mult-num" id="hudMultVal">1x</div>
              <div class="mult-lbl" id="hudMultLbl">MULT</div>
            </div>
            <div class="combo-badge">FULL COMBO</div>
          </div>
        </div>

        <!-- Center Callouts -->
        <div class="hud-center-callouts">
          <div class="hud-banner" id="hudBanner"></div>
          <div class="hud-judgment" id="hudJudgment"><span></span><small></small></div>
        </div>

        <div class="hud-ready hidden" id="hudReady"><kbd></kbd> POWER</div>
        <div class="hud-timing" id="hudTiming">
          <span>EARLY</span>
          <div class="timing-scale" aria-hidden="true">${'<i></i>'.repeat(12)}</div>
          <span>LATE</span>
        </div>
        <!-- Bottom Fret Key / Gamepad Hints -->
        <div class="hud-lane-hints" id="hudLaneHints">
          <div class="lane-hint lane-0" data-lane="0"><span>A</span></div>
          <div class="lane-hint lane-1" data-lane="1"><span>S</span></div>
          <div class="lane-hint lane-2" data-lane="2"><span>D</span></div>
          <div class="lane-hint lane-3" data-lane="3"><span>F</span></div>
          <div class="lane-hint lane-4" data-lane="4"><span>G</span></div>
        </div>
      </div>
    `;

    this.el = {
      layer: this.root.querySelector('#hudLayer'),
      title: this.root.querySelector('#hudTrackTitle'),
      artist: this.root.querySelector('#hudTrackArtist'),
      instBadge: this.root.querySelector('#hudInstrumentBadge'),
      stemStatus: this.root.querySelector('#hudStemStatus'),
      diffBadge: this.root.querySelector('#hudDiffBadge'),
      styleBadge: this.root.querySelector('#hudStyleBadge'),
      modBadge: this.root.querySelector('#hudModBadge'),
      heat: this.root.querySelector('#hudHeat'),
      heatBadge: this.root.querySelector('#hudHeatBadge'),
      bpmVal: this.root.querySelector('#hudBpmVal'),
      syncText: this.root.querySelector('#hudSyncText'),
      liveLock: this.root.querySelector('#hudLiveLock'),
      lockPercent: this.root.querySelector('#hudLockPercent'),
      lockDelay: this.root.querySelector('#hudLockDelay'),
      lockWave: this.root.querySelectorAll('.lock-wave i'),
      manualPause: this.root.querySelector('#hudManualPause'),
      liveFocus: this.root.querySelector('#hudLiveFocus'),
      liveSwitch: this.root.querySelector('#hudLiveSwitch'),
      nextInstrument: this.root.querySelector('#hudNextInstrument'),
      unranked: this.root.querySelector('#hudUnranked'),
      cancelSwitch: this.root.querySelector('#hudCancelSwitch'),
      switchWarning: this.root.querySelector('#hudSwitchWarning'),
      pauseBtn: this.root.querySelector('#hudPauseBtn'),
      practiceDock: this.root.querySelector('#practiceDock'),
      practiceSelect: this.root.querySelector('#practiceSectionSelect'),
      practiceLoopBtn: this.root.querySelector('#practiceLoopBtn'),
      practiceStepUpBtn: this.root.querySelector('#practiceStepUpBtn'),
      restartHold: this.root.querySelector('#restartHold'),
      practiceRestartSecBtn: this.root.querySelector('#practiceRestartSecBtn'),
      practiceSpeedGroup: this.root.querySelector('#practiceSpeedGroup'),
      progressWrap: this.root.querySelector('#hudProgressWrap'),
      progressFill: this.root.querySelector('#hudProgressFill'),
      markers: this.root.querySelector('#hudMarkers'),
      section: this.root.querySelector('#hudSection'),
      sectionName: this.root.querySelector('#hudSectionName'),
      soloFinish: this.root.querySelector('#hudSoloFinish'),
      stars: this.root.querySelector('#hudStars'),
      lights: this.root.querySelectorAll('.streak-lights circle'),
      ready: this.root.querySelector('#hudReady'),
      readyKey: this.root.querySelector('#hudReady kbd'),
      timing: this.root.querySelector('#hudTiming'),
      pips: this.root.querySelectorAll('.timing-scale i'),
      liveScoreToast: this.root.querySelector('#liveScoreToast'),
      toastKicker: this.root.querySelector('#toastKicker'),
      toastTitle: this.root.querySelector('#toastTitle'),
      toastStats: this.root.querySelector('#toastStats'),
      breOverlay: this.root.querySelector('#breOverlay'),
      breCue: this.root.querySelector('.bre-sub'),
      breBonusVal: this.root.querySelector('#breBonusVal'),
      rockNeedle: this.root.querySelector('#rockNeedleGroup'),
      spPanel: this.root.querySelector('#spPanel'),
      spTubeFill: this.root.querySelector('#spTubeFill'),
      spPrompt: this.root.querySelector('#spPrompt'),
      seal: this.root.querySelector('#hudSeal'),
      scoreVal: this.root.querySelector('#hudScoreVal'),
      ghost: this.root.querySelector('#hudGhostPace'),
      accVal: this.root.querySelector('#hudAccVal'),
      streakVal: this.root.querySelector('#hudStreakVal'),
      multDial: this.root.querySelector('#hudMultDial'),
      multVal: this.root.querySelector('#hudMultVal'),
      multLbl: this.root.querySelector('#hudMultLbl'),
      banner: this.root.querySelector('#hudBanner'),
      judgment: this.root.querySelector('#hudJudgment'),
      judgmentText: this.root.querySelector('#hudJudgment span'),
      judgmentSide: this.root.querySelector('#hudJudgment small'),
      laneHints: this.root.querySelector('#hudLaneHints'),
      laneHintItems: Array.from(this.root.querySelectorAll('#hudLaneHints .lane-hint')),
    };
    this._lastFrets = [false, false, false, false, false];
    this._lastProgQ = -1;
    this._lastBreActive = false;
    this._lastBreBonus = -1;
    this._lastBreCue = false;

    this.el.pauseBtn.addEventListener('click', () => this.callbacks.onPause?.());
    this.el.liveFocus.querySelectorAll('[data-inst]').forEach(btn => {
      btn.addEventListener('click', () => this.callbacks.onLiveInstrumentChange?.(btn.dataset.inst));
    });
    this.el.cancelSwitch.addEventListener('click', () => this.callbacks.onLiveInstrumentChange?.());

    // After interacting with the dock, Space and the frets play again.
    this.el.layer.addEventListener('click', e => {
      if (e.target.closest('button')) this.el.layer.focus({ preventScroll: true });
    });
    // Practice Riff Repeater events
    this.el.practiceSelect.addEventListener('change', () => {
      this.el.layer.focus({ preventScroll: true });
      const idx = Number(this.el.practiceSelect.value);
      const sec = this._practiceSections[idx];
      if (sec) this.callbacks.onPracticeSectionChange?.(sec, this._practiceLoopOn);
    });

    this.el.practiceLoopBtn.addEventListener('click', () => {
      this._practiceLoopOn = !this._practiceLoopOn;
      this.el.practiceLoopBtn.setAttribute('aria-pressed', this._practiceLoopOn);
      this.el.practiceLoopBtn.classList.toggle('active', this._practiceLoopOn);
      const idx = Number(this.el.practiceSelect.value);
      const sec = this._practiceSections[idx];
      this.callbacks.onPracticeLoopToggle?.(sec, this._practiceLoopOn);
    });

    this.el.practiceStepUpBtn.onclick = () => this.setStepUp(!this.stepUp);
    this.root.querySelector('#practiceFullSongBtn').onclick = () => this.callbacks.onFullSong?.();
    this.el.practiceRestartSecBtn.addEventListener('click', () => {
      const idx = Number(this.el.practiceSelect.value);
      const sec = this._practiceSections[idx];
      if (sec) this.callbacks.onPracticeRestartSection?.(sec);
    });

    this.el.practiceSpeedGroup.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rate = Number(btn.dataset.rate);
        this.setPracticeRateUI(rate);
        this.callbacks.onPracticeRateChange?.(rate);
      });
    });
  }

  showRestartProgress(ms) {
    this.el.restartHold.style.setProperty('--hold-duration', ms + 'ms');
    this.el.restartHold.classList.toggle('hidden', !ms);
  }

  setStepUp(enabled) {
    this.stepUp = enabled;
    this.el.practiceStepUpBtn.setAttribute('aria-pressed', enabled);
    this.el.practiceStepUpBtn.classList.toggle('active', enabled);
  }

  setPracticeHints({ keyboard, gamepad }) {
    const free = (bindings, ...codes) => !codes.some(code => isBound(bindings, code));
    const hint = (...parts) => parts.filter(Boolean).join(' · ');
    this.el.practiceSelect.title = hint('Previous / next section', free(keyboard, 'Comma', 'Period') && ', .',
      free(gamepad, 'DPadUp', 'DPadDown') ? 'D-pad ↑ ↓' : free(gamepad, 'LeftStickUp', 'LeftStickDown') && 'Left stick ↑ ↓');
    this.el.practiceSpeedGroup.title = hint('Speed', free(keyboard, 'BracketLeft', 'BracketRight') && '[ ]',
      free(gamepad, 'DPadLeft', 'DPadRight') && 'D-pad ← →');
    this.el.practiceLoopBtn.title = hint('Loop section', free(keyboard, 'KeyL') ? 'L' : free(keyboard, 'Backslash') && 'Backslash',
      free(gamepad, 'R3') && 'R3');
    this.el.practiceRestartSecBtn.title = hint('Restart section', free(keyboard, 'KeyR') && 'R', free(gamepad, 'Options') && 'Options');
    this.el.practiceStepUpBtn.title = hint('Reach 90% accuracy on a loop to increase speed up to 100%',
      free(keyboard, 'KeyU') && 'U', free(gamepad, 'L3') && 'L3');
  }

  practiceCommand(command) {
    const select = this.el.practiceSelect;
    if (command === 'restart') this.el.practiceRestartSecBtn.click();
    else if (command === 'loop') this.el.practiceLoopBtn.click();
    else if (command === 'stepUp') this.el.practiceStepUpBtn.click();
    else if (command === 'previous' || command === 'next') {
      const count = this._practiceSections.length;
      select.selectedIndex = (select.selectedIndex + (command === 'next' ? 1 : -1) + count) % count;
      select.dispatchEvent(new Event('change'));
    } else if (command === 'slower' || command === 'faster') {
      const rate = stepPracticeRate(this._practiceRate, command === 'slower' ? -1 : 1);
      if (rate !== this._practiceRate) {
        this.setPracticeRateUI(rate);
        this.callbacks.onPracticeRateChange?.(rate);
      }
    }
  }

  show({
    hudTrim = 'gunmetal',
    seal,
    title,
    artist,
    instrument,
    difficulty,
    playStyle,
    isLive,
    exactSync,
    delaySeconds = 0,
    modifier = 'none',
    dynamicIntensity = false,
    isPractice = false,
    sections = [],
    bigRockWindow = null,
    practiceSectionIndex = 0,
    practiceLoopOn = true,
    duration = 0,
    playbackRate = 1.0,
    challenge,
    pace,
    stemSeparated = false,
  }) {
    this.visible = true;
    this.el.layer.dataset.hudTrim = hudTrim;
    const set = COLLECTOR_SETS.find(item => item.id === seal);
    this.el.seal.hidden = !set;
    if (set) {
      this.el.seal.textContent = set.mark;
      this.el.seal.title = set.name + ' collector seal';
      this.el.seal.style.setProperty('--seal', set.color);
    }
    this.pace = pace;
    this.el.ghost.classList.toggle('hidden', !pace);
    if (pace) {
      this.ghostTick = this.ghostGap = null;
      this.el.ghost.firstElementChild.textContent = (challenge.checkpoints ? 'Ghost' : 'Est. pace') +
        ' · Target ' + challenge.score.toLocaleString();
    }
    this._lastProgQ = -1;
    this.hideLiveLock();
    this.delaySeconds = delaySeconds;
    this.exactSync = !!isLive && exactSync;
    this.setLiveSwitch(null, false);
    this._lastBreActive = false;
    this._lastBreBonus = -1;
    this._lastBreCue = false;
    this._lastFrets = [false, false, false, false, false];
    this.el.layer.classList.remove('hidden');
    this.clearHitFeedback();
    for (const item of this.el.laneHintItems) item.classList.remove('pressed');
    this.showCountIn('');
    this.setTrackMeta(title, artist);
    this.setInstrument(instrument);
    this.el.diffBadge.textContent = (difficulty || 'medium').toUpperCase();
    this.setPlayStyle(playStyle);
    this.el.stemStatus.classList.toggle('hidden', !stemSeparated || !!isLive);
    this.setStemActive(true);

    const modInfo = BOSS_MODIFIERS[modifier];
    if (modInfo && modifier !== 'none') {
      this.el.modBadge.textContent = `${modInfo.name.toUpperCase()} +${modInfo.bonusPct}%`;
      this.el.modBadge.classList.remove('hidden');
    } else {
      this.el.modBadge.classList.add('hidden');
    }

    this.el.heat.classList.toggle('hidden', !dynamicIntensity);
    // Free the center for the section ribbon. Live has transport controls instead.
    if (isLive) this.el.title.closest('.hud-track-plate').append(this.el.heat);
    else this.el.bpmVal.closest('.hud-top-right').prepend(this.el.heat);
    this.el.layer.classList.toggle('hud-live', !!isLive);
    this.el.progressWrap.classList.toggle('hidden', !!isLive);
    this._setTimeline(sections, duration, bigRockWindow);
    this.el.stars.classList.toggle('hidden', isPractice);
    this.el.breOverlay.classList.add('hidden');

    if (isLive) {
      this.el.syncText.textContent = exactSync ? 'EXACT SYNC' : 'UNMUTED LIVE';
    }

    // Practice Dock setup — Full Track gets a real endpoint when duration is known!
    this.el.practiceDock.classList.toggle('hidden', !isPractice);
    if (isPractice) {
      const fullEnd = duration > 2 ? Math.max(1.5, duration - 0.15) : null;
      this._practiceSections = [
        { id: 'full', name: 'Full Track', startTime: 0, endTime: fullEnd },
        ...(sections || []),
      ];
      this.el.practiceSelect.replaceChildren(...this._practiceSections.map((section, idx) => {
        const ts = idx && section.endTime ? ' (' + this._fmtTime(section.startTime) + '–' + this._fmtTime(section.endTime) + ')' : '';
        return new Option(section.name + ts, String(idx));
      }));
      this.el.practiceSelect.selectedIndex = this._practiceSections[practiceSectionIndex] ? practiceSectionIndex : 0;
      this._practiceLoopOn = !!practiceLoopOn;
      this.el.practiceLoopBtn.setAttribute('aria-pressed', this._practiceLoopOn);
      this.el.practiceLoopBtn.classList.toggle('active', this._practiceLoopOn);
      this.setPracticeRateUI(playbackRate || 1.0);
      this.setStepUp(this.stepUp ?? false);
    }
  }

  setPracticeRateUI(rate) {
    this._practiceRate = rate;
    this.el.practiceSpeedGroup.querySelectorAll('button').forEach((b) => {
      const active = Math.abs(Number(b.dataset.rate) - rate) < 0.02;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', active);
    });
  }

  hide() {
    this.visible = false;
    this.el.ghost.classList.add('hidden');
    this.pace = null;
    this.hideLiveLock();
    this.el.layer.classList.add('hidden');
    this.el.breOverlay.classList.add('hidden');
    this.el.liveScoreToast.classList.add('hidden');
    this.clearHitFeedback();
    clearTimeout(this._toastTimer);
  }

  _setTimeline(sections, duration, bigRockWindow) {
    const marks = this.el.markers;
    marks.replaceChildren();
    this.el.progressFill.style.transform = 'scaleX(0)';
    if (!(duration > 0)) return;
    const fraction = time => Math.min(1, Math.max(0, time / duration));
    for (const { id, startTime } of sections) {
      if (id === 'rehearsal' || startTime <= 0 || startTime >= duration) continue;
      const tick = document.createElement('i');
      tick.style.left = fraction(startTime) * 100 + '%';
      marks.append(tick);
    }
    if (bigRockWindow) {
      const ending = document.createElement('b');
      ending.style.left = fraction(bigRockWindow.startTime) * 100 + '%';
      ending.style.right = (1 - fraction(bigRockWindow.endTime)) * 100 + '%';
      marks.append(ending);
    }
  }

  clearHitFeedback() {
    this._phraseArc?.cancel();
    this._phraseLight?.cancel();
    clearTimeout(this._popupTimer);
    clearTimeout(this._soloTimer);
    this.el.soloFinish.textContent = '';
    this.el.judgment.classList.remove('show');
    clearTimeout(this._bannerTimer);
    this.el.banner.classList.remove('show');
    this._pipIndex = 0;
    for (const pip of this.el.pips) pip.fade?.cancel();
  }

  setTimingBar(visible = true) {
    this.el.timing.classList.toggle('hidden', !visible);
    this.el.laneHints.classList.toggle('above-timing', visible);
  }

  setTrackMeta(title, artist, manualPause = false) {
    this.el.title.title = this.el.title.textContent = title || 'Untitled Track';
    this.el.artist.title = this.el.artist.textContent = artist || '';
    this.el.manualPause.classList.toggle('hidden', !manualPause);
  }

  setStemActive(active) {
    this.el.stemStatus.classList.toggle('muted', !active);
  }

  setInstrument(inst = 'guitar') {
    this.el.instBadge.textContent = (instrumentNames[inst] || 'Guitar').toUpperCase();
    this.el.liveFocus.querySelectorAll('[data-inst]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.inst === inst));
    });
  }

  setLiveSwitch(queued, unranked, announce = false) {
    const { liveSwitch, nextInstrument, unranked: badge, cancelSwitch, switchWarning, liveFocus } = this.el;
    const name = instrumentNames[queued];
    liveSwitch.classList.toggle('hidden', !queued && !unranked);
    if (queued || unranked) this.el.liveScoreToast.classList.add('hidden');
    badge.hidden = !unranked;
    nextInstrument.hidden = cancelSwitch.hidden = !queued;
    nextInstrument.textContent = queued ? 'NEXT: ' + name.toUpperCase() : '';
    switchWarning.textContent = queued && !unranked ? `Press ${name} again to switch now\nUnranked after switch` : '';
    for (const button of liveFocus.querySelectorAll('[data-inst]')) {
      const pending = button.dataset.inst === queued;
      button.classList.toggle('queued', pending);
      if (pending) button.setAttribute('aria-describedby', 'hudSwitchWarning');
      else button.removeAttribute('aria-describedby');
    }
    if (announce) {
      this.showBanner(queued ? `Switching to ${name} on next song · Score protected`
        : unranked ? 'Switched now · This song is unranked' : 'Switch canceled', 'switch');
    }
  }

  setPlayStyle(playStyle) {
    this.el.styleBadge.textContent = playStyle === 'strum' ? 'STRUM' : 'TAP';
  }

  showPhrase(gain, still) {
    const label = this.el.spPanel.querySelector('.phrase-reward');
    label.textContent = gain > .005 ? '+' + Math.round(gain * 100) + '%' : 'FULL';
    this._phraseLight?.cancel();
    this._phraseArc?.cancel();
    this._phraseLight = label.animate({ opacity: [1, 1, still ? 1 : 0] }, 950);
    if (still) return;
    const path = this.el.spPanel.querySelector('.phrase-arc path');
    this._phraseArc = path.animate({
      strokeDashoffset: ['105', '0', '-105'], opacity: [0, 1, 0],
    }, { duration: 550, easing: 'ease-out' });
  }

  showCountIn(text) {
    this.root.querySelector('#countIn').textContent = text ?? '';
  }

  setLanePositions(positions) {
    if (!positions || positions.length < 2) return;
    // Reuse projected lane centers, including on resize. No DOM measurement.
    const edge = Math.round(positions[0] - .65 * (positions[1] - positions[0]));
    if (edge !== this._readyEdge) {
      this._readyEdge = edge;
      this.el.ready.style.left = edge + 'px';
      this.el.spPanel.style.setProperty('--rail', edge + 'px');
    }
    if (!this.showHints) return;
    for (let i = 0; i < positions.length; i++) {
      const x = Math.round(positions[i]);
      const item = this.el.laneHintItems[i];
      if (item && item._positionX !== x) {
        item.style.left = x + 'px';
        item._positionX = x;
      }
    }
  }

  setLaneHints(labels, showHints = true, activeLanes = 5, plainButtons = false) {
    this.hintLabels = labels;
    this.showHints = showHints;
    this.plainButtons = plainButtons;
    this._lastBreCue = false;
    this.el.laneHints.classList.toggle('hidden', !showHints);
    const items = this.el.laneHints.querySelectorAll('.lane-hint');
    items.forEach((el, idx) => {
      if (plainButtons) delete el.dataset.mark;
      else el.dataset.mark = LANE_MARKS[idx];
      el.querySelector('span').textContent = labels[idx] || '';
      el.classList.toggle('disabled', idx >= activeLanes);
    });
  }

  setStarPowerHintKey(label) {
    this._spKeyLabel = label || 'SHIFT';
    this.el.readyKey.textContent = this._spKeyLabel;
    this.el.readyKey.hidden = !this.showHints;
    this._lastSP = -1;
  }

  showLiveSongToast({ title, artist, summary, isNewRecord, rulesChanged }) {
    const stars = '★'.repeat(summary.stars) + '☆'.repeat(5 - summary.stars);
    this.el.toastKicker.textContent = rulesChanged ? 'SONG COMPLETE — UNRANKED'
      : isNewRecord ? 'NEW PERSONAL HIGH SCORE!' : 'SONG COMPLETE — SAVED';
    this.el.toastTitle.textContent = artist ? `${title} — ${artist}` : title;
    this.el.toastStats.textContent = `${summary.goldStars ? 'GOLD ' : ''}${stars}  •  ${summary.score.toLocaleString()} PTS  •  ${summary.accuracy}% ACC`;
    this.el.liveScoreToast.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.el.liveScoreToast.classList.add('hidden');
    }, 5200);
  }

  hideLiveLock() {
    this._lastBufPct = -1;
    this.el.liveLock.classList.add('hidden');
    this.el.liveLock.classList.remove('locked');
  }

  updateLiveLock(isLive, bufferFill, spectrum, energy) {
    const progress = liveLockProgress(isLive, this.exactSync, bufferFill, this.delaySeconds);
    const { liveLock, lockPercent, lockDelay, lockWave, syncText } = this.el;
    if (!isLive || !this.exactSync) {
      if (this._lastBufPct !== -1) this.hideLiveLock();
      return;
    }
    const percent = progress?.percent ?? 100;
    if (percent !== this._lastBufPct) {
      this._lastBufPct = percent;
      syncText.textContent = progress ? 'EXACT SYNC' : 'EXACT SYNC LIVE';
      if (progress) liveLock.classList.remove('hidden', 'locked');
      else liveLock.classList.add('locked');
      liveLock.setAttribute('aria-valuenow', percent);
      lockPercent.style.setProperty('--fill', percent + '%');
      lockPercent.textContent = percent + '%';
      lockDelay.textContent = progress ? progress.seconds.toFixed(2) + 's LEFT' : 'LOCKED';
    }
    if (!progress || document.body.classList.contains('reduced-motion')) return;
    for (let i = 0; i < lockWave.length; i++) {
      const level = Math.min(1, Math.max(.08, (spectrum?.[i] || 0) + (energy || 0) * .35));
      lockWave[i].style.transform = `scaleY(${level})`;
    }
  }

  update({ summary, bpm, songTime, duration, isLive, bufferFill, spectrum, energy, fretsPressed, sectionName }) {
    if (!this.visible) return;
    if (this.pace) {
      const tick = Math.floor(songTime * 10);
      if (tick !== this.ghostTick) {
        this.ghostTick = tick;
        const gap = summary.score - this.pace(songTime);
        if (gap !== this.ghostGap) {
          this.ghostGap = gap;
          this.el.ghost.dataset.side = gap > 0 ? 'ahead' : gap < 0 ? 'behind' : 'tied';
          this.el.ghost.lastElementChild.textContent = gap === 0 ? 'TIED' :
            (gap > 0 ? '+' : '−') + Math.abs(gap).toLocaleString() + (gap > 0 ? ' AHEAD' : ' BEHIND');
        }
      }
    }

    const solo = summary.soloState;
    if (sectionName !== this._sectionName || solo?.percent !== this._soloPercent) {
      this._sectionName = sectionName;
      this._soloPercent = solo?.percent;
      this.el.sectionName.textContent = solo ? `GUITAR SOLO · ${solo.percent}%` : sectionName || '';
      this.el.section.classList.toggle('solo', !!solo);
      if (solo) this.el.section.style.setProperty('--solo', solo.percent + '%');
    }
    if (summary.starProgress !== this._lastStars || summary.goldStars !== this._gold) {
      this._lastStars = summary.starProgress;
      this._gold = summary.goldStars;
      this.el.stars.classList.toggle('gold', this._gold);
      this.el.stars.setAttribute('aria-label', this._gold ? '5 gold stars' : `${this._lastStars.toFixed(1)} of 5 stars`);
      for (let i = 0; i < 5; i++) {
        const fill = Math.min(1, Math.max(0, this._lastStars - i));
        this.el.stars.children[i].style.setProperty('--fill', fill * 100 + '%');
      }
    }
    if (summary.fullCombo !== this._fullCombo) {
      this._fullCombo = summary.fullCombo;
      this.el.multDial.classList.toggle('full-combo', summary.fullCombo);
    }
    if (summary.streakProgress !== this._lights) {
      this._lights = summary.streakProgress;
      this.el.lights.forEach((light, i) => light.classList.toggle('lit', i < this._lights));
    }
    if (summary.score !== this._lastScore) {
      this._lastScore = summary.score;
      this.el.scoreVal.textContent = summary.score.toLocaleString();
    }
    if (summary.streak !== this._lastStreak) {
      this._lastStreak = summary.streak;
      this.el.streakVal.textContent = String(summary.streak);
    }
    if (summary.accuracy !== this._lastAcc) {
      this._lastAcc = summary.accuracy;
      this.el.accVal.textContent = `${summary.accuracy}%`;
    }
    if (summary.multiplier !== this._lastMult || summary.starPowerActive !== this._lastSpActive) {
      this._lastMult = summary.multiplier;
      this._lastSpActive = summary.starPowerActive;
      this.el.multVal.textContent = `${summary.multiplier}x`;
      this.el.multDial.classList.toggle('overdrive', summary.starPowerActive);
      this.el.multDial.dataset.multiplier = summary.multiplier;
      this.el.multDial.classList.toggle('hot', !summary.starPowerActive && summary.multiplier >= 4);
      this.el.multLbl.textContent = summary.starPowerActive ? 'OVERDRIVE' : 'MULT';
      this.el.layer.classList.toggle('star-power-active', summary.starPowerActive);
    }

    const heatPct = Math.max(0, Math.min(100, Math.round((summary.heat || 0) * 100)));
    if (heatPct !== this._lastHeatPct) {
      this._lastHeatPct = heatPct;
      this.el.heatBadge.textContent = `HEAT ${heatPct}%`;
      this.el.heat.setAttribute('aria-valuenow', String(heatPct));
      this.el.heat.style.setProperty('--heat', `${heatPct}%`);
    }

    // Big Rock Ending free-shred overlay (suppress overlapping hit judgment while BRE banner is live)
    if (this._bannerPhrase?.state === 'broken') {
      this.el.banner.classList.remove('show');
      this._bannerPhrase = null;
    }
    const breActive = !!summary.bigRockActive;
    if (breActive !== this._lastBreActive) {
      this._lastBreActive = breActive;
      this.el.breOverlay.classList.toggle('hidden', !breActive);
      if (breActive) {
        this.el.judgment.classList.remove('show');
        this.el.banner.classList.remove('show');
      }
    }
    if (breActive) {
      const lanes = summary.finaleLanes;
      if (!this._lastBreCue || lanes !== this._lastFinale) {
        this._lastBreCue = true;
        this._lastFinale = lanes;
        this.el.breCue.textContent = lanes?.length
          ? (this.el.styleBadge.textContent === 'STRUM' ? 'Finish · Strum ' : 'Finish · Tap ')
            + lanes.map(i => {
              if (this.plainButtons) return this.showHints ? this.hintLabels[i] : LANE_NAMES[i];
              return LANE_MARKS[i] + (this.showHints ? ' ' + this.hintLabels[i] : '');
            }).join(' + ')
          : 'Tap the active frets to build your bonus';
      }
      const breBonus = summary.breBankedScore || 0;
      if (breBonus !== this._lastBreBonus) {
        this._lastBreBonus = breBonus;
        this.el.breBonusVal.textContent = breBonus > 0 ? `+${breBonus.toLocaleString()}` : '';
      }
    }

    const rockQ = Math.floor(summary.rockMeter * 100);
    if (rockQ !== this._lastRock) {
      this._lastRock = rockQ;
      this.el.layer.classList.toggle('danger', rockQ < 25);
      const deg = -76 + summary.rockMeter * 152;
      this.el.rockNeedle.setAttribute('transform', `rotate(${deg.toFixed(1)}, 100, 102)`);
    }

    const spPct = Math.floor(summary.starPowerCharge * 100);
    if (spPct !== this._lastSP || summary.starPowerActive !== this._lastSpActiveBar) {
      this._lastSP = spPct;
      this._lastSpActiveBar = summary.starPowerActive;
      this.el.spTubeFill.style.width = `${spPct}%`;
      const ready = summary.starPowerCharge >= 0.5 && !summary.starPowerActive;
      this.el.ready.classList.toggle('hidden', !ready);
      this.el.spPanel.classList.toggle('ready', ready);
      this.el.spPanel.classList.toggle('active', summary.starPowerActive);
      if (summary.starPowerActive) {
        this.el.spPrompt.textContent = 'OVERDRIVE ACTIVE!';
      } else if (ready) {
        this.el.spPrompt.textContent = `READY — PRESS ${this._spKeyLabel || 'SHIFT / Y'}`;
      } else {
        this.el.spPrompt.textContent = `STAR POWER ${spPct}%`;
      }
    }

    const bpmRound = Math.round(bpm || 120);
    if (bpmRound !== this._lastBpm) {
      this._lastBpm = bpmRound;
      this.el.bpmVal.textContent = String(bpmRound);
    }

    if (!isLive && duration > 0) {
      const pct = Math.max(0, Math.min(100, (songTime / duration) * 100));
      const progQ = Math.round(pct * 4); // 0.25% precision prevents redundant layout writes
      if (progQ !== this._lastProgQ) {
        this._lastProgQ = progQ;
        this.el.progressFill.style.transform = `scaleX(${progQ / 400})`;
      }
    }
    this.updateLiveLock(isLive, bufferFill, spectrum, energy);

    if (fretsPressed && this.showHints) {
      const items = this.el.laneHintItems;
      for (let i = 0; i < 5; i++) {
        const down = !!fretsPressed[i];
        if (down !== this._lastFrets[i]) {
          this._lastFrets[i] = down;
          items[i]?.classList.toggle('pressed', down);
        }
      }
    }
  }

  showSoloFinish({ hits, total, bonus }, age) {
    // Keep scoring across long frames without replaying an old solo over the finale.
    const remaining = 1900 - age * 1000;
    if (remaining <= 0) return;
    clearTimeout(this._soloTimer);
    this.el.soloFinish.textContent = bonus ? `SOLO BONUS +${bonus.toLocaleString()}!`
      : `SOLO COMPLETE · ${Math.floor(100 * hits / total)}%`;
    this._soloTimer = setTimeout(() => { this.el.soloFinish.textContent = ''; }, remaining);
  }

  showJudgment(text, kind, offset, windowSize) {
    const el = this.el.judgment;
    this.el.judgmentText.textContent = text;
    const side = offset < 0 ? 'EARLY' : 'LATE';
    this.el.judgmentSide.className = side.toLowerCase();
    this.el.judgmentSide.textContent = (kind === 'great' || kind === 'good') && offset ? side : '';
    if (Number.isFinite(offset) && windowSize > 0 && !this.el.timing.classList.contains('hidden')) {
      const pip = this.el.pips[this._pipIndex++ % this.el.pips.length];
      pip.fade?.cancel();
      pip.style.left = (50 + 50 * Math.max(-1, Math.min(1, offset / windowSize))) + '%';
      pip.className = kind === 'perfect' ? 'perfect' : side.toLowerCase();
      const still = document.body.classList.contains('reduced-motion');
      pip.fade = pip.animate([{ opacity: 1 }, { opacity: 1, offset: still ? .9 : .15 }, { opacity: 0 }], 1500);
    }
    el.className = `hud-judgment show kind-${kind}`;
    clearTimeout(this._popupTimer);
    this._popupTimer = setTimeout(() => {
      el.classList.remove('show');
    }, 460);
  }

  get bannerVisible() {
    return this.el.banner.classList.contains('show');
  }

  showBanner(text, kind = 'streak', phrase = null) {
    this._bannerPhrase = phrase;
    const el = this.el.banner;
    el.textContent = text;
    el.className = `hud-banner show kind-${kind}`;
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => {
      el.classList.remove('show');
    }, 1700);
  }

  _fmtTime(sec) {
    const m = Math.floor(sec / 60);
    const s = String(Math.floor(sec % 60)).padStart(2, '0');
    return `${m}:${s}`;
  }
}
