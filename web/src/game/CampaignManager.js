const CAMPAIGN_STORAGE_KEY = 'encore_campaign_v1';
const SCORES_STORAGE_KEY = 'encore_highscores_v2';

export const TOUR_LEVELS = ['easy', 'medium', 'hard', 'expert'];

// The gig keeps its minimum even when the player chooses a harder chart.
export function tourDifficulty(gig, requested) {
  const minimum = Math.max(0, TOUR_LEVELS.indexOf(gig.difficulty));
  const tier = Math.max(minimum, TOUR_LEVELS.indexOf(requested));
  return { difficulty: TOUR_LEVELS[tier], cashPct: (tier - minimum) * 15 };
}

export const VENUES = [
  {
    id: 'garage',
    tier: 1,
    name: 'The Basement Garage',
    location: 'Hometown Rehearsal',
    tagline: 'Cramped brick walls, buzzing combo amps, and your first crowd.',
    unlockStars: 0,
    recommendedDiff: 'easy',
    bossModifier: 'none',
    bossTitle: 'Garage Block Party',
    liveContract: { minAcc: 72, minStreak: 15, label: 'Hit 72%+ Acc & 15 Streak on any live track' },
    previewImg: './assets/thumb-venue-garage.jpg',
  },
  {
    id: 'club',
    tier: 2,
    name: 'Redline Underground Club',
    location: 'Downtown Alley',
    tagline: 'Sweaty low ceilings, crimson stage lights, and loud half-stacks.',
    unlockStars: 3,
    recommendedDiff: 'medium',
    bossModifier: 'pyro',
    bossTitle: 'Pyro Overdrive Set',
    liveContract: { minAcc: 78, minStreak: 25, label: 'Hit 78%+ Acc & 25 Streak with Pyro Overdrive' },
    previewImg: './assets/thumb-venue-club.jpg',
  },
  {
    id: 'theater',
    tier: 3,
    name: 'The Velvet Grand Theater',
    location: 'Historic Music Hall',
    tagline: 'Gilded crimson balconies and soaring acoustics for rising stars.',
    unlockStars: 6,
    recommendedDiff: 'hard',
    bossModifier: 'blackout',
    bossTitle: 'Blackout Spotlights Encore',
    liveContract: { minAcc: 82, minStreak: 35, label: 'Survive Blackout Spotlights at 82%+ Acc' },
    previewImg: './assets/thumb-venue-theater.jpg',
  },
  {
    id: 'arena',
    tier: 4,
    name: 'Molten Pyro Arena',
    location: '20,000-Seat Sold-Out Dome',
    tagline: 'Towering Marshall full-stacks, steel trusses, and roaring pyro.',
    unlockStars: 9,
    recommendedDiff: 'hard',
    bossModifier: 'mirror',
    bossTitle: 'Mirror Highway Showdown',
    liveContract: { minAcc: 85, minStreak: 45, label: 'Conquer Mirror Highway at 85%+ Acc' },
    previewImg: './assets/thumb-arena-backdrop.jpg',
  },
  {
    id: 'stadium',
    tier: 5,
    name: 'Encore World Stadium',
    location: '80,000-Fan Festival Finale',
    tagline: 'Sky-piercing festival lasers, fireworks haze, and rock immortality.',
    unlockStars: 12,
    recommendedDiff: 'expert',
    bossModifier: 'suddendeath',
    bossTitle: 'Sudden Death World Encore',
    liveContract: { minAcc: 88, minStreak: 60, label: 'Survive Sudden Death at 88%+ Acc on Expert' },
    previewImg: './assets/thumb-venue-stadium.jpg',
  },
];

export const BOSS_MODIFIERS = {
  none: { id: 'none', name: 'Standard Show', bonusPct: 0, desc: 'Classic rules with Big Rock Ending.' },
  pyro: { id: 'pyro', name: 'Pyro Overdrive', bonusPct: 15, desc: '+15% Score • Relentless pyro flames & high-energy crowd.' },
  blackout: { id: 'blackout', name: 'Blackout Spotlights', bonusPct: 20, desc: '+20% Score • Pitch-dark venue lit only by your streak beams.' },
  mirror: { id: 'mirror', name: 'Mirror Highway', bonusPct: 20, desc: '+20% Score • Flips all fret lanes left-to-right!' },
  suddendeath: { id: 'suddendeath', name: 'Sudden Death', bonusPct: 35, desc: '+35% Score • 2× Rock Meter drain. Misses punish hard!' },
};

export const GEAR_GUITARS = [
  { id: 'sunburst', name: 'Road-Worn Sunburst', cost: 0, color: '#f09532', desc: 'Worn lacquer, contoured ash and chrome pickups' },
  { id: 'crimson_v', name: 'Crimson V-Blade', cost: 600, color: '#ec3646', desc: 'Oxblood wings and a riveted gunmetal guard' },
  { id: 'gilded_archtop', name: 'Gilded Theater Archtop', cost: 1400, color: '#f9cb72', desc: 'Satin ebony, twin f-holes and antique brass' },
  { id: 'molten_obsidian', name: 'Molten Obsidian Shredder', cost: 2800, color: '#ff6128', desc: 'Volcanic glass that glows with the beat' },
  { id: 'overdrive_titanium', name: 'Overdrive Titanium Custom', cost: 5000, unlockStars: 25, color: '#55deff', desc: 'Woven carbon, brushed titanium and plasma inlays' },
];

export const GEAR_NOTE_GEMS = [
  { id: 'classic', name: 'Classic Enamel', cost: 0, color: '#3ddf70', desc: 'Lacquer domes on turned steel' },
  { id: 'brass_studs', name: 'Forged Brass & Steel Studs', cost: 450, color: '#e3b761', desc: 'Recessed neon cores and riveted brass' },
  { id: 'crystal_prism', name: 'Faceted Crystal Prisms', cost: 950, color: '#7dddff', desc: 'Brilliant-cut stones with polished chrome bezels' },
  { id: 'vinyl_45', name: 'Vinyl 45 Discs', cost: 1600, color: '#ff5365', desc: 'Grooved singles and brass tonearms' },
  { id: 'vacuum_tube', name: 'Amp Vacuum-Tube Caps', cost: 2400, color: '#ff9855', desc: 'Neon coils under glass in vented copper sockets' },
];

export const GEAR_FRETBOARDS = [
  { id: 'rosewood', name: 'Roasted Rosewood', cost: 0, preview: './assets/thumb-fretboard-wood.jpg', desc: 'Brushed gunmetal · Pearl dots' },
  { id: 'maple', name: 'Tiger-Flame Maple', cost: 350, preview: './assets/thumb-fretboard-maple.jpg', desc: 'Forged brass · Vintage trapezoids' },
  { id: 'obsidian', name: 'Molten Obsidian', cost: 800, preview: './assets/thumb-fretboard-obsidian.jpg', desc: 'Ember channels · Volcanic shards' },
  { id: 'gold', name: 'Gilded Ebony', cost: 1400, preview: './assets/thumb-fretboard-gold.jpg', desc: 'Antique gold · Crest bars' },
  { id: 'carbon', name: 'Electric Carbon', cost: 2100, preview: './assets/thumb-fretboard-carbon.jpg', desc: 'Titanium · Cyan circuit inlays' },
];

export const GEAR_FLAMES = [
  { id: 'classic', name: 'Molten Stage Fire', cost: 0, color: '#ff8f19', desc: 'Molten ribbon · Electric Storm' },
  { id: 'crimson', name: 'Hellfire Crimson', cost: 300, color: '#ff233c', desc: 'Ember core · Crimson Surge' },
  { id: 'plasma', name: 'High-Voltage Plasma', cost: 650, color: '#2ae7ff', desc: 'Braided arc · Liquid Plasma' },
  { id: 'emerald', name: 'Acid Venom', cost: 1100, color: '#24ff6a', desc: 'Acid wave · Toxic Overdrive' },
  { id: 'violet', name: 'Ultraviolet Nova', cost: 1650, color: '#c84bff', desc: 'Prism · Ultraviolet Supernova' },
];

export const GEAR_HUD_TRIMS = [
  { id: 'gunmetal', name: 'Gunmetal Studio', cost: 0, color: '#c0c8d2' },
  { id: 'brass', name: 'Aged Brass Vintage', cost: 500, color: '#e7a15a' },
  { id: 'racing', name: 'Carbon Racing', cost: 1100, color: '#56e6ff' },
  { id: 'platinum', name: 'Gold Platinum Record', cost: 2000, color: '#ffe27b' },
];

export const COLLECTOR_SETS = [
  { id: 'molten', name: 'Molten Obsidian', mark: '◆', color: '#ff7841',
    pieces: { guitar: 'molten_obsidian', fretboardSkin: 'obsidian', flameTheme: 'crimson' } },
  { id: 'gilded', name: 'Gilded Theater', mark: '♛', color: '#ffd373',
    pieces: { guitar: 'gilded_archtop', fretboardSkin: 'gold', hudTrim: 'brass' } },
  { id: 'titanium', name: 'Overdrive Titanium', mark: 'ϟ', color: '#67edff',
    pieces: { guitar: 'overdrive_titanium', fretboardSkin: 'carbon', flameTheme: 'plasma' } },
];

export const GEAR_STAGE_RIGS = [
  { id: 'tweed', name: 'Garage Tweed & Chrome', cost: 0, color: '#e6ad5c', desc: 'Honey tweed, chrome hoops and bronze cymbals' },
  { id: 'redline', name: 'Club Redline Half-Stacks', cost: 900, color: '#e93141', desc: 'Crimson vinyl and black nickel hardware' },
  { id: 'mahogany', name: 'Velvet Brass & Mahogany', cost: 1800, unlockStars: 6, color: '#ffcb6b', desc: 'Wine lacquer and warm brass piping' },
  { id: 'monolith', name: 'Molten Tube Monoliths', cost: 3200, unlockStars: 9, color: '#ff672b', desc: 'Charcoal cabinets with ember-lit valves' },
  { id: 'titanium', name: 'Overdrive Titanium Wall', cost: 4800, unlockStars: 12, color: '#62e5ff', desc: 'Brushed alloy and ice-blue shells' },
];

export const GEAR_FINALES = [
  { id: 'pyro', name: 'Classic Stage Pyro', cost: 0, color: '#ff8126', desc: 'Twin columns of amber flame' },
  { id: 'sparks', name: 'Cold-Spark Fountains', cost: 750, color: '#fff2c0', desc: 'Showers of bright white sparks' },
  { id: 'cryo', name: 'Cryo CO₂ Jets', cost: 1500, color: '#a5e4ff', desc: 'Rolling plumes of silver mist' },
  { id: 'confetti', name: 'Confetti Blast', cost: 2200, color: '#ff6398', desc: 'A cascade of metallic streamers' },
  { id: 'laser', name: 'Laser Crown', cost: 3600, unlockStars: 12, color: '#6dffdb', desc: 'A fan of emerald and violet beams' },
];

export const GEAR_EMBLEMS = [
  { id: 'star', name: 'Classic Star', cost: 0, color: '#ffdc90', desc: 'The original five-point stage seal' },
  { id: 'bolt', name: 'Forged Lightning', cost: 450, color: '#88eaff', desc: 'A lightning bolt cut from polished steel' },
  { id: 'wings', name: 'Winged Pick', cost: 900, color: '#f9bb68', desc: 'A gold pick with sweeping wings' },
  { id: 'flame', name: 'Flaming Crest', cost: 1400, unlockStars: 9, color: '#ff7a35', desc: 'A blazing red and copper crest' },
  { id: 'crown', name: 'Headliner Crown', cost: 2100, unlockStars: 15, color: '#ffe071', desc: 'A gold crown for a headline act' },
];

export const GEAR_TICKET_FOILS = [
  { id: 'classic', name: 'Classic Stage Pass', cost: 0, color: '#ffa33b', desc: 'Live venue photograph and amber stub' },
  { id: 'copper', name: 'Hammered Copper VIP', cost: 800, color: '#ffc197', desc: 'Burnished copper with an engraved border' },
  { id: 'obsidian-gold', name: 'Obsidian Gold Backstage', cost: 1800, color: '#ffda7b', desc: 'Black leather and gold filigree' },
  { id: 'holographic', name: 'Holographic Platinum', cost: 3500, unlockStars: 12, color: '#a4f4ff', desc: 'Platinum with a prismatic edge' },
];

export function sanitizeBandName(value) {
  if (typeof value !== 'string') return '';
  const printable = value.normalize('NFC').replace(/\s+/gu, ' ')
    .replace(/[^\p{L}\p{N} .,'!?#()+&’–—-]/gu, '').replace(/ +/g, ' ').trim();
  return [...printable].slice(0, 24).join('').trimEnd();
}

// Save keys stay independent of item IDs (e.g. both the flame and gem starters are 'classic').
export const GEAR = {
  stageRig: { catalog: GEAR_STAGE_RIGS, owned: 'ownedStageRigs', equipped: 'equippedStageRig' },
  finaleKit: { catalog: GEAR_FINALES, owned: 'ownedFinales', equipped: 'equippedFinale' },
  emblem: { catalog: GEAR_EMBLEMS, owned: 'ownedEmblems', equipped: 'equippedEmblem' },
  ticketFoil: { catalog: GEAR_TICKET_FOILS, owned: 'ownedTicketFoils', equipped: 'equippedTicketFoil' },
  guitar: { catalog: GEAR_GUITARS, owned: 'ownedGuitars', equipped: 'equippedGuitar' },
  noteGem: { catalog: GEAR_NOTE_GEMS, owned: 'ownedNoteGems', equipped: 'equippedNoteGem' },
  fretboardSkin: { catalog: GEAR_FRETBOARDS, owned: 'ownedFretboards', equipped: 'equippedFretboard' },
  flameTheme: { catalog: GEAR_FLAMES, owned: 'ownedFlames', equipped: 'equippedFlame' },
  hudTrim: { catalog: GEAR_HUD_TRIMS, owned: 'ownedHudTrims', equipped: 'equippedHudTrim' },
};

// Match the effective rules of the chart. In particular, Sudden Death
// disables No-Fail regardless of the player's saved preference.
export function singleBeatMix({ difficulty, instrument }) {
  return difficulty === 'medium' && instrument === 'full';
}

export function scoreRules({ difficulty = 'medium', instrument = 'guitar', playStyle = 'tap',
  modifier = 'none', noFail = true, dynamicIntensity = false, sourceType, exactSync }) {
  return {
    difficulty, instrument, playStyle, modifier,
    noFail: modifier !== 'suddendeath' && noFail, dynamicIntensity,
    ...(sourceType === 'live' && { sourceType, exactSync: exactSync !== false }),
    ...(singleBeatMix({ difficulty, instrument }) && { chart: 2 }),
  };
}

function scoreKey(trackKey, rules, movingRecord = false) {
  if (rules.legacy) return JSON.stringify([trackKey]);
  const setup = scoreRules(rules);
  // Keep earlier Full Mix scores under their original key across library moves.
  if (movingRecord && !rules.chart) delete setup.chart;
  return JSON.stringify([trackKey, setup]);
}

function defaultCampaignState() {
  return {
    cash: 0,
    bandName: '',
    encoreSet: [],
    localFavorites: [],
    localSort: 'Recent',
    totalStars: 0,
    completedGigs: {}, // Star progress per gig. Scores belong to individual runs.
    rivalHistory: [],
    equippedVenue: 'garage',
    tourSourceName: 'Encore House Setlist',
    customTourTracks: [], // scanned local or Apple Music tracks saved for Tour
  };
}

export class CampaignManager {
  constructor() {
    this.state = this._loadCampaign();
    this._validateUnlocks();
    this.highScores = this._loadScores();
  }

  _validateUnlocks() {
    const s = this.state;
    s.completedGigs ??= {};
    s.bandName = sanitizeBandName(s.bandName);
    if (!Array.isArray(s.encoreSet) || s.encoreSet.length > 2 ||
        s.encoreSet.some(g => typeof g?.id !== 'string' || !Number.isSafeInteger(g.pay) || g.pay <= 0)) {
      s.encoreSet = [];
    }
    if (!Array.isArray(s.localFavorites)) s.localFavorites = [];
    s.rivalHistory = Array.isArray(s.rivalHistory)
      ? s.rivalHistory.filter(r => typeof r?.code === 'string' && Number.isSafeInteger(r.bestScore) && r.bestScore >= 0).slice(0, 12)
      : [];
    s.totalStars = this.getTotalStars();
    if (!this.canPlayVenue(s.equippedVenue)) s.equippedVenue = VENUES[0].id;
    if (!Number.isSafeInteger(s.cash) || s.cash < 0) s.cash = 0;
    for (const { catalog, owned, equipped } of Object.values(GEAR)) {
      // Keep all prior purchases and previously awarded milestone gear.
      const saved = Array.isArray(s[owned]) ? s[owned] : [];
      s[owned] = catalog.filter(item => !item.cost || saved.includes(item.id)).map(item => item.id);
      if (!s[owned].includes(s[equipped])) s[equipped] = catalog[0].id;
    }
    if (!this.collectorSeals.some(set => set.id === s.equippedSeal)) s.equippedSeal = null;
  }

  _loadCampaign() {
    try {
      const raw = localStorage.getItem(CAMPAIGN_STORAGE_KEY);
      if (!raw) return defaultCampaignState();
      return { ...defaultCampaignState(), ...JSON.parse(raw) };
    } catch (_) {
      return defaultCampaignState();
    }
  }

  _saveCampaign() {
    try {
      localStorage.setItem(CAMPAIGN_STORAGE_KEY, JSON.stringify(this.state));
    } catch (_) {}
  }

  // Launching keeps the rematch available even if the player quits. Only a
  // settled, eligible score can improve the best or turn a tie into a win.
  recordRival({ code, trackId, title, score: targetScore }, setupLabel, score = 0) {
    const history = this.state.rivalHistory;
    const previous = history.find(r => r.code === code);
    const bestScore = Math.max(previous?.bestScore ?? 0, score);
    const rival = {
      code, trackId, title, setupLabel, targetScore, bestScore,
      won: bestScore > targetScore, lastPlayedAt: Date.now(),
    };
    this.state.rivalHistory = [rival, ...history.filter(r => r.code !== code)].slice(0, 12);
    this._saveCampaign();
  }

  _loadScores() {
    try {
      const raw = localStorage.getItem(SCORES_STORAGE_KEY);
      if (raw) return JSON.parse(raw) || {};
      // v1 kept separate maxima for each stat. Only the score is reliable.
      // Leave v1 intact and never use its entries as comparison targets.
      const old = JSON.parse(localStorage.getItem('encore_highscores_v1') || '{}');
      const scores = {};
      for (const [trackKey, entry] of Object.entries(old)) {
        if (!(entry?.score > 0)) continue;
        const { title, artist, score, plays, lastPlayedAt } = entry;
        const legacy = { trackKey, title, artist, score, plays, lastPlayedAt, legacy: true };
        scores[scoreKey(trackKey, legacy)] = legacy;
      }
      return scores;
    } catch (_) {
      return {};
    }
  }

  _saveScores() {
    try {
      localStorage.setItem(SCORES_STORAGE_KEY, JSON.stringify(this.highScores));
    } catch (_) {}
  }

  setLocalSort(order) {
    if (!['Recent', 'Shred', 'BPM', 'Stars'].includes(order)) return;
    this.state.localSort = order;
    this._saveCampaign();
  }

  toggleLocalFavorite(id) {
    const favorites = new Set(this.state.localFavorites);
    if (!favorites.delete(id)) favorites.add(id);
    this.state.localFavorites = [...favorites];
    this._saveCampaign();
  }

  localSongs(tracks, rules, query = '', favoritesOnly = false) {
    const favorites = new Set(this.state.localFavorites);
    const search = query.trim().toLowerCase();
    const songs = tracks.filter(t => (!favoritesOnly || favorites.has(t.id)) &&
      (!search || `${t.title} ${t.artist} ${t.album || ''}`.toLowerCase().includes(search)));
    // Native imports arrive newest first. Preserve this order to break ties.
    const order = this.state.localSort;
    const rank = t => order === 'Stars' ? this.getHighScore(t.id, rules)?.stars || 0
      : order === 'Shred' ? t.shredRating || 0 : order === 'BPM' ? t.bpm || 0
      : Number(t.sourceType === 'local');
    const ranks = new Map(songs.map(t => [t, rank(t)]));
    return songs.sort((a, b) => ranks.get(b) - ranks.get(a));
  }

  forgetLocalTrack(track) {
    if (track.sourceType !== 'local') return;
    const s = this.state;
    s.localFavorites = s.localFavorites.filter(id => id !== track.id);
    const remaining = s.customTourTracks.filter(t => t.id !== track.id && (!track.filePath || t.filePath !== track.filePath));
    if (remaining.length !== s.customTourTracks.length) {
      s.customTourTracks = remaining;
      s.tourSourceName = remaining.length ? `Mac Library (${remaining.length} tracks)` : 'Encore House Setlist';
    }
    this._saveCampaign();
  }

  setTourLibrary(sourceName, tracks) {
    this.state.tourSourceName = sourceName;
    this.state.customTourTracks = (tracks || []).slice(0, 80);
    this._saveCampaign();
  }

  /** Migrates legacy UUID local track IDs to deterministic path-based IDs when file paths match */
  reconcileLocalTracks(loadedTracks = []) {
    if (!Array.isArray(loadedTracks) || loadedTracks.length === 0) return;
    const byPath = new Map();
    for (const tr of loadedTracks) {
      if (tr?.filePath && tr?.id) byPath.set(tr.filePath, tr);
    }
    let changedCampaign = false;
    let changedScores = false;

    for (const ct of this.state.customTourTracks || []) {
      if (!ct?.filePath) continue;
      const fresh = byPath.get(ct.filePath);
      if (fresh && fresh.id !== ct.id) {
        const oldId = ct.id;
        ct.id = fresh.id;
        changedCampaign = true;

        // Migrate completedGigs keys containing oldId
        for (const key of Object.keys(this.state.completedGigs || {})) {
          if (key.endsWith(`-${oldId}`)) {
            const newKey = key.slice(0, -oldId.length) + fresh.id;
            for (const show of this.state.encoreSet) {
              if (show.id === key) show.id = newKey;
            }
            if (!this.state.completedGigs[newKey]) {
              this.state.completedGigs[newKey] = this.state.completedGigs[key];
            }
            delete this.state.completedGigs[key];
          }
        }

        for (const [key, entry] of Object.entries(this.highScores)) {
          if (entry.trackKey !== oldId) continue;
          const newKey = scoreKey(fresh.id, entry, true);
          if (!this.highScores[newKey] || entry.score > this.highScores[newKey].score) {
            this.highScores[newKey] = { ...entry, trackKey: fresh.id };
          }
          delete this.highScores[key];
          changedScores = true;
        }
      }
    }

    if (changedCampaign) this._saveCampaign();
    if (changedScores) this._saveScores();
  }

  getTotalStars() {
    return Object.values(this.state.completedGigs).reduce((sum, g) =>
      sum + (Number.isInteger(g?.stars) && g.stars >= 1 && g.stars <= 5 ? g.stars : 0), 0);
  }

  isVenueUnlocked(venue) {
    return this.getTotalStars() >= venue.unlockStars;
  }

  canPlayVenue(id) {
    return VENUES.some((venue) => venue.id === id && this.isVenueUnlocked(venue));
  }

  /**
   * Intelligently crafts a 5-venue Tour Campaign of ascending Shred Rating from
   * the user's scanned local library, connected Apple Music playlist, and built-in multi-stem tracks!
   */
  buildTourVenues(allLocalTracks = []) {
    const builtIns = allLocalTracks.filter((t) => t.sourceType === 'demo');
    const libraryPool = this.state.customTourTracks.length > 0
      ? this.state.customTourTracks
      : builtIns;

    // Sort all candidate songs cleanly from chillest -> most intense shred rating
    const sorted = libraryPool
      .filter((t) => t && t.title)
      .slice()
      .sort((a, b) => (a.shredRating || 5) - (b.shredRating || 5));

    return VENUES.map((venue, vIdx) => {
      const gigs = [];

      if (sorted.length >= 10) {
        // Partition user's connected library into 5 ascending difficulty buckets (3 tracks per venue!)
        const bucketStart = Math.floor((vIdx / 5) * sorted.length);
        const bucketEnd = Math.max(bucketStart + 1, Math.floor(((vIdx + 1) / 5) * sorted.length));
        const slice = sorted.slice(bucketStart, bucketEnd);
        const pickCount = Math.min(3, slice.length);
        for (let i = 0; i < pickCount; i++) {
          const idx = Math.floor((i / Math.max(1, pickCount - 1)) * (slice.length - 1));
          const tr = slice[isNaN(idx) ? 0 : idx];
          const isBoss = i === pickCount - 1;
          gigs.push(this._makeGig(venue, i, tr, isBoss));
        }
      } else {
        // Blend matching tier tracks + built-in house anthem + an Open Live Streaming Gig!
        const tierMatches = sorted.filter((t) => t.recommendedTier === venue.tier && t.sourceType !== 'demo');
        const houseDemo = builtIns.find((t) => t.recommendedTier === venue.tier) || builtIns[vIdx % Math.max(1, builtIns.length)];

        if (tierMatches.length > 0) {
          gigs.push(this._makeGig(venue, 0, tierMatches[0], false));
        }
        if (houseDemo) {
          gigs.push(this._makeGig(venue, gigs.length, houseDemo, true));
        }
        // Always include a Live Streaming Gig option so Spotify/Apple Music listeners can advance the Campaign!
        gigs.push({
          gigId: `gig-${venue.id}-live`,
          venueId: venue.id,
          tier: venue.tier,
          isBoss: false,
          isLiveContract: true,
          modifier: venue.bossModifier,
          difficulty: venue.recommendedDiff,
          title: `Live Gig: ${venue.name}`,
          artist: 'Play Any Track in Spotify / Apple Music',
          shredRating: venue.tier * 1.9,
          contract: venue.liveContract,
          track: null,
          completion: this.state.completedGigs[`gig-${venue.id}-live`] || null,
        });
      }

      const venueStars = gigs.reduce((s, g) => s + (g.completion?.stars || 0), 0);
      return {
        ...venue,
        unlocked: this.isVenueUnlocked(venue),
        venueStars,
        maxStars: gigs.length * 5,
        gigs,
      };
    });
  }

  _makeGig(venue, index, track, isBoss) {
    isBoss = isBoss && venue.bossModifier !== 'none';
    const gigId = `gig-${venue.id}-${track.id}`;
    return {
      gigId,
      venueId: venue.id,
      tier: venue.tier,
      isBoss,
      isLiveContract: false,
      modifier: isBoss ? venue.bossModifier : 'none',
      difficulty: venue.recommendedDiff,
      title: track.title,
      artist: track.artist,
      shredRating: track.shredRating || venue.tier * 1.8,
      track,
      completion: this.state.completedGigs[gigId] || null,
    };
  }

  recordGigResult(gig, summary, difficulty = gig?.difficulty ?? 'easy', instrument = 'guitar') {
    if (!gig || summary.failed || !summary.stars || !(summary.score > 0)
        || tourDifficulty(gig, difficulty).difficulty !== difficulty) {
      return { cashEarned: 0, newStars: 0, newlyUnlockedVenues: [] };
    }

    const prevTotalStars = this.getTotalStars();
    const prev = this.state.completedGigs[gig.gigId];
    const prevStars = prev?.stars || 0;
    const earnedStars = summary.stars;
    const newStars = Math.max(0, earnedStars - prevStars);

    // Reward Tour Cash for every show + big bonus for new Stars & Boss Encores!
    const basePay = 120 + gig.tier * 65;
    const starBonus = earnedStars * 45 + newStars * 90;
    const bossBonus = gig.isBoss ? 150 : 0;
    const { cashPct } = tourDifficulty(gig, difficulty);
    const pay = Math.round((basePay + starBonus + bossBonus) * (100 + cashPct) / 100);

    const masteryByInstrument = { ...prev?.masteryByInstrument };
    const best = level => TOUR_LEVELS.indexOf(level) > TOUR_LEVELS.indexOf(difficulty) ? level : difficulty;
    let setBonus = 0;
    if (['guitar', 'bass', 'drums', 'full'].includes(instrument)) {
      masteryByInstrument[instrument] = best(masteryByInstrument[instrument]);
      // Bank three distinct ranked Tour shows. Replays still earn normal pay.
      const set = this.state.encoreSet;
      if (!set.some(g => g.id === gig.gigId)) set.push({ id: gig.gigId, pay });
      if (set.length === 3) {
        setBonus = Math.round(set.reduce((sum, g) => sum + g.pay, 0) * .25);
        this.state.encoreSet = [];
      }
    }
    const cashEarned = pay + setBonus;
    this.state.cash += cashEarned;
    this.state.completedGigs[gig.gigId] = {
      stars: Math.max(prevStars, earnedStars),
      mastery: best(prev?.mastery), // Preserve the legacy overall clear without assigning it to a part.
      masteryByInstrument,
      trackTitle: gig.title,
    };
    this.state.totalStars = this.getTotalStars();

    const newlyUnlockedVenues = VENUES.filter(
      (v) => v.unlockStars > prevTotalStars && v.unlockStars <= this.state.totalStars
    ).map((v) => v.name);

    this._saveCampaign();
    return { cashEarned, cashPct, setBonus, setCount: this.state.encoreSet.length, newStars, newlyUnlockedVenues };
  }

  setBandName(name) {
    this.state.bandName = sanitizeBandName(name);
    this._saveCampaign();
  }

  // Ownership is permanent. Derive seals from it so legacy collections work
  // immediately without a second reward ledger or a migration that pays twice.
  get collectorSeals() {
    return COLLECTOR_SETS.filter(set => Object.entries(set.pieces)
      .every(([kind, id]) => this.state[GEAR[kind].owned].includes(id)));
  }

  equipSeal(id) {
    if (id !== null && !this.collectorSeals.some(set => set.id === id)) return false;
    this.state.equippedSeal = id;
    this._saveCampaign();
    return true;
  }

  get equippedGear() {
    const gear = { bandName: this.state.bandName };
    // HMN-249 owns set completion. Only stamp a seal that it has awarded.
    const seal = this.collectorSeals?.find(set => set.id === this.state.equippedSeal);
    if (seal) gear.seal = seal;
    for (const [kind, { equipped }] of Object.entries(GEAR)) gear[kind] = this.state[equipped];
    return gear;
  }

  buyOrEquip(kind, id) {
    const category = Object.hasOwn(GEAR, kind) && GEAR[kind];
    const item = category && category.catalog.find(it => it.id === id);
    if (!item) return { ok: false, reason: 'Unknown gear' };
    const { owned, equipped } = category;
    if (!this.state[owned].includes(id)) {
      if (item.unlockStars && this.getTotalStars() < item.unlockStars) {
        return { ok: false, reason: `Earn ${item.unlockStars} Tour stars to unlock this item.` };
      }
      if (this.state.cash < item.cost) {
        return { ok: false, reason: `Need $${(item.cost - this.state.cash).toLocaleString()} more Tour Cash` };
      }
      this.state.cash -= item.cost;
      this.state[owned].push(id);
    }
    this.state[equipped] = id;
    this._saveCampaign();
    return { ok: true };
  }

  buyOrEquipGuitar(id) { return this.buyOrEquip('guitar', id); }
  buyOrEquipNoteGem(id) { return this.buyOrEquip('noteGem', id); }
  buyOrEquipFretboard(id) { return this.buyOrEquip('fretboardSkin', id); }
  buyOrEquipFlame(id) { return this.buyOrEquip('flameTheme', id); }

  setFreePlayVenue(venueId) {
    if (!this.canPlayVenue(venueId)) return false;
    this.state.equippedVenue = venueId;
    this._saveCampaign();
    return true;
  }

  recordFreePlayResult(summary) {
    const cashEarned = 60 + summary.stars * 25;
    this.state.cash += cashEarned;
    this._saveCampaign();
    return { cashEarned };
  }

  // MARK: - Personal High Scores & Hall of Fame (Local + Live Spotify/Apple Music!)

  recordSongHighScore({ trackKey, title, artist, sourceType, summary, ...setup }) {
    if (!trackKey || !(summary?.score > 0)) return { isNewRecord: false };
    const rules = scoreRules({ ...setup, sourceType });
    const key = scoreKey(trackKey, rules);
    const prev = this.highScores[key];
    const isNewRecord = !prev || summary.score > prev.score;
    const { score, stars, accuracy, maxStreak } = summary;
    const record = this.highScores[key] = {
      ...(isNewRecord ? {
        trackKey, title: title || 'Untitled Track', artist: artist || '', sourceType,
        ...rules, score, stars, accuracy, maxStreak,
      } : prev),
      plays: (prev?.plays || 0) + 1,
      lastPlayedAt: Date.now(),
    };
    this._saveScores();
    return { isNewRecord, record, previousScore: prev?.score ?? null };
  }

  getHighScore(trackKey, rules) {
    if (rules) return this.highScores[scoreKey(trackKey, rules)] || null;
    const entries = Object.values(this.highScores).filter(entry => !entry.legacy && entry.trackKey === trackKey);
    return entries.length === 1 ? entries[0] : null;
  }

  hasPlayed(trackKey) {
    return Object.values(this.highScores).some(entry => entry.trackKey === trackKey);
  }

  getHallOfFame(limit = 30) {
    return Object.values(this.highScores)
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, limit);
  }
}
