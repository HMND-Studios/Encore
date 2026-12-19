import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CampaignManager, GEAR, GEAR_GUITARS, GEAR_NOTE_GEMS, scoreRules } from '../src/game/CampaignManager.js';
import { readChallenge, ticketWithTitle } from '../src/game/ConcertTicket.js';
import { launchConfig } from '../src/game/SessionTransport.js';
import { SongRound } from '../src/game/SongRound.js';

const saved = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
});
beforeEach(() => saved.clear());

const house = ['midnight-alley', 'neon-voltage', 'velvet-thunder', 'cinder-chrome', 'overdrive-apex']
  .map((name, i) => ({ title: name, id: 'demo-' + name, recommendedTier: i + 1, sourceType: 'demo' }));
const opener = { trackKey: house[0].id, title: 'Midnight Alley', sourceType: 'demo' };
const setup = {
  difficulty: 'easy', instrument: 'guitar', playStyle: 'tap',
  modifier: 'none', noFail: true, dynamicIntensity: true,
};
const summary = { score: 8000, stars: 3, accuracy: 81.2, maxStreak: 19, perfect: 19, great: 4, good: 2, missed: 6 };
function play(campaign, options = {}, overrides = {}) {
  const round = new SongRound({ type: 'local', meta: opener, ...options });
  return round.settle(campaign, { reason: 'completed', time: 63, summary, ...setup, ...overrides }).extras;
}

test('three stars per house show reach Stadium even with imported songs in the library', () => {
  const campaign = new CampaignManager();
  const library = [...house, ...Array(12).fill({ id: 'other', title: 'Imported', sourceType: 'local' })];
  for (let i = 0; i < house.length; i++) {
    const venues = campaign.buildTourVenues(library);
    assert.equal(venues[i].unlocked, true);
    assert.ok(venues.slice(i + 1).every(v => !v.unlocked));
    const gig = venues[i].gigs[0];
    assert.equal(gig.track.id, house[i].id);
    const earned = campaign.recordGigResult(gig, summary);
    assert.deepEqual(earned.newlyUnlockedVenues, venues[i + 1] ? [venues[i + 1].name] : []);
    assert.deepEqual(campaign.state.ownedFretboards, ['rosewood']);
    const replay = campaign.recordGigResult(gig, { ...summary, score: 15000, stars: 2, accuracy: 67 });
    assert.equal(replay.newStars, 0);
    assert.deepEqual(replay.newlyUnlockedVenues, []);
    assert.deepEqual(campaign.state.ownedFretboards, ['rosewood']);
    assert.equal(campaign.getTotalStars(), (i + 1) * 3);
  }
  const loaded = new CampaignManager();
  assert.equal(loaded.canPlayVenue('stadium'), true);
  assert.deepEqual(loaded.state.ownedFretboards, ['rosewood']);
});

test('each setup keeps one real performance, including when a lower score has better stats', () => {
  const campaign = new CampaignManager();
  const best = { ...summary, accuracy: 99, stars: 5, maxStreak: 60 };
  play(campaign, {}, { summary: best });
  for (const change of [
    { difficulty: 'expert' }, { instrument: 'bass' }, { playStyle: 'strum' },
    { modifier: 'mirror' }, { noFail: false }, { dynamicIntensity: false },
  ]) {
    const different = { ...setup, ...change };
    const first = play(campaign, {}, { ...different, summary: { ...summary, score: 12000 } });
    assert.equal(first.previousScore, null);
    assert.ok(first.isNewRecord);
    const second = play(campaign, {}, { ...different, summary: best });
    assert.equal(second.previousScore, 12000);
    assert.ok(!second.isNewRecord);
    assert.equal(second.ticket.score, 8000);
    assert.equal(second.ticket.maxStreak, 60);
    const record = new CampaignManager().getHighScore(opener.trackKey, different);
    assert.equal(record.score, 12000);
    assert.equal(record.accuracy, 81.2);
    assert.equal(record.maxStreak, 19);
    assert.equal(record.stars, 3);
    assert.equal(record.plays, 2);
  }
  assert.equal(campaign.getHallOfFame().length, 7);
  assert.equal(campaign.getHighScore(opener.trackKey), null);
  assert.ok(campaign.hasPlayed(opener.trackKey));
  const upgrade = play(campaign, {}, { summary: { ...summary, score: 8100 } });
  assert.equal(upgrade.previousScore, 8000);
  assert.equal(campaign.getHighScore(opener.trackKey, setup).maxStreak, 19);
});

test('legacy maxima stay score-only through save, reload and local ID reconciliation', () => {
  const old = { ...summary, trackKey: 'uuid', score: 99000, title: 'Song', accuracy: 100, difficulty: 'expert' };
  saved.set('encore_highscores_v1', JSON.stringify({ uuid: old }));
  saved.set('encore_campaign_v1', JSON.stringify({
    cash: 975, completedGigs: { 'gig-garage-uuid': { stars: 4 } },
    customTourTracks: [{ id: 'uuid', title: 'Song', filePath: '/music/song' }],
  }));
  const campaign = new CampaignManager();
  assert.ok(campaign.hasPlayed('uuid'));
  assert.equal(campaign.getHighScore('uuid', setup), null);
  const first = campaign.recordSongHighScore({ ...setup, trackKey: 'uuid', summary });
  assert.equal(first.previousScore, null);
  assert.ok(first.isNewRecord);
  campaign.reconcileLocalTracks([{ id: 'local-123', filePath: '/music/song' }]);
  const loaded = new CampaignManager();
  const [legacy, modern] = loaded.getHallOfFame();
  assert.equal(legacy.score, 99000);
  assert.ok(legacy.legacy && legacy.trackKey === 'local-123');
  for (const key of ['accuracy', 'stars', 'maxStreak', 'difficulty']) assert.equal(legacy[key], undefined);
  assert.equal(loaded.getHighScore('local-123', setup), modern);
  assert.equal(loaded.getTotalStars(), 4);
  assert.equal(loaded.state.cash, 975);
  assert.equal(loaded.state.completedGigs['gig-garage-local-123'].stars, 4);
});

test('house challenges restore the exact setup in Free Play, without granting venue access', () => {
  const campaign = new CampaignManager();
  const settings = { ...setup, difficulty: 'expert', playStyle: 'strum', instrument: 'drums', modifier: 'suddendeath' };
  const meta = { ...opener, trackKey: house[4].id, title: '/Users/private.wav' };
  const ticket = play(campaign, { meta }, { ...settings, venueId: 'stadium' }).ticket;
  assert.equal(ticket.title, 'Overdrive Apex');
  assert.ok(ticket.text.includes('Encore World Stadium'));
  assert.ok(!ticket.text.includes('/Users'));
  const challenge = readChallenge(ticket.text);
  assert.deepEqual(challenge, readChallenge(ticket.code.toLowerCase()));
  assert.equal(challenge.trackId, meta.trackKey);
  assert.deepEqual(challenge.rules, { ...settings, noFail: false });
  assert.equal(challenge.score, summary.score);
  const launch = launchConfig('local', { ...challenge.rules, challenge, trackId: challenge.trackId }, null, campaign);
  assert.equal(launch.venueId, 'garage');
  const attempt = play(campaign, { meta }, { ...launch, summary: { ...summary, score: 1234 } });
  assert.equal(attempt.targetScore, summary.score);
  assert.equal(attempt.mode, 'Challenge');
  assert.equal(attempt.ticket.score, 1234);
  assert.equal(campaign.getTotalStars(), 0);
  for (const input of ['E1-9000011-8000', 'E1-1000411-8000', 'E1-1000011-0', 'E1-1000011-1.2',
    'E1-1000099-123', 'E1-1000011-9999999999', 'E2-1000011-123', 'file:///tmp/track']) {
    assert.equal(readChallenge(input), null);
  }
});

test('Medium Full Mix preserves earlier bests without ranking against different charts', () => {
  const rules = { ...setup, difficulty: 'medium', instrument: 'full' };
  const old = { ...opener, ...rules, ...summary, score: 19000 };
  saved.set('encore_highscores_v2', JSON.stringify({ [JSON.stringify([opener.trackKey, rules])]: old }));
  const campaign = new CampaignManager();
  assert.equal(campaign.getHighScore(opener.trackKey, rules), null);
  const result = play(campaign, {}, rules);
  assert.equal(result.previousScore, null);
  assert.match(result.ticket.code, /^E2-/);
  assert.deepEqual(readChallenge(result.ticket.text).rules, rules);
  assert.equal(readChallenge(result.ticket.code.replace('E2-', 'E1-')), null);
  const loaded = new CampaignManager();
  assert.equal(loaded.getHighScore(opener.trackKey, rules).score, summary.score);
  assert.deepEqual(loaded.getHallOfFame().map(e => e.score), [19000, summary.score]);
});

test('local and Live tickets never include paths, cover data, captured media or playable codes', () => {
  const campaign = new CampaignManager();
  const local = {
    sourceType: 'local', trackKey: '/private/album/song.wav', artist: 'private artist',
    title: 'Rehearsal take', artwork: 'private cover', filePath: '/private/file', audio: 'private samples',
  };
  const ticket = play(campaign, { meta: local }).ticket;
  assert.equal(ticket.title, 'Local performance');
  assert.equal(ticketWithTitle(ticket, true).title, 'Rehearsal take');
  for (const title of ['file:///private/x', 'C:\\private', 'private%2Ffile', 'private.wav', 'private\nfile']) {
    const unsafe = play(campaign, { meta: { ...local, title } }).ticket;
    assert.equal(unsafe.optionalTitle, null);
    assert.doesNotMatch(JSON.stringify(ticketWithTitle(unsafe, true)), /private/);
  }
  const live = { ...local, sourceType: 'live', isNowPlaying: true, title: 'On Air' };
  for (const isNowPlaying of [true, false]) {
    const result = play(campaign, { type: 'live', meta: { ...live, isNowPlaying } }, { reason: 'stopped' });
    assert.equal(result.ticket.title, isNowPlaying ? 'On Air' : 'Live performance');
    assert.doesNotMatch(JSON.stringify(result.ticket), /private/);
    assert.equal(readChallenge(result.ticket.text), null);
  }
  assert.equal(ticket.code, null);
});

test('practice, failed songs, idle players and setup changes do not issue tickets or records', () => {
  const campaign = new CampaignManager();
  assert.ok(!play(campaign, { practice: true }).ticket);
  assert.ok(!play(campaign, {}, { reason: 'failed' }).ticket);
  assert.ok(!play(campaign, {}, { summary: { ...summary, perfect: 0, good: 0, great: 0 } }).ticket);
  const round = new SongRound({ type: 'local', meta: opener });
  round.markRulesChanged();
  const result = round.settle(campaign, { reason: 'completed', summary, ...setup });
  assert.ok(!result.extras.ticket && !result.extras.isNewRecord);
  assert.equal(campaign.getHallOfFame().length, 0);
});

test('Live records distinguish sync modes and require a song identity', () => {
  const campaign = new CampaignManager();
  const meta = { sourceType: 'live', trackKey: 'live::artist::title', isNowPlaying: true };
  const live = { type: 'live', meta };
  const exact = play(campaign, live, { reason: 'stopped', exactSync: true });
  const delay = play(campaign, live, { reason: 'stopped', exactSync: false });
  assert.ok(exact.isNewRecord && delay.isNewRecord);
  assert.match(exact.ticket.text, /Exact Sync/);
  assert.match(delay.ticket.text, /Zero Delay/);
  const unknown = play(campaign, { type: 'live', meta: { ...meta, isNowPlaying: false } }, { reason: 'stopped' });
  assert.ok(!unknown.isNewRecord && unknown.previousScore == null);
  assert.deepEqual(campaign.getHallOfFame().map(r => r.plays), [1, 1]);
});

test('v1 gear keeps milestone awards and equipped items, and fills missing slots with starters', () => {
  saved.set('encore_campaign_v1', JSON.stringify({
    cash: 700, ownedFretboards: ['gold', 'retired'], equippedFretboard: 'gold',
    ownedFlames: ['plasma'], equippedFlame: 'plasma', equippedGuitar: 'crimson_v',
    completedGigs: { show: { stars: 5 } }, ownedNoteGems: ['retired'],
  }));
  const campaign = new CampaignManager();
  assert.deepEqual(campaign.equippedGear, {
    guitar: 'sunburst', noteGem: 'classic', fretboardSkin: 'gold', flameTheme: 'plasma', hudTrim: 'gunmetal',
    stageRig: 'tweed', finaleKit: 'pyro', emblem: 'star', ticketFoil: 'classic', bandName: '',
  });
  assert.deepEqual(campaign.state.ownedFretboards, ['rosewood', 'gold']);
  assert.equal(campaign.buyOrEquipFretboard('maple').ok, true);
  assert.equal(campaign.buyOrEquipFlame('classic').ok, true);
  const loaded = new CampaignManager();
  assert.equal(loaded.state.cash, 350);
  assert.equal(loaded.getTotalStars(), 5);
  assert.equal(loaded.state.equippedFretboard, 'maple');
  assert.deepEqual(loaded.state.ownedFlames, ['classic', 'plasma']);
});

test('gear purchases are cosmetic, charged once and gated on earned stars plus cash', () => {
  const campaign = new CampaignManager();
  assert.deepEqual(GEAR_GUITARS.map(i => i.cost), [0, 600, 1400, 2800, 5000]);
  assert.deepEqual(GEAR_NOTE_GEMS.map(i => i.cost), [0, 450, 950, 1600, 2400]);
  assert.equal(campaign.buyOrEquipNoteGem('unknown').ok, false);
  assert.equal(campaign.buyOrEquipNoteGem('vinyl_45').ok, false);
  campaign.state.cash = 5000;
  campaign.state.totalStars = 25;
  assert.equal(campaign.buyOrEquipGuitar('overdrive_titanium').ok, false);
  assert.equal(campaign.state.cash, 5000);
  for (let i = 0; i < 5; i++) campaign.recordGigResult({ gigId: i, tier: 1 }, { ...summary, stars: 5 });
  assert.deepEqual(new CampaignManager().state.ownedGuitars, ['sunburst']);
  campaign.state.cash = 4999;
  assert.equal(campaign.buyOrEquipGuitar('overdrive_titanium').ok, false);
  assert.equal(campaign.state.equippedGuitar, 'sunburst');
  for (const [kind, { catalog, owned }] of Object.entries(GEAR)) {
    for (const item of catalog.slice(1)) {
      campaign.state.cash = item.cost;
      assert.equal(campaign.buyOrEquip(kind, item.id).ok, true);
      assert.equal(campaign.state.cash, 0);
      assert.equal(campaign.buyOrEquip(kind, catalog[0].id).ok, true);
      assert.equal(campaign.buyOrEquip(kind, item.id).ok, true);
      const loaded = new CampaignManager();
      assert.equal(loaded.state.cash, 0);
      assert.equal(loaded.equippedGear[kind], item.id);
      assert.equal(loaded.state[owned].filter(id => id === item.id).length, 1);
      assert.deepEqual(scoreRules({ ...setup, ...loaded.equippedGear }), scoreRules(setup));
    }
  }
});
