// Test hands: fixed positions with a known right answer, from John McLeod's notes (Dec 2026) and
// standard Tarokk technique. Each one is built from a real game state with the cards replaced.
//   node puzzles.js [levels]        e.g. node puzzles.js seasoned,pro
// Exits non-zero if a level that is expected to solve a puzzle gets it wrong.
const E = require('./engine.js');
const AI = require(process.env.AI_MODULE || './ai.js');

const ALL = (() => { const d = []; for (let i = 1; i <= 22; i++) d.push('T' + i); for (const s of 'HDCS') for (const r of 'KQCJX') d.push(s + r); return d; })();

// A position in play: four 9-card hands, who declared, the called card, the dealer (the player after
// them leads), tarokks declared, items announced, and the cards played so far.
function playPosition({ hands, declarer, called, dealer, declared = [0, 0, 0, 0], items = [], plays = [] }) {
  const m = E.newMatch({ seed: 1, dealer });
  const h = m.hand;
  const used = new Set(hands.flat());
  if (used.size !== 36 || hands.some(x => x.length !== 9)) throw new Error('hands must be 4 × 9 different cards');
  const rest = ALL.filter(c => !used.has(c));
  h.hands = hands.map(x => E.sortHand(x.slice()));
  h.dealt = h.hands.map(x => x.slice());
  h.talon = [];
  h.declarer = declarer; h.level = 1;
  h.bid.actions = [{ p: declarer, type: 'bid', level: 1, cue: null }];
  h.skartBy = [[], [], [], []]; h.skartBy[declarer] = rest; h.skartD = rest.slice(); h.skartO = [];
  h.called = called;
  const partner = hands.findIndex(x => x.includes(called));
  h.alone = partner === -1 || partner === declarer;
  h.partner = h.alone ? -1 : partner;
  h.tarokkCount = h.hands.map(x => x.filter(E.isT).length);
  h.side = [0, 1, 2, 3].map(q => (q === declarer || q === h.partner ? 'D' : 'O'));
  h.items = { game: { key: 'game', type: 'game', team: 'D', by: declarer, kontra: 0, kontraBy: [] } };
  for (const { key, by } of items) {
    const [team, type, param] = key.split(':');
    h.items[key] = { key, type, param: param || null, team, by, kontra: 0, kontraBy: [] };
  }
  const pub = [null, null, null, null]; pub[declarer] = 'D';
  h.ann = { turn: declarer, passes: 0, first: false, pub, ref: 'D', declared, mandatory: [[], [], [], []], turns: [1, 1, 1, 1], round: [] };
  h.phase = 'play';
  const lead = (dealer + 1) % 4;
  h.play = { turn: lead, leader: lead, trick: [], tricks: [], trickNo: 1, lost: { D: false, O: false }, revealed: false };
  for (const c of plays) E.act(m, h.play.turn, { type: 'play', card: c });
  return m;
}
// A position at the announcements: the declarer (or the given player) is about to announce.
function announcePosition({ hands, declarer, called, dealer, turn }) {
  const m = playPosition({ hands, declarer, called, dealer });
  const h = m.hand;
  h.phase = 'announce'; h.play = null;
  h.ann.turn = turn == null ? declarer : turn; h.ann.first = true; h.ann.turns = [0, 0, 0, 0];
  return m;
}

const hand = s => s.split(/[ ,]+/).filter(Boolean);
const tarokk = c => E.isT(c) && c !== 'T1';
const PUZZLES = [
  {
    name: 'partner declared 9 tarokks: lead a tarokk',
    why: 'John McLeod: drawing trumps is obviously right when your partner has 8 or 9.',
    levels: ['seasoned', 'pro'],
    pos: () => playPosition({ dealer: 2, declarer: 1, called: 'T20', declared: [0, 9, 0, 0], hands: [
      hand('T22 T11 T10 T3 DK DC CK CC SQ'), hand('T21 T19 T18 T17 T16 T15 T14 T13 T12'),
      hand('T1 T9 T8 T7 T6 T2 SK SC HC'), hand('T20 T5 T4 HK HQ DQ DJ CQ SJ')] }),
    seat: 3, ok: c => tarokk(c),
  },
  {
    name: 'I declared 9 tarokks as declarer: lead a tarokk',
    why: 'Draw the others\' tarokks first; the long tarokks then win.',
    levels: ['seasoned', 'pro'],
    pos: () => playPosition({ dealer: 0, declarer: 1, called: 'T20', declared: [0, 9, 0, 0], hands: [
      hand('T22 T11 T10 T3 DK DC CK CC SQ'), hand('T21 T19 T18 T17 T16 T15 T14 T13 HX'),
      hand('T1 T9 T8 T7 T6 T2 SK SC HC'), hand('T20 T5 T4 T12 HK HQ DQ DJ CQ')] }),
    seat: 1, ok: c => tarokk(c),
  },
  {
    name: 'skíz holder: catch the XXI',
    why: 'An opponent played the XXI and the skíz beats it: worth 21 to your side.',
    levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => playPosition({ dealer: 0, declarer: 1, called: 'T15', hands: [
      hand('T22 T6 HK HQ HC DK DQ CK SK'), hand('T21 T20 T19 T18 T17 T16 T9 DC DJ'),
      hand('T15 T14 T13 T12 T11 T10 T1 CQ CC'), hand('T8 T7 T5 T4 T3 T2 SQ SC SJ')],
      plays: ['T21', 'T10', 'T2'] }),
    seat: 0, ok: c => c === 'T22',
  },
  {
    name: 'XXI holder, last to play: cash the XXI',
    why: 'Nobody after you can hold the skíz, and with two tarokks left the XXI may be forced out later.',
    levels: ['seasoned', 'pro'],
    pos: () => playPosition({ dealer: 0, declarer: 1, called: 'T15', hands: [
      hand('T21 T6 HK HQ HC DK DQ CK SK'), hand('T20 T19 T18 T17 T16 T9 T1 DC DJ'),
      hand('T22 T15 T14 T13 T12 T11 T10 CQ CC'), hand('T8 T7 T5 T4 T3 T2 SQ SC SJ')],
      plays: ['T9', 'T12', 'T2'] }),
    seat: 0, ok: c => c === 'T21',
  },
  {
    name: 'XXI holder, skíz still to play: keep the XXI back',
    why: 'A player after you may hold the skíz; play a small tarokk instead.',
    levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => playPosition({ dealer: 2, declarer: 1, called: 'T15', hands: [
      hand('T21 T6 T4 HK HQ HC DK DQ CK'), hand('T20 T19 T18 T17 T16 T9 T1 DC DJ'),
      hand('T22 T15 T14 T13 T12 T11 T10 CQ CC'), hand('T8 T7 T5 T3 T2 SK SQ SC SJ')],
      plays: ['T2'] }),
    seat: 0, ok: c => c !== 'T21',
  },
  {
    name: 'partner wins for sure: add points',
    why: 'Your partner has played the skíz: give it your cavalier (3 points), not the jack.',
    levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => playPosition({ dealer: 2, declarer: 1, called: 'T20', hands: [
      hand('T21 T6 T5 HQ DK DQ CK SK CC'), hand('T22 T19 T18 T17 T16 T9 T1 DC DJ'),
      hand('T20 T15 T14 T13 T12 T11 HC HJ CQ'), hand('T10 T8 T7 T4 T3 T2 HK SQ SJ')],
      plays: ['HK', 'HQ', 'T22'] }), // seat 1 is the declarer; seat 2 holds the called XX, so knows it
    seat: 2, ok: c => c === 'HC',
  },
  {
    name: 'the declarer leads the pagát: catch it cheaply',
    why: 'Any tarokk beats it; keep the XXI for later.',
    levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => playPosition({ dealer: 2, declarer: 3, called: 'T20', hands: [
      hand('T21 T6 T4 HK HQ HC DK DQ CK'), hand('T20 T19 T18 T17 T16 T9 T3 DC DJ'),
      hand('T22 T15 T14 T13 T12 T11 T10 CQ CC'), hand('T8 T7 T5 T2 T1 SK SQ SC SJ')],
      plays: ['T1'] }),
    seat: 0, ok: c => c === 'T4' || c === 'T6',
  },
  {
    name: 'four kings announced: cash a king',
    why: 'Kings win early, before anyone has run out of the suit.',
    levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => playPosition({ dealer: 0, declarer: 1, called: 'T20', items: [{ key: 'D:kings4', by: 1 }], hands: [
      hand('T22 T11 T10 T3 DQ DC CQ CC SQ'), hand('HK DK CK SK T21 T19 T18 T17 T16'),
      hand('T1 T9 T8 T7 T6 T2 SC SJ HC'), hand('T20 T15 T14 T13 T12 T5 T4 HQ DJ')] }),
    seat: 1, ok: c => E.isKing(c),
  },
];
const ANNOUNCE = [
  {
    name: 'declarer with all three honours and 5 tarokks: announce trull',
    levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => announcePosition({ dealer: 0, declarer: 1, called: 'T20', hands: [
      hand('T19 T11 T10 T3 DK DC CK CC SQ'), hand('T22 T21 T1 T18 T17 HX DX CX SX'),
      hand('T16 T9 T8 T7 T6 T2 SK SC HC'), hand('T20 T15 T14 T13 T12 T5 T4 HK HQ')] }),
    seat: 1, ok: a => (a.bonuses || []).includes('D:trull'),
  },
  {
    name: 'declarer with the pagát and 8 low tarokks: no ultimó',
    levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => announcePosition({ dealer: 0, declarer: 1, called: 'T20', hands: [
      hand('T22 T21 T19 T18 DK DC CK CC SQ'), hand('T1 T2 T3 T4 T5 T6 T7 T8 HX'),
      hand('T16 T15 T14 T13 T12 T9 SK SC HC'), hand('T20 T17 T11 T10 HK HQ DQ DJ CQ')] }),
    seat: 1, ok: a => !(a.bonuses || []).includes('D:ultimo'),
  },
  {
    name: 'the declarer\'s partner with two honours: announce trull',
    levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => announcePosition({ dealer: 0, declarer: 1, called: 'T20', turn: 3, hands: [
      hand('T19 T11 T10 T3 DK DC CK CC SQ'), hand('T1 T18 T17 T16 T15 HX DX CX SX'),
      hand('T14 T9 T8 T7 T6 T2 SK SC HC'), hand('T22 T21 T20 T13 T12 T5 T4 HK HQ')] }),
    seat: 3, ok: a => (a.bonuses || []).includes('D:trull'),
  },
];

// Positions from report codes players sent (Log → Copy a report code): replay to move `at`, then ask.
// Pro is asked with its bid/announcement search on (as in the game), seeded so results repeat.
function reportPosition(file, at) {
  const zlib = require('zlib'), S = require('./store.js');
  const code = require('fs').readFileSync(require('path').join(__dirname, 'fixtures', 'reports', file), 'utf8').trim();
  const [, kind, body] = code.match(/^TAROKK1([JZ])\.([A-Za-z0-9+/=\s]+)$/);
  let buf = Buffer.from(body.replace(/\s/g, ''), 'base64');
  if (kind === 'Z') buf = zlib.inflateRawSync(buf, { maxOutputLength: 5e6 });
  const rep = JSON.parse(buf.toString('utf8'));
  const m = S.rebuildMatch(rep.start, E);
  rep.acts.slice(0, at).forEach(([p, a]) => E.act(m, p, a));
  m.rs = { s: 12345 };
  return m;
}
const REPORTS = [
  { name: 'John 1: declarer with XXII, XXI and 6 tarokks announces trull', levels: ['seasoned', 'pro'],
    pos: () => reportPosition('john-1.txt', 9), seat: 1, ok: a => (a.bonuses || []).includes('D:trull') },
  { name: 'John 1: no kontra on the game with no honour and 6 tarokks', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('john-1.txt', 10), seat: 2, ok: a => !(a.kontras || []).includes('game') },
  { name: 'John 1: the declarer\'s partner is sure to win: keep the pagát, play the XIII', levels: ['intermediate', 'pro'],
    pos: () => reportPosition('john-1.txt', 27), seat: 3, ok: c => c === 'T13' },
  { name: 'John 2: no kontra on a trull with no honour', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('john-2.txt', 11), seat: 2, ok: a => !(a.kontras || []).includes('D:trull') },
  { name: 'John 2: no kontra on the game with no honour and 5 tarokks', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('john-2.txt', 15), seat: 2, ok: a => !(a.kontras || []).includes('game') },
  { name: 'John 3: yielded game, declarer with XXI, pagát and 5 tarokks announces trull', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('john-3.txt', 10), seat: 2, ok: a => (a.bonuses || []).includes('D:trull') },
  { name: 'John 4: the partner with 5 ordinary tarokks headed by the XX does not rekontra', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('john-4.txt', 12), seat: 3, ok: a => !(a.kontras || []).includes('game') },
  { name: 'John 5: against 8 declared tarokks, a defender does not lead a tarokk', levels: ['seasoned', 'pro'],
    pos: () => reportPosition('john-5.txt', 16), seat: 1, ok: c => !E.isT(c) },
  { name: 'Pete 1: our trull, the pagát still out: lead the skíz to draw it', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-1.txt', 38), seat: 3, ok: c => c === 'T22' },
  { name: 'Pete 3: the partner has shown himself, so don\'t overtake a fellow defender', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-3.txt', 23), seat: 1, ok: c => c !== 'T19' },
  { name: 'Pete 4: two tricks left, no ultimó: cash the pagát while it wins', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-4.txt', 42), seat: 3, ok: c => c === 'T1' },
  { name: 'Pete 5: 8 tarokks with the skíz, XXI still out: don\'t lead the skíz', levels: ['intermediate', 'seasoned'],
    pos: () => reportPosition('pete-5.txt', 18), seat: 3, ok: c => c !== 'T22' },
  { name: 'Pete 6: the skíz has fallen, so keep the XXI rather than drop it on a partner\'s trick', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-6.txt', 18), seat: 1, ok: c => c !== 'T21' },
  { name: 'Pete 7: the pagát cannot survive: cash it on a trick it wins', levels: ['seasoned', 'pro'],
    pos: () => reportPosition('pete-7.txt', 35), seat: 1, ok: c => c === 'T1' },
  { name: 'Pete 9: our trull, the pagát out: keep leading tarokks, not a suit it can ruff', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-9.txt', 29), seat: 3, ok: c => E.isT(c) },
  { name: 'Pete 9: don\'t put the XXI on a partner\'s XX when I hold the skíz', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-9.txt', 20), seat: 3, ok: c => c !== 'T21' },
  { name: 'Pete 10: partner with only the skíz and 5 tarokks: no trull', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-10.txt', 13), seat: 1, ok: a => !(a.bonuses || []).includes('D:trull') },
  { name: 'Pete 11: declarer with the skíz, XXI and 5 tarokks announces trull', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-11.txt', 9), seat: 3, ok: a => (a.bonuses || []).includes('D:trull') },
  { name: 'Pete 13: playing for a double game, cover the partner\'s small tarokk instead of ducking', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-13.txt', 22), seat: 1, ok: c => ['T18', 'T21', 'T22'].includes(c) },
  { name: 'Pete 13: no kontra on four kings against 8 declared tarokks', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-13.txt', 17), seat: 3, ok: a => !(a.kontras || []).includes('D:kings4') },
  { name: 'Pete 15: a king in the trick and an opponent to come: take it with a high tarokk', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-15.txt', 23), seat: 1, ok: c => ['T19', 'T22'].includes(c) },
  { name: 'Pete 16: declarer draws tarokks with a sure winner instead of leading a low club', levels: ['intermediate', 'seasoned'],
    pos: () => reportPosition('pete-16.txt', 25), seat: 1, ok: c => E.isT(c) },
  { name: 'Pete 17: the skíz holder doesn\'t open with a tarokk, nor with the pagát', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-17.txt', 15), seat: 3, ok: c => !E.isT(c) },
  { name: 'Pete 17: the partner holds the trick after me: bank the doomed pagát', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => reportPosition('pete-17.txt', 37), seat: 3, ok: c => c === 'T1' },
];
for (const r of REPORTS) r.search = true;

// From Lóránt Kégl's advice for advanced players (Dec 2026)
const KEGL = [
  { name: 'Kégl: the called partner with the XXI and 6 tarokks announces trull', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => announcePosition({ dealer: 0, declarer: 1, called: 'T20', turn: 3, hands: [
      hand('T19 T11 T10 T3 DK DC CK CC SQ'), hand('T22 T18 T17 T16 T15 HX DX CX SX'),
      hand('T1 T9 T8 T7 T6 T2 SK SC HC'), hand('T21 T20 T14 T13 T12 T5 HK HQ DQ')] }),
    seat: 3, ok: a => (a.bonuses || []).includes('D:trull') },
  { name: 'Kégl: declarer showed trull and 8 tarokks: the partner with 5 encourages', levels: ['intermediate', 'seasoned', 'pro'],
    pos: () => { const m = announcePosition({ dealer: 0, declarer: 1, called: 'T20', turn: 3, hands: [
      hand('T19 T11 T10 HQ DK DC CK CC SQ'), hand('T22 T21 T1 T18 T17 T16 T15 T14 SX'),
      hand('T9 T8 T7 T6 T2 HX SK SC HC'), hand('T20 T13 T12 T5 T3 HK DQ DX CX')] });
      const h = m.hand; h.items['D:trull'] = { key: 'D:trull', type: 'trull', param: null, team: 'D', by: 1, kontra: 0, kontraBy: [] };
      h.ann.declared[1] = 8; h.ann.turns[1] = 1; return m; },
    seat: 3, ok: a => (a.bonuses || []).some(k => k === 'D:double' || k === 'D:kings4') },
  { name: 'Kégl: a defender leads to the first trick from a suit without its king', levels: ['intermediate'],
    pos: () => playPosition({ dealer: 3, declarer: 1, called: 'T20', hands: [
      hand('T19 T11 T10 HK HQ DK DQ CJ CX'), hand('T22 T21 T16 T15 T14 T13 SX SQ HC'),
      hand('T18 T9 T8 T7 T6 T2 SK SC HX'), hand('T20 T17 T12 T5 T3 T1 HJ DC CK')] }),
    seat: 0, ok: c => c === 'CJ' || c === 'CX' },
];

const levels = (process.argv[2] || 'intermediate,seasoned,pro').split(',');
let fails = 0, total = 0;
for (const lvl of levels) {
  let good = 0, n = 0;
  for (const p of PUZZLES.concat(ANNOUNCE, REPORTS, KEGL)) {
    const m = p.pos();
    const pd = E.pending(m);
    if (pd.player !== p.seat) throw new Error(`${p.name}: seat ${pd.player} to act, not ${p.seat}`);
    const a = AI.choose(m, lvl, p.search && lvl === 'pro' ? { samples: 120 } : undefined);
    const got = a.type === 'play' ? a.card : a;
    const pass = p.ok(got);
    const expected = p.levels.includes(lvl);
    n++; if (pass) good++;
    if (!pass) console.log(`${expected ? 'FAIL' : 'miss'} [${lvl}] ${p.name}: chose ${a.type === 'play' ? a.card : JSON.stringify(a)}`);
    if (!pass && expected) fails++;
    total++;
  }
  console.log(`${lvl}: ${good}/${n} test hands`);
}
process.exit(fails ? 1 : 0);
