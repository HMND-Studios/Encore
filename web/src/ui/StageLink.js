import { StageLinkCoopEngine } from '../game/StageLinkCoopEngine.js';

const title = slot => slot === 'playerOne' ? 'P1 Remote' : 'P2 Co-Op';
const instruments = { guitar: 'Lead Guitar', bass: 'Bass', drums: 'Drums', full: 'Full Mix' };
const points = n => n.toLocaleString();

export const stageTemplate = `
<dialog id="stagePanel" class="amp-panel" aria-labelledby="stageTitle">
  <header><h2 id="stageTitle" class="amp-title">Stage Link</h2><button id="stageClose">Done</button></header>
  <p id="stageHelp">On iPhone, open Duo → Stage Link. Enter this code or select your Mac.</p>
  <label class="stage-host">Host Stage Link <input id="stageHost" type="checkbox" role="switch"></label>
  <section id="stageRoom" hidden>
    <div class="stage-code"><small>MAC CODE</small><strong id="stageCode"></strong></div>
    <div id="stageDevice"><span id="stagePhone"></span><b id="stageRTT"></b></div>
    <div id="stageInvite" hidden><button id="stageDecline">Decline</button><button id="stageAccept" class="amp-primary">Accept</button></div>
    <div id="stageConnected" hidden>
      <label>Player slot <select id="stageSlot">
        <option value="playerTwo">Player 2 Co-Op</option><option value="playerOne">Player 1 Remote</option>
      </select></label>
      <button id="stageDisconnect">Disconnect</button>
    </div>
  </section>
  <p id="stageNotice" role="status"></p>
</dialog>
<aside id="stageWing" hidden>
  <header><b id="stagePlayer"></b><span id="stagePart"></span></header>
  <strong id="stagePoints"></strong>
  <div id="stageCombo"></div>
  <canvas id="stageNeck" width="420" height="168" aria-label="Player two incoming notes"></canvas>
  <div id="stageBand"></div>
</aside>
<div id="stageLoss" role="status" hidden>Stage Link · Connection lost</div>`;

export class StageLink {
  constructor(game) {
    this.game = game;
    this.engine = new StageLinkCoopEngine(game.rhythm);
    this.lastSent = -Infinity;
    this.lastActivity = -Infinity;
    this.lastAck = -Infinity;
    document.body.insertAdjacentHTML('beforeend', stageTemplate);
    const $ = this.$ = id => document.getElementById(id);
    this.panel = $('stagePanel');
    this.ctx = $('stageNeck').getContext('2d');
    $('stageHub').onclick = $('stageSettings').onclick = () => this.panel.showModal();
    this.panel.onkeydown = event => event.stopPropagation();
    $('stageClose').onclick = () => this.panel.close();
    $('stageHost').onchange = e => this.send(e.target.checked ? 'start' : 'stop');
    $('stageSlot').onchange = e => this.send('slot', { slot: e.target.value });
    $('stageDisconnect').onclick = () => this.send('disconnect');
    $('stageAccept').onclick = () => this.send('accept');
    $('stageDecline').onclick = () => this.send('decline');
    this.help = $('stageHelp').textContent;
    if (!game.bridge.isNative) {
      $('stageHost').disabled = true;
      $('stageHelp').textContent = 'Open Encore for Mac to connect an iPhone on your local network.';
    }
    window.__onNativeStageLink = event => this.receive(event);
  }

  send(command, detail = {}) { this.game.bridge.fire('stageLink', { command, ...detail }); }

  applied({ timestampMs, pressed, kind }) {
    const now = performance.now();
    if (kind === 'whammy' || pressed === false || now - this.lastAck < 100) return;
    this.lastAck = now;
    this.send('applied', { timestampMs });
  }

  receive(event) {
    const { $, game, engine } = this;
    const { type, slot, name, input } = event;
    switch (type) {
      case 'hosting':
        this.hosting = true;
        $('stageHub').classList.add('hosting');
        $('stageHelp').textContent = this.help;
        $('stageHost').disabled = false;
        $('stageHost').checked = true;
        $('stageRoom').hidden = false;
        $('stageCode').textContent = event.code;
        $('stagePhone').textContent = 'Waiting for iPhone';
        $('stageNotice').textContent = '';
        break;
      case 'waiting':
        $('stageNotice').textContent = event.reason;
        break;
      case 'invite':
        $('stageInvite').hidden = false;
        $('stagePhone').textContent = name + ' · ' + title(slot);
        if (game.mode !== 'playing' && !this.panel.open) this.panel.showModal();
        else if (game.mode === 'playing') game.hud.showBanner('Stage Link invite · Pause to accept in Settings', 'coach');
        break;
      case 'cancelInvite':
        $('stageInvite').hidden = true;
        $('stagePhone').textContent = 'Waiting for iPhone';
        break;
      case 'connected':
      case 'slot':
        this.name = name ?? this.name;
        // A show can start between the last status push and a slot event.
        if (!engine.assign(slot, this.name, { mode: game.mode, hostApproved: event.hostApproved })) {
          this.send('slot', { slot: engine.slot });
          return;
        }
        if (['playing', 'paused', 'resuming'].includes(game.mode)) engine.join(this.name);
        $('stageInvite').hidden = $('stageLoss').hidden = true;
        $('stageConnected').hidden = false;
        $('stagePhone').textContent = this.name;
        $('stageHub').textContent = 'Stage Link · ' + title(slot);
        $('stageSlot').value = slot;
        $('stagePlayer').textContent = 'P2 · ' + this.name;
        this.lastSent = -Infinity;
        this.lastStatus = null;
        break;
      case 'rtt':
        $('stageRTT').textContent = event.rtt.toFixed(1) + ' ms';
        break;
      case 'releaseAll': engine.release(); break;
      case 'lost':
      case 'stopped':
        engine.assign(null);
        $('stageWing').hidden = $('stageConnected').hidden = $('stageInvite').hidden = true;
        $('stageLoss').hidden = type !== 'lost' || game.mode !== 'playing';
        $('stageRTT').textContent = '';
        $('stagePhone').textContent = 'Connection lost · Rejoin on iPhone';
        $('stageHub').textContent = type === 'lost' ? 'Stage Link · Lost' : 'Stage Link';
        if (type === 'stopped') {
          this.hosting = $('stageHost').checked = false;
          $('stageHub').classList.remove('hosting');
          $('stageRoom').hidden = true;
          $('stageNotice').textContent = event.reason ?? '';
        }
        break;
      case 'input': {
        if (!engine.slot || input?.slot !== engine.slot ||
            !['fret', 'tapFret', 'strum', 'whammy', 'starPower', 'pause'].includes(input.kind)) return;
        this.lastActivity = performance.now();
        // Calibrate on native receipt, then apply the bounded phone offset.
        // Using a backdated edge as a clock sample biases the first hit.
        const receipt = event.receivedAt ?? event.hostTime;
        const age = Math.max(0, Math.min(80, (receipt - event.hostTime) * 1000 || 0));
        const ms = game.clock.nativeTime(receipt) - age;
        if (game._seeking || ms < game.clock.startMs || this.panel.open) return;
        if (input.kind === 'pause') {
          if (engine.coop) {
            if (game.mode === 'playing') engine.togglePause();
            return;
          }
          engine.release();
          if (game.mode === 'playing') game.pauseGame();
          else if (game.mode === 'paused' && !game.menus.isSettingsOpen()) game.resumeGame();
          return;
        }
        if (game.mode !== 'playing') return;
        const time = game.clock.at(ms);
        if (time == null || (game._localCountIn && time < 0)) return;
        if (engine.input(input, time) && !engine.coop && input.pressed &&
            ((input.kind === 'tapFret' && game.rhythm.playStyle !== 'tap') ||
             (input.kind === 'fret' && game.rhythm.playStyle !== 'strum'))) {
          game.round?.markRulesChanged();
        }
        break;
      }
    }
  }

  tick(now) {
    const { $, game, engine } = this;
    if (!this.hosting) return;
    const playing = game.mode === 'playing';
    if (playing && engine.coop && !engine.second) engine.join(this.name);
    if (!playing) $('stageLoss').hidden = true;
    const show = playing && engine.coop && !!engine.second;
    $('stageWing').hidden = !show;
    if (show) this.draw(engine.second);
    if (this.lastMode === game.mode && now - this.lastSent < 100) return;
    this.lastMode = game.mode;
    this.lastSent = now;
    $('stageDevice').classList.toggle('active', now - this.lastActivity < 250);
    if (show) {
      const q = engine.second;
      $('stagePart').textContent = engine.paused ? 'Paused' : instruments[game._activeInstrument] ?? 'Guitar';
      $('stagePoints').textContent = points(q.score);
      $('stageCombo').textContent = q.streak + ' streak   ·   ' + q.multiplier + '×   ·   ★ ' + Math.round(q.starPowerCharge * 100) + '%';
      $('stageBand').textContent = (engine.overdrive ? '8× BAND OVERDRIVE' : 'BAND SCORE') + '  ' + points(engine.bandScore);
      $('stageWing').classList.toggle('boost', engine.overdrive);
    }
    const p = engine.player ?? game.rhythm;
    const inShow = playing || ['results', 'paused', 'resuming'].includes(game.mode);
    const playerPaused = engine.paused && playing;
    const data = {
      songTitle: inShow ? game.currentTrackMeta?.title ?? '' : '',
      state: playerPaused ? 'paused' : game.mode, playerPaused, slot: engine.slot ?? 'playerTwo',
      lanes: Math.round(inShow ? p.laneCount : game._previewLanes || p.laneCount),
      score: inShow ? Math.round(p.score) : 0,
      streak: inShow ? Math.round(p.streak) : 0, multiplier: inShow ? Math.round(p.multiplier) : 1, rock: inShow ? p.rockMeter : 1,
      starPowerCharge: inShow ? p.starPowerCharge : 0, starPowerActive: inShow && p.starPowerActive,
      bandOverdrive: inShow && engine.overdrive, inputMode: inShow ? game.rhythm.playStyle : game.menus.settings.playStyle,
    };
    const key = JSON.stringify(data);
    if (key !== this.lastStatus) this.send('status', data);
    this.lastStatus = key;
  }

  draw(q) {
    const ctx = this.ctx, w = 420 / q.laneCount;
    const colors = ['#38ed74', '#ff464c', '#ffda39', '#4daaff', '#ff9130'];
    ctx.clearRect(0, 0, 420, 168);
    for (let lane = 0; lane < q.laneCount; lane++) {
      ctx.fillStyle = '#ffffff18';
      ctx.fillRect(lane * w, 0, 2, 168);
      ctx.fillStyle = colors[lane];
      ctx.globalAlpha = q.fretsPressed[lane] ? 1 : .48;
      ctx.fillRect(lane * w + 4, 142, w - 8, q.fretsPressed[lane] ? 22 : 6);
    }
    ctx.globalAlpha = 1;
    const time = q.getAdjustedTime(q.songTime);
    for (const n of q.getVisibleNotes()) {
      if (n.missed) continue;
      const x = (n.lane + .5) * w, y = 145 - (n.time - time) * 110;
      ctx.fillStyle = colors[n.lane];
      if (n.duration) ctx.fillRect(x - 6, y - n.duration * 110, 12, n.duration * 110);
      ctx.fillRect(x - w * .34, y - 7, w * .68, 14);
      if (n.isStarPower) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(x - w * .21, y - 3, w * .42, 6);
      }
    }
  }

  results() {
    const { engine, $ } = this;
    const summary = $('stageSummary');
    summary.hidden = !engine.played;
    if (!engine.played) return;
    const stats = p => points(p.score) + '  ·  ' + p.getAccuracy() + '%  ·  ' + p.maxStreak + ' best';
    $('stageTotal').textContent = 'Band score  ' + points(engine.bandScore);
    $('stageOne').textContent = 'P1   ' + stats(engine.primary);
    $('stageTwo').textContent = (engine.coop ? 'P2   ' : 'P2 · Partial   ') + stats(engine.second);
  }
}
