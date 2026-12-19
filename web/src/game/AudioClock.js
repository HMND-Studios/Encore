// Native telemetry and controller events share host seconds. Keyboard and
// animation timestamps use DOM milliseconds. The fastest observed delivery
// gives the closest offset between the two monotonic clocks, even after a stall.
export class AudioClock {
  constructor() {
    this.offsetMs = Infinity;
    this.reset(0, 0, 0);
  }

  nativeTime(hostTime, receivedMs = performance.now()) {
    if (!Number.isFinite(hostTime)) return receivedMs;
    const hostMs = hostTime * 1000;
    this.offsetMs = Math.min(this.offsetMs, receivedMs - hostMs);
    return hostMs + this.offsetMs;
  }

  // Start a new transport segment. Events from the old seek, pause or track
  // must never affect the new one.
  reset(songTime, rate, nowMs = performance.now()) {
    this.startMs = nowMs;
    this.sampleMs = nowMs;
    this.songTime = songTime;
    this.rate = rate;
  }

  sample(t, receivedMs = performance.now()) {
    const ms = this.nativeTime(t.hostTime, receivedMs);
    if (ms < this.sampleMs || !Number.isFinite(t.songTime)) return false;
    this.sampleMs = ms;
    this.songTime = t.songTime;
    this.rate = t.isPlaying ? (t.playbackRate || 1) : 0;
    return true;
  }

  at(ms = performance.now()) {
    if (ms < this.startMs) return null;
    // Exact Sync starts below zero while the native delay line fills.
    return this.songTime + (ms - this.sampleMs) * this.rate / 1000;
  }
}
