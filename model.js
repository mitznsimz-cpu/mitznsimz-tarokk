/* Mitz & Simz Tarokk — the learned card-play model.
   A small neural network (an MLP) that scores a card in a position, trained on self-play (see LEARNING.md).
   It is used by the Pro search's imagined play-outs, where every hand is known, so its inputs include all
   four hands. Inputs are mostly 0/1 flags, so the first layer only adds up the rows of the flags that are on.
   build.js replaces the WEIGHTS placeholder below with learn/weights.json; without weights the model is off.
   Works in browser (window.TarokkModel) and Node (module.exports). */
(function (root) {
'use strict';
const E = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : root.TarokkEngine;
const { isT, tv, suitOf, points, beats } = E;

const DECK = E.fullDeck();
const CI = Object.fromEntries(DECK.map((c, i) => [c, i])); // card -> 0..41
const SUIT_I = { T: 1, H: 2, D: 3, C: 4, S: 5 };
const GOALS = ['ultimo', 'trull', 'kings4', 'double', 'volat', 'xxi'];
// input layout
const L = { hand: 0, others: 42, rel: 168, gone: 171, trick: 213, led: 255, win: 261, cand: 263, trickNo: 305, decl: 314,
  goals: 315, pts: 327, pos: 329, alone: 330, level: 331, me: 335 };
const N_IN = 336;

// The flags that are on (and the values of the few that are fractions) for player p, before choosing a card.
// Returns { on: [indices], val: {index: value} }; the candidate card's flag is added separately.
function baseInputs(h, p) {
  const on = [], val = {};
  for (const c of h.hands[p]) on.push(L.hand + CI[c]);
  for (let k = 1; k <= 3; k++) {
    const q = (p + k) % 4;
    for (const c of h.hands[q]) on.push(L.others + (k - 1) * 42 + CI[c]);
    if (h.side[q] === h.side[p]) on.push(L.rel + k - 1);
  }
  const pl = h.play;
  let ptsMe = 0, ptsThem = 0;
  for (const t of pl.tricks) {
    let s = 0;
    for (const x of t.cards) { on.push(L.gone + CI[x.c]); s += points(x.c); }
    if (h.side[t.winner] === h.side[p]) ptsMe += s; else ptsThem += s;
  }
  const tr = pl.trick;
  for (const x of tr) on.push(L.trick + CI[x.c]);
  on.push(L.led + (tr.length ? SUIT_I[suitOf(tr[0].c)] : 0));
  if (tr.length) {
    const led = suitOf(tr[0].c);
    let wi = 0;
    for (let i = 1; i < tr.length; i++) if (beats(tr[i].c, tr[wi].c, led)) wi = i;
    on.push(L.win + (h.side[tr[wi].p] === h.side[p] ? 0 : 1));
  }
  on.push(L.trickNo + Math.min(8, pl.trickNo - 1));
  if (h.side[p] === 'D') on.push(L.decl);
  const S = h.side[p], O = S === 'D' ? 'O' : 'D';
  GOALS.forEach((g, i) => {
    if (h.items[S + ':' + g]) on.push(L.goals + i);
    if (h.items[O + ':' + g]) on.push(L.goals + 6 + i);
  });
  if (h.alone) on.push(L.alone);
  if (h.level >= 1 && h.level <= 4) on.push(L.level + h.level - 1); // what was bid: three, two, one or solo
  if (p === h.declarer) on.push(L.me);
  val[L.pts] = ptsMe / 94; val[L.pts + 1] = ptsThem / 94; val[L.pos] = tr.length / 3;
  return { on, val };
}
function inputVector(h, p, card) {
  const x = new Float32Array(N_IN);
  const b = baseInputs(h, p);
  for (const i of b.on) x[i] = 1;
  for (const i in b.val) x[i] = b.val[i];
  x[L.cand + CI[card]] = 1;
  return x;
}

// ---------- the network ----------
let NET = null;
function load(w) {
  if (!w || w.nIn !== N_IN) { NET = null; return false; }
  if (w.margin != null) MARGIN = w.margin;
  const dec = s => { const b = typeof atob === 'function' ? Uint8Array.from(atob(s), ch => ch.charCodeAt(0)) : new Uint8Array(Buffer.from(s, 'base64')); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); };
  NET = { sizes: w.sizes, W: w.W.map(dec), B: w.B.map(dec) };
  return true;
}
// Score each legal card for player p: higher = better for p's side (predicted share of the 94 card points).
function scores(h, p, legal) {
  const [nIn, n1, n2] = NET.sizes;
  const W1 = NET.W[0], B1 = NET.B[0], W2 = NET.W[1], B2 = NET.B[1], W3 = NET.W[2], B3 = NET.B[2];
  const b = baseInputs(h, p);
  const base = new Float32Array(B1);
  for (const i of b.on) for (let j = 0, r = i * n1; j < n1; j++) base[j] += W1[r + j];
  for (const i in b.val) { const v = b.val[i]; if (v) for (let j = 0, r = i * n1; j < n1; j++) base[j] += v * W1[r + j]; }
  const h1 = new Float32Array(n1), h2 = new Float32Array(n2);
  return legal.map(c => {
    const r = (L.cand + CI[c]) * n1;
    for (let j = 0; j < n1; j++) { const v = base[j] + W1[r + j]; h1[j] = v > 0 ? v : 0; }
    for (let k = 0; k < n2; k++) { let s = B2[k]; for (let j = 0; j < n1; j++) s += h1[j] * W2[j * n2 + k]; h2[k] = s > 0 ? s : 0; }
    let out = B3[0]; for (let k = 0; k < n2; k++) out += h2[k] * W3[k];
    return out;
  });
}
// The model's favourite card. Given the rules' choice, it only overrides it when it is clearly surer
// (by more than `margin` on its scale), so the model corrects the rules rather than replacing them.
let MARGIN = 1;
function pick(h, p, legal, ruleCard) {
  if (!NET || legal.length === 1) return ruleCard || legal[0];
  const s = scores(h, p, legal);
  let best = 0;
  for (let i = 1; i < s.length; i++) if (s[i] > s[best]) best = i;
  if (ruleCard == null) return legal[best];
  const r = legal.indexOf(ruleCard);
  return r >= 0 && s[best] - s[r] <= MARGIN ? ruleCard : legal[best];
}

const WEIGHTS = /*WEIGHTS*/null;
if (WEIGHTS) load(WEIGHTS);
else if (typeof module !== 'undefined' && module.exports && !process.env.TAROKK_NO_MODEL) { // Node: read the trained file
  try { load(JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'learn', 'weights.json'), 'utf8'))); } catch (e) { /* no model yet */ }
}
const api = { N_IN, L, CI, baseInputs, inputVector, load, scores, pick, ready: () => !!NET, setMargin: v => { MARGIN = v; } };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.TarokkModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
