/* Content Security Policy for the single-file build.
   The page may run only its own inline scripts (listed by SHA-256 fingerprint), show only its own
   images, and fetch nothing at all. build.js calls addCsp() after every build; test-security.js
   calls checkCsp() to make sure the fingerprints still match the scripts. */
const crypto = require('crypto');

const SCRIPT_RE = /<script>([\s\S]*?)<\/script>/g;
const POLICY = hashes => [
  "default-src 'none'",
  `script-src ${hashes.map(h => `'sha256-${h}'`).join(' ')}`,
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'none'",
  "connect-src 'none'",
  "media-src 'none'",
  "manifest-src 'none'",
  "frame-src 'none'",
  "worker-src blob:", // only workers the page builds from its own scripts (Pro's thinking)
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function scriptHashes(html) {
  if (/<script\s[^>]*>/i.test(html)) throw new Error('only plain inline <script> blocks are allowed');
  return [...html.matchAll(SCRIPT_RE)].map(m => crypto.createHash('sha256').update(m[1], 'utf8').digest('base64'));
}
function addCsp(html) {
  if (!html.includes('<!--CSP-->')) throw new Error('missing <!--CSP--> placeholder');
  const hashes = [...new Set(scriptHashes(html))];
  return html.replace('<!--CSP-->', () => `<meta http-equiv="Content-Security-Policy" content="${POLICY(hashes)}">`);
}
// Returns a list of problems (empty when the policy matches the page's scripts exactly).
function checkCsp(html) {
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/);
  if (!m) return ['no policy'];
  const listed = new Set([...m[1].matchAll(/'sha256-([A-Za-z0-9+/=]+)'/g)].map(x => x[1]));
  const actual = new Set(scriptHashes(html));
  const out = [];
  for (const h of actual) if (!listed.has(h)) out.push('script not in policy: ' + h);
  for (const h of listed) if (!actual.has(h)) out.push('policy lists a script that is not on the page: ' + h);
  if (/script-src[^;]*'unsafe-(inline|eval)'/.test(m[1])) out.push('unsafe script-src');
  if (/\son[a-z]+\s*=/i.test(html.replace(SCRIPT_RE, ''))) out.push('inline on…= handler in the markup');
  return out;
}
module.exports = { addCsp, checkCsp, scriptHashes, POLICY };
