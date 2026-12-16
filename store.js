/* Mitz & Simz Tarokk — saved-data safety.
   Every mitznsimz-cpu.github.io page shares one origin, so another page could have written to this
   game's browser storage. Everything read back is treated like an untrusted file: it is rebuilt into
   the shape the game itself writes, and anything that doesn't fit is dropped.
   Works in browser (window.TarokkStore) and Node (module.exports). */
(function (root) {
'use strict';

// ---------- storage keys ----------
// Tarokk keeps to its own "tarokk_" prefix. It never reads, writes or deletes any other key on the
// shared address (the Encounter Tracker owns enc_*, custom_monsters, custom_spells, _parser_payload,
// their dev_ copies and its IndexedDB databases).
const PREFIX = 'tarokk_';
const KEYS = { state: PREFIX + 'state', stats: PREFIX + 'stats' };
const OLD_KEYS = { 'msTarokk.v1': KEYS.state, 'msTarokk.stats': KEYS.stats }; // used up to December 2026

// Copy the old keys to the new ones once, then remove the old ones. Safe to run any number of times.
function migrate(ls) {
  for (const [from, to] of Object.entries(OLD_KEYS)) {
    try {
      const v = ls.getItem(from);
      if (v == null) continue;
      if (ls.getItem(to) == null) ls.setItem(to, v);
      if (ls.getItem(to) != null) ls.removeItem(from);
    } catch (e) { /* storage blocked or full: keep the old key, try again next time */ }
  }
}

// ---------- generic checks ----------
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// The game never writes these characters into saved text, and without them no saved string can
// become markup or break out of an attribute.
const BAD_TEXT = /[<>"`\\\u0000-\u001f\u007f]/;
const LIMITS = { text: 1000, depth: 16, nodes: 500000, json: 5000000 };

// A deep copy that keeps only plain data: objects, arrays, finite numbers, booleans, null and safe
// text. Throws if anything else is found, so a tampered save is rejected as a whole.
function cleanTree(v) {
  let nodes = 0;
  const walk = (x, d) => {
    if (++nodes > LIMITS.nodes || d > LIMITS.depth) throw new Error('too big');
    if (x === null || typeof x === 'boolean') return x;
    if (typeof x === 'number') { if (!Number.isFinite(x)) throw new Error('bad number'); return x; }
    if (typeof x === 'string') { if (x.length > LIMITS.text || BAD_TEXT.test(x)) throw new Error('bad text'); return x; }
    if (Array.isArray(x)) return x.map(y => walk(y, d + 1));
    if (typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) {
      const o = {};
      for (const k of Object.keys(x)) {
        if (BAD_KEYS.has(k)) continue;
        if (k.length > 64 || BAD_TEXT.test(k)) throw new Error('bad key');
        o[k] = walk(x[k], d + 1);
      }
      return o;
    }
    throw new Error('bad value');
  };
  return walk(v, 0);
}
const own = (o, k) => o != null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;

// ---------- names ----------
const NAME_MAX = 48;
// letters (any alphabet), numbers, spaces and a little punctuation; no markup, colons or emoji
function cleanName(s) {
  const t = String(s == null ? '' : s).slice(0, 400).normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} '’.\-_&!?]/gu, '').replace(/\s+/g, ' ').trim();
  return Array.from(t).slice(0, NAME_MAX).join('').trim();
}

// ---------- settings ----------
const LEVELS = ['novice', 'intermediate', 'seasoned', 'pro'];
const PREF_CHOICES = {
  speed: ['relaxed', 'normal', 'fast'],
  art: ['ms', 'plain'],
  helper: ['off', 'ask', 'always'],
  coins: [50, 100, 200],
  suits: ['two', 'four'],
};
const PREF_FLAGS = ['illustrated', 'review', 'xxiDouble', 'sound', 'counter', 'confirm'];
function defaultPrefs() {
  return { speed: 'normal', illustrated: false, review: true, xxiDouble: true, coins: 100, art: 'ms', helper: 'ask', sound: true, suits: 'two', counter: true, confirm: false,
    levels: [null, 'intermediate', 'intermediate', 'intermediate'], names: [null, null, null, null] };
}
// Start from the defaults and take each saved setting only if it is one of the allowed values.
function rebuildPrefs(p) {
  const out = defaultPrefs();
  if (!p || typeof p !== 'object') return out;
  for (const [k, allowed] of Object.entries(PREF_CHOICES)) if (own(p, k) && allowed.includes(p[k])) out[k] = p[k];
  for (const k of PREF_FLAGS) if (own(p, k) && typeof p[k] === 'boolean') out[k] = p[k];
  if (own(p, 'levels') && Array.isArray(p.levels))
    for (const s of [1, 2, 3]) if (LEVELS.includes(p.levels[s])) out.levels[s] = p.levels[s];
  if (own(p, 'names') && Array.isArray(p.names))
    for (const s of [0, 1, 2, 3]) {
      const n = typeof p.names[s] === 'string' ? cleanName(p.names[s]) : '';
      out.names[s] = n && !(s === 0 && n.toLowerCase() === 'you') ? n : null;
    }
  return out;
}
// Finished tutorial lessons: lesson number -> true.
function rebuildLearned(l, lessons) {
  const out = {};
  if (!l || typeof l !== 'object') return out;
  for (let i = 0; i < lessons; i++) if (own(l, String(i)) && l[i] === true) out[i] = true;
  return out;
}

// ---------- lifetime stats ----------
function newStats() {
  return { hands: 0, thrown: 0, roles: { declarer: [0, 0], partner: [0, 0], defender: [0, 0] }, bids: { 1: [0, 0], 2: [0, 0], 3: [0, 0], 4: [0, 0] },
    coins: 0, best: 0, worst: 0, games: [0, 0], ann: [0, 0], xxiCaught: 0, hats: 0, ultimo: 0 };
}
// Same shape as newStats(); every count is a whole number (coins may be negative).
function rebuildStats(s) {
  const out = newStats();
  if (!s || typeof s !== 'object') return out;
  const num = (v, lo) => (Number.isInteger(v) && v >= lo && v <= 1e9 ? v : null);
  const fill = (dst, src, lo) => {
    for (const k of Object.keys(dst)) {
      if (!own(src, k)) continue;
      if (Array.isArray(dst[k])) { if (Array.isArray(src[k])) dst[k] = dst[k].map((z, i) => num(src[k][i], lo) ?? z); }
      else if (typeof dst[k] === 'object') fill(dst[k], src[k], lo);
      else { const v = num(src[k], lo); if (v != null) dst[k] = v; }
    }
  };
  fill(out, s, 0);
  for (const k of ['coins', 'best', 'worst']) if (own(s, k) && Number.isInteger(s[k]) && Math.abs(s[k]) <= 1e9) out[k] = s[k];
  return out;
}

// ---------- the game in progress ----------
// Returns a clean copy of a saved match, or null if it isn't a match this game could have written.
// E is the rules engine (for the card list and a dry run).
function rebuildMatch(m, E) {
  let c;
  try { c = cleanTree(m); } catch (e) { return null; }
  if (!c || c.v !== 2 || !c.hand || typeof c.hand !== 'object') return null;
  const deck = new Set(E.fullDeck());
  const isCards = a => Array.isArray(a) && a.every(x => deck.has(x));
  const h = c.hand;
  const ok =
    Array.isArray(c.names) && c.names.length === 4 && c.names.every(n => typeof n === 'string' && n.length <= NAME_MAX * 4) &&
    Array.isArray(c.levels) && c.levels.length === 4 && c.levels.slice(1).every(l => LEVELS.includes(l)) &&
    Array.isArray(c.scores) && c.scores.length === 4 && c.scores.every(n => Number.isInteger(n)) &&
    isInt(c.dealer, 0, 3) && isInt(c.handNo, 1, 1e7) && Array.isArray(c.doubles) && Array.isArray(c.history) &&
    c.rs && typeof c.rs.s === 'number' &&
    (typeof h.phase === 'string') && isInt(h.dealer, 0, 3) &&
    Array.isArray(h.hands) && h.hands.length === 4 && h.hands.every(isCards) &&
    Array.isArray(h.dealt) && h.dealt.length === 4 && h.dealt.every(isCards) &&
    isCards(h.talon) && Array.isArray(h.log);
  if (!ok) return null;
  // Names are shown on the table: hold them to the same rule as names typed in the game.
  c.names = c.names.map((n, i) => (i === 0 ? 'You' : cleanName(n) || ['You', 'Mitz', 'Simz', 'Zsófi'][i]));
  if (Array.isArray(c.baseNames) && c.baseNames.length === 4) c.baseNames = c.baseNames.map((n, i) => (i === 0 ? 'You' : cleanName(n) || c.names[i]));
  else delete c.baseNames;
  // The engine must be able to carry on from here; if it can't, the save is not used.
  try { E.pending(c); E.viewFor(c, 0); } catch (e) { return null; }
  return c;
}

// The whole saved record: { m, prefs, learned }.
function rebuildSave(s, E, lessons) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return { m: null, prefs: defaultPrefs(), learned: {} };
  return {
    m: own(s, 'm') ? rebuildMatch(s.m, E) : null,
    prefs: rebuildPrefs(own(s, 'prefs') ? s.prefs : null),
    learned: rebuildLearned(own(s, 'learned') ? s.learned : null, lessons),
  };
}
// JSON from storage: size-capped before parsing.
function parse(text) {
  if (typeof text !== 'string' || text.length > LIMITS.json) return null;
  try { return JSON.parse(text); } catch (e) { return null; }
}

const api = { PREFIX, KEYS, OLD_KEYS, NAME_MAX, LEVELS, migrate, cleanTree, cleanName, defaultPrefs, rebuildPrefs, rebuildLearned,
  newStats, rebuildStats, rebuildMatch, rebuildSave, parse };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.TarokkStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
