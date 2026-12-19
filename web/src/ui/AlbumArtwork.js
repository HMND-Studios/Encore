// Only the visible selection may request artwork. Never put artwork in saved
// campaigns, in the track list payload, or on the audio/telemetry path.
export function artworkRequest(track) {
  if (track?.id && ['local', 'apple_music'].includes(track.sourceType)) {
    return { trackId: track.id };
  }
  if (track?.trackKey && ['Spotify', 'Apple Music'].includes(track.app)) {
    return { trackKey: track.trackKey, app: track.app, album: track.album || '' };
  }
  return null;
}

export class AlbumArtwork {
  constructor(load) {
    this.load = load;
    this.cache = new Map();
    this.selection = null;
  }

  clear() {
    if (!this.selection) return;
    const { image, timer } = this.selection;
    clearTimeout(timer);
    image.hidden = true;
    image.removeAttribute('src');
    this.selection = null;
  }

  invalidateLocal() {
    for (const [key, entry] of this.cache) {
      if (entry.source === 'local') this.cache.delete(key);
    }
    if (this.selection?.source === 'local') this.clear();
  }

  retryMusic() {
    if (this.selection?.source === 'apple_music' && this.selection.failed) this.clear();
  }

  show(image, track) {
    const request = artworkRequest(track);
    if (!image || !request) return this.clear();
    const key = JSON.stringify(request);
    if (this.selection?.key === key && this.selection.image === image) return;
    this.clear();
    const selected = this.selection = { key, image, source: track.sourceType };
    image.hidden = true;

    const present = async (url) => {
      if (this.selection !== selected) return;
      if (!url?.startsWith('data:image/jpeg;base64,')) {
        selected.failed = true;
        return;
      }
      // Decode before showing an image so a corrupt or stale cover never
      // replaces the steel backing, even on rapid keyboard navigation.
      try {
        image.src = url;
        await image.decode();
        if (this.selection !== selected) return;
        image.hidden = false;
        this.cache.delete(key);
        this.cache.set(key, { url, source: selected.source });
        if (this.cache.size > 10) this.cache.delete(this.cache.keys().next().value);
      } catch {
        if (this.selection !== selected) return;
        selected.failed = true;
        image.removeAttribute('src');
        this.cache.delete(key);
      }
    };
    if (this.cache.has(key)) return present(this.cache.get(key).url);
    // Browsing a playlist with the D-pad should skip intermediate tracks.
    selected.timer = setTimeout(async () => {
      try {
        const result = await this.load(request);
        await present(result?.artwork);
      } catch {
        selected.failed = true;
      }
    }, 100);
  }
}
