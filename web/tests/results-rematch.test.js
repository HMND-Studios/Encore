import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { CampaignManager } from '../src/game/CampaignManager.js';
import { createTicket, readChallenge, setupLabel, ticketWithPace } from '../src/game/ConcertTicket.js';
import { sectionAccuracy, hitTiming, ghostPace, PaceRecorder } from '../src/game/ResultsBreakdown.js';
import { crc32, embedChallenge, extractChallenge, MAX_TICKET_BYTES } from '../src/game/TicketPNG.js';

const code = 'E1-1000011-8000';
const link = 'encore://challenge/';
const checkpoints = Array.from({ length: 15 }, (_, i) => (i + 1) ** 2 * 30);

test('section rows use chart boundaries, count chord frets and keep exact 95 and 85 percent tiers', () => {
  const sections = Array.from({ length: 5 }, (_, i) => ({ startTime: i, endTime: i + 1 }));
  const notes = [19, 17, 16].flatMap((hits, i) => Array.from({ length: 20 }, (_, j) => ({
    time: i, hit: j < hits, missed: j >= hits, offset: -.045,
  })));
  notes.push({ time: 3 });
  const rows = sectionAccuracy(sections, notes);
  assert.deepEqual(rows.map(r => [r.hits, r.total, r.accuracy, r.tier]), [
    [19, 20, 95, 'high'], [17, 20, 85, 'mid'], [16, 20, 80, 'low'], [0, 0, 0, 'low'],
  ]);
  assert.equal(rows[2].section, sections[2]);
  assert.deepEqual(sectionAccuracy([], notes), []);
  assert.deepEqual(sectionAccuracy(sections, []), []);
});

test('Practice keeps earlier sections selectable without counting skipped notes as hits', () => {
  const sections = [{ startTime: 0, endTime: 2 }, { startTime: 2, endTime: 5 }];
  const notes = [{ time: 1, hit: true }, { time: 2, hit: true, offset: 0 }, { time: 3, missed: true }];
  assert.deepEqual(sectionAccuracy(sections, notes, 2).map(row => [row.hits, row.total]), [[0, 0], [1, 2]]);
});

test('signed hit timing ignores non-hits and absent offsets, handles tails, odd and even medians', () => {
  const timed = offset => ({ hit: true, offset });
  const notes = [.2, -.008, -.2, 0].map(timed);
  const stats = hitTiming([...notes, { missed: true, offset: .1 }, timed(NaN), timed(undefined)]);
  assert.equal(stats.count, 4);
  assert.equal(stats.medianMs, -4);
  assert.equal(stats.meanMs, -2);
  assert.equal(stats.bins.length, 25);
  assert.deepEqual([stats.bins[0], stats.bins[12], stats.bins[24]], [1, 1, 1]);
  assert.equal(stats.bins.reduce((sum, n) => sum + n), 4);
  assert.deepEqual([stats.early, stats.onBeat, stats.late], [1, 2, 1]);
  assert.equal(hitTiming([timed(.012), ...notes]).medianMs, 0);
  assert.equal(hitTiming([]).medianMs, null);
  assert.equal(hitTiming([timed(0)]).count, 1);
  const border = hitTiming([timed(-.0461), timed(.046), timed(.0461)]);
  assert.equal(border.onBeat, 1);
  assert.equal(border.bins[12 + border.centerRadius + 1], 1);
});

test('estimated pace follows note density and chords, holds in silence and ends exactly at target', () => {
  const notes = [3, 3, 10, 10.1].map(time => ({ time }));
  const pace = ghostPace(notes, { score: 400 });
  assert.deepEqual([-5, 2.99, 3, 9, 9.89, 10, 10.05, 10.1, 80].map(pace), [0, 0, 200, 200, 250, 300, 350, 400, 400]);
  assert.equal(ghostPace([], { score: 42 })(60), 0);
  assert.equal(ghostPace([{ time: 3 }], { score: 42 })(3), 42);
  assert.equal(ghostPace(notes, { score: 0 })(10), 0);
  assert.equal(pace(9), 200); // A seek does not depend on previous queries.
});

test('recorded checkpoints land on identical resolved-note counts regardless of the display refresh rate', () => {
  const notes = Array.from({ length: 77 }, (_, time) => ({ time }));
  const pace = ghostPace(notes, { score: 8000, checkpoints });
  for (const [i, target] of checkpoints.entries()) assert.equal(pace(Math.ceil((i + 1) * notes.length / 16) - 1), target);
  for (const hz of [60, 120]) {
    let last = 0;
    for (let frame = 0; frame <= 76 * hz; frame++) {
      const next = pace(frame / hz);
      assert.ok(next >= last && next <= 8000);
      last = next;
    }
    assert.equal(last, 8000);
  }
});

test('recording advances only on judged notes and includes missed checkpoints and later bonuses', () => {
  const notes = Array.from({ length: 16 }, (_, time) => ({ time }));
  const recorder = new PaceRecorder(notes);
  recorder.record(0);
  notes[1].hit = true;
  recorder.record(100);
  assert.deepEqual(recorder.points, []);
  notes[0].missed = true;
  recorder.record(100);
  assert.deepEqual(recorder.points, [100, 100]);
  for (let i = 2; i < 16; i++) {
    notes[i].hit = true;
    recorder.record(i * 100);
  }
  assert.equal(recorder.points.length, 15);
  assert.equal(ghostPace(notes, { score: 1800, checkpoints: recorder.points })(15), 1800);
});

test('typed codes, old ticket text, and challenge links restore the same House rules', () => {
  for (const value of [code, 'E2-1130011-25']) {
    const challenge = readChallenge(value);
    assert.ok(challenge);
    assert.deepEqual(readChallenge(link + value.toLowerCase()), challenge);
    assert.deepEqual(readChallenge('ENCORE · Track\nBeat my score! Enter ' + value), challenge);
  }
  for (const invalid of ['https://challenge/' + code, 'encore://app/' + code, 'encore://a@challenge/' + code,
    link + code + '?x', link + code + '/', link + code + '#b', link + '%45' + code.slice(1), link + 'E1-1130011-50',
    link + 'E2-1000011-100', link + 'E1-1000411-100', link + code + '-P1.2', link + code + '-P' + checkpoints.toReversed().join('.'),
    link + code + '-P' + [...checkpoints.slice(1), 8001].join('.'), null]) {
    assert.equal(readChallenge(invalid), null, String(invalid));
  }
});

test('new links carry exact score checkpoints and leave the legacy short code at the end of copied text', () => {
  const { trackId, rules } = readChallenge(code);
  const ticket = createTicket({ sourceType: 'demo', trackKey: trackId, title: '/private/song.wav' },
    { score: 8000, stars: 4, accuracy: 92, maxStreak: 20 }, { eligible: true, venueId: 'garage', mode: 'Free Play', rules });
  const traced = ticketWithPace(ticket, checkpoints);
  assert.equal(traced.code, code);
  assert.ok(traced.text.endsWith(' ' + code));
  assert.ok(!traced.text.includes('private'));
  assert.deepEqual(readChallenge(traced.text), readChallenge(link + traced.challengeCode));
  assert.deepEqual(readChallenge(traced.text.replaceAll('\n', '')), readChallenge(traced.text));
  assert.deepEqual(readChallenge(traced.text).checkpoints, checkpoints);
  assert.equal(ticketWithPace(ticket, [1, 2]), ticket);
});

function pngChunk(name, payload) {
  const body = Buffer.concat([Buffer.from(name), payload]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(payload.length);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), chunk.length - 4);
  return chunk;
}

function ticketPNG(width = 1440) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(800, 4);
  header[8] = 8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.alloc(800 * (1 + width)))), pngChunk('IEND', Buffer.alloc(0))]);
}

test('PNG tEXt round trips only a validated code, with an independently known CRC', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  const original = ticketPNG();
  assert.equal(extractChallenge(original), null);
  for (const value of [code, 'E2-1130011-25', code + '-P' + checkpoints.join('.')]) {
    const png = embedChallenge(original, value);
    assert.equal(extractChallenge(png), value);
    assert.ok(Buffer.from(png).includes(Buffer.from('tEXtEncoreChallenge\0' + value)));
    assert.throws(() => embedChallenge(png, value));
    if (value === code) assert.equal(Buffer.from(png).readUInt32BE(png.length - 16), 0x32dc313c);
    png[png.length - 13] ^= 1;
    assert.equal(extractChallenge(png), null);
  }
  for (const invalid of ['file:///music/' + code, '/private/path ' + code, link + code, 'E2-1000011-25']) {
    assert.throws(() => embedChallenge(original, invalid));
  }
});

test('PNG extraction rejects bad dimensions, oversized files, malformed lengths, duplicate or invalid chunks', () => {
  const png = embedChallenge(ticketPNG(), code);
  assert.throws(() => embedChallenge(ticketPNG(1439), code));
  for (const bytes of [new Uint8Array(MAX_TICKET_BYTES + 1), png.slice(1), png.slice(0, -1), png.slice().fill(255, 8, 12)]) {
    assert.equal(extractChallenge(bytes), null);
  }
  const duplicate = pngChunk('tEXt', Buffer.from('EncoreChallenge\0' + code));
  const invalid = pngChunk('tEXt', Buffer.from('EncoreChallenge\0' + link + code));
  for (const [data, chunk] of [[png, duplicate], [ticketPNG(), invalid]]) {
    assert.equal(extractChallenge(Buffer.concat([data.slice(0, -12), chunk, data.slice(-12)])), null);
  }
});

test('recent rivals survive reload, cap at twelve, keep the best win and leave old Tour saves intact', () => {
  const saved = new Map([['encore_campaign_v1', JSON.stringify({ cash: 575 })]]);
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
  });
  const campaign = new CampaignManager();
  assert.deepEqual(campaign.state.rivalHistory, []);
  const rival = readChallenge(code);
  const label = setupLabel(rival.rules);
  for (let score = 7999; score <= 8012; score++) campaign.recordRival(readChallenge('E1-1000011-' + score), label);
  assert.equal(campaign.state.rivalHistory.length, 12);
  assert.equal(campaign.state.rivalHistory.at(-1).targetScore, 8001);
  campaign.recordRival(rival, label, 8000);
  assert.equal(campaign.state.rivalHistory[0].won, false);
  campaign.recordRival(rival, label, 8400);
  campaign.recordRival(rival, label);
  campaign.recordRival(rival, label, 7200);
  const { state } = new CampaignManager();
  assert.equal(state.cash, 575);
  assert.equal(state.rivalHistory.length, 12);
  assert.equal(state.rivalHistory.filter(row => row.code === code).length, 1);
  const [best] = state.rivalHistory;
  assert.ok(best.lastPlayedAt > 0);
  assert.deepEqual(best, { code, trackId: rival.trackId, title: rival.title, setupLabel: label, bestScore: 8400,
    targetScore: 8000, won: true, lastPlayedAt: best.lastPlayedAt });
});
