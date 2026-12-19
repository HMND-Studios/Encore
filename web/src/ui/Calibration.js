// Only suggest a check after a sustained bias, never after one tough chord.
export function needsCalibration(notes, tolerance) {
  let early = 0, late = 0, count = 0, last = -1;
  for (const note of notes) {
    if (!note.hit || !Number.isFinite(note.offset) || note.time - last < .024) continue;
    last = note.time;
    count++;
    if (note.offset < -tolerance) early++;
    if (note.offset > tolerance) late++;
  }
  return count >= 12 && Math.max(early, late) >= count * .65;
}

// A click track measures the player's complete audio-to-input path. Skip the
// first two beats, then use a median so one late press won't skew the offset.
export function estimateOffset(samples) {
  if (samples.length < 5) return null;
  const ordered = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  const median = (ordered[middle] + ordered[ordered.length - 1 - middle]) / 2;
  if (ordered.filter(x => Math.abs(x - median) <= 55).length < 5) return null;
  return Math.max(-180, Math.min(180, 5 * Math.round(median / 5)));
}

export class Calibration {
  constructor(root, options = {}) {
    this.options = options;
    this.button = root.querySelector('#calTap');
    this.apply = root.querySelector('#calApply');
    this.hint = root.querySelector('#calHint');
    this.slider = root.querySelector('#calSlider');
    this.bar = root.querySelector('#calBeat');
    this.ring = root.querySelector('#calRing');
    this.initial = this.hint.textContent;
    this.button.onclick = event => this.running ? this.tap(event.timeStamp) : this.start();
    this.button.onkeydown = event => {
      if (event.repeat && (event.code === 'Space' || event.code === 'Enter')) event.preventDefault();
    };
    this.slider.addEventListener('input', () => this.stop());
    window.addEventListener('blur', () => { if (this.running) this.stop(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.running) this.stop(); });
  }

  async start() {
    this.stop();
    const run = this.running = {};
    this.button.textContent = 'Starting…';
    try {
      // Both the animation and timestamped inputs use DOM milliseconds.
      // Align the scheduled first native sample with the telemetry host clock.
      let start;
      try { start = await this.options.startNative?.(); } catch {}
      if (run !== this.running) return;
      if (!Number.isFinite(start)) {
        const audio = this.audio = new AudioContext();
        await audio.resume();
        if (run !== this.running) return;
        const first = audio.currentTime + .6;
        start = performance.now() + 600;
        this.output = audio.createGain();
        this.output.connect(audio.destination);
        this.setVolume(this.options.volume?.() ?? 1);
        for (let i = 0; i < 10; i++) {
          const t = first + i * .6;
          const osc = audio.createOscillator();
          const amp = audio.createGain();
          osc.frequency.value = i < 2 ? 540 : 920;
          amp.gain.setValueAtTime(.14, t);
          amp.gain.exponentialRampToValueAtTime(.0001, t + .06);
          osc.connect(amp).connect(this.output);
          osc.start(t);
          osc.stop(t + .07);
        }
      }
      this.startTime = start;
      this.samples = new Map();
      this.button.textContent = 'Tap on beat';
      this.hint.textContent = 'Listen for two clicks. Then tap a fret, Space or a controller button.';
      const still = this.options.still?.();
      if (!still) {
        this.fall = this.bar.animate([
          { transform: 'translateY(-2.35em)', opacity: 0 },
          { opacity: 1, offset: .12 },
          { transform: 'translateY(0)', opacity: 1 },
        ], { duration: 600, iterations: 10 });
        this.fall.startTime = start - 600;
      }
      this.pulse = this.ring.animate([
        { backgroundColor: '#ffb233' }, { backgroundColor: 'transparent', offset: .24 },
        { backgroundColor: 'transparent' },
      ], { duration: 600, iterations: 10 });
      this.pulse.startTime = start;
      this.timer = setTimeout(() => this.suggest(estimateOffset([...this.samples.values()])),
        start + 5700 - performance.now());
    } catch {
      if (run !== this.running) return;
      this.stop();
      this.hint.textContent = 'Click track unavailable. ' + this.initial;
    }
  }

  setVolume(volume) {
    if (this.output) this.output.gain.value = volume;
  }

  input(device, code, ms) {
    if (!this.running) return false;
    if (device === 'keyboard' && code !== 'Space' && code !== 'Enter'
      && !this.options.lanes?.().some(lane => lane.includes(code))) return false;
    if (device === 'gamepad' && code === 'Menu') return false;
    this.tap(ms);
    return true;
  }

  suggest(offset) {
    this.stop();
    const current = Number(this.slider.value);
    if (offset === null || offset === current) {
      this.hint.textContent = offset === null
        ? 'No change. Tap on at least five steady beats.' : 'Your current timing matches.';
      return;
    }
    const label = n => (n > 0 ? '+' : '') + n + ' ms';
    this.hint.textContent = 'Suggested offset ' + label(offset);
    this.apply.textContent = 'Use ' + label(offset);
    this.apply.classList.remove('hidden');
    this.apply.onclick = () => {
      this.slider.value = String(offset);
      this.slider.dispatchEvent(new Event('input'));
      this.hint.textContent = 'Saved ' + label(offset);
      this.apply.textContent = 'Undo';
      this.apply.classList.remove('hidden');
      this.apply.onclick = () => {
        this.slider.value = String(current);
        this.slider.dispatchEvent(new Event('input'));
        this.hint.textContent = 'Restored ' + label(current);
        this.button.focus();
      };
    };
  }

  tap(ms = performance.now()) {
    if (!this.samples) return;
    const elapsed = (ms - this.startTime) / 1000;
    const beat = Math.round(elapsed / 0.6);
    if (beat < 2 || beat > 9 || this.samples.has(beat)) return;
    this.samples.set(beat, (elapsed - beat * 0.6) * 1000);
    this.button.textContent = 'Tap · ' + this.samples.size + '/8';
  }

  stop() {
    if (this.running) this.options.stopNative?.();
    this.running = null;
    this.fall?.cancel();
    this.pulse?.cancel();
    this.fall = this.pulse = null;
    clearTimeout(this.timer);
    this.audio?.close().catch(() => {});
    this.output = this.audio = this.samples = null;
    this.apply.classList.add('hidden');
    this.apply.onclick = null;
    this.button.textContent = 'Calibrate';
    this.hint.textContent = this.initial;
  }
}
