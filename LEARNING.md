# Training the learned card-play model

The computer players can use a small trained model (`model.js`) to judge card play inside Pro's
search. It learns from practice games: the computer plays itself many times, and the model learns which
cards in which positions lead to winning, for the declarer's side and for the defenders.

Everything here runs on your own computer. Nothing is sent anywhere.

**How it learns:** in comparison mode the model sees the same moment of the same deal played out once for each
card, so the luck of the deal cancels out and it learns which card did better than the others. In the game it
only overrules Pro's rules of thumb when it is clearly surer than they are, so it corrects them rather than
replacing them.

## What you need (once)

On a Mac, in Terminal:

```sh
brew install node python      # or install Node.js from nodejs.org and Python 3 from python.org
pip3 install numpy
```

(`node --version` should say 18 or newer.)

## Run it

From the Tarokk folder (your clone of `mitznsimz-tarokk`):

```sh
git pull

# 1. practice games, in comparison mode: at 3 moments in every hand, the rest of the hand is played out
#    once for every card that could be played there. Uses every processor core (a few minutes).
node learn/gen.js --hands 1000000 --compare 3 --out learn/data

# 2. train the model on them (a few minutes per pass over the data)
python3 learn/train.py --data learn/data --out learn/weights.json --epochs 6

# 3. check it: the test hands must all pass, and Pro with the model must beat Pro without it
node puzzles.js
sh learn/bigcompare.sh 8 40             # uses 8 cores, about 30-40 minutes; read the "ALL:" line

# 4. build the game with the new model and publish it
node build.js
git add learn/weights.json index.html
git commit -m "Retrained card-play model"
git push
```

`learn/data` holds the practice games (several GB for 500,000 hands). It is not saved to GitHub; delete
it whenever you like.

## Where it stands (December 2026)

A first model trained on plain outcomes (who won, from each position) did **not** make Pro stronger, even at
13 million positions from 500,000 hands: it failed 3 test hands, because the luck of the deal drowns out the
difference between one card and another. Comparison mode fixes that. Earlier, at a small scale here:
about −0.24 gold per player per hand over 930 hands, within chance but not a gain, and it made Pro's
thinking about five times slower. So the game ships without a model for now, and Pro plays exactly as
before. The scale is the main thing to try next: ten times more practice hands, then rounds of
self-improvement (below). Only a model that passes `puzzles.js` and wins `compare.sh` goes live.

**Update (16 Dec 2026):** a model trained on Pete's Mac in comparison mode (1,000,000 hands, 9.8 million
comparisons) picks the best card 75.7% of the time against 72.6% for the rules. Used inside every imagined
play-out it made Pro about six times slower, which cost more than it gained. It is now used as a second opinion
on each real decision instead (no slowdown; `FLAGS.modelWeight`, default 4). Short tests here were too noisy
to call (−0.23 and +0.49 gold per hand on two halves), so `bigcompare.sh` exists to settle it on a Mac's cores.

**Published (16 Dec 2026):** Pete's `bigcompare.sh` run on his Mac: Pro with the model beat Pro without it by
**+0.36 gold per player per hand over 2,990 hands (give or take 0.29)**, ahead in 7 of 8 runs. The model is
now in the game (`learn/weights.json`), as a second opinion on each of Pro's card decisions.

**Round 2 (16 Dec 2026):** a model trained on games played by the model alone (`--policy model`) came out
weaker: 72.8% best cards against 75.1% for the published model (rules 71.3%), on the same 3,000 test moments.
`--policy model` now means the rules corrected by the model instead. The more promising next round is simply
more practice games played by the rules, with a bigger model (`--hidden 192,96`).

## Going further: rounds of self-improvement

Once a model exists, the practice games can be played by the model itself (with some random tries), and a
new model trained on those. Each round can learn from a stronger player than the last:

```sh
node learn/gen.js --hands 500000 --out learn/data2 --policy model
python3 learn/train.py --data learn/data2 --out learn/weights.json
```

Always measure each round (`puzzles.js` and `vs.js`) before publishing it. A new model only goes live if it
is clearly stronger.

## Useful options

- `gen.js --branch 0.5`: in half the hands, at one moment the rest of the hand is also played out once for
  every other card that could have been played (the same deal, each choice), so the model sees what each
  choice leads to.
- `gen.js --eps 0.08`: how often a random card is tried during practice.
- `train.py --gold 0.6`: how much the model aims at the gold won (bonuses like the XXI catch and ultimó
  count) against the share of the card points.
- `train.py --hidden 96,48`: the model's size. Bigger can learn more but makes the game slower.
- `TAROKK_AI=noModel`: run any script without the model.
- The model is told the cards in all four hands, the cards played, the trick so far, which side each
  player is on, what was bid (three, two, one or solo), who declared, what each side announced, and the
  card points taken so far.

### Round 3 (December 2026): bigger isn't better
2,000,000 hands, comparison mode, `--hidden 192,96`. Best-card check: rules 71.3%, published model 75.1%, round 3 76.1%.
Head to head with `learn/bigcompare2.sh` (Pro, card play only, 100 ms a card), two batches of fresh deals:
new minus old = +0.048 gold per player per hand over 8,990 hands (give or take 0.169). No measurable gain, so the
published round-1 model stays. More self-play of the same kind has reached its limit; the next gains should come
from real positions where good players see the AI go wrong (report codes → test hands in puzzles.js).
