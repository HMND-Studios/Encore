const categories = ['Audio', 'Gameplay', 'Graphics', 'Controls'];

function category(label) {
  const id = label.toLowerCase();
  const selected = id === 'audio';
  return `<button role="tab" id="tab-${id}" data-settings-tab="${id}" aria-controls="panel-${id}"
    tabindex="${selected ? 0 : -1}" aria-selected="${selected}">${label}</button>`;
}

function toggle(id, label) {
  return `<label class="amp-switch">
    ${label}
    <input type="checkbox" role="switch" id="${id}" />
    <span aria-hidden="true"></span>
  </label>`;
}

export const overlayTemplate = `
  <div class="modal-backdrop amp-overlay hidden" id="pauseOverlay">
    <section class="amp-panel pause-panel">
      <div class="amp-kicker">Paused</div>
      <h2 class="amp-title" id="pauseTrackName"></h2>
      <div class="pause-actions">
        <button class="amp-primary" id="resumeBtn">Resume</button>
        <button id="restartBtn">Restart track <kbd>R</kbd></button>
        <button id="pauseFullSongBtn" class="hidden">Play Full Song <kbd>X</kbd></button>
        <button id="pauseSettingsBtn">Settings</button>
        <button id="quitToMenuBtn">Return to Stage Hub</button>
      </div>
    </section>
  </div>

  <div class="modal-backdrop amp-overlay hidden" id="settingsOverlay">
    <section class="amp-panel settings-panel">
      <h2 class="amp-title">Settings</h2>
      <div class="settings-tabs" role="tablist" aria-label="Settings category" aria-orientation="vertical">
        ${categories.map(category).join('')}
      </div>
      <div class="settings-pages">
        <div role="tabpanel" id="panel-audio" data-settings-panel="audio" aria-labelledby="tab-audio">
          <label class="amp-range" for="volSlider">
            Master volume <strong aria-hidden="true" id="volValLabel"></strong>
            <input type="range" id="volSlider" min="0" max="120" step="2" value="92" />
          </label>
          <label class="amp-range" for="calSlider">
            Timing offset <strong aria-hidden="true" id="calValLabel"></strong>
            <input type="range" id="calSlider" min="-180" max="180" step="5" value="0"
              title="Negative offsets advance notes, positive offsets delay them." />
          </label>
          <div class="calibration">
            <span class="cal-lane" aria-hidden="true"><i id="calRing"></i><i id="calBeat"></i></span>
            <button id="calTap" class="amp-link">Calibrate</button>
            <span role="status" id="calHint">Tap as the bar reaches the ring.</span>
            <button id="calApply" class="amp-link hidden"></button>
          </div>
          ${toggle('autoPauseStreamCheck', 'Auto-pause music')}
          ${toggle('menuAudioCheck', 'Menu sounds & previews')}
          ${toggle('localCountInCheck', 'Four-beat count-in for imports')}
          <button id="settingsAutomixBtn" class="amp-link">AutoMix &amp; Crossfade guide</button>
        </div>

        <div role="tabpanel" id="panel-gameplay" data-settings-panel="gameplay" aria-labelledby="tab-gameplay" hidden>
          <label class="amp-range" for="speedSlider">
            Highway speed <strong aria-hidden="true" id="speedValLabel"></strong>
            <input type="range" id="speedSlider" min="0.75" max="1.35" step="0.05" value="1.00" />
          </label>
          ${toggle('noFailCheck', 'No-Fail except in Sudden Death')}
          ${toggle('plainButtonsCheck', 'Plain buttons (no shapes)')}
          ${toggle('showHintsCheck', 'Show key and controller labels')}
          ${toggle('showTimingBarCheck', 'Show early and late timing bar')}
        </div>

        <div role="tabpanel" id="panel-graphics" data-settings-panel="graphics" aria-labelledby="tab-graphics" hidden>
          <div class="quality-label">Graphics quality <strong id="qualityValLabel"></strong></div>
          <div class="amp-options" id="qualityGroup" role="group" aria-label="Graphics quality">
            <button data-quality="performance">Performance<small>No bloom</small></button>
            <button data-quality="balanced">Balanced<small>Bloom</small></button>
            <button data-quality="ultra">Ultra<small>High detail</small></button>
          </div>
          ${toggle('reducedMotionCheck', 'Reduce motion and flashes')}
          ${toggle('dimStageCheck', 'Dim stage behind notes')}
        </div>

        <div role="tabpanel" id="panel-controls" data-settings-panel="controls" aria-labelledby="tab-controls" hidden>
          <div class="amp-options remap-tabs" role="group" aria-label="Input device">
            <button data-device="gamepad">Gamepad</button>
            <button data-device="keyboard">Keyboard</button>
          </div>
          <div class="preset-title">Input presets</div>
          <div id="inputPresets" class="amp-options" role="group" aria-label="Input presets"></div>
          <p role="status" id="remapStatusText"></p>
          <div id="remapList"></div>
          <div class="bindings-footer">
            <button class="amp-link" id="resetBindingsBtn">Reset default bindings</button>
            <span id="restartHelp"></span>
          </div>
        </div>
      </div>
      <button class="amp-link" id="stageSettings">Stage Link</button>
      <button class="amp-primary" id="closeSettingsBtn">Done</button>
    </section>
  </div>

  <div class="modal-backdrop amp-overlay hidden" id="resultsOverlay">
    <section class="amp-panel results-panel">
      <header class="results-header">
        <div>
          <div class="amp-kicker">
            <span id="resultsKicker"></span>
            <span class="hidden" id="resultsRecordBadge">New personal best</span>
          </div>
          <h2 class="amp-title" id="resultsTrackTitle"></h2>
          <p id="resultsMode"></p>
        </div>
        <div class="score-line">
          <div id="resultsStars" role="img"></div>
          <strong id="resultsScore"></strong><small id="resultsDelta"></small>
        </div>
      </header>
      <section id="stageSummary" hidden>
        <b>Stage Link Co-Op</b><strong id="stageTotal"></strong>
        <span id="stageOne"></span><span id="stageTwo"></span>
      </section>
      <div class="results-analysis">
        <section id="resultsSections" class="hidden">
          <div class="analysis-label"><h3>Section accuracy</h3><span>Select to practice</span></div>
          <div id="sectionRows"></div>
        </section>
        <section class="results-summary">
          <dl class="score-stats">
            <div><dt>Accuracy</dt><dd id="resAcc"></dd></div>
            <div><dt>Max streak</dt><dd id="resStreak"></dd></div>
            <div><dt>Perfect</dt><dd id="resPerfect"></dd></div>
            <div><dt>Great</dt><dd id="resGreat"></dd></div>
            <div><dt>Good</dt><dd id="resGood"></dd></div>
            <div><dt>Missed</dt><dd id="resMiss"></dd></div>
          </dl>
          <div class="analysis-label"><h3>Hit timing</h3><span id="timingOffset"></span></div>
          <div id="timingPlot" role="img"></div>
          <div class="timing-key"><span>Early</span><span>On beat</span><span>Late</span></div>
        </section>
      </div>
      <div class="hidden" id="resultsRewards"></div>
      <div class="results-coach">
        <p id="resultsNote"></p>
        <button id="resultsPracticeBtn" class="hidden">Practice section</button>
        <button id="resultsCalibrateBtn" class="hidden">Calibrate</button>
      </div>
      <div class="hidden" id="resultsEncore">
        <div>
          <strong id="resultsEncoreTitle"></strong>
          <div id="resultsEncoreDetail"></div>
        </div>
      </div>
      <div class="results-actions">
        <button class="amp-primary" id="replayTrackBtn">Play again <kbd>R</kbd></button>
        <button id="resultsTicketBtn" class="hidden">Concert ticket</button>
        <button id="resultsMenuBtn">Stage Hub</button>
        <button id="resultsNextBtn" class="amp-primary hidden">Play next gig</button>
      </div>
    </section>
  </div>

  <div class="modal-backdrop amp-overlay hidden" id="ticketOverlay">
    <section class="amp-panel ticket-panel">
      <div class="amp-kicker">
        Concert ticket
        <label class="hidden" id="ticketTitleChoice"><input type="checkbox" id="ticketShowTitle"> Show song title</label>
        <button id="ticketCloseBtn">Back to results</button>
      </div>
      <canvas id="ticketCanvas" role="img" width="1440" height="800"></canvas>
      <p id="ticketFallback" class="hidden"></p>
      <div class="ticket-status">
        <span role="status" id="ticketStatus"></span>
        <code id="ticketCode"></code>
      </div>
      <div class="results-actions">
        <button id="ticketCopyBtn" data-ticket="copy" class="amp-primary">Copy image</button>
        <button id="ticketTextBtn" data-ticket="text">Copy text</button>
        <button id="ticketSaveBtn" data-ticket="save">Save PNG</button>
        <button id="ticketShareBtn" data-ticket="share">Share…</button>
      </div>
    </section>
  </div>

  <div class="modal-backdrop amp-overlay hidden" id="challengeOverlay">
    <form class="amp-panel challenge-panel" id="challengeForm">
      <div class="amp-kicker">Encore House Band · Offline</div>
      <h2 class="amp-title">Beat my score</h2>
      <label for="challengeInput">Enter a code, link or full ticket text.</label>
      <input id="challengeInput" type="text" maxlength="512" spellcheck="false"
        autocomplete="off" placeholder="E1-… or E2-…" data-dialog-focus>
      <p class="challenge-hint">Drop or paste a Concert Ticket PNG here to preview it.</p>
      <div id="challengeSummary" role="status"></div>
      <section id="rivalHistory" class="hidden">
        <div class="analysis-label"><h3>Recent rivals</h3><span>Select to rematch</span></div>
        <div id="recentRivals"></div>
      </section>
      <div class="results-actions">
        <button type="submit" id="challengePlayBtn" class="amp-primary" disabled>Play challenge</button>
        <button type="button" id="challengeCloseBtn">Cancel</button>
      </div>
    </form>
  </div>
`;
