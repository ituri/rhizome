/* Template variables (<%DATE%>, <%DATE:+1%>, <%TIME%>, <%INPUT:…%>, <%CURSOR%>): expanded when a
   day is seeded from the #daily-template (web and server) and when a #template is inserted.
   Self-contained: boots its own open-mode server with an agent token. */
'use strict';
const { spawn } = require('child_process');
const os = require('os'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME || process.env.CHROMIUM || '/usr/bin/chromium';
const PORT = 3248, base = `http://localhost:${PORT}`, AGENT = 'tv-agent';
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-tv-'));
let fl = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : 'FAIL  ') + m); if (!c) fl++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn('node', [path.join(__dirname, '..', 'server.js')],
  { env: { ...process.env, DATA_DIR: DATA, PORT: String(PORT), HOST: '127.0.0.1', RHIZOME_AGENT_TOKEN: AGENT }, stdio: ['ignore', 'ignore', 'inherit'] });
const plain = h => (h || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

(async () => {
  for (let i = 0; i < 50; i++) { try { const r = await fetch(base + '/api/me'); if (r.status) break; } catch { /* boot */ } await sleep(200); }
  const doc = { root: 'root', nodes: {
    root: { id: 'root', text: '', children: ['tpl', 'mtg'] },
    tpl: { id: 'tpl', text: 'Daily <span class="tag" data-tag="#daily-template">#daily-template</span>', children: ['log', 'tom'] },
    log: { id: 'log', text: '<span class="tag" data-tag="#Log">#Log</span>', children: ['t'] },
    t: { id: 't', text: '&lt;%TIME%&gt; &lt;%CURSOR%&gt;', children: [] },
    tom: { id: 'tom', text: 'Morgen: &lt;%DATE:+1%&gt; · heute &lt;%DATE%&gt;', children: [] },
    mtg: { id: 'mtg', text: 'Meeting <span class="tag" data-tag="#template">#template</span>', children: ['m1', 'm2'] },
    m1: { id: 'm1', text: 'Mit &lt;%INPUT:Mit wem?%&gt; am &lt;%DATE%&gt;', children: [] },
    m2: { id: 'm2', text: 'Notizen: &lt;%CURSOR%&gt; (&lt;%INPUT:Mit wem?%&gt;)', children: [] },
  } };
  await fetch(base + '/api/g/default/doc', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc }) });

  /* ---- server: capture seeds today ---- */
  await fetch(base + '/api/v1/capture', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + AGENT }, body: JSON.stringify({ text: 'x' }) });
  const d1 = (await (await fetch(base + '/api/g/default/doc')).json()).doc;
  const today = Object.values(d1.nodes).find(n => n.cal === 'day');
  const texts = []; const walk = id => { for (const c of d1.nodes[id].children || []) { texts.push(d1.nodes[c].text); walk(c); } }; walk(today.id);
  const time = texts.find(t => /^\d\d:\d\d\s*$/.test(plain(t)));
  ok(!!time, `Server: <%TIME%> wird zur Uhrzeit, <%CURSOR%> verschwindet (${JSON.stringify(texts.map(plain))})`);
  const tomS = texts.find(t => plain(t).startsWith('Morgen:'));
  ok(tomS && !tomS.includes('<time') && /^Morgen: [A-Z][a-z]+ \d+\w\w, \d{4} · /.test(tomS) && tomS.includes(`href="#/n/${today.id}"`), `Server: morgen (noch kein Tag) als Text, heute als Link (${tomS})`);
  ok(Object.values(d1.nodes).filter(n => n.cal === 'day').length === 1, 'Server: kein Folgetag angelegt');
  ok(d1.nodes.t.text.includes('%TIME%'), 'die Vorlage selbst bleibt unverändert');

  /* ---- web ---- */
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, defaultViewport: { width: 1300, height: 900 } });
  const page = await browser.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR:', e.message); fl++; });
  await page.goto(base + '/#/outline', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.tree .item .content'); await sleep(400);
  const web = await page.evaluate(async () => {
    window.gotoDate('2027-03-10');
    await new Promise(r => setTimeout(r, 300));
    const day = Object.keys(doc.nodes).find(id => doc.nodes[id].cal === 'day' && doc.nodes[id].cd === '2027-03-10');
    const all = []; const w = id => { for (const c of doc.nodes[id].children) { all.push({ id: c, text: doc.nodes[c].text }); w(c); } }; w(day);
    const days = Object.values(doc.nodes).filter(n => n.cal === 'day').map(n => n.cd);
    const act = document.activeElement?.closest?.('.item')?.dataset.id || null;
    return { all, days, act };
  });
  const timeW = web.all.find(x => /^\d\d:\d\d\s*$/.test(plain(x.text)));
  ok(!!timeW, `Web: <%TIME%> im neuen Tag (${JSON.stringify(web.all.map(x => plain(x.text)))})`);
  ok(timeW && web.act === timeW.id, `Web: der Cursor steht in der Zeile mit <%CURSOR%> (${web.act})`);
  const tomW = web.all.find(x => plain(x.text).startsWith('Morgen:'));
  ok(tomW && plain(tomW.text).includes('March 11th, 2027') && plain(tomW.text).includes('March 10th, 2027'), `Web: <%DATE:+1%> rechnet vom Tag aus, nicht von heute (${tomW && plain(tomW.text)})`);
  ok(!web.days.includes('2027-03-11') && !web.days.includes('2026-12-31'), `Web: beim Anlegen entsteht kein Folgetag, auch nicht beim nächsten Laden (${JSON.stringify(web.days)})`);

  const ins = await page.evaluate(async () => {
    let asked = 0;
    window.prompt = q => { asked++; return q === 'Mit wem?' ? 'Anna' : '?'; };
    const host = Object.keys(doc.nodes).find(id => doc.nodes[id].cal === 'day' && doc.nodes[id].cd === '2027-03-10');
    const first = doc.nodes[host].children[0];
    insertTemplate('mtg', { id: first, field: 'text' });
    await new Promise(r => setTimeout(r, 200));
    const copy = Object.keys(doc.nodes).find(id => id !== 'mtg' && /^Meeting/.test(plainOf(doc.nodes[id].text)));
    const kids = doc.nodes[copy].children.map(c => ({ id: c, text: doc.nodes[c].text }));
    const sel = getSelection();
    const act = document.activeElement?.closest?.('.item')?.dataset.id || null;
    const caretText = sel.anchorNode ? sel.anchorNode.textContent.slice(0, sel.anchorOffset) : '';
    return { kids, asked, act, caretText };
  });
  ok(ins.asked === 1, `Einfügen: dieselbe <%INPUT%>-Frage wird nur einmal gestellt (${ins.asked})`);
  ok(ins.kids.length === 2 && plain(ins.kids[0].text).startsWith('Mit Anna am ') && /December|January|February|March|April|May|June|July|August|September|October|November/.test(plain(ins.kids[0].text)), `Einfügen: <%INPUT%> und <%DATE%> (heute) ersetzt (${ins.kids.map(k => plain(k.text))})`);
  ok(ins.kids[1] && plain(ins.kids[1].text) === 'Notizen:  (Anna)' && ins.act === ins.kids[1].id && ins.caretText.endsWith('Notizen: '), `Einfügen: Cursor an der Stelle von <%CURSOR%> (${ins.act}, "${ins.caretText}")`);

  await browser.close(); srv.kill();
  console.log(fl ? `\n${fl} FAILED` : '\nall passed'); process.exit(fl ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
