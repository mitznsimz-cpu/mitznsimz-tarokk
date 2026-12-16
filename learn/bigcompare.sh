#!/bin/sh
# A long, fair comparison of Pro with the trained model against Pro without it, using every processor core.
# Card play only (bids and announcements by the usual rules for both), the same thinking time per card
# (100 ms) for both, and no doubled deals after a caught XXI, so the result settles faster.
#   sh learn/bigcompare.sh [processes] [matches each]      e.g. sh learn/bigcompare.sh 8 40  (about 30 min)
P=${1:-8}; N=${2:-40}
N=$(( (N + 1) / 2 * 2 ))   # an even number: every deal is played twice, with the seats swapped
cd "$(dirname "$0")/.."
OFF="noSearchBids: true, noSearchAnn: true, noSearchDiscard: true, noSearchCall: true"
sed "s#require('./engine.js')#require('$(pwd)/engine.js')#; s#require('./model.js')#require('$(pwd)/model.js')#; s#^const FLAGS = .*#const FLAGS = { noModel: true, $OFF };#" ai.js > /tmp/tarokk-ai-nomodel-play.js
rm -f /tmp/tarokk-cmp-*.txt
echo "running $P comparisons of $N matches (10 hands each) side by side..."
i=1
while [ $i -le $P ]; do
  THINK_MS=100 NO_DOUBLE=1 TAROKK_AI=noSearchBids,noSearchAnn,noSearchDiscard,noSearchCall \
    node vs.js /tmp/tarokk-ai-nomodel-play.js pro $N 10 $((20000 + i * 1000)) > /tmp/tarokk-cmp-$i.txt &
  i=$((i + 1))
done
wait
cat /tmp/tarokk-cmp-*.txt
node -e "
const fs = require('fs'); let h = 0, s = 0, s2 = 0, k = 0;
for (const f of fs.readdirSync('/tmp').filter(f => /^tarokk-cmp-\d+\.txt$/.test(f))) {
  const m = fs.readFileSync('/tmp/' + f, 'utf8').match(/over (\d+) hands \(new − old = (-?[\d.]+)\)/);
  if (m) { h += +m[1]; s += +m[1] * +m[2]; s2 += (+m[2]) ** 2; k++; }
}
const mean = s / h, sd = Math.sqrt(Math.max(0, s2 / k - mean * mean) / Math.max(1, k - 1));
console.log('ALL: model minus no model = ' + mean.toFixed(3) + ' gold per player per hand over ' + h + ' hands (give or take ' + (2 * sd).toFixed(3) + ')');
"
