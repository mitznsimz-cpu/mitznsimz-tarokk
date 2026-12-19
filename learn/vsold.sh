#!/bin/sh
# Today's AI against an earlier version (a git commit), Pro with the game's thinking time, on every core.
#   sh learn/vsold.sh [commit] [processes] [matches each] [batch] [level]
# Default commit b2e5168: the AI before John McLeod's report fixes and Kégl's advice (16 Dec 2026).
# 1a2dd5c: before Pete's report fixes of 18 Dec. level: pro (default, with thinking time), seasoned, intermediate.
C=${1:-b2e5168}; P=${2:-8}; N=${3:-20}; B=${4:-1}; L=${5:-pro}
[ "$L" = pro ] && T=100 || T=0
N=$(( (N + 1) / 2 * 2 ))
cd "$(dirname "$0")/.."
R=$(pwd)
git show "$C:ai.js" > /dev/null 2>&1 || { echo "commit $C not found: run git pull first"; exit 1; }
git show "$C:ai.js" | sed "s#require('./engine.js')#require('$R/engine.js')#; s#require('./model.js')#require('$R/model.js')#" > /tmp/tarokk-ai-old.js
echo "running $P comparisons of $N matches (10 hands each), today's AI against $C..."
rm -f /tmp/tarokk-vsold-*.txt
i=1
while [ $i -le $P ]; do
  THINK_MS=$T NO_DOUBLE=1 node vs.js /tmp/tarokk-ai-old.js $L $N 10 $((50000 * B + i * 1000)) > /tmp/tarokk-vsold-$i.txt &
  i=$((i + 1))
done
wait
cat /tmp/tarokk-vsold-*.txt
node -e "
const fs = require('fs'); let h = 0, s = 0, s2 = 0, k = 0;
for (const f of fs.readdirSync('/tmp').filter(f => /^tarokk-vsold-\d+\.txt$/.test(f))) {
  const m = fs.readFileSync('/tmp/' + f, 'utf8').match(/over (\d+) hands \(new − old = (-?[\d.]+)\)/);
  if (m) { h += +m[1]; s += +m[1] * +m[2]; s2 += (+m[2]) ** 2; k++; }
}
const mean = s / h, sd = Math.sqrt(Math.max(0, s2 / k - mean * mean) / Math.max(1, k - 1));
console.log('ALL: today minus old = ' + mean.toFixed(3) + ' gold per player per hand over ' + h + ' hands (give or take ' + (2 * sd).toFixed(3) + ')');
"
