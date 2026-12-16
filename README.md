# Mitz & Simz Tarokk

**Play:** open `index.html`. It's a single self-contained file, and the one GitHub Pages serves. `node build.js` regenerates it from the sources below.

Hungarian (Paskievics) Tarokk for one human and three AI players. It has optional Illustrated bonuses.

- `engine.js`: the rules engine. It is pure and holds JSON-serialisable state. `act(match, seat, action)` and `pending(match)` drive the whole game, and `viewFor(match, seat)` returns only what that seat may see.
- `ai.js`: the AI players at four levels (novice, intermediate, seasoned, pro).
- `ui.html`: the table UI. It has `/*ENGINE*/`, `/*AI*/` and `/*STORE*/` placeholders for the scripts.
- `store.js`: rebuilds everything read back from browser storage (see Security below).
- `build.js`: inlines everything into `dist/tarokk.html`, which is a single file you can drop on GitHub Pages, then adds the security policy (`csp.js`).
- `test-security.js`: the security tests, including a browser run with Playwright.
- `test.js`: checks scoring against the pagat.com multiplier table, then runs about 7,000 seeded AI hands. It checks 94 points per hand, zero-sum scoring, legal play, and that views don't leak cards.
- `tourney.js`: plays each AI level against the others with seats rotated: `node tourney.js 80 10`.
- Card art: set `window.TAROKK_ART = { back: 'data:image/png;base64,...', T1: '...', HK: '...' }` before the scripts load. Only base64 PNG, JPEG, WebP or GIF data is used; web addresses and SVG are ignored. Any card without an image keeps the drawn face.

Run `node test.js && node build.js && node test-security.js` after any change.

## v2 additions
- Gold: everyone starts with 100 coins (50/200 in Settings) and the game ends when someone hits 0. Undeclared 8/9 tarokks are claimed from partners only. A caught XXI makes the next four deals double (house rule, switchable).
- Zsófi or Zsolt is picked at random as the fourth player in each new game.
- Tutorial (Learn → lessons 1–4): fixed deals (seeds 3, 9 and 196, found with `node seeds.js declarer|partner|opponent`) where following Mitz's advice wins. There's also a practice hand. Coach advice comes from `AI.recommend()`, which runs on a copy of the game, so the live deal isn't affected.
- Helper: in normal games Mitz suggests moves on request or on every move (Settings). Card plays use the Pro search; everything else uses Seasoned.
- Card art: the full Mitz & Simz deck (42 faces + back) is in `art/*.svg`, about 750 KB, and build.js inlines it as `window.MS_ART`. Tarokks are two genre scenes each, honours get one tall scene, and the courts are double-ended. Hearts are the Mitz & Simz court, diamonds a ginger court, clubs a tabby court and spades a grey court. `art/SPEC.md` is the style brief. Settings → Card art switches back to plain faces.
- Coach: Mitz and Simz take turns, by lesson in the tutorial and by hand in normal games.

## v3 additions
- Sharper defending: Seasoned defenders now use a light version of the Pro look-ahead. The look-ahead's guesses at the hidden hands also respect what the table has revealed: bidders hold an honour, declared tarokk counts are exact, and announcers hold their bonus card. With Seasoned AIs in every seat, the declarer now wins 82.7% of hands (down from 85.1%). In tests where only the defenders were upgraded, the drop was from 89% to 84%. `abtest.js`, `declrate.js` and `h2h.js` are the measuring tools. Head to head: Intermediate beats Novice by 0.71 gold per player per hand, and Seasoned beats Intermediate by 0.51.
- Ideas that measured no better are behind flags in `ai.js` and off by default: guessing partners from smears and overtakes, Pagát-hunting leads, covering a partner's card.
- The summary shows the talon and who took each card. "Replay this hand" (and "Replay last hand" on the score sheet) steps through the deal, bidding and discards, announcements and each trick, with all hands shown.
- Sound effects are generated in the browser (Settings → Sound). Lifetime stats (Scores → Your stats) are kept in localStorage under `tarokk_stats`.

## v4 (December 2026, from John McLeod's notes)
- Readable cards: the corner marks are bigger, with plain numbers on the tarokks (the Roman numeral stays on the face) and a large rank and suit on the others. Cards are bigger too, and the marks stop growing past a set size so they cover less of the art. Settings → Suit colours adds a four-colour option (diamonds blue, clubs green).
- Rules: invitation jumps count from the hold. After A:three, B:two and two passes, A bidding one is an invitation (needs the XIX; solo needs the XVIII); without them A must hold.
- AI: trull is announced with all three honours and 4+ tarokks, and by the declarer's partner holding two honours (the declarer's bid shows the third). Pagát ultimó needs 9 tarokks with a top honour, or 8 with the XXI and skíz. A partner of a player who declared 8 or 9 tarokks (or that player) leads tarokks. The skíz holder leads low tarokks to force out the XXI, and the XXI holder cashes it when nobody after can hold the skíz. Hints explain these plays. `aistats.js` measures these behaviours; `vs.js` plays one version of `ai.js` against another. Against the old AI the changes measure as even (within ±0.04 gold per hand); they target play against people, who hunt the pagát harder than the AI does.

## AI strength tools (December 2026)
- `puzzles.js`: test hands with a known right answer (from John McLeod's notes and standard technique), built by `playPosition()` / `announcePosition()`. Add a hand whenever a player makes a silly play. `node puzzles.js seasoned,pro`.
- `bench.js`: plays a version of `ai.js` against a tougher fixed opponent (Pro searching three times as deep and hunting the pagát).
- `vs.js`: one version of `ai.js` against another on the same deals.
- Play-outs in the Pro search now see the sampled deal fully (real voids, partnerships and honours). Seasoned, whose defenders use a short search, gained 0.24 gold per player per hand against the previous version over 3,750 hands; Pro, with its longer search, measured even. Pro searching three times as long beat normal Pro by about 0.19 gold per player per hand over 1,500 hands, so more thinking time (a background worker) is the next real gain.

## Announced goals and thinking time (December 2026)
- Card play follows what each side announced. For: pagát ultimó (draw tarokks with the top ones), trull (keep the pagát and XXI safe, cash the XXI when no skíz can follow), four kings (cash kings), double game or volát (draw tarokks, then cash), XXI catch (the skíz's partner leads tarokks to force the XXI out). Against: ultimó (keep tarokks back and lead suits), trull (lead high tarokks so the pagát and XXI must come out), double or volát (take every trick that can be taken), XXI catch (cash the XXI when safe). Announced trull is now made 84% of the time (was 79%); against the previous version: Intermediate +0.07, Seasoned −0.05 gold per player per hand, both within noise. `FLAGS.noGoals` switches it off.
- Pro thinks in a background worker built from the page's own scripts (`worker-src blob:` in the policy): about a second per card (less at Fast speed), up to 400 sampled deals instead of 36, without freezing the screen. Its random stream comes back with the answer, so games play out as they would on the page. Without workers it thinks on the page as before.

## Bids, announcements, guesses and tuning (December 2026)
- Pro chooses bids and announcements by search (`searchChoice`): it deals the unseen cards many ways (keeping what the table has shown, and favouring hands that fit how each player bid), plays each choice out to the end and switches from the rule-of-thumb choice only when the gain is clearly more than luck (0.3 gold a hand and 2.5 standard errors). Re-kontras past the second level are left to the rules. In the game it runs in the background worker (about a second); `choose(m, 'pro', { samples })` runs it in Node. Against the previous version: +0.96 gold per player per hand over 950 hands (both halves positive).
- Guesses about hidden hands favour deals that fit the bidding: a player who passed straight away rarely holds a strong hand, and a bidder rarely a weak one (`bidLikelihood`). Seasoned: +0.10 on its own; with the fixes below, +0.27 gold per player per hand over 1,900 hands.
- Self-play tuning (`tune.sh`): Intermediate now bids with about 2 points less strength (+0.37); this did not carry over to Seasoned, so it applies to Intermediate only. Moving the kontra threshold made no difference.
- Fixes: an obliged pagát ultimó (invitation with only the pagát) is always allowed through, and the AI never offers an announcement the rules would refuse.
- Interface: Settings → Card counter (tarokks the others still hold, honours still out; on by default) and Tap twice to play a card (off by default). Announcements show "Declarers" / "Defenders", and declared tarokk counts.
- `puzzles.js` has 11 test hands now (catching the pagát cheaply, cashing kings after four kings, a partner's trull with two honours).

## Discards, the call, sharper simulations, report codes (December 2026)
- Pro also searches its discards (against clearing a short suit, banking points, and single swaps) and its partner call. The rules already choose well here: at 200 deals per decision the search changed 1 decision in 55, so it rarely overrides them.
- Inside the search, the imagined players make their bids and announcements by Seasoned rules instead of Intermediate's. With both versions searching, the results were even on half the deals and +0.98 on the other half, from a handful of hands: no clear change.
- Tuning: when to stop leading kings and how many tarokks the declarer needs to lead them made no difference within ±2 and ±1 (`TUNE.kingTrick`, `TUNE.declTrump`), so they stay as they were.
- Report codes: Log → "Copy a report code for this hand" copies the hand's starting position and every move since (compressed, about 1 KB). `node report.js <code>` replays it move by move; `--at N` prints the position before move N, ready to turn into a test hand. Codes go through the same checks as saved games.

## Learned model (December 2026)
Pro's card play takes a second opinion from a small trained model (`model.js`, weights in `learn/weights.json`,
about 190 KB). It was trained on Pete's Mac from 1,000,000 self-play hands in comparison mode (each of 3 moments
per hand played out once for every legal card) and beat Pro without it by +0.36 gold per player per hand over
2,990 hands. See `LEARNING.md` to retrain it.

## Security (December 2026)
All the Mitz & Simz apps share one address (`mitznsimz-cpu.github.io`), so they share browser storage, and a fault in one could reach the others.
- **Own storage keys:** Tarokk uses only `tarokk_state` and `tarokk_stats`. On first run it moves its old `msTarokk.v1` / `msTarokk.stats` data across, then deletes only those two keys. It never touches any other key, least of all the Encounter Tracker's.
- **Saved data is rebuilt, not trusted:** `store.js` rebuilds settings, stats and tutorial progress from allowed values only, and accepts a saved game only if it is plain data of the right shape, with no markup characters in any text and finite numbers. Anything else is dropped, and the game starts a fresh match. `__proto__`-style keys are ignored. `fixtures/live-2a83ecf.json` is a save from the version before this change; the tests check it loads and saves back byte for byte.
- **Text is escaped:** names and every other value shown are escaped, and player names are limited to letters, numbers, spaces and a little punctuation.
- **Security policy:** the page carries a Content Security Policy. Only its own inline scripts may run (listed by SHA-256 fingerprint, recomputed by `build.js` on every build), images must be its own, and it may not fetch anything at all. Never edit `index.html` by hand: change the sources and rebuild, or the fingerprints won't match and the page won't run.
- **Privacy:** nothing is sent anywhere. No analytics, no remote fonts, images or scripts.

## Licence
Code: MIT (see LICENSE).
Card art and the Mitz & Simz characters: © MitzNSimz. Not covered by the MIT licence.
