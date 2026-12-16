// What the AI players do in situations John McLeod (pagat.com) pointed out, Dec 2026.
//   node aistats.js [level] [hands] [aiModule]
// trull and ultimo: how often announced and made; XXI: how often caught when the skíz and the XXI are on
// opposite sides; leads: how often a player leads a tarokk when their partner has declared 8 or 9 tarokks.
const E = require('./engine.js');
const lvl = process.argv[2] || 'pro', N = +process.argv[3] || 300;
const AI = require(process.argv[4] || './ai.js');
const st = { hands: 0, trullHeld: 0, trullAnn: 0, trullMade: 0, ultAnn: 0, ultMade: 0, ultSilentTry: 0,
  xxiChance: 0, byNT: {}, xxiCaught: 0, declLeads: 0, declTLeads: 0, gold: 0 };
for (let s = 1; st.hands < N; s++) {
  const m = E.newMatch({ seed: 5000 + s, levels: [lvl, lvl, lvl, lvl], startCoins: 1e6 });
  while (true) {
    const pd = E.pending(m); if (pd.type === 'end' || pd.type === 'over') break;
    const h = m.hand;
    if (pd.type === 'play' && !h.play.trick.length) { // a lead: does an ally of an 8/9-tarokk declarer lead trumps?
      const p = pd.player;
      const ally = [0, 1, 2, 3].some(q => q !== p && h.ann.declared[q] >= 8 && h.side[q] === h.side[p] && E.legalPlays(h, p).some(E.isT));
      const c = AI.choose(m, lvl).card;
      if (ally && E.legalPlays(h, p).some(x => !E.isT(x))) { st.declLeads++; if (E.isT(c)) st.declTLeads++; }
      E.act(m, p, { type: 'play', card: c }); continue;
    }
    E.act(m, pd.player, AI.choose(m, lvl));
  }
  const h = m.hand, r = h.result; if (!r || r.kind !== 'played') continue;
  st.hands++;
  const sideOf = c => { for (let q = 0; q < 4; q++) if (h.dealt[q].includes(c) || (h.skartBy && h.skartBy[q] && h.skartBy[q].includes(c))) return h.side[q]; return null; };
  // trull: one side held all three honours between them after the exchange
  const hon = ['T1', 'T21', 'T22'];
  const held = T => hon.every(c => [0, 1, 2, 3].some(q => h.side[q] === T && (h.play.tricks.some(t => t.cards.some(x => x.p === q && x.c === c)))));
  for (const T of ['D', 'O']) {
    if (held(T)) st.trullHeld++;
    const it = h.items[T + ':trull'];
    if (it) {
      st.trullAnn++;
      const ok = hon.every(c => h.play.tricks.some(t => t.cards.some(x => x.c === c) && h.side[t.winner] === T));
      if (ok) st.trullMade++;
      const nT = h.play.tricks.reduce((a, t) => a + t.cards.filter(x => x.p === it.by && E.isT(x.c)).length, 0);
      (st.byNT[nT] = st.byNT[nT] || [0, 0])[ok ? 0 : 1]++;
    }
    const u = h.items[T + ':ultimo'];
    if (u) { st.ultAnn++; const last = h.play.tricks[8]; if (last.cards.some(x => x.c === 'T1' && h.side[x.p] === T) && h.side[last.winner] === T) st.ultMade++; }
  }
  // XXI: the skíz and the XXI started on opposite sides
  const holder = c => [0, 1, 2, 3].find(q => h.play.tricks.some(t => t.cards.some(x => x.p === q && x.c === c)));
  const q21 = holder('T21'), q22 = holder('T22');
  if (q21 != null && q22 != null && h.side[q21] !== h.side[q22]) {
    st.xxiChance++;
    if (h.play.tricks.some(t => t.cards.some(x => x.c === 'T21') && t.cards.some(x => x.c === 'T22'))) st.xxiCaught++;
  }
}
const pc = (a, b) => (b ? (100 * a / b).toFixed(0) + '%' : '-');
console.log(`${lvl}, ${st.hands} hands | trull: held ${st.trullHeld}, announced ${st.trullAnn} (made ${pc(st.trullMade, st.trullAnn)}) | ` +
  `ultimo: announced ${st.ultAnn}, made ${pc(st.ultMade, st.ultAnn)} | XXI caught ${pc(st.xxiCaught, st.xxiChance)} of ${st.xxiChance} chances | ` +
  `trump leads with an 8/9-tarokk partner: ${pc(st.declTLeads, st.declLeads)} of ${st.declLeads}` +
  ` | trull made/failed by tarokks held: ${JSON.stringify(st.byNT)}`);
