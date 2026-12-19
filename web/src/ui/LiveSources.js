import { liveDelaySeconds } from '../game/RhythmEngine.js';

const players = {
  'app:com.apple.Music': 'appleMusicAutomation',
  'app:com.spotify.client': 'spotifyAutomation',
};

// Don't let the system mix inherit a PLAYING badge or compete with individual apps.
export function orderedSources(apps) {
  const rank = app => app.isSystemWide ? 2 : app.isPlayingAudio ? 0 : 1;
  return [...apps].sort((a, b) => rank(a) - rank(b));
}

// A new selection owns both its timer and any pending response. Re-selecting
// the same app after a tab change must not revive an earlier request.
export class LivePreview {
  constructor(read, show) {
    this.read = read;
    this.show = show;
    this.current = null;
  }

  sync(visible, sourceId, status) {
    const allowed = visible && players[sourceId] && status?.[players[sourceId]] === 'authorized';
    const next = allowed ? sourceId : null;
    if (next === (this.current?.sourceId ?? null)) return;
    if (this.current) {
      clearTimeout(this.current.timer);
      this.current = null;
      this.show(null);
      if (!next) this.read(null).catch(() => {});
    }
    if (!next) return;
    const selection = this.current = { sourceId };
    const poll = async () => {
      const info = await this.read(sourceId).catch(() => null);
      if (this.current !== selection) return;
      this.show(info?.sourceId === sourceId && info.isPlaying ? info : null);
      selection.timer = setTimeout(poll, 1500);
    };
    poll();
  }
}

// Shared by the Tour contract and the Live drawer. A refresh may invalidate a
// choice, but can never opt the player into a different capture scope.
export class LiveSources {
  constructor(root, callbacks) {
    this.root = root;
    this.callbacks = callbacks;
    this.preview = new LivePreview(callbacks.onPreviewNowPlaying, info => {
      callbacks.onShowPreview(info);
      // A new card shortens the list. Keep the chosen row visible without
      // pulling the player back to it on subsequent position updates.
      if (info && !this.showingPreview) this.list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
      this.showingPreview = !!info;
    });
    this.list = root.querySelector('#audioSourceList');
    this.picker = root.querySelector('#tourLiveSource');
    this.picker.onchange = () => this.select(this.picker.value);
    this.apps = [];
    this.selection = null;
    const connect = root.querySelector('#liveAmPermActionBtn');
    connect.onclick = async () => {
      if (this.permission === 'denied') return callbacks.onOpenAutomationPrivacy?.();
      connect.disabled = true;
      try {
        const result = await callbacks.onRequestAutomation?.(this.selection?.id);
        if (result?.error) this.message(result.error);
      } catch (error) {
        this.message(error.message);
      } finally {
        connect.disabled = false;
      }
    };
  }

  message(text = '') {
    this.root.querySelector('#sourceError').textContent = text;
  }

  setVisible(visible) {
    if (this.visible === visible) return;
    this.visible = visible;
    this.preview.sync(visible, this.selection?.id, this.status);
    clearInterval(this.activityTimer);
    if (visible) {
      this.callbacks.onRefreshApps(true);
      this.activityTimer = setInterval(() => this.callbacks.onRefreshApps(true), 3000);
    }
  }

  refresh(apps) {
    const ordered = orderedSources(apps || []);
    // Don't rebuild focused buttons or move the scroll position on every poll.
    if (ordered.length === this.apps.length && ordered.every((app, i) =>
      app.id === this.apps[i].id && app.isPlayingAudio === this.apps[i].isPlayingAudio &&
      app.name === this.apps[i].name && app.pid === this.apps[i].pid)) return;
    const focused = this.list.querySelector(':focus')?.dataset.source;
    this.apps = ordered;
    const previous = this.selection?.id;
    this.picker.replaceChildren(new Option('Choose audio…', ''));
    this.list.replaceChildren();
    for (const app of this.apps) {
      this.picker.add(new Option(app.name, app.id));
      const card = document.createElement('button');
      card.className = 'source-card';
      card.dataset.source = app.id;
      card.innerHTML = '<div class="app-icon system-icon">♫</div><div class="source-meta"><div class="source-name"></div><div class="source-sub"></div></div><span></span>';
      if (app.iconBase64) {
        const image = new Image();
        image.src = app.iconBase64;
        image.alt = '';
        image.className = 'app-icon';
        card.firstChild.replaceWith(image);
      }
      card.querySelector('.source-name').textContent = app.name;
      card.querySelector('.source-sub').textContent = app.isSystemWide ? 'All apps and system sounds' : app.bundleId || 'Mac app';
      const playing = !app.isSystemWide && app.isPlayingAudio;
      card.lastChild.className = playing ? 'playing-badge' : 'idle-badge';
      if (playing) card.lastChild.innerHTML = '<span class="eq-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span>PLAYING';
      else card.lastChild.textContent = app.isSystemWide ? 'ALL' : 'IDLE';
      card.onclick = () => this.select(app.id);
      this.list.append(card);
    }
    this.select(previous);
    if (focused) [...this.list.children].find(card => card.dataset.source === focused)?.focus();
    if (previous && !this.selection) {
      this.message('Source closed. Choose another app or refresh.');
      this.picker.options[0].text = 'Source closed · choose again';
    }
  }

  select(id) {
    this.selection = this.apps.find(a => a.id === id) || null;
    this.message();
    this.picker.value = this.selection?.id ?? '';
    this.render();
    for (const [i, card] of [...this.list.children].entries()) {
      const selected = this.apps[i] === this.selection;
      card.classList.toggle('selected', selected);
      card.setAttribute('aria-pressed', selected);
      if (selected) card.scrollIntoView({ block: 'nearest' });
    }
  }

  cycle(direction) {
    if (!this.apps.length) return;
    const current = this.apps.indexOf(this.selection);
    const index = current < 0 && direction < 0 ? this.apps.length - 1 : (current + direction + this.apps.length) % this.apps.length;
    this.select(this.apps[index].id);
  }

  render() {
    if (!this.settings) return;
    const { selection: source, settings, root } = this;
    const permission = players[source?.id];
    this.permission = this.status?.[permission];
    this.preview.sync(this.visible, source?.id, this.status);
    const denied = this.permission === 'denied';
    const strip = root.querySelector('#liveAmPermStrip');
    strip.classList.toggle('hidden', !permission || this.permission === 'authorized');
    strip.classList.toggle('denied', denied);
    root.querySelector('#liveAmPermDot').className = denied ? 'perm-dot err' : 'perm-dot warn';
    root.querySelector('#liveAmPermText').textContent = denied ? 'Player control blocked. Audio only.' : 'Allow song titles and playback control';
    root.querySelector('#liveAmPermActionBtn').textContent = denied ? 'Settings' : 'Connect';
    const delay = liveDelaySeconds({ ...settings, exactSync: true }).toFixed(2);
    root.querySelector('#liveDelay').textContent = delay + 's';
    const play = root.querySelector('#livePlayBtn');
    play.disabled = !source;
    play.querySelector('.play-label').textContent = source
      ? 'Play ' + source.name + ' · ' + (settings.exactSync ? delay + 's' : 'Live')
      : 'Choose a source';
    play.title = play.textContent.trim();
    const contract = this.gig?.isLiveContract;
    root.querySelector('#tourPlayBtn').disabled = !!contract && !source;
    this.picker.classList.toggle('hidden', !contract);
    if (contract) {
      root.querySelector('#tourPlayLabel').textContent = source
        ? 'Play live · ' + (settings.exactSync ? liveDelaySeconds({ ...settings, difficulty: this.gig.difficulty }).toFixed(2) + 's' : 'unmuted')
        : 'Choose audio';
    }
  }
}
