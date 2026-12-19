import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { CampaignManager } from '../src/game/CampaignManager.js';
import { SongRound } from '../src/game/SongRound.js';
import { LivePreview, orderedSources } from '../src/ui/LiveSources.js';
import { liveLockProgress } from '../src/ui/HUD.js';
import { GameMenus } from '../src/ui/Menus.js';

Object.defineProperty(globalThis, 'localStorage', { value: { getItem() {}, setItem() {} } });

const spotify = 'app:com.spotify.client';
const music = 'app:com.apple.Music';
const authorized = { appleMusicAutomation: 'authorized', spotifyAutomation: 'authorized' };
const song = { sourceId: spotify, app: 'Spotify', trackKey: 'live::band::song', title: 'Song', artist: 'Band',
  isPlaying: true, sourceType: 'live', isNowPlaying: true };
const summary = { score: 1700, perfect: 4, great: 2, good: 1, accuracy: 92, stars: 4, maxStreak: 7 };

test('only a visible, approved player polls and losing access or leaving cancels the timer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [], shown = [];
  const preview = new LivePreview(async id => { calls.push(id); return song; }, info => shown.push(info));
  preview.sync(false, spotify, authorized);
  preview.sync(true, 'system', authorized);
  preview.sync(true, 'app:com.apple.Safari', authorized);
  preview.sync(true, spotify, { ...authorized, spotifyAutomation: 'denied' });
  preview.sync(true, music, { ...authorized, appleMusicAutomation: 'notDetermined' });
  assert.deepEqual(calls, []);
  preview.sync(true, spotify, authorized);
  preview.sync(true, spotify, authorized);
  await flush();
  assert.deepEqual(shown, [song]);
  t.mock.timers.tick(1500);
  await flush();
  assert.deepEqual(calls, [spotify, spotify]);
  preview.sync(true, spotify, {});
  assert.equal(shown.at(-1), null);
  preview.sync(true, spotify, authorized);
  await flush();
  preview.sync(false, spotify, authorized);
  t.mock.timers.tick(6000);
  assert.deepEqual(calls, [spotify, spotify, null, spotify, null]);
  assert.equal(shown.at(-1), null);
});

test('outstanding metadata cannot revive a preview after switching, hiding or reselecting', async () => {
  const pending = [], shown = [];
  const read = id => !id ? Promise.resolve() : new Promise(resolve => pending.push(resolve));
  const preview = new LivePreview(read, info => shown.push(info));
  for (const source of [spotify, music, spotify]) preview.sync(true, source, authorized);
  pending[0](song);
  pending[1]({ ...song, sourceId: music });
  await flush();
  assert.ok(shown.every(item => item === null));
  preview.sync(false, spotify, authorized);
  pending[2](song);
  await flush();
  assert.equal(shown.at(-1), null);
  assert.equal(preview.current, null);
});

test('the Live card presents the selected song, artwork and setup-specific best, then clears all three', () => {
  const campaign = new CampaignManager();
  const settings = { instrument: 'bass', exactSync: false };
  campaign.recordSongHighScore({ ...song, ...settings, summary });
  const elements = { '#menuNowPlayingCard': { classList: { toggle() {} } },
    '#npCover': {}, '#npSongTitle': {}, '#npBestBadge': {}, '#npAppLabel': {} };
  const menu = Object.assign(Object.create(GameMenus.prototype), {
    campaign, settings, root: { querySelector: selector => elements[selector] },
    artwork: { show: (cover, info) => { cover.song = info; } },
  });
  menu._showLivePreview(song);
  assert.equal(elements['#npCover'].song, song);
  assert.equal(elements['#npSongTitle'].textContent, 'Song — Band');
  assert.equal(elements['#npBestBadge'].textContent, 'BEST ★★★★\n' + summary.score.toLocaleString());
  settings.exactSync = true;
  menu._showLivePreview(song);
  assert.equal(elements['#npBestBadge'].textContent, 'UNPLAYED');
  menu._showLivePreview(null);
  assert.equal(elements['#npCover'].song, null);
  assert.equal(elements['#npSongTitle'].textContent, '');
  assert.equal(elements['#npBestBadge'].textContent, '');
});

test('active apps precede idle apps and the system mix stays distinct even while playing', () => {
  const input = [{ id: 'system', isSystemWide: true, isPlayingAudio: true }, { id: spotify }, { id: music, isPlayingAudio: true }];
  assert.deepEqual(orderedSources(input).map(a => a.id), [music, spotify, 'system']);
  assert.equal(input[0].id, 'system');
});

test('the Live lock reports the configured delay until 99% and skips local and unmuted playback', () => {
  assert.deepEqual(liveLockProgress(true, true, 0, 2), { percent: 0, seconds: 2 });
  assert.deepEqual(liveLockProgress(true, true, .75, 1.8), { percent: 75, seconds: .45 });
  assert.ok(liveLockProgress(true, true, .989, 2));
  assert.equal(liveLockProgress(true, true, .99, 2), null);
  assert.equal(liveLockProgress(true, true, 1, 2), null);
  assert.equal(liveLockProgress(false, true, .3, 2), null);
  assert.equal(liveLockProgress(true, false, 0, 0), null);
});

test('a queued switch preserves the record and ticket, and only changes the part at the song boundary', () => {
  const campaign = new CampaignManager();
  const round = new SongRound({ type: 'live', meta: song });
  const instrument = round.requestInstrument('guitar', 'bass', summary);
  assert.equal(instrument, 'guitar');
  assert.equal(round.queuedInstrument, 'bass');
  assert.equal(round.rulesChanged, false);
  const next = { ...song, trackKey: 'live::band::other' };
  const reason = round.observe(next, 21);
  const { extras } = round.settle(campaign, { instrument, reason, time: 21, summary });
  assert.equal(extras.rules.instrument, 'guitar');
  assert.ok(extras.ticket && extras.isNewRecord);
  assert.equal(extras.nextInstrument, 'bass');
  const fresh = new SongRound({ type: 'live', meta: next, startTime: 21 });
  assert.equal(fresh.queuedInstrument, null);
  assert.equal(fresh.settle(campaign, { instrument: extras.nextInstrument, reason: 'stopped', time: 40, summary }).extras.rules.instrument, 'bass');
  assert.equal(campaign.getHighScore(song.trackKey).instrument, 'guitar');
  assert.equal(campaign.getHighScore(next.trackKey).instrument, 'bass');
});

test('a different choice replaces the queue, the active part cancels it, and only repeating forfeits rank', () => {
  const campaign = new CampaignManager();
  const round = new SongRound({ type: 'live', meta: song });
  const choose = part => round.requestInstrument('guitar', part, summary);
  for (const part of ['bass', 'drums', 'guitar']) assert.equal(choose(part), 'guitar');
  assert.equal(round.queuedInstrument, null);
  assert.equal(round.rulesChanged, false);
  assert.equal(choose('full'), 'guitar');
  assert.equal(choose('full'), 'full');
  assert.equal(round.queuedInstrument, null);
  assert.equal(round.rulesChanged, true);
  assert.equal(round.requestInstrument('full', 'drums', summary), 'drums');
  const { extras } = round.settle(campaign, { reason: 'switched', instrument: 'drums', time: 20, summary });
  assert.ok(!extras.ticket && !extras.isNewRecord && !extras.nextInstrument);
  assert.equal(campaign.getHighScore(song.trackKey), null);
});

test('a switch before the first hit is immediate and still ranked, including after misses', () => {
  const round = new SongRound({ type: 'live', meta: song });
  const empty = { perfect: 0, great: 0, good: 0, missed: 2 };
  assert.equal(round.requestInstrument('guitar', 'drums', empty), 'drums');
  assert.equal(round.queuedInstrument, null);
  assert.equal(round.requestInstrument('drums', 'bass', { ...empty, good: 1 }), 'drums');
  assert.equal(round.queuedInstrument, 'bass');
  assert.equal(round.rulesChanged, false);
});
