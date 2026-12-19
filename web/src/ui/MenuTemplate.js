import { overlayTemplate } from './OverlayTemplate.js';

export const menuTemplate = `
      <div class="console-hub" id="mainMenuOverlay">
        <!-- Floating Top-Right Status Strip (leaves macOS traffic lights + 3D stage clear) -->
        <div class="console-top-bar">
          <div class="console-top-spacer"></div>
          <div class="console-top-cluster">
            <div class="controller-pill" id="controllerPill">
              <span class="ctrl-dot"></span>
              <span id="controllerPillText">Keyboard</span>
            </div>
            <div class="tour-stats-pill" id="tourStatsPill">
              <span class="stat-star">★ <strong id="topStarsCount">0</strong></span>
              <span class="stat-sep">|</span>
              <span class="stat-cash">$<strong id="topCashCount">0</strong></span>
            </div>
            <button class="chrome-btn small" id="openChallengeBtn">Challenge</button>
            <button class="chrome-btn small" id="stageHub">Stage Link</button>
            <button class="chrome-btn small" id="openSettingsBtn">Settings</button>
            <button class="chrome-btn small" id="fullscreenBtn">Fullscreen</button>
          </div>
        </div>

        <!-- Main Open Stage Workspace (Left floating blades + refined cards; Right ~58% open to live 3D stage!) -->
        <div class="console-stage-grid">
          <div class="console-left-column" id="consoleLeftCol">
            <!-- Top-Left ENCORE Forged Chrome Crest -->
            <div class="console-brand">
              <img src="./assets/logo-emblem.png" class="console-logo-img" alt="ENCORE" />
            </div>

            <nav class="nav-blades steel-rail" id="navBlades" aria-label="Main">
              <button class="nav-blade active" data-tab="tour" aria-pressed="true" title="World Tour">Tour</button>
              <button class="nav-blade" data-tab="library" aria-pressed="false" title="Songs &amp; Apple Music">Songs</button>
              <button class="nav-blade" data-tab="live" aria-pressed="false" title="Live Mac Audio">Live</button>
              <button class="nav-blade" data-tab="gear" aria-pressed="false" title="Gear &amp; Hall of Fame">Gear</button>
            </nav>

            <section class="console-card hero-gig-card" id="tourTabPanel" aria-label="World Tour">
              <button class="setlist-source" id="toggleTourSourceBtn" aria-expanded="false" aria-controls="tourSourceDrawer">
                <span id="tourSourceLabel">House Setlist</span>
              </button>
              <!-- Collapsible Clean 3-Option Tour Source Chooser -->
              <div class="tour-source-drawer hidden" id="tourSourceDrawer">
                <div class="source-choice-row">
                  <button class="source-choice-btn" id="connectAppleMusicBtn">
                    <strong>Apple Music</strong>
                    <span id="tourAmStatusSub">Pick a playlist</span>
                  </button>
                  <button class="source-choice-btn" id="scanFolderBtn">
                    <strong>Mac Folder</strong>
                    <span>MP3 / WAV / M4A</span>
                  </button>
                  <button class="source-choice-btn" id="resetHouseTourBtn">
                    <strong>House Setlist</strong>
                    <span>Built-in stems</span>
                  </button>
                </div>
                <div class="am-playlist-bar hidden" id="amPlaylistBar">
                  <select class="am-select" id="amPlaylistSelect" aria-label="Tour playlist"></select>
                  <button class="mini-glass-btn accent" id="applyAmPlaylistBtn">Use in Tour</button>
                </div>
              </div>

              <div class="song-plate">
                <img id="heroCover" class="album-cover" alt="" hidden>
                <h2 class="hero-gig-title" id="heroGigTitle"></h2>
                <div id="heroGigVenueName"></div>
                <div class="song-stats">
                  <span id="heroTrackTime"></span>
                  <span id="heroGigBadges"></span>
                </div>
              </div>

              <div class="hero-gig-pills" id="heroGigPills"></div>

              <div class="gig-coach">
                <button id="gigCoach" disabled></button>
                <select class="am-select hidden" aria-label="Live contract audio source" id="tourLiveSource"></select>
                <button class="mini-glass-btn accent hidden" id="rehearseBtn">Rehearse at 70%</button>
              </div>
              <div class="inline-steppers steel-rail">
                <button class="stepper-pill" id="stepInstrumentBtn" title="Click or press Y on controller to cycle instrument focus">
                  <span class="st-val" id="stepInstrumentVal">Guitar</span>
                </button>
                <button class="stepper-pill" id="stepDiffBtn" title="Tour venue tier difficulty">
                  <span class="st-val" id="stepDiffVal">Easy</span><small id="stepDiffMin"></small>
                </button>
                <button class="stepper-pill" id="stepStyleBtn" title="Toggle Tap Mode (gamepad-friendly) vs Strum Mode (classic)">
                  <span class="st-val" id="stepStyleVal">Tap</span>
                </button>
                <button class="rig-expand" aria-controls="tourRig" aria-expanded="false" aria-label="Song setup" title="Dynamic Heat, modifier and timing">›</button>
              </div>

              <!-- Compact Heat + Modifier Micro Bar -->
              <div class="rig-micro-bar hidden" id="tourRig">
                <button class="micro-toggle active" id="toggleHeatBtn" title="Escalate highway speed & intensity on streaks">
                  <span class="mt-dot"></span> Dynamic Heat
                </button>
                <button class="micro-toggle" id="cycleModifierBtn" title="Cycle Boss Modifier Challenge">
                  Mod: <strong id="cycleModifierVal">Standard</strong>
                </button>
                <span class="micro-meta" id="diffMetaHint">3 Lanes · 1.95s</span>
              </div>

              <!-- Primary PLAY Blade + Practice Button -->
              <div class="hero-play-row">
                <button class="play-blade-cta" id="tourPlayBtn">
                  <span class="play-tri" aria-hidden="true">▶</span>
                  <span class="play-label" id="tourPlayLabel">PLAY</span>
                </button>
                <button class="practice-blade-btn" id="tourPracticeBtn" title="Slow-mo & Loop Song Sections">
                  Practice
                </button>
              </div>
            </section>

            <!-- PANEL 2: UNIFIED SONGS, APPLE MUSIC & PRACTICE BROWSER -->
            <section class="console-card drawer-card hidden" id="libraryTabPanel">
              <div class="lib-top-bar">
                <h2 class="section-heading">Setlist</h2>
                <select class="library-source" id="librarySource" aria-label="Song source">
                  <option value="local">House &amp; Local</option>
                  <option value="apple_music">Apple Music</option>
                </select>
                <div class="header-btn-group" id="localLibTools">
                  <button class="mini-glass-btn accent" id="importFileBtn">Import</button>
                  <button class="mini-glass-btn" id="libScanFolderBtn" title="Scan Folder">Folder</button>
                </div>
                <div class="header-btn-group hidden" id="amLibTools">
                  <button class="mini-glass-btn" id="amRefreshBtn">Refresh</button>
                  <button class="mini-glass-btn accent hidden" id="amUseInTourBtn">Use in Tour</button>
                </div>
              </div>

              <img id="songCover" class="album-cover" alt="" hidden>
              <!-- SUB-PANE A: HOUSE & LOCAL TRACKS -->
              <div class="lib-subpane" id="localTracksPane">
                <div class="local-tools">
                  <input type="text" class="song-search-input" id="localSearchInput" aria-label="Search local tracks" placeholder="Song, artist or album" />
                  <button id="localFavorite" aria-pressed="false" title="Favorite selected song">☆ Favorite</button>
                  <button id="localRemove" title="Remove from Encore only. The file stays on your Mac.">Remove track</button>
                </div>
                <div class="local-tools local-order" role="group" aria-label="Sort and filter songs">
                  ${['Recent', 'Shred', 'BPM', 'Stars'].map(sort => `<button data-local-sort="${sort}">${sort}</button>`).join('')}
                  <button id="localFavoritesOnly" aria-pressed="false">★ Favorites</button>
                </div>
                <div class="track-list compact-scroll" id="trackList"></div>
              </div>

              <!-- SUB-PANE B: DIRECT APPLE MUSIC SONG PICKER -->
              <div class="lib-subpane hidden" id="amTracksPane">
                <!-- Shown before Apple Music is connected -->
                <div class="am-connect-hero" id="amConnectHero">
                  <div class="am-hero-title" id="amHeroTitle">Play Any Song from Apple Music</div>
                  <p class="muted" id="amHeroSub">Browse your playlists & library, pick any track, and Encore will launch it in Exact Sync and auto-pause when the song finishes.</p>
                  <div class="am-hero-actions">
                    <button class="play-blade-cta compact-cta" id="libConnectAmBtn">
                      <span class="play-tri">♫</span>
                      <span class="play-label" id="libConnectAmLabel">CONNECT APPLE MUSIC</span>
                    </button>
                  </div>
                </div>

                <!-- Shown once Apple Music is connected -->
                <div class="am-browser hidden" id="amBrowserPane">
                  <div class="am-browser-controls">
                    <select class="am-select" id="libAmPlaylistSelect" aria-label="Music playlist"></select>
                    <input type="text" class="song-search-input" id="amSearchInput" aria-label="Search Apple Music" placeholder="Filter songs or artists..." />
                  </div>
                  <div class="automix-tip-bar hidden" id="amAutomixTipBar">
                    <span class="tip-txt">Tip: Turn off Apple Music <strong>AutoMix / Crossfade</strong> for crisp song endings.</span>
                    <button class="mini-glass-btn accent" data-open-automix>How</button>
                    <button class="tip-dismiss" data-dismiss-automix title="Dismiss">✕</button>
                  </div>
                  <div class="track-list compact-scroll" id="amTrackList"></div>
                </div>
              </div>

              <!-- Shared Free-Play Rig Steppers -->
              <div class="inline-steppers steel-rail">
                <button class="stepper-pill" data-sync-step="instrument"><span class="st-val" data-bind="instrument">Guitar</span></button>
                <button class="stepper-pill" data-sync-step="difficulty"><span class="st-val" data-bind="difficulty">Medium</span></button>
                <button class="stepper-pill" data-sync-step="playStyle"><span class="st-val" data-bind="playStyle">Tap</span></button>
                <button class="rig-expand" aria-controls="libraryRig" aria-expanded="false" aria-label="Song setup" title="Dynamic Heat, modifier and timing">›</button>
              </div>

              <div class="rig-micro-bar hidden" id="libraryRig">
                <button class="micro-toggle active" data-sync-toggle="heat"><span class="mt-dot"></span> Dynamic Heat</button>
                <button class="micro-toggle" data-sync-step="modifier">Mod: <strong data-bind="modifier">Standard</strong></button>
                <span class="micro-meta" data-bind="diffMeta">4 Lanes · 1.65s</span>
              </div>

              <div class="hero-play-row">
                <button class="play-blade-cta" id="libPlayBtn">
                  <span class="play-tri" aria-hidden="true">▶</span>
                  <span class="play-label" id="libPlayLabel">PLAY</span>
                </button>
                <button class="practice-blade-btn" id="libPracticeBtn">Practice</button>
              </div>
            </section>

            <!-- PANEL 3: LIVE MAC AUDIO (CONTINUOUS JAM MODE) -->
            <section class="console-card drawer-card hidden" id="liveTabPanel">
              <h2 class="section-heading">Live Mac Audio</h2>
              <div class="drawer-head">
                <div>
                  <p class="muted">Choose one app or all Mac audio.</p>
                </div>
                <div class="header-btn-group">
                  <button class="mini-glass-btn" data-open-automix title="Turn off AutoMix / Crossfade for clean endings">Setup</button>
                  <button class="mini-glass-btn" id="refreshAppsBtn">Refresh</button>
                </div>
              </div>

              <div class="now-playing-card hidden" id="menuNowPlayingCard">
                <div class="np-cover" aria-hidden="true">♫<img id="npCover" alt="" hidden></div>
                <div class="np-meta">
                  <div class="np-label" id="npAppLabel"></div>
                  <div class="np-song" id="npSongTitle" dir="auto"></div>
                </div>
                <div class="np-best" id="npBestBadge"></div>
              </div>

              <div class="perm-strip hidden" id="liveAmPermStrip">
                <span class="perm-dot" id="liveAmPermDot"></span>
                <span class="perm-text" id="liveAmPermText">Connect Apple Music for Now Playing & song picker</span>
                <button class="mini-glass-btn accent" id="liveAmPermActionBtn">Connect</button>
              </div>

              <div id="sourceError" role="status"></div>
              <div class="source-list compact-scroll" id="audioSourceList"></div>

              <div class="sync-segmented" id="syncModeGroup">
                <button class="seg-chip active" data-sync="exact"><strong>Exact Sync</strong> · <span id="liveDelay"></span> delay</button>
                <button class="seg-chip" data-sync="unmuted"><strong>Live</strong> · Unmuted</button>
              </div>

              <div class="inline-steppers steel-rail">
                <button class="stepper-pill" data-sync-step="instrument"><span class="st-val" data-bind="instrument">Guitar</span></button>
                <button class="stepper-pill" data-sync-step="difficulty"><span class="st-val" data-bind="difficulty">Medium</span></button>
                <button class="stepper-pill" data-sync-step="playStyle"><span class="st-val" data-bind="playStyle">Tap</span></button>
                <button class="rig-expand" aria-controls="liveRig" aria-expanded="false" aria-label="Song setup" title="Dynamic Heat, modifier and timing">›</button>
              </div>

              <div class="rig-micro-bar hidden" id="liveRig">
                <button class="micro-toggle active" data-sync-toggle="heat"><span class="mt-dot"></span> Dynamic Heat</button>
                <button class="micro-toggle" data-sync-step="modifier">Mod: <strong data-bind="modifier">Standard</strong></button>
                <span class="micro-meta" data-bind="diffMeta">4 Lanes · 1.65s</span>
              </div>

              <div class="hero-play-row">
                <button class="play-blade-cta" id="livePlayBtn">
                  <span class="play-tri" aria-hidden="true">▶</span>
                  <span class="play-label">TAP & PLAY LIVE</span>
                </button>
              </div>
            </section>

            <!-- PANEL 4: GEAR & HALL OF FAME DRAWER -->
            <section class="console-card drawer-card wide-drawer hidden" id="gearTabPanel">
              <div class="vault-heading">
                <h2 class="section-heading">Gear Vault</h2>
                <button data-vault-view="venues">Venues</button>
                <button data-vault-view="hof">Hall of Fame</button>
              </div>
              <div class="gear-subtabs" role="group" aria-label="Gear category">
                <button class="gear-subtab active" data-sub="guitar">Guitars</button>
                <button class="gear-subtab" data-sub="noteGem">Note Hardware</button>
                <button class="gear-subtab" data-sub="fretboardSkin" title="Highways &amp; Rails">Highways</button>
                <button class="gear-subtab" data-sub="flameTheme" title="Hit, Sustain &amp; Overdrive FX Packs and HUD trim">FX Packs</button>
                <button class="gear-subtab" data-sub="stageRig">Stage &amp; Band</button>
                <button class="gear-subtab" data-sub="ticketFoil">Ticket Foils</button>
              </div>
              <div id="stageControls" class="hidden" role="group" aria-label="Stage and Band">
                <button data-stage="stageRig">Amp walls &amp; drums</button>
                <button data-stage="finaleKit">Finale kits</button>
                <button data-stage="emblem">Band identity</button>
              </div>
              <label id="bandEditor" class="hidden">Band name
                <input class="song-search-input" id="bandName" type="text" placeholder="ENCORE HOUSE BAND"
                  maxlength="24" autocomplete="off" spellcheck="false" aria-label="Band name, up to 24 characters">
              </label>

              <div class="gear-scroll gear-grid" id="gearItemsPane"></div>

              <div class="gear-scroll hidden" id="gearVenuesPane">
                <div class="gear-section-title">Free Play &amp; Live</div>
                <h3 id="equippedVenueName"></h3>
                <p id="equippedVenueInfo"></p>
                <p>Choose a stage below. Select a locked venue to preview it.</p>
              </div>

              <div class="gear-scroll hidden" id="gearHofPane">
                <div class="gear-section-title">Personal high scores</div>
                <div class="hof-list" id="hofList"></div>
              </div>
            </section>

            <!-- Contextual Error Toast -->
            <div class="error-banner hidden" id="menuErrorBanner" role="alert">
              <div id="menuErrorText"></div>
              <div class="error-actions" id="menuErrorActions">
                <button class="chrome-btn small hidden" id="openAutomationPrivacyBtn">Open Automation Settings</button>
                <button class="chrome-btn small hidden" id="openPrivacyBtn">Open System Audio Settings</button>
                <button class="chrome-btn small accent hidden" id="retryErrorBtn">Try Again</button>
              </div>
            </div>
          </div>
        </div>

        <figure id="vaultTicket" class="hidden">
          <canvas width="1440" height="800"></canvas>
          <figcaption></figcaption>
        </figure>
        <!-- BOTTOM FULL-WIDTH 5-VENUE PHOTO STRIP -->
        <div class="console-venue-dock" id="consoleVenueDock">
          <div class="venue-photo-strip" id="venueStrip"></div>
          <div class="console-footer-hints" id="consoleFooterHints"></div>
        </div>
      </div>

      <div id="audioDrop" class="hidden" role="status">
        <div>
          <span>Encore &nbsp; / &nbsp; Local library</span>
          <strong>Drop audio to import</strong>
          <p>Play your music here. Your files stay on your Mac.</p>
        </div>
      </div>

      <!-- LOADING / ANALYZING MODAL -->
      <div class="modal-backdrop hidden" id="loadingOverlay">
        <div class="rock-modal compact">
          <div class="spinner-ring"></div>
          <h3 id="loadingTitle">Analyzing Audio & Separating Stems...</h3>
          <p class="muted" id="loadingSub">Running Accelerate FFT stem separation, beat grid & section detection</p>
        </div>
      </div>

      ${overlayTemplate}

      <!-- AUTOMIX & CROSSFADE SETUP GUIDE MODAL -->
      <div class="modal-backdrop hidden" id="automixGuideOverlay">
        <div class="rock-modal wide automix-modal">
          <div class="modal-header-row">
            <div>
              <div class="modal-kicker">CLEAN SONG ENDINGS GUIDE</div>
              <h2>Turn Off AutoMix & Crossfade</h2>
            </div>
            <button class="chrome-btn small" id="closeAutomixGuideBtn" aria-label="Close guide">Close</button>
          </div>
          <p class="muted" style="margin-bottom: 14px;">
            Apple Music's <strong>AutoMix / Crossfade</strong> and Spotify's <strong>Automix / Autoplay</strong> start blending the next song early before your current track finishes. Turning them off keeps every song ending crisp — and ENCORE will automatically pause playback when your chosen track ends.
          </p>
          <div class="automix-grid">
            <div class="automix-card">
              <h4>Apple Music on Mac</h4>
              <ol>
                <li>Open <strong>Music</strong> and press <kbd>⌘ ,</kbd> (<strong>Music → Settings</strong>).</li>
                <li>Click the <strong>Playback</strong> tab.</li>
                <li>Uncheck <strong>Crossfade Songs</strong> and turn off <strong>AutoMix / Song Transitions</strong>.</li>
                <li>In the top-right <strong>Playing Next</strong> queue (<code>☰</code>), turn off the <strong>Autoplay (<code>∞</code>)</strong> icon so random tracks don't start automatically.</li>
              </ol>
            </div>
            <div class="automix-card">
              <h4>Spotify on Mac</h4>
              <ol>
                <li>Open <strong>Spotify</strong> and press <kbd>⌘ ,</kbd> (<strong>Settings</strong>).</li>
                <li>Scroll to <strong>Playback</strong>.</li>
                <li>Turn off <strong>Crossfade songs</strong> and <strong>Automix</strong>.</li>
                <li>Turn off <strong>Autoplay</strong> (<em>"Enjoy nonstop listening"</em>) so playback stops cleanly after your selected track.</li>
              </ol>
            </div>
          </div>
          <div class="automix-footer">
            <button class="play-blade-cta compact-cta" id="dismissAutomixForeverBtn">
              <span class="play-label">GOT IT — DON'T SHOW TIP AGAIN</span>
            </button>
          </div>
        </div>
      </div>
    `;
