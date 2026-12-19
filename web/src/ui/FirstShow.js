import { Soundcheck, CHECK_KEY } from '../game/Soundcheck.js';
import { LANE_MARKS } from '../game/LaneMarks.js';
import { sameChord } from '../game/Sections.js';

const COACH_KEY = 'encore_coach_v1';

// These lessons belong to the profile, independently of completing or
// skipping Soundcheck. If storage is unavailable, remember them for this run.
export class ShowCoach {
  constructor(input, hud) {
    this.input = input;
    this.hud = hud;
    this.seen = new Set();
    try {
      const saved = JSON.parse(localStorage.getItem(COACH_KEY));
      if (Array.isArray(saved)) this.seen = new Set(saved);
    } catch {}
  }

  _show(id, text, phrase) {
    this.hud.showBanner(text, 'coach', phrase);
    this.seen.add(id);
    try { localStorage.setItem(COACH_KEY, JSON.stringify([...this.seen])); } catch {}
  }

  starPowerReady(rhythm) {
    if (this.hud.showHints && !rhythm.isPracticeMode && !this.seen.has('ready')) {
      this._show('ready', `Press ${this.input.getActionHint('starPower')} for 2× Overdrive`);
    } else {
      this.hud.showBanner('STAR POWER READY!', 'starpower');
    }
  }

  approach(rhythm, notes, time) {
    if (!this.hud.showHints || rhythm.isPracticeMode || rhythm.bigRockActive) return;
    const chord = rhythm.difficulty !== 'easy' && !this.seen.has('chord');
    const whammy = !this.seen.has('whammy');
    if ((!chord && !whammy) || this.hud.bannerVisible) return;
    const horizon = time + rhythm.lookaheadSeconds * .9;
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (n.time > horizon) break;
      if (n.hit || n.missed || n.time < time) continue;
      const next = notes[i + 1];
      if (chord && next && !next.hit && !next.missed && n.lane !== next.lane && sameChord(n.time, next.time)) {
        this._show('chord', rhythm.playStyle === 'strum'
          ? 'Hold the linked frets and strum once' : 'Tap the linked frets together');
        return;
      }
      if (whammy && n.isStarPower && n.phrase?.state !== 'broken' && n.duration > .05) {
        const control = this.input.lastInputKind === 'gamepad' ? 'the right stick' : this.input.getActionHint('whammy');
        this._show('whammy', `Use ${control} on blue trails for bonus Star Power`, n.phrase);
        return;
      }
    }
  }
}

export function firstRun() {
  try { return localStorage.getItem(CHECK_KEY) !== 'done'; }
  catch { return true; }
}

export function revealStage(audio, reducedMotion) {
  if (reducedMotion) return;
  const curtain = document.createElement('div');
  curtain.className = 'show-curtain';
  curtain.setAttribute('aria-hidden', 'true');
  curtain.innerHTML = '<img src="./assets/logo-emblem.png" alt="">';
  document.body.append(curtain);
  audio.intro();
  const controller = new AbortController();
  function dismiss() {
    controller.abort();
    curtain.remove();
  }
  for (const event of ['keydown', 'pointerdown']) {
    window.addEventListener(event, dismiss, { signal: controller.signal, capture: true });
  }
  window.addEventListener('encore:controller', dismiss, { signal: controller.signal });
  setTimeout(dismiss, 1650);
}

export class FirstShow {
  constructor(arena, input, audio) {
    this.arena = arena;
    this.input = input;
    this.audio = audio;
    this.panel = document.createElement('dialog');
    this.panel.id = 'soundcheck';
    this.panel.setAttribute('aria-labelledby', 'checkHeading');
    this.panel.innerHTML = `
      <div class="check-guide">
        <div class="check-step">Soundcheck <span id="checkStep"></span></div>
        <h2 id="checkHeading" tabindex="-1" autofocus>Find the ring</h2>
        <p id="checkMessage" role="status"></p>
        <div id="checkMeter"><i></i></div>
      </div>
      <div class="check-actions">
        <button id="checkBack">Back</button>
        <button id="checkSkip">Skip to song</button>
      </div>
      <div aria-hidden="true" id="checkKeys"></div>`;
    document.body.append(this.panel);
    this.step = this.panel.querySelector('#checkStep');
    this.heading = this.panel.querySelector('h2');
    this.message = this.panel.querySelector('p');
    this.meter = this.panel.querySelector('i');
    this.keys = [0, 1, 2].map(i => {
      const key = document.createElement('kbd');
      key.style.setProperty('--fret', 'var(--lane-' + i + ')');
      this.panel.querySelector('#checkKeys').append(key);
      return key;
    });
    this.panel.querySelector('#checkSkip').onclick = () => this.finish(true);
    this.panel.querySelector('#checkBack').onclick = () => this.finish(false);
    this.panel.oncancel = event => {
      event.preventDefault();
      this.finish(false);
    };
  }

  begin(settings, onExit) {
    this.exit = onExit;
    this.plainButtons = settings.plainButtons;
    this.input.clearInputs();
    this.audio.stopPreview();
    this.arena.setMenuCamera(false);
    this.arena.setModifier('none');
    this.arena.setHighwayConfig({ laneCount: 3, lookaheadSeconds: 1.42 });
    this.check = new Soundcheck(settings.playStyle === 'strum', performance.now(), settings.reducedMotion);
    this.panel.showModal();
    this.heading.focus({ preventScroll: true });
    this.lastPrompt = '';
    this.prompt(performance.now());
  }

  finish(play) {
    if (!this.exit) return;
    const exit = this.exit;
    this.exit = null;
    clearTimeout(this.timer);
    this.panel.close();
    this.check = null;
    if (play) {
      try { localStorage.setItem(CHECK_KEY, 'done'); } catch {}
    }
    this.input.clearInputs();
    exit(play);
  }

  // Only the explicit skip and back controls pre-empt the user's bindings.
  control(key, pad) {
    const bindings = this.input.bindings[pad ? 'gamepad' : 'keyboard'];
    if (bindings.lanes.some(group => group.includes(key)) || bindings.strum.includes(key)) return false;
    if (key === 'Escape' || key === 'B') this.finish(false);
    else if (key === 'Menu') this.finish(true);
    else return false;
    return true;
  }

  handle(action, value, pressed) {
    const check = this.check;
    if (!check) return;
    const lane = check.lane;
    const now = performance.now();
    this.react(check.handle(now, action, value, pressed, this.input.fretsPressed), lane);
    this.prompt(now);
  }

  react(result, lane) {
    if (!result) return;
    if (result === 'complete') {
      this.audio.ready();
      this.timer = setTimeout(() => this.finish(true), 650);
    } else {
      this.audio.fret(lane);
      this.arena.triggerHit(lane, 'perfect', false);
    }
  }

  prompt(now) {
    const c = this.check;
    const ready = now >= c.readyAt;
    const held = c.holdingAt !== null;
    const pad = this.input.lastInputKind === 'gamepad';
    const state = [c.lane, c.feedback, held, ready, pad].join('/');
    if (this.lastPrompt === state) return;
    this.lastPrompt = state;
    const labels = this.input.getLaneHintLabels();
    this.keys.forEach((el, i) => {
      el.textContent = this.plainButtons ? labels[i] : LANE_MARKS[i] + ' ' + labels[i];
      el.classList.toggle('target', i === c.lane);
    });
    this.step.textContent = '0' + Math.min(3, c.lane + 1) + ' / 03';
    const verb = c.lane === 2 || c.strum ? 'Hold' : 'Tap';
    this.heading.textContent = c.done ? 'You’re ready' : verb + ' ' + labels[c.lane];
    this.message.textContent = c.done ? 'Midnight Alley · Listen for the count-in'
      : held ? 'Keep holding…'
      : c.feedback && !(ready && c.feedback.startsWith('A little early')) ? c.feedback
      : c.strum ? 'Strum with ' + this.input.getActionHint('strum') + (ready ? ' now' : ' at the ring')
      : ready ? (c.lane === 2 ? 'Hold until the trail runs out' : 'Now! Hit the highlighted fret')
      : 'When the note reaches the ring';
    this.panel.querySelector('#checkSkip').textContent = pad ? 'Menu · Skip to song' : 'Skip to song';
    this.panel.querySelector('#checkBack').textContent = pad ? 'B · Back' : 'Esc · Back';
    this.panel.classList.toggle('holding', held);
  }

  render(now, dt) {
    const c = this.check;
    const lane = c.lane;
    this.react(c.update(now), lane);
    this.prompt(now);
    if (c.holdingAt !== null) this.meter.style.transform = 'scaleX(' + c.note.holdProgress + ')';
    this.arena.renderFrame({
      dt, songTime: c.time(now), beatPhase: (now * 104 / 60000) % 1,
      isPlaying: false, bpm: 104, energy: .32, rockMeter: .8, notes: c.notes, beatLines: [],
      fretsPressed: this.input.fretsPressed, fretsHeldSustain: [false, false, c.holdingAt !== null],
    });
    this.arena.getLanePositions().forEach((x, i) => {
      const left = Math.round(x) + 'px';
      if (this.keys[i].style.left !== left) this.keys[i].style.left = left;
    });
  }
}
