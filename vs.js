// Old AI against new AI at the same level: seats alternate old,new,old,new and swap every match.
//   node vs.js <oldModule> <level> [matches] [hands per match]
const E = require('./engine.js');
const OLD = require(process.argv[2]), NEW = require(process.env.NEW_AI || './ai.js'); // NEW_AI: test another copy
const lvl = process.argv[3] || 'seasoned', matches = +process.argv[4] || 100, per = +process.argv[5] || 10, seed0 = +process.argv[6] || 4242;
const SEARCH = +process.env.SEARCH_SAMPLES || 0; // let the new AI search its bids and announcements
const BOTH = !!process.env.SEARCH_BOTH; // ...and the old one too, to compare two searching versions
const THINK = +process.env.THINK_MS || 0; // give both sides the same thinking time per decision, as in the game
const tot = { old: 0, new: 0 }; let hands = 0;
const sq = { old: 0, new: 0 };
for (let s = 0; s < matches; s++) {
  const who = s % 2 ? ['old', 'new', 'old', 'new'] : ['new', 'old', 'new', 'old'];
  const m = E.newMatch({ seed: seed0 + (s >> 1), levels: [lvl, lvl, lvl, lvl], startCoins: 1e6, xxiDouble: !process.env.NO_DOUBLE }); // NO_DOUBLE: steadier results // same deals both ways round
  while (m.handNo <= per) {
    const pd = E.pending(m);
    if (pd.type === 'end') { if (m.hand.result.kind === 'played') hands++; if (m.handNo === per) break; E.act(m, -1, { type: 'next' }); continue; }
    const ai = who[pd.player] === 'old' ? OLD : NEW;
    const opts = THINK ? { ms: THINK } : (ai === NEW || BOTH) && SEARCH ? { samples: SEARCH } : undefined;
    E.act(m, pd.player, ai.choose(m, lvl, opts));
  }
  m.scores.forEach((v, i) => { tot[who[i]] += v - 1e6; });
}
const d = (tot.new - tot.old) / hands / 2;
console.log(`${lvl}: new ${(tot.new / hands / 2).toFixed(3)}, old ${(tot.old / hands / 2).toFixed(3)} gold per player per hand over ${hands} hands (new − old = ${d.toFixed(3)})`);
