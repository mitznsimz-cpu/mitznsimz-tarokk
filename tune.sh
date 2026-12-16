#!/bin/sh
# Self-play tuning: each variant of a TUNE value plays the current ai.js on the same deals.
#   sh tune.sh bid -1 1 ; sh tune.sh kontra -1 1
key=$1; shift
for v in "$@"; do
  sed "s#require('./engine.js')#require('$(pwd)/engine.js')#; s#^const TUNE = { \(.*\) };#const TUNE = Object.assign({ \1 }, { $key: $v });#" ai.js > /tmp/ai_tune_$key$v.js
  echo "$key=$v: $(node vs.js /tmp/ai_tune_$key$v.js ${LEVEL:-intermediate} ${MATCHES:-600} 10)"
done
