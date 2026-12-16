// Card-play audit for the honours: wherever Pro could play the pagát, XXI or skíz, play its choice and the
// other option (honour instead of its card, or the cheapest same-kind card instead of the honour) out to the
// end with real hidden-card Pro play, and record the difference for the player.
//   node audit-play.js <seed from> <seed to> <out.jsonl>      then  node audit.js --sum out.jsonl
const fs = require('fs'), E = require('./engine.js'), A = require('./ai.js');
const [from, to] = [+process.argv[2], +process.argv[3]], out = process.argv[4];
const finish = m => { for (let g = 0; g < 400; g++) { const pd = E.pending(m); if (pd.type === 'end' || pd.type === 'over') break; E.act(m, pd.player, A.choose(m, 'pro')); } return m.hand.result; };
const HON = { T1: 'pagát', T21: 'XXI', T22: 'skíz' };
for (let seed = from; seed < to; seed++) {
  const m = E.newMatch({ seed, levels: ['pro', 'pro', 'pro', 'pro'], startCoins: 1e6, xxiDouble: false });
  for (let g = 0; g < 400; g++) {
    const pd = E.pending(m);
    if (pd.type === 'end' || pd.type === 'over') break;
    const p = pd.player, ch = A.choose(m, 'pro');
    if (pd.type === 'play' && pd.legal.length > 1) {
      const h = m.hand, legal = pd.legal;
      const alts = [];
      if (HON[ch.card]) { const same = legal.filter(c => c !== ch.card && !HON[c] && E.isT(c) === E.isT(ch.card)).sort((a, b) => E.points(a) - E.points(b) || (E.isT(a) ? E.tv(a) - E.tv(b) : 0)); if (same.length) alts.push({ c: same[0], what: 'keep the ' + HON[ch.card] }); }
      else for (const c of legal) if (HON[c]) alts.push({ c, what: 'play the ' + HON[c] });
      if (alts.length) {
        const role = p === h.declarer ? 'declarer' : h.side[p] === 'D' ? 'partner' : 'defender';
        const pos = h.play.trick.length ? (['', '2nd', '3rd', 'last'][h.play.trick.length]) : 'lead';
        const base = JSON.parse(JSON.stringify(m)); base.rs = { s: seed * 13 + g };
        const b = JSON.parse(JSON.stringify(base)); E.act(b, p, ch); const rb = finish(b);
        for (const x of alts) {
          const a = JSON.parse(JSON.stringify(base)); E.act(a, p, { type: 'play', card: x.c }); const ra = finish(a);
          if (!ra || !rb || !ra.deltas || !rb.deltas) continue;
          fs.appendFileSync(out, JSON.stringify({ seed, cat: `${x.what} (${role}, ${pos})`, detail: `trick ${h.play.trickNo}, chose ${ch.card} over ${x.c}`, d: ra.deltas[p] - rb.deltas[p] }) + '\n');
        }
      }
    }
    E.act(m, p, ch);
  }
}
