// Nach dem Bestätigen eines [[…]]-Vorschlags (Tab/Enter) muss der Cursor HINTER dem
// fertigen Link stehen — hinter "]]" und dem Leerzeichen —, nicht zwischen dem letzten
// Buchstaben und den schließenden Klammern (die Reveal-Quelle ist 4 Zeichen länger als
// der eingefügte Anker, der Caret wandert sonst mitten in den Link).
const { spawn } = require('child_process');
const os = require('os'), fs = require('fs'), path = require('path');
const puppeteer = require('/home/phil/dev/rhizome/tests/node_modules/puppeteer-core');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-lcaret-')); const PORT = 3287; const base = `http://localhost:${PORT}`;
const srv = spawn('node', ['/home/phil/dev/rhizome/server.js'], { env: { ...process.env, DATA_DIR: DATA, PORT: String(PORT), HOST: '127.0.0.1', RHIZOME_ADMIN_PASSWORD: 'adminpw', RHIZOME_INVITE_CODE: 'x' }, stdio: ['ignore', 'ignore', 'inherit'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fail = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : 'FAIL  ') + m); if (!c) fail++; };
const cookieFrom = sc => { const m = (sc || '').match(/rz_session=([^;]+)/); return m ? 'rz_session=' + m[1] : ''; };
(async () => {
  for (let i = 0; i < 50; i++) { try { const r = await fetch(base + '/api/me'); if (r.status) break; } catch {} await sleep(200); }
  const ck = cookieFrom((await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'phil', password: 'adminpw' }) })).headers.get('set-cookie'));
  const me = await (await fetch(base + '/api/me', { headers: { Cookie: ck } })).json(); const gid = me.graphs[0].id;
  const doc = { root: 'root', nodes: {
    root: { id: 'root', text: '', children: ['pg', 'foo'] },
    pg: { id: 'pg', text: 'Page', children: ['n1'] },
    foo: { id: 'foo', text: 'Foobar', children: [] },
    n1: { id: 'n1', text: '', children: [] },
  } };
  await fetch(`${base}/api/g/${gid}/doc`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ck }, body: JSON.stringify({ doc }) });
  const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  const p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.setCookie({ name: 'rz_session', value: ck.split('=')[1], domain: 'localhost', path: '/' });
  await p.goto(base + '/#/n/pg', { waitUntil: 'domcontentloaded' }); await sleep(1500);

  const line = () => p.evaluate(() => (document.querySelector('.item[data-id="n1"] .content') || {}).textContent || '');
  const clear = async () => {
    await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control');
    await p.keyboard.press('Backspace'); await sleep(300);
  };

  const content = await p.$('.item[data-id="n1"] .content');
  ok(content !== null, 'editierbares Bullet gefunden');
  await content.click(); await sleep(200);

  // bestehende Seite: Tab bestätigt den Vorschlag, danach getippter Text landet dahinter
  await p.keyboard.type('x [[Foob', { delay: 20 }); await sleep(500);
  ok((await p.evaluate(() => document.querySelectorAll('.pop-item').length)) > 0, 'Link-Vorschläge offen');
  await p.keyboard.press('Tab'); await sleep(900);
  const caret = await p.evaluate(() => {
    const el = document.querySelector('.item[data-id="n1"] .content');
    const sel = getSelection();
    if (!sel.rangeCount || !el.contains(sel.anchorNode)) return { off: -1, len: (el.textContent || '').length };
    const r = document.createRange(); r.selectNodeContents(el);
    r.setEnd(sel.getRangeAt(0).endContainer, sel.getRangeAt(0).endOffset);
    return { off: r.toString().length, len: (el.textContent || '').length };
  });
  ok(caret.off === caret.len, `Caret steht am Zeilenende (${caret.off} von ${caret.len})`);
  await p.keyboard.type('ZZ'); await sleep(400);
  ok((await line()) === 'x [[Foobar]] ZZ', `Cursor steht hinter dem Link ("${await line()}")`);

  // #[[…]]-Tag: die Quelle ist "#Foobar", der Caret gehört ebenfalls ans Ende
  await clear();
  await p.keyboard.type('a #[[Foob', { delay: 20 }); await sleep(500);
  await p.keyboard.press('Tab'); await sleep(900);
  await p.keyboard.type('ZZ'); await sleep(400);
  ok((await line()) === 'a #Foobar ZZ', `Cursor hinter dem Tag ("${await line()}")`);

  // neu angelegte Seite: dieselbe Regel, obwohl die Seite dabei entsteht + neu gerendert wird
  await clear();
  await p.keyboard.type('b [[Ganz Neue Seite', { delay: 20 }); await sleep(600);
  await p.keyboard.press('Tab'); await sleep(1200);
  await p.keyboard.type('QQ'); await sleep(400);
  ok((await line()) === 'b [[Ganz Neue Seite]] QQ', `Cursor hinter dem neu erzeugten Link ("${await line()}")`);

  console.log('PAGE ERRORS: ' + (errs.length ? errs.join(' | ') : 'keine'));
  if (errs.length) fail++;
  await b.close(); srv.kill();
  console.log(fail ? `\n${fail} Fehler` : '\nCaret landet nach jedem [[Link]] am Ende');
  process.exit(fail ? 1 : 0);
})();
