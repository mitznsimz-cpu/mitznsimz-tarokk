// Quick check of trained models (minutes, not hours): at 3,000 moments from fresh deals, every card is played
// out with the rules continuing the hand, and each model's favourite card is checked against the best ones.
//   TAROKK_AI=noModel node learn/bestcard.js learn/weights.json learn/weights-new.json
const E = require('../engine.js'), AI = require('../ai.js'), M = require('../model.js');
const fs = require('fs');
const files = process.argv.slice(2), W = files.map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
let n = 0, rule = 0; const hit = W.map(() => 0);
for (let s = 0; n < 3000; s++) {
  const m = E.newMatch({ seed: 700000 + s });
  let k = 0; const at = (s * 7919) % 30;
  for (let g = 0; g < 400; g++) {
    const pd = E.pending(m); if (pd.type === 'end' || pd.type === 'over') break;
    if (pd.type !== 'play') { E.act(m, pd.player, AI.choose(m, 'seasoned')); continue; }
    m.hand.omni = true;
    const rc = AI.heuristicPlay(m, pd.player, pd.legal, true);
    if (pd.legal.length > 1 && k++ === at) {
      const js = JSON.stringify(m), res = {};
      for (const c of pd.legal) {
        const mb = JSON.parse(js); E.act(mb, pd.player, { type: 'play', card: c });
        for (let gg = 0; gg < 400; gg++) { const q = E.pending(mb); if (q.type === 'end' || q.type === 'over') break; if (q.type !== 'play') E.act(mb, q.player, AI.choose(mb, 'seasoned')); else { mb.hand.omni = true; E.act(mb, q.player, { type: 'play', card: AI.heuristicPlay(mb, q.player, q.legal, true) }); } }
        const r = mb.hand.result; if (!r || r.kind !== 'played') { res[c] = null; continue; }
        const side = mb.hand.side[pd.player];
        res[c] = 0.4 * (side === 'D' ? r.ptsD : r.ptsO) / 94 + 0.6 * (Math.tanh(r.deltas[pd.player] / (mb.hand.mult || 1) / 6) + 1) / 2;
      }
      const vals = Object.values(res);
      if (vals.every(v => v != null)) {
        const best = Math.max(...vals); n++;
        if (res[rc] >= best - 1e-9) rule++;
        W.forEach((w, i) => { M.load(w); const c = M.pick(m.hand, pd.player, pd.legal); if (res[c] >= best - 1e-9) hit[i]++; });
      }
    }
    E.act(m, pd.player, { type: 'play', card: rc });
  }
}
console.log(`moments ${n}: rules ${(100 * rule / n).toFixed(1)}%  ` + files.map((f, i) => `${f.split('/').pop()} ${(100 * hit[i] / n).toFixed(1)}%`).join('  '));
