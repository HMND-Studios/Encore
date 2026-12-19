import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { AlbumArtwork, artworkRequest } from '../src/ui/AlbumArtwork.js';
import { durationLabel, tempoLabel } from '../src/ui/Setlist.js';

const local = { sourceType: 'local', id: 'local-example', filePath: '/never/sent' };
const song = { sourceType: 'apple_music', id: 'am-ABC123' };
const demo = { sourceType: 'demo', id: 'demo-opening' };
const jpeg = 'data:image/jpeg;base64,Y292ZXI=';
function image() {
  return {
    hidden: true,
    src: '',
    removeAttribute(name) { this[name] = ''; },
    async decode() {},
  };
}

test('cover requests send identities only and disambiguate live albums', () => {
  assert.deepEqual(artworkRequest(local), { trackId: local.id });
  assert.deepEqual(artworkRequest(song), { trackId: song.id });
  assert.equal(artworkRequest(demo), null);
  assert.equal(artworkRequest(null), null);
  const live = { trackKey: 'live::artist::song', app: 'Spotify', album: 'Live' };
  assert.deepEqual(artworkRequest({ ...live, position: 3 }), live);
  assert.notDeepEqual(artworkRequest({ ...live, album: 'Studio' }), live);
});

test('fast navigation loads one cover and shares its decoded result with Tour', async () => {
  const calls = [];
  const covers = new AlbumArtwork(async request => {
    calls.push(request);
    return { artwork: jpeg };
  });
  const row = image(), plate = image();
  covers.show(row, local);
  covers.show(row, song);
  covers.show(row, song);
  await sleep(130);
  assert.equal(row.hidden, false);
  await covers.show(plate, song);
  assert.equal(row.hidden, true);
  assert.equal(plate.src, jpeg);
  assert.equal(plate.hidden, false);
  assert.deepEqual(calls, [{trackId: song.id}]);
  covers.show(plate, demo);
  assert.equal(plate.hidden, true);
  assert.equal(plate.src, '');
});

test('a late cover cannot replace a new song or follow it onto the stage', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const covers = new AlbumArtwork(() => pending);
  const plate = image();
  covers.show(plate, local);
  await sleep(130);
  covers.show(plate, demo);
  resolve({artwork: jpeg});
  await sleep(0);
  assert.equal(plate.hidden, true);
  assert.equal(plate.src, '');
});

test('absent, invalid and failed covers all leave the steel panel visible', async () => {
  const loaders = [
    async () => null, async () => ({ artwork: 'https://invalid.example/cover' }),
    async () => ({ artwork: jpeg }), async () => { throw new Error('No access'); },
  ];
  await Promise.all(loaders.map(async load => {
    const plate = image();
    plate.decode = async () => { throw new Error('Failed to decode'); };
    new AlbumArtwork(load).show(plate, local);
    await sleep(125);
    assert.equal(plate.hidden, true);
    assert.equal(plate.src, '');
  }));
});

test('song labels omit unavailable measurements and keep timing readable', () => {
  assert.equal(durationLabel(59.9), '0:59');
  assert.equal(durationLabel(301.04), '5:01');
  assert.equal(tempoLabel(132.8), '133 BPM');
  assert.equal(durationLabel(null), '');
  assert.equal(tempoLabel(undefined), '');
});

test('reimport and permission changes let the selected cover refresh', async () => {
  const requests = [];
  const covers = new AlbumArtwork(async ({ trackId }) => {
    requests.push(trackId);
    return { artwork: requests.length === 3 ? '' : jpeg };
  });
  const plate = image();
  covers.show(plate, local);
  await sleep(125);
  covers.invalidateLocal();
  assert.equal(plate.hidden, true);
  covers.show(plate, local);
  await sleep(125);
  covers.show(plate, song);
  await sleep(125);
  assert.equal(plate.hidden, true);
  covers.retryMusic();
  covers.show(plate, song);
  await sleep(125);
  assert.equal(plate.hidden, false);
  assert.deepEqual(requests, [local.id, local.id, song.id, song.id]);
});
