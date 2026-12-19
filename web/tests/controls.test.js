import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { GameMenus } from '../src/ui/Menus.js';
import { DEFAULT_BINDINGS, INPUT_PRESETS, InputManager, matchesPreset, RESTART_HOLD_MS } from '../src/game/InputManager.js';
import { CampaignManager, TOUR_LEVELS, tourDifficulty } from '../src/game/CampaignManager.js';
import { fullSongConfig, launchConfig } from '../src/game/SessionTransport.js';
import { SongRound } from '../src/game/SongRound.js';
import { RhythmEngine } from '../src/game/RhythmEngine.js';
import { masteryRate, stepPracticeRate } from '../src/game/Sections.js';

const saved = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value),
} });
beforeEach(() => saved.clear());

function press(input, code, extra = {}) {
  let consumed = false;
  input._onKeyDown({ code, timeStamp: 10, preventDefault() { consumed = true; }, stopPropagation() {}, ...extra });
  return consumed;
}

function pad(input, button, pressed = true, deviceId = 'pad') {
  input.handleNativeControllerEvent({ type: 'button', deviceId, button, pressed });
}

const song = { id: 'demo-midnight-alley', sourceType: 'demo', title: 'Opener', recommendedTier: 1 };
function hub() {
  const campaign = new CampaignManager();
  const events = [];
  const menus = Object.assign(Object.create(GameMenus.prototype), {
    campaign, tourVenues: campaign.buildTourVenues([song]), selectedVenueId: 'garage',
    activeTab: 'tour', activeLibrarySource: 'local', activeGearSubtab: 'guitar',
    tourLevels: new Map(), settings: { difficulty: 'medium' },
    tickets: {}, isSettingsOpen: () => false, clearError() {}, _syncRigDisplays() {},
    switchTab(tab) { this.activeTab = tab; },
    _selectVenue(venue) { this.selectedVenueId = venue.id; },
    _selectGig(gig) { this.selectedGigId = gig.gigId; },
    _cycleTrack: dir => events.push(['song', dir]),
    sources: { cycle: dir => events.push(['source', dir]) },
    switchLibrarySource(src) { this.activeLibrarySource = src; },
    _switchGearSubtab(sub) { this.activeGearSubtab = sub; },
    root: {
      querySelector: selector => ({ focus: () => events.push(['focus', selector]), offsetWidth: 1 }),
      querySelectorAll: () => ['guitar', 'noteGem', 'venues'].map(sub => ({ dataset: { sub } })),
    },
    callbacks: { onStartCampaignGig: (gig, settings) => events.push([gig.title, settings.practice, settings.difficulty]) },
  });
  menus.selectedGigId = menus._getSelectedGig().gigId;
  return { menus, events, input: new InputManager({ onMenuKeyDown: code => menus.handleHubKey(code) }) };
}

test('Hub keys share controller navigation, respect locked venues and practice only playable gigs', () => {
  const { menus, events, input } = hub();
  press(input, 'ArrowRight');
  assert.equal(menus.selectedVenueId, 'garage');
  press(input, 'ArrowDown');
  assert.ok(menus._getSelectedGig().isLiveContract);
  press(input, 'KeyP');
  assert.deepEqual(events, []);
  press(input, 'ArrowUp');
  menus.cycleTourDifficulty();
  menus.cycleTourDifficulty();
  press(input, 'KeyP');
  assert.deepEqual(events, [['Opener', true, 'hard']]);
  assert.equal(menus.settings.difficulty, 'medium');
  menus.tourVenues[1].unlocked = true;
  press(input, 'ArrowLeft');
  assert.equal(menus.selectedVenueId, 'club');
  assert.equal(menus.tourSetup().difficulty, 'medium');
  press(input, 'ArrowRight');
  assert.equal(menus.tourSetup().difficulty, 'hard');
  press(input, 'Digit2');
  assert.equal(menus.activeTab, 'library');
  press(input, 'ArrowDown');
  press(input, 'Slash');
  press(input, 'ArrowRight');
  assert.equal(menus.activeLibrarySource, 'apple_music');
  press(input, 'KeyP');
  press(input, 'Slash');
  press(input, 'Digit3');
  press(input, 'KeyP');
  press(input, 'ArrowUp');
  press(input, 'Digit4');
  press(input, 'ArrowLeft');
  assert.equal(menus.activeGearSubtab, 'venues');
  press(input, 'Digit1');
  assert.equal(menus.activeTab, 'tour');
  assert.deepEqual(events.slice(1), [['song', 1], ['focus', '#localSearchInput'], ['focus', '#amSearchInput'], ['source', -1]]);
  assert.ok(input.fretsPressed.every(value => !value));
});

test('typing, composition, modal focus and Command-comma never fall through to Hub navigation', () => {
  const { menus, input, events } = hub();
  input.callbacks.onSettings = () => events.push('settings');
  for (const target of [{ tagName: 'INPUT' }, { tagName: 'SELECT' }, { tagName: 'TEXTAREA' }, { isContentEditable: true }]) {
    for (const code of ['KeyP', 'Digit2', 'Slash', 'ArrowDown', 'Enter']) {
      assert.equal(press(input, code, { target }), false);
    }
  }
  assert.equal(press(input, 'Digit4', { isComposing: true }), false);
  assert.equal(press(input, 'KeyP', { metaKey: true }), false);
  assert.equal(press(input, 'Comma', { metaKey: true }), true);
  menus.isSettingsOpen = () => true;
  press(input, 'KeyP');
  assert.deepEqual(events, ['settings']);
  assert.equal(menus.activeTab, 'tour');
  assert.equal(menus._getSelectedGig().track.id, song.id);
});

test('quick restart requires one uninterrupted hold by the same device and cancels on blur, pause or disconnect', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events = [];
  const input = new InputManager({
    performanceMode: () => 'ranked', onRestartProgress: ms => events.push(ms), onQuickRestart: () => events.push('restart'),
  });
  press(input, 'KeyR');
  t.mock.timers.tick(RESTART_HOLD_MS - 1);
  input._onKeyUp({ code: 'KeyR' });
  t.mock.timers.tick(1000);
  assert.deepEqual(events, [RESTART_HOLD_MS, 0]);
  for (const cancel of [() => input._onWindowBlur(), () => input.clearInputs()]) {
    press(input, 'KeyR');
    cancel();
    t.mock.timers.tick(500);
  }
  pad(input, 'Options');
  input.handleNativeControllerEvent({ type: 'disconnected', deviceId: 'pad' });
  t.mock.timers.tick(500);
  assert.ok(!events.includes('restart'));
  pad(input, 'Options');
  pad(input, 'Options', false, 'another');
  t.mock.timers.tick(RESTART_HOLD_MS);
  t.mock.timers.tick(2000);
  assert.equal(events.filter(e => e === 'restart').length, 1);
  press(input, 'KeyR');
  press(input, 'KeyR', { repeat: true });
  t.mock.timers.tick(RESTART_HOLD_MS);
  assert.equal(events.filter(e => e === 'restart').length, 2);
});

test('Practice shortcuts cover speed, selection, loop and restart on keyboard and pad', () => {
  const commands = [];
  const input = new InputManager({ performanceMode: () => 'practice', onPracticeCommand: command => commands.push(command) });
  for (const code of ['BracketLeft', 'BracketRight', 'Comma', 'Period', 'KeyL', 'KeyR', 'KeyU']) press(input, code);
  for (const code of ['DPadLeft', 'DPadRight', 'DPadUp', 'DPadDown', 'R3', 'Options', 'L3']) pad(input, code);
  const expected = ['slower', 'faster', 'previous', 'next', 'loop', 'restart', 'stepUp'];
  assert.deepEqual(commands, [...expected, ...expected]);
  assert.equal(input.restartHold, undefined);
  assert.equal(stepPracticeRate(.5, -1), .5);
  assert.equal(stepPracticeRate(1.15, 1), 1.15);
  assert.equal(stepPracticeRate(1, 1), 1.15);
  assert.equal(stepPracticeRate(.85, -1), .7);
});

test('custom frets, strum and Star Power stay playable even on shortcut keys', async () => {
  const events = [];
  const input = new InputManager({
    performanceMode: () => 'practice', onPracticeCommand: command => events.push(command),
    onFretChange: (lane, down) => events.push([lane, down]), onStrum: () => events.push('strum'),
    onStarPower: () => events.push('power'),
  });
  input.applyPreset('keyboard', INPUT_PRESETS.keyboard[2]);
  press(input, 'KeyL');
  input._onKeyUp({ code: 'KeyL' });
  const remap = input.startRemapCapture('keyboard', 'lane', 2);
  press(input, 'KeyR');
  assert.equal(await remap, 'KeyR');
  press(input, 'KeyR');
  input.callbacks.performanceMode = () => 'ranked';
  press(input, 'KeyR');
  assert.ok(!input.restartHold);
  input.applyPreset('gamepad', INPUT_PRESETS.gamepad[2]);
  input.callbacks.performanceMode = () => 'practice';
  pad(input, 'DPadDown');
  pad(input, 'LeftStickUp');
  const star = input.startRemapCapture('gamepad', 'starPower');
  pad(input, 'Options');
  assert.equal(await star, 'Options');
  pad(input, 'Options');
  input.callbacks.performanceMode = () => 'ranked';
  pad(input, 'Options');
  assert.ok(!input.restartHold);
  assert.deepEqual(events, [[4, true], [4, false], [2, true], [2, false], 'strum', 'previous', 'power', 'power']);
});

test('all seven presets switch hints immediately, release inputs, persist, and reject conflicts', async () => {
  const input = new InputManager();
  const expected = {
    keyboard: ['A S D F G', 'A S D J K', 'D F J K L', '1 2 3 4 5'],
    gamepad: ['L2 L1 R1 R2 A', 'L2 L1 R1 R2 X', 'A B Y X L1'],
  };
  for (const device of ['keyboard', 'gamepad']) {
    const other = device === 'keyboard' ? 'gamepad' : 'keyboard';
    const unchanged = structuredClone(input.bindings[other]);
    for (const [index, preset] of INPUT_PRESETS[device].entries()) {
      press(input, 'KeyW');
      pad(input, input.bindings.gamepad.lanes[0][0]);
      const capture = input.startRemapCapture(device, 'lane', 0);
      const bindings = input.applyPreset(device, preset);
      assert.equal(await capture, null);
      assert.ok(input.fretsPressed.every(value => !value));
      assert.equal(input.whammyAmount, 0);
      assert.equal(input.getLaneHintLabels().join(' '), expected[device][index]);
      const codes = Object.values(bindings[device]).flat(2);
      assert.equal(codes.length, new Set(codes).size);
      assert.deepEqual(bindings[other], unchanged);
      assert.deepEqual(new InputManager().bindings, bindings);
      const conflict = input.startRemapCapture(device, 'strum');
      input._applyRemap(device, bindings[device].lanes[0][0]);
      assert.equal(await conflict, false);
      assert.ok(matchesPreset(device, bindings[device], preset));
    }
  }
  assert.deepEqual(input.resetBindings(), DEFAULT_BINDINGS);
});

test('upgrading stock controller aliases frees Options and D-pad but preserves explicit remaps', () => {
  const input = new InputManager();
  input.bindings.gamepad.strum = ['DPadUp', 'DPadDown', 'LeftStickUp', 'LeftStickDown', 'X'];
  input.bindings.gamepad.starPower = ['Options', 'Y', 'B', 'L3'];
  input.saveBindings();
  assert.deepEqual(new InputManager().bindings.gamepad, DEFAULT_BINDINGS.gamepad);
  input.bindings.gamepad.strum = ['DPadUp'];
  input.bindings.gamepad.starPower = ['Options'];
  input.saveBindings();
  assert.deepEqual(new InputManager().bindings, input.bindings);
});

test('Step-Up uses the weighted accuracy of this pass only, counting every fret in the selected section', () => {
  const engine = new RhythmEngine();
  engine.configure({ isPracticeMode: true, difficulty: 'expert' });
  engine.loadChart({ notes: Array.from({ length: 12 }, (_, i) => ({ lane: 0, time: i + 1 })) });
  const section = { startTime: 2, endTime: 12 };
  function pass(count, delay) {
    engine.resetNotesFrom(2, false, 1);
    for (let i = 0; i < count; i++) {
      engine.queueInput(2 + i + delay, 'fret', 0, true);
      engine.queueInput(2.2 + i + delay, 'fret', 0, false);
    }
    engine.update(12);
    return engine.practiceAccuracy(section);
  }
  assert.equal(pass(9, 0), 90);
  assert.equal(pass(10, .05), 88);
  assert.equal(pass(10, 0), 100);
  assert.equal(pass(0, 0), 0);
  assert.equal(engine.practiceAccuracy({ startTime: 15, endTime: 16 }), null);
  assert.equal(masteryRate(.5, null, true, true), .5);
  assert.equal(masteryRate(.5, 89.9, true, true), .5);
  assert.equal(masteryRate(.5, 100, false, true), .5);
  assert.equal(masteryRate(.7, 100, true, false), .7);
  for (const [from, to] of [[.5, .7], [Math.fround(.7), .85], [Math.fround(.85), 1], [1, 1], [1.15, 1.15]]) {
    assert.equal(masteryRate(from, 90, true, true), to);
  }
});

test('every Tour tier clamps to its floor and preserves higher selections through restart', () => {
  const campaign = new CampaignManager();
  campaign.state.completedGigs = { a: { stars: 5 }, b: { stars: 5 }, c: { stars: 5 } };
  for (const venue of campaign.buildTourVenues([song])) {
    for (const gig of venue.gigs) {
      for (const difficulty of [...TOUR_LEVELS, 'unknown']) {
        const min = TOUR_LEVELS.indexOf(venue.recommendedDiff);
        const expected = Math.max(min, TOUR_LEVELS.indexOf(difficulty));
        const type = gig.isLiveContract ? 'live' : 'local';
        const launch = launchConfig(type, { difficulty, sourceId: 'music' }, gig, campaign);
        assert.equal(launch.difficulty, TOUR_LEVELS[expected]);
        assert.equal(launchConfig(type, launch, gig, campaign).difficulty, launch.difficulty);
        assert.equal(tourDifficulty(gig, difficulty).cashPct, (expected - min) * 15);
        assert.equal(launch.modifier, venue.bossModifier);
      }
    }
  }
});

test('Play Full Song restores ranked rules, removes rehearsal and earns 15% per higher tier exactly once', () => {
  const campaign = new CampaignManager();
  const gig = campaign.buildTourVenues([song])[0].gigs[0];
  const params = { practice: true, rehearsal: true, practiceSection: { id: 'solo' }, practiceLoopOn: true,
    difficulty: 'expert', dynamicIntensity: true, trackId: song.id, modifier: 'mirror', instrument: 'bass' };
  const practice = launchConfig('local', params, gig, campaign);
  assert.equal(practice.modifier, 'none');
  assert.equal(practice.playbackRate, .7);
  assert.equal(practice.dynamicIntensity, false);
  const ranked = launchConfig('local', fullSongConfig(launchConfig('local', practice, gig, campaign)), gig, campaign);
  assert.equal(ranked.practice, false);
  assert.equal(ranked.isPracticeMode, false);
  assert.equal(ranked.playbackRate, 1);
  assert.equal(ranked.modifier, 'mirror');
  assert.equal(ranked.dynamicIntensity, true);
  assert.equal(ranked.trackId, song.id);
  assert.equal(ranked.instrument, 'bass');
  assert.ok(!ranked.practiceSection && !ranked.rehearsal && !ranked.practiceLoopOn);
  const round = (config) => new SongRound({ type: 'local', gig, practice: config.practice, meta: { trackKey: song.id } });
  const summary = { score: 5000, perfect: 10, great: 0, good: 0, stars: 3, accuracy: 100, maxStreak: 10 };
  const result = { reason: 'completed', difficulty: ranked.difficulty, summary };
  assert.equal(round(practice).settle(campaign, result).extras.cashEarned, 0);
  assert.equal(campaign.state.cash, 0);
  const full = round(ranked);
  const earned = full.settle(campaign, result).extras;
  assert.equal(earned.cashPct, 45);
  assert.equal(earned.cashEarned, Math.round((185 + 3 * 135) * 1.45));
  full.settle(campaign, result);
  assert.equal(campaign.state.cash, earned.cashEarned);
  assert.equal(campaign.recordGigResult(gig, summary, 'easy').cashEarned, 185 + 3 * 45);
  assert.equal(new CampaignManager().state.completedGigs[gig.gigId].mastery, 'expert');
  assert.equal(campaign.getTotalStars(), 3);
  const boss = campaign.buildTourVenues([song])[1].gigs[0];
  assert.equal(campaign.recordGigResult(boss, summary, 'easy').cashEarned, 0);
  assert.equal(campaign.recordGigResult(boss, summary, 'hard').cashEarned, Math.round((250 + 405 + 150) * 1.15));
});
