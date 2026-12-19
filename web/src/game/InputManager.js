const STORAGE_KEY = 'encore_bindings_v1';

export const DEFAULT_BINDINGS = {
  keyboard: {
    lanes: [
      ['KeyA', 'Digit1'],
      ['KeyS', 'Digit2'],
      ['KeyD', 'Digit3'],
      ['KeyF', 'Digit4'],
      ['KeyG', 'Digit5'],
    ],
    strum: ['Space', 'Enter', 'ArrowUp', 'ArrowDown'],
    starPower: ['ShiftLeft', 'ShiftRight', 'KeyH'],
    whammy: ['KeyW', 'ArrowLeft', 'ArrowRight'],
    pause: ['Escape'],
  },
  gamepad: {
    lanes: [
      ['L2'],
      ['L1'],
      ['R1'],
      ['R2'],
      ['A'],
    ],
    strum: ['X', 'LeftStickUp', 'LeftStickDown'],
    starPower: ['Y', 'B'],
    pause: ['Menu'],
  },
};

export const INPUT_PRESETS = {
  keyboard: [
    { name: 'Single-Hand', hint: 'A–G', frets: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG'] },
    { name: 'Two-Hand Tap', hint: 'A S D · J K', frets: ['KeyA', 'KeyS', 'KeyD', 'KeyJ', 'KeyK'] },
    { name: 'Split Index', hint: 'D F · J K L', frets: ['KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL'] },
    { name: 'Classic', hint: '1–5 · Enter', frets: ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'],
      style: 'strum', strum: ['Enter', 'Space', 'ArrowUp', 'ArrowDown'] },
  ],
  gamepad: [
    { name: 'Shoulder Tap', hint: 'L2 L1 R1 R2 A', frets: ['L2', 'L1', 'R1', 'R2', 'A'] },
    { name: 'Face + Shoulders', hint: 'L2 L1 R1 R2 X', frets: ['L2', 'L1', 'R1', 'R2', 'X'],
      strum: ['A', 'LeftStickUp', 'LeftStickDown'] },
    { name: 'Guitar Controller', hint: 'A B Y X L1 · D-pad', frets: ['A', 'B', 'Y', 'X', 'L1'],
      style: 'strum', strum: ['DPadUp', 'DPadDown'], starPower: ['R1'] },
  ],
};

const PRACTICE_COMMANDS = {
  BracketLeft: 'slower', BracketRight: 'faster', Comma: 'previous', Period: 'next',
  KeyL: 'loop', Backslash: 'loop', KeyR: 'restart', KeyU: 'stepUp',
  DPadLeft: 'slower', DPadRight: 'faster', DPadUp: 'previous', DPadDown: 'next',
  LeftStickUp: 'previous', LeftStickDown: 'next', Options: 'restart', R3: 'loop', L3: 'stepUp',
};
export const RESTART_HOLD_MS = 450;

function presetBindings(device, { frets, strum, starPower }) {
  const bindings = cloneDefaultBindings()[device];
  bindings.lanes = frets.map(code => [code]);
  if (strum) bindings.strum = [...strum];
  if (starPower) bindings.starPower = [...starPower];
  return bindings;
}

export function matchesPreset(device, bindings, preset) {
  const expected = presetBindings(device, preset);
  return Object.keys(expected).every(key => JSON.stringify(expected[key]) === JSON.stringify(bindings[key]));
}

export function isBound(bindings, code) {
  return bindings.lanes.some(lane => lane.includes(code)) || bindings.strum.includes(code)
    || bindings.starPower.includes(code) || bindings.pause.includes(code) || !!bindings.whammy?.includes(code);
}

export const LANE_NAMES = ['Green', 'Red', 'Yellow', 'Blue', 'Orange'];

export function formatKeyCode(code) {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map = {
    Space: 'SPACE',
    Enter: 'ENTER',
    Escape: 'ESC',
    ShiftLeft: 'L-SHIFT',
    ShiftRight: 'R-SHIFT',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    DPadUp: 'D-UP',
    DPadDown: 'D-DOWN',
    LeftStickUp: 'LS-UP',
    LeftStickDown: 'LS-DN',
  };
  return map[code] || code;
}

function cloneDefaultBindings() {
  return JSON.parse(JSON.stringify(DEFAULT_BINDINGS));
}

export class InputManager {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.bindings = this.loadBindings();

    this.fretsPressed = [false, false, false, false, false];
    this.activeSourcesPerLane = [new Set(), new Set(), new Set(), new Set(), new Set()];
    this.whammyKeyActive = new Set();
    this.gamepadWhammy = new Map();
    this.whammyAmount = 0;

    this.controllers = [];
    this.lastInputKind = 'keyboard'; // 'keyboard' | 'gamepad'
    this.captureRequest = null; // { device: 'keyboard'|'gamepad', action, laneIndex?, resolve }

    // Web Gamepad API fallback state (for browser testing or non-GCController HIDs)
    this.webPadPrevButtons = new Map();
    this.webPadPollHandle = null;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onWindowBlur = this._onWindowBlur.bind(this);
  }

  init() {
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onWindowBlur);

    // Register native macOS GCController callback
    window.__onNativeController = (event) => this.handleNativeControllerEvent(event);

    // Fallback Web Gamepad polling only when native bridge isn't driving controllers
    const pollWebGamepad = () => {
      this._pollWebGamepads();
      this.webPadPollHandle = requestAnimationFrame(pollWebGamepad);
    };
    this.webPadPollHandle = requestAnimationFrame(pollWebGamepad);
  }

  dispose() {
    this.cancelRestart();
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onWindowBlur);
    if (this.webPadPollHandle) cancelAnimationFrame(this.webPadPollHandle);
  }

  loadBindings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return cloneDefaultBindings();
      const parsed = JSON.parse(raw);
      if (parsed?.keyboard?.lanes?.length === 5 && parsed?.gamepad?.lanes?.length === 5) {
        // Only the original multi-button defaults used these aliases. A
        // player remap always stores one button, which must keep priority.
        const pad = parsed.gamepad;
        if (pad.strum?.join() === 'DPadUp,DPadDown,LeftStickUp,LeftStickDown,X') pad.strum = [...DEFAULT_BINDINGS.gamepad.strum];
        if (pad.starPower?.join() === 'Options,Y,B,L3') pad.starPower = [...DEFAULT_BINDINGS.gamepad.starPower];
        return parsed;
      }
    } catch (_) {}
    return cloneDefaultBindings();
  }

  saveBindings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.bindings));
    } catch (_) {}
    this.callbacks.onBindingsChanged?.(this.bindings);
  }

  resetBindings() {
    this.clearInputs();
    this.bindings = cloneDefaultBindings();
    this.saveBindings();
    return this.bindings;
  }

  applyPreset(device, preset) {
    if (!INPUT_PRESETS[device]?.includes(preset)) return;
    this.cancelRemapCapture();
    this.clearInputs();
    this.bindings[device] = presetBindings(device, preset);
    this._setInputKind(device);
    this.saveBindings();
    return this.bindings;
  }

  startRemapCapture(device, action, laneIndex = null) {
    this.cancelRemapCapture();
    return new Promise((resolve) => {
      this.captureRequest = { device, action, laneIndex, resolve };
    });
  }

  cancelRemapCapture() {
    if (this.captureRequest) {
      const { resolve } = this.captureRequest;
      this.captureRequest = null;
      resolve(null);
    }
  }

  getLaneHintLabels() {
    const usePad = this.lastInputKind === 'gamepad';
    const source = usePad ? this.bindings.gamepad.lanes : this.bindings.keyboard.lanes;
    return source.map((arr) => formatKeyCode(arr[0]));
  }

  getActionHint(action) {
    const usePad = this.lastInputKind === 'gamepad';
    const arr = usePad ? this.bindings.gamepad[action] : this.bindings.keyboard[action];
    return formatKeyCode(arr?.[0]);
  }

  _applyRemap(device, code) {
    const req = this.captureRequest;
    if (!req) return false;
    if (req.device !== device) return false;
    if (code === 'Escape' && device === 'keyboard' && req.action !== 'pause') {
      this.cancelRemapCapture();
      return true;
    }

    const bindings = this.bindings[device];
    const target = req.action === 'lane' ? bindings.lanes[req.laneIndex] : bindings[req.action];
    const groups = [...bindings.lanes, bindings.strum, bindings.starPower, bindings.pause, bindings.whammy];
    this.captureRequest = null;
    if (!target || code === 'Tab' || groups.some((g) => g !== target && g?.includes(code))) {
      req.resolve(false);
      return true;
    }
    this.clearInputs();
    target.splice(0, target.length, code);
    this.saveBindings();
    req.resolve(code);
    return true;
  }

  _setInputKind(kind) {
    if (this.lastInputKind === kind) return;
    this.lastInputKind = kind;
    this.callbacks.onInputKindChanged?.(kind);
  }

  _updateLaneState(lane, sourceKey, pressed, ms) {
    const sources = this.activeSourcesPerLane[lane];
    if (pressed) sources.add(sourceKey);
    else sources.delete(sourceKey);
    const down = sources.size > 0;
    if (down !== this.fretsPressed[lane]) {
      this.fretsPressed[lane] = down;
      this.callbacks.onFretChange?.(lane, down, ms);
    }
  }

  _updateWhammy(ms) {
    let next = this.whammyKeyActive.size > 0 ? 0.92 : 0;
    for (const amount of this.gamepadWhammy.values()) next = Math.max(next, amount);
    if (Math.abs(next - this.whammyAmount) > 0.01 || (next === 0 && this.whammyAmount > 0)) {
      this.whammyAmount = next;
      this.callbacks.onWhammy?.(next, ms);
    }
  }

  clearInputs(ms = performance.now()) {
    this.cancelRestart();
    for (let i = 0; i < this.activeSourcesPerLane.length; i++) {
      this.activeSourcesPerLane[i].clear();
      if (this.fretsPressed[i]) this.callbacks.onFretChange?.(i, false, ms);
      this.fretsPressed[i] = false;
    }
    this.whammyKeyActive.clear();
    this.gamepadWhammy.clear();
    this._updateWhammy(ms);
  }

  _onWindowBlur() {
    this.clearInputs();
  }

  cancelRestart() {
    if (!this.restartHold) return;
    clearTimeout(this.restartHold.timer);
    this.restartHold = null;
    this.callbacks.onRestartProgress?.(0);
  }

  _performanceShortcut(device, code, deviceId) {
    const mode = this.callbacks.performanceMode?.();
    if (!mode || isBound(this.bindings[device], code)) return false;
    if (mode === 'practice' && PRACTICE_COMMANDS[code]) {
      this.callbacks.onPracticeCommand?.(PRACTICE_COMMANDS[code]);
      return true;
    }
    if (mode !== 'ranked' || !['KeyR', 'Options', 'Back'].includes(code)) return false;
    if (this.restartHold) return true;
    const timer = setTimeout(() => {
      this.cancelRestart();
      if (this.callbacks.performanceMode?.() === 'ranked') this.callbacks.onQuickRestart?.();
    }, RESTART_HOLD_MS);
    this.restartHold = { code, deviceId, timer };
    this.callbacks.onRestartProgress?.(RESTART_HOLD_MS);
    return true;
  }

  _onKeyDown(e) {
    if (e.repeat || e.isComposing || e.ctrlKey || e.altKey || this.callbacks.isStale?.(e.timeStamp)) return;
    const code = e.code;
    if (e.metaKey) {
      if (code === 'Comma' && !e.shiftKey && !this.captureRequest) {
        e.preventDefault();
        this.callbacks.onSettings?.();
      }
      return;
    }
    if (this.captureRequest) {
      if (code === 'Escape' && (this.captureRequest.device === 'gamepad' || this.captureRequest.action !== 'pause')) {
        e.preventDefault();
        this.cancelRemapCapture();
      } else if (this.captureRequest.device === 'keyboard') {
        e.preventDefault();
        this._applyRemap('keyboard', code);
      }
      return;
    }

    if (this.callbacks.onCalibrationInput?.('keyboard', code, e.timeStamp)) {
      e.preventDefault();
      return;
    }
    const target = e.target?.tagName;
    if ((['INPUT', 'TEXTAREA', 'SELECT'].includes(target) || e.target?.isContentEditable) && code !== 'Escape') return;
    if (target === 'BUTTON' && (code === 'Enter' || code === 'Space')) return;
    if (code === 'Tab') return;

    this._setInputKind('keyboard');
    if (this.callbacks.onMenuKeyDown?.(code) || this._performanceShortcut('keyboard', code)) {
      e.preventDefault();
      return;
    }

    const kb = this.bindings.keyboard;
    const ms = e.timeStamp;
    let handled = false;
    for (let lane = 0; lane < kb.lanes.length; lane++) {
      if (kb.lanes[lane].includes(code)) {
        this._updateLaneState(lane, `kb:${code}`, true, ms);
        handled = true;
      }
    }
    if (kb.strum.includes(code)) {
      this.callbacks.onStrum?.(ms);
      handled = true;
    }
    if (kb.starPower.includes(code)) {
      this.callbacks.onStarPower?.(ms);
      handled = true;
    }
    if (kb.whammy.includes(code)) {
      this.whammyKeyActive.add(code);
      this._updateWhammy(ms);
      handled = true;
    }
    if (kb.pause.includes(code)) {
      this.callbacks.onPause?.(ms);
      handled = true;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  _onKeyUp(e) {
    if (this.restartHold?.code === e.code) this.cancelRestart();
    if (this.callbacks.isStale?.(e.timeStamp)) return;
    const kb = this.bindings.keyboard;
    for (let lane = 0; lane < kb.lanes.length; lane++) {
      if (kb.lanes[lane].includes(e.code)) {
        this._updateLaneState(lane, `kb:${e.code}`, false, e.timeStamp);
      }
    }
    if (kb.whammy.includes(e.code)) {
      this.whammyKeyActive.delete(e.code);
      this._updateWhammy(e.timeStamp);
    }
  }

  setControllers(controllers, ms = performance.now()) {
    const removed = this.controllers.filter((c) => !controllers.some((other) => other.id === c.id));
    for (const controller of removed) this._releaseDevice(controller.id, ms);
    if (!removed.length && controllers.length === this.controllers.length) return;
    this.controllers = controllers;
    if (!controllers.length) this._setInputKind('keyboard');
    this.callbacks.onControllersChanged?.(controllers);
  }

  _releaseDevice(deviceId, ms) {
    if (this.restartHold?.deviceId === deviceId) this.cancelRestart();
    for (const [lane, sources] of this.activeSourcesPerLane.entries()) {
      for (const key of sources) {
        if (key.startsWith(`gp:${deviceId}:`)) this._updateLaneState(lane, key, false, ms);
      }
    }
    this.gamepadWhammy.delete(deviceId);
    this._updateWhammy(ms);
  }

  handleNativeControllerEvent(event) {
    if (!event) return;
    const ms = this.callbacks.nativeTime?.(event.hostTime) ?? performance.now();
    const deviceId = event.deviceId ?? event.controllers?.[0]?.id ?? 'default';
    if (Array.isArray(event.controllers)) this.setControllers(event.controllers, ms);
    if (event.type === 'disconnected') {
      this._releaseDevice(event.deviceId ?? 'default', ms);
      if (!event.controllers) this.setControllers(this.controllers.filter((c) => c.id !== deviceId), ms);
      return;
    }
    if (this.callbacks.isStale?.(ms)) return;
    if (event.type === 'button' && event.button) {
      this._handleGamepadButton(deviceId, event.button, !!event.pressed, ms);
    } else if (event.type === 'axis' && typeof event.whammy === 'number') {
      this.gamepadWhammy.set(deviceId, event.whammy);
      this._updateWhammy(ms);
    }
  }

  _handleGamepadButton(deviceId, btnName, pressed, ms) {
    if (!pressed && this.restartHold?.deviceId === deviceId && this.restartHold.code === btnName) this.cancelRestart();
    if (pressed && this.captureRequest?.device === 'gamepad') {
      this._applyRemap('gamepad', btnName);
      return;
    }
    if (pressed) {
      if (this.callbacks.onCalibrationInput?.('gamepad', btnName, ms)) return;
      this._setInputKind('gamepad');
      if (this.callbacks.onMenuGamepadButton?.(btnName) || this._performanceShortcut('gamepad', btnName, deviceId)) return;
    }
    const gp = this.bindings.gamepad;
    for (let lane = 0; lane < gp.lanes.length; lane++) {
      if (gp.lanes[lane].includes(btnName)) {
        this._updateLaneState(lane, `gp:${deviceId}:${btnName}`, pressed, ms);
      }
    }
    if (pressed) {
      if (gp.strum.includes(btnName)) this.callbacks.onStrum?.(ms);
      if (gp.starPower.includes(btnName)) this.callbacks.onStarPower?.(ms);
      if (gp.pause.includes(btnName)) this.callbacks.onPause?.(ms);
    }
  }

  _pollWebGamepads() {
    // Only use browser Gamepad API if native macOS GCController bridge isn't present
    if (window.webkit?.messageHandlers?.encore) return;
    if (!navigator.getGamepads) return;

    const pads = navigator.getGamepads();
    const standardNames = [
      'A', 'B', 'X', 'Y', 'L1', 'R1', 'L2', 'R2',
      'Options', 'Menu', 'L3', 'R3', 'DPadUp', 'DPadDown', 'DPadLeft', 'DPadRight',
    ];

    const connected = [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const deviceId = String(pad.index);
      const ms = pad.timestamp || performance.now();
      connected.push({ id: deviceId, name: pad.id, category: 'Gamepad', hasHaptics: false });

      let prev = this.webPadPrevButtons.get(pad.index);
      if (!prev) {
        prev = {};
        this.webPadPrevButtons.set(pad.index, prev);
      }

      pad.buttons.forEach((btn, idx) => {
        const name = standardNames[idx];
        if (!name) return;
        const isPressed = btn.pressed || btn.value > 0.25;
        if (isPressed !== !!prev[name]) {
          prev[name] = isPressed;
          this._handleGamepadButton(deviceId, name, isPressed, ms);
        }
      });

      if (pad.axes.length >= 4) {
        const mag = Math.hypot(pad.axes[2] || 0, pad.axes[3] || 0);
        this.gamepadWhammy.set(deviceId, mag > 0.18 ? Math.min(1, (mag - 0.18) / 0.82) : 0);
        this._updateWhammy(ms);
      }
    }

    for (const index of this.webPadPrevButtons.keys()) {
      if (!pads[index]?.connected) this.webPadPrevButtons.delete(index);
    }
    this.setControllers(connected);
  }
}
