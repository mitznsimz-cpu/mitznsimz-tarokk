// Practice games for the learned model. The computer players play each other with every hand visible
// (as in the Pro search's imagined play-outs). Every card played is saved with how that player's side
// ended up: the share of the 94 card points, and the gold won or lost (bonuses such as the XXI catch
// and ultimó count there). In some hands, at one moment the rest of the hand is also played out once for
// every other card that could have been played, so the model learns what each choice leads to on the same deal.
//   node learn/gen.js --hands 20000 --out learn/data [--workers 8] [--eps 0.08] [--branch 0.5]
//                     [--policy rules|model] [--seed 1]
// Comparison mode (what the model is trained on by default now): --compare 3 picks 3 moments in every
// hand and plays the rest of the hand out once for every card that could be played there. Only those
// rows are saved, grouped by moment, so training can learn which card is better than the others.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const fs = require('fs'), path = require('path'), os = require('os');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
if (isMainThread) {
  const hands = +arg('hands', 20000), out = arg('out', path.join(__dirname, 'data'));
  const workers = +arg('workers', os.cpus().length), eps = +arg('eps', 0.08), branch = +arg('branch', 0.5);
  const policy = arg('policy', 'rules'), seed = +arg('seed', 1), compare = +arg('compare', 0);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify({ nIn: require('../model.js').N_IN, compare }));
  const t0 = Date.now(); let done = 0, rows = 0, live = workers;
  for (let w = 0; w < workers; w++) {
    const wk = new Worker(__filename, { workerData: { hands: Math.ceil(hands / workers), out, eps, branch, policy, compare, seed: seed * 1000003 + w * 7919 } });
    wk.on('message', m => {
      if (m.progress) { done += m.progress; if (done % 5000 < m.progress) console.log(`${done} hands (${((Date.now() - t0) / 1000).toFixed(0)} s)`); }
      else rows += m.rows;
    });
    wk.on('exit', () => { if (--live === 0) console.log(`${done} hands, ${rows} positions in ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${out}`); });
    wk.on('error', e => { console.error(e); process.exitCode = 1; });
  }
} else {
  const E = require('../engine.js'), AI = require('../ai.js'), M = require('../model.js');
  const { hands, out, eps, branch, policy, compare, seed } = workerData;
  if (policy !== 'model') M.load(null); // rules only (model.js loads trained weights by itself in Node)
  const fx = fs.openSync(path.join(out, `shard-${seed}.x`), 'w'), fy = fs.openSync(path.join(out, `shard-${seed}.y`), 'w');
  const fg = fs.openSync(path.join(out, `shard-${seed}.g`), 'w'); // which moment a row belongs to (0 = none)
  let group = 0;
  let rng = seed >>> 0 || 1;
  const rand = () => { rng ^= rng << 13; rng >>>= 0; rng ^= rng >>> 17; rng ^= rng << 5; rng >>>= 0; return rng / 4294967296; };
  const choosePlay = (m, p, legal, explore) => {
    if (explore && legal.length > 1 && rand() < eps) return legal[Math.floor(rand() * legal.length)];
    // --policy model: the rules, corrected by the model where it is clearly surer (as model.pick does with a
    // rule card). The model alone played worse continuations, and a model trained on those came out weaker.
    const rule = AI.heuristicPlay(m, p, legal, true);
    return policy === 'model' && M.ready() ? M.pick(m.hand, p, legal, rule) : rule;
  };
  // play to the end; returns the result (or null if it wasn't played out)
  const finish = (m, rec, explore) => {
    for (let guard = 0; guard < 400; guard++) {
      const pd = E.pending(m);
      if (pd.type === 'end' || pd.type === 'over') break;
      if (pd.type !== 'play') { E.act(m, pd.player, AI.choose(m, 'seasoned')); continue; }
      m.hand.omni = true;
      const c = choosePlay(m, pd.player, pd.legal, explore);
      if (rec && pd.legal.length > 1) rec.push({ p: pd.player, x: M.inputVector(m.hand, pd.player, c), side: m.hand.side[pd.player] });
      if (rec && rec.branchAt === rec.length - 1 && pd.legal.length > 1) rec.branchState = { json: JSON.stringify(m), p: pd.player, legal: pd.legal, chosen: c };
      if (rec && rec.marks && rec.marks.has(rec.length - 1) && pd.legal.length > 1) rec.moments.push({ json: JSON.stringify(m), p: pd.player, legal: pd.legal });
      E.act(m, pd.player, { type: 'play', card: c });
    }
    const r = m.hand.result;
    return r && r.kind === 'played' ? m : null;
  };
  // the two targets for player p's side: card-point share, and gold squashed into -1..1
  const targets = (m, p) => {
    const r = m.hand.result, side = m.hand.side[p];
    return [(side === 'D' ? r.ptsD : r.ptsO) / 94, Math.tanh(r.deltas[p] / (m.hand.mult || 1) / 6)];
  };
  let total = 0;
  const X = [], Y = [], G = [];
  const flush = () => {
    if (!X.length) return;
    const bx = Buffer.alloc(X.length * M.N_IN), by = Buffer.alloc(Y.length * 8), bg = Buffer.alloc(G.length * 4);
    G.forEach((g, i) => bg.writeUInt32LE(g, i * 4));
    X.forEach((x, i) => { for (let j = 0; j < M.N_IN; j++) bx[i * M.N_IN + j] = Math.round(x[j] * 255); });
    Y.forEach((y, i) => { by.writeFloatLE(y[0], i * 8); by.writeFloatLE(y[1], i * 8 + 4); });
    fs.writeSync(fx, bx); fs.writeSync(fy, by); fs.writeSync(fg, bg); total += X.length; X.length = 0; Y.length = 0; G.length = 0;
  };
  for (let n = 0; n < hands; n++) {
    const m = E.newMatch({ seed: (seed + n * 2654435761) >>> 0, illustrated: rand() < 0.2 });
    const rec = [];
    if (compare) { rec.marks = new Set(); rec.moments = []; while (rec.marks.size < compare) rec.marks.add(Math.floor(rand() * 32)); }
    else if (rand() < branch) rec.branchAt = Math.floor(rand() * 30);
    const done = finish(m, rec, !compare);
    if (done && !compare) for (const e of rec) { X.push(e.x); Y.push(targets(done, e.p)); G.push(0); }
    if (done && compare) for (const mo of rec.moments) { // every card at this moment, played on to the end
      group++;
      const gid = (seed % 4096) * 1048576 + group; // unique across workers
      for (const c of mo.legal) {
        const mb = JSON.parse(mo.json);
        const x = M.inputVector(mb.hand, mo.p, c);
        E.act(mb, mo.p, { type: 'play', card: c });
        const end = finish(mb, null, false);
        if (end) { X.push(x); Y.push(targets(end, mo.p)); G.push(gid >>> 0); }
      }
    }
    if (done && rec.branchState) { // the same position, once for each other card
      const b = rec.branchState;
      for (const c of b.legal) if (c !== b.chosen) {
        const mb = JSON.parse(b.json);
        const x = M.inputVector(mb.hand, b.p, c);
        E.act(mb, b.p, { type: 'play', card: c });
        const end = finish(mb, null, false);
        if (end) { X.push(x); Y.push(targets(end, b.p)); G.push(0); }
      }
    }
    if (X.length > 20000) flush();
    if ((n + 1) % 500 === 0) parentPort.postMessage({ progress: 500 });
  }
  flush();
  fs.closeSync(fx); fs.closeSync(fy); fs.closeSync(fg);
  parentPort.postMessage({ rows: total });
}
