// Read a report code from the game (Log → Copy a report code) and replay the hand move by move.
//   node report.js <code | file>          prints every move with the seat and the cards in hand
//   node report.js <code | file> --at N   also prints the full position before move N as JSON
const fs = require('fs'), zlib = require('zlib');
const E = require('./engine.js');
let code = process.argv[2] || '';
if (fs.existsSync(code)) code = fs.readFileSync(code, 'utf8');
code = code.trim();
const m0 = code.match(/^TAROKK1([JZ])\.([A-Za-z0-9+/=\s]+)$/);
if (!m0) { console.error('Not a Tarokk report code'); process.exit(1); }
let buf = Buffer.from(m0[2].replace(/\s/g, ''), 'base64');
if (m0[1] === 'Z') buf = zlib.inflateRawSync(buf, { maxOutputLength: 5e6 });
const rep = JSON.parse(buf.toString('utf8'));
// report codes come from players: rebuild the game through the same checks as saved games
const S = require('./store.js');
const m = S.rebuildMatch(rep.start, E);
if (!m) { console.error('The position in this code does not check out'); process.exit(1); }
const at = process.argv.indexOf('--at') > 0 ? +process.argv[process.argv.indexOf('--at') + 1] : -1;
console.log(`app ${rep.app}, hand ${m.handNo}, players ${m.names.join(', ')}, levels ${m.levels.join(', ')}`);
console.log('hands at the start:'); m.hand.hands.forEach((h, q) => console.log(`  ${q} ${m.names[q]}: ${h.join(' ')}`));
(rep.acts || []).slice(0, 500).forEach(([p, a], i) => {
  if (i === at) console.log('POSITION ' + JSON.stringify(m));
  const pd = E.pending(m);
  console.log(`${String(i).padStart(3)} ${pd.type.padEnd(8)} ${m.names[p]}: ${JSON.stringify(a)}`);
  try { E.act(m, p, a); } catch (e) { console.log('    (move refused: ' + e.message + ')'); }
});
