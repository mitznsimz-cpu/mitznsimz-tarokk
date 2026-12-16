// Security tests (December 2026 brief from the Encounter Tracker audit).
//   node test-security.js          saved-data checks in Node, then the page itself in Playwright
// Run `node build.js` first: the browser part loads index.html.
const fs = require('fs');
const assert = require('assert');
const E = require('./engine.js'), AI = require('./ai.js'), S = require('./store.js');
const { checkCsp } = require('./csp.js');

let fails = 0, passes = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('FAIL', msg); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const XSS_ATTR = `x');" data-xss="1" onfocus="window.__xss=1" autofocus y="`;
const XSS_CSS = `data:image/png;base64,AA'), url('https://xss.invalid/x.png`;
const XSS_TAG = `<img src=x onerror="window.__xss=1" data-xss="1">`;
const PAYLOADS = [XSS_ATTR, XSS_CSS, XSS_TAG];
const LESSONS = 4;

// ---------- 1. saved games the game writes itself come back unchanged ----------
function play(seed, hands) {
  const m = E.newMatch({ seed, illustrated: seed % 2 === 0, levels: [null, 'novice', 'seasoned', 'pro'] });
  const snaps = [];
  for (let steps = 0; steps < 4000; steps++) {
    const pd = E.pending(m);
    if (pd.type === 'over') break;
    if (pd.type === 'end') { if (m.handNo >= hands) break; E.act(m, -1, { type: 'next' }); }
    else E.act(m, pd.player, AI.choose(m, pd.player === 0 ? 'intermediate' : m.levels[pd.player]));
    if (steps % 7 === 0) snaps.push(JSON.parse(JSON.stringify(m)));
  }
  snaps.push(JSON.parse(JSON.stringify(m)));
  return snaps;
}
let checked = 0;
for (let g = 0; g < 12; g++) for (const m of play(1000 + g * 37, 3)) {
  const saved = { m, prefs: S.defaultPrefs(), learned: { 0: true } };
  const back = S.rebuildSave(JSON.parse(JSON.stringify(saved)), E, LESSONS);
  ok(same(back, saved), `engine state ${g} (hand ${m.handNo}, ${m.hand.phase}) changed on reload`);
  checked++;
}
console.log(`round trip: ${checked} saved games`);

// The fixture was saved by the live version before this release (old key names, custom names).
const fx = JSON.parse(fs.readFileSync(__dirname + '/fixtures/live-2a83ecf.json', 'utf8'));
{
  const raw = JSON.parse(fx.state);
  const back = S.rebuildSave(S.parse(fx.state), E, LESSONS);
  ok(back.m !== null, 'live fixture: game in progress loads');
  ok(same(back.m, raw.m), 'live fixture: game unchanged');
  // settings added since the fixture was saved come back with their defaults; everything saved is unchanged
  const added = Object.keys(back.prefs).filter(k => !(k in raw.prefs));
  ok(same(Object.fromEntries(Object.entries(back.prefs).filter(([k]) => !added.includes(k))), raw.prefs), 'live fixture: settings unchanged');
  ok(same(back.learned, raw.learned), 'live fixture: tutorial progress unchanged');
  ok(same(S.rebuildStats(S.parse(fx.stats)), JSON.parse(fx.stats)), 'live fixture: stats unchanged');
  // saved back exactly as the game writes it (save() stores { m, prefs, learned })
  added.forEach(k => delete back.prefs[k]);
  ok(JSON.stringify(back) === fx.state, 'live fixture: saved back byte for byte');
  ok(JSON.stringify(S.rebuildStats(S.parse(fx.stats))) === fx.stats, 'live fixture: stats saved back byte for byte');
}

// ---------- 2. hostile saved data ----------
{
  const [m] = play(77, 1).slice(-1);
  // every payload in every string and number position of a real save is refused as a whole
  let tried = 0, accepted = 0;
  const paths = [];
  (function collect(o, path) {
    if (o && typeof o === 'object') for (const k of Object.keys(o)) collect(o[k], path.concat(k));
    else if (typeof o === 'string' || typeof o === 'number') paths.push(path);
  })(m, []);
  for (const path of paths) for (const p of [XSS_ATTR, XSS_TAG]) {
    const bad = JSON.parse(JSON.stringify(m));
    let o = bad; for (const k of path.slice(0, -1)) o = o[k];
    o[path[path.length - 1]] = p;
    tried++;
    const back = S.rebuildMatch(bad, E);
    if (back !== null && JSON.stringify(back).includes('xss')) accepted++;
  }
  ok(accepted === 0, `hostile values kept in ${accepted} of ${tried} positions`);
  console.log(`hostile saved values: ${tried} tried, none kept`);
  // non-finite numbers, wrong types, unknown cards
  for (const tweak of [
    b => { b.scores[1] = '100'; }, b => { b.dealer = 9; }, b => { b.hand.hands[0][0] = 'ZZ'; },
    b => { b.names = 'You'; }, b => { b.levels[2] = 'godlike'; }, b => { b.hand = null; }, b => { b.v = 3; },
  ]) { const bad = JSON.parse(JSON.stringify(m)); tweak(bad); ok(S.rebuildMatch(bad, E) === null, 'bad match accepted: ' + tweak); }
  // names that pass the type checks are cleaned like typed names
  const bn = JSON.parse(JSON.stringify(m)); bn.names[1] = 'Bob: the (great) 🎩 builder'; bn.names[0] = 'Mallory';
  const cn = S.rebuildMatch(bn, E);
  ok(cn && cn.names[1] === 'Bob the great builder' && cn.names[0] === 'You', 'names cleaned: ' + (cn && cn.names));
}
{
  // settings: only allowed values survive
  const p = S.rebuildPrefs({ speed: 'warp', art: XSS_CSS, helper: 'always', coins: '200', sound: 'yes', levels: [XSS_TAG, 'pro', 'x', null],
    names: [XSS_TAG, 'A'.repeat(500), 12, 'you'], extra: 1 });
  ok(p.speed === 'normal' && p.art === 'ms' && p.helper === 'always' && p.coins === 100 && p.sound === true, 'prefs choices');
  ok(same(p.levels, [null, 'pro', 'intermediate', 'intermediate']), 'prefs levels ' + JSON.stringify(p.levels));
  ok(p.names[0] === 'img srcx onerrorwindow.__xss1 data-xss1' && p.names[1].length === 48 && p.names[2] === null && p.names[3] === 'you', 'prefs names ' + JSON.stringify(p.names));
  ok(!('extra' in p), 'unknown pref dropped');
  ok(same(S.rebuildLearned({ 0: true, 1: 'yes', 2: XSS_TAG, 9: true }, LESSONS), { 0: true }), 'learned');
  const st = S.rebuildStats({ hands: XSS_TAG, thrown: 3, roles: { declarer: [1, '2'] }, coins: -40, best: 1e99 });
  ok(st.hands === 0 && st.thrown === 3 && same(st.roles.declarer, [1, 0]) && st.coins === -40 && st.best === 0, 'stats ' + JSON.stringify(st));
  ok(S.parse('x'.repeat(6e6)) === null, 'oversized storage text refused');
}
// ---------- 3. prototype pollution ----------
{
  const evil = '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"prefs":{"__proto__":{"polluted":1},"speed":"fast"},' +
    '"m":{"__proto__":{"polluted":1}},"learned":{"__proto__":{"0":true}}}';
  const back = S.rebuildSave(S.parse(evil), E, LESSONS);
  ok(({}).polluted === undefined && back.prefs.polluted === undefined && Object.getPrototypeOf(back.prefs) === Object.prototype, 'prototype pollution');
  ok(back.prefs.speed === 'fast' && back.m === null, 'polluted save: good parts kept');
  const t = S.cleanTree(JSON.parse('{"a":{"__proto__":{"x":1},"b":2}}'));
  ok(same(t, { a: { b: 2 } }) && ({}).x === undefined, 'cleanTree drops __proto__');
}
// ---------- 4. storage move ----------
{
  const mk = init => { const d = new Map(Object.entries(init)); return { d, getItem: k => (d.has(k) ? d.get(k) : null), setItem: (k, v) => d.set(k, String(v)), removeItem: k => d.delete(k) }; };
  const tracker = { enc_party: '[1]', custom_monsters: '[]', custom_spells: '[]', _parser_payload: 'x', dev_enc_party: '[2]' };
  const ls = mk(Object.assign({ 'msTarokk.v1': fx.state, 'msTarokk.stats': fx.stats }, tracker));
  S.migrate(ls); S.migrate(ls);
  ok(ls.getItem('tarokk_state') === fx.state && ls.getItem('tarokk_stats') === fx.stats, 'old data moved to tarokk_ keys');
  ok(ls.getItem('msTarokk.v1') === null && ls.getItem('msTarokk.stats') === null, 'old keys removed');
  ok(Object.entries(tracker).every(([k, v]) => ls.getItem(k) === v) && ls.d.size === 2 + Object.keys(tracker).length, 'tracker keys untouched');
  // newer data under the new key is never overwritten by an old copy
  const ls2 = mk({ 'msTarokk.v1': 'old', tarokk_state: 'new' }); S.migrate(ls2);
  ok(ls2.getItem('tarokk_state') === 'new' && ls2.getItem('msTarokk.v1') === null, 'new key wins');
}
// ---------- 5. policy matches the build ----------
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');
{
  const probs = checkCsp(html);
  ok(probs.length === 0, 'CSP: ' + probs.join('; '));
  ok(!/fonts\.googleapis|<link[^>]+stylesheet|<script\s+src|https?:\/\/[^"'\s]+\.(?:png|jpe?g|gif|webp|svg|css|js|woff2?)/i.test(html.replace(/<a [^>]*>/g, '')), 'no remote resources');
  ok(!/\beval\(|new Function\(|javascript:/.test(fs.readFileSync(__dirname + '/ui.html', 'utf8')), 'no eval / javascript: links');
}

// ---------- 6. the page itself ----------
(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch (e) { console.log('playwright not installed: skipping browser checks'); return done(); }
  const b = await chromium.launch();
  const url = 'file://' + __dirname + '/index.html';
  const fresh = async () => {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
    const pg = await ctx.newPage();
    const log = { req: [], refused: [], errors: [] };
    await ctx.route(/xss\.invalid/, r => { log.req.push(r.request().url()); r.abort(); });
    pg.on('console', m => { if (/Refused/.test(m.text())) log.refused.push(m.text()); });
    pg.on('pageerror', e => log.errors.push(e.message));
    return { ctx, pg, log };
  };
  const views = ['settings', 'scores', 'log', 'rules', 'about', 'stats', 'learn'];
  const openViews = async pg => { for (const a of views) { await pg.evaluate(a => { const e = document.querySelector(`[data-act="${a}"]`); if (e) e.click(); }, a); await pg.waitForTimeout(80); await pg.keyboard.press('Escape'); } };
  const clean = async (pg, log, what) => {
    const r = await pg.evaluate(() => ({ el: document.querySelectorAll('[data-xss]').length, ran: !!window.__xss }));
    ok(r.el === 0, `${what}: injected element found`);
    ok(!r.ran, `${what}: injected script ran`);
    ok(log.req.length === 0, `${what}: request to xss.invalid: ${log.req}`);
  };

  // (a) hostile values in every stored field
  {
    const { ctx, pg, log } = await fresh();
    await pg.goto(url);
    const fixState = JSON.parse(fx.state);
    const seeds = [];
    for (const p of PAYLOADS) {
      const s = JSON.parse(fx.state);
      s.m.names = [p, p, p, p]; s.m.hand.log.forEach(l => { l.text = p; }); s.m.scores = [p, 1, 2, 3]; s.m.hand.hands[0][0] = p;
      s.prefs = { names: [p, p, p, p], art: p, speed: p, levels: [p, p, p, p] }; s.learned = { 0: p };
      seeds.push(s);
      const n = JSON.parse(fx.state); n.m.names[2] = p; n.prefs.names = [p, null, p, null]; seeds.push(n);
    }
    for (const s of seeds) {
      await pg.evaluate(([st, stats]) => { localStorage.clear(); localStorage.setItem('tarokk_state', st); localStorage.setItem('tarokk_stats', stats); },
        [JSON.stringify(s), JSON.stringify({ hands: XSS_TAG, coins: XSS_ATTR })]);
      await pg.reload(); await pg.waitForTimeout(300);
      await openViews(pg);
      await clean(pg, log, 'hostile storage');
    }
    ok(log.errors.length === 0, 'hostile storage: page errors ' + log.errors.slice(0, 3));
    // a typed name can't carry markup either
    await pg.evaluate(() => localStorage.clear()); await pg.reload(); await pg.waitForTimeout(300);
    await pg.evaluate(() => { const e = document.querySelector('[data-act="playnow"]'); if (e) e.click(); });
    await pg.click('.seat.s1 .nmt'); await pg.fill('#rnm', XSS_ATTR); await pg.keyboard.press('Enter');
    await pg.click('.seat.s0 .nmt'); await pg.fill('#rnm', XSS_TAG); await pg.keyboard.press('Enter');
    await openViews(pg);
    await clean(pg, log, 'typed names');
    await ctx.close();
  }
  // (b) the live version's save still loads after the key move, and is saved back unchanged
  {
    const { ctx, pg, log } = await fresh();
    await pg.goto(url);
    const tracker = { enc_party: '[1]', custom_monsters: '[{"n":1}]', _parser_payload: 'p', dev_enc_party: '[]' };
    await pg.evaluate(([st, stats, tr]) => { localStorage.clear(); localStorage.setItem('msTarokk.v1', st); localStorage.setItem('msTarokk.stats', stats); for (const k in tr) localStorage.setItem(k, tr[k]); }, [fx.state, fx.stats, tracker]);
    await pg.reload(); await pg.waitForTimeout(400);
    const r = await pg.evaluate(() => { clearTimeout(__tarokk.ui.timer); return { keys: Object.keys(localStorage).sort(), names: __tarokk.M.names, hand: __tarokk.M.handNo, seat0: document.querySelector('.seat.s0 .nm').textContent }; });
    const raw = JSON.parse(fx.state);
    ok(same(r.keys, ['_parser_payload', 'custom_monsters', 'dev_enc_party', 'enc_party', 'tarokk_state', 'tarokk_stats']), 'keys after move: ' + r.keys);
    ok(r.hand === raw.m.handNo && same(r.names, raw.m.names) && /Pete/.test(r.seat0), 'live game resumes: ' + JSON.stringify(r));
    const after = await pg.evaluate(tr => { const o = {}; for (const k in tr) o[k] = localStorage.getItem(k); return o; }, tracker);
    ok(same(after, tracker), 'tracker keys untouched in the page');
    ok(await pg.evaluate(() => localStorage.getItem('tarokk_state')) === fx.state, 'live save untouched by loading');
    // writing it back (as every move does) gives the same text
    const resaved = await pg.evaluate(() => { __tarokk.save(); return localStorage.getItem('tarokk_state'); });
    const rs = JSON.parse(resaved), fs0 = JSON.parse(fx.state);
    for (const k of Object.keys(rs.prefs)) if (!(k in fs0.prefs)) delete rs.prefs[k]; // new settings, at their defaults
    ok(JSON.stringify(rs) === fx.state, 'live save written back unchanged');
    ok(log.errors.length === 0, 'live fixture: page errors ' + log.errors.slice(0, 3));
    await ctx.close();
  }
  // (c) the policy: no inline handlers, no outside requests, no refusals during normal play
  {
    const { ctx, pg, log } = await fresh();
    await pg.goto(url);
    await pg.evaluate(() => { const e = document.querySelector('[data-act="playnow"]'); if (e) e.click(); __tarokk.ui.prefs.speed = 'fast'; });
    let hands = 0;
    for (let i = 0; i < 3000 && hands < 1; i++) {
      const st = await pg.evaluate(() => { const t = __tarokk, pd = t.E.pending(t.M); if (t.ui.fx || t.ui.showTrick) return 'w';
        if (pd.type === 'end') { if (t.ui.modal === 'result') { t.ui.modal = null; t.human({ type: 'next' }); return 'h'; } return 'w'; }
        if (pd.player === 0) t.human(t.AI.choose(t.M, 'seasoned')); return 'w'; });
      if (st === 'h') hands++;
      await pg.waitForTimeout(25);
    }
    await openViews(pg);
    ok(log.refused.length === 0 && log.errors.length === 0, 'normal play under the policy: ' + log.refused.concat(log.errors).slice(0, 3));
    const r = await pg.evaluate(async () => {
      const d = document.createElement('div'); d.setAttribute('onclick', 'window.__xss=1'); document.body.appendChild(d); d.click();
      const i = document.createElement('img'); i.src = 'https://xss.invalid/pixel.png'; document.body.appendChild(i);
      let fetched = true; try { await fetch('https://xss.invalid/beacon'); } catch (e) { fetched = false; }
      await new Promise(r => setTimeout(r, 300));
      return { ran: !!window.__xss, fetched };
    });
    ok(!r.ran, 'policy: injected onclick ran');
    ok(!r.fetched && log.req.length === 0, 'policy: outside request allowed ' + log.req);
    ok(log.refused.length > 0, 'policy: browser reported the refusals');
    await ctx.close();
  }
  await b.close();
  done();
})();
function done() {
  console.log(`\n${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
