// [[wiki links]] written through the REST API / MCP must become real links AT THE WRITE, not
// only when some browser next reloads (the client migrates literal [[…]] once, at page load —
// so an agent-written link stayed dead text in every open tab). Pure Node, own server on 3272.
const { spawn } = require('child_process');
const os = require('os'), fs = require('fs'), path = require('path');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-wiki-')); const PORT = 3272; const base = `http://localhost:${PORT}`;
const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, DATA_DIR: DATA, PORT: String(PORT), HOST: '127.0.0.1', RHIZOME_AGENT_TOKEN: 'tok' }, stdio: ['ignore', 'ignore', 'inherit'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fail = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : 'FAIL  ') + m); if (!c) fail++; };
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer tok' };

const api = async (path_, init = {}) => (await fetch(base + path_, { ...init, headers: H })).json();
const mcp = async (name, args) => {
  const r = await (await fetch(base + '/mcp', { method: 'POST', headers: { ...H, Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json();
  return JSON.parse(r.result.content[0].text);
};
const href = html => (String(html).match(/href="#\/n\/([A-Za-z0-9]+)"/) || [])[1];

(async () => {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/v1/version', { headers: H }); break; } catch { /* not up yet */ } await sleep(200); }

  // REST create: the link resolves and its page is materialised
  const a = await api('/api/v1/nodes', { method: 'POST', body: JSON.stringify({ text: 'Ziel: selfhosted auf [[Forgejo]] hier', format: 'h2' }) });
  ok(/<a href="#\/n\/[A-Za-z0-9]+" rel="noopener">Forgejo<\/a>/.test(a.text), `REST create: [[Forgejo]] wurde ein Link (${a.text})`);
  const forgejo = href(a.text);
  const pages = (await api('/api/v1/nodes/root/children')).children;
  ok(pages.some(p => p.id === forgejo && p.plain === 'Forgejo'), 'die Seite "Forgejo" liegt als Top-Level-Seite vor');

  // a heading is no different from a bullet — the format never entered into it
  const b = await mcp('create_node', { text: 'Bullet auf [[Forgejo]] hier' });
  ok(href(b.text) === forgejo, 'MCP create_node: dieselbe Seite wird wiederverwendet, nicht doppelt angelegt');
  ok(a.format === 'h2' && (b.format || 'bullet') === 'bullet', 'Überschrift und Bullet verlinken gleichermaßen');

  // alias, tag sigil and case-insensitive matching
  const c = await mcp('create_node', { text: 'Alias [[Forgejo|die Forge]], Tag #[[Oracle Server]], Fall [[FORGEJO]]' });
  ok(/rel="noopener">die Forge<\/a>/.test(c.text), 'Alias [[Ziel|Text]] behält seinen Anzeigetext');
  ok(/class="tag" data-tag="#Oracle Server">#Oracle Server<\/a>/.test(c.text), '#[[…]] wird eine Tag-Pille');
  ok((c.text.match(new RegExp(forgejo, 'g')) || []).length === 2, '[[FORGEJO]] trifft die vorhandene Seite (case-insensitiv)');

  // update_node resolves too
  const d = await mcp('update_node', { id: b.id, text: 'Jetzt [[Forgejo]] und [[Caddy]]' });
  ok(href(d.text) === forgejo && /Caddy<\/a>/.test(d.text), 'update_node löst neue Links auf');

  // a date links to its journal day, never to a second top-level page
  const e = await mcp('create_node', { text: 'Siehe [[August 26th, 2026]]' });
  const day = await api('/api/v1/nodes/' + href(e.text));
  ok(day.plain === 'August 26th, 2026', 'ein Datum verlinkt auf seinen Kalendertag');
  const roots = (await api('/api/v1/nodes/root/children')).children;
  ok(!roots.some(p => p.plain === 'August 26th, 2026'), 'und legt keine zweite Top-Level-Seite an');

  // hands off existing links and code spans
  const f = await mcp('create_node', { text: 'Code <code>[[nicht]]</code> und <a href="#/n/root">[[schon]]</a>' });
  ok(f.text.includes('<code>[[nicht]]</code>') && f.text.includes('>[[schon]]</a>'), 'in <code> und in vorhandenen Links wird nichts angefasst');

  // a rejected create must not leave the page it would have linked behind
  const before = (await api('/api/v1/nodes/root/children')).children.length;
  const dup = await (await fetch(base + '/mcp', { method: 'POST', headers: { ...H, Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'create_node', arguments: { text: 'Forgejo', parent: 'root' } } }) })).json();
  ok(dup.result.isError, 'eine doppelte Seite wird weiterhin abgelehnt');
  ok((await api('/api/v1/nodes/root/children')).children.length === before, 'der abgelehnte Aufruf hinterlässt keine halb angelegte Seite');

  // capture lands in today's journal — links included
  await mcp('capture', { text: 'Notiz zu [[Forgejo]]' });
  const today = await api('/api/v1/journal/today?depth=3');
  const flat = JSON.stringify(today);
  ok(flat.includes(`href=\\"#/n/${forgejo}\\"`), 'Capture-Text wird ebenfalls verlinkt');

  srv.kill();
  fs.rmSync(DATA, { recursive: true, force: true });
  console.log(fail ? `\n${fail} WIKILINK-API TESTS FAILING` : '\nWIKILINK-API TESTS PASSED');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
