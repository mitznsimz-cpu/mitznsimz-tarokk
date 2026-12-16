#!/bin/sh
# Two trained models head to head: Pro with the new weights against Pro with the old ones, on every core.
# Card play only, the same thinking time per card (100 ms), no doubled deals after a caught XXI.
#   sh learn/bigcompare2.sh learn/weights.json learn/weights-new.json [processes] [matches each] [batch]
# batch (default 1): use 2, 3... for a fresh set of deals to add to an earlier run
OLD=$1; NEW=$2; P=${3:-8}; N=${4:-40}; B=${5:-1}
N=$(( (N + 1) / 2 * 2 ))
cd "$(dirname "$0")/.."
[ -f "$OLD" ] && [ -f "$NEW" ] || { echo "usage: sh learn/bigcompare2.sh old.json new.json [processes] [matches]"; exit 1; }
OFF="noSearchBids: true, noSearchAnn: true, noSearchDiscard: true, noSearchCall: true"
for v in old new; do
  [ $v = old ] && W=$OLD || W=$NEW
  node -e "
    const fs = require('fs');
    const m = fs.readFileSync('model.js', 'utf8').replace(\"require('./engine.js')\", JSON.stringify(process.cwd() + '/engine.js').replace(/^/, 'require(') + ')')
      .replace('/*WEIGHTS*/null', () => fs.readFileSync('$W', 'utf8').trim());
    fs.writeFileSync('/tmp/tarokk-model-$v.js', m);
    const a = fs.readFileSync('ai.js', 'utf8').replace(\"require('./engine.js')\", 'require(' + JSON.stringify(process.cwd() + '/engine.js') + ')')
      .replace(\"require('./model.js')\", \"require('/tmp/tarokk-model-$v.js')\").replace(/^const FLAGS = .*$/m, 'const FLAGS = { $OFF };');
    fs.writeFileSync('/tmp/tarokk-ai-$v.js', a);"
done
echo "running $P comparisons of $N matches (10 hands each) side by side..."
rm -f /tmp/tarokk-cmp-*.txt
i=1
while [ $i -le $P ]; do
  THINK_MS=100 NO_DOUBLE=1 NEW_AI=/tmp/tarokk-ai-new.js node vs.js /tmp/tarokk-ai-old.js pro $N 10 $((30000 * B + i * 1000)) > /tmp/tarokk-cmp-$i.txt &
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
console.log('ALL: new minus old = ' + mean.toFixed(3) + ' gold per player per hand over ' + h + ' hands (give or take ' + (2 * sd).toFixed(3) + ')');
"
