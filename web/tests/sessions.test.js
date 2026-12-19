import test from 'node:test';
import assert from 'node:assert/strict';
import { CampaignManager } from '../src/game/CampaignManager.js';
import { SongRound } from '../src/game/SongRound.js';
import { InputManager } from '../src/game/InputManager.js';
import { SessionTransport, launchConfig } from '../src/game/SessionTransport.js';

// Use a fresh profile in every test even if the Node runtime has disk storage.
Object.defineProperty(globalThis, 'localStorage', { value: { getItem() {}, setItem() {} } });

const track = { trackKey: 'A', title: 'A', isNowPlaying: true };
const next = { trackKey: 'B' };
const gig = { gigId: 'demo', title: 'Opener', tier: 1, difficulty: 'easy', venueId: 'garage', modifier: 'none' };
const contract = { ...gig, isLiveContract: true, contract: { minAcc: 72, minStreak: 15 } };
const summary = { perfect: 16, great: 0, good: 0, missed: 0, stars: 4, score: 1600, accuracy: 100, maxStreak: 16 };
const singleTrack = { duration: 200, persistentId: 'A' };
const result = (reason, time = 18) => ({ reason, time, summary });

test('idle and failed attempts earn no credit, five hits on a full run earn beginner credit', () => {
  const campaign = new CampaignManager();
  for (const [reason, hits] of [['completed', 0], ['completed', 4], ['failed', 16], ['cancelled', 16]]) {
    const round = new SongRound({ type: 'local', gig, meta: track, noteCount: 77 });
    const run = round.settle(campaign, { reason, summary: { ...summary, perfect: hits, missed: 77 - hits } });
    assert.equal(run.summary.stars, 0);
    assert.equal(run.extras.cashEarned, 0);
  }
  assert.equal(campaign.getHighScore('A'), null);
  assert.deepEqual(campaign.state.completedGigs, {});
  const beginner = new SongRound({ type: 'local', gig, meta: track, noteCount: 77 });
  beginner.settle(campaign, { reason: 'completed', summary: { ...summary, perfect: 5, missed: 72, stars: 1 } });
  assert.equal(campaign.getTotalStars(), 1);
  assert.ok(campaign.state.cash > 0);
});

test('title switch, sustained stop, or manual stop each settle an eligible Live contract once', () => {
  for (const boundary of ['switch', 'null', 'manual']) {
    const campaign = new CampaignManager();
    const round = new SongRound({ type: 'live', meta: track, gig: contract });
    assert.equal(round.observe(null, 16), null);
    assert.equal(round.tick(17.5), null);
    assert.equal(round.observe(track, 17.6), null);
    assert.equal(round.tick(18), null);
    let reason;
    if (boundary === 'null') {
      round.observe(null, 18);
      round.observe(null, 19);
      reason = round.tick(20);
    } else reason = boundary === 'switch' ? round.observe(next, 18) : 'stopped';
    const run = round.settle(campaign, result(reason, 20));
    assert.equal(run.extras.cashEarned, 725);
    assert.equal(round.settle(campaign, result('stopped')), run);
    assert.equal(campaign.state.cash, 725);
    assert.equal(campaign.getTotalStars(), 4);
    assert.equal(campaign.getHighScore('A').plays, 1);
    assert.equal(round.observe(next, 22), null);
  }
});

test('Live thresholds apply before null grace, retries, and personal records', () => {
  const campaign = new CampaignManager();
  const early = new SongRound({ type: 'live', meta: track, gig: contract });
  early.observe(null, 14);
  assert.equal(early.settle(campaign, result(early.tick(16), 16)).extras.eligible, false);
  assert.equal(campaign.getHighScore('A'), null);
  for (const attempt of [{ accuracy: 71 }, { maxStreak: 14 }]) {
    const round = new SongRound({ type: 'live', meta: track, gig: contract });
    round.settle(campaign, { ...result('switched'), summary: { ...summary, ...attempt } });
  }
  assert.equal(campaign.state.cash, 0);
  assert.equal(campaign.getHighScore('A').plays, 2);
});

test('a capture whose audio clock stops still receives the metadata grace period', () => {
  const round = new SongRound({ type: 'live', meta: track, gig: contract });
  round.observe(null, 18, 18000);
  assert.equal(round.tick(18, 19999), null);
  assert.equal(round.tick(18, 20000), 'stopped');
});

test('a specific Apple Music gig requires natural completion and survives temporary nulls', () => {
  const campaign = new CampaignManager();
  const create = () => new SongRound({ type: 'live', meta: track, gig, singleTrack });
  create().settle(campaign, result('cancelled', 3));
  const early = create();
  early.observe({ ...track, position: 199.9 }, 3);
  assert.equal(early.observe(next, 4), 'interrupted');
  early.settle(campaign, result('interrupted', 4));
  const lost = create();
  lost.observe({ ...track, position: 120 }, 120);
  lost.observe(null, 121);
  assert.equal(lost.tick(124), 'interrupted');
  lost.settle(campaign, result('interrupted', 124));
  assert.equal(campaign.state.cash, 0);
  assert.equal(campaign.getHighScore('A'), null);
  const complete = create();
  complete.observe(null, 18);
  complete.observe({ ...track, position: 19 }, 19);
  assert.equal(complete.tick(20), null);
  complete.observe({ ...track, position: 199.1 }, 199.1);
  const reason = complete.observe(next, 200);
  assert.equal(reason, 'completed');
  complete.settle(campaign, result(reason, 201));
  assert.equal(campaign.getHighScore('A').plays, 1);
  assert.equal(campaign.getTotalStars(), 4);
});

test('Exact Sync may still be playing the last two seconds when the next title appears', () => {
  const round = new SongRound({ type: 'live', meta: track, gig, singleTrack, delaySeconds: 2.59 });
  round.observe({ ...track, position: 198.9 }, 196.31);
  assert.equal(round.observe(next, 197.41), 'completed');
});

test('fresh and legacy profiles only equip unlocked venues and owned gear', () => {
  const campaign = new CampaignManager();
  assert.equal(campaign.state.equippedVenue, 'garage');
  assert.equal(campaign.setFreePlayVenue('club'), false);
  assert.equal(campaign.buildTourVenues([{ id: 'x', title: 'Opener', sourceType: 'demo', recommendedTier: 1 }])[0].gigs[0].isBoss, false);
  campaign.state.equippedVenue = 'arena';
  campaign.state.equippedFretboard = 'gold';
  campaign.state.equippedFlame = 'unknown';
  campaign.state.totalStars = 30;
  campaign._validateUnlocks();
  assert.equal(campaign.state.equippedVenue, 'garage');
  assert.equal(campaign.state.equippedFretboard, 'rosewood');
  assert.equal(campaign.state.equippedFlame, 'classic');
  assert.throws(() => launchConfig('local', { venueId: 'arena' }, null, campaign), /Unlock/);
  campaign.recordGigResult(gig, summary);
  assert.equal(campaign.setFreePlayVenue('club'), true);
  const params = { noFail: false, difficulty: 'expert', modifier: 'mirror', venueId: 'club' };
  const launch = launchConfig('local', params, gig, campaign);
  const restart = launchConfig('local', launch, gig, campaign);
  assert.equal(restart.difficulty, 'expert');
  assert.equal(restart.venueId, 'garage');
  assert.equal(restart.modifier, 'mirror');
  assert.equal(launchConfig('local', params, { ...gig, modifier: 'pyro' }, campaign).modifier, 'pyro');
  assert.equal(launchConfig('live', { ...params, sourceId: 'system' }, null, campaign).noFail, false);
  assert.equal(launchConfig('local', { ...params, practice: true, rehearsal: true }, null, campaign).playbackRate, 0.7);
});

test('disconnect releases just the lost controller, preserving other sources and active hints', () => {
  const r = new InputManager();
  const devices = [{ id: 'one' }, { id: 'two' }];
  const send = (deviceId, type, extra) => r.handleNativeControllerEvent({ deviceId, type, controllers: devices, ...extra });
  send('one', 'button', { button: 'L2', pressed: true });
  send('one', 'button', { button: 'L1', pressed: true });
  send('one', 'axis', { whammy: 0.88 });
  send('two', 'button', { button: 'R1', pressed: true });
  send('two', 'axis', { whammy: 0.25 });
  assert.equal(r.getLaneHintLabels()[0], 'L2');
  const e = { code: 'KeyA', timeStamp: 10, preventDefault() {}, stopPropagation() {} };
  r._onKeyDown(e);
  assert.equal(r.getLaneHintLabels()[0], 'A');
  assert.equal(r.getActionHint('starPower'), 'L-SHIFT');
  send('one', 'disconnected', { controllers: [devices[1]] });
  assert.deepEqual(r.fretsPressed, [true, false, true, false, false]);
  assert.equal(r.whammyAmount, 0.25);
  send('two', 'disconnected', { controllers: [] });
  assert.deepEqual(r.fretsPressed, [true, false, false, false, false]);
  assert.equal(r.whammyAmount, 0);
  r._onKeyUp(e);
  assert.ok(!r.fretsPressed.includes(true));
});

test('remapping never shadows another action', async () => {
  const input = new InputManager();
  const remap = input.startRemapCapture('keyboard', 'lane', 0);
  input._onKeyDown({ code: 'KeyS', preventDefault() {} });
  assert.equal(await remap, false);
  assert.deepEqual(input.bindings.keyboard.lanes[0], ['KeyA', 'Digit1']);
});

const spotify = { sourceId: 'app:com.spotify.client', sourceName: 'Spotify' };
const music = { sourceId: 'app:com.apple.Music', sourceName: 'Apple Music' };
function bridgeWith(override = {}) {
  const calls = [];
  return { calls, async call(name, args = {}) {
    calls.push([name, args]);
    return override[name] ? override[name](args) : { ok: true, sourceId: args.sourceId };
  } };
}

test('multiple starts share a single request, closing a pending launch cannot play a song', async () => {
  let release;
  const bridge = bridgeWith({ startLiveTap: () => new Promise((resolve) => { release = resolve; }) });
  const transport = new SessionTransport(bridge, 'live', { ...music, singleTrack });
  const pending = transport.start(1.9);
  assert.equal(transport.start(1.9), pending);
  await new Promise((resolve) => setImmediate(resolve));
  const close = transport.close();
  release({ ok: true, sourceId: music.sourceId });
  await close;
  await transport.close();
  assert.deepEqual(bridge.calls.map(([name]) => name), ['requestAutomation', 'startLiveTap', 'stop']);
});

test('a Chrome tap cannot use Spotify metadata or control any player', async () => {
  const bridge = bridgeWith();
  const transport = new SessionTransport(bridge, 'live', { sourceId: 'app:com.google.Chrome' });
  await transport.start(1.9);
  assert.equal(transport.matches({ app: 'Spotify', sourceId: spotify.sourceId }), false);
  await transport.pause();
  await transport.resume();
  await transport.close();
  assert.deepEqual(bridge.calls.map(([name]) => name), ['startLiveTap', 'pause', 'resume', 'stop']);
});

test('denied automation allows audio-only Live capture with no player commands', async () => {
  const bridge = bridgeWith({ requestAutomation: () => ({ ok: false, permissionStatus: 'denied' }) });
  const transport = new SessionTransport(bridge, 'live', music);
  await transport.start(1.9);
  assert.equal(transport.player, null);
  await transport.pause();
  await transport.resume();
  await transport.close();
  assert.deepEqual(bridge.calls.map(([name]) => name), ['requestAutomation', 'startLiveTap', 'pause', 'resume', 'stop']);
});

test('a player can only resume after a confirmed pause of the selected source', async () => {
  for (const ok of [true, false]) {
    const bridge = bridgeWith({ controlExternalPlayer: ({ action }) => ({ ok: action === 'pause' ? ok : true }) });
    const transport = new SessionTransport(bridge, 'live', spotify);
    await transport.start(1.9);
    assert.equal(transport.matches({ app: 'Spotify', sourceId: spotify.sourceId }), true);
    assert.equal(transport.matches({ app: 'Apple Music', sourceId: music.sourceId }), false);
    const pause = transport.pause();
    assert.equal(transport.pause(), pause);
    await transport.resume();
    await transport.close();
    const actions = bridge.calls.filter(([name]) => name === 'controlExternalPlayer').map(([, args]) => args.action);
    assert.deepEqual(actions, ok ? ['pause', 'play', 'pause'] : ['pause', 'pause']);
    assert.equal(bridge.calls.at(-1)[0], 'stop');
  }
});

test('missing source, denied permission or a failing tap never start Apple Music playback', async () => {
  assert.throws(() => launchConfig('live', {}, null, new CampaignManager()), /source/);
  for (const failure of ['requestAutomation', 'startLiveTap']) {
    const bridge = bridgeWith({ [failure]: () => ({ ok: false, error: 'denied' }) });
    const transport = new SessionTransport(bridge, 'live', { ...music, singleTrack });
    await assert.rejects(transport.start(1.9), /denied/);
    await transport.close();
    assert.deepEqual(bridge.calls.map(([name]) => name), failure === 'requestAutomation'
      ? ['requestAutomation'] : ['requestAutomation', 'startLiveTap', 'stop']);
  }
});
