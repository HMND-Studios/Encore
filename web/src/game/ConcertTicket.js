import { BOSS_MODIFIERS, GEAR_TICKET_FOILS, VENUES, sanitizeBandName, scoreRules, singleBeatMix } from './CampaignManager.js';
import { PACE_INTERVALS } from './ResultsBreakdown.js';

// The order is part of the E1 code format. Only house songs can be replayed
// from a challenge. Never put external metadata into a code.
const HOUSE = [
  ['demo-midnight-alley', 'Midnight Alley'],
  ['demo-neon-voltage', 'Neon Voltage'],
  ['demo-velvet-thunder', 'Velvet Thunder'],
  ['demo-cinder-chrome', 'Cinder & Chrome'],
  ['demo-overdrive-apex', 'Overdrive Apex'],
];
const OPTIONS = {
  difficulty: ['easy', 'medium', 'hard', 'expert'],
  instrument: ['guitar', 'bass', 'drums', 'full'],
  playStyle: ['tap', 'strum'],
  modifier: ['none', 'pyro', 'blackout', 'mirror', 'suddendeath'],
  noFail: [false, true],
  dynamicIntensity: [false, true],
};
const fields = Object.entries(OPTIONS);

export function setupLabel(rules) {
  const name = s => s[0].toUpperCase() + s.slice(1);
  return [
    name(rules.difficulty), rules.instrument === 'full' ? 'Full Mix' : name(rules.instrument),
    name(rules.playStyle), BOSS_MODIFIERS[rules.modifier].name,
    rules.dynamicIntensity ? 'Heat on' : 'Heat off', rules.noFail ? 'No-Fail' : 'Fail enabled',
    rules.sourceType === 'live' && (rules.exactSync ? 'Exact Sync' : 'Zero Delay'),
  ].filter(Boolean).join(' · ');
}

export function readChallenge(input) {
  if (typeof input !== 'string' || input.length > 512) return null;
  // The final short code keeps copied tickets readable by earlier clients.
  const text = input.trim();
  // A single-line text field may strip the line break before "Code".
  const link = text.match(/(?:^|\s)encore:\/\/challenge\/(\S+)(?:\s*Code (\S+))?$/i);
  if (!link && /:\/\//.test(text)) return null;
  const code = (link ? link[1] : text.split(/\s+/).at(-1)).toUpperCase();
  const match = code.match(/^E([12])-([1-5])(\d{6})-([1-9]\d{0,7})(?:-P([0-9.]+))?$/);
  if (!match) return null;
  const [, version, song, digits, score, trace] = match;
  if (link?.[2] && link[2].toUpperCase() !== code.split('-P')[0]) return null;
  const [trackId, title] = HOUSE[Number(song) - 1];
  const rules = {};
  for (const [index, [key, options]] of fields.entries()) {
    const option = options[Number(digits[index])];
    if (option === undefined) return null;
    rules[key] = option;
  }
  if (rules.modifier === 'suddendeath' && rules.noFail) return null;
  if (singleBeatMix(rules) !== (version === '2')) return null;
  const challenge = { code, trackId, title, rules, score: Number(score) };
  if (trace) {
    const parts = trace.split('.');
    if (parts.length !== PACE_INTERVALS - 1 || parts.some(p => !/^(0|[1-9]\d{0,7})$/.test(p))) return null;
    const points = parts.map(Number);
    if (points.some((p, i) => p > challenge.score || p < points[i - 1])) return null;
    challenge.checkpoints = points;
  }
  return challenge;
}

export function ticketWithPace(ticket, points) {
  if (!ticket.code || points?.length !== PACE_INTERVALS - 1) return ticket;
  const challengeCode = ticket.code + '-P' + points.join('.');
  if (!readChallenge(challengeCode)) return ticket;
  return ticketWithTitle({ ...ticket, challengeCode }, false);
}

function safeTitle(meta) {
  if (meta.sourceType === 'live' && !meta.isNowPlaying) return null;
  const title = typeof meta.title === 'string' && meta.title.trim();
  if (!title || title.length > 60 || !/^[\p{L}\p{M}\p{N} .,'!?…()+—–&’-]+$/u.test(title)
    || /\.(mp3|wav|aif[f]?|m4[ap]|aac|flac|ogg|caf|alac)\b/i.test(title)) return null;
  return title;
}

export function createTicket(meta, summary, { eligible, mode, rules, venueId, rulesChanged }, gear = {}) {
  if (!eligible || rulesChanged) return null;
  const song = meta.sourceType === 'demo' ? HOUSE.findIndex(([id]) => id === meta.trackKey) : -1;
  if (song < 0 && !['local', 'live'].includes(meta.sourceType)) return null;
  const venue = VENUES.find(v => v.id === venueId);
  const { score, stars, accuracy, maxStreak } = summary;
  if (!venue || summary.failed || !Number.isInteger(stars) || stars < 1 || stars > 5
    || !Number.isInteger(score) || score < 1 || score > 99999999 || !Number.isFinite(accuracy)
    || accuracy < 0 || accuracy > 100 || !Number.isInteger(maxStreak) || maxStreak < 0) return null;
  const setup = scoreRules(rules);
  const digits = fields.map(([key, options]) => options.indexOf(setup[key]));
  if (digits.includes(-1)) return null;
  const code = song >= 0 ? `E${setup.chart || 1}-${song + 1}${digits.join('')}-${score}` : null;
  const defaultTitle = HOUSE[song]?.[1] || (meta.sourceType === 'local' ? 'Local performance' : 'Live performance');
  const optionalTitle = code ? null : safeTitle(meta);
  const setupText = setupLabel(setup);
  // Local titles come from filenames. Require a separate opt-in before
  // rendering one, and always export exactly what the player previewed.
  return ticketWithTitle({
    venue, mode, setupText, score, stars, accuracy, maxStreak, code, defaultTitle, optionalTitle,
    bandName: sanitizeBandName(gear.bandName), emblem: gear.emblem || 'star', seal: gear.seal,
    ticketFoil: GEAR_TICKET_FOILS.find(f => f.id === gear.ticketFoil)?.id || 'classic',
  }, meta.sourceType === 'live');
}

export function ticketWithTitle(ticket, showTitle) {
  const { venue, mode, setupText, score, stars, accuracy, maxStreak, code } = ticket;
  const title = showTitle && ticket.optionalTitle ? ticket.optionalTitle : ticket.defaultTitle;
  const text = [
    `ENCORE · ${title} · ${venue.name} · ${mode}`, ticket.bandName, setupText,
    `${score.toLocaleString()} points · ${stars}/5 stars · ${accuracy.toFixed(1)}% accuracy · ${maxStreak} streak`,
    code && 'Beat my score! encore://challenge/' + (ticket.challengeCode || code),
    code && 'Code ' + code,
  ].filter(Boolean).join('\n');
  return { ...ticket, title, text };
}

// The Vault sample is presentation only. It never records a play or a score.
export function sampleTicket(gear, venueId) {
  return createTicket({ sourceType: 'demo', trackKey: HOUSE[3][0] },
    { score: 128450, stars: 5, accuracy: 98.7, maxStreak: 312 },
    { eligible: true, mode: 'World Tour', venueId, rules: { difficulty: 'expert', playStyle: 'strum' } }, gear);
}
