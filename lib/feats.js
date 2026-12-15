// Career feats (2026-12-15, mockup claude.ai/artifact/B1DA87kbwrubqHZifnUiZH, 2a–2c): the big
// single-game nights a player keeps for good — double-doubles, 30-point games, career highs —
// worked out from the box scores (lib/portal-db.js getFeatLines: public, complete games,
// regular season and playoffs). Unlike the season badges (lib/badges.js), nothing here resets.
// Nothing is stored: a re-tracked box score changes the feats with it.
import { statCatCount } from './badges.js';

// Best first. A triple-double also counts as a double-double (the badges' rule), but a night's
// chips name only the bigger one.
export const FEATS = [
  { k: 'td', noun: 'triple-double', one: 'Triple-double', many: 'Triple-doubles', test: g => statCatCount(g) >= 3 },
  { k: 'dd', noun: 'double-double', one: 'Double-double', many: 'Double-doubles', test: g => statCatCount(g) >= 2 },
  { k: 'p30', noun: '30-point game', one: '30-point game', many: '30-point games', test: g => g.pts >= 30 },
  { k: 'b5', noun: '5-block game', one: '5-block game', many: '5-block games', test: g => g.blk >= 5 },
  { k: 's5', noun: '5-steal game', one: '5-steal game', many: '5-steal games', test: g => g.stl >= 5 },
  { k: 't4', noun: 'game with 4+ threes', one: '4+ threes', many: 'Games with 4+ threes', test: g => g.fg3m >= 4 },
];
export const FEAT_BY = Object.fromEntries(FEATS.map(f => [f.k, f]));

// The stats a career high is kept for. min: below it a "career high" isn't news (a new
// player's first game, a 2-block night).
export const HIGHS = [
  { k: 'pts', label: 'PTS', word: 'points', chip: 'Career high', min: 10 },
  { k: 'reb', label: 'REB', word: 'rebounds', chip: 'Rebound high', min: 6 },
  { k: 'ast', label: 'AST', word: 'assists', chip: 'Assist high', min: 4 },
  { k: 'stl', label: 'STL', word: 'steals', chip: 'Steals high', min: 3 },
  { k: 'blk', label: 'BLK', word: 'blocks', chip: 'Blocks high', min: 3 },
];
// A career high needs a few games behind it to mean anything.
const HIGH_AFTER_GAMES = 3;

export const featsOf = g => {
  const ks = FEATS.filter(f => f.test(g)).map(f => f.k);
  return ks.includes('td') ? ks.filter(k => k !== 'dd') : ks;
};
// For ordering nights: points first, the rest weighted by how rare they are.
export const nightScore = g => g.pts + 1.2 * g.reb + 1.5 * g.ast + 2 * g.stl + 2 * g.blk + g.fg3m;
// "36 PTS · 5 REB · 6 AST": points, then the two biggest of the rest that are worth saying.
const LINE_MIN = { reb: 4, ast: 4, stl: 3, blk: 3 };
export function nightLine(g) {
  const rest = HIGHS.slice(1).filter(h => g[h.k] >= LINE_MIN[h.k]).sort((x, y) => g[y.k] - g[x.k] || HIGHS.indexOf(y) - HIGHS.indexOf(x)).slice(0, 2);
  return [`${g.pts} PTS`, ...HIGHS.slice(1).filter(h => rest.includes(h)).map(h => `${g[h.k]} ${h.label}`)].join(' · ');
}

// One player's lines (oldest first) → their Career highlights:
// { games, seasons, counts: [{ k, label, n }], highs: [{ k, label, v, line }], nights: [{ line, feats, highs }] }
// nights: every game with a feat or a career high, best first.
export function careerFeats(lines) {
  const counts = FEATS.map(f => ({ k: f.k, label: f.many, one: f.one, n: lines.filter(f.test).length })).filter(c => c.n);
  const highs = HIGHS.map(h => {
    let best = null;
    for (const g of lines) if (g[h.k] > 0 && (!best || g[h.k] > best[h.k])) best = g;
    return best ? { k: h.k, label: h.label, chip: h.chip, v: best[h.k], line: best } : null;
  }).filter(Boolean);
  const nights = lines.map(g => ({ line: g, feats: featsOf(g), highs: highs.filter(h => h.line === g && g[h.k] >= HIGHS.find(x => x.k === h.k).min).map(h => h.k) }))
    .filter(n => n.feats.length || n.highs.length)
    // A career-high night first (the 36-point game leads), then the biggest.
    .sort((x, y) => (y.highs.includes('pts') - x.highs.includes('pts')) || (y.highs.length - x.highs.length) || nightScore(y.line) - nightScore(x.line));
  return { games: lines.length, seasons: new Set(lines.map(g => String(g.season))).size, counts, highs, nights };
}

// One game for one player: what it added to their career. lines: the player's lines, oldest
// first, including this game's. → { highs: [{ k, word, v, was, wasLine }], feats: [{ k, one, first, nth }], notable }
// notable: worth a bell — a career high, a triple-double, a 30-point or 5-block game, or a
// first of anything.
export function nightFeats(lines, gameId) {
  const i = lines.findIndex(g => g.game_id === gameId);
  if (i < 0) return null;
  const g = lines[i], before = lines.slice(0, i);
  const highs = before.length < HIGH_AFTER_GAMES ? [] : HIGHS.map(h => {
    if (g[h.k] < h.min) return null;
    let was = null;
    for (const b of before) if (!was || b[h.k] > was[h.k]) was = b;
    return was && g[h.k] > was[h.k] ? { k: h.k, word: h.word, label: h.label, v: g[h.k], was: was[h.k], wasLine: was } : null;
  }).filter(Boolean);
  const feats = featsOf(g).map(k => {
    const prior = before.filter(FEAT_BY[k].test).length;
    return { k, one: FEAT_BY[k].one, noun: FEAT_BY[k].noun, first: prior === 0, nth: prior + 1 };
  });
  const notable = highs.length > 0 || feats.some(f => f.first || ['td', 'p30', 'b5'].includes(f.k));
  return { line: g, highs, feats, notable };
}

// A season's feats board (Leaders): lines = that season's (oldest first); all = every line
// in the league, for "first in WKND history".
// → { tds: [{ line, firstEver }], p30: [line], dd: { total, rows: [{ playerId, name, teamId, n }] }, counts: { s5, b5, t4 } }
export function seasonFeats(lines, all = lines) {
  const tdTest = FEAT_BY.td.test;
  const firstTd = all.find(tdTest);
  const tds = lines.filter(tdTest).map(line => ({ line, firstEver: !!firstTd && firstTd.game_id === line.game_id && firstTd.player_id === line.player_id }));
  const p30 = lines.filter(FEAT_BY.p30.test).sort((x, y) => y.pts - x.pts || String(y.date).localeCompare(String(x.date)));
  const by = new Map();
  for (const g of lines.filter(FEAT_BY.dd.test)) {
    const r = by.get(g.player_id) || { playerId: g.player_id, name: g.name, teamId: g.team_id, n: 0, last: '' };
    r.n++; r.last = g.date; r.teamId = g.team_id;
    by.set(g.player_id, r);
  }
  const rows = [...by.values()].sort((x, y) => y.n - x.n || String(y.last).localeCompare(String(x.last)));
  return {
    tds, p30, dd: { total: rows.reduce((s, r) => s + r.n, 0), rows },
    counts: { s5: lines.filter(FEAT_BY.s5.test).length, b5: lines.filter(FEAT_BY.b5.test).length, t4: lines.filter(FEAT_BY.t4.test).length },
  };
}
