/* Rhizome page layer: find-or-create via Ctrl+K and [[, top-level page
   convention, Roam day titles, page-scoped breadcrumbs. */
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const assert = (c, m) => { console.log((c ? '  ok  ' : 'FAIL  ') + m); if (!c) failures++; };

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  const page = await browser.newPage();
  await page.setViewport({ width: 1380, height: 940 });
  page.on('pageerror', e => { console.log('PAGEERROR:', e.message); failures++; });
  await page.goto('http://localhost:3211/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.day-section');
  await sleep(400);

  /* ---- 1. Ctrl+K offers "Create page" for an unknown title ---- */
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
  await sleep(150);
  await page.type('#jump-input', 'Gartenplanung');
  await sleep(250);
  const createRow = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.jump-row')];
    const create = rows.find(r => r.classList.contains('jump-create'));
    return create ? create.textContent : null;
  });
  assert(createRow && /Create page/.test(createRow) && /Gartenplanung/.test(createRow),
    `unknown title offers a create row ("${createRow}")`);

  /* ---- 2. picking it creates a top-level page and zooms in ---- */
  await page.evaluate(() => { document.querySelector('.jump-row.jump-create').click(); });
  await sleep(500);
  let info = await page.evaluate(() => {
    const id = pagesOf().find(p => plainOf(N(p).text).trim() === 'Gartenplanung');
    return id ? {
      topLevel: kidsOf(ROOT).includes(id),
      zoomed: state.zoom === id,
      title: document.querySelector('#zoom-title').textContent.trim(),
    } : null;
  });
  assert(info && info.topLevel, 'created page is a direct child of the root');
  assert(info && info.zoomed && info.title === 'Gartenplanung', 'jump zooms into the fresh page');

  /* ---- 3. Ctrl+K with an existing exact title shows no create row ---- */
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
  await sleep(150);
  await page.type('#jump-input', 'gartenplanung'); // case-insensitive match
  await sleep(250);
  const dup = await page.evaluate(() => ({
    create: !!document.querySelector('.jump-row.jump-create'),
    hit: [...document.querySelectorAll('.jump-row')].some(r => /Gartenplanung/.test(r.textContent)),
  }));
  assert(!dup.create && dup.hit, 'existing title matches instead of offering a duplicate');
  await page.keyboard.press('Escape');
  await sleep(150);

  /* ---- 4. [[ create makes a top-level page even from a nested zoom ---- */
  await page.evaluate(() => {
    // build a nested spot inside the page and zoom there
    const pid = pagesOf().find(p => plainOf(N(p).text).trim() === 'Gartenplanung');
    const kid = makeNode('Beete');
    insertAt(pid, 0, kid);
    window.__kid = kid;
    zoomTo(kid);
  });
  await sleep(400);
  await page.evaluate(() => { const id = opNewAt(window.__kid, 0); document.querySelector(`.item[data-id="${id}"] .content`).focus(); });
  await sleep(150);
  await page.keyboard.type('siehe [[Kompost');
  await sleep(350);
  await page.evaluate(() => {
    const items = [...document.querySelectorAll('.caret-pop .pop-item')];
    items.find(b => /Create/.test(b.textContent)).click();
  });
  await sleep(500);
  info = await page.evaluate(() => {
    const id = Object.values(doc.nodes).find(n => plainOf(n.text).trim() === 'Kompost')?.id;
    return id ? { topLevel: kidsOf(ROOT).includes(id), linked: Object.values(doc.nodes).some(n => n.text?.includes('#/n/' + id)) } : null;
  });
  assert(info && info.topLevel, '[[ create places the new page at the top level');
  assert(info && info.linked, '[[ create links to the new page');

  /* ---- 5. [[ with the existing title reuses the page (no duplicate) ---- */
  await page.evaluate(() => { const id = opNewAt(window.__kid, 0); document.querySelector(`.item[data-id="${id}"] .content`).focus(); });
  await sleep(150);
  await page.keyboard.type('mehr [[Kompost');
  await sleep(350);
  const picked = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.caret-pop .pop-item')];
    const hit = items.find(b => !/Create/.test(b.textContent) && /Kompost/.test(b.textContent));
    if (hit) { hit.click(); return 'existing'; }
    items.find(b => /Create/.test(b.textContent))?.click(); return 'create';
  });
  await sleep(500);
  const kompostCount = await page.evaluate(() =>
    Object.values(doc.nodes).filter(n => plainOf(n.text).trim() === 'Kompost').length);
  assert(kompostCount === 1, `no duplicate page for the same title (picked ${picked}, count ${kompostCount})`);

  /* ---- 6. breadcrumbs start at the page, no Home crumb ---- */
  const crumbs = await page.evaluate(() => document.querySelector('#crumbs').textContent);
  assert(/Gartenplanung/.test(crumbs) && !/Home/.test(crumbs),
    `crumbs start at the containing page ("${crumbs}")`);
  const pageCrumbs = await page.evaluate(() => {
    const pid = pagesOf().find(p => plainOf(N(p).text).trim() === 'Gartenplanung');
    zoomTo(pid);
    return new Promise(r => setTimeout(() => r(document.querySelector('#crumbs').style.display), 400));
  });
  assert(pageCrumbs === 'none', 'a top-level page shows no breadcrumb row');

  /* ---- 7. day pages get Roam-style titles ---- */
  const dayTitle = await page.evaluate(() => {
    gotoDate(todayStr());
    return new Promise(r => setTimeout(() => r(document.querySelector('#zoom-title').textContent.trim()), 400));
  });
  assert(/^(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}(st|nd|rd|th), \d{4}$/.test(dayTitle),
    `today's page is Roam-titled ("${dayTitle}")`);
  const ord = await page.evaluate(() => [roamDateLabel('2026-07-01'), roamDateLabel('2026-07-02'), roamDateLabel('2026-07-03'), roamDateLabel('2026-07-11'), roamDateLabel('2026-07-13')]);
  assert(ord[0] === 'July 1st, 2026' && ord[1] === 'July 2nd, 2026' && ord[2] === 'July 3rd, 2026'
    && ord[3] === 'July 11th, 2026' && ord[4] === 'July 13th, 2026', 'ordinal suffixes (1st/2nd/3rd/11th/13th)');

  // empty-page rule: a page only shows in the sidebar/All Pages once it holds content —
  // Kompost was created via [[ and is still empty, so fill it before the listing checks
  await page.evaluate(() => {
    const id = pagesOf().find(p => plainOf(N(p).text).trim() === 'Kompost');
    insertAt(id, 0, makeNode('Erster Inhalt'));
    markDirty();
  });

  /* ---- 8. sidebar: nav entries, page list, no calendar container ---- */
  await page.evaluate(() => { settings.sidebar = true; document.body.classList.add('sidebar-open'); renderSidebar(); });
  await sleep(200);
  const side = await page.evaluate(() => ({
    daily: document.querySelector('#side-daily span')?.textContent,
    all: document.querySelector('#side-pages-link span')?.textContent,
    pages: [...document.querySelectorAll('#side-pages .side-item a')].map(a => a.textContent),
    starsTitle: document.querySelector('#side-stars-section .side-title')?.textContent,
  }));
  assert(side.daily === 'Daily Notes' && side.all === 'All Pages', 'sidebar has Daily Notes and All Pages entries');
  assert(side.pages.includes('Gartenplanung') && side.pages.includes('Kompost'), 'sidebar lists created pages');
  assert(!side.pages.some(t => /Calendar/.test(t)), 'calendar container is not a sidebar page');
  assert(side.starsTitle === 'Shortcuts', 'stars section is titled Shortcuts');

  /* ---- 9. current page is highlighted, from nested zoom too ---- */
  const cur = await page.evaluate(() => {
    zoomTo(window.__kid); // nested node inside Gartenplanung
    return new Promise(r => setTimeout(() => {
      const row = [...document.querySelectorAll('#side-pages .side-item')].find(el => el.classList.contains('current'));
      r(row?.querySelector('a')?.textContent || null);
    }, 400));
  });
  assert(cur === 'Gartenplanung', `containing page is highlighted for nested zooms ("${cur}")`);

  /* ---- 10. #/pages renders the All Pages table ---- */
  await page.evaluate(() => { location.hash = '#/pages'; });
  await sleep(500);
  const all = await page.evaluate(() => ({
    view: state.view,
    titles: [...document.querySelectorAll('.pages-table tbody td:first-child a')].map(a => a.textContent),
    cols: [...document.querySelectorAll('.pages-table thead th')].map(t => t.textContent.trim().split(' ')[0]),
    docTitle: document.title,
    navCurrent: document.querySelector('#side-pages-link')?.classList.contains('current'),
  }));
  assert(all.view === 'pages', '#/pages activates the pages view');
  assert(all.titles.includes('Gartenplanung') && all.titles.includes('Kompost'), 'table lists the pages');
  assert(!all.titles.some(t => /Calendar/.test(t)), 'calendar container is not listed');
  assert(all.cols.slice(0, 3).join(',') === 'Title,Created,Updated', `table has Title/Created/Updated columns (${all.cols})`);
  assert(all.titles.some(t => /^\w+ \d{1,2}(st|nd|rd|th), \d{4}$/.test(t)), 'journal day pages are listed as pages'); // rhizome
  assert(/All Pages/.test(all.docTitle), `document title reflects the view ("${all.docTitle}")`);
  assert(all.navCurrent, 'sidebar highlights All Pages');

  /* ---- 11. sorting: click Title header sorts A→Z ---- */
  await page.evaluate(() => {
    [...document.querySelectorAll('.pages-table thead th')].find(t => /Title/.test(t.textContent)).click();
  });
  await sleep(300);
  const sorted = await page.evaluate(() =>
    [...document.querySelectorAll('.pages-table tbody td:first-child a')].map(a => a.textContent));
  const isSorted = sorted.every((t, i) => i === 0 || sorted[i - 1].localeCompare(t) <= 0);
  assert(isSorted, `Title header sorts the table (${sorted.slice(0, 3).join(', ')}…)`);

  /* ---- 12. navigating to a page from the table, then back via hash ---- */
  await page.evaluate(() => {
    [...document.querySelectorAll('.pages-table tbody td:first-child a')]
      .find(a => a.textContent === 'Gartenplanung').click();
  });
  await sleep(450);
  const zoomed = await page.evaluate(() => ({
    title: document.querySelector('#zoom-title').textContent.trim(),
    view: state.view,
  }));
  assert(zoomed.title === 'Gartenplanung' && zoomed.view === null, 'table row navigates into the page');

  /* ---- 13. legacy #/n/root redirects to #/ ---- */
  await page.evaluate(() => { location.hash = '#/n/root'; });
  await sleep(400);
  const redirected = await page.evaluate(() => ({ hash: location.hash, zoom: state.zoom }));
  assert(redirected.hash === '#/' && redirected.zoom === 'root', `#/n/root redirects to #/ (${redirected.hash})`);

  /* ---- 14. persistence: everything survives a reload ---- */
  await sleep(900);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.sidebar', { timeout: 5000 }).catch(() => {});
  await sleep(600);
  const persisted = await page.evaluate(() => ({
    garten: pagesOf().some(p => plainOf(N(p).text).trim() === 'Gartenplanung'),
    kompost: pagesOf().some(p => plainOf(N(p).text).trim() === 'Kompost'),
  }));
  assert(persisted.garten && persisted.kompost, 'created pages survive a reload');

  /* ---- 15. [[ searches pages only, not nested items ---- */
  await page.evaluate(() => {
    snapshot();
    const lab = getOrCreatePage('SlashLab');
    const deep = makeNode('VersteckteNotizXYZ');
    insertAt(lab, 0, deep);
    markDirty();
    zoomTo(lab);
  });
  await sleep(450);
  await page.evaluate(() => { const id = opNewAt(state.zoom, 1); document.querySelector(`.item[data-id="${id}"] .content`).focus(); });
  await sleep(150);
  await page.keyboard.type('x [[Versteckte');
  await sleep(350);
  const pop = await page.evaluate(() => [...document.querySelectorAll('.caret-pop .pop-item')].map(b => b.textContent));
  assert(!pop.some(t => /VersteckteNotizXYZ/.test(t) && !/Create/.test(t)), '[[ does not offer nested items');
  assert(pop.some(t => /Create page/.test(t)), '[[ offers page creation instead');
  await page.keyboard.press('Escape');
  await sleep(150);

  /* ---- 16. [[ finds day pages ---- */
  await page.evaluate(() => { const id = opNewAt(state.zoom, 1); document.querySelector(`.item[data-id="${id}"] .content`).focus(); });
  await sleep(150);
  const dayLabel = await page.evaluate(() => roamDateLabel(todayStr()).slice(0, 6)); // e.g. "July 1"
  await page.keyboard.type('am [[' + dayLabel);
  await sleep(350);
  // day suggestions carry a "Journal" type chip (the emoji icons became chips)
  const dayHit = await page.evaluate(() => [...document.querySelectorAll('.caret-pop .pop-item .pop-chip')].some(b => b.textContent === 'Journal'));
  assert(dayHit, '[[ offers journal day pages');
  await page.keyboard.press('Escape');
  await sleep(150);

  /* ---- 17. slash "Today" inserts a journal-page link ---- */
  await page.evaluate(() => { const id = opNewAt(state.zoom, 1); document.querySelector(`.item[data-id="${id}"] .content`).focus(); window.__slashHost = id; });
  await sleep(150);
  await page.keyboard.type('/today');
  await sleep(350);
  await page.evaluate(() => {
    const items = [...document.querySelectorAll('.caret-pop .pop-item')];
    items.find(b => b.querySelector('.pop-label')?.textContent === 'Today').click();
  });
  await sleep(600);
  const jl = await page.evaluate(() => {
    const day = findDay(todayStr());
    const n = N(window.__slashHost);
    return { linked: !!day && (n.text || '').includes('#/n/' + day), plain: plainOf(n.text || '') };
  });
  assert(jl.linked, `slash Today links today's journal page ("${jl.plain}")`);
  assert(!jl.plain.includes('/today'), 'the typed /today query was removed');

  /* ---- 18. slash "Current Time" inserts HH:MM ---- */
  await page.evaluate(() => { const id = opNewAt(state.zoom, 1); document.querySelector(`.item[data-id="${id}"] .content`).focus(); window.__timeHost = id; });
  await sleep(150);
  await page.keyboard.type('/current');
  await sleep(350);
  await page.evaluate(() => {
    const items = [...document.querySelectorAll('.caret-pop .pop-item')];
    items.find(b => b.querySelector('.pop-label')?.textContent === 'Current Time').click();
  });
  await sleep(500);
  const ct = await page.evaluate(() => plainOf(N(window.__timeHost).text || ''));
  assert(/\d{2}:\d{2}/.test(ct), `slash Current Time inserts a timestamp ("${ct}")`);

  /* ---- 21. existing/imported [[Links]] in text become real links ---- */
  await page.evaluate(() => {
    snapshot();
    const host = getOrCreatePage('WikiHost');
    window.__wikiHost = makeNode('sieh [[Zielseite]] und [[Andere|Alias]] an');
    insertAt(host, 0, window.__wikiHost);
    markDirty();
    migrateWikiLinks(); // the load/import migration
  });
  await sleep(400);
  const mig = await page.evaluate(() => {
    const n = N(window.__wikiHost);
    const ziel = pagesOf().find(p => plainOf(N(p).text).trim() === 'Zielseite');
    const andere = pagesOf().find(p => plainOf(N(p).text).trim() === 'Andere');
    return {
      noBrackets: !/\[\[|\]\]/.test(n.text),
      linksZiel: ziel && n.text.includes('#/n/' + ziel),
      aliasText: andere && new RegExp('#/n/' + andere + '"[^>]*>Alias</a>').test(n.text),
      zielEmpty: ziel ? kidsOf(ziel).length === 0 : false,
    };
  });
  assert(mig.noBrackets && mig.linksZiel, 'literal [[Link]] is converted to a real link');
  assert(mig.aliasText, '[[Target|Alias]] links the target but shows the alias');
  assert(mig.zielEmpty, 'the linked page is created (even empty)');

  /* ---- 22. a #tag is a page (Roam); its references gather every block that tags it ---- */
  await page.evaluate(() => {
    snapshot();
    const a = getOrCreatePage('TagRefA');
    const b = getOrCreatePage('TagRefB');
    insertAt(a, 0, makeNode('etwas #projektx dazu'));
    insertAt(b, 0, makeNode('anderes #projektx hier'));
    markDirty();
    zoomTo(a); // sitting on page A
  });
  await sleep(400);
  await page.evaluate(() => document.querySelector('.tree .tag[data-tag="#projektx"]').click());
  await sleep(500);
  const tagPage = await page.evaluate(() => ({
    onTagPage: plainOf(N(state.zoom).text).trim() === 'projektx',
    isTopLevelPage: kidsOf(ROOT).includes(state.zoom),
    refGroups: [...document.querySelectorAll('#backlinks .ref-group .ref-page')].map(a => a.textContent),
    refRows: [...document.querySelectorAll('#backlinks .ref-row')].length,
  }));
  assert(tagPage.onTagPage && tagPage.isTopLevelPage, 'clicking a #tag opens its own page');
  assert(tagPage.refGroups.includes('TagRefA') && tagPage.refGroups.includes('TagRefB'),
    `the tag page gathers references from every tagging page (${JSON.stringify(tagPage.refGroups)})`);
  assert(tagPage.refRows >= 2, 'both #projektx mentions appear as references');

  /* ---- 19. typing [[Title]] in full auto-links to a (possibly empty) page ---- */
  await page.evaluate(() => { location.hash = '#/'; });
  await sleep(500);
  await page.evaluate(() => { window.__wlHost = opNewAt(findDay(todayStr()), 0); });
  await sleep(200);
  await page.evaluate(() => document.querySelector(`.item[data-id="${window.__wlHost}"] .content`)?.focus());
  await sleep(150);
  await page.keyboard.type('ping [[Frisch Angelegt]]');
  await sleep(300);
  // links finalise when editing leaves the line (live conversion would create a page per
  // typed prefix — see resolveEditSource); blur like a user would
  await page.evaluate(() => document.activeElement?.blur());
  await sleep(400);
  const wl = await page.evaluate(() => {
    const n = N(window.__wlHost);
    const pageId = pagesOf().find(p => plainOf(N(p).text).trim() === 'Frisch Angelegt');
    return {
      linked: pageId && (n.text || '').includes('#/n/' + pageId),
      noBrackets: !/\[\[|\]\]/.test(n.text || ''),
      empty: pageId ? kidsOf(pageId).length === 0 : null,
      topLevel: pageId ? kidsOf(ROOT).includes(pageId) : false,
    };
  });
  assert(wl.linked && wl.noBrackets, 'typing [[Title]] converts to a link and drops the brackets');
  assert(wl.topLevel && wl.empty === true, 'the linked page is created top-level and empty');

  /* ---- 20. typing [[Existing]] reuses the page (no duplicate) ---- */
  await page.evaluate(() => { window.__wl2 = opNewAt(findDay(todayStr()), 0); });
  await sleep(200);
  await page.evaluate(() => document.querySelector(`.item[data-id="${window.__wl2}"] .content`)?.focus());
  await sleep(150);
  await page.keyboard.type('again [[frisch angelegt]]'); // different case
  await sleep(450);
  const dupCount = await page.evaluate(() =>
    pagesOf().filter(p => plainOf(N(p).text).trim().toLowerCase() === 'frisch angelegt').length);
  assert(dupCount === 1, `typed [[Existing]] reuses the page (count ${dupCount})`);

  /* ---- 23. renaming a page onto an existing title asks to merge; declining reverts it ---- */
  await page.evaluate(() => {
    snapshot();
    window.__alpha = getOrCreatePage('AlphaSeite');
    window.__beta = getOrCreatePage('BetaSeite');
    markDirty();
    zoomTo(window.__beta);
  });
  await sleep(450);
  await page.evaluate(() => document.querySelector('#zoom-title').focus());
  await sleep(150);
  await page.evaluate(() => {
    const t = document.querySelector('#zoom-title');
    const r = document.createRange(); r.selectNodeContents(t);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await page.keyboard.type('AlphaSeite');
  await sleep(200);
  let mergeAsked = '';
  page.once('dialog', d => { mergeAsked = d.message(); d.dismiss(); });
  await page.evaluate(() => document.querySelector('#zoom-title').blur());
  await sleep(450);
  assert(/Merge this page/.test(mergeAsked), `the colliding rename offers a merge ("${mergeAsked.split('\n')[0]}")`);
  const rename = await page.evaluate(() => ({
    betaTitle: plainOf(N(window.__beta).text).trim(),
    alphaCount: pagesOf().filter(p => plainOf(N(p).text).trim() === 'AlphaSeite').length,
  }));
  assert(rename.betaTitle === 'BetaSeite', `declined merge: rename reverted (title is now "${rename.betaTitle}")`);
  assert(rename.alphaCount === 1, `no duplicate title was created (${rename.alphaCount} AlphaSeite)`);

  /* ---- 24. a unique rename still goes through ---- */
  await page.evaluate(() => zoomTo(window.__beta));
  await sleep(300);
  await page.evaluate(() => document.querySelector('#zoom-title').focus());
  await sleep(150);
  await page.evaluate(() => {
    const t = document.querySelector('#zoom-title');
    const r = document.createRange(); r.selectNodeContents(t);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await page.keyboard.type('GammaSeite');
  await sleep(200);
  await page.evaluate(() => document.querySelector('#zoom-title').blur());
  await sleep(450);
  const unique = await page.evaluate(() => plainOf(N(window.__beta).text).trim());
  assert(unique === 'GammaSeite', `a non-colliding rename is kept ("${unique}")`);

  /* ---- 24b. two pages may already share a title (e.g. created on two devices): just visiting
         such a heading is not a rename — no revert, no toast ---- */
  await page.evaluate(() => {
    snapshot();
    window.__dup1 = getOrCreatePage('DoppelSeite');
    window.__dup2 = opNewAt(ROOT, 0, 'DoppelSeite');   // a second page with the very same title
    markDirty();
  });
  await sleep(450);
  await page.evaluate(() => zoomTo(window.__dup2));
  await sleep(450);
  await page.evaluate(() => {
    document.querySelectorAll('.toast').forEach(t => t.remove()); // drop the toast from case 23
    document.querySelector('#zoom-title').focus();
  });
  await sleep(200);
  await page.evaluate(() => document.querySelector('#zoom-title').blur());
  await sleep(450);
  const visited = await page.evaluate(() => ({
    title: plainOf(N(window.__dup2).text).trim(),
    toast: !!document.querySelector('.toast'),
  }));
  assert(visited.title === 'DoppelSeite' && !visited.toast,
    `visiting a duplicate title leaves it alone, no toast (title "${visited.title}", toast ${visited.toast})`);

  /* ---- 25. brackets auto-close and type-over completes the link ---- */
  await page.evaluate(() => { location.hash = '#/'; });
  await sleep(450);
  await page.evaluate(() => { window.__bk = opNewAt(findDay(todayStr()), 0); document.querySelector(`.item[data-id="${window.__bk}"] .content`).focus(); });
  await sleep(150);
  await page.keyboard.type('x[');
  await sleep(150);
  const single = await page.evaluate(() => document.querySelector(`.item[data-id="${window.__bk}"] .content`).textContent);
  assert(single === 'x[]', `"[" auto-closes to "[]" (got "${single}")`);
  await page.keyboard.type('[');
  await sleep(150);
  const dbl = await page.evaluate(() => document.querySelector(`.item[data-id="${window.__bk}"] .content`).textContent);
  assert(dbl === 'x[[]]', `"[[" auto-closes to "[[]]" (got "${dbl}")`);
  await page.keyboard.type('Zielort');
  await sleep(200);
  await page.keyboard.type(']]'); // type-over the auto-inserted close → completes the link
  await sleep(300);
  await page.evaluate(() => document.activeElement?.blur());   // links finalise on leaving the line
  await sleep(400);
  const linked = await page.evaluate(() => ({
    text: N(window.__bk).text,
    page: pagesOf().some(p => plainOf(N(p).text).trim() === 'Zielort'),
  }));
  assert(/href="#\/n\//.test(linked.text) && !/\[\[|\]\]/.test(linked.text),
    `typing [[Zielort]] via auto-brackets makes a clean link (${linked.text})`);
  assert(linked.page, 'the [[Zielort]] page was created');

  /* ---- 26. multi-word tags #[[multi word]] link to their page as a tag pill ---- */
  await page.evaluate(() => { location.hash = '#/outline'; });
  await sleep(350);
  await page.evaluate(() => { window.__mwt = opNewAt('root', 0); document.querySelector(`.item[data-id="${window.__mwt}"] .content`).focus(); });
  await sleep(150);
  await page.keyboard.type('siehe #[[Wichtiges Thema');
  await sleep(250);
  await page.keyboard.type(']]');
  await sleep(300);
  await page.evaluate(() => document.activeElement?.blur());   // links finalise on leaving the line
  await sleep(400);
  const mwt = await page.evaluate(() => {
    const pid = pagesOf().find(p => plainOf(N(p).text).trim() === 'Wichtiges Thema');
    return {
      isTag: /class="tag"/.test(N(window.__mwt).text),
      linksPage: pid && N(window.__mwt).text.includes('#/n/' + pid),
      pill: document.querySelector(`.item[data-id="${window.__mwt}"] a.tag`)?.textContent,
      pid,
    };
  });
  assert(mwt.isTag && mwt.linksPage, 'typing #[[multi word]] makes a tag linking to that page');
  assert(mwt.pill === '#Wichtiges Thema', `the tag pill shows "#Wichtiges Thema" (got "${mwt.pill}")`);
  await page.evaluate(pid => zoomTo(pid), mwt.pid);
  await sleep(400);
  const mwtRef = await page.evaluate(() => [...document.querySelectorAll('#backlinks .ref-row')].some(r => /siehe/.test(r.textContent)));
  assert(mwtRef, 'the multi-word tag page gathers its reference');

  /* ---- 27. inline block reference (( )) shows the target's live text ---- */
  await page.evaluate(() => { location.hash = '#/outline'; });
  await sleep(350);
  const brTarget = await page.evaluate(() => { const i = opNewAt('root', 0); N(i).text = 'Referenzierter Block XYZ'; markDirty(); renderPage(); return i; });
  await sleep(150);
  await page.evaluate(() => { window.__brHost = opNewAt('root', 0); document.querySelector(`.item[data-id="${window.__brHost}"] .content`).focus(); });
  await sleep(150);
  await page.keyboard.type('ref ((');
  await sleep(250);
  await page.keyboard.type('Referenzierter');
  await sleep(350);
  await page.evaluate(() => { const it = [...document.querySelectorAll('.caret-pop .pop-item')].find(x => /Referenzierter Block/.test(x.textContent)); it && it.click(); });
  await sleep(400);
  // while editing, the ref shows its raw ((id)) source; leaving the line renders the widget
  const brEditing = await page.evaluate(() => document.querySelector(`.item[data-id="${window.__brHost}"] .content`).textContent);
  await page.evaluate(() => { document.querySelector(`.item[data-id="${window.__brHost}"] .content`).blur(); });
  await sleep(300);
  const br = await page.evaluate(t => ({
    empty: /class="block-ref"><\/a>/.test(N(window.__brHost).text),
    refs: N(window.__brHost).text.includes('#/n/' + t),
    shown: document.querySelector(`.item[data-id="${window.__brHost}"] a.block-ref`)?.textContent,
  }), brTarget);
  assert(/\(\([A-Za-z0-9]+\)\)/.test(brEditing), `an edited line shows the ref's raw ((id)) source (got "${brEditing}")`);
  assert(br.empty && br.refs, 'a (( )) block reference is stored empty and links the target');
  assert(br.shown === 'Referenzierter Block XYZ', `the block ref shows the target's live text on blur (got "${br.shown}")`);
  await page.evaluate(t => { snapshot(); recOld(t); N(t).text = 'Geänderter Blocktext'; touch(t); markDirty(); renderPage(); }, brTarget);
  await sleep(300);
  const brLive = await page.evaluate(() => document.querySelector(`.item[data-id="${window.__brHost}"] a.block-ref`)?.textContent);
  assert(brLive === 'Geänderter Blocktext', `the block ref updates live when the target changes (got "${brLive}")`);

  /* ---- 28. attributes: Key:: value renders a chip, parses, references its page ---- */
  await page.evaluate(() => { setSearch(''); location.hash = '#/outline'; });
  await sleep(350);
  const attrId = await page.evaluate(() => { const i = opNewAt('root', 0); N(i).text = 'Priorität:: Hoch'; markDirty(); renderPage(); return i; });
  await sleep(500);
  await page.waitForFunction(id => !!document.querySelector(`.item[data-id="${id}"] .attr-key`), {}, attrId);
  const attr = await page.evaluate(id => ({
    chip: document.querySelector(`.item[data-id="${id}"] .attr-key`)?.textContent,
    parsed: parseAttribute(id),
    stored: N(id).text,
  }), attrId);
  assert(attr.chip === 'Priorität' && attr.parsed && attr.parsed.key === 'Priorität' && attr.parsed.value === 'Hoch',
    `Key:: value renders a chip and parses (${JSON.stringify(attr.parsed)})`);
  assert(attr.stored === 'Priorität:: Hoch', `the attribute stays plain in storage ("${attr.stored}")`);
  await page.waitForFunction(id => !!document.querySelector(`.item[data-id="${id}"] .attr-key`), {}, attrId);
  await page.evaluate(id => document.querySelector(`.item[data-id="${id}"] .attr-key`).click(), attrId);
  await sleep(500);
  const attrNav = await page.evaluate(() => ({
    onPage: plainOf(N(state.zoom).text).trim() === 'Priorität',
    ref: [...document.querySelectorAll('#backlinks .ref-row')].some(r => /Hoch/.test(r.textContent)),
  }));
  assert(attrNav.onPage, 'clicking an attribute key opens its page');
  assert(attrNav.ref, 'the attribute page gathers blocks with that attribute as references');

  /* ---- 29. page aliases: Aliases:: makes [[alias]] resolve to the page ---- */
  await page.evaluate(() => { setSearch(''); location.hash = '#/outline'; });
  await sleep(300);
  const aliasSetup = await page.evaluate(() => {
    const pg = opNewAt('root', 0); N(pg).text = 'Project Phoenix';
    const al = opNewAt(pg, 0); N(al).text = 'Aliases:: phoenix, pp';
    markDirty(); renderPage();
    return { pg, before: pagesOf().length };
  });
  await sleep(300);
  const aliasRes = await page.evaluate(sc => ({
    mapHit: pageAliasMap().get('phoenix') === sc.pg,
    findHit: findPageByTitle('PP') === sc.pg,
    getNoDup: getOrCreatePage('phoenix') === sc.pg,
    count: pagesOf().length,
  }), aliasSetup);
  assert(aliasRes.mapHit, 'Aliases:: registers each alias for the page');
  assert(aliasRes.findHit, 'findPageByTitle resolves an alias (case-insensitive)');
  assert(aliasRes.getNoDup && aliasRes.count === aliasSetup.before,
    'getOrCreatePage(alias) returns the page without creating a duplicate');
  await page.evaluate(() => {
    const b = opNewAt('root', 0);
    N(b).text = 'see <a href="#/n/' + getOrCreatePage('phoenix') + '" rel="noopener">phoenix</a> for details';
    markDirty(); renderPage(); // reflect into the DOM so the pending commit keeps it
  });
  await sleep(250);
  await page.evaluate(sc => zoomTo(sc.pg), aliasSetup);
  await sleep(400);
  const aliasBack = await page.evaluate(() =>
    [...document.querySelectorAll('#backlinks .ref-row')].some(r => /for details/.test(r.textContent)));
  assert(aliasBack, 'a [[alias]] link surfaces as a Linked Reference on the page');

  /* ---- 30. live queries: {{query}} lists matching blocks with and/or/not ---- */
  await page.evaluate(() => { setSearch(''); location.hash = '#/outline'; });
  await sleep(300);
  const q = await page.evaluate(() => {
    const alpha = getOrCreatePage('Alpha'), beta = getOrCreatePage('Beta');
    const link = (id, l) => '<a href="#/n/' + id + '" rel="noopener">' + l + '</a>';
    // create every node first — opNewAt commits the prior focused (empty) block, so set text only after
    const b1 = opNewAt('root', 0), b2 = opNewAt('root', 0), b3 = opNewAt('root', 0);
    const qb = opNewAt('root', 0), qb2 = opNewAt('root', 0), qb3 = opNewAt('root', 0);
    N(b1).text = 'task one about ' + link(alpha, 'Alpha');
    N(b2).text = 'task two ' + link(alpha, 'Alpha') + ' and ' + link(beta, 'Beta');
    N(b3).text = 'unrelated note';
    N(qb).text = '{{query: {and: ' + link(alpha, 'Alpha') + '}}}';
    N(qb2).text = '{{query: {and: ' + link(alpha, 'Alpha') + ' ' + link(beta, 'Beta') + '}}}';
    N(qb3).text = '{{query: {and: ' + link(alpha, 'Alpha') + ' {not: ' + link(beta, 'Beta') + '}}}}';
    markDirty(); renderPage();
    return { alpha, beta, b1, b2, b3, qb, qb2, qb3 };
  });
  await sleep(300);
  const qr = await page.evaluate(sc => {
    const ids = id => evalLiveQuery(parseLiveQuery(N(id).text), id).sort();
    const dom = document.querySelector(`.item[data-id="${sc.qb}"] .query-block`);
    return {
      A: ids(sc.qb), AB: ids(sc.qb2), AnotB: ids(sc.qb3),
      b1: sc.b1, b2: sc.b2,
      domRows: dom ? dom.querySelectorAll('.ref-row').length : -1,
      head: dom ? dom.querySelector('.query-head')?.textContent : null,
    };
  }, q);
  assert(qr.A.includes(qr.b1) && qr.A.includes(qr.b2) && qr.A.length === 2,
    `{and: [[Alpha]]} matches exactly the blocks referencing Alpha (${qr.A.length})`);
  assert(qr.AB.length === 1 && qr.AB[0] === qr.b2, '{and: Alpha Beta} intersects to the block referencing both');
  assert(qr.AnotB.length === 1 && qr.AnotB[0] === qr.b1, '{and: Alpha {not: Beta}} excludes the Beta block');
  assert(qr.domRows >= 2 && /result/.test(qr.head || ''), 'the query block renders a live, counted result list');
  // live update: adding a new Alpha reference grows the result set
  const qLive = await page.evaluate(sc => {
    const b4 = opNewAt('root', 0); N(b4).text = 'late addition <a href="#/n/' + sc.alpha + '" rel="noopener">Alpha</a>';
    markDirty(); renderPage();
    return evalLiveQuery(parseLiveQuery(N(sc.qb).text), sc.qb).length;
  }, q);
  assert(qLive === 3, `the query re-evaluates live when a new matching block appears (${qLive})`);

  /* ---- 31. right sidebar: shift-click opens pages/blocks side-by-side ---- */
  await page.evaluate(() => { setSearch(''); state.rightbar = []; renderRightbar(); location.hash = '#/outline'; });
  await sleep(250);
  const rbPg = await page.evaluate(() => {
    const pg = getOrCreatePage('Sidebar Page');
    const c1 = opNewAt(pg, 0), c2 = opNewAt(pg, 1);
    N(c1).text = 'first child'; N(c2).text = 'second child';
    markDirty(); renderPage();
    return pg;
  });
  await sleep(200);
  const rbOpen = await page.evaluate(pg => {
    openInRightbar(pg);
    const bar = document.getElementById('right-sidebar');
    return {
      barOpen: document.body.classList.contains('rightbar-open'),
      title: bar?.querySelector('.rb-title')?.textContent,
      // panes are fully editable mountItem() trees now, not read-only .rb-line rows
      rows: bar ? bar.querySelectorAll('.rb-tree .item').length : -1,
    };
  }, rbPg);
  assert(rbOpen.barOpen, 'openInRightbar opens the right sidebar');
  assert(rbOpen.title === 'Sidebar Page', 'the sidebar entry shows the page title');
  assert(rbOpen.rows >= 2, 'the sidebar renders the page’s children as an editable pane');
  // removing the last entry keeps the (empty) sidebar open; the bar-head × closes it
  const rbEmptied = await page.evaluate(() => {
    document.querySelector('#right-sidebar .rb-entry .rb-x').click();
    return {
      open: document.body.classList.contains('rightbar-open'),
      empty: !!document.querySelector('#right-sidebar .rb-empty'),
    };
  });
  assert(rbEmptied.open && rbEmptied.empty, 'removing the last entry leaves the empty sidebar open');
  const rbClosed = await page.evaluate(() => {
    document.querySelector('#right-sidebar .rb-bar-head .rb-x').click();
    return document.body.classList.contains('rightbar-open');
  });
  assert(!rbClosed, 'the bar-head × closes the sidebar');
  const rbShift = await page.evaluate(pg => {
    state.rightbar = []; renderRightbar();
    const host = opNewAt('root', 0);
    N(host).text = 'see <a href="#/n/' + pg + '" rel="noopener">Sidebar Page</a>';
    markDirty(); renderPage();
    const before = state.zoom;
    const a = document.querySelector(`.item[data-id="${host}"] a[href*="${pg}"]`);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
    return { open: document.body.classList.contains('rightbar-open'), noNav: state.zoom === before };
  }, rbPg);
  assert(rbShift.open && rbShift.noNav, 'shift-clicking a page link opens it in the sidebar without navigating');

  /* ---- 32. a page can be deleted from the sidebar (hover × → trash) ---- */
  await page.evaluate(() => { setSearch(''); state.rightbar = []; renderRightbar(); location.hash = '#/'; });
  await sleep(200);
  const delPg = await page.evaluate(() => {
    const id = getOrCreatePage('Wegwerfseite');
    insertAt(id, 0, makeNode('Inhalt')); // empty pages are hidden from the sidebar by design
    markDirty(); renderPage();
    return id;
  });
  await sleep(200);
  const hasDelBtn = await page.evaluate(id => {
    const row = [...document.querySelectorAll('#side-pages .side-page')].find(r => r.querySelector('a')?.getAttribute('href') === '#/n/' + id);
    return !!row?.querySelector('.side-del');
  }, delPg);
  assert(hasDelBtn, 'each sidebar page row has a delete button');
  page.once('dialog', d => d.accept()); // the delete confirm
  await page.evaluate(id => {
    const row = [...document.querySelectorAll('#side-pages .side-page')].find(r => r.querySelector('a')?.getAttribute('href') === '#/n/' + id);
    row.querySelector('.side-del').click();
  }, delPg);
  await sleep(400);
  const gone = await page.evaluate(id => !pagesOf().includes(id), delPg);
  assert(gone, 'clicking the sidebar × deletes the page (moves it to the trash)');

  await browser.close();
  console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PAGES TESTS PASSED');
  process.exit(failures ? 1 : 0);
})();
