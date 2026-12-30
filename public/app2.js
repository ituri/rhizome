/* ============================================================
   Tendril — feature modules (loads after app.js)
   sidebar/stars · slash menu · tag autocomplete · dates · fmtbar
   links · comments · mirrors UI · templates · presentations
   calendar · trash · capture · sharing · attachments · AI · init
   ============================================================ */
'use strict';

/* ---------------- A. sidebar & stars ---------------- */

const sideOpen = new Set(JSON.parse(localStorage.getItem('tendril-side-open') || '[]'));

function saveSideOpen() {
  localStorage.setItem('tendril-side-open', JSON.stringify([...sideOpen].slice(0, 500)));
}

window.renderSidebar = function renderSidebar() {
  if (SHARE_TOKEN || !doc) return;
  const starsBox = $('#side-stars');
  const starsSection = $('#side-stars-section');
  const stars = meta().stars;
  starsSection.hidden = !stars.length;
  starsBox.innerHTML = '';
  stars.forEach((s, idx) => {
    if (s.id && !doc.nodes[s.id]) return;
    const row = document.createElement('div');
    row.className = 'side-item';
    const a = document.createElement('a');
    a.href = s.id && s.id !== ROOT ? '#/n/' + s.id : '#/';
    const title = s.id && s.id !== ROOT ? (plainOf(N(s.id).text).trim() || 'Untitled') : 'Home';
    a.innerHTML = (s.q ? `<span class="side-star-q">“${escHtml(s.q)}”</span>` : '') + escHtml(title);
    a.addEventListener('click', () => { setTimeout(() => setSearch(s.q || ''), 50); });
    const rm = document.createElement('button');
    rm.className = 'side-remove';
    rm.title = 'Remove star';
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      meta().stars.splice(idx, 1);
      markDirty();
      renderSidebar();
      window.updateStarBtn();
    });
    row.append(a, rm);
    starsBox.append(row);
  });

  const treeBox = $('#side-tree');
  treeBox.innerHTML = '';
  const build = (id, depth) => {
    const wrap = document.createDocumentFragment();
    for (const c of kidsOf(id)) {
      const cid = contentIdOf(c); // a mirror lists its target's text and subtree
      const n = N(cid);
      if (n.done && !settings.showCompleted) continue;
      const row = document.createElement('div');
      row.className = 'side-item';
      if (hasKids(cid)) row.classList.add('has-kids');
      if (sideOpen.has(c)) row.classList.add('open');
      if (state.zoom === cid) row.classList.add('current');
      const tw = document.createElement('button');
      tw.className = 'side-twirl';
      tw.innerHTML = CHEVRON;
      tw.addEventListener('click', () => {
        if (sideOpen.has(c)) sideOpen.delete(c); else sideOpen.add(c);
        saveSideOpen();
        renderSidebar();
      });
      const a = document.createElement('a');
      a.href = '#/n/' + cid;
      a.textContent = plainOf(n.text).trim() || 'Untitled';
      row.append(tw, a);
      wrap.append(row);
      if (sideOpen.has(c) && hasKids(cid) && depth < 12) {
        const kidsBox = document.createElement('div');
        kidsBox.className = 'side-kids';
        kidsBox.append(build(cid, depth + 1));
        wrap.append(kidsBox);
      }
    }
    return wrap;
  };
  treeBox.append(build(ROOT, 0));
};

window.toggleStar = function toggleStar() {
  if (SHARE_TOKEN) return;
  const q = state.search.trim();
  const id = state.zoom;
  const stars = meta().stars;
  const idx = stars.findIndex(s => (s.id || ROOT) === id && (s.q || '') === q);
  if (idx >= 0) { stars.splice(idx, 1); showToast('Star removed'); }
  else { stars.push({ id, q }); showToast(q ? 'Search starred' : 'Page starred'); }
  markMetaDirty(); // stars live in doc.meta — force a whole-doc PUT so the server keeps them
  window.updateStarBtn();
  window.renderSidebar();
};

window.updateStarBtn = function updateStarBtn() {
  if (SHARE_TOKEN || !doc) return;
  const q = state.search.trim();
  const starred = meta().stars.some(s => (s.id || ROOT) === state.zoom && (s.q || '') === q);
  $('#btn-star').classList.toggle('starred', starred);
};

$('#btn-star').addEventListener('click', () => window.toggleStar());
$('#btn-sidebar').addEventListener('click', () => {
  settings.sidebar = !settings.sidebar;
  saveSettings();
  document.body.classList.remove('sidebar-peek', 'sidebar-peek-closing');   // docking wins over the hover peek
  document.body.classList.toggle('sidebar-open', settings.sidebar && !SHARE_TOKEN);
  document.body.classList.toggle('sidebar-mobile', innerWidth < 900);
  if (settings.sidebar) window.renderSidebar();
});

// Roam-style hover peek: hovering the toggle OR the left screen edge floats the sidebar
// over the page; it stays while the pointer is on the panel and slides back out shortly
// after leaving. Pointer devices only — on touch, the click/dock path above is the story.
{
  const btn = $('#btn-sidebar');
  const panel = $('#sidebar');
  const hotzone = $('#side-hotzone');
  const peeking = () => document.body.classList.contains('sidebar-peek');
  let hideTimer = 0, closeTimer = 0;
  const show = () => {
    if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    if (SHARE_TOKEN || !doc || document.body.classList.contains('sidebar-open')) return;
    clearTimeout(hideTimer);
    clearTimeout(closeTimer);
    document.body.classList.remove('sidebar-peek-closing');   // re-entered mid-slide-out
    if (!peeking()) {
      document.body.classList.add('sidebar-peek');
      window.renderSidebar();
    }
  };
  const fold = () => {
    if (!peeking()) return;
    document.body.classList.add('sidebar-peek-closing');      // play the slide-out first
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      // dropping the peek class re-enters the flex flow, where the base width transition
      // would animate 252px → 0 IN LAYOUT and shove the page ("jitter"). Suppress it for
      // the collapse, restore afterwards.
      panel.style.transition = 'none';
      document.body.classList.remove('sidebar-peek', 'sidebar-peek-closing');
      requestAnimationFrame(() => requestAnimationFrame(() => { panel.style.transition = ''; }));
    }, 150);
  };
  const hideSoon = () => {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(fold, 260);
  };
  for (const el of [btn, hotzone]) {
    el.addEventListener('mouseenter', show);
    el.addEventListener('mouseleave', () => { if (peeking()) hideSoon(); });
  }
  panel.addEventListener('mouseenter', () => { if (peeking()) { clearTimeout(hideTimer); clearTimeout(closeTimer); document.body.classList.remove('sidebar-peek-closing'); } });
  panel.addEventListener('mouseleave', () => { if (peeking()) hideSoon(); });
}

// docked mode: the collapse toggle in the sidebar's top row is the same switch
$('#side-collapse').addEventListener('click', () => $('#btn-sidebar').click());

// Mobile: the sidebar is a full overlay, so navigating from it must also close it —
// otherwise the overlay keeps covering the page you just picked. Remove buttons (×),
// the graph switcher and the collapse toggle don't navigate, so they don't close it.
$('#sidebar').addEventListener('click', e => {
  if (!document.body.classList.contains('sidebar-mobile') || !document.body.classList.contains('sidebar-open')) return;
  if (e.target.closest('.side-remove, #side-collapse, #graph-switcher')) return;
  if (!e.target.closest('a')) return;
  settings.sidebar = false;
  saveSettings();
  document.body.classList.remove('sidebar-open', 'sidebar-mobile');
});

// Sync popover (Roam-style): hovering the save-state chip shows what the sync is doing —
// online/offline, pending local ops, doc version and the server's last change.
{
  const chip = $('#save-state');
  let pop = null, refreshTimer = 0;
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const fill = () => {
    if (!pop) return;
    const offline = chip.classList.contains('offline');
    const saving = chip.classList.contains('saving');
    const pending = pendingOps.length + (dirty && !pendingOps.length ? 1 : 0);
    let lastServer = 0;
    if (doc) for (const id in doc.nodes) { const m = doc.nodes[id].m; if (m > lastServer) lastServer = m; }
    // en-GB pins day/month/year with slashes (01/08/2026), matching the Roam card
    const when = lastServer
      ? new Date(lastServer).toLocaleString('en-GB', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
      })
      : '—';
    const title = offline ? 'Offline — edits are kept here'
      : (saving || pending) ? 'Syncing…' : 'Everything is synced!';
    pop.innerHTML = `
      <div class="sync-pop-title">${title}</div>
      <hr>
      <div>Rhizome is <b>${offline ? 'offline' : 'online'}</b></div>
      <div><b>${pending}</b> pending local change${pending === 1 ? '' : 's'}</div>
      <div>Doc version <b>${esc(state.version ?? '—')}</b></div>
      <div>Last change in server:<br>${esc(when)}</div>`;
  };
  const show = () => {
    if (!matchMedia('(hover: hover) and (pointer: fine)').matches || pop) return;
    pop = document.createElement('div');
    pop.className = 'sync-pop';
    document.body.append(pop);
    fill();
    const r = chip.getBoundingClientRect();
    pop.style.top = r.bottom + 10 + 'px';
    pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
    pop.style.setProperty('--arrow-x', (r.left + r.width / 2 - pop.offsetLeft) + 'px');
    refreshTimer = setInterval(fill, 1000);   // tick while visible
  };
  const hide = () => {
    clearInterval(refreshTimer);
    pop?.remove();
    pop = null;
  };
  chip.addEventListener('mouseenter', show);
  chip.addEventListener('mouseleave', hide);
}

/* ---------------- B. backlinks ---------------- */

window.renderBacklinks = function renderBacklinks() {
  if (!doc || state.zoom === HOME) { backlinksEl.hidden = true; return; }
  const target = state.zoom;
  const rows = [];
  for (const id of Object.keys(doc.nodes)) {
    if (id === target) continue;
    const n = doc.nodes[id];
    if (n.mirror === target || (n.text || '').includes('#/n/' + target)) {
      const pathIds = ancestorsOf(id).filter(a => a !== ROOT);
      rows.push({
        id: n.mirror === target ? (parentOf(id) || id) : id,
        label: n.mirror === target ? 'mirrored in ' + (plainOf(N(parentOf(id) || id)?.text || '').trim() || 'Untitled')
          : (plainOf(n.text).trim() || 'Untitled'),
        path: pathIds.map(a => plainOf(N(a).text).trim() || 'Untitled').join(' › '),
      });
    }
  }
  if (!rows.length) { backlinksEl.hidden = true; return; }
  backlinksEl.hidden = false;
  backlinksEl.innerHTML = '<h3>Linked from</h3>';
  for (const r of rows.slice(0, 30)) {
    const div = document.createElement('div');
    div.className = 'backlink-row';
    const a = document.createElement('a');
    a.href = '#/n/' + r.id;
    a.textContent = '↩ ' + r.label.slice(0, 80);
    div.append(a);
    if (r.path) {
      const span = document.createElement('span');
      span.className = 'backlink-path';
      span.textContent = r.path.slice(0, 90);
      div.append(span);
    }
    backlinksEl.append(div);
  }
};

/* ---------------- C. caret popovers (slash / tags / dates) ---------------- */

let caretPop = null;   // { type, ctx, start, items, active, el }
let pendingSlash = null;
let savedDateRange = null;

window.caretPopOpen = () => !!caretPop;

window.closeCaretPop = function closeCaretPop() {
  caretPop?.el?.remove();
  caretPop = null;
};

// a pop opened by wrapping a selection in [[ ]] / (( )) — see the bracket-wrap branch in app.js
window.markCaretPopPassive = function markCaretPopPassive() { if (caretPop) caretPop.passive = true; };

// A pop belongs to the caret that opened it. The caret can move without an input event —
// arrow keys, Home/End, a click elsewhere in the line — and the pop would then swallow
// Enter/Escape/arrows for a token that is no longer under the caret, stranding the editor.
// So re-check the token on every selection change and close the pop once it no longer holds.
document.addEventListener('selectionchange', () => {
  if (!caretPop || caretPop.type === 'date') return;
  const el = caretPop.ctx.el;
  if (document.activeElement !== el) return;   // handled by the focusout listener below
  const off = caretOffsetIn(el);
  if (off === null || off <= caretPop.start) { window.closeCaretPop(); return; }
  const before = (el.textContent || '').slice(0, off);
  const ok = caretPop.type === 'slash' ? before.slice(caretPop.start).startsWith('/')
    : caretPop.type === 'tag' ? /[#@][\p{L}\p{N}_\-/]*$/u.test(before)
      : caretPop.type === 'linkpop' ? /\[\[[^\]\n]*$/.test(before)
        : caretPop.type === 'blockref' ? /\(\([^()\n]*$/.test(before)
          : caretPop.type === 'queryop' ? !!queryOpContext(before)
            : true;
  if (!ok) window.closeCaretPop();
});

// focus left the line the pop was opened for → the pop is stale (its picks would edit a line
// the user has left, and its key handling would eat Enter/arrows in the new one)
document.addEventListener('focusout', () => {
  setTimeout(() => {
    if (caretPop && caretPop.type !== 'date' && document.activeElement !== caretPop.ctx.el) window.closeCaretPop();
  }, 0);
});

function caretViewportRect() {
  const sel = getSelection();
  if (!sel.rangeCount) return null;
  const r = sel.getRangeAt(0).cloneRange();
  r.collapse(false);
  let rect = r.getClientRects()[0] || r.getBoundingClientRect();
  if (!rect || (rect.top === 0 && rect.left === 0)) {
    const el = sel.anchorNode?.parentElement;
    if (el) rect = el.getBoundingClientRect();
  }
  return rect;
}

function openCaretPop(type, ctx, start, extra = {}) {
  window.closeCaretPop();
  currentPopover?.remove();
  currentPopover = null;
  const el = document.createElement('div');
  el.className = 'popover caret-pop';
  document.body.append(el);
  caretPop = { type, ctx, start, items: [], active: 0, el, ...extra };
  positionCaretPop();
  refreshCaretPop('');
}

function positionCaretPop() {
  if (!caretPop) return;
  const rect = caretViewportRect();
  // positionPopover only reads anchor.getBoundingClientRect(), so a fixed caret rect serves as the anchor
  if (rect) positionPopover(caretPop.el, { getBoundingClientRect: () => rect });
}

function renderCaretItems(items, onPick, emptyMsg) {
  const el = caretPop.el;
  el.innerHTML = '';
  caretPop.items = items;
  caretPop.active = 0;
  caretPop.onPick = onPick;
  if (!items.length) {
    el.innerHTML = `<div class="jump-empty">${escHtml(emptyMsg || 'No matches')}</div>`;
    return;
  }
  items.forEach((it, i) => {
    const b = document.createElement('button');
    b.className = 'pop-item' + (i === 0 ? ' active' : '');
    // rhizome: Roam row layout — label left, keyboard hint and icon right
    // type indicator: a text chip (Page / Journal / Block …) when set, else the legacy icon glyph
    const right = it.chip != null
      ? `<span class="pop-chip${it.chipAccent ? ' accent' : ''}">${escHtml(it.chip)}</span>`
      : `<span class="ic">${it.icon || '•'}</span>`;
    const cnt = it.count != null ? `<sup class="pop-count" title="${it.count} linked reference${it.count === 1 ? '' : 's'}">${it.count}</sup>` : '';
    b.innerHTML = `<span class="pop-label">${escHtml(it.label)}${cnt}</span>${it.hint ? `<span class="kbd-hint">${escHtml(it.hint)}</span>` : ''}${right}`;
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', () => onPick(it));
    el.append(b);
  });
  positionCaretPop();
}

function slashCommands(ctx) {
  const id = ctx.id;
  const cmds = [];
  const fmtCmd = (label, icon, fmt, hint) => ({
    label, icon, hint,
    fn: () => opSetFormat(id, fmt),
  });
  if (ctx.field === 'text') {
    cmds.push(
      fmtCmd('Heading 1', 'H₁', 'h1', '# '),
      fmtCmd('Heading 2', 'H₂', 'h2', '## '),
      fmtCmd('Heading 3', 'H₃', 'h3', '### '),
      fmtCmd('To-do', icon('checkbox'), 'todo', '[] '),
      fmtCmd('Numbered list', '1.', 'number', '1. '),
      fmtCmd('Quote', icon('quotes'), 'quote', '> '),
      fmtCmd('Code block', '{ }', 'codeblock', '```'),
      fmtCmd('Divider', '—', 'divider', '---'),
      fmtCmd('Board (kanban)', icon('dashboard'), 'board'),
      fmtCmd('Paragraph', icon('paragraph'), 'p'),
      fmtCmd('Bullet (reset)', '•', 'bullet'),
    );
  }
  if (ctx.field === 'text') cmds.push(...(window.rhizomeSlashCommands?.(ctx, caretPop?.start ?? null) || []));
  cmds.push({ label: 'Date…', icon: icon('calendar'), hint: '!!', fn: () => openDatePop(ctx) });
  if (ctx.field === 'text') {
    // template inserts first, so typing "/template" ranks insertion above "Save as template"
    for (const tpl of getTemplates().slice(0, 6)) {
      cmds.push({ label: 'Template: ' + tpl.label, icon: icon('template'), fn: () => insertTemplate(tpl.id, ctx) });
    }
    cmds.push(
      { label: 'Add note', icon: '≡', fn: () => opAddNote(ctx) },
      { label: 'Complete', icon: '✓', hint: 'Ctrl+Enter', fn: () => opToggleDone(id) },
      { label: 'Duplicate', icon: icon('copy'), hint: 'Ctrl+D', fn: () => opDuplicate(id) },
      { label: 'Attach file', icon: icon('attachment'), fn: () => attachTo(id) },
      { label: 'Comment', icon: icon('chat'), fn: () => { const it = elById.get(id); window.showComments(it?.querySelector('.content') || document.body, id); } },
      { label: 'Count items', icon: '#', fn: () => opCount(id) },
      { label: 'Move to…', icon: icon('arrow--right'), fn: () => openNodePicker('Move to…', t => moveItemTo(id, t), subtreeOf(id)) },
      { label: 'Move to Today', icon: icon('calendar'), fn: () => moveItemToDay(id, dateOffset(0)) },
      { label: 'Move to Tomorrow', icon: icon('calendar'), fn: () => moveItemToDay(id, dateOffset(1)) },
      { label: 'Move to Next Week', icon: icon('calendar'), fn: () => moveItemToDay(id, dateOffset(7)) },
      { label: 'Move to Date…', icon: icon('calendar'), fn: () => pickDate(nodeAnchor(id), iso => moveItemToDay(id, iso)) },
      { label: 'Mirror', icon: icon('intersect'), hint: 'Alt+Shift+M', fn: () => opMirror(id) },
      { label: 'Mirror here…', icon: icon('intersect'), fn: () => mirrorHere(id) },
      { label: 'Mirror to…', icon: icon('intersect'), fn: () => openNodePicker('Mirror to…', t => mirrorItemTo(id, t), subtreeOf(id)) },
      { label: 'Mirror to Today', icon: icon('intersect'), fn: () => mirrorItemToDate(id, dateOffset(0)) },
      { label: 'Mirror to Date…', icon: icon('intersect'), fn: () => pickDate(nodeAnchor(id), iso => mirrorItemToDate(id, iso)) },
      { label: 'Sort A → Z', icon: icon('arrow--down'), fn: () => opSort(id, 1) },
      { label: 'Sort Z → A', icon: icon('arrow--up'), fn: () => opSort(id, -1) },
      { label: 'Expand all', icon: icon('chevron--down'), fn: () => setSubtreeCollapsed(id, false) },
      { label: 'Collapse all', icon: icon('chevron--right'), fn: () => setSubtreeCollapsed(id, true) },
      { label: 'Save as template', icon: icon('template'), fn: () => saveAsTemplate(id) },
      { label: 'Export…', icon: icon('download'), fn: () => exportNodePop(nodeAnchor(id), id) },
      { label: 'Copy link', icon: icon('link'), hint: 'Alt+Shift+L', fn: () => { navigator.clipboard?.writeText(location.origin + location.pathname + '#/n/' + id); showToast('Link copied'); } },
    );
    if (state.aiEnabled && !SHARE_TOKEN) {
      cmds.push({ label: 'Ask AI…', icon: icon('magic-wand--filled'), fn: () => askAI(id) });
      for (const [label, instr] of AI_PRESETS) cmds.push({ label, icon: icon('magic-wand--filled'), fn: () => aiRun(id, instr) });
      if (state.aiModels.length > 1) cmds.push({ label: 'AI model: ' + state.aiModel, icon: icon('magic-wand--filled'), hint: 'switch', fn: () => { cycleAiModel(); showToast('AI model → ' + state.aiModel); } });
    }
    if (!SHARE_TOKEN) cmds.push({ label: 'Share', icon: icon('share'), fn: () => showSharePop(nodeAnchor(id), id) });
    cmds.push({ label: 'Delete', icon: icon('trash-can'), fn: () => opDelete(id) });
  }
  cmds.push({ label: 'Present', icon: icon('play--filled'), fn: () => startPresent() });
  return cmds;
}

function refreshCaretPop(query) {
  if (!caretPop) return;
  const q = query.toLowerCase();
  if (caretPop.type === 'slash') {
    const items = slashCommands(caretPop.ctx).filter(c => c.label.toLowerCase().includes(q));
    renderCaretItems(items.slice(0, 12), it => runSlashCommand(it), 'No matching commands');
  } else if (caretPop.type === 'tag') {
    // q is everything typed after the # / @ sigil, regardless of the prefix length at open
    const needle = (caretPop.prefix[0] + q).toLowerCase();
    const all = collectTags().filter(t => t.toLowerCase().startsWith(needle) && t.toLowerCase() !== needle);
    renderCaretItems(all.slice(0, 8).map(t => ({ label: t, icon: t[0] === '@' ? '@' : '#', count: tagCounts.get(t) || 0, tag: t })),
      it => pickTag(it.tag), '');
    if (!all.length) window.closeCaretPop();
  } else if (caretPop.type === 'linkpop') {
    // rhizome: [[ searches pages and day pages like Roam (Ctrl+K links arbitrary items);
    // use the original-case `query` for the new-page title, `q` only for matching
    const found = searchPages(query, 8).filter(it => it.id !== caretPop.ctx.id);
    // linked-reference count per suggestion (one pass over the doc for all of them), shown like Roam
    const counts = collectLinkedRefs(new Set(found.map(f => f.id)));
    const items = found.map(it => ({ label: it.plain.slice(0, 60), chip: it.day ? 'Journal' : it.alias ? 'Alias' : 'Page', chipAccent: !it.alias, count: (counts.get(it.id) || []).length, linkId: it.id }));
    if (query.trim() && !found.some(f => f.plain.trim().toLowerCase() === query.trim().toLowerCase())) {
      items.push({ label: `Create page “${query.trim().slice(0, 40)}”`, chip: 'New', chipAccent: true, create: query.trim() });
    }
    renderCaretItems(items, it => pickLink(it), 'Search for a page — type to create one');
  } else if (caretPop.type === 'blockref') {
    const found = searchNodes(query, 8).filter(it => it.id !== caretPop.ctx.id);
    const items = found.map(it => ({ label: it.plain.slice(0, 60), chip: 'Block', path: it.path, blockId: it.id }));
    renderCaretItems(items, it => pickBlockRef(it), query.trim() ? 'No matching blocks' : 'Search for a block to reference');
  } else if (caretPop.type === 'queryop') {
    const items = QUERY_OPS.filter(o => o.match.startsWith(q)).slice(0, 12);
    renderCaretItems(items.map(o => ({ label: o.label, chip: 'Query', op: o })), it => pickQueryOp(it.op), 'No matching query operator');
    if (!items.length) window.closeCaretPop();
  }
}

// (( inline block reference: insert a live reference to a single block. The line is
// being edited, so insert the raw ((id)) source; on blur decorate fills it with the
// target's current text. Stored (via serialize) as an empty <a class="block-ref">.
function pickBlockRef(it) {
  const { ctx, start } = caretPop;
  let caret = caretOffsetIn(ctx.el) ?? start;
  if ((ctx.el.textContent || '').slice(caret, caret + 2) === '))') caret += 2; // consume the auto-closed ))
  window.closeCaretPop();
  if (!doc.nodes[it.blockId]) return;
  snapshot();
  selectPlainRange(ctx.el, start, caret);
  const sel = getSelection();
  const r = sel.getRangeAt(0);
  r.deleteContents();
  const src = document.createTextNode('((' + it.blockId + '))');
  insertInlineAtCaret(sel, r, src);
  scheduleCommit(ctx.el);
  markDirty();
}

function deletePlainRange(el, from, to) {
  // delete plain-text offsets [from, to) inside el
  const range = document.createRange();
  let remaining = from, endRemaining = to;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node, startSet = false, endSet = false;
  while ((node = walker.nextNode())) {
    const len = node.nodeValue.length;
    if (!startSet && remaining <= len) { range.setStart(node, remaining); startSet = true; }
    if (!startSet) remaining -= len;
    if (!endSet && endRemaining <= len) { range.setEnd(node, endRemaining); endSet = true; break; }
    if (!endSet) endRemaining -= len;
  }
  if (startSet && endSet) range.deleteContents();
}

function runSlashCommand(it) {
  const { ctx, start } = caretPop;
  const caret = caretOffsetIn(ctx.el) ?? start;
  window.closeCaretPop();
  snapshot();
  deletePlainRange(ctx.el, start, caret);
  commitActiveText();
  it.fn();
}

let tagCache = null;
let tagCacheAt = 0;
let tagCounts = new Map();   // tag → how many times it's used (for the # autocomplete count, Roam-style)

function collectTags() {
  if (tagCache && Date.now() - tagCacheAt < 5000) return tagCache;
  const counts = new Map();
  for (const id of Object.keys(doc.nodes)) {
    const txt = plainOf(doc.nodes[id].text) + ' ' + (doc.nodes[id].note || '');
    for (const m of txt.matchAll(/(^|[\s(])([#@][\p{L}\p{N}_][\p{L}\p{N}_\-\/]*)/gu)) {
      counts.set(m[2], (counts.get(m[2]) || 0) + 1);
    }
  }
  tagCounts = counts;
  tagCache = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
  tagCacheAt = Date.now();
  return tagCache;
}

function pickTag(tag) {
  const { ctx, start } = caretPop;
  const caret = caretOffsetIn(ctx.el) ?? start;
  window.closeCaretPop();
  deletePlainRange(ctx.el, start, caret);
  document.execCommand('insertText', false, tag + ' ');
  scheduleCommit(ctx.el);
}

// Autocomplete for the live-query DSL, offered when you type `{` inside a {{query:…}} block.
// `insert` is the snippet dropped in; `back` moves the caret left that many chars (into an
// empty container/value); `match` is the keyword the typed prefix is filtered against.
const QUERY_OPS = [
  { label: '{and: … }  — all of', insert: '{and: }', back: 1, match: 'and' },
  { label: '{or: … }  — any of', insert: '{or: }', back: 1, match: 'or' },
  { label: '{not: … }  — exclude', insert: '{not: }', back: 1, match: 'not' },
  { label: '{between: [[A]] [[B]]}  — date range', insert: '{between: }', back: 1, match: 'between' },
  { label: '{is:todo}', insert: '{is:todo}', match: 'is:todo' },
  { label: '{is:done}', insert: '{is:done}', match: 'is:done' },
  { label: '{has:image}', insert: '{has:image}', match: 'has:image' },
  { label: '{has:link}', insert: '{has:link}', match: 'has:link' },
  { label: '{has:date}', insert: '{has:date}', match: 'has:date' },
  { label: '{highlight: … }', insert: '{highlight:}', back: 1, match: 'highlight' },
  { label: '{created:7d}', insert: '{created:7d}', match: 'created' },
  { label: '{changed:7d}', insert: '{changed:7d}', match: 'changed' },
  { label: '{date:this week}', insert: '{date:this week}', match: 'date' },
  { label: '{day-of-week:monday}', insert: '{day-of-week:monday}', match: 'day-of-week' },
  { label: '{link: … }', insert: '{link:}', back: 1, match: 'link' },
  { label: '{namespace: … }  — pages under Foo/', insert: '{namespace:}', back: 1, match: 'namespace' },
  { label: '{text:bold}', insert: '{text:bold}', match: 'text' },
  { label: '{view:table}', insert: '{view:table}', match: 'view:table' },
  { label: '{view:board}', insert: '{view:board}', match: 'view:board' },
  { label: '{view:calendar}', insert: '{view:calendar}', match: 'view:calendar' },
  { label: '{group: … }  — board columns by attribute', insert: '{group:}', back: 1, match: 'group' },
  { label: '{cols: … }  — table attribute columns', insert: '{cols:}', back: 1, match: 'cols' },
];

function pickQueryOp(op) {
  const { ctx, start } = caretPop;
  const caret = caretOffsetIn(ctx.el) ?? start;
  window.closeCaretPop();
  deletePlainRange(ctx.el, start, caret);   // remove the typed `{prefix` (nothing right after `{{query:`)
  document.execCommand('insertText', false, op.insert);
  if (op.back) { const sel = getSelection(); for (let i = 0; i < op.back; i++) sel.modify('move', 'backward', 'character'); }
  scheduleCommit(ctx.el);
}

// Where a query-operator token begins inside a {{query:…}} block (for the `{` autocomplete), or
// null. Fires right after `{{query:` (empty token → suggest all operators) and at any `{` that
// isn't the `{{` opener. `start` is the text offset the picked snippet replaces from.
function queryOpContext(before) {
  if (!/\{\{query:/.test(before)) return null;
  if (/\{\{query:\s*$/.test(before)) return { start: before.length, prefix: '' };
  const m = before.match(/\{([\p{L}:-]*)$/u);
  if (m) {
    const start = before.length - m[0].length;
    if (before[start - 1] !== '{') return { start, prefix: m[1] };   // skip the `{{` opener itself
  }
  return null;
}

// [[ inline linking: replace the typed "[[query" with a link to an item,
// creating the item if requested. Backlinks pick it up automatically.
function pickLink(it) {
  const { ctx, start } = caretPop;
  let caret = caretOffsetIn(ctx.el) ?? start;
  // rhizome: consume the auto-closed "]]" that sits right after the caret, so the
  // picked link replaces the whole "[[query]]" and leaves no stray brackets
  if ((ctx.el.textContent || '').slice(caret, caret + 2) === ']]') caret += 2;
  const txt = ctx.el.textContent || '';
  const sig = /[#@]/.test(txt[start - 1] || '') ? txt[start - 1] : ''; // #[[…]] / @[[…]] → tag
  window.closeCaretPop();
  snapshot();
  let linkId, label;
  if (it.create) {
    // rhizome: [[…]] creates (or reuses) a top-level page, never a child here
    linkId = getOrCreatePage(it.create);
    label = it.create;
  } else {
    if (!doc.nodes[it.linkId]) return;
    linkId = it.linkId;
    label = plainOf(N(linkId).text).trim() || 'Untitled';
  }
  selectPlainRange(ctx.el, start - (sig ? 1 : 0), caret);
  const sel = getSelection();
  const r = sel.getRangeAt(0);
  r.deleteContents();
  const a = window.makePageAnchor(linkId, label, sig);
  insertInlineAtCaret(sel, r, a);
  scheduleCommit(ctx.el);
  markDirty();
  // rhizome: while the line stays focused it goes straight back to markdown source, where
  // "[[Name]]" is longer than the anchor just inserted — so the caret has to be counted in
  // source characters to stay behind the finished link instead of sliding into it.
  if (it.create) {
    // make the freshly created item visible (page + sidebar) without losing the caret
    const off = (sourceCaretOffsets(ctx.el) || [])[0];
    commitActiveText();
    renderPage();
    if (off !== undefined) focusItem(ctx.id, ctx.field, off);
  } else {
    commitActiveText(true);   // reveal the source now, not on the debounce (it moves the caret)
  }
}

window.slashWillOpen = function slashWillOpen(ctx, offset) {
  pendingSlash = { id: ctx.id, field: ctx.field, start: offset };
};

window.editorInputHook = function editorInputHook(ctx) {
  // a live selection means the caret isn't a typing position (e.g. bracket-wrapping keeps
  // the text selected) — token scans would misfire and suggest everything
  const _sel = getSelection();
  if (_sel.rangeCount && !_sel.getRangeAt(0).collapsed) { window.closeCaretPop(); return; }
  if (caretPop) caretPop.passive = false;   // typing into an open pop makes it a real query again
  // open slash menu right after '/' lands in the DOM
  if (pendingSlash && pendingSlash.id === ctx.id && pendingSlash.field === ctx.field) {
    const start = pendingSlash.start;
    pendingSlash = null;
    openCaretPop('slash', ctx, start);
    return;
  }
  const off = caretOffsetIn(ctx.el);
  if (off === null) { window.closeCaretPop(); return; }
  const before = (ctx.el.textContent || '').slice(0, off);

  if (caretPop && caretPop.type === 'slash') {
    if (off <= caretPop.start || !before.slice(caretPop.start).startsWith('/')) { window.closeCaretPop(); }
    else refreshCaretPop(before.slice(caretPop.start + 1, off));
    return;
  }
  if (caretPop && caretPop.type === 'tag') {
    const m = before.match(/([#@][\p{L}\p{N}_\-\/]*)$/u);
    if (!m || off <= caretPop.start) { window.closeCaretPop(); return; }
    refreshCaretPop(before.slice(caretPop.start + 1, off));
    return;
  }
  if (caretPop && caretPop.type === 'linkpop') {
    const m = before.match(/\[\[([^\]\n]*)$/);
    if (!m || off <= caretPop.start) { window.closeCaretPop(); }
    else refreshCaretPop(m[1]);
    return;
  }
  if (caretPop && caretPop.type === 'blockref') {
    const m = before.match(/\(\(([^()\n]*)$/);
    if (!m || off <= caretPop.start) { window.closeCaretPop(); }
    else refreshCaretPop(m[1]);
    return;
  }
  if (caretPop && caretPop.type === 'queryop') {
    const c = queryOpContext(before);
    if (!c) { window.closeCaretPop(); return; }
    caretPop.start = c.start;   // may shift from the {{query: caret to a typed `{`
    refreshCaretPop(c.prefix);
    return;
  }

  // reveal-on-focus: typed-out [[title]], [text](url) and inline **bold**/*italic*/`code`/etc.
  // are left as raw editable markdown while the line is focused; they're resolved to stored HTML
  // on commit (resolveEditSource in app.js). Only the [[ / (( autocomplete popups act live below.

  // [[ → internal-link autocomplete
  const lm = before.match(/\[\[([^\]\n]*)$/);
  if (lm && ctx.field === 'text' && fmtOf(ctx.id) !== 'codeblock') {
    openCaretPop('linkpop', ctx, off - lm[0].length);
    refreshCaretPop(lm[1]);
    clearDateSuggest();
    return;
  }

  // (( → block-reference picker (inline reference to a single block)
  const bm = before.match(/\(\(([^()\n]*)$/);
  if (bm && ctx.field === 'text' && fmtOf(ctx.id) !== 'codeblock') {
    openCaretPop('blockref', ctx, off - bm[0].length);
    refreshCaretPop(bm[1]);
    clearDateSuggest();
    return;
  }

  // {{query:… / { → live-query operator autocomplete (right after `{{query:` and at each `{`)
  const qc = (ctx.field === 'text' && fmtOf(ctx.id) !== 'codeblock') ? queryOpContext(before) : null;
  if (qc) {
    openCaretPop('queryop', ctx, qc.start);
    refreshCaretPop(qc.prefix);
    clearDateSuggest();
    return;
  }

  // ``` → code block
  if (ctx.field === 'text' && before === '```' && fmtOf(ctx.id) !== 'codeblock') {
    ctx.el.textContent = ''; // opSetFormat re-serializes this element via commitActiveText
    N(ctx.id).text = '';
    opSetFormat(ctx.id, 'codeblock');
    return;
  }

  // '!!' → date picker
  if (before.endsWith('!!') && ctx.field === 'text' && fmtOf(ctx.id) !== 'codeblock') {
    deletePlainRange(ctx.el, off - 2, off);
    scheduleCommit(ctx.el);
    openDatePop(ctx);
    return;
  }

  // '#'/'@' → tag autocomplete
  const tm = before.match(/(^|[\s(])([#@][\p{L}\p{N}_\-\/]*)$/u);
  if (tm && ctx.field === 'text' && fmtOf(ctx.id) !== 'codeblock') {
    const start = off - tm[2].length;
    const prefix = tm[2];
    if (collectTags().some(t => t.toLowerCase().startsWith(prefix.toLowerCase()) && t.length > prefix.length)) {
      openCaretPop('tag', ctx, start, { prefix });
      refreshCaretPop(prefix.slice(1));
      clearDateSuggest();
      return;
    }
  }

  // natural-language date: typing "today"/"next thu"/"oct 7" offers Tab → date
  if (fmtOf(ctx.id) !== 'codeblock') maybeDateSuggest(ctx);
};

// move the caret past the auto-closed "]]" / "))" sitting right after it, so the key that
// dismissed a passive pop (Enter, ArrowDown, …) acts on a finished [[link]], not inside it
function caretSkipPastClose() {
  const el = caretPop.ctx.el;
  if (document.activeElement !== el) return;
  const off = caretOffsetIn(el);
  if (off === null) return;
  const close = caretPop.type === 'blockref' ? '))' : ']]';
  if ((el.textContent || '').slice(off, off + 2) !== close) return;
  const sel = getSelection();
  sel.modify('move', 'forward', 'character');
  sel.modify('move', 'forward', 'character');
}

window.caretPopKeydown = function caretPopKeydown(e) {
  if (!caretPop) return false;
  // a passive pop (opened by wrapping existing text in brackets) already has its answer —
  // these keys mean "I'm done", so dismiss and let the editor handle them normally
  if (caretPop.passive && ['Enter', 'Tab', 'ArrowDown', 'ArrowUp', 'Escape'].includes(e.key)) {
    caretSkipPastClose();   // leaves the caret behind the finished [[link]], never inside it
    window.closeCaretPop();
    if (e.key === 'Escape') { e.preventDefault(); return true; }   // Escape only dismisses the pop
    return false;
  }
  const pick = () => {
    const it = caretPop.items[caretPop.active];
    if (it && caretPop.onPick) caretPop.onPick(it);
    else window.closeCaretPop();
  };
  if (e.key === 'Tab') { e.preventDefault(); pick(); return true; } // Tab confirms, like Enter
  return listNavKey(e, {
    rowSel: '.pop-item', container: caretPop.el,
    count: () => caretPop.items.length,
    getActive: () => caretPop.active, setActive: v => { caretPop.active = v; },
    onEscape: () => window.closeCaretPop(),
    onEnter: pick,
  });
};

/* ---------------- D. date picker ---------------- */

const DATE_QUICK_PICKS = [['Today', 0], ['Tomorrow', 1], ['Next week', 7], ['In 2 weeks', 14], ['Next month', 30]];

// the quick-pick row + calendar input shared by both date pickers; calls onPick(iso)
function buildDatePicker(onPick, onEscape) {
  if (window.buildRoamCalendar) return window.buildRoamCalendar(onPick, onEscape); // rhizome
  const frag = document.createDocumentFragment();
  const quick = document.createElement('div');
  quick.className = 'quick';
  for (const [label, days] of DATE_QUICK_PICKS) {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('mousedown', e => e.preventDefault()); // keep the editor's selection
    b.addEventListener('click', () => onPick(dateOffset(days)));
    quick.append(b);
  }
  const input = document.createElement('input');
  input.type = 'date';
  input.value = dateOffset(0);
  const apply = () => { if (input.value) onPick(input.value); };
  input.addEventListener('change', apply);
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); apply(); }
    else if (e.key === 'Escape' && onEscape) { e.preventDefault(); onEscape(); }
  });
  frag.append(quick, input);
  return frag;
}

function openDatePop(ctx) {
  window.closeCaretPop();
  const sel = getSelection();
  savedDateRange = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  const el = document.createElement('div');
  el.className = 'popover caret-pop datepick';
  el.append(buildDatePicker(
    iso => insertDate(ctx, iso),
    () => { window.closeCaretPop(); focusItem(ctx.id, ctx.field === 'title' ? 'title' : 'text', 'end'); },
  ));
  document.body.append(el);
  caretPop = { type: 'date', ctx, items: [], active: 0, el, onPick: null };
  positionCaretPop();
}

// insert an inline node at the collapsed range, add a trailing space, leave the caret after it
function insertInlineAtCaret(sel, r, node) {
  const space = document.createTextNode(' ');
  r.insertNode(space);
  r.insertNode(node);
  const after = document.createRange();
  after.setStartAfter(space);
  after.collapse(true);
  sel.removeAllRanges();
  sel.addRange(after);
}

// a date pill element: single ISO, or a range when iso2 is given
function makeTimePill(iso, iso2) {
  const time = document.createElement('time');
  time.setAttribute('datetime', iso2 ? `${iso}/${iso2}` : iso);
  time.textContent = iso2 ? `${formatDate(iso)} – ${formatDate(iso2)}` : formatDate(iso);
  return time;
}

function insertDate(ctx, iso) {
  window.closeCaretPop();
  const sel = getSelection();
  if (savedDateRange && ctx.el.contains(savedDateRange.startContainer)) {
    sel.removeAllRanges();
    sel.addRange(savedDateRange);
  } else {
    setCaretOffset(ctx.el, 'end');
  }
  savedDateRange = null;
  snapshot();
  const r = getSelection().getRangeAt(0);
  r.collapse(false);
  insertInlineAtCaret(sel, r, dayLinkEl(iso)); // rhizome: a day-page link, not a pill
  scheduleCommit(ctx.el);
}

/* ---------------- D2. node picker (Move To… / Mirror To…) ---------------- */

function openNodePicker(title, onPick, exclude) {
  commitActiveText();
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `<div class="jump" role="dialog" aria-label="${escAttr(title)}">
    <input class="np-input" placeholder="${escAttr(title)}" autocomplete="off" spellcheck="false">
    <div class="jump-results np-results"></div>
    <div class="jump-foot">↑↓ navigate · Enter to choose · Esc to cancel</div></div>`;
  document.body.append(overlay);
  const input = $('.np-input', overlay);
  const results = $('.np-results', overlay);
  let items = [], active = 0;
  const excluded = new Set(exclude || []);
  const render = q => {
    const home = { id: HOME, plain: SHARE_TOKEN ? crumbLabel(HOME) : 'Home', path: '', score: 0 };
    const found = searchNodes(q, 40).filter(it => !excluded.has(it.id));
    items = (q.trim() ? found : [home, ...found]).slice(0, 18);
    active = 0;
    results.innerHTML = '';
    items.forEach((it, i) => {
      results.append(jumpRow(it, i === 0, () => { close(); onPick(it.id); }));
    });
  };
  const close = () => overlay.remove();
  input.addEventListener('input', () => render(input.value));
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    listNavKey(e, {
      rowSel: '.jump-row', container: results,
      count: () => items.length,
      getActive: () => active, setActive: v => { active = v; },
      onEscape: close,
      onEnter: () => { if (items[active]) { close(); onPick(items[active].id); } },
    });
  });
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
  render('');
  input.focus();
}

function moveItemTo(id, targetParent) {
  if (targetParent === id || isAncestor(id, targetParent)) { showToast("Can't move an item into itself"); return; }
  snapshot();
  N(targetParent).collapsed = false;
  moveNode(id, targetParent, kidsOf(targetParent).length);
  renderPage();
  focusItem(id, 'text', 'end');
  markDirty();
  showToast('Moved');
}

function mirrorItemTo(id, targetParent) {
  if (targetParent === id || isAncestor(id, targetParent)) { showToast("Can't mirror into itself"); return; }
  snapshot();
  const target = isMirror(id) ? (mirrorTarget(id) || id) : id;
  const mid = makeNode('', { mirror: target, collapsed: true }); // start folded: no subtree wall
  N(targetParent).collapsed = false;
  insertAt(targetParent, kidsOf(targetParent).length, mid);
  renderPage();
  markDirty();
  // the mirror lands at the bottom of the target — show it, or say where it went
  const el = elById.get(mid);
  const where = `Mirror created in “${crumbLabel(targetParent)}”`;
  if (el) {
    el.classList.add('entering');
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    showToast(where);
  } else {
    showToast(where, { label: 'Show', fn: () => zoomTo(targetParent) });
  }
}

// Workflowy-style "Mirror here": pick any item and a live mirror of it appears at the
// cursor — an empty bullet converts in place, anything else gains it as the next sibling.
// (mirrorItemTo is the opposite direction: push a mirror of THIS item somewhere else.)
function mirrorHere(id) {
  openNodePicker('Mirror here…', picked => {
    if (!N(picked) || !N(id)) return;
    snapshot();
    const target = isMirror(picked) ? (mirrorTarget(picked) || picked) : picked;
    const n = N(id);
    let mid = id;
    if (!isMirror(id) && !plainOf(n.text).trim() && !kidsOf(id).length && !(n.note || '').trim()) {
      recOld(id);
      n.text = '';
      n.mirror = target;
      n.collapsed = true; // start folded: no subtree wall
      touch(id);
      mirrorsDirty = true;
    } else {
      mid = makeNode('', { mirror: target, collapsed: true });
      insertAt(parentOf(id), kidsOf(parentOf(id)).indexOf(id) + 1, mid);
    }
    renderPage();
    markDirty();
    const el = elById.get(mid);
    if (el) { el.classList.add('entering'); el.scrollIntoView({ block: 'nearest' }); }
    showToast(`Mirror of “${crumbLabel(target)}”`);
  }, [id]);
}

// sets/replaces a date pill on an item (Move to Today / Tomorrow / Next Week)

function dateOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return isoOf(d);
}

const nodeAnchor = id => elById.get(id)?.querySelector(':scope > .row .content') || document.body;

// mirror an item under a calendar-journal day (creating the day on demand)
function mirrorItemToDate(id, iso) {
  if (!doc.nodes[ROOT]) { showToast("The calendar isn't available in a shared view"); return; }
  mirrorItemTo(id, ensureDay(iso));
}

// count of descendant items (and how many are complete)
function opCount(id) {
  let items = 0, done = 0;
  const walk = x => { for (const c of kidsOf(x)) { items++; if (N(c).done) done++; walk(c); } };
  walk(contentIdOf(id)); // a mirror counts its target's subtree
  showToast(items ? `${items} item${items === 1 ? '' : 's'} below this${done ? ` · ${done} complete` : ''}` : 'No items below this');
}

// expand or collapse every descendant of an item at once
function setSubtreeCollapsed(id, collapsed) {
  if (state.readOnly) return;
  commitActiveText();
  snapshot();
  for (const x of subtreeOf(contentIdOf(id))) if (hasKids(x)) { recOld(x); N(x).collapsed = collapsed; }
  if (collapsed) { recOld(id); N(id).collapsed = false; } // keep the item itself open so the effect is visible
  touch(id);
  renderPage();
  markDirty();
}

// a date chooser (quick picks + calendar input) that calls back with an ISO date
function pickDate(anchor, cb) {
  openPopover(anchor, pop => {
    pop.classList.add('datepick');
    pop.append(buildDatePicker(iso => { closeAllPopovers(); cb(iso); }));
    setTimeout(() => pop.querySelector('input')?.focus(), 30);
  });
}

// export a single item's subtree (the doc-wide exporters' per-node sibling)
function exportNode(id, format) {
  const stamp = new Date().toISOString().slice(0, 10);
  const base = (plainOf(N(id).text).trim().replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item').toLowerCase();
  const fn = `rhizome-${base}-${stamp}`;
  if (format === 'txt') download(`${fn}.txt`, 'text/plain', subtreeToText(id, 0));
  else if (format === 'md') download(`${fn}.md`, 'text/plain', subtreeToMarkdown(id, 0));
  else if (format === 'opml') download(`${fn}.opml`, 'text/xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>${escHtml(plainOf(N(id).text))}</title></head><body>\n${subtreeToOpml(id)}\n</body></opml>`);
  else {
    const ids = subtreeOf(id);
    const inSet = new Set(ids);
    const nodes = {};
    for (const x of ids) {
      const n = doc.nodes[x];
      if (n.mirror && !inSet.has(n.mirror)) {
        // the target stays behind — materialize the mirror's content so the export
        // never carries a dangling pointer
        const t = doc.nodes[n.mirror];
        const copy = { ...n, text: t ? t.text : '', note: t ? t.note ?? null : null, done: t ? !!t.done : false };
        delete copy.mirror;
        if (t && t.format) copy.format = t.format;
        nodes[x] = copy;
      } else nodes[x] = n;
    }
    download(`${fn}.json`, 'application/json', JSON.stringify({ root: id, nodes }, null, 1));
  }
}

function exportNodePop(anchor, id) {
  id = contentIdOf(id); // exporting a mirror exports the shared content + subtree
  openPopover(anchor, pop => {
    const t = document.createElement('div');
    t.className = 'pop-title';
    t.textContent = 'Export this item & children';
    pop.append(t);
    for (const [label, fmt] of [['Plain text', 'txt'], ['Markdown', 'md'], ['OPML', 'opml'], ['JSON', 'json']]) {
      pop.append(menuItem(label, icon('download'), () => exportNode(id, fmt)));
    }
  });
}

function insertTemplatePop(anchor, ctx) {
  const tpls = getTemplates();
  if (!tpls.length) { showToast('No templates yet — use “Save as template” first'); return; }
  openPopover(anchor, pop => {
    const t = document.createElement('div');
    t.className = 'pop-title';
    t.textContent = 'Insert template';
    pop.append(t);
    for (const tpl of tpls) pop.append(menuItem(tpl.label, icon('template'), () => insertTemplate(tpl.id, ctx)));
  });
}

/* ---------------- D3. natural-language date suggestion (type "today" → Tab) ---------------- */

let dateSuggest = null;  // { id, field, start, iso }
const dateHintEl = (() => {
  const el = document.createElement('div');
  el.className = 'date-hint';
  el.hidden = true;
  el.addEventListener('mousedown', e => e.preventDefault());  // keep the editor focused
  el.addEventListener('click', e => {
    if (!dateSuggest) return;
    if (e.target.closest('.dh-cal')) {
      // open the full picker: drop the typed phrase first, then pick a date there
      const sug = dateSuggest;
      clearDateSuggest();
      if (document.activeElement === sug.el && doc.nodes[sug.id]) {
        const off = caretOffsetIn(sug.el);
        if (off != null && off >= sug.start) {
          snapshot();
          selectPlainRange(sug.el, sug.start, off);
          getSelection().getRangeAt(0).deleteContents();
          scheduleCommit(sug.el);
        }
        openDatePop({ id: sug.id, field: sug.field, el: sug.el });
      }
    } else {
      window.applyDateSuggest();           // click anywhere else = convert now
    }
  });
  document.body.append(el);
  return el;
})();

window.dateSuggestActive = () => !!dateSuggest;

function clearDateSuggest() {
  if (!dateSuggest) return;
  dateSuggest = null;
  dateHintEl.hidden = true;
}
window.clearDateSuggest = clearDateSuggest;

function maybeDateSuggest(ctx) {
  // only where a <time> pill can render, and not while another caret pop is open
  if (window.caretPopOpen?.() || ctx.field === 'note' || ctx.field === 'zoom-note') { clearDateSuggest(); return; }
  const off = caretOffsetIn(ctx.el);
  if (off == null) { clearDateSuggest(); return; }
  const before = (ctx.el.textContent || '').slice(0, off);
  const hit = nlDate(before);
  if (!hit) { clearDateSuggest(); return; }
  dateSuggest = { id: ctx.id, field: ctx.field, el: ctx.el, start: hit.start, iso: hit.iso, iso2: hit.iso2 };
  const label = hit.iso2 ? `${formatDate(hit.iso)} – ${formatDate(hit.iso2)}` : formatDate(hit.iso);
  dateHintEl.innerHTML =
    `<div class="dh-row"><span class="dh-date">${escHtml(label)}</span>` +
    `<span class="dh-cal" title="Open date picker">${icon('calendar')}</span></div>` +
    `<div class="dh-foot">Press <kbd>Tab</kbd> or click here</div>`;
  dateHintEl.hidden = false;
  const rect = caretViewportRect();
  if (rect) {
    const pr = dateHintEl.getBoundingClientRect();
    dateHintEl.style.left = clamp(rect.left, 8, innerWidth - pr.width - 8) + 'px';
    dateHintEl.style.top = (rect.bottom + 7) + 'px';
  }
}

window.applyDateSuggest = function applyDateSuggest() {
  if (!dateSuggest) return false;
  const sug = dateSuggest;
  clearDateSuggest();
  if (document.activeElement !== sug.el || !doc.nodes[sug.id]) return false;
  const off = caretOffsetIn(sug.el);
  if (off == null || off < sug.start) return false;
  snapshot();
  selectPlainRange(sug.el, sug.start, off);          // select the typed phrase
  const sel = getSelection();
  const r = sel.getRangeAt(0);
  r.deleteContents();                                 // remove it
  // rhizome: a single date becomes a day-page link; ranges stay <time> pills
  insertInlineAtCaret(sel, r, sug.iso2 ? makeTimePill(sug.iso, sug.iso2) : dayLinkEl(sug.iso));
  scheduleCommit(sug.el);
  return true;
};

/* ---------------- E. inline formatting (fmtbar, colors, links) ---------------- */

const fmtbarEl = $('#fmtbar');

function selCtx() {
  const sel = getSelection();
  if (!sel.rangeCount) return null;
  const n = sel.anchorNode;
  const el = n instanceof Element ? n : n?.parentElement;
  return editableCtx(el);
}

const fmtbarUpdate = debounce(() => {
  if (state.readOnly) { fmtbarEl.hidden = true; return; }
  const sel = getSelection();
  if (!sel.rangeCount || sel.getRangeAt(0).collapsed) { fmtbarEl.hidden = true; return; }
  const ctx = selCtx();
  if (!ctx || ctx.field === 'note' || ctx.field === 'zoom-note' ||
      (ctx.field === 'text' && fmtOf(ctx.id) === 'codeblock')) {
    fmtbarEl.hidden = true;
    return;
  }
  if (!ctx.el.contains(sel.getRangeAt(0).endContainer)) { fmtbarEl.hidden = true; return; }
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  fmtbarEl.hidden = false;
  const pr = fmtbarEl.getBoundingClientRect();
  fmtbarEl.style.left = clamp(rect.left + rect.width / 2 - pr.width / 2, 8, innerWidth - pr.width - 8) + 'px';
  fmtbarEl.style.top = Math.max(8, rect.top - pr.height - 8) + 'px';
}, 120);

document.addEventListener('selectionchange', fmtbarUpdate);

function stripInlineIn(root, test) {
  let changed = true;
  while (changed) {
    changed = false;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node;
    while ((node = walker.nextNode())) {
      if (test(node)) {
        const parent = node.parentNode;
        while (node.firstChild) parent.insertBefore(node.firstChild, node);
        parent.removeChild(node);
        changed = true;
        break;
      }
    }
  }
}

function applyInline(spec, elOverride) {
  // spec: { tag, className, href, stripPrefix }
  const sel = getSelection();
  if (!sel.rangeCount || sel.getRangeAt(0).collapsed) return;
  const ctx = elOverride ? editableCtx(elOverride) : selCtx();
  if (!ctx) return;
  const range = sel.getRangeAt(0);
  if (!ctx.el.contains(range.commonAncestorContainer)) return;
  snapshot();
  const frag = range.extractContents();
  if (spec.stripPrefix) {
    stripInlineIn(frag, n => n.tagName === 'SPAN' && [...n.classList].some(c => c.startsWith(spec.stripPrefix)));
  }
  if (spec.tag) {
    stripInlineIn(frag, n => n.tagName === spec.tag.toUpperCase());
  }
  let inserted;
  if (spec.tag && !spec.removeOnly) {
    const wrap = document.createElement(spec.tag);
    if (spec.className) wrap.className = spec.className;
    if (spec.href) { wrap.setAttribute('href', spec.href); wrap.setAttribute('rel', 'noopener'); }
    wrap.append(frag);
    inserted = wrap;
    range.insertNode(wrap);
  } else {
    inserted = frag.firstChild;
    range.insertNode(frag);
  }
  if (inserted) {
    const r = document.createRange();
    try { r.selectNodeContents(inserted.nodeType === 1 ? inserted : ctx.el); } catch { r.selectNodeContents(ctx.el); }
    sel.removeAllRanges();
    sel.addRange(r);
  }
  scheduleCommit(ctx.el);
}

window.wrapSelectionTag = (tag, className, el) => applyInline({ tag, className }, el);

const COLOR_NAMES = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'gray'];
const COLOR_VALUES = {
  red: 'oklch(0.6 0.19 25)', orange: 'oklch(0.68 0.15 55)', yellow: 'oklch(0.75 0.13 92)',
  green: 'oklch(0.62 0.13 150)', blue: 'oklch(0.6 0.13 250)', purple: 'oklch(0.58 0.16 300)',
  pink: 'oklch(0.68 0.17 350)', gray: 'oklch(0.6 0.01 70)',
};

function showSwatches(anchor, prefix) {
  const range = getSelection().rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
  openPopover(anchor, pop => {
    const box = document.createElement('div');
    box.className = 'swatches';
    const none = document.createElement('button');
    none.className = 'swatch none';
    none.title = 'Remove';
    none.addEventListener('mousedown', e => e.preventDefault());
    none.addEventListener('click', () => {
      closeAllPopovers();
      if (range) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); }
      applyInline({ stripPrefix: prefix + '-', removeOnly: true });
    });
    box.append(none);
    for (const c of COLOR_NAMES) {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.style.background = COLOR_VALUES[c];
      b.title = c;
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => {
        closeAllPopovers();
        if (range) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); }
        applyInline({ tag: 'span', className: `${prefix}-${c}`, stripPrefix: prefix + '-' });
      });
      box.append(b);
    }
    pop.append(box);
  });
}

fmtbarEl.addEventListener('mousedown', e => e.preventDefault());
fmtbarEl.addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const cmd = btn.dataset.cmd;
  const ctx = selCtx();
  switch (cmd) {
    case 'bold': snapshot(); document.execCommand('bold'); if (ctx) scheduleCommit(ctx.el); break;
    case 'italic': snapshot(); document.execCommand('italic'); if (ctx) scheduleCommit(ctx.el); break;
    case 'underline': snapshot(); document.execCommand('underline'); if (ctx) scheduleCommit(ctx.el); break;
    case 'strike': snapshot(); document.execCommand('strikeThrough'); if (ctx) scheduleCommit(ctx.el); break;
    case 'code': applyInline({ tag: 'code' }); break;
    case 'link': if (ctx) window.openLinkDialog(ctx); break;
    case 'color': showSwatches(btn, 'tc'); break;
    case 'highlight': showSwatches(btn, 'hl'); break;
  }
});

/* ---------------- F. link dialog (Ctrl+K with selection) ---------------- */

const linkOverlay = $('#link-overlay');
const linkInput = $('#link-input');
const linkResults = $('#link-results');
let linkItems = [];
let linkActive = 0;
let linkCtx = null;
let linkRange = null;

window.openLinkDialog = function openLinkDialog(ctx) {
  const sel = getSelection();
  if (!sel.rangeCount || sel.getRangeAt(0).collapsed) return;
  linkCtx = ctx;
  linkRange = sel.getRangeAt(0).cloneRange();
  linkOverlay.hidden = false;
  linkInput.value = '';
  renderLinkResults('');
  linkInput.focus();
};

function renderLinkResults(q) {
  linkItems = q.trim() && !/^https?:|^www\./i.test(q) ? searchNodes(q, 8) : (q.trim() ? [] : searchNodes('', 6));
  linkActive = 0;
  linkResults.innerHTML = '';
  if (/^https?:|^www\./i.test(q)) {
    linkResults.innerHTML = '<div class="jump-empty">Press Enter to link to this URL</div>';
    return;
  }
  linkItems.forEach((it, i) => {
    linkResults.append(jumpRow(it, i === 0, () => applyLink('#/n/' + it.id)));
  });
}

linkInput.addEventListener('input', () => renderLinkResults(linkInput.value));

function applyLink(href) {
  linkOverlay.hidden = true;
  if (!linkRange || !linkCtx) return;
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(linkRange);
  applyInline({ tag: 'a', href }, linkCtx.el);
  linkRange = null;
  linkCtx = null;
}

window.linkDlgKeydown = function linkDlgKeydown(e) {
  listNavKey(e, {
    rowSel: '.jump-row', container: linkResults, scroll: false,
    count: () => linkItems.length,
    getActive: () => linkActive, setActive: v => { linkActive = v; },
    onEscape: () => { linkOverlay.hidden = true; },
    onEnter: () => {
      const q = linkInput.value.trim();
      if (/^https?:/i.test(q)) applyLink(q);
      else if (/^www\./i.test(q)) applyLink('https://' + q);
      else if (linkItems[linkActive]) applyLink('#/n/' + linkItems[linkActive].id);
    },
  });
};

linkOverlay.addEventListener('mousedown', e => { if (e.target === linkOverlay) linkOverlay.hidden = true; });

/* ---------------- G. comments ---------------- */

window.showComments = function showComments(anchor, id) {
  id = contentIdOf(id); // comments are content — shared by every instance
  const pop = openPopover(anchor, p => {
    p.classList.add('comments-panel');
    const title = document.createElement('div');
    title.className = 'pop-title';
    title.textContent = 'Comments';
    const list = document.createElement('div');
    list.className = 'comments-list';
    const renderList = () => {
      list.innerHTML = '';
      const comments = N(id).comments || [];
      if (!comments.length) list.innerHTML = '<div class="jump-empty">No comments yet.</div>';
      comments.forEach((c, i) => {
        const div = document.createElement('div');
        div.className = 'comment';
        div.textContent = c.t;
        const metaRow = document.createElement('div');
        metaRow.className = 'comment-meta';
        const when = document.createElement('span');
        when.textContent = new Date(c.ts).toLocaleString();
        metaRow.append(when);
        if (!state.readOnly) {
          const del = document.createElement('button');
          del.textContent = 'delete';
          del.addEventListener('click', () => {
            snapshot();
            N(id).comments.splice(i, 1);
            if (!N(id).comments.length) delete N(id).comments;
            markDirty();
            renderList();
            refreshChip();
          });
          metaRow.append(del);
        }
        div.append(metaRow);
        list.append(div);
      });
    };
    renderList();
    p.append(title, list);
    if (!state.readOnly) {
      const inputRow = document.createElement('div');
      inputRow.className = 'comment-input-row';
      const ta = document.createElement('textarea');
      ta.placeholder = 'Write a comment…';
      ta.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); }
        if (e.key === 'Escape') { e.preventDefault(); closeAllPopovers(); }
      });
      const btn = document.createElement('button');
      btn.className = 'textbtn';
      btn.textContent = 'Add';
      const add = () => {
        const t = ta.value.trim();
        if (!t) return;
        snapshot();
        recOld(id);
        if (!N(id).comments) N(id).comments = [];
        N(id).comments.push({ t, ts: Date.now() });
        touch(id);
        markDirty();
        ta.value = '';
        renderList();
        refreshChip();
      };
      btn.addEventListener('click', add);
      inputRow.append(ta, btn);
      p.append(inputRow);
      setTimeout(() => ta.focus(), 30);
    }
  });
  const refreshChip = () => {
    const item = elById.get(id);
    if (!item) return;
    let chip = item.querySelector(':scope > .row > .comment-chip');
    const count = (N(id).comments || []).length;
    if (!count) { chip?.remove(); return; }
    if (!chip) {
      chip = document.createElement('button');
      chip.className = 'comment-chip';
      item.querySelector(':scope > .row').append(chip);
    }
    chip.innerHTML = `${icon('chat')} ${count}`;
  };
  return pop;
};

/* ---------------- H. templates ---------------- */

// Template variables, the common SmartBlocks few: <%DATE%> (a link to the day; <%DATE:+1%>,
// <%DATE:tomorrow%> …), <%TIME%> (HH:mm), <%INPUT:Question%> (asked when inserting) and
// <%CURSOR%> (where the caret lands). Stored text is sanitized HTML, so the brackets may be
// escaped. The server expands daily templates the same way (server.js expandTemplateVarsServer).
const TPL_VAR_RE = /(?:<|&lt;)%\s*(DATE|TIME|CURSOR|INPUT)\s*(?::\s*((?:(?!%(?:>|&gt;)).)*?))?\s*%(?:>|&gt;)/gi;
const CURSOR_MARK = '\u2063';
window.hasTemplateVars = html => { TPL_VAR_RE.lastIndex = 0; return TPL_VAR_RE.test(html || ''); };
function templateDateIso(baseIso, arg) {
  const a = (arg || '').trim().toLowerCase();
  const d = new Date(baseIso + 'T12:00:00');
  const shift = a === 'tomorrow' ? 1 : a === 'yesterday' ? -1 : /^[+-]\d+$/.test(a) ? parseInt(a, 10) : 0;
  d.setDate(d.getDate() + shift);
  return isoOf(d);
}
// expand one text; `ask(label)` answers <%INPUT%> (null → empty). Returns { html, cursor }.
// `seeding`: a day is being created from the daily template — another date then links only to an
// existing day, else it stays plain text: creating that day would seed it in turn, day after day,
// and a <time> pill would do the same on the next load (migrateDatePills turns it into a link).
function expandTemplateVars(html, baseIso, ask, seeding = false) {
  const now = new Date();
  let out = String(html || '').replace(TPL_VAR_RE, (_, kind, arg) => {
    switch (kind.toUpperCase()) {
      case 'DATE': {
        const iso = templateDateIso(baseIso, arg);
        if (!seeding || iso === baseIso || findDay(iso)) return window.dayLinkHtml(iso);
        return escHtml(window.roamDateLabel(iso));
      }
      case 'TIME': return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      case 'INPUT': return escHtml(ask ? ask((arg || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim() || 'Input') || '' : '');
      default: return CURSOR_MARK;
    }
  });
  let cursor = null;
  if (out.includes(CURSOR_MARK)) {
    cursor = plainOf(out).indexOf(CURSOR_MARK);
    out = out.split(CURSOR_MARK).join('');
  }
  return { html: out, cursor };
}
// expand every text in a freshly cloned subtree; returns where <%CURSOR%> was ({ id, offset }) or null
function expandTemplateTree(rootId, baseIso, ask, { includeRoot = true, seeding = false } = {}) {
  let cursor = null;
  const answers = new Map(); // one question, one answer — even when it appears twice
  const askOnce = ask && (label => { if (!answers.has(label)) answers.set(label, ask(label)); return answers.get(label); });
  const walk = (id, self) => {
    const n = N(id);
    if (self && n && window.hasTemplateVars(n.text)) {
      const r = expandTemplateVars(n.text, baseIso, askOnce, seeding);
      n.text = sanitizeHtml(r.html);
      if (r.cursor != null && !cursor) cursor = { id, offset: r.cursor };
    }
    for (const c of kidsOf(id)) walk(c, true);
  };
  walk(rootId, includeRoot);
  return cursor;
}
window.expandTemplateTree = expandTemplateTree;

function getTemplates() {
  const out = [];
  for (const id of Object.keys(doc.nodes)) {
    const plain = plainOf(doc.nodes[id].text);
    if (plain.includes('#template')) {
      out.push({ id, label: plain.replace(/#template/g, '').trim().slice(0, 40) || 'Untitled' });
    }
  }
  return out;
}

function saveAsTemplate(id) {
  if (plainOf(N(id).text).includes('#template')) { showToast('Already a template'); return; }
  snapshot();
  recOld(id);
  N(id).text = sanitizeHtml(N(id).text + ' <span>#template</span>');
  touch(id);
  renderPage();
  markDirty();
  showToast('Saved as template — insert it anywhere with /template');
}

function insertTemplate(tplId, ctx) {
  if (!doc.nodes[tplId]) return;
  commitActiveText();
  snapshot();
  const copy = cloneSubtree(tplId);
  N(copy).text = sanitizeHtml(N(copy).text.replace(/#template/g, '').trim());
  const cursor = expandTemplateTree(copy, todayStr(), label => prompt(label));
  if (ctx.field === 'title') {
    insertAt(state.zoom, 0, copy);
  } else {
    const n = N(ctx.id);
    if (!plainOf(n.text).length && !hasKids(ctx.id)) {
      const p = parentOf(ctx.id);
      const at = kidsOf(p).indexOf(ctx.id);
      deleteSubtree(ctx.id);
      insertAt(p, at, copy);
    } else {
      insertAt(parentOf(ctx.id), kidsOf(parentOf(ctx.id)).indexOf(ctx.id) + 1, copy);
    }
  }
  renderPage();
  if (cursor) focusItem(cursor.id, 'text', cursor.offset);
  else focusItem(copy, 'text', 'end');
  markDirty();
}

/* ---------------- I. presentation mode ---------------- */

const presentOverlay = $('#present-overlay');
const presentSlide = $('#present-slide');
let slides = [];
let slideIdx = 0;

function buildSlideList(rootId) {
  const list = [];
  const rootTitle = rootId === HOME && !SHARE_TOKEN ? 'Home' : plainOf(N(rootId).text).trim() || 'Untitled';
  list.push({ title: rootTitle, note: N(rootId).note, kids: kidsOf(rootId), overview: true });
  for (const c of kidsOf(rootId)) {
    const cid = contentIdOf(c); // a mirror presents as its target
    if (N(cid).done && !settings.showCompleted) continue;
    if (fmtOf(cid) === 'divider') continue;
    list.push({ title: plainOf(N(cid).text).trim() || 'Untitled', note: N(cid).note, kids: kidsOf(cid) });
  }
  return list;
}

function renderSlide() {
  const s = slides[slideIdx];
  presentSlide.innerHTML = '';
  const h = document.createElement('h1');
  h.textContent = s.title;
  presentSlide.append(h);
  if (s.note) {
    const note = document.createElement('div');
    note.className = 'p-note';
    note.textContent = s.note;
    presentSlide.append(note);
  }
  const buildUl = (ids, depth) => {
    const ul = document.createElement('ul');
    for (const id of ids) {
      const cid = contentIdOf(id); // mirrors present their target's text and subtree
      const n = N(cid);
      if (n.done && !settings.showCompleted) continue;
      const li = document.createElement('li');
      if (n.done) li.className = 'done';
      li.textContent = plainOf(n.text).trim();
      if (depth < 2 && hasKids(cid)) li.append(buildUl(kidsOf(cid), depth + 1));
      ul.append(li);
    }
    return ul;
  };
  if (s.kids.length) presentSlide.append(buildUl(s.kids, s.overview ? 1 : 0));
  $('#present-pos').textContent = `${slideIdx + 1} / ${slides.length}`;
}

function startPresent(rootId) {
  commitActiveText();
  slides = buildSlideList(rootId || state.zoom);
  if (!slides.length) return;
  slideIdx = 0;
  presentOverlay.hidden = false;
  renderSlide();
}

window.presentKeydown = function presentKeydown(e) {
  if (presentOverlay.hidden) return false;
  if (e.key === 'Escape') { e.preventDefault(); presentOverlay.hidden = true; return true; }
  if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
    e.preventDefault();
    if (slideIdx < slides.length - 1) { slideIdx++; renderSlide(); }
    return true;
  }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    e.preventDefault();
    if (slideIdx > 0) { slideIdx--; renderSlide(); }
    return true;
  }
  return true;
};

presentOverlay.addEventListener('click', e => {
  if (e.target.closest('.present-foot')) return;
  if (slideIdx < slides.length - 1) { slideIdx++; renderSlide(); }
  else presentOverlay.hidden = true;
});

/* ---------------- J2. calendar hierarchy (Calendar › Year › Month › Day) ---------------- */

function calRoot(create) {
  let id = meta().calendar;
  if (id && doc.nodes[id] && N(id).cal === 'root') return id;
  id = Object.keys(doc.nodes).find(k => N(k).cal === 'root');
  if (id) { meta().calendar = id; return id; }
  if (!create) return null;
  const cid = makeNode('Calendar', { cal: 'root' });
  insertAt(ROOT, kidsOf(ROOT).length, cid);
  meta().calendar = cid;
  return cid;
}

function calSortKey(id) {
  const n = N(id);
  return n.cal === 'year' ? n.cy : n.cal === 'month' ? n.cm : n.cal === 'day' ? n.cd : 0;
}
function sortCalChildren(parent) {
  kidsOf(parent).sort((a, b) => { const ka = calSortKey(a), kb = calSortKey(b); return ka < kb ? -1 : ka > kb ? 1 : 0; });
}
function ensureCalChild(parent, pred, make) {
  let id = kidsOf(parent).find(pred);
  if (id) return id;
  id = make();
  insertAt(parent, kidsOf(parent).length, id);
  sortCalChildren(parent);
  return id;
}
function calDayLabel(iso) {
  // rhizome: day pages carry Roam-style titles ("July 14th, 2026")
  return roamDateLabel(iso);
}
function ensureYear(y) {
  return ensureCalChild(calRoot(true), id => N(id).cal === 'year' && N(id).cy === y,
    () => makeNode(String(y), { cal: 'year', cy: y }));
}
function ensureMonth(y, m) {
  return ensureCalChild(ensureYear(y), id => N(id).cal === 'month' && N(id).cm === m,
    () => makeNode(MONTHS_LONG[m], { cal: 'month', cy: y, cm: m }));
}
function ensureDay(iso) {
  // stable-id lookup ANYWHERE first: a day that ended up outside its month (e.g. the
  // root-fallback of an out-of-order insert) must be reused, never duplicated
  const anywhere = Object.keys(doc.nodes).find(id => N(id).cal === 'day' && N(id).cd === iso);
  if (anywhere) return anywhere;
  const [y, m] = iso.split('-').map(Number);
  const day = ensureCalChild(ensureMonth(y, m - 1), id => N(id).cal === 'day' && N(id).cd === iso,
    () => makeNode(calDayLabel(iso), { cal: 'day', cd: iso }));
  applyDailyTemplate(day);   // the anywhere-check above proved this is a fresh creation
  return day;
}

// The children of a bullet tagged #daily-template seed every freshly created journal day
// (deep copies — the template itself stays untouched). No template → the day starts empty,
// as before. Same convention on iOS and in the server's capture path.
const DAILY_TAG = '#daily-template';
// Plenty of bullets only MENTION the tag (the help page, a roadmap entry). The template is the
// one that IS the tag and has children — and the pick has to be deterministic, or the same graph
// seeds a day differently on every device: iOS scans an unordered dictionary and silently skipped
// the template on 3 of 8 self-created days once a childless roadmap note mentioned the tag.
window.dailyTemplateId = function dailyTemplateId(exclude) {
  const tagOnly = id => !plainOf(doc.nodes[id].text || '').replace(DAILY_TAG, '').trim();
  const cands = Object.keys(doc.nodes).filter(id => id !== exclude
    && plainOf(doc.nodes[id].text || '').includes(DAILY_TAG)
    && (doc.nodes[id].children || []).length);
  cands.sort((a, b) => (tagOnly(a) ? 0 : 1) - (tagOnly(b) ? 0 : 1)
    || (doc.nodes[a].c || 0) - (doc.nodes[b].c || 0)
    || (a < b ? -1 : a > b ? 1 : 0));
  return cands[0] || null;
};
function applyDailyTemplate(day) {
  const tpl = window.dailyTemplateId(day);
  if (!tpl) return;
  for (const c of kidsOf(tpl)) insertAt(day, kidsOf(day).length, cloneSubtree(c));
  // variables resolve against the day (not today): <%DATE:+1%> on a future day is the day after.
  // Nobody is asked for <%INPUT%> on a day that opens by itself; <%CURSOR%> is used by gotoDate.
  pendingDayCursor = expandTemplateTree(day, N(day).cd || todayStr(), null, { includeRoot: false, seeding: true });
}
let pendingDayCursor = null;
function findDay(iso) {
  const root = calRoot(false); if (!root) return null;
  const [y, m] = iso.split('-').map(Number);
  const chain = (() => {
    const yr = kidsOf(root).find(id => N(id).cal === 'year' && N(id).cy === y); if (!yr) return null;
    const mo = kidsOf(yr).find(id => N(id).cal === 'month' && N(id).cm === m - 1); if (!mo) return null;
    return kidsOf(mo).find(id => N(id).cal === 'day' && N(id).cd === iso) || null;
  })();
  return chain || Object.keys(doc.nodes).find(id => N(id).cal === 'day' && N(id).cd === iso) || null;
}

function gotoDate(iso) {
  if (state.readOnly) return;
  const existing = findDay(iso);
  if (existing) { zoomTo(existing); return; }
  if (!doc.nodes[ROOT]) { showToast("The calendar isn't available in a shared view"); return; }
  commitActiveText();
  snapshot();
  pendingDayCursor = null;
  const day = ensureDay(iso);
  markDirty();
  zoomTo(day);
  const cur = pendingDayCursor; pendingDayCursor = null;
  if (cur && doc.nodes[cur.id]) setTimeout(() => focusItem(cur.id, 'text', cur.offset), 0);
}
const gotoToday = () => gotoDate(todayStr());

window.gotoDate = gotoDate;

const calStripEl = $('#cal-strip');

window.renderCalStrip = function renderCalStrip() {
  // rhizome: no calendar strip/overview — day pages are normal pages and the
  // year/month container nodes render as plain outline pages
  calStripEl.hidden = true;
  calStripEl.innerHTML = '';
};

$('#side-today')?.addEventListener('click', () => gotoToday());
// rhizome: the header calendar opens a date picker → jump to that day's journal page
$('#btn-calendar').addEventListener('click', e => pickDate(e.currentTarget, iso => gotoDate(iso)));

/* ---------------- account ---------------- */

// self-service password change (a small modal, built on the fly)
/* ---------------- graph switcher (Phase 3) ---------------- */

// the sidebar chip showing the active graph; click opens the graph menu
window.renderGraphSwitcher = function renderGraphSwitcher() {
  const el = $('#graph-switcher');
  if (!el) return;
  if (SHARE_TOKEN || !state.user || !(state.graphs && state.graphs.length)) { el.hidden = true; return; }
  el.hidden = false;
  const cur = state.graphs.find(g => g.id === state.graphId);
  el.innerHTML = `<span class="gs-name">${escHtml(cur?.name || 'Graph')}</span><span class="gs-caret" aria-hidden="true">⌄</span>`;
  el.onclick = () => openGraphMenu(el);
};

function openGraphMenu(anchor) {
  openPopover(anchor, pop => {
    const title = document.createElement('div');
    title.className = 'pop-title';
    title.textContent = 'Graphs';
    pop.append(title);
    for (const g of state.graphs) {
      pop.append(menuItem((g.id === state.graphId ? '● ' : '') + g.name, g.role === 'owner' ? '◆' : '◇', () => switchGraph(g.id)));
    }
    pop.append(document.createElement('hr'));
    pop.append(menuItem('New graph…', icon('add'), () => newGraph()));
    const cur = state.graphs.find(g => g.id === state.graphId);
    if (cur && cur.role === 'owner') {
      pop.append(menuItem('Share graph…', icon('user--multiple'), () => shareGraph(cur)));
      pop.append(menuItem('Rename graph…', icon('edit'), () => renameGraph(cur)));
      if (state.graphs.length > 1) pop.append(menuItem('Delete graph…', icon('trash-can'), () => deleteGraph(cur), { danger: true }));
    }
  });
}

// share a graph with other users by username (owner-only); editors can then live-edit it
async function shareGraph(g) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="acct-dialog" role="dialog" aria-label="Share graph">
    <h3>Share “${escHtml(g.name)}”</h3>
    <div class="share-members">Loading…</div>
    <div class="share-add"><input class="share-username" placeholder="Add a user by username" autocomplete="off" spellcheck="false"><button class="acct-save share-add-btn">Add</button></div>
    <p class="acct-error share-error" hidden></p>
    <div class="acct-actions"><button class="acct-cancel">Close</button></div>
  </div>`;
  document.body.append(ov);
  const err = ov.querySelector('.share-error');
  const close = () => ov.remove();
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
  ov.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  ov.querySelector('.acct-cancel').addEventListener('click', close);
  const refresh = async () => {
    const data = await (await fetch('/api/graphs/' + g.id + '/members')).json();
    const box = ov.querySelector('.share-members');
    box.innerHTML = '';
    for (const m of data.members) {
      const row = document.createElement('div');
      row.className = 'share-member';
      const label = document.createElement('span');
      label.textContent = m.username + (m.role === 'owner' ? ' · owner' : '');
      row.append(label);
      if (data.isOwner && m.role !== 'owner') {
        const x = document.createElement('button');
        x.className = 'side-remove side-del'; x.textContent = '×'; x.title = 'Remove';
        x.addEventListener('click', async () => { await fetch(`/api/graphs/${g.id}/members/${m.id}`, { method: 'DELETE' }); refresh(); });
        row.append(x);
      }
      box.append(row);
    }
  };
  const add = async () => {
    err.hidden = true;
    const username = ov.querySelector('.share-username').value.trim();
    if (!username) return;
    const res = await fetch('/api/graphs/' + g.id + '/members', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username }) });
    if (res.ok) { ov.querySelector('.share-username').value = ''; refresh(); showToast('Shared with ' + username); }
    else { err.textContent = (await res.json()).error || 'Could not add that user'; err.hidden = false; }
  };
  ov.querySelector('.share-add-btn').addEventListener('click', add);
  ov.querySelector('.share-username').addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  refresh();
}

async function newGraph() {
  const name = (prompt('Name for the new graph:') || '').trim();
  if (!name) return;
  const res = await fetch('/api/graphs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
  if (res.ok) switchGraph((await res.json()).id);
  else showToast((await res.json()).error || 'Could not create the graph');
}

async function renameGraph(g) {
  const name = (prompt('Rename graph:', g.name) || '').trim();
  if (!name || name === g.name) return;
  const res = await fetch('/api/graphs/' + g.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
  if (res.ok) { g.name = name; renderGraphSwitcher(); showToast('Graph renamed'); }
  else showToast((await res.json()).error || 'Could not rename the graph');
}

async function deleteGraph(g) {
  if (!confirm(`Delete the graph “${g.name}” and everything in it? This cannot be undone.`)) return;
  const res = await fetch('/api/graphs/' + g.id, { method: 'DELETE' });
  if (res.ok) { localStorage.removeItem('rhizome-active-graph'); location.reload(); }
  else showToast((await res.json()).error || 'Could not delete the graph');
}

// per-graph API keys the user manages (for the r capture command, scripts, agents)
function renderApiKeys(ov) {
  ov.innerHTML = `<div class="set-subpanel">
    <p class="keys-note">Keys let scripts (like the <code>r</code> capture command) and the MCP server reach one graph. The full key is shown once — copy it now.</p>
    <div class="keys-list">Loading…</div>
    <div class="key-created" hidden></div>
    <div class="keys-new">
      <input class="key-name" placeholder="Key name" autocomplete="off" spellcheck="false">
      <select class="key-graph"></select>
      <select class="key-scope"><option value="read">read</option><option value="write">write</option></select>
      <button class="acct-save key-add">Create</button>
    </div>
    <p class="acct-error keys-error" hidden></p>
  </div>`;
  const err = ov.querySelector('.keys-error');
  const gsel = ov.querySelector('.key-graph');
  for (const g of state.graphs) { const o = document.createElement('option'); o.value = g.id; o.textContent = g.name; gsel.append(o); }
  gsel.value = state.graphId;
  const fmtDate = t => t ? new Date(t).toLocaleDateString() : 'never';
  const load = async () => {
    const { keys } = await (await fetch('/api/keys')).json();
    const box = ov.querySelector('.keys-list');
    box.innerHTML = keys.length ? '' : '<div class="ref-none">No keys yet.</div>';
    for (const k of keys) {
      const row = document.createElement('div');
      row.className = 'share-member';
      const label = document.createElement('span');
      label.textContent = `${k.name} · ${k.graphName} · ${k.scope} · used ${fmtDate(k.lastUsed)}`;
      row.append(label);
      const x = document.createElement('button');
      x.className = 'side-remove side-del'; x.textContent = '×'; x.title = 'Revoke key';
      x.addEventListener('click', async () => { await fetch('/api/keys/' + k.id, { method: 'DELETE' }); load(); });
      row.append(x);
      box.append(row);
    }
  };
  ov.querySelector('.key-add').addEventListener('click', async () => {
    err.hidden = true;
    const name = ov.querySelector('.key-name').value.trim() || 'API key';
    const res = await fetch('/api/keys', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, graphId: gsel.value, scope: ov.querySelector('.key-scope').value }),
    });
    if (res.ok) {
      const { key } = await res.json();
      const box = ov.querySelector('.key-created');
      box.hidden = false;
      box.innerHTML = `Your new key (copy it now):<br><code class="admin-code key-value">${escHtml(key)}</code> <button class="key-copy">Copy</button>`;
      box.querySelector('.key-copy').addEventListener('click', () => { navigator.clipboard?.writeText(key); showToast('Key copied'); });
      ov.querySelector('.key-name').value = '';
      load();
    } else { err.textContent = (await res.json()).error || 'Could not create the key'; err.hidden = false; }
  });
  load();
}

// admin-only: list users with stats, delete users, view/rotate the invite code
function renderAdminPanel(ov) {
  ov.innerHTML = `<div class="set-subpanel admin-panel">
    <div class="admin-sec admin-status">Loading…</div>
    <div class="admin-sec admin-update"></div>
    <div class="admin-sec admin-users">Loading…</div>
    <div class="admin-sec admin-invite"></div>
    <div class="admin-sec admin-quota"></div>
    <div class="admin-sec admin-security"></div>
  </div>`;
  const fmtDate = t => t ? new Date(t).toLocaleString() : '—';
  const GB = 1e9;
  const fmtUptime = s => {
    if (s == null) return '—';
    const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    return (d ? d + 'd ' : '') + (d || h ? h + 'h ' : '') + m + 'm';
  };
  const loadStatus = async () => {
    const box = ov.querySelector('.admin-status');
    let s;
    try { const r = await fetch('/api/admin/status'); if (!r.ok) throw 0; s = await r.json(); }
    catch { box.innerHTML = '<h4 class="admin-h4">Server status</h4><div class="stat-hint">Could not load server status.</div>'; return; }
    const bar = (pct, label) => {
      const p = pct == null ? 0 : Math.max(0, Math.min(100, pct));
      const cls = p >= 90 ? ' crit' : p >= 75 ? ' warn' : '';
      return `<div class="stat-meter"><div class="stat-meter-fill${cls}" style="width:${p}%"></div></div><span class="stat-meter-lbl">${label}</span>`;
    };
    const memPct = s.memory.systemTotal ? (s.memory.systemTotal - s.memory.systemFree) / s.memory.systemTotal * 100 : null;
    const diskPct = s.disk ? s.disk.used / s.disk.total * 100 : null;
    const rows = [
      ['Uptime', `${fmtUptime(s.uptimeSec)} <span class="stat-sub">· since ${fmtDate(s.startedAt)}</span>`],
      ['Last update', fmtDate(s.lastUpdate)],
      ['Version', `${escHtml(s.version)} <span class="stat-sub">· Node ${escHtml(s.node)}</span>`],
      ['Host', `${escHtml(s.hostname)} <span class="stat-sub">· ${escHtml(s.platform)}</span>`],
      ['CPU', `${bar(s.cpu.loadPct, `${s.cpu.loadPct == null ? '—' : s.cpu.loadPct.toFixed(0) + '%'} load · ${s.cpu.cores} cores`)}<div class="stat-sub">${escHtml(s.cpu.model)}</div>`],
      ['RAM', bar(memPct, `${fmtBytes(s.memory.systemTotal - s.memory.systemFree)} / ${fmtBytes(s.memory.systemTotal)} · app ${fmtBytes(s.memory.rss)}`)],
      ['Disk', s.disk ? bar(diskPct, `${fmtBytes(s.disk.used)} / ${fmtBytes(s.disk.total)} · ${fmtBytes(s.disk.free)} free`) : '—'],
      ['Storage', `${fmtBytes(s.storage.dataBytes)} <span class="stat-sub">· ${s.storage.graphs} graphs · ${s.storage.backups.count} backups (${fmtBytes(s.storage.backups.bytes)})</span>`],
    ];
    if (s.semantic) {
      const sem = s.semantic;
      rows.push(['Semantic search', !sem.enabled
        ? '<span class="stat-sub">not configured</span>'
        : `${sem.ok ? 'ready' : 'embedder ' + escHtml(sem.detail)} <span class="stat-sub">· ${sem.indexed} vectors${sem.model ? ' · ' + escHtml(sem.model) : ''} · local, no data leaves this host</span>`]);
    }
    box.innerHTML = `<h4 class="admin-h4">Server status <button class="key-copy stat-refresh">refresh</button></h4>
      <table class="stat-table">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
      <div class="stat-health">${s.health.map(h => `<span class="stat-dot ${h.ok ? 'stat-up' : 'stat-down'}" title="${escHtml(h.detail)}">${h.ok ? '●' : '○'} ${escHtml(h.name)}<span class="stat-detail"> · ${escHtml(h.detail)}</span></span>`).join('')}</div>`;
    box.querySelector('.stat-refresh').addEventListener('click', loadStatus);
  };
  const loadUpdate = async () => {
    const box = ov.querySelector('.admin-update');
    const short = s => s ? String(s).slice(0, 7) : 'unknown';
    // build the shell once so a re-check can just swap the status row (and show a spinner)
    if (!box.querySelector('.upd-row')) {
      box.innerHTML = `<h4 class="admin-h4">Updates <button class="key-copy upd-refresh">Check for updates</button></h4>
        <div class="upd-row"></div>
        <div class="upd-progress" hidden></div>`;
      box.querySelector('.upd-refresh').addEventListener('click', () => loadUpdate());
    }
    const row = box.querySelector('.upd-row');
    const refresh = box.querySelector('.upd-refresh');
    refresh.disabled = true;
    row.innerHTML = '<span class="att-spinner upd-spin"></span> <span class="stat-sub">Checking for updates…</span>';
    // keep the spinner visible briefly even when the check is instant, so it reads as "it ran"
    let v = null;
    const [res] = await Promise.all([
      fetch('/api/admin/version', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
      new Promise(r => setTimeout(r, 450)),
    ]);
    v = res;
    refresh.disabled = false;
    if (!v) { row.innerHTML = '<span class="stat-hint">Could not check for updates.</span>'; return; }
    const at = new Date().toLocaleTimeString();
    if (!v.current) row.innerHTML = '<span class="stat-hint">This build has no version stamp (deploy once with GIT_COMMIT set).</span>';
    else if (v.error) row.innerHTML = `<span class="stat-hint">Current <code>${short(v.current)}</code> · couldn’t reach ${escHtml(v.repo)} (${escHtml(v.error)})</span>`;
    else if (v.updateAvailable) row.innerHTML = `<span class="upd-avail">Update available:</span> <code>${short(v.current)}</code> → <code>${short(v.latest)}</code> <button class="acct-save upd-btn">Update now</button> <span class="stat-sub">· checked ${at}</span>`;
    else row.innerHTML = `<span class="upd-ok">✓ You’re on the latest version</span> <span class="stat-sub">· <code>${short(v.current)}</code> · checked ${at}</span>`;
    const btn = box.querySelector('.upd-btn');
    if (btn) btn.addEventListener('click', async () => {
      if (!confirm(`Pull ${escHtml(v.repo)}@${v.branch} and rebuild the server?\n\nThe app will restart and this page will reload when it is back.`)) return;
      btn.disabled = true;
      const prog = box.querySelector('.upd-progress');
      prog.hidden = false;
      prog.textContent = 'Requesting update…';
      let r;
      try { r = await fetch('/api/admin/update', { method: 'POST' }); } catch { r = null; }
      if (!r || !(r.status === 202 || r.ok)) {
        const msg = r ? ((await r.json().catch(() => ({}))).error || r.status) : 'network error';
        prog.textContent = 'Update could not be started: ' + msg;
        btn.disabled = false;
        return;
      }
      // the host rebuilds (~30–90s), the container restarts; poll until it reports the new commit
      prog.textContent = 'Rebuilding on the server… this page will reload automatically (~1 min).';
      const started = Date.now();
      const poll = async () => {
        if (Date.now() - started > 4 * 60 * 1000) { prog.textContent = 'Still updating — reload manually in a moment.'; return; }
        try {
          const rr = await fetch('/api/admin/version', { cache: 'no-store' });
          if (rr.ok) {
            const nv = await rr.json();
            if (nv.current && nv.current !== v.current) { location.reload(); return; }
          }
        } catch { /* server is down mid-rebuild — keep polling */ }
        setTimeout(poll, 4000);
      };
      setTimeout(poll, 8000);
    });
  };
  const loadQuota = async () => {
    const q = await (await fetch('/api/admin/quota')).json();
    const box = ov.querySelector('.admin-quota');
    box.innerHTML = `<h4 class="admin-h4">Storage quota (per user)</h4>
      <div class="quota-policy">Limit <input class="q-bytes" type="number" min="0" step="0.1" value="${q.bytes ? (q.bytes / GB) : 0}"> GB
      · soft tolerance <input class="q-tol" type="number" min="0" max="100" value="${q.tolerancePct || 0}"> %
      <button class="acct-save q-save">Save</button>
      <span class="quota-hint">0 = unlimited. Applies to every user unless overridden below.</span></div>`;
    box.querySelector('.q-save').addEventListener('click', async () => {
      const bytes = Math.max(0, Math.round(parseFloat(box.querySelector('.q-bytes').value) * GB || 0));
      const tolerancePct = Math.max(0, parseInt(box.querySelector('.q-tol').value, 10) || 0);
      await fetch('/api/admin/quota', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bytes, tolerancePct }) });
      showToast('Quota saved'); loadUsers();
    });
  };
  const loadInvite = async () => {
    const { code } = await (await fetch('/api/admin/invite')).json();
    const box = ov.querySelector('.admin-invite');
    box.innerHTML = `<h4 class="admin-h4">Invite code</h4>
      <div class="admin-invite-row"><code class="admin-code">${escHtml(code || '(none)')}</code> <button class="admin-rotate">Change…</button>
      <span class="stat-sub">Required for self-registration.</span></div>`;
    box.querySelector('.admin-rotate').addEventListener('click', async () => {
      const nc = prompt('New invite code (leave empty to fall back to the server default):', code || '');
      if (nc === null) return;
      await fetch('/api/admin/invite', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: nc.trim() }) });
      loadInvite();
    });
  };
  const loadUsers = async () => {
    const { users } = await (await fetch('/api/admin/users')).json();
    const box = ov.querySelector('.admin-users');
    box.innerHTML = `<h4 class="admin-h4">Users <span class="stat-sub">· ${users.length}</span></h4>`;
    const scroll = document.createElement('div');
    scroll.className = 'admin-users-scroll';
    const table = document.createElement('table');
    table.className = 'admin-table';
    table.innerHTML = '<thead><tr><th>User</th><th>Notes</th><th>Used / quota</th><th></th></tr></thead>';
    const tb = document.createElement('tbody');
    for (const u of users) {
      const tr = document.createElement('tr');
      const badge = u.isAdmin ? ' <span class="admin-badge">admin</span>' : '';
      const quotaLabel = u.quotaBytes > 0 ? `${fmtBytes(u.quotaBytes)}${u.quotaSource === 'user' ? '*' : ''}` : '∞';
      const email = u.email ? `<div class="admin-email">${escHtml(u.email)}</div>` : '';
      tr.innerHTML = `<td>${escHtml(u.username)}${badge}${email}</td><td>${u.notes}</td><td>${fmtBytes(u.used)} / ${quotaLabel}</td>`;
      const td = document.createElement('td');
      const e = document.createElement('button');
      e.className = 'key-copy'; e.textContent = 'edit'; e.title = 'Change name, email or password';
      e.addEventListener('click', () => openUserEditor(u, tr, loadUsers));
      td.append(e);
      const q = document.createElement('button');
      q.className = 'key-copy'; q.textContent = 'quota'; q.title = 'Set a per-user quota override';
      q.addEventListener('click', async () => {
        const cur = u.quotaSource === 'user' && u.quotaBytes ? String(u.quotaBytes / 1e9) : '';
        const v = prompt(`Per-user quota for “${u.username}” in GB (empty = use the global default):`, cur);
        if (v === null) return;
        const bytes = Math.max(0, Math.round(parseFloat(v) * 1e9 || 0));
        await fetch(`/api/admin/users/${u.id}/quota`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bytes }) });
        showToast('Quota updated'); loadUsers();
      });
      td.append(q);
      if (u.id !== state.user.id) {
        const x = document.createElement('button');
        x.className = 'side-remove side-del'; x.textContent = '×'; x.title = 'Delete user';
        x.addEventListener('click', async () => {
          if (!confirm(`Delete user “${u.username}” and all their graphs? This cannot be undone.`)) return;
          const r = await fetch('/api/admin/users/' + u.id, { method: 'DELETE' });
          if (r.ok) loadUsers(); else showToast((await r.json()).error || 'Could not delete');
        });
        td.append(x);
      }
      tr.append(td);
      tb.append(tr);
    }
    table.append(tb);
    scroll.append(table);
    box.append(scroll);
  };
  const loadSecurity = async () => {
    const s = await (await fetch('/api/admin/security')).json();
    const box = ov.querySelector('.admin-security');
    box.innerHTML = `<h4 class="admin-h4">Login security</h4>
      <div class="sec-policy">Lock after <input class="sec-threshold" type="number" min="0" value="${s.threshold}"> failed attempts,
      <select class="sec-mode"><option value="auto"${s.mode === 'auto' ? ' selected' : ''}>auto-unlock after</option><option value="manual"${s.mode === 'manual' ? ' selected' : ''}>manual unlock only</option></select>
      <input class="sec-minutes" type="number" min="1" value="${s.minutes}"${s.mode === 'manual' ? ' disabled' : ''}> min
      <button class="acct-save sec-save">Save</button></div>
      <div class="sec-locked"></div>
      <details class="sec-log"><summary>Recent login attempts (${s.events.length})</summary><div class="sec-events"></div></details>`;
    const lb = box.querySelector('.sec-locked');
    if (s.locked.length) {
      lb.append('Locked: ');
      for (const u of s.locked) {
        const chip = document.createElement('span');
        chip.className = 'sec-chip';
        chip.textContent = u.username + ' ';
        const un = document.createElement('button');
        un.className = 'key-copy'; un.textContent = 'unlock';
        un.addEventListener('click', async () => { await fetch(`/api/admin/users/${u.id}/unlock`, { method: 'POST' }); loadSecurity(); });
        chip.append(un);
        lb.append(chip);
      }
    }
    box.querySelector('.sec-mode').addEventListener('change', e => { box.querySelector('.sec-minutes').disabled = e.target.value === 'manual'; });
    box.querySelector('.sec-save').addEventListener('click', async () => {
      await fetch('/api/admin/security', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threshold: +box.querySelector('.sec-threshold').value, mode: box.querySelector('.sec-mode').value, minutes: +box.querySelector('.sec-minutes').value }) });
      showToast('Security settings saved'); loadSecurity();
    });
    box.querySelector('.sec-events').innerHTML = s.events.map(e =>
      `<div class="${e.ok ? 'sec-ok' : 'sec-fail'}">${escHtml(fmtDate(e.ts))} · ${escHtml(e.username || '?')} · ${escHtml(e.ip || '')} · ${e.ok ? 'ok' : 'fail'}</div>`).join('');
  };
  loadStatus();
  loadUpdate();
  loadInvite();
  loadQuota();
  loadUsers();
  loadSecurity();
}

// admin: inline editor for a user's name / email / password, shown as a row under theirs.
// Only the fields you fill are sent; a blank password leaves it unchanged.
function openUserEditor(u, tr, reload) {
  if (tr.nextSibling && tr.nextSibling.classList?.contains('admin-edit-row')) { tr.nextSibling.remove(); return; }
  const row = document.createElement('tr');
  row.className = 'admin-edit-row';
  const cell = document.createElement('td');
  cell.colSpan = 4;
  cell.innerHTML = `<div class="admin-edit">
    <label>Name <input class="ae-username" type="text" value="${escHtml(u.username)}" autocomplete="off"></label>
    <label>Email <input class="ae-email" type="email" value="${escHtml(u.email || '')}" placeholder="(none)" autocomplete="off"></label>
    <label>New password <input class="ae-pass" type="password" placeholder="leave blank to keep" autocomplete="new-password"></label>
    <p class="acct-error ae-error" hidden></p>
    <div class="admin-edit-actions">
      <button class="acct-save ae-save">Save</button>
      <button class="key-copy ae-cancel">Cancel</button>
    </div>
  </div>`;
  row.append(cell);
  tr.after(row);
  const err = cell.querySelector('.ae-error');
  cell.querySelector('.ae-cancel').addEventListener('click', () => row.remove());
  cell.querySelector('.ae-username').focus();
  cell.querySelector('.ae-save').addEventListener('click', async () => {
    err.hidden = true;
    const patch = {};
    const username = cell.querySelector('.ae-username').value.trim();
    const email = cell.querySelector('.ae-email').value.trim();
    const pass = cell.querySelector('.ae-pass').value;
    if (username !== u.username) patch.username = username;
    if (email !== (u.email || '')) patch.email = email;
    if (pass) patch.password = pass;
    if (!Object.keys(patch).length) { row.remove(); return; }
    const r = await fetch('/api/admin/users/' + u.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
    if (r.ok) { showToast('User updated'); reload(); }
    else { err.textContent = (await r.json()).error || 'Could not update user'; err.hidden = false; }
  });
}

function renderChangePassword(ov, done) {
  ov.innerHTML = `<div class="set-subpanel acct-form">
    <input type="password" class="acct-current" placeholder="Current password" autocomplete="current-password">
    <input type="password" class="acct-new" placeholder="New password (min 6)" autocomplete="new-password">
    <p class="acct-error" hidden></p>
    <button class="acct-save set-action">Change password</button>
  </div>`;
  const err = ov.querySelector('.acct-error');
  const submit = async () => {
    err.hidden = true;
    const current = ov.querySelector('.acct-current').value;
    const next = ov.querySelector('.acct-new').value;
    const res = await fetch('/api/account/password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ current, next }),
    });
    if (res.ok) { showToast('Password changed'); done && done(); }
    else { err.textContent = (await res.json()).error || 'Could not change password'; err.hidden = false; }
  };
  ov.querySelector('.acct-save').addEventListener('click', submit);
  ov.querySelector('.acct-new').addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  setTimeout(() => ov.querySelector('.acct-current').focus(), 0);
}

/* ---------------- K. trash ---------------- */

function showTrash() {
  const listEl = $('#trash-list');
  const render = () => {
    const entries = trashList();
    listEl.innerHTML = entries.length ? '' : '<div class="trash-empty-msg">The trash is empty. Deleted items rest here for 30 days.</div>';
    entries.forEach((entry, i) => {
      const rootNode = entry.nodes[entry.root];
      const row = document.createElement('div');
      row.className = 'trash-row';
      const text = document.createElement('span');
      text.className = 'trash-text';
      text.textContent = plainOf(rootNode?.text || '').trim() || 'Untitled';
      const metaEl = document.createElement('span');
      metaEl.className = 'trash-meta';
      const count = Object.keys(entry.nodes).length - 1;
      metaEl.textContent = `${count ? `+${count} · ` : ''}${new Date(entry.ts).toLocaleDateString()}`;
      const restore = document.createElement('button');
      restore.textContent = 'Restore';
      restore.addEventListener('click', () => {
        snapshot();
        recTrash();
        restoreTrashEntry(entry);
        trashList().splice(i, 1);
        renderPage();
        markDirty();
        render();
        showToast('Restored');
      });
      const del = document.createElement('button');
      del.className = 'danger';
      del.textContent = 'Delete forever';
      del.addEventListener('click', () => {
        snapshot();
        recTrash();
        trashList().splice(i, 1);
        markDirty();
        render();
      });
      row.append(text, metaEl, restore, del);
      listEl.append(row);
    });
  };
  render();
  $('#trash-overlay').hidden = false;
}

// Page version history: list the server-stored snapshots (time + device) and restore one.
window.showPageHistory = function showPageHistory(pageId) {
  if (!pageId || SHARE_TOKEN) return;
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `<div class="history-dialog" role="dialog" aria-label="Page history">
    <div class="history-head"><span>Version history</span><button class="history-close" aria-label="Close">×</button></div>
    <div class="history-list">Loading…</div>
  </div>`;
  document.body.append(overlay);
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
  $('.history-close', overlay).addEventListener('click', close);

  const listEl = $('.history-list', overlay);
  fetch(apiBase + '/history/' + pageId).then(r => r.json()).then(({ versions }) => {
    if (!versions || !versions.length) {
      listEl.innerHTML = '<div class="history-empty">No versions yet — snapshots are saved a little after you edit a page.</div>';
      return;
    }
    listEl.innerHTML = '';
    versions.forEach((v, i) => {
      const when = new Date(v.ts).toLocaleString();
      const row = document.createElement('div');
      row.className = 'history-row';
      const meta = document.createElement('div');
      meta.className = 'history-meta';
      meta.innerHTML = `<span class="history-when"></span><span class="history-device"></span>`;
      $('.history-when', meta).textContent = when;
      $('.history-device', meta).textContent = v.device || 'unknown device';

      const diffPanel = document.createElement('div');
      diffPanel.className = 'history-diff';
      diffPanel.hidden = true;
      const diffBtn = document.createElement('button');
      diffBtn.className = 'history-diffbtn';
      diffBtn.textContent = 'Diff';
      diffBtn.title = 'What changed in this version vs. the previous one';
      diffBtn.addEventListener('click', async () => {
        if (!diffPanel.hidden) { diffPanel.hidden = true; return; }
        diffPanel.hidden = false;
        if (diffPanel.dataset.loaded) return;
        diffPanel.dataset.loaded = '1';
        diffPanel.innerHTML = '<div class="diff-empty">Loading…</div>';
        try {
          const newer = await (await fetch(apiBase + '/history/' + pageId + '/' + v.id)).json();
          const older = versions[i + 1]
            ? await (await fetch(apiBase + '/history/' + pageId + '/' + versions[i + 1].id)).json()
            : { doc: { nodes: {} } };  // oldest version → everything is "added"
          renderHistoryDiff(diffPanel, older.doc, newer.doc);
        } catch { diffPanel.innerHTML = '<div class="diff-empty">Could not load diff.</div>'; diffPanel.dataset.loaded = ''; }
      });

      const restore = document.createElement('button');
      restore.className = 'history-restore';
      restore.textContent = 'Restore';
      restore.addEventListener('click', async () => {
        restore.disabled = true; restore.textContent = 'Restoring…';
        try {
          await fetch(apiBase + '/history/' + pageId + '/' + v.id + '/restore', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ device: DEVICE_ID, deviceName: DEVICE_NAME }),
          });
          const full = await (await fetch(apiBase + '/doc')).json();
          adoptRemote(full.version, full.doc);
          close();
          showToast('Restored the version from ' + when);
        } catch { restore.disabled = false; restore.textContent = 'Restore'; showToast('Restore failed'); }
      });
      row.append(meta, diffBtn, restore);
      const wrap = document.createElement('div');
      wrap.className = 'history-item';
      wrap.append(row, diffPanel);
      listEl.append(wrap);
    });
  }).catch(() => { listEl.innerHTML = '<div class="history-empty">Could not load history.</div>'; });
};

// render a plain-text diff of two page snapshots (by node): added / removed / changed bullets,
// plus a note for structure-only changes (move/indent, collapse, done, formatting) so a version
// whose bullet text didn't change still explains what it captured
function renderHistoryDiff(panel, oldDoc, newDoc) {
  const oldN = (oldDoc && oldDoc.nodes) || {}, newN = (newDoc && newDoc.nodes) || {};
  const lines = [];
  const notes = new Set();  // structural / non-text changes, described once each
  for (const id in newN) {
    const nn = newN[id], nt = plainOf(nn.text).trim();
    if (!(id in oldN)) { nt ? lines.push(['added', nt]) : notes.add('Added an empty bullet'); continue; }
    const on = oldN[id], ot = plainOf(on.text).trim();
    if (ot !== nt) lines.push(['changed', nt, ot]);
    else if ((on.text || '') !== (nn.text || '')) notes.add('Changed text formatting');
    if (!!on.done !== !!nn.done) notes.add(nn.done ? 'Marked a bullet done' : 'Un-marked a bullet');
    if (!!on.collapsed !== !!nn.collapsed) notes.add(nn.collapsed ? 'Collapsed a bullet' : 'Expanded a bullet');
    if ((on.note || '') !== (nn.note || '')) notes.add('Edited a note');
    if (JSON.stringify(on.children || []) !== JSON.stringify(nn.children || [])) notes.add('Moved / reordered bullets');
  }
  for (const id in oldN) if (!(id in newN)) { const ot = plainOf(oldN[id].text).trim(); ot ? lines.push(['removed', ot]) : notes.add('Removed an empty bullet'); }
  if (!lines.length && !notes.size) { panel.innerHTML = '<div class="diff-empty">No changes in this version.</div>'; return; }
  panel.innerHTML = '';
  const mk = (cls, prefix, text) => { const d = document.createElement('div'); d.className = 'diff-line ' + cls; d.textContent = prefix + text; panel.append(d); };
  for (const [type, text, oldText] of lines) {
    if (type === 'changed') { mk('diff-removed', '− ', oldText); mk('diff-added', '+ ', text); }
    else mk(type === 'added' ? 'diff-added' : 'diff-removed', type === 'added' ? '+ ' : '− ', text);
  }
  for (const n of notes) mk('diff-note', '• ', n);
}

// human-readable file size
function fmtBytes(n) {
  if (n == null) return '';
  if (n < 1e3) return n + ' B';
  if (n < 1e6) return (n / 1e3).toFixed(1) + ' KB';
  if (n < 1e9) return (n / 1e6).toFixed(1) + ' MB';
  return (n / 1e9).toFixed(2) + ' GB';
}

// Asset manager: every file referenced in this graph (In use) + files no graph references (Unused)
let assetsTab = 'used';   // 'used' | 'unused' — persists across re-renders
let assetsQuery = '';     // fuzzy filter over file names
function assetsViewActive() { return state.view === 'assets' && state.zoom === ROOT && !SHARE_TOKEN && !searchActive(); }
window.assetsViewActive = assetsViewActive;
// subsequence fuzzy match: every char of the query appears in order in the text
function fuzzyMatch(query, text) {
  const q = (query || '').toLowerCase(); if (!q) return true;
  const s = (text || '').toLowerCase();
  let i = 0;
  for (const c of s) { if (c === q[i]) i++; if (i === q.length) return true; }
  return false;
}

// Full-page asset manager: files referenced in this graph (In use) + files no graph references (Unused)
window.renderAssetsView = function renderAssetsView(frag) {
  const view = document.createElement('div');
  view.className = 'assets-view';
  view.innerHTML = `<h1 class="pages-head">Assets</h1>
    <div class="assets-tabs">
      <button class="assets-tab" data-tab="used">In use</button>
      <button class="assets-tab" data-tab="unused">Unused</button>
    </div>
    <input class="assets-search" type="search" placeholder="Search files" autocomplete="off" spellcheck="false">
    <div class="assets-list">Loading…</div>`;
  frag.append(view);
  const listEl = $('.assets-list', view);
  const searchEl = $('.assets-search', view);
  searchEl.value = assetsQuery;
  const jump = node => zoomTo(node);
  const matchAsset = a => fuzzyMatch(assetsQuery, a.name || a.url) || (a.refs || []).some(r => fuzzyMatch(assetsQuery, r.pageTitle || ''));

  $$('.assets-tab', view).forEach(t => {
    t.classList.toggle('active', t.dataset.tab === assetsTab);
    t.addEventListener('click', () => { if (assetsTab !== t.dataset.tab) { assetsTab = t.dataset.tab; renderPage(); } });
  });
  searchEl.addEventListener('input', () => { assetsQuery = searchEl.value; assetsTab === 'unused' ? paintUnused() : paintUsed(); });

  function assetRow(a, { refs, unused } = {}) {
    const row = document.createElement('div');
    row.className = 'asset-row';
    const img = looksLikeImage(a.name || a.url);
    row.innerHTML = `${img ? `<img class="asset-thumb" loading="lazy" alt="">` : `<div class="asset-thumb asset-file">${icon('attachment')}</div>`}
      <div class="asset-info"><div class="asset-name"></div><div class="asset-meta"></div><div class="asset-refs"></div></div>
      <div class="asset-actions"><a class="asset-dl" download title="Download">${icon('download')}</a><button class="asset-rename" title="Rename">Rename</button><button class="asset-del">Delete</button></div>`;
    if (img) {
      // thumb first; a missing sidecar falls back to the original AND generates the thumb in
      // the background (self-healing — the next visit gets the small file)
      const el = $('.asset-thumb', row);
      const orig = fileHref(a.url) || '';
      if (thumbable(orig) && orig.startsWith('/files/')) {
        el.onerror = () => { el.onerror = null; el.src = orig; ensureThumb(orig, el); };
        el.src = thumbHref(orig);
      } else {
        el.src = orig;
      }
    }
    $('.asset-name', row).textContent = a.name || a.url.split('/').pop();
    const bits = [fmtBytes(a.size)];
    if (a.mtime) bits.push(new Date(a.mtime).toLocaleDateString());
    bits.push(unused ? 'unused' : `used in ${refs.length}`);
    if (a.missing) bits.push('missing on disk');
    $('.asset-meta', row).textContent = bits.filter(Boolean).join(' · ');
    $('.asset-dl', row).href = fileHref(a.url) || '#';
    const refsEl = $('.asset-refs', row);
    for (const r of (refs || [])) {
      const b = document.createElement('button');
      b.className = 'asset-ref';
      b.textContent = '→ ' + (r.pageTitle || 'note');
      b.addEventListener('click', () => jump(r.node));
      refsEl.append(b);
    }
    return row;
  }

  let usedData = null, unusedData = null;

  async function renderUsed() {
    listEl.innerHTML = 'Loading…';
    try { usedData = (await (await fetch(apiBase + '/assets')).json()).assets || []; }
    catch { listEl.innerHTML = '<div class="history-empty">Could not load assets.</div>'; return; }
    paintUsed();
  }
  function paintUsed() {
    if (!usedData) return;
    if (!usedData.length) { listEl.innerHTML = '<div class="history-empty">No files attached in this graph yet.</div>'; return; }
    const items = usedData.filter(matchAsset);
    listEl.innerHTML = '';
    if (!items.length) { listEl.innerHTML = '<div class="history-empty">No files match your search.</div>'; return; }
    for (const a of items) {
      const row = assetRow(a, { refs: a.refs });
      $('.asset-rename', row).addEventListener('click', async () => {
        const name = prompt('Rename file:', a.name || '');
        if (name == null || !name.trim() || name === a.name) return;
        try {
          await fetch(apiBase + '/assets/rename', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: a.url, name: name.trim() }) });
          const full = await (await fetch(apiBase + '/doc')).json();
          showToast('Renamed to ' + name.trim());
          adoptRemote(full.version, full.doc);
        } catch { showToast('Rename failed'); }
      });
      $('.asset-del', row).addEventListener('click', async () => {
        if (!confirm(`Delete "${a.name}" and remove it from ${a.refs.length} note(s)?`)) return;
        try {
          await fetch(apiBase + '/assets/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: a.url }) });
          const full = await (await fetch(apiBase + '/doc')).json();
          showToast('Deleted ' + a.name);
          adoptRemote(full.version, full.doc);   // updates the doc + re-renders the assets view
        } catch { showToast('Delete failed'); }
      });
      listEl.append(row);
    }
  }

  async function renderUnused() {
    listEl.innerHTML = 'Loading…';
    try {
      const r = await fetch(apiBase + '/assets/orphans');
      if (r.status === 403) { unusedData = null; listEl.innerHTML = '<div class="history-empty">Only the graph owner can manage unused files.</div>'; return; }
      unusedData = (await r.json()).orphans || [];
    } catch { listEl.innerHTML = '<div class="history-empty">Could not load unused files.</div>'; return; }
    paintUnused();
  }
  function paintUnused() {
    if (!unusedData) return;
    if (!unusedData.length) { listEl.innerHTML = '<div class="history-empty">No unused files — everything is referenced by a note.</div>'; return; }
    const items = unusedData.filter(matchAsset);
    listEl.innerHTML = '';
    const bar = document.createElement('div');
    bar.className = 'asset-orphanbar';
    bar.innerHTML = `<span>${items.length} unused · ${fmtBytes(items.reduce((s, o) => s + (o.size || 0), 0))}</span><button class="asset-delall">Delete all</button>`;
    $('.asset-delall', bar).addEventListener('click', async () => {
      if (!items.length) return;
      if (!confirm(`Delete all ${items.length} unused file(s)${assetsQuery ? ' matching your search' : ''}? This can't be undone.`)) return;
      try { await fetch(apiBase + '/assets/orphans/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ names: items.map(o => o.name) }) }); showToast('Deleted unused files'); renderUnused(); }
      catch { showToast('Delete failed'); }
    });
    listEl.append(bar);
    if (!items.length) { const e = document.createElement('div'); e.className = 'history-empty'; e.textContent = 'No files match your search.'; listEl.append(e); return; }
    for (const o of items) {
      const row = assetRow(o, { unused: true });
      $('.asset-rename', row).addEventListener('click', async () => {
        const suggested = (o.name || '').replace(/^[a-z0-9]{6,}-/, '');   // hide the stored uid prefix
        const name = prompt('Rename file:', suggested);
        if (name == null || !name.trim()) return;
        try {
          await fetch(apiBase + '/assets/orphans/rename', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: o.name, newName: name.trim() }) });
          showToast('Renamed to ' + name.trim()); renderUnused();
        } catch { showToast('Rename failed'); }
      });
      $('.asset-del', row).addEventListener('click', async () => {
        if (!confirm(`Permanently delete the unused file "${o.name}"?`)) return;
        try { await fetch(apiBase + '/assets/orphans/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ names: [o.name] }) }); showToast('Deleted ' + o.name); renderUnused(); }
        catch { showToast('Delete failed'); }
      });
      listEl.append(row);
    }
  }

  (assetsTab === 'unused' ? renderUnused : renderUsed)();
};

function restoreTrashEntry(entry) {
  // remap ids on conflict (e.g. restored twice via undo interplay)
  const idMap = new Map();
  for (const oldId of Object.keys(entry.nodes)) {
    idMap.set(oldId, doc.nodes[oldId] ? uid() : oldId);
  }
  for (const [oldId, node] of Object.entries(entry.nodes)) {
    const cloned = structuredClone(node);
    cloned.id = idMap.get(oldId);
    cloned.children = (node.children || []).map(c => idMap.get(c)).filter(Boolean);
    if (cloned.mirror && !doc.nodes[cloned.mirror]) {
      // the target was deleted while this sat in the trash. If it was promoted, its own
      // trash entry is the forwarding record (the original was converted to a mirror of
      // its heir before being trashed) — walk the chain to the live successor.
      let t = cloned.mirror;
      const seen = new Set();
      while (t && !doc.nodes[t] && !seen.has(t)) {
        seen.add(t);
        const fwd = (doc.trash || []).map(e => e.nodes[t]).find(x => x && x.mirror);
        t = fwd ? fwd.mirror : null;
      }
      if (t && doc.nodes[t]) cloned.mirror = t; // healed; otherwise it restores broken, as before
    }
    recOld(cloned.id); // restored node → undo removes it
    doc.nodes[cloned.id] = cloned;
  }
  const newRoot = idMap.get(entry.root);
  const parent = entry.parent && doc.nodes[entry.parent] ? entry.parent : HOME;
  rebuildParentMap();
  insertAt(parent, Math.min(entry.index ?? 0, kidsOf(parent).length), newRoot);
  rebuildParentMap();
}

$('#trash-close').addEventListener('click', () => { $('#trash-overlay').hidden = true; });
$('#trash-empty').addEventListener('click', () => {
  if (!trashList().length) return;
  if (!confirm('Permanently delete everything in the trash?')) return;
  snapshot();
  recTrash();
  doc.trash = [];
  markDirty();
  $('#trash-list').innerHTML = '<div class="trash-empty-msg">The trash is empty.</div>';
});
$('#trash-overlay').addEventListener('mousedown', e => { if (e.target.id === 'trash-overlay') e.target.hidden = true; });

/* ---------------- L. quick capture ---------------- */

const captureOverlay = $('#capture-overlay');
const captureInput = $('#capture-input');

window.showCapture = function showCapture() {
  commitActiveText();
  captureOverlay.hidden = false;
  // keep any draft: a stray Esc / outside click shouldn't lose a half-written capture
  captureInput.focus();
};

// captures land under today's journal in a capture bullet: today → <target> → item(s).
// The target name is the account-wide captureParent pref (Settings → Editing), default "Inbox".
function captureTargetLabel() { return (settings.captureParent || '').trim() || 'Inbox'; }
function findOrCreateInbox() {
  const day = ensureDay(todayStr());
  // drop stray empty bullets (e.g. an unused placeholder) so capture leaves no blank line
  for (const c of [...kidsOf(day)]) {
    if (!kidsOf(c).length && !plainOf(N(c).text).trim()) deleteSubtree(c);
  }
  const label = captureTargetLabel();
  let inbox = kidsOf(day).find(id => plainOf(N(id).text).trim().toLowerCase() === label.toLowerCase());
  if (!inbox) {
    inbox = makeNode(escHtml(label));
    insertAt(day, kidsOf(day).length, inbox);
  }
  return inbox;
}

// capture-time enhancement: a natural-language date at the end of a line
// becomes a real date pill (so "call mom tomorrow" doesn't rot into the wrong
// day next week), and the capitalize setting applies like it does in the editor
function enhanceCaptureSpec(spec) {
  const plain = plainOf(spec.text);
  const hit = nlDate(plain);
  if (hit && hit.start + hit.phrase.length === plain.length && spec.text.endsWith(escHtml(hit.phrase))) {
    // rhizome: a single captured date links to its day page; ranges stay pills
    const ref = hit.iso2
      ? `<time datetime="${hit.iso}/${hit.iso2}">${escHtml(`${formatDate(hit.iso)} – ${formatDate(hit.iso2)}`)}</time>`
      : dayLinkHtml(hit.iso);
    spec.text = spec.text.slice(0, spec.text.length - escHtml(hit.phrase).length).replace(/\s+$/, ' ') + ref;
  }
  if (settings.capitalize) spec.text = applyCapitalize(spec.text);
  spec.children.forEach(enhanceCaptureSpec);
}

// a leading local HH:mm, exactly like the `r` command and the iOS capture
function captureTimePrefix() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} `;
}

function doCapture() {
  const text = captureInput.value;
  const forest = parseIndentedText(text);
  if (!forest.length) { captureOverlay.hidden = true; return; }
  snapshot(); // rhizome: before enhance — a captured date may create its day node
  forest.forEach(enhanceCaptureSpec);
  // stamp each top-level line with the time (children stay as typed), if enabled
  if (settings.captureTimestamp !== false) {
    const stamp = captureTimePrefix();
    forest.forEach(spec => { spec.text = stamp + spec.text; });
  }
  const inbox = findOrCreateInbox();
  materializeForest(forest, inbox);
  captureInput.value = '';
  captureOverlay.hidden = true;
  renderPage();
  markDirty();
  showToast(`Captured to ${captureTargetLabel()}`, { label: 'Open', fn: () => zoomTo(inbox) });
}

window.captureKeydown = function captureKeydown(e) {
  if (e.key === 'Escape') { e.preventDefault(); captureOverlay.hidden = true; return; }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doCapture(); return; }
  // Tab indents the current line (the box's nesting model) instead of leaving the field
  if (e.key === 'Tab' && e.target === captureInput) {
    e.preventDefault();
    const ta = captureInput;
    const s = ta.selectionStart, end = ta.selectionEnd, v = ta.value;
    const lineStart = v.lastIndexOf('\n', s - 1) + 1;
    if (e.shiftKey) {
      const remove = v.startsWith('  ', lineStart) ? 2 : v.startsWith(' ', lineStart) ? 1 : 0;
      if (remove) {
        ta.value = v.slice(0, lineStart) + v.slice(lineStart + remove);
        ta.selectionStart = Math.max(lineStart, s - remove);
        ta.selectionEnd = Math.max(lineStart, end - remove);
      }
    } else {
      ta.value = v.slice(0, lineStart) + '  ' + v.slice(lineStart);
      ta.selectionStart = s + 2;
      ta.selectionEnd = end + 2;
    }
  }
};

$('#capture-save').addEventListener('click', doCapture);
captureOverlay.addEventListener('mousedown', e => { if (e.target === captureOverlay) captureOverlay.hidden = true; });

/* ---------------- M. sharing ---------------- */

async function fetchShares() {
  if (SHARE_TOKEN) return;
  try {
    state.shares = await (await fetch(apiBase + '/shares')).json();
  } catch { state.shares = []; }
}

function showSharePop(anchor, id) {
  openPopover(anchor, pop => renderSharePop(pop, id));
}

// rebuilds itself in place so creating a link immediately reveals it (no reopen)
function renderSharePop(pop, id) {
  const existing = state.shares.find(s => s.id === id);
  pop.className = 'popover share-pop';
  pop.innerHTML = '';
  const title = document.createElement('div');
  title.className = 'pop-title';
  title.textContent = existing ? 'Public link' : 'Create a public link';
  pop.append(title);

  if (existing) {
    const linkRow = document.createElement('div');
    linkRow.className = 'share-link-row';
    const input = document.createElement('input');
    input.readOnly = true;
    input.value = location.origin + '/s/' + existing.token;
    input.addEventListener('focus', () => input.select());
    const copy = document.createElement('button');
    copy.className = 'textbtn';
    copy.textContent = 'Copy';
    copy.addEventListener('click', async () => {
      await navigator.clipboard?.writeText(input.value).catch(() => {});
      copy.textContent = 'Copied';
      setTimeout(() => { copy.textContent = 'Copy'; }, 1200);
    });
    linkRow.append(input, copy);
    pop.append(linkRow);

    const modeNote = document.createElement('div');
    modeNote.className = 'pop-title';
    modeNote.textContent = existing.mode === 'edit' ? 'Anyone with the link can edit' : 'Anyone with the link can view';
    pop.append(modeNote);
    input.focus();

    pop.append(menuItem('Revoke link', icon('close'), async () => {
      await fetch(apiBase + '/shares/' + existing.token, { method: 'DELETE' });
      await fetchShares();
      elById.get(id)?.classList.toggle('shared-ring', state.shares.some(s => s.id === id));
      renderSharePop(pop, id);
    }, { danger: true, keepOpen: true }));
  } else {
    const make = mode => async () => {
      const res = await fetch(apiBase + '/shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeId: id, mode }),
      });
      const data = await res.json();
      await fetchShares();
      elById.get(id)?.classList.add('shared-ring'); // update the indicator without a re-render (which would close the popover)
      renderSharePop(pop, id);   // now shows the link + Copy, popover stays open
      await navigator.clipboard?.writeText(location.origin + data.url).catch(() => {});
      showToast('Public link created & copied');
    };
    pop.append(
      menuItem('View only', icon('view'), make('view'), { keepOpen: true }),
      menuItem('Can edit', icon('edit'), make('edit'), { keepOpen: true }),
    );
  }
}

/* ---------------- N. attachments & AI ---------------- */

let attachTargetId = null;

function attachTo(id) {
  attachTargetId = contentIdOf(id); // attachments are content — shared by every instance
  $('#attach-file').click();
}

$('#attach-file').addEventListener('change', e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length && attachTargetId) window.uploadAttachments(attachTargetId, files);
});

/* ---------------- client-side thumbnails ----------------
   The zero-dep server has no image codecs, so the BROWSER downsamples: at upload time for
   new images, and lazily for old ones (whoever views the full-size original anyway generates
   the sidecar <stored>.thumb.webp in the background — self-healing, next visit is fast). */
const THUMB_MAX = 480;
const thumbable = url => /\.(png|jpe?g|webp|gif|bmp)$/i.test((url || '').split('?')[0]);
const thumbHref = url => url + '.thumb.webp';
async function makeThumbBlob(source) {
  const bmp = await createImageBitmap(source);
  const scale = Math.min(1, THUMB_MAX / Math.max(bmp.width, bmp.height));
  if (scale === 1 && source.size < 100 * 1024) { bmp.close(); return null; }   // already small
  const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c.convertToBlob({ type: 'image/webp', quality: 0.8 });
}
function uploadThumb(storedUrl, blob) {
  const name = decodeURIComponent(storedUrl.replace(/^\/files\//, ''));
  return fetch('/api/thumb?name=' + encodeURIComponent(name), { method: 'POST', body: blob });
}
const thumbQueue = [];
let thumbBusy = false;
function ensureThumb(url, imgEl) {
  if (!thumbable(url) || !url.startsWith('/files/')) return;
  thumbQueue.push({ url, imgEl });
  pumpThumbs();
}
async function pumpThumbs() {
  if (thumbBusy) return;
  const job = thumbQueue.shift();
  if (!job) return;
  thumbBusy = true;
  try {
    const r = await fetch(job.url);
    if (r.ok) {
      const t = await makeThumbBlob(await r.blob());
      if (t) {
        await uploadThumb(job.url, t);
        if (job.imgEl?.isConnected) job.imgEl.src = thumbHref(job.url);
      }
    }
  } catch { /* thumbs are best-effort (HEIC etc. won't decode — the original stays) */ }
  thumbBusy = false;
  pumpThumbs();
}

window.uploadAttachments = async function uploadAttachments(id, files) {
  if (state.readOnly || SHARE_TOKEN) { showToast('Attachments are unavailable on shared links'); return; }
  id = contentIdOf(id); // attachments are content — a paste onto a mirror attaches to the target
  snapshot();
  recOld(id); // capture the node before the async upload mutates its files
  let added = 0;
  uploadingIds.add(id); renderPage();   // show a spinner on the bullet while uploading
  try {
  for (const file of files) {
    if (file.size > 32 * 1024 * 1024) { showToast(`"${file.name}" is over the 32 MB limit`); continue; }
    try {
      const res = await fetch('/api/upload?name=' + encodeURIComponent(file.name || 'pasted-image.png'), {
        method: 'POST',
        body: file,
      });
      if (!res.ok) {
        let err = ''; try { err = (await res.json()).error || ''; } catch { /* non-json */ }
        throw new Error(err || 'upload failed');
      }
      const data = await res.json();
      // new images ship their thumbnail right away (fire-and-forget, from the local blob)
      if (/^image\//.test(file.type || '')) {
        makeThumbBlob(file).then(t => t && uploadThumb(data.url, t)).catch(() => { /* best-effort */ });
      }
      const n = N(id);
      if (!n.files) n.files = [];
      n.files.push({ url: data.url, name: data.name, type: file.type || '', size: data.size });
      // label an otherwise-empty image bullet with the file name, so editing it shows text
      // (not an empty node) — matches the "file name while editing, image otherwise" behaviour
      if (!plainOf(n.text || '').trim()) n.text = escHtml(data.name || 'image');
      touch(id);
      added++;
    } catch (e) {
      const m = String((e && e.message) || '');
      // surface the server's reason (e.g. a storage-quota block) instead of a generic failure
      showToast(/quota|storage|limit/i.test(m) ? m : `Could not upload "${file.name}"`);
    }
  }
  } finally {
    uploadingIds.delete(id);
  }
  if (added) {
    renderPage();
    markDirty();
    showToast(`Attached ${added} file${added === 1 ? '' : 's'}`);
  } else {
    renderPage();   // clear the spinner even if nothing was added
  }
};

// one-shot canned AI actions (preset prompts over the same proxy as free-form Ask AI)
const AI_PRESETS = [
  ['AI: Summarize', 'Summarize this item and its children into a few concise bullet points.'],
  ['AI: Find tasks', "Extract the actionable tasks from this item and its children as a checklist; format each line as '- [ ] task'."],
  ['AI: Draft an outline', 'Draft a structured, nested outline that expands on this item.'],
  ['AI: Fix grammar & spelling', 'Rewrite this item and its children with corrected grammar and spelling, preserving the meaning and the nesting.'],
  ['AI: Make shorter', 'Rewrite this item and its children to be more concise, preserving the structure.'],
];

// step to the next configured Ask AI model (wraps around); persists the choice
function cycleAiModel() {
  if (state.aiModels.length < 2) return;
  const i = state.aiModels.indexOf(state.aiModel);
  setAiModel(state.aiModels[(i + 1) % state.aiModels.length]);
}

// human-readable duration for the response-time badge: "820ms", "4.3s"
function fmtAiDuration(ms) {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

// send a prompt + the item's subtree to the AI proxy and graft the reply in as sub-items.
// setTitle: when the target bullet is empty (a free-form ask), write the prompt into it so the
// question is visible above its answer. trackTime: append how long the reply took to that bullet.
async function aiRun(id, prompt, { setTitle = false, trackTime = false, includePage = false } = {}) {
  const model = state.aiModel;
  showToast(model ? `Asking ${model}…` : 'Asking AI…');
  // context is the selected item's subtree; opt in to the whole page/day (e.g. "summarize this
  // page") — otherwise a standalone question ("was ist der Sommer?") isn't derailed by page content
  let context;
  if (includePage) {
    const page = (typeof refGroupOf === 'function' ? refGroupOf(id) : pageOf(id));
    context = subtreeToText(page && page !== id ? page : id, 0);
  } else {
    context = subtreeToText(id, 0);
  }
  const t0 = performance.now();
  try {
    const res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, context, model }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'AI request failed');
    const forest = parseIndentedText(data.text || '');
    if (!forest.length) throw new Error('the AI returned nothing usable');
    const dur = trackTime ? fmtAiDuration(performance.now() - t0) : '';
    closeAllPopovers();
    snapshot();
    if (setTitle && !plainOf(N(id).text).trim()) { touch(id); N(id).text = escHtml(prompt) + (dur ? ` (${dur})` : ''); }
    N(id).collapsed = false;
    materializeForest(forest, id);
    renderPage();
    markDirty();
    showToast(`${model || 'AI'} results added${dur ? ' · ' + dur : ''}`, { label: 'Undo', fn: undo });
  } catch (err) {
    showToast(String(err.message || err));
  }
}

function askAI(id) {
  const item = elById.get(id);
  const anchor = item?.querySelector('.content') || document.body;
  openPopover(anchor, pop => {
    const title = document.createElement('div');
    title.className = 'pop-title';
    title.textContent = 'Ask AI about this item';
    const row = document.createElement('div');
    row.className = 'comment-input-row';
    const ta = document.createElement('textarea');
    ta.placeholder = 'e.g. break this into steps, brainstorm ideas, summarize…';
    const go = document.createElement('button');
    go.className = 'textbtn';
    go.textContent = 'Go';
    const mkCheck = (key) => {
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.checked = localStorage.getItem(key) === '1';
      c.addEventListener('change', () => localStorage.setItem(key, c.checked ? '1' : '0'));
      return c;
    };
    const pageCtx = mkCheck('aiPageContext');
    const track = mkCheck('aiTrackTime');
    const run = async () => {
      const prompt = ta.value.trim();
      if (!prompt) return;
      go.textContent = '…';
      go.disabled = true;
      await aiRun(id, prompt, { setTitle: true, trackTime: track.checked, includePage: pageCtx.checked }); // closes on success; on error stays
      go.textContent = 'Go';
      go.disabled = false;
    };
    go.addEventListener('click', run);
    ta.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); }
      if (e.key === 'Escape') { e.preventDefault(); closeAllPopovers(); }
    });
    pop.append(title);
    if (state.aiModels.length > 1) {
      const mrow = document.createElement('label');
      mrow.className = 'ai-model-row';
      mrow.textContent = 'Model ';
      const sel = document.createElement('select');
      sel.className = 'ai-model-select';
      for (const m of state.aiModels) {
        const o = document.createElement('option');
        o.value = m; o.textContent = m; if (m === state.aiModel) o.selected = true;
        sel.append(o);
      }
      sel.addEventListener('change', () => setAiModel(sel.value));
      sel.addEventListener('keydown', e => e.stopPropagation());
      mrow.append(sel);
      pop.append(mrow);
    }
    row.append(ta, go);
    pop.append(row);
    const checkRow = (cb, label) => {
      const l = document.createElement('label');
      l.className = 'ai-track-row';
      l.append(cb, document.createTextNode(' ' + label));
      return l;
    };
    pop.append(checkRow(pageCtx, 'Include page as context'));
    pop.append(checkRow(track, 'Track response time'));
    setTimeout(() => ta.focus(), 30);
  });
}

/* ---------------- O. item menu ---------------- */

window.showItemMenu = function showItemMenu(anchor, id) {
  const cid = contentIdOf(id);   // mirrors get the FULL menu — content actions hit the target
  const n = N(cid);
  if (isMirror(id) && !mirrorTarget(id)) {
    // broken mirror (original gone, nothing promoted — e.g. restored from an old trash)
    openPopover(anchor, pop => {
      pop.append(menuItem('Delete mirror', icon('trash-can'), () => opDelete(id), { danger: true }));
    });
    return;
  }
  openPopover(anchor, pop => {
    if (isMirror(id)) pop.append(menuItem('Open original', icon('intersect'), () => zoomTo(cid)));
    if (!state.readOnly) {
      pop.append(
        menuItem(n.done ? 'Mark incomplete' : 'Complete', '✓', () => opToggleDone(id), { hint: 'Ctrl+Enter' }),
        menuItem(n.note != null ? 'Edit note' : 'Add note', '≡', () => opAddNote({ id, field: 'text' })),
      );
      // an image bullet hides its text behind the picture and a tap there opens the lightbox,
      // so the menu carries the way back to the caret (on touch there is no Alt-click)
      if (n.files?.length) pop.append(menuItem('Edit text', icon('edit'), () => focusItem(id, 'text', 'end')));
    }
    pop.append(menuItem('Zoom in', icon('zoom--in'), () => zoomTo(cid), { hint: 'Alt+→' }));
    if (!state.readOnly) {
      // turn into…
      const title = document.createElement('div');
      title.className = 'pop-title';
      title.textContent = 'Turn into';
      pop.append(title);
      const seg = document.createElement('div');
      seg.className = 'seg seg-wrap';
      const types = [['•', 'bullet'], ['☑', 'todo'], ['1.', 'number'], ['H₁', 'h1'], ['H₂', 'h2'], ['❝', 'quote'], ['{}', 'codeblock'], ['▦', 'board']];
      for (const [label, fmt] of types) {
        const b = document.createElement('button');
        b.textContent = label;
        b.title = fmt;
        if (fmtOf(cid) === fmt) b.classList.add('active');
        b.addEventListener('click', () => { closeAllPopovers(); opSetFormat(id, fmt); });
        seg.append(b);
      }
      pop.append(seg);
      pop.append(document.createElement('hr'));
      // rhizome: trimmed for a Roam-style bullet menu — no Next Week, no mirror
      // variants beyond Mirror / Mirror to Today, no Count / Export (doc-wide
      // export stays in the main menu), no Present / Copy-as-text
      pop.append(
        menuItem('Add date', icon('calendar'), () => openDatePop({ id, field: 'text', el: elById.get(id)?.querySelector('.content') }), { hint: '!!' }),
        menuItem('Move to Today', icon('calendar'), () => moveItemToDay(id, dateOffset(0))),
        menuItem('Move to Tomorrow', icon('calendar'), () => moveItemToDay(id, dateOffset(1))),
        menuItem('Move to Date…', icon('calendar'), () => pickDate(anchor, iso => moveItemToDay(id, iso))),
        document.createElement('hr'),
        menuItem('Move to…', icon('arrow--right'), () => openNodePicker('Move to…', t => moveItemTo(id, t), subtreeOf(id)), { hint: 'Alt+Ctrl+M' }),
        menuItem('Mirror', icon('intersect'), () => opMirror(id), { hint: 'Alt+Shift+M' }),
        menuItem('Mirror to Today', icon('intersect'), () => mirrorItemToDate(id, dateOffset(0))),
        menuItem('Duplicate', icon('copy'), () => opDuplicate(id), { hint: 'Ctrl+D' }),
        document.createElement('hr'),
        menuItem('Comments', icon('chat'), () => {
          const it = elById.get(id);
          window.showComments(it?.querySelector(':scope > .row') || anchor, id);
        }),
        menuItem('Attach file', icon('attachment'), () => attachTo(id)),
        menuItem('Save as template', icon('template'), () => saveAsTemplate(cid)),
        menuItem('Insert template…', icon('template'), () => insertTemplatePop(anchor, { id, field: 'text' })),
      );
      if (hasKids(cid)) pop.append(
        menuItem('Sort A → Z', icon('arrow--down'), () => opSort(id, 1)),
        menuItem('Sort Z → A', icon('arrow--up'), () => opSort(id, -1)),
        menuItem('Expand all', icon('chevron--down'), () => setSubtreeCollapsed(id, false)),
        menuItem('Collapse all', icon('chevron--right'), () => setSubtreeCollapsed(id, true)),
      );
      if (state.aiEnabled) {
        pop.append(menuItem('Ask AI…', icon('magic-wand--filled'), () => askAI(id)));
        for (const [label, instr] of AI_PRESETS) pop.append(menuItem(label, icon('magic-wand--filled'), () => aiRun(id, instr)));
        if (state.aiModels.length > 1) pop.append(menuItem('AI model: ' + state.aiModel, icon('magic-wand--filled'), () => { cycleAiModel(); showToast('AI model → ' + state.aiModel); }));
      }
    }
    pop.append(document.createElement('hr'));
    if (!SHARE_TOKEN && state.authRequired !== null) {
      pop.append(menuItem(state.shares.some(s => s.id === id) ? 'Sharing…' : 'Share', icon('share'), () => {
        showSharePop(anchor, id);
      }));
    }
    pop.append(
      menuItem('Copy link', icon('link'), async () => {
        await navigator.clipboard?.writeText(location.origin + location.pathname + '#/n/' + cid);
        showToast('Link copied');
      }, { hint: 'Alt+Shift+L' }),
    );
    if (!state.readOnly) {
      pop.append(
        document.createElement('hr'),
        menuItem('Delete', icon('trash-can'), () => opDelete(id), { hint: 'Ctrl+Shift+⌫', danger: true }),
      );
    }
    const tnode = N(cid);
    const ts = v => v ? new Date(v).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
    const foot = document.createElement('div');
    foot.className = 'pop-title pop-foot';
    foot.innerHTML = `<span><b>Changed</b> ${ts(tnode.m)}</span><span><b>Created</b> ${ts(tnode.c)}</span>`;
    pop.append(foot);
  });
};

/* ---------------- P. main menu ---------------- */

function segRow(options, getCurrent, onPick) {
  const seg = document.createElement('div');
  seg.className = 'seg';
  for (const [label, value] of options) {
    const b = document.createElement('button');
    b.textContent = label;
    if (getCurrent() === value) b.classList.add('active');
    b.addEventListener('click', () => {
      onPick(value);
      $$('button', seg).forEach(x => x.classList.toggle('active', x === b));
    });
    seg.append(b);
  }
  return seg;
}

// Storage statistics for the signed-in user: pages, note bytes, image bytes, and (if the admin
// set one) a quota bar with the used %, the x/x total, and the soft-tolerance band colour.
function renderStats(host) {
  host.innerHTML = '<div class="set-subpanel"><div class="stats-body">Loading…</div></div>';
  const box = host.querySelector('.stats-body');
  (async () => {
    let s;
    try { s = await (await fetch('/api/me/stats')).json(); } catch { box.textContent = 'Could not load statistics.'; return; }
    const rows = [['Pages', String(s.pages)], ['Notes', fmtBytes(s.noteBytes)], ['Images & files', fmtBytes(s.fileBytes)], ['Total', fmtBytes(s.totalBytes)]];
    box.innerHTML = rows.map(([k, v]) => `<div class="stat-row"><span class="stat-k">${k}</span><span class="stat-v">${escHtml(v)}</span></div>`).join('');
    if (s.quotaBytes > 0) {
      const pct = s.totalBytes / s.quotaBytes * 100;
      const hardPct = 100 + (s.tolerancePct || 0);
      const band = pct <= 100 ? 'ok' : pct <= hardPct ? 'soft' : 'over';
      box.insertAdjacentHTML('beforeend', `<div class="quota-wrap quota-${band}">
        <div class="quota-head"><span>${pct.toFixed(pct < 10 ? 1 : 0)}% used</span><span>${fmtBytes(s.totalBytes)} / ${fmtBytes(s.quotaBytes)}</span></div>
        <div class="quota-bar"><div class="quota-fill" style="width:${Math.min(100, pct)}%"></div></div>
        ${band === 'soft' ? `<div class="quota-note">Over your quota — within the ${s.tolerancePct}% grace. Free space soon.</div>` : ''}
        ${band === 'over' ? '<div class="quota-note">Storage full — new uploads are blocked until you free space.</div>' : ''}
      </div>`);
    } else {
      box.insertAdjacentHTML('beforeend', '<div class="quota-none">No storage limit set.</div>');
    }
  })();
}

/* ---------------- settings dialog (categorized) ---------------- */
// A focused, tabbed dialog for preferences (Appearance / Editing / Account), so the ⋮
// menu can stay a short list of actions. Reuses the seg controls + overlay conventions.
function showSettings(initialTab) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="settings-dialog" role="dialog" aria-label="Settings">
    <div class="settings-head">
      <button class="iconbtn settings-back" aria-label="Back" hidden>${icon('arrow--left')}</button>
      <h2 class="settings-title">Settings</h2>
      <div class="settings-search-wrap">
        <input class="settings-search" type="search" placeholder="Search settings…" aria-label="Search settings" autocomplete="off">
      </div>
      <button class="iconbtn settings-close" aria-label="Close">×</button>
    </div>
    <div class="settings-main">
      <nav class="settings-rail" aria-label="Settings categories"></nav>
      <div class="settings-body"></div>
    </div>
  </div>`;
  document.body.append(ov);
  const rail = ov.querySelector('.settings-rail');
  const body = ov.querySelector('.settings-body');
  const backBtn = ov.querySelector('.settings-back');
  const titleEl = ov.querySelector('.settings-title');
  const searchEl = ov.querySelector('.settings-search');
  const close = () => ov.remove();
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
  ov.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    // Esc steps back out of a sub-view or clears a search before closing the dialog
    if (!backBtn.hidden) { showTab(currentTab); }
    else if (searchEl.value) { searchEl.value = ''; showTab(currentTab); }
    else close();
  });
  ov.querySelector('.settings-close').addEventListener('click', close);

  // building blocks, all appending into the current category's body
  const group = title => {
    const g = document.createElement('div');
    g.className = 'set-group';
    if (title) { const h = document.createElement('h3'); h.textContent = title; g.append(h); }
    body.append(g);
    return g;
  };
  const choice = (g, label, options, get, set) => {
    const row = document.createElement('div');
    row.className = 'set-row';
    const l = document.createElement('span');
    l.className = 'set-label';
    l.textContent = label;
    row.append(l, segRow(options, get, v => { set(v); saveSettings(); }));
    g.append(row);
  };
  const bool = (g, label, get, set) =>
    choice(g, label, [['On', true], ['Off', false]], get, set);
  const textRow = (g, label, get, set, opts = {}) => {
    const row = document.createElement('div');
    row.className = 'set-row';
    const l = document.createElement('span');
    l.className = 'set-label';
    l.textContent = label;
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'set-text';
    inp.value = get() || '';
    inp.placeholder = opts.placeholder || '';
    inp.addEventListener('change', () => { set(inp.value); saveSettings(); });
    row.append(l, inp);
    g.append(row);
  };
  const action = (g, label, onClick, opts = {}) => {
    const b = document.createElement('button');
    b.className = 'set-action' + (opts.danger ? ' danger' : '');
    b.textContent = label;
    b.addEventListener('click', onClick);
    g.append(b);
  };

  const tabs = [];
  const addTab = (name, render) => tabs.push({ name, render });

  addTab('Appearance', () => {
    let g = group('Theme & colour');
    choice(g, 'Skin', [['Rhizome', 'default'], ['Roam', 'roam']],
      () => settings.skin || 'default', v => { settings.skin = v; applyTheme(); });
    choice(g, 'Theme', [['Light', 'light'], ['Auto', 'auto'], ['Dark', 'dark']],
      () => settings.theme, v => { settings.theme = v; applyTheme(); });
    choice(g, 'Accent', [['Clay', 'terracotta'], ['Sage', 'sage'], ['Indigo', 'indigo'], ['Ink', 'ink']],
      () => settings.accent, v => { settings.accent = v; applyTheme(); }); // inert under the Roam skin (accent is pinned to Roam blue)
    choice(g, 'Font', [['Sans', 'default'], ['Serif', 'serif'], ['System', 'system'], ['Mono', 'mono']],
      () => settings.font, v => { settings.font = v; applyTheme(); });
    g = group('Layout');
    choice(g, 'Density', [['Cozy', 'cozy'], ['Compact', 'compact']],
      () => settings.density, v => { settings.density = v; applyTheme(); });
    choice(g, 'Page width', [['Reading', 'reading'], ['Full', 'full']],
      () => settings.width, v => { settings.width = v; applyTheme(); });
    choice(g, 'Date format', [['Jun 12', 'medium'], ['Fri, Jun 12', 'dow'], ['6/12', 'short'], ['ISO', 'iso']],
      () => settings.dateFormat, v => { settings.dateFormat = v; renderPage(); });
    choice(g, 'Expand arrows', [['Always', 'always'], ['On hover', 'hover']],
      () => settings.arrows === 'always' ? 'always' : 'hover', v => { settings.arrows = v; applyTheme(); });
    g = group('Display');
    bool(g, 'Show rhizome logo', () => settings.showLogo !== false, v => { settings.showLogo = v; applyTheme(); window.pushSharedPref('showLogo'); });
    bool(g, 'Show completed items', () => !!settings.showCompleted, v => { settings.showCompleted = v; renderPage(); });
    bool(g, 'Abbreviate namespaces', () => settings.nsAbbrev === true, v => { settings.nsAbbrev = v; applyTheme(); renderPage(); window.renderSidebar?.(); });
    bool(g, 'Smooth animations', () => settings.animations !== false, v => { settings.animations = v; applyTheme(); });
    bool(g, 'Live hover preview', () => settings.hoverPreview !== false, v => { settings.hoverPreview = v; if (!v) window.__closeHoverPreview?.(); });
    bool(g, 'Breadcrumb trail', () => settings.crumbs !== false, v => { settings.crumbs = v; window.updateCrumbs?.(); });
    choice(g, 'Breadcrumb count', [['3', 3], ['5', 5], ['8', 8]],
      () => parseInt(settings.crumbCount, 10) || 5, v => { settings.crumbCount = v; window.updateCrumbs?.(); });
    g = group('Custom CSS');
    const cssHint = document.createElement('div');
    cssHint.className = 'set-hint';
    cssHint.textContent = 'Style the whole app from your graph, like Roam. Codeblocks on the “rhizome/css” page are injected live.';
    g.append(cssHint);
    action(g, 'Edit custom CSS…', () => {
      snapshot();
      const pid = getOrCreatePage('rhizome/css');
      if (!kidsOf(pid).length) {
        const cb = makeNode(escHtml('/* Custom CSS — applies to the whole app. e.g.  .brand { color: hotpink; } */'), { format: 'codeblock' });
        insertAt(pid, 0, cb);
      }
      markDirty();
      close();
      location.hash = '#/n/' + pid;
    });
  });

  addTab('Editing', () => {
    let g = group('Text');
    bool(g, 'Capitalize first word', () => !!settings.capitalize, v => { settings.capitalize = v; });
    bool(g, 'Rich tags (emoji in tags)', () => !!settings.richTags, v => { settings.richTags = v; renderPage(); });
    bool(g, 'Convert markdown on paste', () => settings.markdownPaste !== false, v => { settings.markdownPaste = v; });
    g = group('Behaviour');
    bool(g, 'Timestamp quick capture', () => settings.captureTimestamp !== false, v => { settings.captureTimestamp = v; window.pushSharedPref('captureTimestamp'); });
    bool(g, 'Timestamp #Log entries', () => settings.logTimestamp !== false, v => { settings.logTimestamp = v; window.pushSharedPref('logTimestamp'); });
    textRow(g, 'Capture target bullet', () => settings.captureParent || '', v => {
      settings.captureParent = v.trim();
      window.pushSharedPref('captureParent');   // account-wide: server captures (share sheet, r, MCP) honor it too
    }, { placeholder: 'Inbox' });
    bool(g, 'Tag duplicates with #copy', () => !!settings.copyTag, v => { settings.copyTag = v; });
    bool(g, 'Video embeds', () => !!settings.embeds, v => { settings.embeds = v; renderPage(); });
    choice(g, 'Week starts', [['Monday', 'mon'], ['Sunday', 'sun']],
      () => settings.weekStart, v => { settings.weekStart = v; });
  });

  if (state.user && !SHARE_TOKEN) {
    addTab('Account', () => {
      let g = group('Account');
      const who = document.createElement('div');
      who.className = 'set-hint';
      who.innerHTML = 'Signed in as <b>' + escHtml(state.user.username) + '</b>';
      g.append(who);
      action(g, 'Change password…', () => pushSub('Change password', host => renderChangePassword(host, () => showTab(currentTab))));
      // external sign-in: link this account to the provider account (or undo it)
      if (state.oidc) {
        const n = state.oidc.name;
        const st = document.createElement('div');
        st.className = 'set-hint';
        st.textContent = state.oidc.linked ? `Sign-in with ${n}: linked` : `Sign-in with ${n}: not linked`;
        g.append(st);
        if (state.oidc.linked) {
          action(g, `Unlink ${n}`, async () => {
            if (!confirm(`Stop signing in with ${n}? Your password keeps working.`)) return;
            const r = await fetch('/api/oidc/link', { method: 'DELETE' });
            if (r.ok) { state.oidc.linked = false; showToast(n + ' unlinked'); showTab(currentTab); }
            else showToast('Could not unlink');
          });
        } else {
          action(g, `Link ${n}…`, () => { location.href = '/api/oidc/link'; });
        }
      }
      action(g, 'API keys…', () => pushSub('API keys', renderApiKeys));
      action(g, 'Statistics…', () => pushSub('Statistics', renderStats));
      g = group('This device');
      const hint = document.createElement('div');
      hint.className = 'set-hint';
      hint.textContent = 'Device name: ' + window.getDeviceName();
      g.append(hint);
      action(g, 'Change device name…', () => {
        const n = prompt('Device name (shown in page history):', window.getDeviceName());
        if (n != null) { window.setDeviceName(n); hint.textContent = 'Device name: ' + window.getDeviceName(); showToast('Device name: ' + window.getDeviceName()); }
      });
      g = group('Session');
      action(g, 'Log out', async () => { await fetch('/api/logout', { method: 'POST' }); location.reload(); }, { danger: true });
    });
    // admins get their own category right below Account
    if (state.user.isAdmin) addTab('Admin', () => renderAdminPanel(body));
  }

  // ---- navigation: top-level category vs. an in-dialog sub-view (with a back arrow) ----
  let currentTab = 0;
  const railBtns = tabs.map((t, i) => {
    const b = document.createElement('button');
    b.className = 'settings-tab';
    b.textContent = t.name;
    b.addEventListener('click', () => { searchEl.value = ''; showTab(i); });
    rail.append(b);
    return b;
  });

  function showTab(i) {
    currentTab = i;
    backBtn.hidden = true;
    titleEl.textContent = 'Settings';
    body.className = 'settings-body';
    body.innerHTML = '';
    tabs[i].render();
    railBtns.forEach((b, j) => b.classList.toggle('active', j === i));
  }
  function pushSub(title, render) {
    backBtn.hidden = false;
    titleEl.textContent = title;
    railBtns.forEach(b => b.classList.remove('active'));
    body.className = 'settings-body in-sub';
    body.innerHTML = '';
    const host = document.createElement('div');
    body.append(host);
    render(host);
  }
  backBtn.addEventListener('click', () => showTab(currentTab));

  // ---- search: harvest every setting/action label, then filter into a flat result list ----
  const index = [];
  tabs.forEach((t, i) => {
    if (t.name === 'Admin') return; // the admin panel fires async fetches on render — don't run it just to index
    body.innerHTML = '';
    tabs[i].render();
    body.querySelectorAll('.set-label').forEach(l => index.push({ label: l.textContent, tab: i }));
    body.querySelectorAll('.set-action').forEach(a => index.push({ label: a.textContent, tab: i }));
  });
  body.innerHTML = '';

  const flash = label => {
    const el = [...body.querySelectorAll('.set-label, .set-action')].find(x => x.textContent === label);
    if (!el) return;
    const row = el.closest('.set-row') || el;
    row.classList.add('set-hit');
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => row.classList.remove('set-hit'), 1600);
  };
  const runSearch = () => {
    const q = searchEl.value.trim().toLowerCase();
    if (!q) { showTab(currentTab); return; }
    backBtn.hidden = true;
    titleEl.textContent = 'Search';
    railBtns.forEach(b => b.classList.remove('active'));
    body.className = 'settings-body';
    body.innerHTML = '';
    const seen = new Set();
    const hits = index.filter(e => e.label.toLowerCase().includes(q) && !seen.has(e.tab + '|' + e.label) && seen.add(e.tab + '|' + e.label));
    if (!hits.length) { body.innerHTML = '<div class="ref-none">No matching settings.</div>'; return; }
    const g = document.createElement('div');
    g.className = 'set-group';
    for (const e of hits) {
      const b = document.createElement('button');
      b.className = 'set-search-result';
      b.innerHTML = `<span class="ssr-label">${escHtml(e.label)}</span><span class="ssr-tab">${escHtml(tabs[e.tab].name)}</span>`;
      b.addEventListener('click', () => { searchEl.value = ''; showTab(e.tab); flash(e.label); });
      g.append(b);
    }
    body.append(g);
  };
  searchEl.addEventListener('input', runSearch);

  showTab(Math.max(0, tabs.findIndex(t => t.name === initialTab)));
}
window.showSettings = showSettings;

// Export format chooser, opened as a small submenu from the ⋮ menu's "Export" item.
function openExportMenu(anchor) {
  openPopover(anchor, pop => {
    pop.append(
      menuItem('Export as text', icon('download'), () => exportDoc('txt')),
      menuItem('Export as Markdown', icon('download'), () => exportDoc('md')),
      menuItem('Export as OPML', icon('download'), () => exportDoc('opml')),
      menuItem('Export as JSON', icon('download'), () => exportDoc('json')),
    );
  });
}

/* ---------------- Q0. customizable topbar ----------------
   Right-click an icon to move it into the ⋯ menu; click it there to bring it
   back. Everything (search box included) reorders by drag & drop; the ⋯ menu
   itself is pinned to the far right. Stored as settings.topbar {order, hidden}. */
const TOPBAR_ITEMS = {
  search: { el: '#searchbox', label: 'Search' },
  home: { el: '#btn-home', label: 'Journal' },
  calendar: { el: '#btn-calendar', label: 'Jump to a day' },
  star: { el: '#btn-star', label: 'Star this page' },
  sync: { el: '#save-state', label: 'Sync status' },
  help: { el: '#btn-help', label: 'Keyboard shortcuts' },
  theme: { el: '#btn-theme', label: 'Light/dark mode' },
  rightbar: { el: '#btn-rightbar', label: 'Right sidebar' },
};
const TOPBAR_DEFAULT = Object.keys(TOPBAR_ITEMS);

function topbarCfg() { return settings.topbar = settings.topbar || {}; }
function topbarHidden() { return (topbarCfg().hidden || []).filter(k => TOPBAR_ITEMS[k] && k !== 'search'); }

function applyTopbar() {
  const bar = $('.topbar-right');
  const hidden = new Set(topbarHidden());
  const order = (topbarCfg().order || []).filter(k => TOPBAR_ITEMS[k]);
  for (const k of TOPBAR_DEFAULT) if (!order.includes(k)) order.push(k);
  for (const k of order) {
    const el = $(TOPBAR_ITEMS[k].el);
    el.style.display = hidden.has(k) ? 'none' : '';
    bar.insertBefore(el, $('#btn-menu'));
  }
  bar.append($('#btn-menu'));   // the restore home must never move or vanish
}

function restoreTopbarIcon(key) {
  const cfg = topbarCfg();
  cfg.hidden = (cfg.hidden || []).filter(k => k !== key);
  saveSettings();
  applyTopbar();
}

if (!SHARE_TOKEN) {
  const bar = $('.topbar-right');
  // pointer-based reordering (HTML5 drag & drop on <button>s is unreliable):
  // grab any icon and pull — after 6px of travel it ghosts and rides the pointer,
  // the bar re-sorts live, release persists. The click that ends a drag is
  // swallowed by a capturing listener so the button's action doesn't fire.
  let tbDrag = null;   // { el, key, x, moved }
  for (const [k, v] of Object.entries(TOPBAR_ITEMS)) {
    const el = $(v.el);
    el.dataset.tbKey = k;
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      // the search input is a drag handle only while empty and unfocused —
      // with content or focus it keeps normal text-selection behaviour
      const input = e.target.closest('input');
      if (input && (input.value || input === document.activeElement)) return;
      tbDrag = { el, key: k, x: e.clientX, moved: false };
    });
  }
  // moves and the release land on document — pointer capture on <button>s is flaky
  document.addEventListener('pointermove', e => {
    if (!tbDrag) return;
    const el = tbDrag.el;
    if (!tbDrag.moved) {
      if (Math.abs(e.clientX - tbDrag.x) < 6) return;
      tbDrag.moved = true;
      el.classList.add('tb-dragging');
      document.body.classList.add('tb-reordering');
      document.activeElement?.blur?.();   // the grab may have focused the search input
    }
    const next = [...bar.children].find(c =>
      c !== el && c.dataset.tbKey && c.style.display !== 'none'
      && e.clientX < c.getBoundingClientRect().left + c.getBoundingClientRect().width / 2);
    bar.insertBefore(el, next || $('#btn-menu'));
  });
  const tbFinish = () => {
    if (!tbDrag) return;
    const { el, moved } = tbDrag;
    tbDrag = null;
    el.classList.remove('tb-dragging');
    document.body.classList.remove('tb-reordering');
    if (moved) {
      topbarCfg().order = [...bar.children].map(c => c.dataset.tbKey).filter(Boolean);
      saveSettings();
      el.dataset.tbSquelch = '1';
      setTimeout(() => delete el.dataset.tbSquelch, 250);
    }
  };
  document.addEventListener('pointerup', tbFinish);
  document.addEventListener('pointercancel', tbFinish);
  bar.addEventListener('click', e => {
    if (e.target.closest('[data-tb-squelch]')) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  bar.addEventListener('contextmenu', e => {
    const hit = Object.entries(TOPBAR_ITEMS).find(([, v]) => e.target.closest(v.el));
    if (!hit) return;
    e.preventDefault();
    const [k, v] = hit;
    if (k === 'search') { showToast('Search stays in the toolbar (it is the Ctrl+U target) — but you can drag it'); return; }
    const cfg = topbarCfg();
    cfg.hidden = [...new Set([...(cfg.hidden || []), k])];
    saveSettings();
    applyTopbar();
    showToast(`${v.label} moved to the ⋯ menu`, { label: 'Undo', fn: () => restoreTopbarIcon(k) });
  });
}

$('#btn-menu').addEventListener('click', e => {
  if (currentPopover) { closeAllPopovers(); return; }
  openPopover(e.currentTarget, pop => {
    pop.append(menuItem('Settings…', icon('settings'), () => showSettings()));
    // phones hide these toolbar icons for room (style.css, max-width 540px) — offer them here
    if (matchMedia('(max-width: 540px)').matches) {
      // (Keyboard shortcuts already has its own entry at the foot of this menu)
      for (const k of ['theme', 'rightbar']) {
        const el = $(TOPBAR_ITEMS[k].el);
        if (!el || el.style.display === 'none') continue; // already listed under hidden icons
        const svg = el.querySelector('svg')?.cloneNode(true);
        // the theme icon holds both moon and sun, switched by CSS under #btn-theme — keep the one shown
        if (svg && k === 'theme') svg.querySelector(document.documentElement.dataset.theme === 'dark' ? '.ic-moon' : '.ic-sun')?.remove();
        pop.append(menuItem(TOPBAR_ITEMS[k].label, svg ? svg.outerHTML : '·', () => el.click()));
      }
    }
    const tbHidden = topbarHidden();
    if (tbHidden.length && !SHARE_TOKEN) {
      pop.append(document.createElement('hr'));
      const head = document.createElement('div');
      head.className = 'pop-title';
      head.textContent = 'Hidden toolbar icons — click to restore';
      pop.append(head);
      for (const k of tbHidden) {
        const svg = $(TOPBAR_ITEMS[k].el).querySelector('svg');
        const ic = k === 'sync' ? '<span class="save-dot"></span>' : svg ? svg.outerHTML : '·';
        pop.append(menuItem(TOPBAR_ITEMS[k].label, ic, () => restoreTopbarIcon(k)));
      }
    }
    if (!SHARE_TOKEN) {
      pop.append(document.createElement('hr'));
      pop.append(menuItem('Quick capture', icon('edit'), () => window.showCapture(), { hint: 'Ctrl+Shift+Space' }));
      const histPage = state.zoom !== ROOT ? window.historyPageOf?.(state.zoom) : null;
      if (histPage) pop.append(menuItem('Page history', icon('recently-viewed'), () => window.showPageHistory(histPage)));
    }
    pop.append(menuItem('Present', icon('play--filled'), () => startPresent()));
    pop.append(document.createElement('hr'));
    pop.append(
      menuItem('Expand all', icon('chevron--down'), () => setCollapseAll(false)),
      menuItem('Collapse all', icon('chevron--right'), () => setCollapseAll(true)),
    );
    pop.append(document.createElement('hr'));
    pop.append(menuItem('Export', icon('download'), () => openExportMenu($('#btn-menu'))));
    if (!SHARE_TOKEN && !state.readOnly) pop.append(menuItem('Import…', icon('upload'), () => $('#import-file').click()));
    pop.append(menuItem('Print', icon('printer'), () => { commitActiveText(); window.print(); }, { hint: 'Ctrl+P' }));
    if (!SHARE_TOKEN) {
      pop.append(document.createElement('hr'));
      pop.append(menuItem('Trash', icon('trash-can'), () => showTrash()));
    }
    pop.append(document.createElement('hr'));
    pop.append(menuItem('Keyboard shortcuts', icon('keyboard'), () => showHelp(), { hint: 'Ctrl+/' }));
    if (state.authRequired && !state.user && !SHARE_TOKEN) {
      pop.append(menuItem('Lock (log out)', icon('locked'), async () => { await fetch('/api/logout', { method: 'POST' }); location.reload(); }));
    }
    const foot = document.createElement('div');
    foot.className = 'pop-title';
    const total = Object.keys(doc.nodes).length - 1;
    foot.textContent = `${total} item${total === 1 ? '' : 's'} · v${state.version}`;
    pop.append(foot);
  });
});

/* ---------------- Q. service worker & init ---------------- */

async function init() {
  applyTheme();
  applyTopbar();
  document.body.classList.toggle('sidebar-mobile', innerWidth < 900);
  if (SHARE_TOKEN) {
    $('#btn-sidebar').hidden = true;
    $('#btn-star').hidden = true;
    $('#btn-calendar').hidden = true;
  }
  try {
    if (!SHARE_TOKEN) {
      await ensureAuth();
      await fetchShares();
    }
    await loadDoc();
  } catch (err) {
    document.body.innerHTML = `<div style="padding:40px;font-family:sans-serif">Could not load the outline. <br><br><code>${escHtml(String(err.message || err))}</code></div>`;
    return;
  }
  if (!SHARE_TOKEN && /^#\/n\/root\b/.test(location.hash)) history.replaceState(null, '', '#/'); // rhizome: legacy root links
  const m = location.hash.match(/^#\/n\/([A-Za-z0-9]+)/);
  if (m && doc.nodes[m[1]] && m[1] !== ROOT) {
    const target = m[1];
    if (!SHARE_TOKEN || target === HOME || isAncestor(HOME, target)) state.zoom = target;
  }
  state.view = state.zoom === ROOT ? parseHashView() : null; // rhizome
  window.onViewChange?.();
  renderPage();
  setSaveUI(state.offline ? 'offline' : (dirty ? 'saving' : 'saved'));
  connectSSE();
  // localhost is a secure context too, so the SW (and offline shell) work in dev/tests
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('/sw.js').then(reg => {
      // browsers only re-check sw.js on navigation — a long-lived tab would never
      // learn about a deploy. Check when the tab regains focus and every 30 min.
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
      setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
    }).catch(() => {});
    // the shell is served stale-while-revalidate, so the first load after a deploy still
    // runs the previous version — surface the swap instead of leaving the tab silently stale
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) { hadController = true; return; }   // first install, nothing stale
      showToast('Rhizome wurde aktualisiert', { label: 'Neu laden', fn: () => location.reload() });
    });
  }
}

/* ---------------- search quick-filter chips ---------------- */
(function initSearchChips() {
  const dropdown = document.getElementById('search-dropdown');
  const chipsEl = document.getElementById('search-chips');
  const panelEl = document.getElementById('search-panel');
  if (!dropdown || !chipsEl || !panelEl) return;

  const SVG = {
    link: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="7"/><ellipse cx="10" cy="10" rx="3.1" ry="7"/><line x1="3" y1="10" x2="17" y2="10"/></svg>',
    date: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4.5" width="14" height="12.5" rx="2"/><line x1="3" y1="8" x2="17" y2="8"/><line x1="6.5" y1="2.8" x2="6.5" y2="5.5" stroke-linecap="round"/><line x1="13.5" y1="2.8" x2="13.5" y2="5.5" stroke-linecap="round"/></svg>',
    time: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="7"/><path d="M10 6v4.3L13 12" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    people: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="7.5" cy="8" r="2.6"/><path d="M3.5 16c0-2.3 1.8-4 4-4s4 1.7 4 4"/><path d="M12.8 6.3a2.4 2.4 0 0 1 0 4.4M14.2 16c0-2-1-3.4-2.4-4.1" stroke-linecap="round"/></svg>',
  };

  const DATE_VALUES = ['today', 'tomorrow', 'yesterday', 'this week', 'next week', 'last week', 'this month', 'next month', 'last month'];
  const DOW = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const TIME_VALUES = ['today', '1d', '3d', '7d', '2w', '1m'];

  const val = (label, token) => ({ label, token, val: true });  // concrete value (ink)
  const op = (label, token) => ({ label, token });              // operator token (accent)
  const sub = (label, build) => ({ label, build });             // drills into a sub-list
  const hint = text => ({ hint: text });

  function tagOptions(sigil) {
    const tags = (typeof collectTags === 'function' ? collectTags() : []).filter(t => t[0] === sigil);
    if (!tags.length) return [hint(sigil === '#' ? 'No #tags yet — type # in an item to make one' : 'No @mentions yet — type @ in an item to make one')];
    return tags.slice(0, 30).map(t => val(t, t));
  }
  const dateSpan = prefix => DATE_VALUES.map(v => val(v, `${prefix}:${v.replace(/ /g, '-')}`));

  const CHIPS = [
    { key: 'link', icon: SVG.link, title: 'Web links', build: () => [op('has:link', 'has:link')] },
    { key: 'tag', icon: '#', title: 'Tags', build: () => tagOptions('#') },
    { key: 'mention', icon: '@', title: 'Mentions', build: () => tagOptions('@') },
    { key: 'date', icon: SVG.date, title: 'Dates', build: () => [
      sub('date:', () => dateSpan('date')),
      sub('date-before:', () => dateSpan('date-before')),
      sub('date-after:', () => dateSpan('date-after')),
      sub('day-of-week:', () => DOW.map(w => val(w, `day-of-week:${w}`))),
      ...DATE_VALUES.map(v => val(v, `date:${v.replace(/ /g, '-')}`)),
    ] },
    { key: 'time', icon: SVG.time, title: 'Changed / created', build: () => [
      sub('changed:', () => TIME_VALUES.map(v => val(v, `changed:${v}`))),
      sub('created:', () => TIME_VALUES.map(v => val(v, `created:${v}`))),
    ] },
    // share-link filter (blocks with/without a /s/<token> share) — was mislabeled "People";
    // rhizome has no per-block authorship, so a true person filter isn't possible
    { key: 'shared', icon: SVG.people, title: 'Shared', build: () => [val('shared', 'is:shared'), val('not shared', '-is:shared')] },
    { key: 'more', icon: '…', title: 'More filters', build: () => [
      sub('is:', () => ['complete', 'incomplete', 'todo', 'heading', 'mirror', 'shared'].map(v => val(v, `is:${v}`))),
      sub('has:', () => ['note', 'date', 'file', 'link', 'comment', 'tag'].map(v => val(v, `has:${v}`))),
      op('in:note:', 'in:note:'),
      op('namespace:', 'namespace:'),
      sub('text:', () => ['bold', 'italic', 'underline', 'strike', 'code', 'color'].map(v => val(v, `text:${v}`))),
      op('link:', 'link:'),
      sub('highlight:', () => ['any', ...(typeof COLOR_NAMES !== 'undefined' ? COLOR_NAMES : [])].map(v => val(v, `highlight:${v}`))),
    ] },
  ];

  let activeKey = null;
  let drill = null; // { label, build }

  for (const c of CHIPS) {
    const b = document.createElement('button');
    b.className = 'search-chip';
    b.type = 'button';
    b.dataset.key = c.key;
    b.title = c.title;
    b.innerHTML = c.icon;
    b.addEventListener('click', () => {
      drill = null;
      activeKey = activeKey === c.key ? null : c.key; // click again to close the panel
      render();
    });
    chipsEl.append(b);
  }

  function renderList(list) {
    panelEl.innerHTML = '';
    if (drill) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'search-opt back';
      back.textContent = `‹ ${drill.label}`;
      back.addEventListener('click', () => { drill = null; render(); });
      panelEl.append(back);
    }
    for (const o of list) {
      if (o.hint) {
        const s = document.createElement('span');
        s.className = 'search-hint';
        s.textContent = o.hint;
        panelEl.append(s);
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'search-opt' + (o.val ? ' val' : '');
      b.textContent = o.label;
      b.addEventListener('click', () => {
        if (o.build) { drill = { label: o.label, build: o.build }; render(); }
        else insert(o.token);
      });
      panelEl.append(b);
    }
  }

  function render() {
    for (const el of chipsEl.children) el.classList.toggle('active', el.dataset.key === activeKey);
    if (drill) return renderList(drill.build());
    if (activeKey) return renderList(CHIPS.find(c => c.key === activeKey).build());
    panelEl.innerHTML = '<span class="search-hint">For the jump-to menu, hit Enter now — or Ctrl+K from anywhere.</span>';
  }

  function insert(token) {
    const cur = searchEl.value.trim();
    setSearch(cur ? `${cur} ${token}` : token);
    searchEl.focus();
    drill = null; // back to the chip's top level so filters can be stacked
    render();
  }

  searchEl.addEventListener('focus', () => { if (dropdown.hidden) { dropdown.hidden = false; render(); } });
  // clicks inside the dropdown must not pull focus off the input (keeps it open)
  dropdown.addEventListener('mousedown', e => e.preventDefault());
  searchBoxEl.addEventListener('focusout', e => {
    if (!searchBoxEl.contains(e.relatedTarget)) { dropdown.hidden = true; activeKey = null; drill = null; }
  });

  // Escape/Enter on the search input are routed here from the global keydown handler
  window.searchPanelBack = () => {
    if (drill) { drill = null; render(); return true; }
    if (activeKey) { activeKey = null; render(); return true; }
    return false;
  };
  window.closeSearchPanel = () => { dropdown.hidden = true; activeKey = null; drill = null; };
})();

window.addEventListener('resize', () => {
  document.body.classList.toggle('sidebar-mobile', innerWidth < 900);
});

init();
