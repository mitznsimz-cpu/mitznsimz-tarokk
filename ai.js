/* Mitz & Simz Tarokk — AI players.
   Levels: novice, intermediate, seasoned, pro.
   - novice:       rough hand judgement, often plays a random legal card, forgets most announcements
   - intermediate: rule-of-thumb play (cash kings, smear points on partner, catch the XXI, keep the pagát)
   - seasoned:     intermediate + card counting: tracks which players are out of a suit or of tarokks
   - pro:          for every card play, deals out many guesses of the hidden hands that fit everything seen so far,
                   plays each guess to the end, and picks the card that scores best on average (Monte Carlo)
   AIs only use information a real player at the table would have. */
(function (root) {
'use strict';
const E = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : root.TarokkEngine;
// the learned card-play model (model.js), used in the search's imagined play-outs when it has weights
const MODEL = (typeof module !== 'undefined' && module.exports) ? require('./model.js') : root.TarokkModel;
const useModel = () => !!(MODEL && MODEL.ready() && !FLAGS.noModel);
// How the model helps: as a second opinion on each real decision (default), or by playing every card in the
// imagined play-outs (FLAGS.modelRollouts: sharper, but about six times slower per imagined deal).
const modelInRollouts = () => useModel() && FLAGS.modelRollouts;
const MODEL_WEIGHT = () => (FLAGS.modelWeight != null ? +FLAGS.modelWeight : 4);
const { isT, tv, suitOf, isHonour, isKing, points, beats, SUITS } = E;
const LEVELS = ['novice', 'intermediate', 'seasoned', 'pro'];
// Thresholds found by self-play tuning (tune.sh), Dec 2026: Intermediate bids with about 2 points
// less strength than before (+0.37 gold per player per hand); moving the kontra threshold made no difference.
const TUNE = { bid: 2, kontra: 0, kingTrick: 0, declTrump: 0 };
const FLAGS = (typeof process !== 'undefined' && process.env && process.env.TAROKK_AI) ? Object.fromEntries(process.env.TAROKK_AI.split(',').map(k => k.includes('=') ? [k.split('=')[0], +k.split('=')[1]] : [k, true])) : {};

function strength(hand) {
  const ts = hand.filter(isT);
  const nT = ts.length;
  const has = c => hand.includes(c);
  const highs = ts.filter(c => tv(c) >= 17 && tv(c) <= 20).length;
  const kings = hand.filter(isKing).length;
  const queens = hand.filter(c => !isT(c) && c[1] === 'Q').length;
  const voids = SUITS.filter(s => !hand.some(c => c[0] === s)).length;
  let s = nT + 3 * has('T22') + 2.5 * has('T21') + 0.5 * has('T1') + 0.7 * highs + kings + 0.4 * queens + 0.6 * voids;
  if (!has('T22') && !has('T21')) s -= 1;
  return s;
}
const str = c => (isT(c) ? 100 + tv(c) : E.RANKS.length - E.RANKS.indexOf(c[1]));
const rnd = m => E.rngNext(m.rs);
const pick = (m, arr) => arr[Math.floor(rnd(m) * arr.length)];

// ---------- Bidding ----------
function bid(m, p, level) {
  const h = m.hand, hand = h.hands[p];
  const opts = E.bidOptions(h, p);
  let s = strength(hand);
  if (level === 'novice') s += (rnd(m) - 0.5) * 5;
  if (level === 'seasoned' || level === 'pro') s += 0.3;
  if (level === 'intermediate') s += TUNE.bid; // tuned for Intermediate; it didn't carry over to Seasoned
  let max = s < 9 ? 0 : s < 11 ? 1 : s < 13 ? 2 : s < 15.5 ? 3 : 4;
  if (level === 'novice') max = Math.min(max, 2);
  if (!hand.some(isHonour)) max = 0;
  const pass = opts.find(o => o.type === 'pass');
  if (pass && pass.yielded && max < 3 && level !== 'novice') return pass;
  const hold = opts.find(o => o.type === 'hold');
  if (hold && hold.level <= max) return hold;
  const bids = opts.filter(o => o.type === 'bid' && !o.proba && o.level <= max && !(level === 'novice' && o.cue));
  if (bids.length) {
    const cue = bids.find(o => o.cue);
    const cueP = level === 'intermediate' ? 0.35 : 0.6;
    if (cue && rnd(m) < cueP) return cue;
    const plain = bids.filter(o => !o.cue);
    return plain.length ? plain[0] : bids[0];
  }
  if (pass) return pass;
  return hold || opts[0]; // forced (yield situation without the promised cards)
}

// ---------- Discard ----------
function discard(m, p, level) {
  const h = m.hand;
  const need = h.exch.need[p];
  let hand = h.hands[p].slice();
  const chosen = [];
  const isDecl = p === h.declarer;
  // Kégl: players whose discards count for themselves (the declarer, and anyone sure to defend: here, a
  // non-declarer without the XX) throw high-value suit cards; the declarer's partner throws low ones.
  const ownPile = isDecl || (!FLAGS.noKeglDiscard && !hand.includes('T20') && !(h.bid.cue && h.bid.cue.card && hand.includes(h.bid.cue.card)));
  // ...and a declarer with 8 tarokks but no king keeps a queen: it can win late once the king is gone
  const keepQueen = !FLAGS.noKeglDiscard && isDecl && hand.filter(isT).length >= 8 && !hand.some(isKing);
  for (let k = 0; k < need; k++) {
    const legal = hand.filter(c => !E.discardForbidden(h, p, c));
    let best = null;
    if (level === 'novice') {
      const plain = legal.filter(c => !isT(c));
      best = pick(m, plain.length ? plain : legal);
    } else {
      let bestScore = -1e9;
      for (const c of legal) {
        let sc;
        if (isT(c)) sc = -50 - tv(c);
        else {
          const len = hand.filter(x => x[0] === c[0]).length;
          const hasKing = hand.includes(c[0] + 'K');
          sc = 20 + (ownPile ? points(c) * 1.2 : -points(c) * 1.5) + (hasKing ? -2 : 0) + (6 - len * 1.6);
          if (keepQueen && c[1] === 'Q' && hand.filter(x => !isT(x) && x[1] === 'Q').length === 1) sc -= 40;
        }
        if (sc > bestScore) { bestScore = sc; best = c; }
      }
    }
    chosen.push(best);
    hand = hand.filter(c => c !== best);
  }
  return chosen;
}

function annul(m, p) {
  return m.hand.hands[p].filter(isKing).length !== 4; // the other annul-able holdings are all very poor
}

function call(m, p) {
  const h = m.hand;
  const opts = E.callOptions(h);
  if (opts.length === 1) return opts[0].card;
  const plain = opts.find(o => !o.self && !o.any);
  if (strength(h.hands[p]) >= 17.5) { const self = opts.find(o => o.self && o.card === 'T20'); if (self) return self.card; }
  return (plain || opts[0]).card;
}

// ---------- Announcements ----------
// Trull with all three honours in hand: the only risk is the pagát being caught, and with a few
// tarokks to spare it can be kept back (it was announced too rarely before, Dec 2026).
function trullSafe(hand) {
  if (FLAGS.oldTrull) return ['T1', 'T21', 'T22'].every(c => hand.includes(c)) && hand.filter(isT).length >= 6;
  return ['T1', 'T21', 'T22'].every(c => hand.includes(c)) && hand.filter(isT).length >= 4;
}
// Pagát ultimó needs the last trump standing: long tarokks and the top honours to draw the others'.
// The old rule (9 tarokks, or 8 with one honour) lost too often.
function ultimoSafe(h, p) {
  const hand = h.hands[p], nT = hand.filter(isT).length;
  if (!hand.includes('T1')) return false;
  if (FLAGS.oldUlt) return h.side[p] === 'D' ? (nT >= 9 || (nT >= 8 && (hand.includes('T21') || hand.includes('T22')))) : nT >= 9;
  const tops = ['T22', 'T21', 'T20', 'T19'].filter(c => hand.includes(c)).length;
  return (nT >= 9 && tops >= 1) || (nT >= 8 && hand.includes('T22') && hand.includes('T21'));
}
function announce(m, p, level) {
  const h = m.hand, hand = h.hands[p];
  const o = E.announceOptions(h, p);
  const S = h.side[p];
  const has = c => hand.includes(c);
  const nT = hand.filter(isT).length;
  const s = strength(hand);
  const novice = level === 'novice';
  const a = { type: 'announce', declare: (o.declare && (!novice || rnd(m) < 0.5)) ? o.declare : 0, bonuses: [], kontras: [] };
  const want = k => { if (o.bonuses.some(b => b.key === k) && !a.bonuses.includes(k)) a.bonuses.push(k); };
  const kon = k => { if (o.kontras.some(b => b.key === k) && !a.kontras.includes(k)) a.kontras.push(k); };
  for (const md of o.mandatory) {
    if (md.kind === 'kontraGame') kon('game');
    if (md.kind === 'ultimo') { want(S + ':ultimo'); if (o.declare) a.declare = o.declare; }
  }
  if (!novice && h.ann.turns[p] === 0) {
    const kontraAt = (level === 'intermediate' ? 12 : 11.2) + TUNE.kontra;
    if (S === 'D') {
      if (trullSafe(hand)) want('D:trull');
      // The declarer's partner with two honours: the declarer bid, so holds an honour, which must be
      // the third. Trull is all but certain, worth showing the partnership for.
      const sure = !FLAGS.noSureTrull && p !== h.declarer && h.called && has(h.called) && !h.bid.proba &&
        ['T1', 'T21', 'T22'].filter(has).length === 2 && nT >= 4;
      if (sure) { want('D:trull'); a.sure = true; }
      // The declarer with the XXII and XXI and six tarokks: the pagát rarely escapes. Measured with real
      // play for Pro, +0.6 gold a hand (John McLeod's report, Dec 2026); the search's all-seeing play-outs
      // rate it lower, so it doesn't get to take it back.
      if (twoHonourTrull(h, p)) { want('D:trull'); a.sure = true; }
      if (hand.filter(isKing).length === 4 && nT >= 6 && has('T22')) want('D:kings4');
      if (ultimoSafe(h, p)) want('D:ultimo');
      if (s >= 18.5) want('D:double');
    } else {
      if (s >= kontraAt && h.items.game.kontra === 0) kon('game');
      if (trullSafe(hand)) want('O:trull');
      if (ultimoSafe(h, p)) want('O:ultimo');
    }
  }
  if (!novice && (level !== 'intermediate' || !h.ann.turns[p])) {
    const kb = keglBonuses(h, p);
    for (const k of kb) want(k);
    if (kb.length) a.sure = true;
  }
  if (!novice) for (const k of o.kontras) {
    const it = h.items[k.key];
    if (k.level % 2 === 0) {
      if (it.type === 'game' && p === h.declarer && s >= 16 && k.level === 2) kon(k.key);
      continue;
    }
    if (it.type === 'game') continue;
    switch (it.type) {
      case 'ultimo': if (nT >= 6 && (has('T22') || has('T21'))) kon(k.key); break;
      case 'trull': if (has('T22')) kon(k.key); break;
      // not against a side that declared 8+ tarokks: the kings get ruffed (Pete's report, Dec 2026;
      // measured: dropping those kontras +0.6 ± 1.1)
      case 'kings4': if (hand.some(isKing) && nT >= 5 && !(Math.max(...[0, 1, 2, 3].filter(q => h.side[q] !== S).map(q => h.ann.declared[q] || 0)) >= 8)) kon(k.key); break;
      case 'double': if (s >= 9) kon(k.key); break;
      case 'volat': if (s >= 7) kon(k.key); break;
      default: if (E.BONUS[it.type].ill && nT >= 6 && (has('T22') || has('T21'))) kon(k.key);
    }
  }
  const sure = a.sure; delete a.sure;
  if (a.bonuses.length && !a.kontras.length && h.ann.pub[p] == null && h.ann.ref !== S && !sure) {
    if (S === 'O' && o.kontras.some(k => k.key === 'game') && s >= 9) a.kontras.push('game');
    else a.bonuses = [];
  }
  if (E.validateAnnounce(h, p, a)) {
    const b = { type: 'announce', declare: o.declare || 0, bonuses: [], kontras: [] };
    for (const md of o.mandatory) {
      if (md.kind === 'kontraGame') b.kontras.push('game');
      if (md.kind === 'ultimo') b.bonuses.push(S + ':ultimo');
    }
    if (!E.validateAnnounce(h, p, b)) return b;
    // never hand back something the rules refuse: try adding a kontra, then the bare minimum
    for (const k of o.kontras) { const c = Object.assign({}, b, { kontras: b.kontras.concat([k.key]) }); if (!E.validateAnnounce(h, p, c)) return c; }
    for (const d of [o.declare || 0, 0]) { const c = { type: 'announce', declare: d, bonuses: [], kontras: [] }; if (!E.validateAnnounce(h, p, c)) return c; }
    return b;
  }
  return a;
}

// ---------- Card play: shared knowledge ----------
function relation(h, p, q) {
  if (q === p) return 'ally';
  const S = h.side[p];
  if (h.ann.pub[q]) return h.ann.pub[q] === S ? 'ally' : 'enemy';
  if (q === h.declarer) return S === 'D' ? 'ally' : 'enemy';
  if (p === h.partner) return 'enemy'; // the partner knows everyone
  // once the declarer's partner has shown himself (an announcement or a kontra), everyone else is a
  // defender (Pete's report, Dec 2026: Mitz overtook his fellow defender's XVIII with the XIX)
  if ([0, 1, 2, 3].some(r => r !== p && r !== q && r !== h.declarer && h.ann.pub[r] === 'D')) return S === 'O' ? 'ally' : 'enemy';
  if (h.play && h.play.revealed && h.partner < 0) return S === 'O' ? 'ally' : 'enemy';
  if (S === 'O' && h.calledSkartBy === p) return 'ally';
  return 'unknown';
}
// Reading the play: who smears points onto whose tricks, and who overtakes whom, hints at the hidden partnership.
// Returns evidence per player: positive = looks like the declarer's side, negative = looks like a defender.
function partnerEvidence(h, p) {
  const e = [0, 0, 0, 0];
  const S = h.side[p], other = S === 'D' ? 'O' : 'D';
  const ks = q => { const r = relation(h, p, q); return r === 'unknown' ? null : r === 'ally' ? S : other; };
  const all = h.play.tricks.map(t => t.cards).concat(h.play.trick.length ? [h.play.trick] : []);
  for (const cards of all) {
    const led = suitOf(cards[0].c);
    for (let i = 1; i < cards.length; i++) {
      const q = cards[i].p;
      if (ks(q)) continue;
      let w = 0;
      for (let j = 1; j < i; j++) if (beats(cards[j].c, cards[w].c, led)) w = j;
      const ws = ks(cards[w].p);
      if (!ws) continue;
      const over = beats(cards[i].c, cards[w].c, led), pts = points(cards[i].c);
      const sign = ws === 'D' ? 1 : -1;
      if (over) e[q] -= 1.5 * sign;          // overtaking a side's winning card: probably not on that side
      else if (pts >= 3) e[q] += 1.5 * sign; // feeding points to a side's winning card: probably on that side
    }
  }
  return e;
}
function relationInfer(h, p, q, e) {
  const r = relation(h, p, q);
  if (r !== 'unknown') return r;
  const S = h.side[p];
  if (S === 'O') {
    const unk = [0, 1, 2, 3].filter(x => x !== p && x !== h.declarer && relation(h, p, x) === 'unknown');
    if (unk.length === 1) { // the other non-declarer has shown their side, so this one is on the opposite side
      const o = [0, 1, 2, 3].find(x => x !== p && x !== h.declarer && x !== q);
      return relation(h, p, o) === 'enemy' ? 'ally' : 'enemy';
    }
    if (unk.length !== 2) return 'unknown';
    if (!FLAGS.useEvidence) return 'unknown'; // play-reading guesses measured no better than not guessing
    const [a, b] = unk;
    const d = e[a] - e[b];
    if (Math.abs(d) >= 1.5) return q === (d > 0 ? a : b) ? 'enemy' : 'ally';
    if (e[q] >= 2.5) return 'enemy';
    if (e[q] <= -2.5) return 'ally';
    return 'unknown';
  }
  // the declarer looking for a partner
  if (!FLAGS.useEvidence) return 'unknown';
  const unk = [0, 1, 2, 3].filter(x => x !== p && relation(h, p, x) === 'unknown');
  const best = unk.slice().sort((x, y) => e[y] - e[x]);
  if (e[best[0]] >= 1.5 && (best.length < 2 || e[best[0]] - e[best[1]] >= 1.5)) return q === best[0] ? 'ally' : 'enemy';
  if (e[q] <= -1.5) return 'enemy';
  return 'unknown';
}
function unseenTarokks(h, p) {
  const seen = new Set(h.hands[p]);
  for (const t of h.play.tricks) for (const x of t.cards) seen.add(x.c);
  for (const x of h.play.trick) seen.add(x.c);
  for (const c of h.skartBy[p]) seen.add(c);
  for (const c of h.skartD) if (isT(c)) seen.add(c); // the declarer's discarded tarokks were shown
  const out = [];
  for (let i = 1; i <= 22; i++) if (!seen.has('T' + i)) out.push(i);
  return out;
}
function suitPlayed(h, s) {
  let n = 0;
  for (const t of h.play.tricks) if (suitOf(t.cards[0].c) === s) n++;
  return n;
}
// who has shown out of what: voids[q][suit or 'T']
function voids(h) {
  const v = [0, 1, 2, 3].map(() => ({}));
  const all = h.play.tricks.map(t => t.cards).concat(h.play.trick.length ? [h.play.trick] : []);
  for (const cards of all) {
    const led = suitOf(cards[0].c);
    for (let i = 1; i < cards.length; i++) {
      const s = suitOf(cards[i].c);
      if (s !== led) {
        v[cards[i].p][led] = true;
        if (led !== 'T' && s !== 'T') v[cards[i].p].T = true;
      }
    }
  }
  return v;
}
function lowest(cards, avoid) {
  const pool = cards.filter(c => !avoid.includes(c));
  const use = pool.length ? pool : cards;
  return use.slice().sort((a, b) => points(a) - points(b) || str(a) - str(b))[0];
}
function highestPts(cards, avoid) {
  const pool = cards.filter(c => !avoid.includes(c));
  const use = pool.length ? pool : cards;
  return use.slice().sort((a, b) => points(b) - points(a) || str(a) - str(b))[0];
}

// ---------- Card play: rule-of-thumb player (intermediate; seasoned adds card counting) ----------
// In the Pro search's play-outs (h.omni) every player sees the sampled deal: real voids, real
// partnerships and where the honours really are. Play-outs that see more judge each card better.
function omniVoids(h) {
  return [0, 1, 2, 3].map(q => {
    const v = { T: !h.hands[q].some(isT) };
    for (const s of SUITS) v[s] = !h.hands[q].some(c => !isT(c) && c[0] === s);
    return v;
  });
}
function heuristicPlay(m, p, legal, track) {
  const h = m.hand, pl = h.play;
  if (legal.length === 1) return legal[0];
  const hand = h.hands[p];
  const omni = !!h.omni;
  if (omni) track = true;
  const unseen = omni ? [0, 1, 2, 3].filter(q => q !== p).flatMap(q => h.hands[q].filter(isT).map(tv)) : unseenTarokks(h, p);
  const topUnseen = unseen.length ? Math.max(...unseen) : 0;
  const skizOut = unseen.includes(22);
  const tr = pl.trick;
  const nT = hand.filter(isT).length;
  const S = h.side[p];
  const keep = ['T1'];
  if (skizOut) keep.push('T21');
  const vd = omni ? omniVoids(h) : track ? voids(h) : null;
  const ev = track && !omni ? partnerEvidence(h, p) : null;
  const rel_ = q => (omni ? (h.side[q] === h.side[p] ? 'ally' : 'enemy') : track && !FLAGS.noInfer ? relationInfer(h, p, q, ev) : relation(h, p, q));
  const enemyUlti = !!h.items[(S === 'D' ? 'O' : 'D') + ':ultimo'] && !hand.includes('T1');
  // What each side has announced decides what to play for (Pete, Dec 2026): pagát ultimó, trull, four
  // kings, double game or volát, and the XXI catch, for the side that announced it and against it.
  const OS = S === 'D' ? 'O' : 'D', goal = FLAGS.noGoals ? {} : {
    ulti: !!h.items[S + ':ultimo'], antiUlti: enemyUlti,
    trull: !!h.items[S + ':trull'], antiTrull: !!h.items[OS + ':trull'],
    kings: !!h.items[S + ':kings4'], antiKings: !!h.items[OS + ':kings4'],
    big: !!(h.items[S + ':double'] || h.items[S + ':volat']),
    antiBig: !!(h.items[OS + ':double'] || h.items[OS + ':volat']), antiVolat: !!h.items[OS + ':volat'],
    xxi: !!h.items[S + ':xxi'], antiXxi: !!h.items[OS + ':xxi'],
  };
  const after = [];
  for (let i = tr.length + 1; i < 4; i++) after.push((p + i - tr.length) % 4);
  const afterOutOfTrumps = !!track && after.length > 0 && after.every(q => vd[q].T);
  const others = [0, 1, 2, 3].filter(q => q !== p);

  if (!tr.length) { // leading
    // against a side that declared 8 or 9 tarokks, lead plain cards (John McLeod, Dec 2026)
    if (!FLAGS.noLongLead && !omni && legal.some(c => !isT(c)) && others.some(q => h.ann.declared[q] >= 8 && rel_(q) === 'enemy'))
      legal = legal.filter(c => !isT(c));
    const ts = legal.filter(isT);
    const ulti = h.items[S + ':ultimo'];
    if ((goal.antiUlti || (track && enemyUlti && FLAGS.hunt)) && !goal.big) { // keep tarokks for the last trick: lead suits instead
      const plain = legal.filter(c => !isT(c));
      if (plain.length && !FLAGS.noKeglPlay) { // Kégl: "lead a black suit against an ultimó", the short one
        const black = plain.filter(c => c[0] === 'C' || c[0] === 'S');
        if (black.length) { const len = su => hand.filter(c => c[0] === su).length; return black.sort((a, b) => len(a[0]) - len(b[0]) || points(a) - points(b))[0]; }
      }
      if (plain.length) return FLAGS.huntLow ? lowest(plain, []) : (plain.find(isKing) || lowest(plain, []));
    }
    if (ulti && ts.length) {
      const top = ts.filter(c => tv(c) > topUnseen && c !== 'T1');
      if (top.length) return top.sort((a, b) => tv(a) - tv(b))[0];
      return lowest(ts, ['T1', 'T22', 'T21']);
    }
    // double game or volát: draw the defenders' tarokks with the top ones, then cash kings
    if (goal.big && ts.length) {
      const top = ts.filter(c => tv(c) > topUnseen && c !== 'T1');
      if (top.length) return top.sort((a, b) => tv(b) - tv(a))[0];
    }
    // against trull: lead high tarokks so the pagát and the XXI have to come out under them
    if (goal.antiTrull && ts.length && !goal.antiUlti) {
      const high = ts.filter(c => c !== 'T1' && c !== 'T21' && (c !== 'T22' || !unseen.includes(21)) && tv(c) >= 15);
      if (high.length) return high.sort((a, b) => tv(b) - tv(a))[0];
    }
    // our XXI catch: the skíz's partner leads tarokks to force the XXI out
    if (goal.xxi && !hand.includes('T22') && unseen.includes(21) && ts.some(c => c !== 'T1' && c !== 'T21'))
      return lowest(ts, ['T1', 'T21']);
    // a partner (or I) declared 8 or 9 tarokks: draw the others' tarokks for them
    const longAlly = [0, 1, 2, 3].some(q => h.ann.declared[q] >= 8 && (q === p || rel_(q) === 'ally'));
    if (!FLAGS.noLongLead && longAlly && ts.length && unseen.some(v => v !== 1)) {
      // ...but keep the skíz back while the XXI is out, to catch it (Pete's report, Dec 2026)
      const top = ts.filter(c => tv(c) > topUnseen && c !== 'T1' && !(c === 'T22' && unseen.includes(21) && ts.length > 2));
      return top.length ? top.sort((a, b) => tv(a) - tv(b))[0] : lowest(ts, keep.concat(['T22']));
    }
    // our trull with the pagát still out (Pete's report, Dec 2026): lead a sure-winning tarokk to draw it
    const drawP = drawPagatLead(h, p, legal, unseen);
    if (drawP) return drawP;
    // hunting the XXI: with the skíz and tarokks to spare, lead low tarokks until the XXI has to come out
    // (only on request: leading low from the skíz's own hand lets the XXI win the trick before the skíz
    // can be played - Pete's report, Dec 2026. The skíz's partner leads tarokks instead: goal.xxi below)
    if (FLAGS.hunt21 && hand.includes('T22') && unseen.includes(21) && ts.filter(c => c !== 'T22' && c !== 'T1').length >= (goal.xxi ? 1 : 3)) {
      const low = ts.filter(c => c !== 'T22' && c !== 'T1' && c !== 'T21');
      if (low.length) return lowest(low, []);
    }
    // the declarer with a sure-winning tarokk (not an honour) and no king to cash draws trumps rather than
    // leading a low suit card into an opponent's king (Pete's report, Dec 2026)
    if (!FLAGS.noDeclDraw && !omni && p === h.declarer && !legal.some(isKing) && unseen.some(v => v > 1)) {
      // the called tarokk is my partner's, so it doesn't threaten my lead
      const theirs = unseen.filter(v => !(h.called && isT(h.called) && v === tv(h.called) && !h.alone));
      const top = theirs.length ? Math.max(...theirs) : 0;
      const sure = ts.filter(c => !['T1', 'T21', 'T22'].includes(c) && tv(c) > top).sort((a, b) => tv(a) - tv(b));
      if (sure.length) return sure[0];
    }
    if (!FLAGS.noKeglPlay && !omni) {
      // Kégl: the declarer's partner leads tarokks (low ones, keeping the honours), above all after a trull
      if (S === 'D' && p === h.partner && hand.includes(h.called) && pl.trickNo <= 6 && (goal.trull || nT >= 4)) {
        const low = ts.filter(c => !['T1', 'T21', 'T22'].includes(c));
        if (low.length) return lowest(low, []);
      }
      // Kégl: a defender's first lead comes from a suit without its king, to hinder a strong declarer
      if (pl.trickNo === 1 && S === 'O') {
        const kingless = legal.filter(c => !isT(c) && !hand.includes(c[0] + 'K'));
        if (kingless.length) return lowest(kingless, []);
      }
    }
    let kings = legal.filter(isKing);
    if (track) kings = kings.filter(c => others.every(q => rel_(q) === 'ally' || !vd[q][c[0]] || vd[q].T));
    else kings = kings.filter(c => suitPlayed(h, c[0]) === 0);
    if (kings.length && (pl.trickNo <= (track ? 7 : 5) + TUNE.kingTrick || goal.kings)) return kings[0];
    if (ts.length) {
      const top = ts.filter(c => tv(c) > topUnseen && c !== 'T1');
      if (S === 'D' && top.length && nT >= 3) return top.sort((a, b) => tv(a) - tv(b))[0];
      if (S === 'D' && nT >= 5 + TUNE.declTrump) return lowest(ts, keep.concat(['T22']));
    }
    let suits = legal.filter(c => !isT(c));
    if (track && suits.length) { // prefer a suit an ally is void in (they can trump it)
      const good = suits.filter(c => others.some(q => rel_(q) === 'ally' && vd[q][c[0]] && !vd[q].T));
      if (good.length) suits = good;
    }
    if (suits.length) return lowest(suits, []);
    return lowest(legal, keep.concat(['T22']));
  }

  const led = suitOf(tr[0].c);
  let wi = 0;
  for (let i = 1; i < tr.length; i++) if (beats(tr[i].c, tr[wi].c, led)) wi = i;
  const cur = tr[wi];
  const rel = rel_(cur.p);
  const isLast = tr.length === 3;
  const pts = tr.reduce((s, x) => s + points(x.c), 0);
  const winners = legal.filter(c => beats(c, cur.c, led));
  const xxi = tr.find(x => x.c === 'T21');
  if (xxi && legal.includes('T22') && rel_(xxi.p) !== 'ally') return 'T22';
  const pag = tr.find(x => x.c === 'T1');
  if (track && !FLAGS.noCatch && pag && rel_(pag.p) !== 'ally' && rel !== 'ally' && winners.length) { // catch the pagát
    const cheap = winners.filter(c => c !== 'T22' || winners.length === 1).sort((a, b) => str(a) - str(b));
    if (cheap.length) return cheap[0];
  }
  const topTrump = c => isT(c) && (tv(c) > topUnseen || afterOutOfTrumps);
  // against a double game or volát every trick counts: take it with the cheapest card that wins
  if ((goal.antiVolat || (goal.antiBig && pts >= 2)) && winners.length && rel !== 'ally') {
    const cheap = winners.filter(c => c !== 'T1' || winners.length === 1).sort((a, b) => str(a) - str(b));
    const sure = cheap.filter(c => isLast || topTrump(c));
    return (sure.length ? sure : cheap)[0];
  }
  // the pagát wins this trick and only allies play after me: bank it while it's safe, unless we're
  // playing for the ultimó or I have the tarokks to keep it to the end (Pete's report, Dec 2026)
  if (!FLAGS.noCashPagat && legal.includes('T1') && !goal.ulti && rel !== 'ally' && beats('T1', cur.c, led) && after.length &&
      after.every(q => rel_(q) === 'ally') && unseen.filter(v => v > 1).length > hand.filter(c => isT(c) && c !== 'T1').length) return 'T1';
  // a pagát kept to the end is nearly always caught: with two tricks left and no ultimó of ours, cash it
  // on a trick it wins now (Pete's report, Dec 2026: Zsolt kept it for the last trick and lost it)
  if (!FLAGS.noCashPagat && legal.includes('T1') && pl.trickNo >= 8 && !goal.ulti && rel !== 'ally' && beats('T1', cur.c, led) &&
      unseen.some(v => v > 1)) return 'T1';
  // protect the XXI: while the skíz is out, cash it whenever nobody after me can hold the skíz
  if (!FLAGS.noCash21 && legal.includes('T21') && skizOut && beats('T21', cur.c, led)) {
    const noSkizAfter = isLast || after.every(q => rel_(q) === 'ally' || (track && vd[q].T));
    if (noSkizAfter && (nT <= 3 || pts >= 5 || goal.antiXxi || goal.trull)) return 'T21';
  }

  if (rel === 'ally') {
    let safe = isLast || cur.c === 'T22' || topTrump(cur.c);
    if (!safe && track && !isT(cur.c)) // ally's suit card holds if nobody after can beat it
      safe = after.every(q => rel_(q) === 'ally' || (!vd[q][led])) && cur.c[1] === 'K' && suitPlayed(h, led) === 0;
    // Kégl: with a trull to make, don't drop the pagát on a partner's small tarokk; keep it to force high ones out
    // with the skíz gone the XXI can't be caught: keep it to win a trick of its own (Pete's report, Dec 2026)
    if (safe) return highestPts(legal, isLast ? (goal.trull && !FLAGS.noKeglPlay && pl.trickNo < 8 ? ['T22', 'T1'] : ['T22']).concat(skizOut ? [] : ['T21']) : ['T22', 'T21', 'T1']);
    // an opponent can still overtake my partner: cover with a sure winner that isn't an honour, or with
    // anything that wins when our side plays for a double game or volát (Pete's report, Dec 2026: Mitz
    // kept ducking under his partner's small tarokks and the defenders took the tricks)
    var cover = !FLAGS.noCover && (!omni || goal.big) && after.some(q => rel_(q) !== 'ally') &&
      (winners.some(c => topTrump(c) && !['T1', 'T21', 'T22'].includes(c)) || (goal.big && winners.length) ||
       // a king in the trick: take it with a tarokk only the skíz could beat (Pete's report, Dec 2026)
       (tr.some(x => isKing(x.c)) && winners.some(c => isT(c) && !['T1', 'T21', 'T22'].includes(c) && unseen.every(v => v === 22 || v < tv(c)))));
    if (!cover && !(track && FLAGS.cover && after.some(q => rel_(q) !== 'ally') && winners.length)) return lowest(legal, keep.concat(['T22']));
  }
  const relW = rel === 'ally' ? (cover ? 'enemy' : 'unknown') : rel;
  if (winners.length) {
    if (isLast) {
      const cheap = winners.slice().sort((a, b) => str(a) - str(b));
      const c0 = cheap[0];
      if (relW === 'unknown' && pts < 3 && (c0 === 'T22' || c0 === 'T21')) return lowest(legal, keep.concat(['T22']));
      if (c0 === 'T1' && cheap.length > 1 && pl.trickNo < 9) return pts >= 5 ? c0 : cheap[1];
      return c0;
    }
    const safeWins = winners.filter(c => topTrump(c) || (!isT(c) && led !== 'T' && c[1] === 'K' && suitPlayed(h, led) === 0 &&
      (!track || after.every(q => !vd[q][led] || rel_(q) === 'ally'))));
    if (safeWins.length && (pts >= 3 || relW === 'enemy')) {
      // Kégl: the XX's holder who couldn't announce trull shows his high honour first, when it's safe
      if (!FLAGS.noKeglPlay && !omni && S === 'D' && p === h.partner && hand.includes('T20') && safeWins.includes('T20') && !h.items['D:trull']) {
        if (safeWins.includes('T22')) return 'T22';
        if (safeWins.includes('T21') && (!skizOut || isLast || after.every(q => rel_(q) === 'ally'))) return 'T21';
      }
      const nonHonour = safeWins.filter(c => c !== 'T21' && c !== 'T22');
      return (nonHonour.length ? nonHonour : safeWins).sort((a, b) => str(a) - str(b))[0];
    }
    if (relW === 'enemy' || pts >= 4) {
      const usable = winners.filter(c => !keep.includes(c) && c !== 'T22');
      if (usable.length) return usable.sort((a, b) => str(b) - str(a))[0];
    }
  }
  return lowest(legal, keep.concat(['T22']));
}

// ---------- Card play: Monte Carlo (pro) ----------
// Deal the unseen cards to the other players in a way consistent with what has been seen
// (who is out of which suit, shown discards, promised cards from invitations), many times over.
function sampleWorld(m, p) {
  const h = m.hand;
  const seen = new Set(h.hands[p]);
  for (const t of h.play.tricks) for (const x of t.cards) seen.add(x.c);
  for (const x of h.play.trick) seen.add(x.c);
  for (const c of h.skartBy[p]) seen.add(c);
  if (p !== h.declarer) h.skartD.filter(isT).forEach(c => seen.add(c));
  const U = E.fullDeck().filter(c => !seen.has(c));
  const vd = voids(h);
  const others = [0, 1, 2, 3].filter(q => q !== p);
  const must = {};
  const b = h.bid;
  if (b.cue && b.cue.by !== p && !seen.has(b.cue.card)) must[b.cue.card] = b.cue.by;
  if (b.yielded && b.yielded.by !== p && !seen.has('T20')) must.T20 = b.yielded.by;
  for (let attempt = 0; attempt < 60; attempt++) {
    const relax = attempt >= 40;
    const pool = E.shuffle(U.slice(), m.rs);
    const hands = {}, skart = {};
    for (const q of others) { hands[q] = []; skart[q] = []; }
    let okAll = true;
    for (const [c, q] of Object.entries(must)) { hands[q].push(c); pool.splice(pool.indexOf(c), 1); }
    for (const q of others) {
      const len = h.skartBy[q].length;
      if (!len) continue;
      const shownT = q === h.declarer ? h.skartD.filter(isT) : [];
      let nT = q === h.declarer ? 0 : h.tarokkDiscards[q];
      let nS = len - shownT.length - nT;
      skart[q].push(...shownT);
      for (let i = pool.length - 1; i >= 0 && (nT > 0 || nS > 0); i--) {
        const c = pool[i];
        if (isT(c)) { if (nT > 0 && !isHonour(c) && c !== 'T20' && must[c] == null) { skart[q].push(c); pool.splice(i, 1); nT--; } }
        else if (nS > 0 && !isKing(c)) { skart[q].push(c); pool.splice(i, 1); nS--; }
      }
      if (nT > 0 || nS > 0) { okAll = false; break; }
    }
    if (!okAll) continue;
    const space = q => h.hands[q].length - hands[q].length;
    const elig = c => others.filter(q => space(q) > 0 && (relax || !vd[q][suitOf(c)]));
    pool.sort((a, c2) => elig(a).length - elig(c2).length);
    for (const c of pool) {
      const e = elig(c);
      if (!e.length) { okAll = false; break; }
      const tot = e.reduce((s, q) => s + space(q), 0);
      let r = E.rngNext(m.rs) * tot, chosen = e[0];
      for (const q of e) { r -= space(q); if (r < 0) { chosen = q; break; } }
      hands[chosen].push(c);
    }
    if (!okAll) continue;
    return { hands, skart };
  }
  return null;
}
// What the table has revealed about each hidden hand: bidders hold an honour, declared tarokk counts are exact,
// announcers hold their bonus card. Used to reject sampled deals that contradict it.
function handConstraints(h, p) {
  const played = [[], [], [], []];
  for (const t of h.play.tricks) for (const x of t.cards) played[x.p].push(x.c);
  for (const x of h.play.trick) played[x.p].push(x.c);
  const cons = [0, 1, 2, 3].map(() => ({ honour: false, nT: null, cards: [] }));
  for (const a of h.bid.actions) if (a.type === 'bid' && !(h.bid.proba && a.p === h.declarer)) cons[a.p].honour = true;
  for (let q = 0; q < 4; q++) if (h.ann.declared[q]) cons[q].nT = h.ann.declared[q] - played[q].filter(isT).length;
  for (const it of Object.values(h.items)) {
    if (it.type === 'game' || it.by == null) continue;
    const def = E.BONUS[it.type];
    const c = def.king ? it.param + 'K' : def.card;
    if (c && !played[it.by].includes(c)) cons[it.by].cards.push(c);
  }
  for (let q = 0; q < 4; q++) if (cons[q].honour && played[q].some(isHonour)) cons[q].honour = false;
  // softer hints from the bidding: who passed straight away, and how high each player went
  for (let q = 0; q < 4; q++) {
    const acts = h.bid.actions.filter(a => a.p === q);
    cons[q].played = played[q];
    cons[q].passedFirst = acts.length > 0 && acts[0].type === 'pass';
    cons[q].maxBid = Math.max(0, ...acts.filter(a => a.type === 'bid' && !a.cue).map(a => a.level));
  }
  // a declarer who calls a card they hold is choosing to play alone, which only a very strong hand does
  if (h.called && h.declarer >= 0 && h.declarer !== p && !(h.play && h.play.revealed)) cons[h.declarer].called = h.called;
  // a player who has shown their side (by an announcement or a kontra) holds the called card exactly
  // when they are the declarer's partner
  if (h.called && !(h.play && h.play.revealed)) for (let q = 0; q < 4; q++)
    if (q !== p && q !== h.declarer && h.ann.pub[q] && !played[q].includes(h.called)) { cons[q].side = h.ann.pub[q]; cons[q].sideCard = h.called; }
  return cons;
}
// How well a guessed hand fits the way its owner bid (1 = fits, lower = less likely). Judged on the hand
// they held when the play began: what they still hold plus what they have played.
function bidFit(c, hand) {
  if (FLAGS.noSoft || !c.played) return 1;
  const full = hand.concat(c.played);
  return bidLikelihood(c.passedFirst, c.maxBid, full) * (c.called ? selfCallFit(c.called, full) : 1);
}
// How likely the declarer is to hold the card they called: only a hand strong enough to go alone
// calls its own card (the AI's own rule: strength 17.5). John McLeod's report, Dec 2026: Pro gave
// away the pagát on a trick the declarer's partner was sure to win, counting the declarer alone as likely.
function selfCallFit(called, full) {
  if (FLAGS.noSelfCallFit || !full.includes(called)) return 1;
  return strength(full) >= 17.5 ? 1 : 0.03;
}
// Roughly how likely a hand is to have bid the way its owner did (the AI's own bidding as the guide).
function bidLikelihood(passedFirst, maxBid, hand) {
  const s = strength(hand);
  let w = 1;
  if (passedFirst && hand.some(isHonour)) w *= s >= 13 ? 0.1 : s >= 11 ? 0.25 : s >= 9.5 ? 0.6 : 1;
  const need = [0, 9, 10.5, 12.5, 14.5][Math.min(4, maxBid)];
  if (maxBid >= 1) w *= s < need - 1.5 ? 0.1 : s < need ? 0.35 : 1;
  return w;
}
function fits(w, cons, p) {
  for (const q of Object.keys(w.hands)) {
    const c = cons[q], hand = w.hands[q];
    if (c.honour && !hand.some(isHonour)) return false;
    if (c.nT != null && hand.filter(isT).length !== c.nT) return false;
    if (c.cards.some(x => !hand.includes(x))) return false;
    if (c.side && !FLAGS.noSideFit && (c.side === 'D') !== hand.includes(c.sideCard)) return false;
  }
  return true;
}
function sampleWorldFit(m, p, cons) {
  let w = null, fallback = null;
  for (let i = 0; i < 40; i++) {
    w = sampleWorld(m, p);
    if (!w) return w;
    if (!fits(w, cons, p)) continue;
    fallback = fallback || w;
    const wt = Object.keys(w.hands).reduce((a, q) => a * bidFit(cons[q], w.hands[q]), 1);
    if (rnd(m) < wt) return w;
  }
  return fallback || w; // couldn't satisfy everything: use the best guess we have
}
function buildSim(m, p, w) {
  const h = m.hand;
  const sim = { v: 1, seed: 0, rs: { s: (E.rngNext(m.rs) * 4294967296) >>> 0 }, illustrated: m.illustrated, names: m.names,
    levels: m.levels, scores: [0, 0, 0, 0], dealer: m.dealer, handNo: m.handNo, doubles: [], history: [], hand: JSON.parse(JSON.stringify(h)) };
  const s = sim.hand;
  for (const q of Object.keys(w.hands)) s.hands[q] = E.sortHand(w.hands[q]);
  for (const q of Object.keys(w.skart)) s.skartBy[q] = w.skart[q];
  s.skartD = s.skartBy[s.declarer].slice();
  s.skartO = [0, 1, 2, 3].filter(q => q !== s.declarer).flatMap(q => s.skartBy[q]);
  if (!(h.play && h.play.revealed) && p !== h.partner) {
    let partner = -1;
    for (let q = 0; q < 4; q++) if (s.hands[q].includes(s.called)) partner = q;
    s.alone = partner === -1 || partner === s.declarer;
    s.partner = s.alone ? -1 : partner;
    s.side = [0, 1, 2, 3].map(q => (q === s.declarer || q === s.partner ? 'D' : 'O'));
  }
  s.ann.pub = s.side.slice();
  return sim;
}
function rollout(sim) {
  let guard = 0;
  while (sim.hand.phase === 'play' && guard++ < 60) {
    const q = sim.hand.play.turn;
    const legal = E.legalPlays(sim.hand, q);
    const rule = heuristicPlay(sim, q, legal, false);
    E.act(sim, q, { type: 'play', card: modelInRollouts() ? MODEL.pick(sim.hand, q, legal, rule) : rule });
  }
}
function evalFor(sim, p) {
  const r = sim.hand.result;
  if (!r || r.kind !== 'played') return 0;
  const mine = sim.hand.side[p];
  return (mine === 'D' ? r.net : -r.net) * 6 + (mine === 'D' ? r.ptsD : r.ptsO) * 0.15;
}
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
// ms: think for about this long (in the game's background worker), trying many more deals
function proPlay(m, p, legal, budget, ms) {
  const deep = FLAGS.deep && !budget ? 3 : 1; // the benchmark opponent thinks three times as long
  const n = Math.max(budget ? 6 : 10, Math.min(budget ? 14 : 36 * deep, Math.ceil((budget || 260 * deep) / legal.length)));
  const nMax = ms ? Math.max(n, 400) : n, deadline = ms ? now() + ms : 0;
  const cons = FLAGS.noCons ? null : handConstraints(m.hand, p);
  const total = legal.map(() => 0);
  let used = 0;
  for (let i = 0; i < nMax; i++) {
    if (deadline && i >= n && now() > deadline) break;
    const w = cons ? sampleWorldFit(m, p, cons) : sampleWorld(m, p);
    if (!w) break;
    const base = buildSim(m, p, w);
    const baseJSON = JSON.stringify(base.hand);
    // the model's second opinion, on this guessed deal (it needs every hand, so it is asked per deal)
    if (useModel() && !FLAGS.modelRollouts && legal.length > 1) {
      const sc = MODEL.scores(base.hand, p, legal), wgt = MODEL_WEIGHT();
      legal.forEach((c, k) => { total[k] += wgt * sc[k]; });
    }
    legal.forEach((c, k) => {
      const sim = Object.assign({}, base, { rs: { s: base.rs.s }, scores: [0, 0, 0, 0], hand: JSON.parse(baseJSON) });
      if (!FLAGS.noOmni) sim.hand.omni = true;
      E.act(sim, p, { type: 'play', card: c });
      rollout(sim);
      total[k] += evalFor(sim, p);
    });
    used++;
  }
  if (!used) return heuristicPlay(m, p, legal, true);
  // A partner (or I) declared 8 or 9 tarokks: leading tarokks is the textbook play. The sampled
  // play-outs are too noisy to see it, so they get a nudge towards it (John McLeod, Dec 2026).
  const h = m.hand;
  if (!FLAGS.noLongLead && !h.play.trick.length && [0, 1, 2, 3].some(q => h.ann.declared[q] >= 8 && (q === p || relation(h, p, q) === 'ally')))
    legal.forEach((c, k) => { if (isT(c) && c !== 'T1') total[k] += used * 3; });
  // ...and the other way round: against a side that declared 8 or 9 tarokks, leading a tarokk only
  // draws the defenders' own trumps and helps them towards a volát (John McLeod, Dec 2026).
  else if (!FLAGS.noLongLead && !h.play.trick.length && legal.some(c => !isT(c)) &&
      [0, 1, 2, 3].some(q => h.ann.declared[q] >= 8 && q !== p && relation(h, p, q) === 'enemy'))
    legal.forEach((c, k) => { if (isT(c)) total[k] -= used * 3; });
  { const dp = drawPagatLead(h, p, legal, unseenTarokks(h, p)); if (dp) total[legal.indexOf(dp)] += used * 4; }
  // never lead the pagát while anyone else may hold a tarokk, unless it's our ultimó: the play-outs keep
  // a doomed pagát too long and over-rate getting rid of it this way (Pete's report, Dec 2026)
  if (!FLAGS.noPagatLeadGuard && !h.play.trick.length && legal.includes('T1') && legal.length > 1 && !h.items[h.side[p] + ':ultimo'] &&
      unseenTarokks(h, p).some(v => v > 1)) total[legal.indexOf('T1')] -= used * 10;
  // An ally already holds the trick and my tarokk wouldn't take it: near-ties go to the lower tarokk,
  // keeping the high ones for later (Pete's report, Dec 2026)
  if (!FLAGS.noLowTie && h.play.trick.length) {
    const tr = h.play.trick, w = tr[E.trickWinnerIdx(tr)], led = E.suitOf(tr[0].c);
    if (relation(h, p, w.p) === 'ally' || (h.side[w.p] === h.side[p] && h.omni))
      legal.forEach((c, k) => { if (isT(c) && !E.beats(c, w.c, led)) total[k] -= used * 0.02 * tv(c); });
  }
  // Kégl: a defender's first lead from a suit without its king (hinders a strong declarer); against an
  // ultimó, a short black suit. Nudges, as the play-outs see every card and under-rate both.
  if (!FLAGS.noKeglPlay && !h.play.trick.length && h.side[p] === 'O') {
    const hand = h.hands[p], len = su => hand.filter(c => c[0] === su).length;
    if (h.play.trickNo === 1 && !h.items['D:ultimo'])
      legal.forEach((c, k) => { if (!isT(c) && !hand.includes(c[0] + 'K')) total[k] += used * 2; });
    if (h.items['D:ultimo'] && !hand.includes('T1')) {
      const black = legal.filter(c => c[0] === 'C' || c[0] === 'S');
      const shortest = Math.min(...black.map(c => len(c[0])));
      legal.forEach((c, k) => { if (black.includes(c) && len(c[0]) === shortest) total[k] += used * 2; });
    }
  }
  let best = 0;
  for (let k = 1; k < legal.length; k++) if (total[k] > total[best]) best = k;
  if (FLAGS.debugPro) console.log('proPlay', p, used, legal.map((c, k) => c + ' ' + (total[k] / used).toFixed(2)).join('  '));
  return legal[best];
}

function play(m, p, level, opts) {
  const legal = E.legalPlays(m.hand, p);
  if (legal.length === 1) return legal[0];
  switch (level) {
    case 'novice': return rnd(m) < 0.45 ? pick(m, legal) : heuristicPlay(m, p, legal, false);
    case 'seasoned': // defenders look a few deals ahead; the declarer's side plays by card-counting rules of thumb
      return m.hand.side[p] === 'O' && !FLAGS.noLook ? proPlay(m, p, legal, 90) : heuristicPlay(m, p, legal, true);
    case 'pro': return proPlay(m, p, legal, 0, opts && opts.ms);
    default: return heuristicPlay(m, p, legal, false);
  }
}

// ---------- Bids and announcements by search (Pro, with time to think) ----------
// Deal the cards this player can't see (others' hands, their discards, the talon) at random, keeping
// what the table has shown: bidders hold an honour, an invitation shows its card, declared tarokk counts
// are exact, shown discards stay put. Then play the whole hand out from each choice and keep the best.
function sampleHidden(m, p) {
  const h = m.hand;
  const fixed = new Set(h.hands[p].concat(h.skartBy[p], h.shownSkart || []));
  const pool0 = E.fullDeck().filter(c => !fixed.has(c));
  const others = [0, 1, 2, 3].filter(q => q !== p);
  const cue = h.bid.cue && h.bid.cue.by !== p && h.bid.cue.by >= 0 ? h.bid.cue : null;
  const bidders = new Set(h.bid.actions.filter(a => a.type === 'bid' && !(h.bid.proba && a.p === h.declarer)).map(a => a.p));
  const bidInfo = {};
  for (const q of others) {
    const acts = h.bid.actions.filter(a => a.p === q);
    bidInfo[q] = { passedFirst: acts.length > 0 && acts[0].type === 'pass',
      maxBid: Math.max(0, ...acts.filter(a => (a.type === 'bid' || a.type === 'hold') && !(h.bid.proba && q === h.declarer)).map(a => a.level)) };
  }
  let fallback = null;
  for (let tries = 0; tries < 80; tries++) {
    const pool = pool0.slice();
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd(m) * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const hands = {}, skart = {};
    if (cue) { pool.splice(pool.indexOf(cue.card), 1); }
    for (const q of others) {
      hands[q] = cue && q === cue.by ? [cue.card] : [];
      while (hands[q].length < h.hands[q].length) hands[q].push(pool.pop());
      const shown = q === h.declarer ? (h.shownSkart || []).slice() : [];
      skart[q] = shown.concat(pool.splice(0, h.skartBy[q].length - shown.length));
    }
    const talon = pool.splice(0, h.talon.length);
    if (pool.length) continue; // sizes didn't add up
    const ok = others.every(q => (!bidders.has(q) || hands[q].some(isHonour)) &&
      (!h.ann || !h.ann.declared[q] || hands[q].filter(isT).length === h.ann.declared[q]) &&
      // a player who has shown their side holds the called card exactly when they're the declarer's partner
      (!h.ann || !h.called || q === h.declarer || !h.ann.pub[q] || (h.ann.pub[q] === 'D') === hands[q].includes(h.called)) &&
      announcedFit(h, q, hands[q]) &&
      // yielding a game promises the XX and a high honour
      !(h.bid.yielded && h.bid.yielded.by === q && !FLAGS.noYieldFit && !(hands[q].includes('T20') && (hands[q].includes('T21') || hands[q].includes('T22')))));
    if (!ok) continue;
    // hands that don't fit the bidding are kept only sometimes (and the first fitting one as a fallback)
    const wt = FLAGS.noSoft ? 1 : others.reduce((a, q) => a * bidLikelihood(bidInfo[q].passedFirst, bidInfo[q].maxBid, hands[q]) *
      (q === h.declarer && h.called && !(h.play && h.play.revealed) ? selfCallFit(h.called, hands[q]) : 1), 1);
    if (rnd(m) >= wt && tries < 79) { if (!fallback) fallback = { hands, skart, talon }; continue; }
    const sim = JSON.parse(JSON.stringify(m));
    const s = sim.hand;
    for (const q of others) { s.hands[q] = E.sortHand(hands[q]); s.skartBy[q] = skart[q]; }
    s.talon = talon;
    if (s.declarer >= 0) { s.skartD = s.skartBy[s.declarer].slice(); s.skartO = [0, 1, 2, 3].filter(q => q !== s.declarer).flatMap(q => s.skartBy[q]); }
    if (s.called) {
      let partner = -1, skartBy = -1;
      for (let q = 0; q < 4; q++) { if (s.hands[q].includes(s.called)) partner = q; if (s.skartBy[q].includes(s.called)) skartBy = q; }
      s.alone = partner === -1 || partner === s.declarer;
      s.partner = s.alone ? -1 : partner;
      s.calledSkartBy = skartBy;
      s.side = [0, 1, 2, 3].map(q => (q === s.declarer || q === s.partner ? 'D' : 'O'));
    }
    return sim;
  }
  return null;
}
// A hand that fits what its owner announced: the card a bonus is about (the pagát for ultimó, the
// XXI for catching it...) and, for trull, at least two of the three honours. Without this the search
// guessed the announcer's hand at random and kontra'd a trull from a player holding all three
// (John McLeod's report, Dec 2026).
function announcedFit(h, q, hand) {
  if (FLAGS.noAnnFit || !h.items) return true;
  for (const it of Object.values(h.items)) {
    if (it.by !== q || it.type === 'game') continue;
    const def = E.BONUS[it.type];
    const c = def.king ? it.param + 'K' : def.card;
    if (c && !hand.includes(c)) return false;
    if (it.type === 'trull' && ['T1', 'T21', 'T22'].filter(x => hand.includes(x)).length < 2) return false;
  }
  return true;
}
// Play a simulated hand to the end: Intermediate rules for the decisions, sharp play-outs for the cards.
// Returns null if the sampled deal turns out not to fit the game so far (it is then skipped).
function finishHand(sim) {
  try {
    for (let guard = 0; guard < 300; guard++) {
      const pd = E.pending(sim);
      if (pd.type === 'end' || pd.type === 'over') break;
      if (pd.type === 'play') {
        sim.hand.omni = true;
        const rule = heuristicPlay(sim, pd.player, pd.legal, true);
        E.act(sim, pd.player, { type: 'play', card: modelInRollouts() ? MODEL.pick(sim.hand, pd.player, pd.legal, rule) : rule });
      }
      else E.act(sim, pd.player, choose(sim, FLAGS.simInter ? 'intermediate' : 'seasoned'));
    }
  } catch (e) { return null; }
  return sim.hand.result ? sim.hand.result.deltas : [0, 0, 0, 0];
}
function twoHonourTrull(h, p) {
  const hand = h.hands[p];
  if (FLAGS.noTwoHonourTrull || p !== h.declarer || h.alone) return false;
  const nT = hand.filter(isT).length, hi = ['T21', 'T22'].filter(c => hand.includes(c)).length, pagat = hand.includes('T1');
  if (hi === 2 && !pagat && nT >= 5) return true; // 5 tarokks: measured even (-0.07 ± 0.4), Pete expects it
  // A yielded game: the partner promised the XX and a high honour. With the pagát and one high honour
  // the trull is all but certain; with one high honour and five tarokks it's the expected announcement
  // (John McLeod's report, Dec 2026; measured neutral, +0.1 give or take 0.2, so we follow the expert).
  if (h.bid.yielded && h.bid.yielded.to === p && hi === 1 && (pagat ? nT >= 4 : nT >= 5)) return true;
  return false;
}
// Announcements from Lóránt Kégl's advice for advanced players (Dec 2026), each checked by playing both
// ways out with real Pro play: bonuses this player should make now, which the search may not take back.
//  - the called partner with one high honour and 5+ tarokks: trull (measured +0.15, give or take 0.4)
//  - the declarer announced trull and 8/9 tarokks: the partner with 5+ (4+ against 9) encourages with
//    four kings if every suit held has its king, else double game (measured +2.3, give or take 0.6)
//  - second round, partner has announced a bonus or 8/9 tarokks: trull with a high honour and 4+ tarokks
//    (measured about even; the expert's advice)
function keglBonuses(h, p) {
  if (FLAGS.noKegl || h.side[p] !== 'D' || h.alone) return [];
  const hand = h.hands[p], nT = hand.filter(isT).length, out = [];
  const hi = ['T21', 'T22'].filter(c => hand.includes(c)).length, d = h.declarer;
  const known = p === h.partner && hand.includes(h.called);
  if (!h.ann.turns[p]) {
    // 6+: with only 5 it measured slightly worse (-0.09 ± 0.5) and Pete found it strange
    if (known && hi === 1 && !hand.includes('T1') && nT >= 6) out.push('D:trull');
    if (known && h.items['D:trull'] && h.items['D:trull'].by === d && h.ann.declared[d] >= 8 && nT >= (h.ann.declared[d] >= 9 ? 4 : 5)) {
      const suits = SUITS.filter(su => hand.some(c => c[0] === su));
      out.push(suits.every(su => hand.includes(su + 'K')) ? 'D:kings4' : 'D:double');
    }
  } else if (!h.items['D:trull'] && hi >= 1 && nT >= 4) {
    const mate = p === d ? h.partner : d;
    const mateKnown = mate >= 0 && (p === d ? h.ann.pub[mate] === 'D' : known);
    if (mateKnown && (Object.values(h.items).some(it => it.by === mate && it.type !== 'game') || h.ann.declared[mate] >= 8)) out.push('D:trull');
  }
  const o = E.announceOptions(h, p);
  return out.filter(k => o.bonuses.some(b => b.key === k) && !(h.items[k]));
}
// Our side announced trull and the pagát is still out and not ours: lead the cheapest tarokk sure to win
// the trick, so an opponent short of tarokks has to give the pagát up (Pete's report, Dec 2026: Zsolt
// led a suit, the pagát's holder ruffed and his partner overtook, and the trull was lost).
function drawPagatLead(h, p, legal, unseen) {
  if (FLAGS.noDrawPagat || h.play.trick.length || !h.items[h.side[p] + ':trull'] || !unseen.includes(1) || h.hands[p].includes('T1')) return null;
  const top = Math.max(...unseen.filter(v => v !== 1), 0);
  const sure = legal.filter(c => isT(c) && tv(c) > top).sort((a, b) => tv(a) - tv(b));
  if (sure.length) return sure[0];
  // no sure winner: keep the pressure on with a low tarokk rather than a suit the pagát can ruff
  // (Pete's report, Dec 2026: a diamond lead let the pagát take a trick)
  const low = legal.filter(c => isT(c) && !['T21', 'T22'].includes(c)).sort((a, b) => tv(a) - tv(b));
  return FLAGS.noDrawLow ? null : low[0] || null;
}
function announceCandidates(m, p, base) {
  const h = m.hand, o = E.announceOptions(h, p);
  const mand = { bonuses: [], kontras: [] };
  for (const md of o.mandatory) { if (md.kind === 'kontraGame') mand.kontras.push('game'); if (md.kind === 'ultimo') mand.bonuses.push(h.side[p] + ':ultimo'); }
  if (twoHonourTrull(h, p) && base.bonuses.includes('D:trull')) mand.bonuses.push('D:trull'); // kept: see announce()
  for (const k of keglBonuses(h, p)) if (base.bonuses.includes(k) && !mand.bonuses.includes(k)) mand.bonuses.push(k);
  const out = [base, { type: 'announce', declare: base.declare, bonuses: mand.bonuses.slice(), kontras: mand.kontras.slice() }];
  const KEY_TYPES = ['trull', 'kings4', 'ultimo', 'double', 'volat', 'xxi'];
  for (const b of o.bonuses) if (KEY_TYPES.includes(b.type)) {
    const has = base.bonuses.includes(b.key);
    if (has && mand.bonuses.includes(b.key)) continue;
    if (has && b.type === 'trull' && twoHonourTrull(h, p)) continue;
    out.push(Object.assign({}, base, { bonuses: has ? base.bonuses.filter(k => k !== b.key) : base.bonuses.concat([b.key]) }));
  }
  const hand = h.hands[p], honours = hand.filter(isHonour).length, nT = hand.filter(isT).length;
  for (const k of o.kontras) {
    if (k.level > 2) continue; // re-kontras past the second multiply the stakes past what a search this rough should bet on
    // Kontras the search over-rated, measured by playing both ways out with real play (Dec 2026): on the
    // game with no honour and six tarokks or fewer it cost about 2 gold a hand; trull can't be beaten
    // without an honour or the pagát to save.
    if (!FLAGS.noKontraGuard && k.level === 1 && !base.kontras.includes(k.key)) {
      const t = h.items[k.key].type;
      if (t === 'game' && !honours && nT <= 6) continue;
      if (t === 'trull' && !honours) continue;
    }
    // The declarer's partner rekontra-ing the game on a below-average hand: measured neutral with real
    // play, and a strong player calls it unjustified (John McLeod, Dec 2026), so it's left to strong hands.
    if (!FLAGS.noKontraGuard && k.level === 2 && h.items[k.key].type === 'game' && p !== h.declarer &&
        !base.kontras.includes(k.key) && strength(hand) < 10) continue;
    const has = base.kontras.includes(k.key);
    if (has && mand.kontras.includes(k.key)) continue;
    out.push(Object.assign({}, base, { kontras: has ? base.kontras.filter(x => x !== k.key) : base.kontras.concat([k.key]) }));
  }
  const seen = new Set();
  return out.filter(a => { const j = JSON.stringify([a.declare, a.bonuses.slice().sort(), a.kontras.slice().sort()]); if (seen.has(j) || E.validateAnnounce(h, p, a)) return false; seen.add(j); return true; }).slice(0, 9);
}
// Discards to compare with the rule-of-thumb set: clearing a short suit (to trump it later), banking
// the most points (the declarer's discards count for the declarer's side), and single swaps.
function discardCandidates(m, p, base) {
  const h = m.hand, need = h.exch.need[p], hand = h.hands[p];
  const legal = hand.filter(c => !E.discardForbidden(h, p, c));
  const plain = legal.filter(c => !isT(c));
  const fill = set => { const out = set.slice(0, need); for (const c of base) if (out.length < need && !out.includes(c)) out.push(c); for (const c of legal) if (out.length < need && !out.includes(c)) out.push(c); return out; };
  const sets = [base];
  for (const su of SUITS) {
    const cards = plain.filter(c => c[0] === su);
    if (cards.length && cards.length <= need && !hand.some(c => c === su + 'K')) sets.push(fill(cards));
  }
  if (p === h.declarer) sets.push(fill(plain.slice().sort((a, b) => points(b) - points(a))));
  const spare = plain.filter(c => !base.includes(c));
  for (let i = 0; i < 6 && spare.length; i++) {
    const k = Math.floor(rnd(m) * base.length), c = spare[Math.floor(rnd(m) * spare.length)];
    sets.push(base.map((x, j) => (j === k ? c : x)));
  }
  const seen = new Set();
  return sets.filter(x => x.length === need && new Set(x).size === need && x.every(c => legal.includes(c)))
    .filter(x => { const j = x.slice().sort().join(); if (seen.has(j)) return false; seen.add(j); return true; })
    .slice(0, 8).map(cards => ({ type: 'discard', cards }));
}
// Try each choice on the same sampled deals; move away from the rule-of-thumb choice (first) only
// when another does clearly better on average.
function searchChoice(m, p, cands, opts) {
  if (cands.length < 2) return cands[0];
  const vals = cands.map(() => []);
  const nMax = opts.samples || 200, deadline = opts.ms ? now() + opts.ms : 0;
  let n = 0;
  for (let i = 0; i < nMax * 2 && n < nMax; i++) {
    if (deadline && n >= 12 && now() > deadline) break;
    const w = sampleHidden(m, p);
    if (!w) break;
    const wJSON = JSON.stringify(w);
    const got = cands.map(a => { const sim = JSON.parse(wJSON); try { E.act(sim, p, a); } catch (e) { return null; } const d = finishHand(sim); return d && d[p]; });
    if (got.some(v => v == null)) continue;
    got.forEach((v, k) => vals[k].push(v));
    n++;
  }
  if (n < 8) return cands[0];
  // Compare each choice with the rule-of-thumb one deal by deal, and switch only when the gain is
  // clearly more than luck: at least 0.3 gold a hand and 2.5 standard errors.
  let best = 0, bestGain = 0;
  for (let k = 1; k < cands.length; k++) {
    const d = vals[k].map((v, i) => v - vals[0][i]);
    const mean = d.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
    if (mean > Math.max(0.3, 2.5 * sd / Math.sqrt(n)) && mean > bestGain) { best = k; bestGain = mean; }
    if (FLAGS.debugSearch) console.log('search', p, n, JSON.stringify(cands[k]), mean.toFixed(2), (2.5 * sd / Math.sqrt(n)).toFixed(2));
  }
  return cands[best];
}

function choose(m, level, opts) {
  const pd = E.pending(m);
  const p = pd.player;
  level = level || (m.levels && m.levels[p]) || 'intermediate';
  switch (pd.type) {
    case 'bid': {
      const o = bid(m, p, level), base = { type: o.type, level: o.level };
      if (level !== 'pro' || !opts || FLAGS.noSearchBids) return base;
      const cands = [base].concat(pd.options.map(x => ({ type: x.type, level: x.level }))
        .filter(x => !(x.type === base.type && x.level === base.level)));
      return searchChoice(m, p, cands, opts);
    }
    case 'discard': {
      const base = { type: 'discard', cards: discard(m, p, level) };
      if (level !== 'pro' || !opts || FLAGS.noSearchDiscard) return base;
      return searchChoice(m, p, discardCandidates(m, p, base.cards), opts);
    }
    case 'annul': return { type: 'annul', yes: annul(m, p) };
    case 'call': {
      const base = { type: 'call', card: call(m, p) };
      if (level !== 'pro' || !opts || FLAGS.noSearchCall) return base;
      const cands = [base].concat(E.callOptions(m.hand).filter(o => o.card !== base.card).map(o => ({ type: 'call', card: o.card })));
      return searchChoice(m, p, cands, opts);
    }
    case 'announce': {
      const base = announce(m, p, level);
      if (level !== 'pro' || !opts || FLAGS.noSearchAnn) return base;
      return searchChoice(m, p, announceCandidates(m, p, base), opts);
    }
    case 'play': return { type: 'play', card: play(m, p, level, opts) };
    default: return null;
  }
}

// What a strong player would do here — computed on a copy so the live game's random stream is untouched.
function recommend(m, level) {
  const copy = JSON.parse(JSON.stringify(m));
  return choose(copy, level || 'seasoned');
}

const api = { choose, recommend, strength, relation, relationInfer, partnerEvidence, voids, LEVELS, sampleWorld, FLAGS, heuristicPlay };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.TarokkAI = api;
})(typeof window !== 'undefined' ? window : globalThis);
