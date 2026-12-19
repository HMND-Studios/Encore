// The arrangements are short quotations from the house band's opening bars.
// Imported previews use Encore’s own player. Streaming providers are never opened.
const hooks = {
  'demo-midnight-alley': [[0,52,.68],[1,55,.68],[2,57,1.6],[4,59,.68],[5,57,.68],[6,55,.68],[7,52,.68]],
  'demo-neon-voltage': [[0,52,.35],[.5,64,.35],[1,59,.63],[2,62,.35],[2.5,59,.35],[3,55,.65]],
  'demo-velvet-thunder': [[0,62,1.65],[2,65,.64],[3,67,1.65],[5,65,.68],[6,62,1.6]],
  'demo-cinder-chrome': [[0,50,.3],[.5,50,.3],[1,56,.32],[1.5,57,.66],[2.5,50,.28],[3,53,.65]],
  'demo-overdrive-apex': [[0,57,.32],[.5,64,.32],[1,69,.31],[1.5,72,.32],[2,71,.31],[2.5,68,.32],[3,64,.65]],
};

// Early reflection time and return gain. Only Encore's own cues feed the room.
const rooms = {
  garage: [.039, .10], club: [.069, .16], theater: [.112, .23],
  arena: [.152, .27], stadium: [.219, .32],
};
const feedbackKey = 'encore_menu_sounds_v1';

export class ShowAudio {
  constructor(bridge) {
    this.bridge = bridge;
    this.enabled = true;
    try { this.enabled = localStorage.getItem(feedbackKey) !== 'off'; } catch {}
    this.volume = 0;
    this.venue = 'garage';
    this.inMenu = true;
    this.lastTick = -Infinity;
    window.addEventListener('blur', () => this.stopPreview());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stopPreview();
      this.gain();
    });
  }

  gain() {
    const level = this.volume * (this.silent || document.hidden || (this.inMenu && !this.enabled) ? 0 : 1);
    if (this.master) this.master.gain.setTargetAtTime(level, this.ctx.currentTime, .012);
    return level;
  }

  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, value || 0));
    if (!this.volume) this.stopPreview();
    this.gain();
  }

  setEnabled(value) {
    this.enabled = value;
    try { localStorage.setItem(feedbackKey, value ? 'on' : 'off'); } catch {}
    this.stopPreview();
    this.gain();
  }

  // Audio cues are optional. A missing output must not prevent a launch.
  open() {
    if (this.silent || !this.volume || document.hidden || (this.inMenu && !this.enabled)) return false;
    if (!this.ctx) {
      try {
        const c = this.ctx = new AudioContext();
        this.master = c.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(c.destination);
        this.bus = c.createGain();
        this.bus.connect(this.master);
        this.echo = c.createDelay(.3);
        this.reflection = c.createGain();
        this.bus.connect(this.echo).connect(this.reflection).connect(this.master);
        this.setVenue(this.venue);
        const overtones = new Float32Array([0,1,.39,.56,.2,.33,.08,.17,.07,.13,.05,.06,.036]);
        this.strings = c.createPeriodicWave(new Float32Array(overtones.length), overtones);
        this.noise = c.createBuffer(2, c.sampleRate * 2, c.sampleRate);
        for (let i = 0; i < 2; i++) {
          const data = this.noise.getChannelData(i);
          for (let j = 0; j < data.length; j++) data[j] = Math.random() * 2 - 1;
        }
      } catch { return false; }
    }
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
      return false;
    }
    return true;
  }

  setVenue(venue) {
    this.venue = venue;
    if (!this.echo) return;
    const [seconds, gain] = rooms[venue] || rooms.garage;
    this.echo.delayTime.value = seconds;
    this.reflection.gain.value = gain;
  }

  begin(mode, venue) {
    this.stopPreview();
    this.inMenu = mode === 'menu';
    this.silent = mode === 'live';
    this.setVenue(venue);
    this.gain();
    if (!this.silent && this.open() && mode === 'local') this.crowd(.34);
  }

  tone(midi, delay, length, volume, output = this.bus, wave = this.strings) {
    const c = this.ctx, start = c.currentTime + delay;
    const voice = c.createOscillator(), gain = c.createGain();
    if (typeof wave === 'string') voice.type = wave;
    else voice.setPeriodicWave(wave);
    const pitch = 440 * 2 ** ((midi - 69) / 12);
    voice.frequency.setValueAtTime(pitch * 1.012, start);
    voice.frequency.exponentialRampToValueAtTime(pitch, start + .045);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + .005);
    gain.gain.exponentialRampToValueAtTime(volume * .4, start + length * .75);
    gain.gain.exponentialRampToValueAtTime(.0001, start + length);
    voice.connect(gain).connect(output);
    voice.start(start);
    voice.stop(start + length + .01);
  }

  guitar(midi, delay, length, output = this.bus) {
    this.tone(midi, delay, length, .100, output);
    this.tone(midi + 7.03, delay + .009, length * .86, .038, output);
    this.tone(midi - 12, delay, length, .067, output, 'triangle');
  }

  intro() {
    if (!this.open()) {
      // A newly created context starts suspended in WebKit. Never queue an
      // old intro behind a later user interaction or permission prompt.
      if (this.ctx && this.enabled && this.volume) {
        const start = performance.now();
        this.ctx.resume().then(() => {
          if (performance.now() - start < 500 && this.inMenu && this.ctx.state === 'running'
              && document.querySelector('.show-curtain') && this.open()) this.playSting();
        }).catch(() => {});
      }
      return;
    }
    this.playSting();
  }

  playSting() {
    this.crowd(.46);
    this.guitar(40, 0, .87);
    this.guitar(52, .11, .89);
    this.guitar(59, .16, .95);
  }

  fret(lane) {
    if (this.open()) this.guitar([52, 55, 57][lane], 0, lane === 2 ? 1 : .38);
  }

  ready() {
    if (this.open()) this.guitar(59, 0, .52);
  }

  tick() {
    const now = performance.now();
    if (now - this.lastTick < 75 || !this.inMenu || !this.open()) return;
    this.lastTick = now;
    this.tone(61, 0, .054, .056, this.bus, 'triangle');
    this.tone(81, .008, .037, .028);
  }

  select(track) {
    if (!this.inMenu || this.selection === track?.id) return;
    this.stopPreview();
    if (!this.enabled || !this.volume || document.hidden) return;
    if (track?.sourceType === 'local' && this.bridge?.isNative) {
      this.selection = track.id;
      this.timer = setTimeout(() => {
        this.localPreview = true;
        this.bridge.fire('previewLocalTrack', { trackId: track.id });
        this.timer = setTimeout(() => this.stopPreview(), 10500);
      }, 380);
      return;
    }
    if (track?.sourceType !== 'demo' || !Object.hasOwn(hooks, track.id)) return;
    this.selection = track.id;
    if (!this.open()) return;
    // Let a player arrow past songs without playing every preview.
    this.timer = setTimeout(() => {
      if (!this.inMenu || this.selection !== track.id || !this.open()) return;
      const bus = this.preview = this.ctx.createGain();
      bus.gain.value = .55;
      bus.connect(this.bus);
      const beat = 60 / Math.max(80, track.bpm || 120);
      for (const [at, midi, length] of hooks[track.id]) {
        this.guitar(midi, at * beat, length * beat, bus);
      }
    }, 380);
  }

  stopPreview() {
    clearTimeout(this.timer);
    this.selection = null;
    if (this.localPreview) this.bridge.fire('stopLocalPreview');
    this.localPreview = false;
    if (!this.preview) return;
    const bus = this.preview;
    bus.gain.setTargetAtTime(0, this.ctx.currentTime, .015);
    setTimeout(() => bus.disconnect(), 100);
    this.preview = null;
  }

  crowd(strength = 1) {
    if (this.silent || !this.open()) return;
    const c = this.ctx, start = c.currentTime;
    for (const [hz, at, width] of [[425,0,.9], [1230,.06,1.4], [1940,.15,6]]) {
      const source = c.createBufferSource(), filter = c.createBiquadFilter(), volume = c.createGain();
      source.buffer = this.noise;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(hz * .85, start);
      filter.frequency.linearRampToValueAtTime(hz, start + .45);
      filter.Q.value = width;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(.14 * strength, start + .19 + at);
      volume.gain.exponentialRampToValueAtTime(.0001, start + 1.94);
      source.connect(filter).connect(volume).connect(this.bus);
      source.start(start + at);
    }
  }

  phraseComplete() {
    if (this.silent || !this.open()) return;
    [76, 83, 88].forEach((note, i) => this.tone(note, .046 * i, .24, .044, this.bus, 'sine'));
  }

  starPowerReady() {
    if (this.silent || !this.open()) return;
    this.tone(64, .16, .15, .05, this.bus, 'triangle');
    this.tone(76, .24, .26, .047, this.bus, 'triangle');
  }

  streakBreak() {
    if (this.silent || !this.open()) return;
    this.tone(52, 0, .09, .065, this.bus, 'triangle');
    this.tone(40, .055, .16, .07, this.bus, 'triangle');
  }

  surge() {
    if (this.silent || !this.open()) return;
    this.crowd(.87);
    [40,47,52,59,64].forEach((note,i) => this.tone(note, .041*i, .75, .053));
  }
}
