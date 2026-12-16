// A version of the AI against a fixed, tougher opponent: Pro that searches three times as deep and
// hunts the pagát like a strong human (keeps tarokks back and leads suits against an announced ultimó).
//   node bench.js <aiModule> [hands] [level]
// The tested AI sits in two seats, the benchmark in the other two, swapping every match on the same deals.
const E = require('./engine.js');
const T = require(require('path').resolve(process.argv[2] || './ai.js'));
const hands = +process.argv[3] || 400, lvl = process.argv[4] || 'pro', SEARCH = +process.env.SEARCH_SAMPLES || 0;
const path = require('path'), fs = require('fs'), os = require('os');
// the benchmark: this repo's ai.js with its strongest settings switched on
const src = fs.readFileSync(path.join(__dirname, 'ai.js'), 'utf8')
  .replace("require('./engine.js')", `require(${JSON.stringify(path.join(__dirname, 'engine.js'))})`)
  .replace(/^const FLAGS = .*$/m, 'const FLAGS = { deep: true, hunt: true };');
const tmp = path.join(os.tmpdir(), 'tarokk-bench-ai.js'); fs.writeFileSync(tmp, src);
const B = require(tmp);
let tot = 0, n = 0;
for (let s = 0; n < hands; s++) {
  const mine = s % 2 ? [true, false, true, false] : [false, true, false, true];
  const m = E.newMatch({ seed: 31337 + (s >> 1), levels: ['pro', 'pro', 'pro', 'pro'], startCoins: 1e6 });
  while (m.handNo <= 5) {
    const pd = E.pending(m);
    if (pd.type === 'end') { if (m.hand.result.kind === 'played') n++; if (m.handNo === 5) break; E.act(m, -1, { type: 'next' }); continue; }
    E.act(m, pd.player, mine[pd.player] ? T.choose(m, lvl, SEARCH ? { samples: SEARCH } : undefined) : B.choose(m, 'pro'));
  }
  m.scores.forEach((v, i) => { if (mine[i]) tot += v - 1e6; });
}
console.log(`${lvl} (${process.argv[2] || './ai.js'}) against the benchmark: ${(tot / n / 2).toFixed(3)} gold per player per hand over ${n} hands`);
