// Live {{query}} engine: field-filter operators lifted from the search DSL ({is:todo}, ref
// matches) plus the result views ({view:table|board|calendar}).
const { spawn } = require('child_process');
const os = require('os'), fs = require('fs'), path = require('path');
const puppeteer = require('/home/phil/dev/rhizome/tests/node_modules/puppeteer-core');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-q-')); const PORT = 3276; const base = `http://localhost:${PORT}`;
const srv = spawn('node', ['/home/phil/dev/rhizome/server.js'], { env: { ...process.env, DATA_DIR: DATA, PORT: String(PORT), HOST: '127.0.0.1', RHIZOME_ADMIN_PASSWORD: 'adminpw', RHIZOME_INVITE_CODE: 'x' }, stdio: ['ignore', 'ignore', 'inherit'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fail = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : 'FAIL  ') + m); if (!c) fail++; };
const cookieFrom = sc => { const m = (sc || '').match(/rz_session=([^;]+)/); return m ? 'rz_session=' + m[1] : ''; };

(async () => {
  for (let i = 0; i < 50; i++) { try { const r = await fetch(base + '/api/me'); if (r.status) break; } catch { } await sleep(200); }
  const ck = cookieFrom((await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'phil', password: 'adminpw' }) })).headers.get('set-cookie'));
  const gid = (await (await fetch(base + '/api/me', { headers: { Cookie: ck } })).json()).graphs[0].id;

  // A day page holds a todo and a bullet linking to "Projekt X"; a Queries page holds the query blocks.
  const doc = { root: 'root', nodes: {
    root: { id: 'root', text: '', children: ['projekt', 'day', 'queries', 'tasks', 'erledigt', 'ptag'] },
    ptag: { id: 'ptag', text: 'Projekt', children: [] },
    tasks: { id: 'tasks', text: 'Aufgaben', children: ['a1', 'a2', 'a3'] },
    a1: { id: 'a1', text: 'Dach reparieren #Projekt', children: ['a1s', 'a1d'] },
    a1s: { id: 'a1s', text: 'Status:: offen', children: [] },
    a1d: { id: 'a1d', text: 'Due:: Freitag', children: [] },
    a2: { id: 'a2', text: 'Keller streichen #Projekt', children: ['a2s'] },
    a2s: { id: 'a2s', text: 'Status:: <a href="#/n/erledigt">erledigt</a>', children: [] },
    a3: { id: 'a3', text: 'Garten planen #Projekt', children: [] },
    erledigt: { id: 'erledigt', text: 'erledigt', children: [] },
    projekt: { id: 'projekt', text: 'Projekt X', children: [] },
    day: { id: 'day', cal: 'day', cd: '2026-07-20', text: 'July 20th, 2026', children: ['t1', 't2'] },
    t1: { id: 't1', text: 'buy milk', format: 'todo', children: [] },
    t2: { id: 't2', text: 'call Anna about <a href="#/n/projekt">Projekt X</a>', children: [] },
    queries: { id: 'queries', text: 'Queries', children: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'qEmpty', 'nt1', 'nt2'] },
    q9: { id: 'q9', text: '{{query: #Seitenlos}}', children: [] },
    nt1: { id: 'nt1', text: 'Notiz aus Obsidian #Seitenlos', children: [] },
    nt2: { id: 'nt2', text: 'Nur ähnlich #Seitenlose', children: [] },
    q6: { id: 'q6', text: '{{query: #Projekt}} {view:table}', children: [] },
    q7: { id: 'q7', text: '{{query: #Projekt}} {view:table} {cols:Due}', children: [] },
    q8: { id: 'q8', text: '{{query: #Projekt}} {view:board} {group:Status}', children: [] },
    qEmpty: { id: 'qEmpty', text: '', children: [] },
    q1: { id: 'q1', text: '{{query: {is:todo}}}', children: [] },
    q2: { id: 'q2', text: '{{query: <a href="#/n/projekt">Projekt X</a>}}', children: [] },
    q3: { id: 'q3', text: '{{query: {is:todo}}} {view:table}', children: [] },
    q4: { id: 'q4', text: '{{query: {is:todo}}} {view:board}', children: [] },
    q5: { id: 'q5', text: '{{query: {is:todo}}} {view:calendar}', children: [] },
  } };
  await fetch(`${base}/api/g/${gid}/doc`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ck }, body: JSON.stringify({ doc }) });

  const b = await puppeteer.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  const p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.setCookie({ name: 'rz_session', value: ck.split('=')[1], domain: 'localhost', path: '/' });
  await p.goto(base + '/#/n/queries', { waitUntil: 'domcontentloaded' }); await sleep(1500);

  const q = async (id) => p.evaluate(sel => {
    const el = document.querySelector(`.item[data-id="${sel}"] .query-block`);
    if (!el) return null;
    return {
      head: el.querySelector('.query-head')?.textContent || '',
      text: el.textContent,
      table: !!el.querySelector('table.query-table'),
      tableRow: el.querySelector('table.query-table tbody tr td')?.textContent || '',
      board: !!el.querySelector('.query-board .qb-col'),
      calendar: !!el.querySelector('.query-calendar .qc-grid'),
      chip: el.querySelector('.qc-chip')?.textContent || '',
    };
  }, id);

  // field filter {is:todo}
  const r1 = await q('q1');
  ok(r1 !== null, 'q1 renders a query-block');
  ok(r1 && /1 result/.test(r1.head), `{is:todo} → 1 result (head "${r1 && r1.head}")`);
  ok(r1 && r1.text.includes('buy milk'), '{is:todo} lists the todo bullet');
  ok(r1 && !r1.text.includes('call Anna'), '{is:todo} excludes the non-todo bullet');

  // page-ref match
  const r2 = await q('q2');
  ok(r2 && /1 result/.test(r2.head), `ref [[Projekt X]] → 1 result (head "${r2 && r2.head}")`);
  ok(r2 && r2.text.includes('call Anna'), 'ref query lists the bullet linking the page');

  // table view
  const r3 = await q('q3');
  ok(r3 && r3.table, '{view:table} renders a table');
  ok(r3 && r3.tableRow.includes('buy milk'), 'table has the result row');
  ok(r3 && /table/.test(r3.head), 'head notes the table view');

  // board view
  const r4 = await q('q4');
  ok(r4 && r4.board, '{view:board} renders board columns');

  // calendar view
  const r5 = await q('q5');
  ok(r5 && r5.calendar, '{view:calendar} renders a month grid');
  ok(r5 && r5.chip.includes('buy milk'), 'calendar places the dated result on its day');
  ok(r5 && /July 2026/.test(r5.text), 'calendar shows the result month');

  // attribute columns and attribute boards
  const grid = id => p.evaluate(sel => {
    const el = document.querySelector(`.item[data-id="${sel}"] .query-block`);
    if (!el) return null;
    return {
      heads: [...el.querySelectorAll('thead th')].map(t => t.textContent),
      rows: [...el.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(td => td.textContent)),
      cols: [...el.querySelectorAll('.qb-col')].map(c => ({ head: c.querySelector('.qb-col-head').textContent, cards: [...c.querySelectorAll('.qb-card')].map(x => x.textContent) })),
    };
  }, id);
  const r6 = await grid('q6');
  ok(r6 && JSON.stringify(r6.heads) === JSON.stringify(['Text', 'Page', 'Date', 'Status', 'Due']), `Tabelle zeigt die Attribute der Treffer als Spalten, häufigste zuerst (${r6 && JSON.stringify(r6.heads)})`);
  const dach = r6 && r6.rows.find(r => r[0].includes('Dach'));
  ok(dach && dach[3] === 'offen' && dach[4] === 'Freitag', `… mit den Werten (${JSON.stringify(dach)})`);
  const keller = r6 && r6.rows.find(r => r[0].includes('Keller'));
  ok(keller && keller[3] === 'erledigt' && keller[4] === '', `… ein verlinkter Wert als Text, ein fehlender leer (${JSON.stringify(keller)})`);
  const r7 = await grid('q7');
  ok(r7 && JSON.stringify(r7.heads) === JSON.stringify(['Text', 'Page', 'Date', 'Due']), `{cols:Due} wählt die Spalten aus (${r7 && JSON.stringify(r7.heads)})`);
  const r8 = await grid('q8');
  ok(r8 && JSON.stringify(r8.cols.map(c => c.head)) === JSON.stringify(['offen (1)', 'erledigt (1)', 'No Status (1)']), `{group:Status} bildet Spalten nach Wert, Treffer ohne Attribut zuletzt (${r8 && JSON.stringify(r8.cols.map(c => c.head))})`);
  ok(r8 && r8.cols[2] && r8.cols[2].cards[0].includes('Garten'), '… in der letzten Spalte steht der Treffer ohne Status');
  const r9 = await p.evaluate(() => { const ast = parseLiveQuery(N('q9').text); return ast ? evalLiveQuery(ast, 'q9') : null; });
  ok(JSON.stringify(r9) === '["nt1"]', `ein #Tag ohne eigene Seite wird über den Text gefunden (${JSON.stringify(r9)})`);

  // visual builder: open it, tick "is a to-do", insert, and confirm a working query block appears
  await p.evaluate(() => window.showQueryBuilder());
  await sleep(150);
  ok(await p.$('.qbuild') !== null, 'query builder modal opens');
  const suggestions = await p.evaluate(() => [...document.querySelectorAll('#qb-reflist option')].map(o => o.value));
  ok(suggestions.includes('Projekt X'), `ref field autocompletes existing pages (${JSON.stringify(suggestions)})`);
  await p.evaluate(() => document.querySelector('.qb-todo').click());
  const preview = await p.evaluate(() => document.querySelector('.qb-preview').textContent);
  ok(/\{\{query: \{is:todo\}\}\}/.test(preview), `builder preview reflects the condition ("${preview}")`);
  await p.evaluate(() => document.querySelector('.qb-insert').click());
  await sleep(400);
  const inserted = await p.evaluate(() => [...document.querySelectorAll('.item')].some(it =>
    /\{\{query: \{is:todo\}\}\}/.test(it.querySelector('.content')?.textContent || '') && it.querySelector('.query-block .query-head')));
  ok(inserted, 'builder inserted a live query block that renders results');

  // editor autocomplete: typing `{` inside a {{query:…}} block offers the operators
  await p.evaluate(() => {
    const el = document.querySelector('.item[data-id="q1"] .content');
    el.focus();
    const sel = getSelection(); const r = document.createRange();
    r.selectNodeContents(el); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); // caret at end
  });
  await p.keyboard.type('{is');
  await sleep(200);
  const ops = await p.evaluate(() => {
    const el = document.querySelector('.caret-pop');
    return el ? [...el.querySelectorAll('.pop-label')].map(x => x.textContent) : null;
  });
  ok(ops && ops.some(l => /is:todo/.test(l)), `typing "{is" in a query offers operator autocomplete (${JSON.stringify(ops)})`);

  // typing {{query: from scratch should pop the operator menu immediately
  await p.evaluate(() => {
    const el = document.querySelector('.item[data-id="qEmpty"] .content');
    el.focus();
    const sel = getSelection(); const r = document.createRange();
    r.selectNodeContents(el); r.collapse(false); sel.removeAllRanges(); sel.addRange(r);
  });
  await p.keyboard.type('{{query:');
  await sleep(200);
  const fresh = await p.evaluate(() => {
    const el = document.querySelector('.caret-pop');
    return el ? [...el.querySelectorAll('.pop-label')].map(x => x.textContent) : null;
  });
  ok(fresh && fresh.some(l => /is:todo/.test(l)) && fresh.some(l => /and:/.test(l)),
    `typing "{{query:" pops the operator menu (${JSON.stringify(fresh)})`);

  ok(errs.length === 0, 'no JS errors' + (errs.length ? ': ' + errs.join(' | ') : ''));

  await b.close(); srv.kill(); fs.rmSync(DATA, { recursive: true, force: true });
  console.log(fail ? `\n${fail} FAILURES` : '\nAll query tests passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
