// This file is evaluated as an async function in an ephemeral WKWebView.
const game = window.game;
const assert = (condition, msg) => { if (!condition) throw new Error(msg); };
assert(game && window.__onNativeTelemetry, 'The game did not initialize');
const { menus, arena, campaign, rhythm } = game;
const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sources = [
  { name: 'All Mac System Audio', id: 'system', isSystemWide: true },
  { name: 'Music', id: 'app:com.apple.Music', bundleId: 'com.apple.Music', isPlayingAudio: true },
];
const spotify = { name: 'Spotify', id: 'app:com.spotify.client', bundleId: 'com.spotify.client', isPlayingAudio: true };
const idle = { name: 'Safari', id: 'app:com.apple.Safari', bundleId: 'com.apple.Safari' };
const onAir = { app: 'Apple Music', sourceId: sources[1].id, album: 'Radio Sessions', isPlaying: true,
  title: 'After Midnight', artist: 'Neon Club', trackKey: 'live::neon club::after midnight' };
const otherSong = { ...onAir, title: 'Last Lights', album: '', trackKey: 'live::neon club::last lights' };
const tracks = charts.map(c => c.track);
game.audio.setVolume(0);
menus.calibration.options.volume = () => 0; // Mute the fallback context independently of the settings display.
game.audio.setVolume = () => {}; // Keep the review silent across settings changes.
let challengeText;
const calls = [];
const feedback = [];
const focusChanges = [];
game.bridge.fire = (action, payload) => {
  if (action === 'controllerFeedback') feedback.push(payload.state);
  if (action === 'updateLiveSettings') focusChanges.push(payload.instrument);
};
game.bridge.call = async (action, payload) => {
  calls.push(action);
  if (action === 'previewNowPlaying') {
    if (payload.sourceId === spotify.id) return { ...otherSong, sourceId: spotify.id, app: 'Spotify' };
    return payload.sourceId === onAir.sourceId ? onAir : null;
  }
  if (action === 'concertTicket') {
    if (payload.action === 'copy') window.printedTicket = payload;
    if (payload.action === 'text') challengeText = payload.text;
    return { ok: true };
  }
  if (action === 'trackArtwork') {
    const known = payload.trackId === 'local-fixture' || payload.trackId === 'am-ACDC'
      || (payload.app === 'Apple Music' && payload.album === 'Radio Sessions');
    return { artwork: known ? fixtureCover : '' };
  }
  if (action === 'startLocalTrack') {
    if (payload.trackId === craftChart.track.id) {
      assert(payload.localCountIn, 'Count-in preference missing');
      return craftChart;
    }
    if (payload.trackId === hardOpener.track.id && payload.difficulty === 'hard') return hardOpener;
    if (payload.trackId === mediumMix.track.id && payload.instrument === 'full' &&
        payload.difficulty === 'medium') return mediumMix;
    return charts.find(c => c.track.id === payload.trackId);
  }
  return { ok: true, sourceId: payload?.sourceId };
};
menus.setTracks(tracks);
menus.setControllers([]);
menus.setAudioApps(sources);
menus.setPermissionStatus({ appleMusicAutomation: 'notDetermined' });
const inside = (selector, parent) => {
  const rect = $(selector).getBoundingClientRect();
  const bounds = $(parent).getBoundingClientRect();
  assert(rect.width > 0 && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1 &&
    rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1, selector + ' clipped in ' + parent);
};
const play = async (index, practice = false) => {
  const venue = menus.tourVenues[index];
  const chart = charts[index];
  await game.startLocalTrack({
    ...menus.settings, trackId: chart.track.id, venueId: venue.id,
    difficulty: chart.difficulty, practice,
  });
  assert(game.mode === 'playing', 'Launch failed ' + $('#menuErrorText').textContent);
  game.clock.reset(4, 0);
};
const finishOpener = ({ leaveGap = false, delay = 0 } = {}) => {
  const duration = charts[0].track.duration;
  for (const n of rhythm.notes) {
    if (leaveGap && n.time > 21 && n.time < 25) continue;
    rhythm.queueInput(n.time + delay, 'fret', n.lane, true);
    rhythm.queueInput(n.time + delay + 0.06, 'fret', n.lane, false);
  }
  rhythm.update(duration);
  game.telemetry.songTime = duration;
  game._finishSession('completed');
};
const checkHints = () => {
  assert(game._playFrame?.bpm === game.telemetry.bpm && Number($('#hudBpmVal').textContent) === game.telemetry.bpm, 'Stale song frame');
  assert(arena.highway.buttons.filter(({ base }) => base.visible).length === rhythm.laneCount, '3D fret count differs from chart');
  const hints = all('.lane-hint:not(.disabled)');
  const xs = arena.getLanePositions();
  assert(hints.length === rhythm.laneCount && xs.length === hints.length, 'Unexpected lane count');
  const error = Math.max(...hints.map((hint, i) => {
    const r = hint.getBoundingClientRect();
    return Math.abs(r.left + r.width / 2 - xs[i]);
  }));
  assert(error <= 8, 'Hint drift ' + error);
  return 'Max hint error ' + error.toFixed(2) + ' px';
};

async function benchmark() {
  const renderer = arena.renderer;
  const info = renderer.info;
  const previous = info.autoReset;
  const original = game._renderStep;
  const gaps = [], renderTimes = [];
  const start = performance.now();
  let last, peakTriangles = 0, peakCalls = 0;
  info.autoReset = false;
  game.clock.reset(6, 1);
  game.telemetry.energy = 0.8;
  game._renderStep = function(now, dt) {
    const seconds = (now - start) / 1000;
    this.telemetry.beatPhase = (seconds * this.telemetry.bpm / 60) % 1;
    this.telemetry.songTime = 6 + seconds;
    if (seconds >= 3 && !this.rhythm.starPowerActive) {
      this.rhythm.starPowerCharge = 1;
      this.rhythm.onStarPowerTrigger();
    }
    info.reset();
    const frameStart = performance.now();
    original.call(this, now, dt);
    const cpuMs = performance.now() - frameStart;
    if (seconds < 1 || seconds > 9) return;
    if (last) gaps.push(now - last);
    renderTimes.push(cpuMs);
    last = now;
    peakTriangles = Math.max(peakTriangles, info.render.triangles);
    peakCalls = Math.max(peakCalls, info.render.calls);
  };
  try {
    await sleep(9150);
  } finally {
    game._renderStep = original;
    info.autoReset = previous;
  }
  gaps.sort((a, b) => a - b);
  assert(gaps.length > 30 && peakTriangles > 0, 'No active gameplay frames');
  renderTimes.sort((a, b) => a - b);
  const p95SubmitMs = renderTimes[Math.floor(renderTimes.length * 0.95)];
  const percentile = p => gaps[Math.floor(p * gaps.length)].toFixed(2);
  const fps = 1000 * gaps.length / gaps.reduce((a, b) => a + b, 0);
  return JSON.stringify({ fps: fps.toFixed(2), p95ms: percentile(.95), p99ms: percentile(.99), peakTriangles, peakCalls, p95SubmitMs, detail: arena.detailLevel });
}

// An obscured WebKit window may defer its next animation frame indefinitely.
// Present the requested audio position before checking a fixed-time capture.
function drawAt(time) {
  game.clock.reset(time, 0);
  game._renderStep(performance.now(), 0);
}

// Replay actual House notes through the input queue, with a frozen audio clock
// for screenshots. Cross the two accessibility switches independently.
async function checkHud(step) {
  const small = step.startsWith('small-');
  const tap = (n, delta = 0) => {
    rhythm.queueInput(n.time + delta, 'fret', n.lane, true);
    rhythm.queueInput(n.time + delta + .03, 'fret', n.lane, false);
  };
  if (step.endsWith('-solo')) {
    await game.returnToMenu();
    Object.assign(menus.settings, { plainButtons: small, reducedMotion: false, dimStage: false, graphicsQuality: 'balanced' });
    game._applySettings(menus.settings);
    await game.startLocalTrack({ ...menus.settings, trackId: tracks[4].id, difficulty: 'expert', venueId: 'garage' });
    assert(game.mode === 'playing', 'HUD launch failed');
    arena.setVenue(small ? 'garage' : 'arena');
    const solo = rhythm.sections.find(s => /solo/i.test(s.name));
    const part = rhythm.notes.filter(n => n.time >= solo.startTime && n.time < solo.endTime);
    const target = part[Math.floor(part.length * .72)];
    const index = rhythm.notes.indexOf(target);
    for (const n of rhythm.notes.slice(0, index - 3)) tap(n);
    drawAt(rhythm.notes[index - 4].time);
    await sleep(2000);
    for (const [i, delta] of [small ? .045 : -.045, .015, -.012, small ? -.05 : .05].entries()) {
      tap(rhythm.notes[index - 3 + i], delta);
    }
    drawAt(target.time + .055);
    // WebKit can suspend CSS transitions behind another window. Finish the
    // reveal for the capture, keeping the real hit and its pip lifetime.
    for (const animation of $('#hudJudgment').getAnimations()) animation.finish();
    assert($('#hudMultDial.full-combo') && all('.streak-lights .lit').length === 10, 'Missing FC or streak');
    assert($('#hudSectionName').textContent === 'GUITAR SOLO · ' + Math.floor((part.indexOf(target) + 1) * 100 / part.length) + '%', 'Wrong solo progress');
    assert($('#hudJudgment small').textContent === (small ? 'EARLY' : 'LATE'), 'Wrong timing direction');
    assert($('.timing-scale .early') && $('.timing-scale .late'), 'Missing signed pips');
    assert(!!$('.lane-hint[data-mark]') !== small, 'Plain buttons not independent');
    assert($('#hudReady kbd').textContent === game.input.getActionHint('starPower'), 'Wrong Star Power binding');
    assert($('#hudMarkers b') && all('#hudMarkers i').length >= 4, 'Missing timeline marks');
    for (const id of ['#hudSection', '#hudReady', '#hudTiming', '#hudStars', '#hudMultDial']) inside(id, '#hudLayer');
    const rect = selector => $(selector).getBoundingClientRect();
    assert(rect('.hud-track-plate').right < rect('#hudSection').left, 'Section obscures track');
    assert($('#hudTrackTitle').scrollWidth <= $('#hudTrackTitle').clientWidth, 'House title clipped');
    inside('.hud-track-sub', '.hud-track-plate');
    assert(rect('#hudReady').left > rect('.hud-left-cluster').right, 'Ready key overlaps meter');
    assert(rect('.lane-hint').bottom < rect('#hudTiming').top, 'Timing bar overlaps hints');
    return checkHints();
  } else if (step.endsWith('-bonus')) {
    const end = rhythm.sections.find(s => /solo/i.test(s.name)).endTime;
    for (const n of rhythm.notes) if (!n.hit && n.time <= end) tap(n);
    drawAt(end + .001);
    assert($('#hudSoloFinish').textContent.startsWith('SOLO BONUS +'), 'No solo payout');
  } else if (step.endsWith('-danger')) {
    await sleep(1900);
    drawAt(rhythm.songTime + 3.5);
    assert($('.hud-danger').getAnimations().length, 'Missing low Rock pulse');
    Object.assign(menus.settings, { reducedMotion: true, dimStage: true });
    game._applySettings(menus.settings);
    drawAt(rhythm.songTime);
    assert($('#hudLayer.danger') && !$('#hudMultDial.full-combo'), 'Misses did not break FC and warn');
    assert(!$('.hud-danger').getAnimations().length && arena.highway.reducedMotion, 'Moving danger cue');
    return checkHints();
  } else if (step === 'hud-gold') {
    await game.returnToMenu();
    Object.assign(menus.settings, { reducedMotion: false, dimStage: false });
    game._applySettings(menus.settings);
    await game.startLocalTrack({ ...menus.settings, trackId: tracks[4].id, difficulty: 'expert', venueId: 'garage' });
    for (const n of rhythm.notes) tap(n);
    drawAt(charts[4].track.duration);
    assert(!$('#hudSoloFinish').textContent, 'Skipped solo banner survived end of chart');
    assert($('#hudStars.gold') && $('#hudMultDial.full-combo'), 'Missing gold and FC');
  } else if (step === 'hud-results') {
    game._finishSession('completed');
    // Verify the steady Gold Stars treatment without waiting for a camera fade.
    game._applySettings({ ...menus.settings, reducedMotion: true });
    await sleep(300);
    assert(getComputedStyle($('#resultsOverlay')).opacity === '1', 'Results still fading in');
    assert(all('#resultsStars.gold .earned').length === 5 && $('#resultsRewards').textContent.includes('Full Combo'), 'Results lost gold');
  }
}

async function checkControls(step) {
  const key = (code, metaKey = false, target = window) => {
    for (const type of ['keydown', 'keyup']) target.dispatchEvent(new KeyboardEvent(type, { code, metaKey, bubbles: true }));
  };
  const pad = button => {
    for (const pressed of [true, false]) game.input.handleNativeControllerEvent({ type: 'button', button, pressed });
  };
  if (step.endsWith('-tour')) {
    await game.returnToMenu();
    game.input.resetBindings();
    Object.assign(menus.settings, { playStyle: 'tap', reducedMotion: false, dimStage: false, graphicsQuality: 'balanced' });
    game._applySettings(menus.settings);
    key('Digit2');
    menus.switchLibrarySource('local');
    key('Slash');
    assert(document.activeElement === $('#localSearchInput'), 'Search focus lost');
    for (const code of ['KeyP', 'Digit4', 'ArrowRight']) key(code, false, document.activeElement);
    assert(game.mode === 'menu' && menus.activeTab === 'library' && menus.activeLibrarySource === 'local', 'Search consumed a shortcut');
    key('Escape', false, document.activeElement);
    assert(document.activeElement !== $('#localSearchInput'), 'Search kept focus on Escape');
    key('Digit1');
    menus._selectVenue(menus.tourVenues[0]);
    key('ArrowDown');
    key('KeyP');
    assert(game.mode === 'menu' && menus._getSelectedGig().isLiveContract, 'Live contract launched from Practice');
    key('ArrowUp');
    menus.tourLevels.clear();
    $('#stepDiffBtn').click();
    $('#stepDiffBtn').click();
    assert($('#stepDiffVal').textContent === 'Hard' && $('#stepDiffMin').textContent.includes('+30%'), 'Wrong Tour step');
    inside('#stepDiffMin', '#stepDiffBtn');
    await sleep(650);
    assert(game._previewLanes === 5, 'Tour preview lane count');
  } else if (step.endsWith('-presets')) {
    key('Comma', true);
    await sleep(50);
    $('#tab-controls').click();
    $('[data-preset="1"]').click();
    assert($('#key-lane-3').textContent === 'J' && $('#key-lane-4').textContent === 'K', 'Preset hints stale');
    for (const id of ['#inputPresets', '#resetBindingsBtn', '#closeSettingsBtn']) inside(id, '.settings-panel');
    assert($('.settings-panel').scrollHeight <= $('.settings-panel').clientHeight + 1, 'Controls overflow');
  } else if (step.endsWith('-gamepad')) {
    $('[data-device=gamepad]').click();
    $('[data-preset="1"]').click();
    assert($('#key-lane-4').textContent === 'X' && $('#key-strum').textContent === 'A', 'Face preset conflict');
    inside('#inputPresets', '.settings-panel');
  } else if (step.endsWith('-club')) {
    finishOpener();
    assert($('#resultsRewards').textContent.includes('+30%'), 'Above-minimum Tour Cash missing');
    await game.returnToMenu();
    key('ArrowRight');
    const button = $('#stepDiffBtn');
    assert(menus.selectedVenueId === 'club' && button.title.includes('easy locked'), 'Missing Club floor');
    for (const expected of ['Hard', 'Expert', 'Medium', 'Hard']) {
      pad('R2');
      assert($('#stepDiffVal').textContent === expected, 'Controller selected a locked tier');
    }
    inside('#stepDiffMin', '#stepDiffBtn');
    inside('#tourPlayLabel', '#tourPlayBtn');
    await sleep(650);
  } else if (step.endsWith('-practice')) {
    pad('B');
    key('KeyP');
    await sleep(220);
    assert(game.isPractice && rhythm.difficulty === 'hard' && game.activeGig, 'Tour Practice launch');
    key('BracketLeft');
    pad('DPadLeft');
    pad('DPadDown');
    await sleep(60);
    key('KeyL');
    assert(!game.practiceLoopOn, 'Loop keyboard shortcut');
    pad('R3');
    pad('Options');
    await sleep(60);
    assert(game.practiceLoopOn && game.telemetry.playbackRate === .7 && $('#practiceSectionSelect').selectedIndex === 1, 'Practice shortcuts');
    if (!game.hud.stepUp) pad('L3');
    const section = game.practiceSection;
    for (const note of rhythm.notes.filter(n => n.time >= section.startTime && n.time < section.endTime)) {
      rhythm.queueInput(note.time, 'fret', note.lane, true);
      rhythm.queueInput(note.time + .03, 'fret', note.lane, false);
    }
    const sample = { mode: 'local', isPlaying: true, playbackRate: .7, bpm: hardOpener.track.bpm, duration: hardOpener.track.duration };
    game._handleNativeTelemetry({ ...sample, songTime: section.endTime - .02 });
    game._handleNativeTelemetry({ ...sample, songTime: Math.max(0, section.startTime - 1) });
    assert(game.telemetry.playbackRate === .85 && $('#hudBanner').textContent === 'STEPPING UP TO 85%!', 'No Step-Up');
    drawAt(section.startTime + 2);
    inside('#practiceDock', '#hudLayer');
    assert($('#practiceSectionSelect').offsetWidth >= 190, 'Practice section time clipped');
    for (const id of ['#practiceSectionSelect', '#practiceStepUpBtn', '#practiceFullSongBtn']) inside(id, '#practiceDock');
    assert($('#practiceDock').getBoundingClientRect().bottom <= $('#hudBanner').getBoundingClientRect().top, 'Step-Up banner overlaps dock');
  } else {
    const cash = campaign.state.cash;
    if (step.startsWith('small')) {
      window.__onNativeSettings();
      await sleep(40);
      assert(menus.isSettingsOpen() && game.mode === 'paused', 'Native settings did not pause');
      menus.closeSettings();
      await sleep(30);
      $('#pauseFullSongBtn').click();
    } else $('#practiceFullSongBtn').click();
    await sleep(200);
    assert(game.mode === 'playing' && !game.isPractice && rhythm.difficulty === 'hard' && game.telemetry.playbackRate === 1 &&
      game.activeGig && game.currentTrackMeta.trackKey === hardOpener.track.id && rhythm.score === 0 && cash === campaign.state.cash, 'Ranked return lost rules or paid for practice');
    const round = game.round;
    key('KeyR');
    await sleep(500);
    assert(game.round === round && $('#restartHold.hidden'), 'Quick tap restarted a song');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR' }));
    assert(!$('#restartHold.hidden'), 'Missing hold progress');
    await sleep(700);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR' }));
    assert(game.round !== round && game.mode === 'playing' && game.activeGig && rhythm.difficulty === 'hard', 'Hold restart failed');
    assert(feedback.at(-1) === 'garage', 'Missing venue feedback');
    rhythm.starPowerActive = true;
    rhythm.starPowerCharge = 1;
    drawAt(1);
    drawAt(1);
    rhythm.rockMeter = .24;
    drawAt(1);
    game.pauseGame();
    assert(feedback.slice(-4).join() === 'garage,overdrive,danger,off', 'Incorrect or repeated controller updates');
    key('KeyR');
    await sleep(160);
    assert(game.mode === 'playing', 'Pause R did not restart');
    game._finishSession('failed');
    key('KeyR');
    await sleep(160);
    assert(game.mode === 'playing' && campaign.state.cash === cash, 'Results R failed');
    drawAt(4);
    return checkHints();
  }
}

async function checkLive(step) {
  const select = id => $(`.source-card[data-source="${id}"]`).click();
  const choose = inst => $(`#hudLiveFocus [data-inst="${inst}"]`).click();
  const identified = () => !$('#menuNowPlayingCard').classList.contains('hidden');
  const playNotes = start => {
    const notes = Array.from({ length: 11 }, (_, i) => ({ id: i, time: start + 16 + i * .31, lane: i % 4 }));
    rhythm.appendLiveNotes(notes);
    for (const n of notes.slice(0, 6)) {
      rhythm.queueInput(n.time, 'fret', n.lane, true);
      rhythm.queueInput(n.time + .05, 'fret', n.lane, false);
    }
    drawAt(game.telemetry.songTime = start + 17.6);
    assert(rhythm.perfectCount === 6, 'Missing Live hits');
  };
  if (step === 'live-denied') {
    await game.returnToMenu();
    Object.assign(menus.settings, { instrument: 'guitar', difficulty: 'medium', playStyle: 'tap', exactSync: true,
      modifier: 'none', reducedMotion: false, dimStage: false, dynamicIntensity: true, plainButtons: false });
    game._applySettings(menus.settings);
    menus.setPermissionStatus({ appleMusicAutomation: 'denied', spotifyAutomation: 'authorized' });
    menus.setAudioApps([sources[0], idle, sources[1], spotify]);
    menus.switchTab('live');
    const before = calls.length;
    select(onAir.sourceId);
    assert(!identified() && !calls.slice(before).includes('previewNowPlaying'), 'Denied preview');
    assert($('.source-card:first-child .eq-bars') && $('.source-card:last-child .idle-badge').textContent === 'ALL', 'Activity order');
  } else if (step === 'live-preview') {
    campaign.recordSongHighScore({ ...menus.settings, ...onAir, sourceType: 'live',
      summary: { stars: 4, score: 42680, accuracy: 94, maxStreak: 68 } });
    menus.setPermissionStatus({ appleMusicAutomation: 'authorized', spotifyAutomation: 'authorized' });
    await sleep(300);
    assert(identified() && $('#npCover').naturalWidth && !$('#npCover').hidden, 'Missing pre-Play cover');
    assert($('#npSongTitle').textContent.includes(onAir.artist) && $('#npBestBadge').textContent.includes('★★★★'), 'Missing best');
    menus.cycleInstrument();
    assert($('#npBestBadge').textContent === 'UNPLAYED', 'Best from different setup');
    menus.settings.instrument = 'guitar';
    menus._syncRigDisplays();
    assert($('.eq-bars i').getAnimations().length, 'No activity animation');
    inside('#menuNowPlayingCard', '#liveTabPanel');
  } else if (step === 'live-no-art') {
    select(spotify.id);
    assert(!identified() && !$('#npCover').hasAttribute('src') && !$('#npBestBadge').textContent, 'Stale source');
    await sleep(200);
    assert(identified() && $('#npCover').hidden && $('#npSongTitle').textContent.includes(otherSong.title), 'No-art preview');
    menus.switchTab('tour');
    assert(!identified() && !menus.sources.preview.current, 'Preview survived leaving Live');
    menus.switchTab('live');
    await sleep(150);
    assert(identified(), 'Preview did not restart');
    menus.setAudioApps([sources[0], idle, spotify, { ...sources[1], isPlayingAudio: false }]);
    assert(menus.sources.selection.id === spotify.id, 'Reordering changed selection');
  } else if (step === 'live-idle') {
    select(idle.id);
    game._applySettings({ ...menus.settings, reducedMotion: true });
    assert(!identified() && !$('.eq-bars i').getAnimations().length, 'Idle preview or moving VU');
  } else if (step === 'live-lock') {
    game._applySettings(menus.settings);
    menus.setAudioApps(sources);
    select(onAir.sourceId);
    await sleep(120);
    $('#livePlayBtn').click();
    await sleep(180);
    assert(!menus.sources.preview.current && !identified(), 'Preview survived launch');
    window.__onNativeNowPlaying(onAir);
    choose('drums');
    assert(game._activeInstrument === 'drums' && !game.round.rulesChanged, 'Pre-hit switch');
    choose('guitar');
    const spectrum = Array.from({ length: 32 }, (_, i) => .09 + .8 * Math.sin(i * 2.6) ** 2 * Math.cos(i * .27) ** 2);
    window.__onNativeTelemetry({ mode: 'live', songTime: -.82, bufferFill: .58, spectrum, energy: .26, isPlaying: true });
    drawAt(-.82);
    inside('#hudLiveLock', '#hudLayer');
    assert($('#hudLockPercent').textContent === '58%' && $('#hudLiveLock').getBoundingClientRect().bottom < innerHeight * .28, 'Lock position');
    assert(new Set(all('.lock-wave i').map(i => i.style.transform)).size > 10, 'Static input waveform');
    game._applySettings({ ...menus.settings, reducedMotion: true });
    assert(!$('.lock-wave i').offsetHeight, 'Moving waveform under Reduced Motion');
    game._applySettings(menus.settings);
  } else if (step === 'live-next') {
    game.pauseGame();
    assert(!$('#hudLiveLock').offsetHeight, 'Lock visible under pause');
    await game.resumeGame();
    window.__onNativeTelemetry({ mode: 'live', songTime: 0, bufferFill: .99, isPlaying: true });
    playNotes(0);
    assert($('#hudLiveLock.locked') && $('#hudLockPercent').textContent === '100%', 'Lock did not clear');
    const before = focusChanges.length;
    choose('drums');
    $('#hudCancelSwitch').click();
    assert(!game.round.queuedInstrument && !game.round.rulesChanged, 'Cancel lost ranking');
    choose('bass');
    assert(game._activeInstrument === 'guitar' && focusChanges.length === before && !game.round.rulesChanged, 'Premature switch');
    assert($('#hudNextInstrument').textContent === 'NEXT: BASS' && $('#hudSwitchWarning').textContent.includes('Unranked'), 'No warning');
    inside('#hudLiveSwitch', '#hudLayer');
  } else if (step === 'live-unranked') {
    const first = game.round;
    window.__onNativeNowPlaying(otherSong);
    assert(first.result.extras.ticket && first.result.extras.rules.instrument === 'guitar', 'Lost first ticket');
    assert(game._activeInstrument === 'bass' && focusChanges.at(-1) === 'bass' && !game.round.rulesChanged, 'Missed boundary');
    playNotes(game.round.startTime);
    choose('full');
    choose('full');
    assert(game._activeInstrument === 'full' && game.round.rulesChanged && $('#hudUnranked').offsetHeight, 'Missing unranked switch');
    assert(!$('#liveScoreToast').offsetHeight, 'Previous score obscures rank');
  }
  if (game.mode === 'menu') {
    inside('#livePlayBtn', '#liveTabPanel');
    inside('.source-card.selected', '#audioSourceList');
    inside('.source-card:last-child', '#audioSourceList');
  }
}

// A deterministic imported chart drives the normal launch, input queue and
// renderer. Freeze only the presentation clocks at each inspection point.
const craftChart = {
  track: { id: 'local-fixture', sourceType: 'local', title: 'After Midnight', artist: 'Neon Club',
    album: 'Radio Sessions', bpm: 120, duration: 184, shredRating: 7.2 },
  notes: [1, 1.4, 1.8, 2.2, 2.2, 2.8, 3.2, 3.6].map((time, i) => ({
    id: i, time, lane: [1, 0, 2, 1, 3, 2, 0, 3][i], isStarPower: i < 5, duration: i === 2 ? .3 : 0,
  })),
  beatLines: Array.from({ length: 12 }, (_, i) => ({ time: i * .5, isMeasure: i % 4 === 0 })),
  sections: [], stemSeparated: true,
};
async function checkCraft(step) {
  const small = step.startsWith('small-');
  const state = step.split('craft-')[1];
  const { track, notes } = craftChart;
  if (state === 'songs') {
    await game.returnToMenu();
    window.dispatchEvent(new Event('encore:controller'));
    Object.assign(menus.settings, { reducedMotion: false, plainButtons: small, showHints: true,
      dimStage: false, calibrationMs: 0, playStyle: 'tap', difficulty: 'medium', volume: .92, localCountIn: false });
    game._applySettings(menus.settings);
    campaign.state.localFavorites = [];
    const missing = { ...track, id: 'local-no-tags', title: 'Rehearsal 07', artist: 'Local Library', album: null, bpm: 143 };
    menus.setTracks([...tracks, track, missing], track.id);
    menus.switchToLibraryTab(track.id);
    $('[data-local-sort="Recent"]').click();
    $('#localFavorite').click();
    await sleep(120);
    assert($('#trackList .selected.favorite') && $('#trackList .selected').textContent.includes(track.album), 'Lost favorite or album');
    assert(!$('#localRemove').disabled, 'Import cannot be removed');
    inside('#trackList .selected', '#trackList');
    inside('#localFavoritesOnly', '#libraryTabPanel');
    inside('#libPlayBtn', '#libraryTabPanel');
  } else if (state === 'favorites') {
    $('[data-local-sort="BPM"]').click();
    assert($('#trackList .track-bpm').textContent === '166 BPM', 'BPM sort');
    $('#localFavoritesOnly').click();
    assert(all('#trackList button').length === 1 && menus.selectedTrackId === track.id, 'Favorites filter');
  } else if (state === 'untagged') {
    $('#localFavoritesOnly').click();
    $('[data-local-sort="Recent"]').click();
    all('#trackList button')[1].click();
    assert($('#songCover').hidden && $('#trackList .selected .track-sub').textContent === 'Local Library', 'Tag fallback');
  } else if (state === 'drop') {
    $('#localRemove').click();
    await sleep(40);
    assert(!menus.tracks.some(t => t.id === 'local-no-tags') && document.activeElement === $('#trackList .selected'), 'Remove or focus');
    window.__onNativeAudioDrag(true);
    inside('#audioDrop strong', '#audioDrop');
  } else if (state === 'calibration') {
    window.__onNativeAudioDrag(false);
    $('#openSettingsBtn').click();
    await sleep(40);
    $('#localCountInCheck').click();
    assert(menus.settings.localCountIn && JSON.parse(localStorage.getItem('encore_ui_prefs_v1')).localCountIn,
      'Count-in setting was not saved');
    await menus.calibration.start();
    const cal = menus.calibration;
    assert(cal.samples && cal.audio, 'WebAudio calibration failed');
    cal.startTime = performance.now() - 1200;
    $('#calTap').focus();
    $('#calTap').dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true }));
    assert(cal.samples.size === 1, 'Space not captured');
    cal.startTime -= 600;
    game.input.handleNativeControllerEvent({ type: 'button', button: 'B', pressed: true });
    assert(cal.samples.size === 2 && menus.isSettingsOpen(), 'Controller escaped calibration');
    cal.fall.pause();
    cal.fall.currentTime = 430;
    inside('#calTap', '#panel-audio');
    inside('#calRing', '#panel-audio');
    inside('#settingsAutomixBtn', '.settings-panel');
    assert($('.settings-panel').scrollHeight <= $('.settings-panel').clientHeight + 1, 'Audio panel clipped');
  } else if (state === 'count-in') {
    menus.closeSettings();
    assert(!menus.calibration.running, 'Calibration leaked out of Settings');
    await game.startLocalTrack({ ...menus.settings, trackId: track.id, venueId: 'garage' });
    assert(game.mode === 'playing' && rhythm.songTime < -1.8, 'No lead-in');
    for (const beat of [4, 3, 2]) {
      drawAt(-beat / 2 + .01);
      assert($('#countIn').textContent === String(beat) && rhythm.score === 0, 'Count-in drift');
    }
  } else {
    if (state === 'active') {
      drawAt(-.49);
      assert($('#countIn').textContent === '1', 'Missing last beat');
      drawAt(.81);
      assert(!$('#countIn').textContent && arena.notes.stars.count === 5, 'Phrase not visible');
    } else if (state === 'broken') {
      drawAt(1.18);
      assert(!arena.notes.stars.count && rhythm.notes[1].phrase.state === 'broken', 'Miss did not clear stars');
      assert(!$('#hudBanner.show')?.textContent.includes('blue trails'), 'Broken phrase retained whammy cue');
    } else {
      const still = state === 'reduced';
      Object.assign(menus.settings, { reducedMotion: still });
      game._applySettings(menus.settings);
      rhythm.resetNotesFrom(0, true);
      for (const n of notes.filter(n => n.isStarPower)) {
        rhythm.queueInput(n.time, 'fret', n.lane, true);
        rhythm.queueInput(n.time + .04, 'fret', n.lane, false);
      }
      drawAt(2.25);
      assert(rhythm.starPowerCharge === .25 && rhythm.notes[0].phrase.state === 'completed', 'Wrong phrase reward');
      const arc = $('.phrase-arc path').getAnimations()[0];
      assert(!!arc !== still, 'Motion setting ignored');
      for (const animation of [arc, $('.phrase-reward').getAnimations()[0]]) {
        if (!animation) continue;
        animation.pause();
        animation.currentTime = 164;
      }
      inside('.phrase-reward', '#hudLayer');
    }
    return checkHints();
  }
}

async function checkResults(step) {
  const small = step.startsWith('small-');
  let report;
  const checkPanel = selector => {
    const panel = $(selector);
    assert(panel.scrollHeight <= panel.clientHeight + 1 && panel.scrollWidth <= panel.clientWidth + 1,
      selector + ' overflow ' + [panel.scrollHeight, panel.clientHeight, panel.scrollWidth, panel.clientWidth]);
  };
  const opener = charts[0];
  const legacy = 'E1-1000011-34500';
  const tap = (note, offset = 0) => {
    rhythm.queueInput(note.time + offset, 'fret', note.lane, true);
    rhythm.queueInput(note.time + offset + .035, 'fret', note.lane, false);
  };
  const ticketImage = async (type, corrupt = false) => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob(window.printedTicket.png), c => c.charCodeAt(0));
    if (corrupt) bytes[bytes.length - 13] ^= 1;
    data.items.add(new File([bytes], 'Encore.png', { type: 'image/png' }));
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, type === 'drop' ? 'dataTransfer' : 'clipboardData', { value: data });
    $('#challengeInput').dispatchEvent(event);
    assert(event.defaultPrevented, 'Image was not handled');
    for (let i = 0; i < 30 && $('#challengeSummary').textContent.includes('Reading'); i++) await sleep(50);
    assert($('#challengePlayBtn').disabled === corrupt, 'Wrong image verdict ' + $('#challengeSummary').textContent);
    if (!corrupt) assert($('#challengeSummary').textContent.includes('Recorded pace'), 'Lost checkpoints');
  };
  if (step.endsWith('-empty')) {
    if ($('.show-curtain')) await sleep(1650);
    assert(!$('.show-curtain'), 'Opening curtain is still visible');
    await game.returnToMenu();
    Object.assign(menus.settings, { playStyle: 'tap', difficulty: 'easy', instrument: 'guitar', noFail: true,
      calibrationMs: 0, modifier: 'none', graphicsQuality: 'balanced', plainButtons: small, reducedMotion: small, dimStage: false });
    game._applySettings(menus.settings);
    campaign.state.completedGigs = {};
    campaign.state.rivalHistory = [];
    campaign.state.equippedVenue = 'garage';
    menus.refreshCampaignViews();
    await play(0);
    drawAt(opener.track.duration);
    game._finishSession('completed');
    assert(!$('#hudGhostPace').offsetWidth && $('#timingPlot').textContent.includes('No timed hits'), 'Empty run');
    checkPanel('.results-panel');
  } else if (step.endsWith('-breakdown')) {
    await game.returnToMenu();
    await game.startCampaignGig(menus.tourVenues[0].gigs[0], { ...menus.settings });
    for (const [i, note] of rhythm.notes.entries()) {
      if (i === 12 || i === 24 || i === 25 || i === 26) continue;
      tap(note, ((i * 17 % 13) + (i * 5 % 11) - 11.4) * .01);
    }
    rhythm.update(opener.track.duration);
    game.telemetry.songTime = opener.track.duration;
    game._finishSession('completed');
    await sleep(1350);
    const rows = all('.section-row');
    assert(rows.length === opener.sections.length && rows.length >= 5, 'Missing sections');
    assert(all('#timingPlot i').length === 25 && $('#timingOffset').textContent.includes('median'), 'No hit timing');
    assert(all('#timingPlot i').some(i => i.offsetHeight), 'Empty histogram');
    for (const id of ['#sectionRows', '#timingPlot', '#resultsNextBtn', '#resultsTicketBtn']) inside(id, '.results-panel');
    checkPanel('.results-panel');
  } else if (step.endsWith('-practice')) {
    $('#resultsTicketBtn').click();
    for (let i = 0; i < 40 && $('#ticketCopyBtn').disabled; i++) await sleep(100);
    await menus.tickets.export('copy');
    assert(window.printedTicket?.text.includes('-P'), 'Missing pace in ticket');
    $('#ticketCloseBtn').click();
    await sleep(50);
    const i = opener.sections.findIndex(s => s.name.includes('Solo'));
    const row = all('.section-row')[i];
    const section = opener.sections[i];
    if (small) {
      for (let j = 0; j <= i; j++) game.input.handleNativeControllerEvent({ type: 'button', button: 'DPadDown', pressed: true });
      assert(document.activeElement === row, 'D-pad did not select solo');
      game.input.handleNativeControllerEvent({ type: 'button', button: 'A', pressed: true });
    } else {
      for (let j = 0; j <= i; j++) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowDown' }));
      assert(document.activeElement === row, 'Keyboard did not select solo');
      row.click();
    }
    await sleep(160);
    assert(game.isPractice && game.practiceSection.id === section.id && game.practiceLoopOn &&
      game.telemetry.playbackRate === .7 && !$('#hudGhostPace').offsetWidth, 'Incorrect practice section or speed');
    drawAt(section.startTime + .5);
    inside('#practiceFullSongBtn', '#practiceDock');
  } else if (step.endsWith('-behind')) {
    game._finishSession('stopped');
    assert(all('.section-row').length === opener.sections.length && $('.section-row.unplayed strong')?.textContent === '—',
      'Practice counted skipped notes');
    await game.returnToMenu();
    window.__onNativeChallenge('E1-1000011-0');
    assert(!menus.tickets.active, 'Invalid link opened');
    window.__onNativeChallenge(legacy);
    assert($('#challengeInput').value === legacy && game.mode === 'menu', 'Link bypassed preview');
    $('#challengePlayBtn').click();
    await sleep(120);
    for (const n of rhythm.notes.slice(0, 10)) tap(n);
    drawAt(rhythm.notes[15].time + .1);
    assert($('#hudGhostPace').textContent.includes('Est. pace') && $('#hudGhostPace').dataset.side === 'behind', 'Legacy gap');
    inside('#hudGhostPace', '#hudLayer');
  } else if (step.endsWith('-ahead')) {
    drawAt(opener.track.duration);
    const gap = game.hud.ghostGap;
    game._finishSession('completed');
    assert($('#resultsEncoreDetail').textContent.includes(Math.abs(gap).toLocaleString() + ' behind'), 'Final gap mismatch');
    await game.returnToMenu();
    $('#openChallengeBtn').click();
    await ticketImage('drop', true);
    await ticketImage('drop');
    $('#challengePlayBtn').click();
    await sleep(120);
    assert(game.mode === 'playing' && game.transport.params.challenge.checkpoints.length === 15, 'PNG rematch failed');
    for (const n of rhythm.notes) tap(n);
    drawAt(rhythm.notes[32].time + .15);
    assert($('#hudGhostPace').offsetWidth && $('#hudGhostPace').dataset.side === 'ahead', 'Recorded pace gap');
    inside('#hudGhostPace', '#hudLayer');
  } else if (step.endsWith('-challenge')) {
    drawAt(opener.track.duration);
    const gap = game.hud.ghostGap;
    game._finishSession('completed');
    assert($('#resultsEncoreDetail').textContent.includes(gap.toLocaleString() + ' ahead'), 'Win gap mismatch');
    await game.returnToMenu();
    $('#openChallengeBtn').click();
    assert($('#recentRivals .won').textContent.includes('BEAT'), 'Missing rival win');
    $('#recentRivals .won').click();
    await sleep(100);
    assert(game.mode === 'playing' && game.transport.params.challenge.checkpoints, 'Rival replay lost pace');
    if (!small) {
      let updates = 0;
      const observer = new MutationObserver(records => { updates += records.length; });
      observer.observe($('#hudGhostPace strong'), { childList: true, characterData: true, subtree: true });
      try {
        report = 'Balanced rematch ' + await benchmark() + ' · ' + updates + ' pace updates in 9.15s';
        assert(updates > 0 && updates <= 93, 'Unexpected ghost update count ' + updates);
      } finally {
        observer.disconnect();
      }
    }
    await game.returnToMenu();
    $('#openChallengeBtn').click();
    await ticketImage('paste');
    assert(all('#recentRivals button').length === 2, 'Duplicate rivals');
    checkPanel('.challenge-panel');
    inside('#challengePlayBtn', '.challenge-panel');
  } else if (step.endsWith('-dense')) {
    await game.returnToMenu();
    campaign.state.completedGigs = {};
    menus.refreshCampaignViews();
    await game.startCampaignGig(menus.tourVenues[0].gigs[0], { ...menus.settings });
    // Local analysis can produce up to ten sections with longer labels.
    const duration = opener.track.duration;
    rhythm.sections = Array.from({ length: 10 }, (_, i) => ({
      id: 'sec-' + i, startTime: duration * i / 10, endTime: duration * (i + 1) / 10,
      name: i === 9 ? 'Finale & Big Rock Ending' : 'Verse ' + (i + 1),
    }));
    game.currentTrackMeta.title = 'Midnight Alley (Extended concert rehearsal recording)';
    finishOpener({ delay: .072 });
    await sleep(1350);
    assert(all('.section-row').length === 10, 'Not all sections shown');
    for (const id of ['#resultsNextBtn', '#resultsCalibrateBtn', '#resultsRewards', '#sectionRows']) inside(id, '.results-panel');
    checkPanel('.results-panel');
  } else if (step.endsWith('-live')) {
    await game.returnToMenu();
    await game.startLiveSession({ ...menus.settings, sourceId: sources[0].id, sourceName: sources[0].name });
    game._finishSession('stopped');
    assert(!$('#resultsSections').offsetWidth && !$('#hudGhostPace').offsetWidth, 'Leaked sections or ghost');
    checkPanel('.results-panel');
  }
  return report;
}

// The Stage & Band slice uses an ephemeral save, real House chart settlement
// and the same PNG bridge as Results. No native sharing UI is invoked.
async function checkStage(step) {
  const small = step.startsWith('small-');
  const name = step.split('stage2-')[1];
  const card = id => $(`#gearItemsPane [data-item="${id}"]`);
  const nav = action => menus.handleConsoleNav(action, 'menu');
  const row = key => $(`[data-stage="${key}"]`);
  const state = campaign.state;
  if (name === 'locked') {
    if ($('.show-curtain')) await sleep(1650);
    await game.returnToMenu();
    Object.assign(menus.settings, { instrument: 'guitar', playStyle: 'tap', noFail: true, modifier: 'none',
      calibrationMs: 0, reducedMotion: false, dimStage: false, plainButtons: small, graphicsQuality: 'balanced' });
    game._applySettings(menus.settings);
    Object.assign(state, { completedGigs: {}, equippedVenue: 'garage', cash: 24000,
      ownedStageRigs: ['tweed'], equippedStageRig: 'tweed', ownedEmblems: ['star'], equippedEmblem: 'star',
      ownedTicketFoils: ['classic'], equippedTicketFoil: 'classic', ownedFinales: ['pyro'], equippedFinale: 'pyro' });
    campaign.setBandName('');
    $('#bandName').value = '';
    menus.switchTab('gear');
    assert(all('.gear-subtab').length === 6, 'Vault category cap');
    $('[data-sub="flameTheme"]').click();
    nav('DPadRight');
    nav('DPadUp');
    assert(document.activeElement === card('titanium'), 'D-pad did not reach locked rig');
    nav('A');
    assert(state.cash === 24000 && state.equippedStageRig === 'tweed' && arena.stageRig === 'titanium', 'Locked rig purchased');
    assert($('#menuErrorText').textContent.includes('12'), 'Missing rig requirement');
    await sleep(450);
  } else if (name === 'rig') {
    for (let i = 0; i < 4; i++) state.completedGigs['stage-' + i] = { stars: 5 };
    menus.refreshCampaignViews();
    all('.venue-photo-card')[4].click();
    row('stageRig').click();
    card('monolith').dispatchEvent(new MouseEvent('mouseenter'));
    assert(arena.stageRig === 'monolith' && card('monolith').classList.contains('available'), 'Rig hover failed');
  } else if (name === 'band') {
    card('monolith').click();
    card('monolith').click();
    assert(state.cash === 20800 && state.equippedStageRig === 'monolith', 'Rig charged twice');
    nav('DPadDown');
    nav('DPadDown');
    nav('DPadDown');
    assert(document.activeElement === row('emblem'), 'Controller cannot reach band editor');
    nav('A');
    const input = $('#bandName');
    input.focus();
    input.value = 'Velvet <Static>';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true }));
    for (let i = 0; i < 2; i++) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowDown' }));
    assert(document.activeElement === card('wings'), 'Keyboard cannot preview emblems');
    nav('A');
    assert(input.value === 'Velvet Static' && state.equippedEmblem === 'wings', 'Identity not saved');
    await sleep(550);
    const sign = arena.scene.children.find(o => o.material === arena.stage.badge);
    assert(sign.geometry.drawRange.count === 6, 'Overhead sign intrudes into drum close-up');
  } else if (name === 'equipped') {
    row('stageRig').click();
    assert(arena.emblem === 'wings' && arena.bandName === state.bandName, 'Identity missing on rig');
    await sleep(450);
  } else if (['pyro', 'sparks', 'cryo', 'confetti', 'laser', 'reduced'].includes(name)) {
    if (name === 'pyro') row('finaleKit').click();
    if (name === 'reduced') {
      Object.assign(menus.settings, { reducedMotion: true });
      game._applySettings(menus.settings);
    } else {
      card(name).focus();
      if (name === 'laser') nav('A');
      assert(arena.finaleKit === name, 'Finale preview missing');
      arena.stageFinale.trigger();
    }
    await sleep(310);
    assert(arena.stageFinale.mesh.visible, 'No finale preview');
    if (name === 'reduced') {
      assert(arena.stageFinale.age === .7, 'Preview did not freeze');
      // Check the actual pixels in each bank. A mirrored triangle can face
      // away from the camera even though it is in the instance buffer.
      const canvas = document.createElement('canvas');
      canvas.width = 400;
      canvas.height = 240;
      const ctx = canvas.getContext('2d');
      const pixels = visible => {
        arena.stageFinale.mesh.visible = visible;
        arena.composer.render(0);
        ctx.drawImage(arena.renderer.domElement, 0, 0, 400, 240);
        return ctx.getImageData(0, 0, 400, 240).data;
      };
      const before = pixels(false), after = pixels(true);
      for (const x of [212, 361]) {
        let lit = 0;
        for (let row = 70; row < 144; row++) {
          for (let col = x - 24; col <= x + 24; col++) {
            const i = (row * 400 + col) * 4;
            if (after[i + 1] - before[i + 1] > 40) lit++;
          }
        }
        assert(lit > 30, 'Missing laser bank at ' + x + ' (' + lit + ' pixels)');
      }
    }
  } else if (name === 'show') {
    menus.switchTab('tour');
    await play(4);
    drawAt(6);
    arena.triggerStarPowerActivate();
    await sleep(180);
    assert(!arena.stageFinale.mesh.visible && arena.gearFocus === null, 'Reduced Motion leaked');
    menus.settings.reducedMotion = false;
    game._applySettings(menus.settings);
    arena.triggerStarPowerActivate();
    await sleep(200);
    assert(arena.stageFinale.mesh.visible && arena.stageRig === 'monolith' && arena.finaleKit === 'laser', 'Equipped show mismatch');
    return checkHints();
  } else if (name.startsWith('foil-')) {
    const foil = name.slice(5);
    await game.returnToMenu();
    menus.switchTab('gear');
    $('[data-sub="ticketFoil"]').click();
    card(foil).focus();
    for (let i = 0; i < 40 && $('#vaultTicket canvas').dataset.foil !== foil; i++) await sleep(50);
    assert($('#vaultTicket canvas').dataset.foil === foil && state.equippedTicketFoil !== foil, 'Stale ticket preview');
    inside('#vaultTicket', '#mainMenuOverlay');
    assert($('#vaultTicket').getBoundingClientRect().left > $('#gearTabPanel').getBoundingClientRect().right, 'Ticket behind drawer');
  } else if (name.startsWith('export-')) {
    const foil = name.slice(7);
    card(foil).click();
    menus.switchTab('tour');
    await play(0);
    finishOpener();
    window.printedTicket = null;
    $('#resultsTicketBtn').click();
    for (let i = 0; i < 40 && $('#ticketCopyBtn').disabled; i++) await sleep(100);
    await menus.tickets.export('copy');
    assert(menus.tickets.ticket.ticketFoil === foil && window.printedTicket?.text.includes('Velvet Static'), 'Ticket lost band or foil');
    assert(atob(window.printedTicket.png).includes('EncoreChallenge\0' + menus.tickets.ticket.challengeCode), 'PNG lost challenge');
    inside('#ticketCanvas', '#ticketOverlay');
    inside('#ticketCloseBtn', '#ticketOverlay');
    return foil + ' · ' + menus.tickets.ticket.code;
  }
  for (const button of all('#gearItemsPane .gear-card')) inside(`[data-item="${button.dataset.item}"]`, '#gearItemsPane');
  assert($('.gear-subtabs').scrollWidth <= $('.gear-subtabs').clientWidth, 'Categories overflow');
  return innerWidth + '×' + innerHeight;
}

const fxProfile = structuredClone(campaign.state);

// Freeze the audio clock and replay the same Expert passage through the real
// input queue. Only the fixture profile, cosmetic loadout and assist flags vary.
async function checkFX(step) {
  const state = step.split('fx2-')[1];
  const plain = state.endsWith('-plain'), still = state === 'reduced';
  const miss = state === 'miss' || still;
  const active = plain || still;
  assert(innerWidth === (step.startsWith('small-') ? 1024 : 1440), 'Unexpected FX viewport');
  await game.returnToMenu();
  Object.assign(menus.settings, { plainButtons: plain, reducedMotion: still, dimStage: false,
    calibrationMs: 0, showHints: true, playStyle: 'tap', difficulty: 'expert', graphicsQuality: 'balanced',
    dynamicIntensity: false, modifier: 'none', localCountIn: false, speedMultiplier: 1 });
  game._applySettings(menus.settings);
  if (state === 'vault') {
    window.dispatchEvent(new Event('encore:controller'));
    assert(!$('.show-curtain'), 'Opening logo obscures the Vault');
    campaign.state = structuredClone(fxProfile);
    campaign.state.cash = 12500;
    for (let i = 0; i < 5; i++) campaign.state.completedGigs['fx-' + i] = { stars: 5 };
    campaign.buyOrEquip('guitar', 'molten_obsidian');
    campaign.buyOrEquip('flameTheme', 'crimson');
    campaign.buyOrEquip('fretboardSkin', 'rosewood');
    menus.refreshCampaignViews();
    menus.switchTab('gear');
    menus._switchGearSubtab('fretboardSkin');
    assert(all('.gear-subtab').length <= 6, 'Too many Gear Vault tabs');
    const cash = campaign.state.cash;
    $('[data-item="obsidian"]').focus();
    assert(arena.fretboardSkin === 'obsidian' && cash === campaign.state.cash, 'Highway preview charged');
    $('[data-item="obsidian"]').click();
    $('[data-seal="molten"]').click();
    assert(campaign.state.cash === cash - 800 && $('[data-seal="molten"][aria-pressed="true"]'), 'Missing free seal');
    await sleep(550);
    inside('[data-seal="molten"]', '#gearItemsPane');
    inside('[data-item="carbon"]', '#gearItemsPane');
    return;
  }
  if (state === 'trim') {
    menus.switchTab('gear');
    menus._switchGearSubtab('flameTheme');
    const cash = campaign.state.cash;
    $('[data-item="platinum"]').focus();
    await sleep(240);
    assert($('.trim-preview').dataset.hudTrim === 'platinum' && campaign.state.cash === cash &&
      campaign.state.equippedHudTrim === 'racing', 'Trim preview changed the saved finish');
    inside('.trim-preview', '#mainMenuOverlay');
    assert($('.trim-preview').getBoundingClientRect().left > $('#gearItemsPane').getBoundingClientRect().right,
      'HUD sample obscures the Vault');
    return;
  }
  if (state === 'packs') {
    menus.switchTab('gear');
    menus._switchGearSubtab('flameTheme');
    const cash = campaign.state.cash;
    $('[data-item="racing"]').click();
    $('[data-item="plasma"]').focus();
    await sleep(520);
    assert(campaign.state.cash === cash - 1100 && campaign.state.equippedHudTrim === 'racing' &&
      campaign.state.equippedFlame === 'crimson' && arena.flameTheme === 'plasma', 'Preview leaked into save');
    assert(arena.notes.ribbons.count && arena.notes.attributes.getX(0) > .5, 'Missing Vault Whammy preview');
    inside('[data-item="classic"]', '#gearItemsPane');
    inside('[data-item="platinum"]', '#gearItemsPane');
    assert(all('.gear-card').every(card => card.scrollWidth <= card.clientWidth && card.scrollHeight <= card.clientHeight),
      'Gear name or price overflowed');
    return;
  }
  const skin = miss ? 'carbon' : state === 'ready' ? 'obsidian' : state.replace('-plain', '');
  const i = ['rosewood', 'maple', 'obsidian', 'gold', 'carbon'].indexOf(skin);
  const pack = miss ? 'plasma' : ['classic', 'crimson', 'plasma', 'emerald', 'violet'][i];
  const trim = ['gunmetal', 'brass', 'racing', 'platinum', 'racing'][i];
  campaign.state.cash = 12000;
  for (const [kind, id] of [['fretboardSkin',skin], ['flameTheme',pack], ['hudTrim',trim]]) {
    assert(campaign.buyOrEquip(kind, id).ok, 'Cannot equip ' + id);
  }
  await play(4);
  arena.setVenue('stadium');
  const intro = Array.from({ length: 32 }, (_, j) => ({ time: 1 + j * .2, lane: j % 5 }));
  const hold = { time: 7.48, lane: 1, duration: 1.12 };
  const misses = miss ? [{ time: 7.67, lane: 2 }, { time: 7.84, lane: 4 }] : [];
  const passage = [[0,3], [2,4], [0], [3], [0,2,4], [1,3], [0,4], [2,3], [1,4], [0,2]]
    .flatMap((lanes, row) => lanes.map(lane => ({
      lane, time: 8.065 + row * .117, isHopo: row === 2, isStarPower: row === 3 || row === 4,
      duration: row === 3 ? .18 : 0,
    })));
  rhythm.loadChart({ notes: [...intro, hold, ...misses, ...passage],
    beatLines: Array.from({length: 6}, (_,j) => ({time: 8 + j*.25, isMeasure: j%4 === 0})) });
  for (const note of intro) {
    rhythm.queueInput(note.time, 'fret', note.lane, true);
    rhythm.queueInput(note.time + .045, 'fret', note.lane, false);
  }
  rhythm.queueInput(hold.time, 'fret', hold.lane, true);
  rhythm.queueInput(7.52, 'whammy', .95);
  drawAt(miss ? 7.6 : 8);
  await sleep(800);
  if (active || state === 'ready') rhythm.starPowerCharge = .75;
  if (active) assert(rhythm.onStarPowerTrigger(), 'Activation failed');
  drawAt(8);
  await sleep(miss ? 40 : active ? 190 : 70);
  assert(rhythm.laneCount === 5 && arena.notes.chords.count >= 5 && arena.notes.stars.count &&
    arena.notes.hopo.count && arena.notes.ribbons.count >= 2, 'Incomplete Expert fixture');
  assert(arena.notes.marks.visible === !plain && arena.highway.marks.visible === !plain, 'Plain Buttons drift');
  assert((arena.notes.attributes.getX(0) > .5) === !still, 'Unexpected Whammy motion');
  assert($('#hudLayer').dataset.hudTrim === trim && !$('#hudSeal').hidden, 'Missing trim or score seal');
  assert(!!$('#hudMultDial.full-combo') === !miss && rhythm.missedCount === (miss ? 2 : 0), 'Stale combo');
  if (!miss) assert($('#hudMultDial').dataset.multiplier === (active ? '8' : '4'), 'Incorrect streak aura');
  assert(arena.effects.smoke.some(puff => puff.mesh.visible) === (miss && !still), 'Incorrect miss smoke');
  assert(arena.effects.surge.visible === (active && !still), 'Incorrect activation burst');
  assert(!!arena.highway.light.uniforms.ready.value === (state === 'ready'), 'Incorrect Ready state');
  for (const id of ['.score-panel', '.rock-meter-art-wrap', '#spPanel', '#hudMultDial']) inside(id, '#hudLayer');
  return [skin, pack, trim, checkHints()].join(' · ');
}

window.prepareStageProbe = async () => {
  await game.returnToMenu();
  await game.startLocalTrack({ ...menus.settings, trackId: tracks[0].id, difficulty: 'easy',
    venueId: 'garage', instrument: 'guitar', playStyle: 'tap', modifier: 'none', calibrationMs: 0 });
  game.bridge.fire = (action, payload) => {
    if (action === 'stageLink') window.webkit.messageHandlers.stageProbe.postMessage(payload);
  };
  drawAt(rhythm.notes[0].time);
  return rhythm.notes[0].lane;
};

async function checkLink(step) {
  const receive = window.__onNativeStageLink;
  const slot = 'playerTwo', name = 'River’s iPhone';
  const link = game.stageLink.engine;
  const rect = selector => $(selector).getBoundingClientRect();
  if (step.endsWith('-lobby')) {
    await game.returnToMenu();
    if (step === 'link-lobby') assert($('#stageHost').disabled && $('#stageHelp').textContent.includes('Mac'), 'Missing browser fallback');
    $('#stageHub').click();
    receive({ type: 'hosting', code: '6284' });
    receive({ type: 'connected', slot, name });
    receive({ type: 'rtt', rtt: 2.1 });
    receive({ type: 'input', input: { kind: 'fret', lane: 1, pressed: true, slot } });
    inside('#stageDisconnect', '#stagePanel');
    assert(rect('#fullscreenBtn').right <= innerWidth, 'Hub overflow');
  } else if (step.endsWith('-remote')) {
    receive({ type: 'slot', slot: 'playerOne' });
    assert($('#stageSlot').value === 'playerOne', 'Missing P1 assignment');
  } else if (step.endsWith('-practice')) {
    $('#stageClose').click();
    receive({ type: 'slot', slot });
    await play(0, true);
    drawAt(4);
    await sleep(240);
    const wing = rect('#stageWing');
    assert(wing.width > 0 && rect('#practiceDock').height > 0, 'Practice HUD missing');
    assert(wing.top > rect('#practiceDock').bottom, 'P2 overlaps Practice controls');
    assert(wing.bottom < rect('.hud-left-cluster').top, 'P2 overlaps Practice Rock meter');
    assert(wing.right < rect('#hudSection').left, 'P2 overlaps Practice section');
    receive({ type: 'slot', slot: 'playerOne', hostApproved: false });
    assert(link.coop, 'Phone took over P1 during Practice');
  } else if (step.endsWith('-play')) {
    await game.returnToMenu();
    await game.startLocalTrack({ ...menus.settings, trackId: tracks[4].id, difficulty: 'expert',
      venueId: 'garage', instrument: 'guitar', playStyle: 'tap', modifier: 'none', noFail: true });
    const solo = rhythm.sections.find(s => /solo/i.test(s.name));
    const target = rhythm.notes.find(n => n.time > solo.startTime + 1);
    for (const [i, n] of rhythm.notes.entries()) {
      if (n.time > target.time) break;
      rhythm.queueInput(n.time, 'fret', n.lane, true);
      rhythm.queueInput(n.time + .045, 'fret', n.lane, false);
      if (i % 14 === 0 && n !== target) continue;
      for (const pressed of [true, false]) {
        game.clock.reset(n.time + (pressed ? 0 : .045), 0);
        receive({ type: 'input', input: { kind: 'tapFret', slot, lane: n.lane, pressed } });
      }
    }
    drawAt(target.time + .01);
    for (const player of [rhythm, link.second]) {
      player.starPowerCharge = .8;
      player.onStarPowerTrigger();
    }
    drawAt(target.time + .02);
    await sleep(240);
    assert(link.overdrive && link.second.score > 0 && rhythm.score > link.second.score, 'Independent scores');
    assert(link.second.fretsPressed[target.lane] && rhythm.fretsPressed[target.lane], 'Simultaneous hold');
    assert(+getComputedStyle($('#stageWing')).zIndex > +getComputedStyle($('#stageViewport')).zIndex, 'Hidden behind arena');
    assert(rect('#stageWing').bottom < rect('.hud-left-cluster').top, 'P2 overlaps Rock');
    assert(rect('#stageWing').top > rect('.hud-track-plate').bottom, 'P2 overlaps song');
    assert(rect('#stageWing').right < rect('#hudSection').left, 'P2 overlaps solo');
    assert(rect('#stageWing').bottom < rect('#hudTiming').top, 'P2 overlaps timing scale');
  } else if (step.endsWith('-loss')) {
    receive({ type: 'lost' });
    assert(!link.second.fretsPressed.some(Boolean) && rhythm.fretsPressed.some(Boolean), 'P1 lost hold');
    assert(!$('#stageLoss').hidden && $('#stageWing').hidden, 'Missing lost state');
  } else {
    receive({ type: 'connected', name, slot });
    drawAt(charts[4].track.duration);
    game._finishSession('completed');
    await sleep(1250);
    inside('#stageSummary', '.results-panel');
    inside('#resultsMenuBtn', '.results-panel');
    assert($('#resultsScore').textContent === rhythm.score.toLocaleString(), 'Solo score changed');
    assert($('#stageTotal').textContent.includes(link.bandScore.toLocaleString()), 'Missing band score');
    receive({ type: 'stopped' });
  }
}

const venues = menus.tourVenues.map(v => v.id);
window.check = async step => {
  let result = '';
  await sleep(180);
  if (step.includes('link-')) {
    await checkLink(step);
  } else if (step.includes('stage2-')) {
    result = await checkStage(step);
  } else if (step.includes('fx2-')) {
    result = await checkFX(step);
  } else if (step.includes('craft-')) {
    result = await checkCraft(step);
  } else if (step.includes('results2-')) {
    result = await checkResults(step);
  } else if (step.includes('controls-')) {
    result = await checkControls(step);
  } else if (step.includes('live-')) {
    await checkLive(step.replace('small-', ''));
  } else if (step.includes('hud-')) {
    result = await checkHud(step);
  } else if (step === 'small' || step === 'tour') {
    if (step === 'small') await sleep(1650);
    // The previous Soundcheck may have ended on a simulated controller.
    if (step === 'tour') window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1' }));
    menus._selectVenue(menus.tourVenues[0]);
    assert(menus._getSelectedGig()?.isBoss === false, 'Opener marked as boss');
    assert(all('.hint-frets .mini-fret').length === 3, 'Wrong opener controls');
    for (const id of ['#tourPlayBtn', '#tourPracticeBtn', '#rehearseBtn']) inside(id, '#tourTabPanel');
    inside('#venueStrip', '#mainMenuOverlay');
  } else if (step === 'soundcheck') {
    $('#tourPlayBtn').click();
    assert(game.mode === 'soundcheck' && !calls.includes('startLocalTrack'), 'Opener bypassed soundcheck');
    $('#checkBack').click();
    await sleep(60);
    assert(game.mode === 'menu' && game.needsCheck, 'Back consumed the first run');
    $('#gigCoach').click();
    await sleep(680);
    inside('#checkHeading', '#soundcheck');
    assert($('#checkHeading').textContent === 'Tap A', 'Inactive opener binding');
  } else if (step === 'hold') {
    const tap = code => {
      for (const kind of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(kind, {code}));
    };
    await sleep(400);
    tap('KeyA');
    await sleep(1200);
    tap('KeyS');
    await sleep(1200);
    assert($('#checkHeading').textContent === 'Hold D', 'No sustain coaching');
    const pad = pressed => game.input.handleNativeControllerEvent({type: 'button', deviceId: 'fixture', button: 'R1', pressed});
    pad(true);
    await sleep(290);
    assert(game.firstShow.check.holdingAt != null && $('#checkHeading').textContent === 'Hold R1', 'Pad sustain did not start');
  } else if (step === 'count-in') {
    // Wait for the hold and transition instead of guessing when WebKit will draw the first beat.
    const deadline = performance.now() + 4000;
    while (!(game.mode === 'playing' && $('#countIn').textContent) && performance.now() < deadline) {
      await sleep(25);
    }
    game.input.handleNativeControllerEvent({type: 'button', deviceId: 'fixture', button: 'R1', pressed: false});
    assert(game.mode === 'playing' && !game.needsCheck && !calls.includes('startLiveTap'), 'Opener did not start offline');
    assert($('#countIn').textContent, 'Opening count-in missing');
  } else if (step === 'source') {
    await game.returnToMenu();
    $('#gigCoach').click();
    $('#checkSkip').click();
    await sleep(150);
    assert(game.mode === 'playing', 'Skip did not launch the song');
    await game.returnToMenu();
    $('#tourPlayBtn').click();
    await sleep(150);
    assert(game.mode === 'playing', 'First-run guidance repeated');
    await game.returnToMenu();
    $('#toggleTourSourceBtn').click();
    menus.showAppleMusicPlaylists([{name: 'Test playlist', id: 'A', trackCount: 2}]);
    inside('#applyAmPlaylistBtn', '#tourTabPanel');
    inside('#tourPlayBtn', '#tourTabPanel');
    assert($('#toggleTourSourceBtn').getAttribute('aria-expanded') === 'true', 'Source drawer closed');
  } else if (step === 'cover' || step === 'small-cover') {
    menus.hideAppleMusicPlaylistBar();
    const fixture = { ...tracks[0], id: 'local-fixture', sourceType: 'local', title: 'After Midnight' };
    campaign.setTourLibrary('Test pressing', [fixture]);
    menus.refreshCampaignViews();
    menus._selectVenue(menus.tourVenues[0]);
    await sleep(300);
    const img = $('#heroCover');
    assert(img.naturalWidth && !img.hidden && img.src === fixtureCover, 'Embedded artwork unavailable');
    inside('#heroCover', '.song-plate');
    inside('#heroTrackTime', '.song-plate');
    inside('#tourPlayBtn', '#tourTabPanel');
    assert(!JSON.stringify(campaign.state).includes('base64'), 'Cover saved in campaign');
    const setup = $('#tourTabPanel .rig-expand');
    setup.click();
    inside('#tourRig', '#tourTabPanel');
    inside('#tourPlayBtn', '#tourTabPanel');
    inside('.hero-gig-pill:last-child', '#heroGigPills');
    setup.click();
  } else if (step === 'fallback' || step === 'small-fallback') {
    menus._cycleVenueGig(1);
    assert($('#heroCover').hidden && !$('#heroCover').hasAttribute('src'), 'Old cover survived switch');
    campaign.setTourLibrary('Encore House Setlist', []);
    menus.refreshCampaignViews();
    menus._selectVenue(menus.tourVenues[0]);
  } else if (step === 'live') {
    menus.switchTab('live');
    assert($('#livePlayBtn').disabled, 'Implicit capture');
    $('.source-card:first-child').click();
    menus.setAudioApps(sources.slice(0, 1));
    menus.triggerPrimaryAction();
    assert($('#livePlayBtn').disabled && !calls.includes('startLiveTap'), 'Implicit fallback');
    menus.setAudioApps(sources);
    $('.source-card:first-child').click();
    inside('#livePlayBtn', '#liveTabPanel');
    inside('.source-card.selected', '#audioSourceList');
  } else if (step === 'unmuted') {
    $('[data-sync="unmuted"]').click();
    $('#livePlayBtn').click();
    await sleep(300);
    assert($('#hudSyncText').textContent === 'UNMUTED LIVE' && game.mode === 'playing', 'Wrong live mode');
    assert(!$('#hudLiveLock').offsetHeight, 'Lock visible under Unmuted Live');
    inside('#hudPauseBtn', '#hudLayer');
    menus.setNowPlaying({app: 'Apple Music', album: 'Radio Sessions', title: 'Test', artist: 'Band', trackKey: 'test'});
    await sleep(250);
    assert(!$('#hudLiveCover').hidden && $('#hudLiveCover').naturalWidth, 'Missing live cover');
    menus.setNowPlaying(null);
    assert($('#hudLiveCover').hidden, 'Stale live cover');
  } else if (step === 'settings') {
    await game.returnToMenu();
    $('[data-sync="exact"]').click();
    $('#openSettingsBtn').click();
    await sleep(25);
    assert($('#mainMenuOverlay').inert, 'Dialog focus leaked');
    inside('#settingsAutomixBtn', '#settingsOverlay');
  } else if (step === 'controls') {
    $('#tab-audio').dispatchEvent(new KeyboardEvent('keydown', {key: 'End', bubbles: true}));
    assert(document.activeElement === $('#tab-controls') && !$('#panel-controls').hidden, 'Settings keyboard navigation');
    for (const [tab, control] of [['gameplay', '#speedSlider'], ['graphics', '#qualityGroup'], ['controls', '#resetBindingsBtn']]) {
      $(`[data-settings-tab="${tab}"]`).click();
      inside(control, '#settingsOverlay');
    }
  } else if (step === 'button-settings') {
    $('#tab-gameplay').click();
    inside('#plainButtonsCheck', '#settingsOverlay');
    inside('#showHintsCheck', '#settingsOverlay');
    inside('#showTimingBarCheck', '#settingsOverlay');
    assert($('#showTimingBarCheck').checked, 'Timing feedback off by default');
    $('#showTimingBarCheck').click();
    assert(!menus._loadPrefs().showTimingBar && $('#hudTiming.hidden'), 'Disabled bar did not persist');
    $('#showTimingBarCheck').click();
    assert(menus._loadPrefs().showTimingBar && !$('#hudTiming.hidden'), 'Could not restore timing feedback');
    assert(!$('#plainButtonsCheck').checked, 'Changed the default accessibility cues');
    $('#plainButtonsCheck').click();
    assert(menus._loadPrefs().plainButtons && menus.settings.showHints, 'Plain buttons changed key labels');
  } else if (step === 'small-easy' || step === 'easy') {
    if (game.mode !== 'menu') await game.returnToMenu();
    menus.closeSettings();
    menus.switchTab('tour');
    await play(0);
    await sleep(500);
    assert(game._playFrame?.songTime === 4, 'No frame after switching back from Live');
    if (step === 'small-easy') {
      assert(!arena.notes.marks.visible && !arena.highway.marks.visible &&
        !$('.lane-hint[data-mark]'), 'Marked frets still visible');
    }
    result = checkHints();
  } else if (step === 'small-chords' || step === 'small-ready' || step.startsWith('chords-')) {
    // Freeze the same two- and three-fret shapes on each kit. Easy normally
    // has no chords, so exercise its narrower highway with a fixture too.
    const small = step.startsWith('small-');
    const index = small ? 0 : venues.indexOf(step.slice(7));
    await game.returnToMenu();
    await play(index);
    const kit = ['classic', 'brass_studs', 'crystal_prism', 'vinyl_45', 'vacuum_tube'][index];
    arena.setGear({ noteGem: kit });
    arena.setAccessibility({ ...menus.settings, reducedMotion: index === 3 });
    const last = rhythm.laneCount - 1;
    const first = last === 4 ? 1 : 0;
    // Two three-note runs separated by a regular fret earn exactly half a meter.
    const phrase = step === 'small-ready' ? Array.from({ length: 7 }, (_, i) =>
      ({ time: 1 + i * .4, lane: i % 3, isStarPower: i !== 3 })) : [];
    rhythm.loadChart({ notes: [
      ...phrase,
      { time: 4.065, lane: first }, { time: 4.065, lane: first + 2 },
      { time: 4.18, lane: last - 1 },
      { time: 4.31, lane: last }, { time: 4.31, lane: Math.floor(last / 2) }, { time: 4.31, lane: 0 },
      { time: 4.46, lane: 1, isStarPower: true, duration: .48 },
      { time: 4.63, lane: last }, { time: 4.8, lane: 0 },
    ] });
    for (const n of phrase) {
      rhythm.queueInput(n.time, 'fret', n.lane, true);
      rhythm.queueInput(n.time + .05, 'fret', n.lane, false);
    }
    await sleep(620);
    if (step === 'small-ready') assert(rhythm.starPowerCharge === .5, 'Ready must require two phrases');
    assert(arena.notes.kit === kit && arena.notes.chords.count === 2, 'Wrong chord hardware on ' + kit);
    assert(arena.notes.marks.visible !== small, 'Plain Buttons state changed');
    const expected = step === 'small-ready' ? '2× Overdrive' : small ? 'blue trails' : index === 1 ? 'linked frets' : '';
    if (expected) assert($('#hudBanner.show.kind-coach')?.textContent.includes(expected), 'Missing cue for ' + expected);
    result = kit + ' · ' + checkHints();
  } else if (step === 'house-chord') {
    await game.returnToMenu();
    await play(4);
    const chord = rhythm.notes.find((n, i, notes) => !n.isStarPower && n.time === notes[i + 1]?.time);
    assert(chord, 'No Expert chord in Overdrive Apex');
    for (const n of rhythm.notes) {
      if (n.time >= chord.time) break;
      rhythm.queueInput(n.time, 'fret', n.lane, true);
      rhythm.queueInput(n.time + .05, 'fret', n.lane, false);
    }
    game.clock.reset(chord.time - .065, 0);
    await sleep(820);
    assert(arena.notes.chords.visible, 'Missing House chart connector');
    result = checkHints();
  } else if (step === 'pause') {
    game.pauseGame();
    $('#pauseSettingsBtn').click();
    $('#tab-gameplay').click();
    assert($('#plainButtonsCheck').checked, 'Plain buttons lost on pause');
    $('#plainButtonsCheck').click();
    menus.closeSettings();
    const then = game.clock.at();
    await sleep(300);
    assert(arena.highway.marks.visible && $('.lane-hint[data-mark]'), 'Could not restore symbols during pause');
    assert(game.clock.at() === then && game.mode === 'paused', 'Pause clock advanced');
  } else if (step === 'songs') {
    await game.resumeGame();
    assert(game.mode === 'playing' && !$('#countIn').textContent, 'Resume did not complete');
    await game.returnToMenu();
    menus.switchTab('library');
    for (let i = 0; i < 4; i++) menus.handleConsoleNav('DPadDown', 'menu');
    inside('#trackList .selected', '#trackList');
    const query = $('#localSearchInput');
    query.value = 'not a track';
    query.dispatchEvent(new Event('input'));
    assert($('#libPlayBtn').disabled, 'Unlisted track still playable');
    menus.setTracks(tracks, tracks[0].id);
    inside('#trackList .selected', '#trackList');
    inside('#trackList .track-card:last-child', '#trackList');
  } else if (step === 'music') {
    menus.switchLibrarySource('apple_music');
    menus.setAppleMusicBrowserTracks('A', 'Test', [
      { ...tracks[1], sourceType: 'apple_music', id: 'am-ACDC' },
      { ...tracks[2], sourceType: 'apple_music', id: 'am-ABBA' },
    ]);
    await sleep(250);
    assert(!$('#songCover').hidden && $('#songCover').closest('.selected'), 'Missing song cover');
    menus._cycleTrack(1);
    assert($('#songCover').hidden, 'Apple Music artwork stale');
    menus._cycleTrack(-1);
    inside('#libPlayBtn', '#libraryTabPanel');
  } else if (step === 'wide-songs') {
    menus.switchLibrarySource('local');
    menus.switchTab('library');
    menus._cycleTrack(1);
    menus.settings.difficulty = 'easy';
    menus._syncRigDisplays();
    await sleep(150);
    assert(game._previewLanes === 3, 'Wrong preview for Easy');
    inside('#trackList .track-card:last-child', '#trackList');
  } else if (step === 'wide-settings') {
    $('#openSettingsBtn').click();
    await sleep(40);
    inside('#settingsAutomixBtn', '#settingsOverlay');
  } else if (step === 'gear-guitar') {
    menus.switchTab('gear');
    const cash = campaign.state.cash;
    const titanium = $('[data-item="overdrive_titanium"]');
    inside('[data-item="sunburst"]', '#gearItemsPane');
    inside('[data-item="overdrive_titanium"]', '#gearItemsPane');
    titanium.focus();
    await sleep(200);
    assert(arena.showcase.visible && arena.showcase.rack.current.group.name === 'overdrive_titanium',
      'Locked guitar did not preview on focus');
    titanium.click();
    assert(campaign.state.cash === cash && campaign.state.equippedGuitar === 'sunburst',
      'Preview spent cash or equipped a locked guitar');
    assert($('#menuErrorText').textContent.includes('25'), 'Missing star requirement');
    $('[data-item="molten_obsidian"]').dispatchEvent(new MouseEvent('mouseenter'));
    assert(arena.guitar === 'molten_obsidian', 'Mouse preview did not update the guitar');
  } else if (step === 'gear-gems') {
    menus.handleConsoleNav('DPadRight', 'menu');
    menus.handleConsoleNav('DPadUp', 'menu');
    await sleep(150);
    assert(arena.guitar === 'sunburst' && !arena.showcase.visible, 'Guitar preview leaked');
    assert(arena.notes.kit === 'vacuum_tube' && arena.highway.kit === 'vacuum_tube', 'Wrong controller preview');
    assert(arena.laneCount === 5 && arena.notes.normal.count >= 5, 'Vault needs a five-color preview');
    inside('[data-item="vacuum_tube"]', '#gearItemsPane');
  } else if (step === 'gear') {
    menus.switchTab('gear');
    menus._switchGearSubtab('venues');
    assert(arena.notes.kit === 'classic' && !arena.gearFocus, 'Gem preview leaked into stages');
    $('.venue-photo-card.locked').click();
    assert($('#menuErrorText').textContent.includes('preview only'), 'Missing lock explanation');
    menus.clearError();
    assert(campaign.state.equippedVenue === 'garage', 'Locked default');
  } else if (step === 'contract') {
    menus.switchTab('tour');
    $('.hero-gig-pill:last-child').click();
    assert(!$('#tourPlayBtn').disabled && $('#tourLiveSource').value === sources[1].id, 'Contract source lost');
  } else if (step === 'rehearsal') {
    menus.closeSettings();
    menus.switchTab('tour');
    $('#rehearseBtn').click();
    await sleep(200);
    assert(game.isPractice && game.practiceSection?.id === 'rehearsal' && game.telemetry.playbackRate === 0.7, 'Rehearsal failed');
  } else if (step === 'finale') {
    drawAt(charts[0].bigRockEnding.endTime - 0.6);
    assert(!$('#hudSoloFinish').textContent, 'Stale solo banner during finale');
    await sleep(150);
    assert($('.bre-sub').textContent.includes(game.input.getLaneHintLabels()[rhythm.finaleLanes[0]]), 'Finale cue does not match Easy');
    assert(!$('#breBonusVal').textContent, 'Empty bonus competes with finale');
    assert(!$('#hudBanner').classList.contains('show'), 'Earlier callout overlaps finale');
    assert(getComputedStyle($('#hudBanner')).visibility === 'hidden', 'Fading callout overlaps finale');
  } else if (step === 'results') {
    game._finishSession('completed');
    assert(!$('.result-star.earned') && !$('.reward-chip'), 'Idle play rewarded');
    assert(!$('#resultsPracticeBtn').classList.contains('hidden'), 'Missing practice target');
  } else if (step === 'practice') {
    $('#resultsPracticeBtn').click();
    await sleep(200);
    const select = $('#practiceSectionSelect');
    assert(game.isPractice && select.selectedIndex > 0, 'Wrong practice section');
    select.focus();
    select.dispatchEvent(new Event('change'));
    assert(document.activeElement !== select, 'Selector kept gameplay focus');
  } else if (step === 'encore') {
    await game.returnToMenu();
    await game.startCampaignGig(menus.tourVenues[0].gigs[0], { ...menus.settings });
    // Replay a real chart with a deliberate gap and send a repeated end event.
    finishOpener({ leaveGap: true });
    const cash = campaign.state.cash;
    game._finishSession('completed');
    assert(cash > 0 && cash === campaign.state.cash && $('.result-star.earned'), 'Tour award not settled once');
    await sleep(1450);
    inside('#resultsNextBtn', '#resultsOverlay');
    inside('#resultsTicketBtn', '#resultsOverlay');
  } else if (step === 'ticket') {
    $('#resultsTicketBtn').click();
    for (let i=0; i<40 && $('#ticketSaveBtn').disabled; i++) await sleep(100);
    assert(!$('#ticketSaveBtn').disabled, 'Ticket unavailable: ' + $('#ticketStatus').textContent);
    inside('#ticketCanvas', '#ticketOverlay');
    for (const key of ['Copy','Text','Save','Share']) {
      $('#ticket' + key + 'Btn').click();
      await sleep(80);
    }
    assert(window.printedTicket?.png && challengeText?.includes($('#ticketCode').textContent), 'Ticket export mismatch');
    $('#ticketCloseBtn').click();
    $('#resultsTicketBtn').click();
  } else if (step === 'small-ticket') {
    inside('#ticketCanvas', '#ticketOverlay');
    inside('#ticketShareBtn', '#ticketOverlay');
    inside('#ticketCloseBtn', '#ticketOverlay');
  } else if (step === 'small-encore') {
    $('#ticketCloseBtn').click();
    await sleep(50);
    inside('#resultsNextBtn', '#resultsOverlay');
    inside('#resultsTicketBtn', '#resultsOverlay');
  } else if (step === 'next-gig') {
    menus.playResultsPrimary();
    await sleep(330);
    assert(game.mode === 'playing' && game.activeGig?.venueId === 'club', 'Newly unlocked show did not launch');
  } else if (step === 'challenge') {
    await game.returnToMenu();
    $('#openChallengeBtn').click();
    const field = $('#challengeInput');
    field.value = challengeText;
    field.dispatchEvent(new Event('input'));
    assert(!$('#challengePlayBtn').disabled, 'Ticket text should launch a challenge');
    inside('#challengePlayBtn', '#challengeOverlay');
  } else if (step === 'challenge-play') {
    $('#challengePlayBtn').click();
    await sleep(300);
    assert(game.mode === 'playing' && game.transport.params.challenge?.score > 0 &&
      game.currentTrackMeta.trackKey === tracks[0].id && !game.activeGig, 'Challenge did not restore score and track');
  } else if (step === 'challenge-result') {
    const progress = JSON.stringify(campaign.state.completedGigs);
    finishOpener();
    await sleep(900);
    assert($('#resultsEncoreTitle').textContent === 'Challenge won', 'Challenge result missing');
    assert(progress === JSON.stringify(campaign.state.completedGigs), 'Challenge changed Tour progress');
    assert($('#resultsCalibrateBtn').classList.contains('hidden'), 'Perfect run suggested calibration');
    assert($('#resultsKicker').textContent === 'EVERY NOTE PERFECT' &&
      $('#resultsPracticeBtn').classList.contains('hidden'), 'Perfect run suggested corrective practice');
  } else if (step === 'timing') {
    await game.returnToMenu();
    await game.startCampaignGig(menus.tourVenues[0].gigs[0], { ...menus.settings });
    finishOpener({ delay: .072 });
    await sleep(900);
    inside('#resultsCalibrateBtn', '#resultsOverlay');
    $('#resultsCalibrateBtn').click();
    await sleep(50);
    assert(document.activeElement === $('#calTap'), 'Timing help did not focus calibration');
    const before = menus.settings.calibrationMs;
    menus.calibration.suggest(70);
    assert(menus.settings.calibrationMs === before, 'Timing adjusted before confirmation');
    inside('#calApply', '#settingsOverlay');
    $('#calApply').click();
    assert(menus.settings.calibrationMs === 70 && $('#calApply').textContent === 'Undo', 'Could not apply timing');
    $('#calApply').click();
    assert(menus.settings.calibrationMs === before, 'Could not restore timing');
    menus.closeSettings();
  } else if (step.startsWith('compare-')) {
    await game.returnToMenu();
    const venueId = step.slice(8);
    await game.startLocalTrack({ ...menus.settings, trackId: tracks[4].id, difficulty: 'expert', venueId });
    assert(game.mode === 'playing', 'Expert venue check failed');
    for (const n of rhythm.notes) {
      if (n.time > 8.25) break;
      rhythm.queueInput(n.time, 'fret', n.lane, true);
      rhythm.queueInput(n.time + 0.05, 'fret', n.lane, false);
    }
    drawAt(8.25);
    assert(rhythm.streak >= 30 && $('#hudMultDial.full-combo'), 'Missing Expert comparison streak');
    await sleep(1050);
    result = checkHints();
  } else if (step === 'medium-mix') {
    await game.returnToMenu();
    await game.startLocalTrack({ ...menus.settings, trackId: mediumMix.track.id, venueId: 'club',
      instrument: 'full', difficulty: 'medium' });
    assert(game.mode === 'playing' && rhythm.laneCount === 4 && game._activeInstrument === 'full',
      'Wrong Full Mix setup');
    assert(rhythm.notes.length > 60 && rhythm.notes.every((note,i,arr) =>
      i === 0 || note.time - arr[i - 1].time >= .399), 'Unexpected Full Mix spacing');
    for (const note of rhythm.notes) {
      if (note.time > 8) break;
      rhythm.queueInput(note.time, 'fret', note.lane, true);
      rhythm.queueInput(note.time + .06, 'fret', note.lane, false);
    }
    drawAt(8);
    await sleep(640);
    result = checkHints();
  } else if (step === 'plain-buttons') {
    game.pauseGame();
    $('#pauseSettingsBtn').click();
    $('#tab-gameplay').click();
    $('#plainButtonsCheck').click();
    $('#showHintsCheck').click();
    menus.closeSettings();
    await game.resumeGame();
    drawAt(8);
    await sleep(200);
    assert(!arena.notes.marks.visible && !arena.highway.marks.visible &&
      $('.lane-hint').getBoundingClientRect().width === 0, 'Could not turn off both cues');
  } else if (step === 'blackout') {
    await game.returnToMenu();
    $('#openSettingsBtn').click();
    $('#tab-gameplay').click();
    $('#plainButtonsCheck').click();
    $('#showHintsCheck').click();
    menus.closeSettings();
    await game.startCampaignGig(menus.tourVenues[2].gigs[0], { ...menus.settings });
    assert(rhythm.modifier === 'blackout', 'Missing Tour modifier');
    drawAt(6);
    await sleep(500);
    result = checkHints();
  } else if (step.startsWith('play-')) {
    await game.returnToMenu();
    await play(venues.indexOf(step.slice(5)));
    drawAt(4);
    await sleep(600);
    result = checkHints();
  } else if (venues.includes(step)) {
    if ($('.show-curtain')) window.dispatchEvent(new Event('encore:controller'));
    await game.returnToMenu();
    for (let i = 0; i < 4; i++) campaign.state.completedGigs['fixture-' + i] = { stars: 5 };
    menus.refreshCampaignViews();
    menus._selectVenue(menus.tourVenues.find(v => v.id === step));
    await sleep(850);
  } else if (['performance', 'balanced', 'ultra'].includes(step)) {
    await game.returnToMenu();
    menus.settings.graphicsQuality = step;
    game._applySettings(menus.settings);
    await play(4);
    // Stress the ember channels and braided ribbon on the same Stadium replay.
    arena.setGear({ fretboardSkin: 'obsidian', flameTheme: 'plasma' });
    await sleep(550);
    result = checkHints() + ' ' + await benchmark();
  } else if (step === 'dim') {
    game._applySettings({ ...menus.settings, dimStage: true, reducedMotion: true });
  }
  if (!step.includes('fx2-')) await sleep(300);
  assert(!errors.length, errors.slice(0, 3).join('\n'));
  return result || (innerWidth + '×' + innerHeight);
};

return ['small', 'soundcheck', 'hold', 'count-in', 'source', 'small-cover', 'small-fallback', 'live', 'unmuted', 'settings', 'controls', 'button-settings', 'small-easy', 'small-chords', 'small-ready', 'pause', 'songs', 'music', 'gear-guitar', 'gear-gems', 'gear', 'contract',
  'tour', 'cover', 'fallback', 'wide-songs', 'wide-settings', 'rehearsal', 'easy', 'finale', 'results', 'practice', 'encore', 'ticket', 'small-ticket', 'small-encore', 'next-gig', 'challenge', 'challenge-play', 'challenge-result', 'timing', ...venues,
  ...venues.map(v => 'chords-' + v), 'house-chord', ...venues.map(v => 'play-' + v), ...venues.map(v => 'compare-' + v), 'medium-mix', 'plain-buttons', 'blackout', 'performance', 'balanced', 'ultra', 'dim'];
