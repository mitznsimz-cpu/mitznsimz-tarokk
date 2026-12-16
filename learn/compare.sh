#!/bin/sh
# Pro with the trained model against Pro without it, on the same deals (positive = the model helps).
#   sh learn/compare.sh [matches] [hands per match]
cd "$(dirname "$0")/.."
sed "s#require('./engine.js')#require('$(pwd)/engine.js')#; s#require('./model.js')#require('$(pwd)/model.js')#; s#^const FLAGS = .*#const FLAGS = { noModel: true };#" ai.js > /tmp/tarokk-ai-nomodel.js
node vs.js /tmp/tarokk-ai-nomodel.js pro ${1:-100} ${2:-10}
