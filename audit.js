// Announcement audit: at every announcement turn, play the AI's choice and each one-step change of it
// (adding or dropping one bonus or kontra) out to the end with real, hidden-card Pro play, and record
// how much better or worse each change would have done for the player. Finds choices the search misjudges.
//   node audit.js <seed from> <seed to> <out.jsonl> [samples]
// Then: node audit.js --sum out1.jsonl out2.jsonl ...
const fs = require('fs');
if (process.argv[2] === '--sum') {
  const g = {};
  for (const f of process.argv.slice(3)) for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!l) continue; const r = JSON.parse(l);
    for (const k of [r.cat, r.cat + ' | ' + r.detail]) { const x = g[k] = g[k] || { n: 0, s: 0, q: 0 }; x.n++; x.s += r.d; x.q += r.d * r.d; }
  }
  const rows = Object.entries(g).map(([k, x]) => { const m = x.s / x.n, se = x.n > 1 ? Math.sqrt(Math.max(0, x.q / x.n - m * m) / (x.n - 1)) : 99; return { k, n: x.n, m, se }; })
    .filter(r => r.n >= 15).sort((a, b) => b.m / (b.se || 1) - a.m / (a.se || 1));
  for (const r of rows) console.log(`${r.m >= 0 ? '+' : ''}${r.m.toFixed(2)} ± ${(2 * r.se).toFixed(2)}  n=${String(r.n).padStart(4)}  ${r.k}${r.m > 2 * r.se && r.m > 0.3 ? '   <== the change looks better' : ''}`);
  process.exit(0);
}
const E = require('./engine.js'), A = require('./ai.js');
const [from, to] = [+process.argv[2], +process.argv[3]], out = process.argv[4], SAMPLES = +process.argv[5] || 60;
const TYPES = ['trull', 'kings4', 'ultimo', 'double', 'game'];
const finish = m => { for (let g = 0; g < 400; g++) { const pd = E.pending(m); if (pd.type === 'end' || pd.type === 'over') break; E.act(m, pd.player, A.choose(m, 'pro')); } return m.hand.result; };
const role = (h, p) => (p === h.declarer ? 'declarer' : h.side[p] === 'D' ? 'partner' : 'defender');
for (let seed = from; seed < to; seed++) {
  const m = E.newMatch({ seed, levels: ['pro', 'pro', 'pro', 'pro'], startCoins: 1e6, xxiDouble: false });
  for (let g = 0; g < 400; g++) {
    const pd = E.pending(m);
    if (pd.type === 'end' || pd.type === 'over' || pd.type === 'play') break;
    const h = m.hand, p = pd.player;
    const chosen = A.choose(m, 'pro', { samples: SAMPLES });
    if (pd.type === 'announce') {
      const o = E.announceOptions(h, p), hand = h.hands[p];
      const alts = [];
      for (const b of o.bonuses) if (TYPES.includes(b.type)) {
        const has = chosen.bonuses.includes(b.key);
        alts.push({ a: Object.assign({}, chosen, { bonuses: has ? chosen.bonuses.filter(k => k !== b.key) : chosen.bonuses.concat([b.key]) }), what: (has ? 'drop ' : 'add ') + b.type });
      }
      for (const k of o.kontras) { const t = h.items[k.key].type; if (!TYPES.includes(t) || k.level > 2) continue;
        const has = chosen.kontras.includes(k.key);
        alts.push({ a: Object.assign({}, chosen, { kontras: has ? chosen.kontras.filter(x => x !== k.key) : chosen.kontras.concat([k.key]) }), what: (has ? 'drop ' : 'add ') + (k.level === 1 ? 'kontra ' : 'rekontra ') + t });
      }
      const valid = alts.filter(x => !E.validateAnnounce(h, p, x.a));
      if (valid.length) {
        const nT = hand.filter(E.isT).length, hon = ['T22', 'T21', 'T1'].filter(c => hand.includes(c)).map(c => c.slice(1)).join('+') || 'none';
        const kings = hand.filter(E.isKing).length;
        const base = JSON.parse(JSON.stringify(m)); base.rs = { s: seed * 7 + g };
        const b = JSON.parse(JSON.stringify(base)); E.act(b, p, chosen); const rb = finish(b);
        for (const x of valid) {
          const a = JSON.parse(JSON.stringify(base)); E.act(a, p, x.a); const ra = finish(a);
          if (!ra || !rb || !ra.deltas || !rb.deltas) continue;
          const bid = ['solo', 'three', 'two', 'one'][h.level] || ('bid' + h.level);
          fs.appendFileSync(out, JSON.stringify({ seed, cat: `${x.what} (${role(h, p)})`, detail: `honours ${hon}, ${nT} tarokks, ${kings} kings, ${bid}`, d: ra.deltas[p] - rb.deltas[p] }) + '\n');
        }
      }
    }
    E.act(m, p, chosen);
  }
}
