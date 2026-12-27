// POST /api/v1/ops: the delta-sync path for clients that hold only a key (the Obsidian sync
// plugin). Same semantics as /api/g/:g/ops — applied, idempotent by op.id, sanitized, read-only
// keys refused. Pure Node, own server on 3273.
const { spawn } = require('child_process');
const os = require('os'), fs = require('fs'), path = require('path');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-v1ops-')); const PORT = 3273; const base = `http://localhost:${PORT}`;
const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, DATA_DIR: DATA, PORT: String(PORT), HOST: '127.0.0.1', RHIZOME_AGENT_TOKEN: 'tok' }, stdio: ['ignore', 'ignore', 'inherit'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fail = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : 'FAIL  ') + m); if (!c) fail++; };
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer tok' };
const post = async ops => { const r = await fetch(base + '/api/v1/ops', { method: 'POST', headers: H, body: JSON.stringify({ ops, device: 'obs-test', deviceName: 'Obsidian' }) }); return { status: r.status, body: await r.json() }; };
const doc = async () => (await (await fetch(base + '/api/v1/doc', { headers: H })).json()).doc;
const hlc = n => `${String(Date.now() + n).padStart(13, '0')}:00000:obs-test`;

(async () => {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/v1/version', { headers: H }); break; } catch { /* not up yet */ } await sleep(200); }

  const ins = { id: 'o1', hlc: hlc(0), kind: 'insert', node: 'pg1', parent: 'root', ord: 0, data: { text: 'Aus Obsidian <script>x</script>', note: null, done: false, collapsed: false } };
  const kid = { id: 'o2', hlc: hlc(1), kind: 'insert', node: 'k1', parent: 'pg1', ord: 0, data: { text: 'Kind', note: null, done: false, collapsed: false } };
  const r = await post([ins, kid]);
  ok(r.status === 200 && r.body.applied === 2, `insert über /api/v1/ops angewandt (${JSON.stringify(r.body)})`);
  let d = await doc();
  ok(d.nodes.pg1 && d.nodes.root.children.includes('pg1') && d.nodes.pg1.children[0] === 'k1', 'Seite und Kind stehen im Dokument');
  ok(!d.nodes.pg1.text.includes('<script'), 'der Text wurde serverseitig bereinigt');

  const again = await post([ins, kid]);
  ok(again.body.applied === 0, 'ein zweites Senden derselben Ops ändert nichts (idempotent)');

  await post([{ id: 'o3', hlc: hlc(2), kind: 'update', node: 'k1', patch: { text: 'Kind, geändert', done: true } }]);
  await post([{ id: 'o4', hlc: hlc(3), kind: 'delete', node: 'pg1', ts: Date.now() }]);
  d = await doc();
  ok(!d.nodes.pg1 && !d.nodes.k1, 'update und delete greifen');
  ok((d.trash || []).some(t => t.root === 'pg1' && t.nodes.k1 && t.nodes.k1.text === 'Kind, geändert'), 'die gelöschte Seite liegt im Papierkorb, mit der Änderung');

  const bad = await fetch(base + '/api/v1/ops', { method: 'POST', headers: H, body: '{}' });
  ok(bad.status === 400, 'ohne ops-Array: 400');

  srv.kill();
  console.log(fail ? `\n${fail} FAILED` : '\nall passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
