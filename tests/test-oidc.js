// Sign-in through an external OIDC provider (Pocket ID & co.): a fake provider on 3275 with its
// own RSA key, Rhizome on 3274. Covers: no auto-created accounts, linking from a session, web
// sign-in, the browser binding, the iOS hand-off (rhizome://oidc + verifier) and a forged token.
const { spawn } = require('child_process');
const http = require('http'), crypto = require('crypto');
const os = require('os'), fs = require('fs'), path = require('path');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-oidc-'));
const PORT = 3274, IDP = 3275, base = `http://localhost:${PORT}`, iss = `http://localhost:${IDP}`;
let fail = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : 'FAIL  ') + m); if (!c) fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64u = b => Buffer.from(b).toString('base64url');

/* ---- fake provider ---- */
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const rogue = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const codes = new Map(); let signWith = privateKey; let sub = 'sub-phil';
const idp = http.createServer(async (req, res) => {
  const u = new URL(req.url, iss);
  const json = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname === '/.well-known/openid-configuration') return json({ issuer: iss, authorization_endpoint: iss + '/authorize', token_endpoint: iss + '/token', jwks_uri: iss + '/jwks' });
  if (u.pathname === '/jwks') return json({ keys: [jwk] });
  if (u.pathname === '/authorize') { // signs the user in at once and sends them back
    const p = u.searchParams; const code = b64u(crypto.randomBytes(9));
    codes.set(code, { nonce: p.get('nonce'), challenge: p.get('code_challenge'), redirect: p.get('redirect_uri'), client: p.get('client_id') });
    res.writeHead(302, { Location: `${p.get('redirect_uri')}?code=${code}&state=${p.get('state')}&iss=${encodeURIComponent(iss)}` }); return res.end();
  }
  if (u.pathname === '/token') {
    let body = ''; for await (const c of req) body += c; const p = new URLSearchParams(body);
    const auth = Buffer.from(String(req.headers.authorization || '').replace('Basic ', ''), 'base64').toString();
    const c = codes.get(p.get('code')); codes.delete(p.get('code'));
    if (!c || auth !== 'rhizome:geheim' || c.redirect !== p.get('redirect_uri')
      || b64u(crypto.createHash('sha256').update(p.get('code_verifier') || '').digest()) !== c.challenge) return json({ error: 'invalid_grant' }, 400);
    const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
    const now = Math.floor(Date.now() / 1000);
    const cl = b64u(JSON.stringify({ iss, sub, aud: 'rhizome', exp: now + 300, iat: now, nonce: c.nonce, preferred_username: 'phil' }));
    const sig = crypto.sign('sha256', Buffer.from(h + '.' + cl), signWith);
    return json({ access_token: 'x', token_type: 'Bearer', id_token: `${h}.${cl}.${b64u(sig)}` });
  }
  res.writeHead(404); res.end();
}).listen(IDP);

const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, DATA_DIR: DATA, PORT: String(PORT), HOST: '127.0.0.1',
  RHIZOME_ADMIN_USER: 'phil', RHIZOME_ADMIN_PASSWORD: 'passwort1', RHIZOME_OIDC_ISSUER: iss, RHIZOME_OIDC_CLIENT_ID: 'rhizome', RHIZOME_OIDC_CLIENT_SECRET: 'geheim', RHIZOME_OIDC_NAME: 'Pocket ID' }, stdio: ['ignore', 'ignore', 'inherit'] });

/* a tiny cookie jar per "browser" */
const jar = () => { const c = {}; return { c, h: () => Object.entries(c).map(([k, v]) => k + '=' + v).join('; '),
  take: r => { for (const s of r.headers.getSetCookie()) { const [kv] = s.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v) c[k] = v; else delete c[k]; } } }; };
const go = async (j, url, opts = {}) => { const r = await fetch(url.startsWith('http') ? url : base + url, { ...opts, redirect: 'manual', headers: { ...(opts.headers || {}), Cookie: j.h() } }); j.take(r); return r; };
// walk a sign-in from its start URL to the redirect that ends it (back at Rhizome or rhizome://)
async function flow(j, start, { dropFlowCookie = false } = {}) {
  let r = await go(j, start); const toIdp = r.headers.get('location');
  if (!toIdp || !toIdp.startsWith(iss)) return r.headers.get('location');
  r = await go(j, toIdp); const cb = r.headers.get('location');
  if (dropFlowCookie) delete j.c.rz_oidc;
  r = await go(j, cb); return r.headers.get('location');
}
const me = async j => (await (await go(j, '/api/me')).json());

(async () => {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/auth'); break; } catch { /* not up */ } await sleep(200); }
  const auth = await (await fetch(base + '/api/auth')).json();
  ok(auth.oidc && auth.oidc.name === 'Pocket ID', '/api/auth bietet die Anmeldung über Pocket ID an');

  const a = jar();
  ok(await flow(a, '/api/oidc/login') === '/?oidc_error=unlinked', 'nicht verknüpftes Pocket-ID-Konto: kein Login, kein neues Konto');
  ok(!(await me(a)).user, '… und keine Sitzung');

  const r = await go(a, '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'phil', password: 'passwort1' }) });
  ok(r.ok, 'Passwort-Login funktioniert weiterhin');
  ok((await me(a)).oidc.linked === false, 'vor dem Verknüpfen: linked=false');
  ok(await flow(a, '/api/oidc/link') === '/?oidc=linked', 'Verknüpfen aus der Sitzung heraus');
  ok((await me(a)).oidc.linked === true, 'danach: linked=true');

  const b = jar();
  const to = await flow(b, '/api/oidc/login');
  ok(to === '/' && b.c.rz_session, 'Web-Login über Pocket ID setzt eine Sitzung');
  ok((await me(b)).user?.username === 'phil', '… als der verknüpfte Benutzer');

  const c = jar();
  ok(await flow(c, '/api/oidc/login', { dropFlowCookie: true }) === '/?oidc_error=expired', 'Callback ohne das Flow-Cookie des Browsers wird abgelehnt');
  ok(!c.c.rz_session, '… ohne Sitzung');

  // iOS hand-off
  const verifier = b64u(crypto.randomBytes(32)), challenge = b64u(crypto.createHash('sha256').update(verifier).digest());
  const d = jar();
  let back = await flow(d, '/api/oidc/login?app=' + challenge);
  ok(back.startsWith('rhizome://oidc?code='), 'App-Flow endet bei rhizome://oidc?code=…');
  ok(!d.c.rz_session, '… und setzt im Browser keine Sitzung');
  let code = new URL(back).searchParams.get('code');
  const post = (j, body) => go(j, '/api/oidc/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const app = jar();
  ok((await post(app, { code, verifier: 'falsch' })).status === 400, 'Code mit falschem Verifier: abgelehnt');
  ok((await post(app, { code, verifier })).status === 400, '… und danach verbraucht');
  back = await flow(d, '/api/oidc/login?app=' + challenge); code = new URL(back).searchParams.get('code');
  const ex = await post(app, { code, verifier });
  ok(ex.ok && app.c.rz_session && (await ex.json()).user.username === 'phil', 'Code + Verifier ergibt eine App-Sitzung');
  ok((await me(app)).user?.username === 'phil', '… die für die API gilt');
  ok((await (await go(jar(), '/api/oidc/login?app=kurz')).status) === 400, 'ungültige App-Challenge: 400');

  signWith = rogue;
  ok(await flow(jar(), '/api/oidc/login') === '/?oidc_error=failed', 'ID-Token mit fremder Signatur wird abgelehnt');
  signWith = privateKey;

  sub = 'sub-fremd';
  ok(await flow(a, '/api/oidc/link') === '/?oidc=linked', 'ein neues Verknüpfen ersetzt das alte Konto');
  sub = 'sub-phil';
  ok(await flow(jar(), '/api/oidc/login') === '/?oidc_error=unlinked', '… das alte Pocket-ID-Konto meldet nicht mehr an');
  ok((await go(a, '/api/oidc/link', { method: 'DELETE' })).ok && (await me(a)).oidc.linked === false, 'Lösen der Verknüpfung');

  srv.kill(); idp.close();
  console.log(fail ? `\n${fail} FAILED` : '\nall passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); idp.close(); process.exit(1); });
