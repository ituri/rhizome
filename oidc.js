/* Sign-in through an external OpenID Connect provider (e.g. Pocket ID), next to the password.
   Zero-dependency: discovery, authorization code + PKCE (S256), the token exchange and an
   ID-token check (signature against the provider's JWKS, iss, aud, exp, nonce).

     GET    /api/oidc/login            start a sign-in (web); ?app=<S256 challenge> for the iOS app
     GET    /api/oidc/link             start linking the provider account to the signed-in user
     GET    /api/oidc/callback         the provider's redirect back (registered in the provider)
     POST   /api/oidc/exchange         iOS: { code, verifier } → a session cookie
     DELETE /api/oidc/link             unlink the provider account from the signed-in user

   No accounts are created here: a provider identity (issuer + sub) signs in only to the Rhizome
   user it was linked to, from settings (or by an admin). The flow is bound to the browser with a
   short-lived cookie, so a callback URL handed to someone else does nothing.

   The iOS app opens /api/oidc/login?app=<challenge> in an ASWebAuthenticationSession. After the
   provider, the callback redirects to rhizome://oidc?code=… — a single-use code that the app
   trades, together with the verifier only it knows, for a normal session. Another app that
   registered the same URL scheme gets the code but cannot redeem it. */
'use strict';

const crypto = require('crypto');

const FLOW_TTL = 10 * 60e3;   // provider round trip
const APP_CODE_TTL = 2 * 60e3; // rhizome:// hand-off to the app
const APP_REDIRECT = 'rhizome://oidc';
const FLOW_COOKIE = 'rz_oidc';

const b64url = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256 = s => crypto.createHash('sha256').update(s).digest();

function createOidc({ issuer, clientId, clientSecret, name, accounts }) {
  if (!issuer || !clientId) return null;
  issuer = issuer.replace(/\/+$/, '');
  const label = name || 'SSO';
  const flows = new Map();    // state → { verifier, nonce, mode, userId, appChallenge, redirectUri, exp }
  const appCodes = new Map(); // code → { userId, challenge, exp }
  let meta = null, metaAt = 0, jwks = null, jwksAt = 0;

  const sweep = () => {
    const t = Date.now();
    for (const [k, v] of flows) if (v.exp < t) flows.delete(k);
    for (const [k, v] of appCodes) if (v.exp < t) appCodes.delete(k);
  };

  async function discover() {
    if (meta && Date.now() - metaAt < 3600e3) return meta;
    const r = await fetch(issuer + '/.well-known/openid-configuration');
    if (!r.ok) throw new Error('discovery failed: ' + r.status);
    meta = await r.json(); metaAt = Date.now();
    return meta;
  }
  async function keys(force) {
    if (jwks && !force && Date.now() - jwksAt < 3600e3) return jwks;
    const m = await discover();
    const r = await fetch(m.jwks_uri);
    if (!r.ok) throw new Error('jwks failed: ' + r.status);
    jwks = (await r.json()).keys || []; jwksAt = Date.now();
    return jwks;
  }

  // verify an ID token's signature and claims; returns the claims or throws
  async function verifyIdToken(token, nonce) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) throw new Error('malformed id_token');
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    const alg = header.alg;
    const algs = { RS256: ['sha256', {}], RS384: ['sha384', {}], RS512: ['sha512', {}],
      PS256: ['sha256', { padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }],
      ES256: ['sha256', { dsaEncoding: 'ieee-p1363' }], ES384: ['sha384', { dsaEncoding: 'ieee-p1363' }] };
    if (!algs[alg]) throw new Error('unsupported id_token alg ' + alg);
    let jwk = (await keys()).find(k => !header.kid || k.kid === header.kid);
    if (!jwk) jwk = (await keys(true)).find(k => !header.kid || k.kid === header.kid); // key rotation
    if (!jwk) throw new Error('no matching signing key');
    const [hash, opts] = algs[alg];
    const ok = crypto.verify(hash, Buffer.from(parts[0] + '.' + parts[1]),
      { key: crypto.createPublicKey({ key: jwk, format: 'jwk' }), ...opts }, Buffer.from(parts[2], 'base64url'));
    if (!ok) throw new Error('bad id_token signature');
    const now = Date.now() / 1000;
    if (claims.iss !== (meta.issuer || issuer)) throw new Error('wrong issuer');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(clientId)) throw new Error('wrong audience');
    if (!(claims.exp > now - 60)) throw new Error('id_token expired');
    if (claims.nonce !== nonce) throw new Error('nonce mismatch');
    if (!claims.sub) throw new Error('no subject');
    return claims;
  }

  const providerKey = () => issuer; // identities are stored under the configured issuer

  // build the provider's authorization URL for a new flow and remember the flow
  async function begin(origin, flow) {
    sweep();
    const m = await discover();
    const state = b64url(crypto.randomBytes(24));
    const verifier = b64url(crypto.randomBytes(32));
    const nonce = b64url(crypto.randomBytes(16));
    const redirectUri = origin + '/api/oidc/callback';
    flows.set(state, { ...flow, verifier, nonce, redirectUri, exp: Date.now() + FLOW_TTL });
    const u = new URL(m.authorization_endpoint);
    u.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirectUri,
      scope: 'openid profile email', state, nonce,
      code_challenge: b64url(sha256(verifier)), code_challenge_method: 'S256',
    }).toString();
    return { url: u.toString(), state };
  }

  // the provider's redirect: trade the code, check the token, return { flow, claims }
  async function finish(query) {
    sweep();
    const flow = flows.get(query.get('state') || '');
    if (!flow) throw Object.assign(new Error('expired'), { code: 'expired' });
    flows.delete(query.get('state'));
    if (query.get('error')) throw Object.assign(new Error(query.get('error')), { code: 'denied', flow });
    const m = await discover();
    const iss = query.get('iss');
    if (iss && iss !== (m.issuer || issuer)) throw Object.assign(new Error('wrong issuer'), { code: 'failed', flow });
    const body = new URLSearchParams({
      grant_type: 'authorization_code', code: query.get('code') || '',
      redirect_uri: flow.redirectUri, code_verifier: flow.verifier, client_id: clientId,
    });
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
    if (clientSecret) headers.Authorization = 'Basic ' + Buffer.from(encodeURIComponent(clientId) + ':' + encodeURIComponent(clientSecret)).toString('base64');
    const r = await fetch(m.token_endpoint, { method: 'POST', headers, body });
    const tok = await r.json().catch(() => ({}));
    if (!r.ok || !tok.id_token) throw Object.assign(new Error('token exchange failed: ' + (tok.error || r.status)), { code: 'failed', flow });
    let claims;
    try { claims = await verifyIdToken(tok.id_token, flow.nonce); }
    catch (e) { throw Object.assign(e, { code: 'failed', flow }); }
    return { flow, claims };
  }

  const cookieOf = (req) => {
    for (const part of (req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === FLOW_COOKIE) return part.slice(i + 1).trim();
    }
    return '';
  };
  const flowCookie = (state, secure) => `${FLOW_COOKIE}=${state}; HttpOnly; SameSite=Lax; Path=/api/oidc; Max-Age=${FLOW_TTL / 1000}${secure ? '; Secure' : ''}`;
  const clearFlowCookie = `${FLOW_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/oidc; Max-Age=0`;

  /* Route one request; returns true when handled. `ctx` carries the server's helpers. */
  async function handle(req, res, url, ctx) {
    const { send, currentUser, origin, secure, signIn, ip } = ctx;
    const u = new URL(url, 'http://x');
    const p = u.pathname;
    if (!p.startsWith('/api/oidc/')) return false;
    const redirect = (to, extra = {}) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', ...extra }); res.end(); return true; };

    if (p === '/api/oidc/login' && req.method === 'GET') {
      const app = u.searchParams.get('app');
      if (app && !/^[A-Za-z0-9_-]{43}$/.test(app)) return send(res, 400, { error: 'app challenge must be a base64url SHA-256' }), true;
      const { url: to, state } = await begin(origin, app ? { mode: 'app', appChallenge: app } : { mode: 'login' });
      return redirect(to, { 'Set-Cookie': flowCookie(state, secure) });
    }
    if (p === '/api/oidc/link' && req.method === 'GET') {
      const me = currentUser(req);
      if (!me) return redirect('/?oidc_error=signin');
      const { url: to, state } = await begin(origin, { mode: 'link', userId: me.id });
      return redirect(to, { 'Set-Cookie': flowCookie(state, secure) });
    }
    if (p === '/api/oidc/link' && req.method === 'DELETE') {
      const me = currentUser(req);
      if (!me) return send(res, 401, { error: 'not signed in' }), true;
      accounts.unlinkIdentity(me.id, providerKey());
      return send(res, 200, { ok: true }), true;
    }
    if (p === '/api/oidc/callback' && req.method === 'GET') {
      const state = u.searchParams.get('state') || '';
      const peek = flows.get(state);
      const fail = (codeName, flow) => (flow && flow.mode === 'app')
        ? redirect(APP_REDIRECT + '?error=' + codeName, { 'Set-Cookie': clearFlowCookie })
        : redirect('/?oidc_error=' + codeName, { 'Set-Cookie': clearFlowCookie });
      // bound to the browser that started it (a forwarded callback URL does nothing)
      if (!peek || cookieOf(req) !== state) { flows.delete(state); return fail('expired', peek); }
      let r;
      try { r = await finish(u.searchParams); }
      catch (e) { console.error('oidc:', e.message); return fail(e.code || 'failed', e.flow || peek); }
      const { flow, claims } = r;
      const key = providerKey();
      if (flow.mode === 'link') {
        const other = accounts.userByIdentity(key, claims.sub);
        if (other && other.id !== flow.userId) return fail('taken', flow);
        accounts.linkIdentity(flow.userId, key, claims.sub, claims.preferred_username || claims.email || '');
        return redirect('/?oidc=linked', { 'Set-Cookie': clearFlowCookie });
      }
      const user = accounts.userByIdentity(key, claims.sub);
      if (!user) { accounts.recordLoginEvent(claims.preferred_username ? label + ':' + claims.preferred_username : label, ip, false); return fail('unlinked', flow); }
      if (accounts.lockedNow(user)) { accounts.recordLoginEvent(user.username, ip, false); return fail('locked', flow); }
      accounts.recordLoginEvent(user.username, ip, true);
      if (flow.mode === 'app') {
        const code = b64url(crypto.randomBytes(24));
        appCodes.set(code, { userId: user.id, challenge: flow.appChallenge, exp: Date.now() + APP_CODE_TTL });
        return redirect(APP_REDIRECT + '?code=' + code, { 'Set-Cookie': clearFlowCookie });
      }
      const cookie = signIn(user);
      return redirect('/', { 'Set-Cookie': [cookie, clearFlowCookie] });
    }
    if (p === '/api/oidc/exchange' && req.method === 'POST') {
      sweep();
      const body = await ctx.readJson(req);
      const entry = appCodes.get(String(body.code || ''));
      if (!entry) return send(res, 400, { error: 'sign-in expired, try again' }), true;
      appCodes.delete(String(body.code));
      const expect = Buffer.from(entry.challenge);
      const got = Buffer.from(b64url(sha256(String(body.verifier || ''))));
      if (expect.length !== got.length || !crypto.timingSafeEqual(expect, got)) return send(res, 400, { error: 'sign-in could not be verified' }), true;
      const user = accounts.userById(entry.userId);
      if (!user || accounts.lockedNow(user)) return send(res, 403, { error: 'account locked' }), true;
      const cookie = signIn(user);
      return send(res, 200, { user: { id: user.id, username: user.username } }, { 'Set-Cookie': cookie }), true;
    }
    return false;
  }

  return {
    name: label,
    handle,
    isLinked: userId => { const k = providerKey(); return accounts.identitiesOf(userId).some(i => i.provider === k); },
    _verifyIdToken: verifyIdToken, // tests
  };
}

module.exports = { createOidc };
