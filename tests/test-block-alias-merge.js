/* Block references with their own link text ([Text](((id)))), the reference count at a referenced
   block, and merging a page by renaming it onto an existing title. Own open-mode server. */
'use strict';
const { spawn } = require('child_process');
const os = require('os'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME || process.env.CHROMIUM || '/usr/bin/chromium';
const PORT = 3249, base = `http://localhost:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-bam-'));
let fl = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : 'FAIL  ') + m); if (!c) fl++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn('node', [path.join(__dirname, '..', 'server.js')],
  { env: { ...process.env, DATA_DIR: DATA, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: ['ignore', 'ignore', 'inherit'] });

(async () => {
  for (let i = 0; i < 50; i++) { try { const r = await fetch(base + '/api/me'); if (r.status) break; } catch { /* boot */ } await sleep(200); }
  const doc = { root: 'root', nodes: {
    root: { id: 'root', text: '', children: ['pz', 'pr', 'alt', 'ziel', 'pl'] },
    pz: { id: 'pz', text: 'Quelle', children: ['b1'] },
    b1: { id: 'b1', text: 'Der Zielblock', children: [] },
    pr: { id: 'pr', text: 'Verweise', children: ['r1', 'r2', 'r3'] },
    r1: { id: 'r1', text: 'Siehe <a href="#/n/b1" class="block-ref"></a>', children: [] },
    r2: { id: 'r2', text: 'Dort: <a href="#/n/b1" rel="noopener">mein Text</a>', children: [] },
    r3: { id: 'r3', text: '', children: [] },
    alt: { id: 'alt', text: 'Altseite', note: 'Notiz der alten Seite', children: ['a1'] },
    a1: { id: 'a1', text: 'Punkt aus Alt', children: [] },
    ziel: { id: 'ziel', text: 'Zielseite', children: ['z1'] },
    z1: { id: 'z1', text: 'Punkt aus Ziel', children: [] },
    pl: { id: 'pl', text: 'Linkseite', children: ['l1', 'l2'] },
    l1: { id: 'l1', text: 'Link auf <a href="#/n/alt" rel="noopener">Altseite</a>', children: [] },
    l2: { id: 'l2', text: '', mirror: 'alt', children: [] },
  } };
  await fetch(base + '/api/g/default/doc', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc }) });

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, defaultViewport: { width: 1300, height: 900 } });
  const page = await browser.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR:', e.message); fl++; });
  page.on('dialog', d => d.accept());
  await page.goto(base + '/#/n/pr', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.item[data-id="r2"] .content'); await sleep(300);

  ok(await page.$eval('.item[data-id="r2"] .content', el => el.textContent) === 'Dort: mein Text', 'Linktext statt des Zieltexts');
  ok(await page.evaluate(() => editSourceHtml(N('r2').text, 'bullet')) === 'Dort: [mein Text](((b1)))', 'beim Bearbeiten als [Text](((id)))');
  ok(await page.evaluate(() => editSourceHtml(N('l1').text, 'bullet')) === 'Link auf [[Altseite]]', 'ein Seitenlink bleibt [[…]]');

  // type a fresh alias into r3 and leave the line
  await page.click('.item[data-id="r3"] .content');
  await page.keyboard.type('Neu: [kurz](((b1)))', { delay: 5 });
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await sleep(400);
  const r3 = await page.evaluate(() => N('r3').text);
  ok(/^Neu: <a href="#\/n\/b1"[^>]*>kurz<\/a>$/.test(r3) && !r3.includes('block-ref'), `getippt [kurz](((b1))) wird ein Link mit eigenem Text (${r3})`);

  await page.goto(base + '/#/n/pz', { waitUntil: 'domcontentloaded' }); await sleep(600);
  const rc = await page.$eval('.item[data-id="b1"] .ref-count', el => ({ t: el.textContent, href: el.getAttribute('href') })).catch(() => null);
  ok(rc && rc.t === '3' && rc.href === '#/n/b1', `Zähler am referenzierten Block (${JSON.stringify(rc)})`);
  ok(await page.$('.item[data-id="pz"] .ref-count, .item[data-id="z1"] .ref-count') === null, 'kein Zähler an Blöcken ohne Verweise');

  // merge: rename "Altseite" to "Zielseite"
  await page.goto(base + '/#/n/alt', { waitUntil: 'domcontentloaded' }); await sleep(600);
  await page.evaluate(() => {
    const t = document.querySelector('#zoom-title') || document.querySelector('.zoom-title');
    t.focus(); const r = document.createRange(); r.selectNodeContents(t); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await page.keyboard.type('Zielseite', { delay: 5 });
  await page.evaluate(() => document.activeElement.blur());
  await sleep(500);
  const m = await page.evaluate(() => ({
    altGone: !doc.nodes.alt, kids: N('ziel').children.slice(), note: N('ziel').note, l1: N('l1').text, l2: N('l2').mirror, hash: location.hash,
  }));
  ok(m.altGone, 'die umbenannte Seite ist weg');
  ok(JSON.stringify(m.kids) === JSON.stringify(['z1', 'a1']), `ihre Punkte stehen am Ende der Zielseite (${JSON.stringify(m.kids)})`);
  ok(m.note === 'Notiz der alten Seite', 'die Notiz kommt mit');
  ok(m.l1.includes('href="#/n/ziel"') && m.l2 === 'ziel', `Links und Mirrors zeigen auf die Zielseite (${m.l1}, ${m.l2})`);
  ok(m.hash === '#/n/ziel', `die Zielseite ist geöffnet (${m.hash})`);
  await sleep(1500);
  const srvDoc = (await (await fetch(base + '/api/g/default/doc')).json()).doc;
  ok(!srvDoc.nodes.alt && JSON.stringify(srvDoc.nodes.ziel.children) === JSON.stringify(['z1', 'a1']) && srvDoc.nodes.r3.text.includes('>kurz</a>'), 'alles ist auf dem Server gespeichert');

  await browser.close(); srv.kill();
  console.log(fl ? `\n${fl} FAILED` : '\nall passed'); process.exit(fl ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
