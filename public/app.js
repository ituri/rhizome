/* ============================================================
   Rhizome — self-hostable, page-based outliner (core)
   app.js  : model, rendering, editing ops, keyboard, search, sync
   app2.js : feature UIs (sidebar, menus, slash, dates, share, AI…)
   ============================================================ */
'use strict';

/* ---------------- 1. state ---------------- */

const ROOT = 'root';
let HOME = ROOT;                 // navigation root (share root in share mode)

let doc = null;                  // { nodes: { id -> node }, root, meta?, trash? }
let parentMap = new Map();

const shareMatch = location.pathname.match(/^\/s\/([a-f0-9]{24,})/);
const SHARE_TOKEN = shareMatch ? shareMatch[1] : null;

const state = {
  version: 0,
  zoom: ROOT,
  view: null,                    // rhizome: 'daily' | 'pages' | null — hash-derived root-level view
  search: '',
  sel: null,
  matchSet: null,
  openSet: null,
  matchCount: 0,
  query: null,                   // parsed search query
  ftsCandidates: null,           // {q, ids, ok, pending} — cached FTS candidate set for large-doc search
  readOnly: false,
  shareMode: null,               // 'view' | 'edit' | null
  aiEnabled: false,
  aiModels: [],                  // selectable Ask AI models (server allowlist)
  aiModel: null,                 // the currently chosen model (persisted in localStorage)
  authRequired: false,
  shares: [],                    // [{token, id, mode}]
};

const settings = Object.assign(
  {
    theme: 'auto', accent: 'terracotta', font: 'default', density: 'cozy',
    showCompleted: true, embeds: true, copyTag: true, sidebar: false,
    width: 'reading', arrows: 'hover', capitalize: false, richTags: false,
    dateFormat: 'medium', weekStart: 'mon', markdownPaste: true, animations: true,
    showLogo: false, // the "rhizome." wordmark next to the sidebar toggle (off: the search box gets the room)
    nsAbbrev: false, // abbreviate namespaced page titles to their last segment (hide the "Foo/" prefix)
    captureTimestamp: true, // prefix quick-capture lines with the local HH:mm
    opSync: true, // op delta-sync is the default save path (PUT remains the fallback)
  },
  JSON.parse(localStorage.getItem('tendril-settings') || '{}')
);
// one-time move to the Roam look (2026-12-30): settings were saved with all their defaults, so the
// old "logo on" default sits in every browser's storage — reset it once to the new default
if (!settings.lookV2) {
  settings.showLogo = false; settings.lookV2 = true; delete settings.skin; delete settings.accent;
  localStorage.setItem('tendril-settings', JSON.stringify(settings));
}

const undoStack = [];
const redoStack = [];
let pendingOps = [];   // Route B: ops emitted from the journal, awaiting the next save
let metaDirty = false; // doc.meta (pins/stars) changed — op-sync can't carry it, so force a whole-doc PUT
let uncommittedNodeEdit = false; // a node.text/note change landed WITHOUT an op (debounced commit outside an
                                 // undo txn) — op-sync can't carry it, so force a whole-doc PUT (else it strands
                                 // locally: the "typed the full word in the browser, only the first letter synced" bug)
let serverHasDoc = false; // false until we've loaded/seeded a doc on the server (then ops apply)
let burst = { key: '', at: 0 };

let dirty = false;
let saving = false;
let changeSeq = 0;
let composing = false;
let navGoalX = null;

const bc = (!SHARE_TOKEN && 'BroadcastChannel' in window) ? new BroadcastChannel('tendril-sync') : null;

/* ---------------- 2. dom refs ---------------- */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// an attachment renders as an image based on its file-NAME extension (authoritative): a broken or
// edited extension (e.g. "Photo.jp") stops it rendering, and a missing/blank mime type doesn't.
const looksLikeImage = s => /\.(png|jpe?g|gif|webp|svg|bmp|heic|heif|avif)$/i.test(s || '');

const pageEl = $('#page');
// editing listeners live on the shell (the ancestor of both #page and the right sidebar) so a
// pane opened in the right sidebar is fully editable with the SAME machinery — the handlers are
// keyed off e.target via editableCtx() and no-op on non-editable targets, so this is transparent
// for the main view (its events still bubble up to the shell).
const shellEl = $('.shell');
const treeEl = $('#tree');
const crumbsEl = $('#crumbs');
const zoomHeadEl = $('#zoom-head');
const zoomTitleEl = $('#zoom-title');
const zoomNoteEl = $('#zoom-note');
const searchEl = $('#search');
const searchBoxEl = $('#searchbox');
const searchBannerEl = $('#search-banner');
const emptyHintEl = $('#empty-hint');
const saveStateEl = $('#save-state');
const dropIndicatorEl = $('#drop-indicator');
const toastsEl = $('#toasts');
const mobilebarEl = $('#mobilebar');
const backlinksEl = $('#backlinks');

const elById = new Map();
const uploadingIds = new Set();   // node ids whose attachment is currently uploading (shows a spinner)

/* ---------------- 3. utils ---------------- */

const uid = () => Date.now().toString(36).slice(-6) + Math.random().toString(36).slice(2, 8);
const escHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = s => escHtml(s).replace(/"/g, '&quot;');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(t);
  d.flush = (...a) => { clearTimeout(t); fn(...a); };
  return d;
}

const stripTags = (() => {
  const tpl = document.createElement('template');
  return html => { tpl.innerHTML = html; return tpl.content.textContent || ''; };
})();

const plainOf = html => stripTags(html || '').replace(/ /g, ' ');

const todayStr = () => isoOf(new Date());

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ---- natural-language date parsing (today, next thu, oct 7, in 3 days…) ----
const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const WD = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
// markdown block markers typed at line start, e.g. "## " → h2, "> " → quote, "[] " → todo
const BLOCK_MARKERS = { '#': 'h1', '##': 'h2', '###': 'h3', '>': 'quote', '[]': 'todo' };

function isoOf(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// returns { iso, start } — or { iso, iso2, start } for a range — when `before`
// ends with a recognized date phrase (single, or "<dateA> - <dateB>")
function nlDate(before) {
  const sep = before.match(/^(.*\S)\s*[-–]\s*(\S.*)$/);
  if (sep) {
    const right = nlDateSingle(sep[2]);
    const left = nlDateSingle(sep[1]);
    if (right && left && right.start === 0 && left.start + left.phrase.length === sep[1].length) {
      return { iso: left.iso, iso2: right.iso, start: left.start, phrase: before.slice(left.start) };
    }
  }
  return nlDateSingle(before);
}

function nlDateSingle(before) {
  const lower = before.toLowerCase();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const add = n => { const d = new Date(today); d.setDate(d.getDate() + n); return d; };
  const matchers = [
    [/(?:^|\s)in\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(day|days|week|weeks|month|months|year|years)$/, m => {
      const n = NUM_WORDS[m[1]] ?? parseInt(m[1], 10);
      const d = new Date(today), u = m[2];
      if (u.startsWith('day')) d.setDate(d.getDate() + n);
      else if (u.startsWith('week')) d.setDate(d.getDate() + n * 7);
      else if (u.startsWith('month')) d.setMonth(d.getMonth() + n);
      else d.setFullYear(d.getFullYear() + n);
      return d;
    }],
    [/(?:^|\s)(next|last|this)\s+(week|month|year)$/, m => {
      const dir = m[1] === 'next' ? 1 : m[1] === 'last' ? -1 : 0, d = new Date(today);
      if (m[2] === 'week') d.setDate(d.getDate() + dir * 7);
      else if (m[2] === 'month') d.setMonth(d.getMonth() + dir);
      else d.setFullYear(d.getFullYear() + dir);
      return d;
    }],
    [/(?:^|\s)next\s+(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/, m => {
      let delta = (WD[m[1]] - today.getDay() + 7) % 7;
      return add((delta === 0 ? 7 : delta) + 7);
    }],
    [/(?:^|\s)(sun|mon|tue|wed|thu|fri|sat)(?:day|sday|nesday|rsday|urday)?$/, m => add((WD[m[1]] - today.getDay() + 7) % 7)],
    [/(?:^|\s)(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?$/, m => {
      const mo = MON[m[1].slice(0, 3)], day = +m[2];
      if (day < 1 || day > 31) return null;
      let d = new Date(m[3] ? +m[3] : today.getFullYear(), mo, day);
      if (!m[3] && d < today) d = new Date(today.getFullYear() + 1, mo, day);
      return d;
    }],
    [/(?:^|\s)(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(?:\s+(\d{4}))?$/, m => {
      const day = +m[1], mo = MON[m[2].slice(0, 3)];
      if (day < 1 || day > 31) return null;
      let d = new Date(m[3] ? +m[3] : today.getFullYear(), mo, day);
      if (!m[3] && d < today) d = new Date(today.getFullYear() + 1, mo, day);
      return d;
    }],
    [/(?:^|\s)(\d{4})-(\d{1,2})-(\d{1,2})$/, m => new Date(+m[1], +m[2] - 1, +m[3])],
    [/(?:^|\s)(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/, m => {
      let yr = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : today.getFullYear();
      const d = new Date(yr, +m[1] - 1, +m[2]);
      if (!m[3] && d < today) d.setFullYear(yr + 1);
      return d;
    }],
    [/(?:^|\s)(today|tonight)$/, () => add(0)],
    [/(?:^|\s)(tomorrow|tmrw|tmr)$/, () => add(1)],
    [/(?:^|\s)(yesterday|yest)$/, () => add(-1)],
  ];
  for (const [re, fn] of matchers) {
    const m = lower.match(re);
    if (!m) continue;
    let phrase = m[0], start = before.length - phrase.length;
    if (/^\s/.test(phrase)) { start += 1; phrase = phrase.slice(1); }
    const d = fn(m);
    if (d && !isNaN(d)) return { iso: isoOf(d), start, phrase };
  }
  return null;
}

// derives a date pill's label from its ISO value, honoring the format setting,
// so changing the setting reformats every existing date live
function formatDate(iso) {
  const [y, mo, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !mo || !d) return iso;
  const date = new Date(y, mo - 1, d);
  switch (settings.dateFormat) {
    case 'short': return `${mo}/${d}/${y}`;
    case 'iso': return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    case 'dow': return `${DOW_SHORT[date.getDay()]}, ${MONTHS_SHORT[mo - 1]} ${d}`;
    case 'long': return `${MONTHS_LONG[mo - 1]} ${d}, ${y}`;
    default: return `${MONTHS_SHORT[mo - 1]} ${d}, ${y}`;
  }
}

/* ---------------- 4. html hygiene ---------------- */

const INLINE = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's', CODE: 'code' };
const SPAN_CLASS_RE = /^(tc|hl)-(red|orange|yellow|green|blue|purple|pink|gray)$/;

function safeHref(href) {
  if (!href) return null;
  if (/^(https?:|mailto:|#)/i.test(href.trim())) return href.trim();
  return null;
}

// like safeHref but also admits our own site-relative upload paths
function fileHref(href) {
  if (typeof href !== 'string') return null;
  const h = href.trim();
  return /^(\/files\/|https?:)/i.test(h) ? h : null;
}

function serializeChildren(node) {
  let out = '';
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      out += escHtml(child.nodeValue.replace(/ /g, " "))
        .replace(/\(\(([A-Za-z0-9]+)\)\)/g, (m, id) => doc.nodes[id] ? `<a href="#/n/${id}" class="block-ref"></a>` : m);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const tag = INLINE[child.tagName];
      if (child.tagName === 'BR') {
        // a bullet may span several lines (Shift+Enter). Chrome breaks the line with a real "\n"
        // in the pre-wrap box; browsers (and pasted HTML) that use a <br> mean the same thing.
        out += '\n';
      } else if (child.tagName === 'A') {
        const href = safeHref(child.getAttribute('href'));
        const inner = serializeChildren(child);
        if (href && child.classList.contains('block-ref')) { // rhizome: store block refs empty (text stays live)
          out += `<a href="${escAttr(href)}" class="block-ref"></a>`;
        } else if (!href) { out += inner; }
        else if (child.classList.contains('tag')) { // rhizome: keep #[[…]] tag pills (whitelisted class)
          const cls = child.classList.contains('mention') ? 'tag mention' : 'tag';
          const dt = child.getAttribute('data-tag');
          out += `<a href="${escAttr(href)}" class="${cls}"${dt ? ` data-tag="${escAttr(dt)}"` : ''}>${inner}</a>`;
        } else { out += `<a href="${escAttr(href)}">${inner}</a>`; }
      } else if (child.tagName === 'TIME' && child.getAttribute('datetime')) {
        out += `<time datetime="${escAttr(child.getAttribute('datetime'))}">${escHtml(child.textContent)}</time>`;
      } else if (child.tagName === 'SPAN') {
        const kept = [...child.classList].filter(c => SPAN_CLASS_RE.test(c));
        const inner = serializeChildren(child);
        if (kept.length && inner) out += `<span class="${kept.join(' ')}">${inner}</span>`;
        else out += inner;
      } else if (tag) {
        const inner = serializeChildren(child);
        out += inner ? `<${tag}>${inner}</${tag}>` : '';
      } else {
        out += serializeChildren(child);
      }
    }
  }
  return out;
}

const serializeEl = el => serializeChildren(el);

const sanitizeHtml = (() => {
  const tpl = document.createElement('template');
  return html => { tpl.innerHTML = html || ''; return serializeChildren(tpl.content); };
})();

// uppercase the first letter of the bullet (settings.capitalize)
function applyCapitalize(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const m = node.nodeValue.match(/\S/);
    if (m) {
      const ch = node.nodeValue[m.index];
      if (ch.toLowerCase() !== ch.toUpperCase() && ch === ch.toLowerCase()) {
        node.nodeValue = node.nodeValue.slice(0, m.index) + ch.toUpperCase() + node.nodeValue.slice(m.index + 1);
        return tpl.innerHTML;
      }
      return html;
    }
  }
  return html;
}

// converts pasted markdown-ish text to Tendril inline html (settings.markdownPaste)
function mdInline(plain) {
  let s = escHtml(plain);
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  s = s.replace(/__([^_\n]+)__/g, '<b>$1</b>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  s = s.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, (m, t, h) => `<a href="${escAttr(h)}" rel="noopener">${t}</a>`);
  return s;
}

// rich tags (settings.richTags) additionally allow emoji inside tags
const TAG_RE = /(^|[\s(])([#@][\p{L}\p{N}_][\p{L}\p{N}_\-\/]*)/gu;
const TAG_RE_RICH = /(^|[\s(])([#@][\p{L}\p{N}_\p{Extended_Pictographic}][\p{L}\p{N}_\-\/\p{Extended_Pictographic}‍️]*)/gu;
const tagRe = () => settings.richTags ? TAG_RE_RICH : TAG_RE;
// http(s) URLs, plus bare www. hosts (linked as https://); trailing sentence punctuation excluded
const URL_RE = /(?:https?:\/\/|\bwww\.)[^\s<>"')]+[^\s<>"').,;:!?]/gi;

function highlightTermsOf() {
  if (!state.query) return null;
  const seg = state.query.segments[state.query.segments.length - 1];
  const terms = [];
  for (const clause of seg) {
    for (const cond of clause.or) {
      if (!cond.neg && cond.kind === 'text' && cond.value.length > 0) terms.push(cond.value);
    }
  }
  return terms.length ? terms : null;
}

function decorate(html, opts = {}) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html || '';
  const terms = searchActive() ? highlightTermsOf() : null;

  // rhizome: a leading "Key:: value" renders the key as an attribute chip
  if (!opts.plain) {
    const first = tpl.content.firstChild;
    if (first && first.nodeType === Node.TEXT_NODE) {
      const m = first.nodeValue.match(/^([\p{L}\p{N}][\p{L}\p{N} _\-/]*?)::(\s|$)/u);
      if (m) {
        const key = document.createElement('span');
        key.className = 'attr-key';
        key.setAttribute('data-attr', m[1]);
        key.textContent = m[1];
        // Roam renders "Key:: value" as a bold clickable key with ONE colon — consume the second
        first.replaceWith(key, document.createTextNode(first.nodeValue.slice(m[1].length + 1)));
      }
    }
  }

  const walk = (node, inLink) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        // rhizome: a block reference shows the target block's CURRENT text, live —
        // but while its line is being edited it reverts to its raw ((id)) source
        if (child.tagName === 'A' && child.classList.contains('block-ref')) {
          const m = (child.getAttribute('href') || '').match(/#\/n\/([A-Za-z0-9]+)/);
          if (opts.editing) { child.replaceWith(document.createTextNode(m ? `((${m[1]}))` : '')); continue; }
          const t = m && doc.nodes[m[1]];
          // the WHOLE target text: a block reference is a transclusion, and a silent cut at a
          // fixed length (140 chars, mid-word, without even an ellipsis) makes it lie about
          // what it references. Long blocks simply wrap, like any other inline text.
          child.textContent = t ? (plainOf(t.text).trim() || 'Untitled') : '(deleted block)';
          child.setAttribute('contenteditable', 'false');
          continue;
        }
        // rhizome: a reference to a still-empty page renders dimmed (Roam behaviour) —
        // the page doesn't count as created until someone writes a bullet into it
        if (child.tagName === 'A' && !opts.editing && !child.classList.contains('block-ref')) {
          const pm = (child.getAttribute('href') || '').match(/^#\/n\/([A-Za-z0-9]+)$/);
          const t = pm && doc.nodes[pm[1]];
          if (t && !t.cal && parentOf(pm[1]) === ROOT && !window.pageHasContent?.(pm[1])) {
            child.classList.add('page-empty');
          }
        }
        // rhizome: a namespaced page ref ([[Foo/Bar]]) shows only its leaf, with the prefix kept
        // in a span for dimming/hiding via CSS (Roam-style). Tags and block-refs are left alone.
        if (child.tagName === 'A' && !opts.plain && !opts.editing
            && /^#\/n\//.test(child.getAttribute('href') || '')
            && !child.classList.contains('tag') && !child.classList.contains('block-ref')
            && !isBlockTarget((child.getAttribute('href') || '').slice(4))) {
          const ns = window.splitNamespace?.(child.textContent);
          if (ns) {
            child.classList.add('ns-ref');
            child.setAttribute('data-ns', ns.prefix);
            child.textContent = '';
            const pre = document.createElement('span'); pre.className = 'ns-prefix'; pre.textContent = ns.prefix;
            const leaf = document.createElement('span'); leaf.className = 'ns-leaf'; leaf.textContent = ns.leaf;
            child.append(pre, leaf);
            continue;
          }
        }
        if (child.tagName === 'TIME' && child.getAttribute('datetime')) {
          const dt = child.getAttribute('datetime');
          const t = todayStr();
          if (dt.includes('/')) {
            const [a, b] = dt.split('/').map(s => s.slice(0, 10));
            child.textContent = formatDate(a) + ' – ' + formatDate(b);
            child.classList.toggle('today', a <= t && t <= b);
            child.classList.toggle('past', b < t);
          } else {
            const d = dt.slice(0, 10);
            child.textContent = formatDate(d);
            child.classList.toggle('today', d === t);
            child.classList.toggle('past', d < t);
          }
          continue;
        }
        walk(child, inLink || child.tagName === 'A' || child.tagName === 'CODE');
        continue;
      }
      if (child.nodeType !== Node.TEXT_NODE) continue;
      let html2 = escHtml(child.nodeValue);
      if (!inLink && !opts.plain) {
        html2 = html2.replace(URL_RE, m =>
          `<a href="${escAttr(/^www\./i.test(m) ? 'https://' + m : m)}" rel="noopener">${m}</a>`);
        html2 = html2.replace(tagRe(), (m, pre, tag) =>
          `${pre}<span class="tag${tag[0] === '@' ? ' mention' : ''}" data-tag="${escAttr(tag)}">${tag}</span>`);
      }
      if (terms) {
        for (const t of terms) {
          html2 = html2.split(/(<[^>]+>)/).map(seg => {
            if (seg.startsWith('<')) return seg;
            const re = new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
            return seg.replace(re, m => `<mark>${m}</mark>`);
          }).join('');
        }
      }
      const span = document.createElement('template');
      span.innerHTML = html2;
      child.replaceWith(span.content);
    }
  };
  walk(tpl.content, false);
  return tpl.innerHTML;
}

function displayHtml(n) {
  return decorate(n.text, { plain: n.format === 'codeblock' });
}

/* ---------------- 5. model ---------------- */

const N = id => doc.nodes[id];
const kidsOf = id => N(id).children;
const hasKids = id => kidsOf(id).length > 0;
const parentOf = id => parentMap.get(id);

function rebuildParentMap() {
  parentMap = new Map();
  for (const id of Object.keys(doc.nodes)) {
    for (const c of doc.nodes[id].children) parentMap.set(c, id);
  }
  mirrorsDirty = true; // full-doc swaps (load, adopt, import, undo/redo) may change mirror topology
}

function ancestorsOf(id) {
  const out = [];
  let p = parentOf(id);
  while (p) { out.unshift(p); p = parentOf(p); }
  return out;
}

const isAncestor = (a, b) => {
  let p = parentOf(b);
  while (p) { if (p === a) return true; p = parentOf(p); }
  return false;
};

function makeNode(text = '', extra = {}) {
  const id = uid();
  const now = Date.now();
  recOld(id); // new node → recorded as "didn't exist" so undo removes it
  doc.nodes[id] = { id, text, note: null, done: false, collapsed: false, children: [], c: now, m: now, ...extra };
  if (extra.mirror) mirrorsDirty = true;
  return id;
}

const touch = id => { if (doc.nodes[id]) { recOld(id); N(id).m = Date.now(); } };

function detach(id) {
  const p = parentOf(id);
  if (!p) return;
  recOld(p); // the parent's children array changes
  const arr = kidsOf(p);
  const i = arr.indexOf(id);
  if (i >= 0) arr.splice(i, 1);
  parentMap.delete(id);
}

function insertAt(parent, index, id) {
  recOld(parent); // the parent's children array changes
  const arr = kidsOf(parent);
  arr.splice(clamp(index, 0, arr.length), 0, id);
  parentMap.set(id, parent);
}

function moveNode(id, parent, index) {
  const oldParent = parentOf(id);
  if (oldParent === parent) {
    const oldIdx = kidsOf(parent).indexOf(id);
    if (oldIdx < index) index--;
  }
  window.dropStampOnMove?.(id, oldParent, parent);   // only level 1 under #Log stays stamped
  detach(id);
  insertAt(parent, index, id);
  touch(id);
}

function deleteSubtree(id) {
  detach(id);
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    stack.push(...kidsOf(cur));
    recOld(cur); // record each removed node so undo restores the whole subtree
    if (doc.nodes[cur].mirror || mirrorCounts.has(cur)) mirrorsDirty = true; // an instance or a target left the doc
    delete doc.nodes[cur];
    parentMap.delete(cur);
  }
}

// true when `id` is a block, not a page or a journal day (links to it are block references)
function isBlockTarget(id) {
  const n = doc.nodes[id];
  return !!n && !n.cal && id !== ROOT && parentOf(id) !== ROOT && parentOf(id) != null;
}

// how often each BLOCK is referenced from elsewhere (((id)) refs and aliased links), shown as a
// small count at the block like Roam. Rebuilt once per render — a cheap pass over texts with links.
let blockRefCounts = new Map();
function rebuildBlockRefCounts() {
  blockRefCounts = new Map();
  const re = /href="#\/n\/([A-Za-z0-9]+)"/g;
  for (const id in doc.nodes) {
    const t = doc.nodes[id].text;
    if (!t || !t.includes('#/n/')) continue;
    let m; re.lastIndex = 0;
    while ((m = re.exec(t))) {
      const tid = m[1];
      if (tid !== id && isBlockTarget(tid)) blockRefCounts.set(tid, (blockRefCounts.get(tid) || 0) + 1);
    }
  }
}

function cloneSubtree(id) {
  const src = N(id);
  const nid = makeNode(src.text, {
    note: src.note, done: src.done, collapsed: src.collapsed,
    format: src.format, mirror: src.mirror,
    files: src.files ? structuredClone(src.files) : undefined,
    comments: src.comments ? structuredClone(src.comments) : undefined,
  });
  for (const c of src.children) {
    const cc = cloneSubtree(c);
    insertAt(nid, kidsOf(nid).length, cc);
  }
  return nid;
}

function countDescendants(id) {
  let n = 0;
  const stack = [...kidsOf(id)];
  while (stack.length) { const c = stack.pop(); n++; stack.push(...kidsOf(c)); }
  return n;
}

function subtreeOf(id) {
  const out = [id];
  const stack = [id];
  while (stack.length) { const c = stack.pop(); for (const k of kidsOf(c)) { out.push(k); stack.push(k); } }
  return out;
}

function meta() {
  if (!doc.meta) doc.meta = {};
  if (!doc.meta.stars) doc.meta.stars = [];
  if (!doc.meta.pins) doc.meta.pins = [];
  return doc.meta;
}

function trashList() {
  if (!doc.trash) doc.trash = [];
  return doc.trash;
}

const fmtOf = id => N(id).format || 'bullet';
function numberFor(id) {
  const p = parentOf(id);
  if (!p) return 1;
  const sibs = kidsOf(p);
  let i = sibs.indexOf(id), n = 1;
  for (let j = i - 1; j >= 0; j--) {
    if (fmtOf(sibs[j]) === 'number') n++; else break;
  }
  return n;
}
const isMirror = id => !!N(id).mirror;
const mirrorTarget = id => {
  const t = N(id).mirror;
  return t && doc.nodes[t] ? t : null;
};
// Mirrors are full interactive instances (Workflowy semantics): every instance shows and
// edits the SAME content + subtree. Content ops (text, note, done, format, dates, sort…)
// route to the node that owns the content; structural ops (move, indent, delete) act on
// the instance itself. contentIdOf is that routing.
const contentIdOf = id => { const t = N(id)?.mirror; return t && doc.nodes[t] ? t : id; };
// targets that currently have at least one live mirror instance → they render the diamond
// bullet too, and revert to a circle automatically once the last mirror is gone.
// The full scan costs ~15ms at 100k nodes, so it only runs when mirror topology may have
// changed (mirrorsDirty — set conservatively at every mutation that can touch a `mirror`
// field or remove nodes; over-flagging is harmless, a stale skip is not).
let mirrorCounts = new Map();      // target id → number of live instances
let mirrorInstances = new Map();   // target id → [mirror node ids] (search expands matches with these)
let mirrorsDirty = true;
function rebuildMirrorCounts() {
  if (!mirrorsDirty) return;
  mirrorsDirty = false;
  mirrorCounts = new Map();
  mirrorInstances = new Map();
  for (const id in doc.nodes) {
    const t = doc.nodes[id].mirror;
    if (t && doc.nodes[t]) {
      mirrorCounts.set(t, (mirrorCounts.get(t) || 0) + 1);
      if (!mirrorInstances.has(t)) mirrorInstances.set(t, []);
      mirrorInstances.get(t).push(id);
    }
  }
}
const editableNode = id => fmtOf(id) !== 'divider' && (!isMirror(id) || !!mirrorTarget(id));

/* ---------------- 6. caret & focus utilities ---------------- */

function textLen(el) { return (el.textContent || '').length; }

function caretOffsetIn(el) {
  const sel = getSelection();
  if (!sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!el.contains(r.startContainer)) return null;
  const pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length;
}

// The same offsets, but counted in EDIT-SOURCE characters: the reveal rewrite turns an
// anchor into "[[Name]]" (four characters longer than the anchor's text), so a caret
// measured on the live DOM and restored on the rewritten line would slide into the link.
// Measuring on a clone that has already been through toEditSource keeps them in step.
function sourceCaretOffsets(el) {
  const sel = getSelection();
  if (!sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return null;
  const upto = (container, offset) => {
    const pre = document.createRange();
    pre.selectNodeContents(el);
    try { pre.setEnd(container, offset); } catch { return null; }
    const clone = document.createElement('div');
    clone.append(pre.cloneContents());
    toEditSource(clone);   // no fmt: the live block marker is already part of the clone
    return (clone.textContent || '').length;
  };
  const start = upto(r.startContainer, r.startOffset);
  if (start === null) return null;
  const end = r.collapsed ? start : upto(r.endContainer, r.endOffset);
  return [start, end === null ? start : end];
}

// plain-text offset of the selection FOCUS (the moving end of a shift-selection),
// unlike caretOffsetIn which reports the range start
function selFocusOffsetIn(el) {
  const sel = getSelection();
  if (!sel.focusNode || !el.contains(sel.focusNode)) return null;
  const pre = document.createRange();
  pre.selectNodeContents(el);
  try { pre.setEnd(sel.focusNode, sel.focusOffset); } catch { return null; }
  return pre.toString().length;
}

function setCaretOffset(el, offset) {
  el.focus({ preventScroll: false });
  const sel = getSelection();
  const range = document.createRange();
  if (offset === 'end') offset = textLen(el);
  let remaining = clamp(offset ?? 0, 0, textLen(el));
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  let placed = false;
  while (node) {
    if (node.nodeValue.length >= remaining) {
      range.setStart(node, remaining);
      placed = true;
      break;
    }
    remaining -= node.nodeValue.length;
    node = walker.nextNode();
  }
  if (!placed) { range.selectNodeContents(el); range.collapse(false); }
  else range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function selectPlainRange(el, from, to) {
  if (from === to) { setCaretOffset(el, from); return; }
  const range = document.createRange();
  let rs = from, re = to, startSet = false, endSet = false;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const len = node.nodeValue.length;
    if (!startSet) {
      if (rs <= len) { range.setStart(node, rs); startSet = true; }
      else rs -= len;
    }
    if (startSet && !endSet) {
      if (re <= len) { range.setEnd(node, re); endSet = true; break; }
    }
    re -= len;
  }
  if (!startSet) { setCaretOffset(el, 'end'); return; }
  if (!endSet) range.setEnd(el, el.childNodes.length);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

function caretRangeAtPoint(x, y) {
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    if (!p) return null;
    const r = document.createRange();
    r.setStart(p.offsetNode, p.offset);
    r.collapse(true);
    return r;
  }
  return document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
}

function caretLineInfo(el) {
  const er = el.getBoundingClientRect();
  const lh = parseFloat(getComputedStyle(el).lineHeight) || 22;
  const fallback = { first: true, last: true, x: er.left, lh };
  const sel = getSelection();
  if (!sel.rangeCount) return fallback;
  const r = sel.getRangeAt(0).cloneRange();
  r.collapse(false);
  let rect = r.getClientRects()[0] || r.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0 && rect.top === 0)) return fallback;
  return {
    first: rect.top - er.top < lh * 0.75,
    last: er.bottom - rect.bottom < lh * 0.75,
    x: rect.left,
    lh,
  };
}

function setCaretAtX(el, x, edge) {
  el.focus({ preventScroll: false });
  if (!textLen(el)) return;
  const er = el.getBoundingClientRect();
  const lh = parseFloat(getComputedStyle(el).lineHeight) || 22;
  const y = edge === 'last' ? er.bottom - lh / 2 : er.top + lh / 2;
  const cx = clamp(x, er.left + 1, er.right - 1);
  const range = caretRangeAtPoint(cx, y);
  if (range && el.contains(range.startContainer)) {
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  } else {
    setCaretOffset(el, edge === 'last' ? 'end' : 0);
  }
}

// The focusable text stops, in document order. The only non-editable member of
// navTargets() is the collapsed-column bar, so filtering it out yields exactly
// the editable stops.
function editables() {
  return navTargets().filter(el => el.isContentEditable);
}

// The ordered stops for arrow-key navigation: every editable, plus collapsed
// board-column bars so a column can never become an unreachable dead-end —
// the renderer decides the order, nav just walks it.
function navTargets() {
  const out = [];
  if (state.zoom !== HOME && !zoomHeadEl.hidden && zoomHeadEl.style.display !== 'none') {
    if (zoomTitleEl.isContentEditable) out.push(zoomTitleEl);
    if (!zoomNoteEl.hidden && zoomNoteEl.isContentEditable) out.push(zoomNoteEl);
  }
  for (const el of treeEl.querySelectorAll('.content, .note, .col-collapsed')) {
    if (el.offsetParent === null) continue;
    if (el.isContentEditable || el.classList.contains('col-collapsed')) out.push(el);
  }
  return out;
}

// Move the caret onto a nav stop. A collapsed column bar isn't editable, so
// entering it expands the column first and lands in its header.
function focusNavTarget(target, edge, x) {
  if (target.classList.contains('col-collapsed')) {
    const colId = target.dataset.colToggle;
    if (colId && N(colId)) {
      N(colId).collapsed = false;
      touch(colId);
      renderPage();
      focusItem(colId, 'text', edge === 'last' ? 'end' : 0);
      markDirty();
    }
    return;
  }
  setCaretAtX(target, x, edge);
  target.scrollIntoView({ block: 'nearest' });
}

// In a board, ←/→ at the text edge should hop to the neighbouring COLUMN (same card
// index), not to the previous/next stop of the same column — vertical arrows already
// cover that. Returns the stop to land on, or null when not in a board / no neighbour.
function boardHopTarget(el, dir) {
  const colEl = el.closest('.board-col');
  if (!colEl) return null;
  const stops = c => [...c.querySelectorAll('.content, .note, .col-collapsed')]
    .filter(x => x.offsetParent !== null && (x.isContentEditable || x.classList.contains('col-collapsed')));
  let sib = colEl;
  do { sib = dir < 0 ? sib.previousElementSibling : sib.nextElementSibling; }
  while (sib && !sib.classList.contains('board-col'));
  if (!sib) return null;
  const theirs = stops(sib); // never empty: a column always has its title or its collapsed bar
  if (!theirs.length) return null;
  const idx = Math.max(0, stops(colEl).indexOf(el));
  return theirs[Math.min(idx, theirs.length - 1)];
}

function editableCtx(el) {
  if (!el || !(el instanceof Element)) return null;
  el = el.closest?.('[contenteditable="true"]');
  if (!el) return null;
  if (el === zoomTitleEl) return { el, id: state.zoom, field: 'title' };
  if (el === zoomNoteEl) return { el, id: state.zoom, field: 'zoom-note' };
  const item = el.closest('.item');
  if (!item) return null;
  return { el, id: item.dataset.id, field: el.classList.contains('note') ? 'note' : 'text' };
}

// the mirror instance an element renders inside, if any — focus restoration uses it to
// land the caret in the SAME transcluded copy the user was editing, not the primary one
const mirrorHostOf = el => el?.closest?.('.item.is-mirror')?.dataset.id || null;

function focusItem(id, field = 'text', offset = 'end', host = null) {
  if (id === state.zoom) {
    const el = field === 'note' || field === 'zoom-note' ? zoomNoteEl : zoomTitleEl;
    if (!el.hidden) setCaretOffset(el, offset);
    return;
  }
  let item = null;
  if (host && host !== id) item = elById.get(host)?.querySelector(`.item[data-id="${id}"]`) || null;
  if (!item) item = elById.get(id);
  if (!item) return;
  const el = field === 'note' ? item.querySelector(':scope > .note') : item.querySelector(':scope > .row .content');
  if (el && el.isContentEditable) setCaretOffset(el, offset);
}

// set when a move just prepended a #Log timestamp — restoreFocus then goes to end-of-line
let justStampedNode = null;

function captureFocus() {
  const ctx = editableCtx(document.activeElement);
  if (!ctx) return null;
  return { id: ctx.id, field: ctx.field, offset: caretOffsetIn(ctx.el) ?? 0, host: mirrorHostOf(ctx.el) };
}

function restoreFocus(f) {
  if (!f || !doc.nodes[f.id]) return;
  const stamped = justStampedNode === f.id;
  justStampedNode = null;
  focusItem(f.id, f.field, stamped ? 'end' : f.offset, f.host);
}

/* ---------------- 7. undo / redo ---------------- */

/* Op-log undo. Instead of structuredClone'ing the whole doc per edit (O(doc) — the 100k
   jank), each operation records only the prior state of the nodes it touches (O(change)).
   An undo entry is a Map(id → prior node clone | null); undo/redo restore those nodes in
   place and re-derive the parent map. recOld() is called by the mutation primitives and
   field-edit sites; it's a no-op when no operation is being recorded. */
const ABSENT = Symbol('absent'); // "this op didn't touch trash/meta"
let undoTxn = null;       // { nodes: Map(id→prior clone|null), trash: ABSENT|clone, meta: ABSENT|clone }
let undoFocus = null;     // focus captured at the start of the op

function recOld(id) {     // remember a node's state BEFORE this op changes it (once per op)
  if (undoTxn && !undoTxn.nodes.has(id)) undoTxn.nodes.set(id, doc.nodes[id] ? structuredClone(doc.nodes[id]) : null);
}
function recTrash() { if (undoTxn && undoTxn.trash === ABSENT) undoTxn.trash = structuredClone(doc.trash || []); }
function recMeta() { if (undoTxn && undoTxn.meta === ABSENT) undoTxn.meta = structuredClone(doc.meta || {}); }

function captureNodes(ids) {
  const m = new Map();
  for (const id of ids) m.set(id, doc.nodes[id] ? structuredClone(doc.nodes[id]) : null);
  return m;
}
// snapshot the current state of whatever an entry touched (used to build the inverse entry)
function captureLike(entry) {
  return {
    nodes: captureNodes(entry.nodes.keys()),
    trash: entry.trash !== ABSENT ? structuredClone(doc.trash || []) : ABSENT,
    meta: entry.meta !== ABSENT ? structuredClone(doc.meta || {}) : ABSENT,
    focus: captureFocus(),
  };
}
function commitUndoTxn() { // close the in-progress op into an undo entry
  if (undoTxn && (undoTxn.nodes.size || undoTxn.trash !== ABSENT || undoTxn.meta !== ABSENT)) {
    queueOps(undoTxn);       // Route B: emit this operation's sync ops from the same journal
    undoStack.push({ ...undoTxn, focus: undoFocus });
    if (undoStack.length > 200) undoStack.shift();
  }
  undoTxn = null;
}
function resetHistory() { undoStack.length = 0; redoStack.length = 0; undoTxn = null; } // whole-doc swaps (import/adopt)

function snapshot() {
  commitUndoTxn();             // finalize the previous op
  undoTxn = { nodes: new Map(), trash: ABSENT, meta: ABSENT }; // begin recording the next
  undoFocus = captureFocus();
  redoStack.length = 0;
}

function applyEntry(entry) {   // restore the recorded nodes/trash/meta in place — O(change)
  for (const [id, node] of entry.nodes) { if (node === null) delete doc.nodes[id]; else doc.nodes[id] = node; }
  if (entry.trash !== ABSENT) doc.trash = entry.trash;
  if (entry.meta !== ABSENT) doc.meta = entry.meta;
}
function applyHistory(focus) {
  burst = { key: '', at: 0 }; // typing right after undo/redo must snapshot afresh
  rebuildParentMap();
  if (!doc.nodes[state.zoom]) state.zoom = HOME;
  renderPage();
  restoreFocus(focus);
  markDirty();
}

function undo() {
  if (state.readOnly) return;
  commitActiveText();
  commitUndoTxn();             // finalize any in-progress op so it's undoable
  if (!undoStack.length) return;
  const entry = undoStack.pop();
  const inv = captureLike(entry); // current (pre-undo) state of the touched nodes
  redoStack.push(inv);
  applyEntry(entry);
  queueOps(inv);                   // Route B: sync the undo as ops (pre-undo → restored)
  applyHistory(entry.focus);
}

function redo() {
  if (state.readOnly) return;
  commitActiveText();
  commitUndoTxn();
  if (!redoStack.length) return;
  const entry = redoStack.pop();
  const inv = captureLike(entry);
  undoStack.push(inv);
  applyEntry(entry);
  queueOps(inv);
  applyHistory(entry.focus);
}

/* ---------------- 8. persistence & sync ---------------- */

// the active graph's API base, e.g. "/api/g/<graphId>". Set by ensureAuth once the graph
// is known; document/ops/events/version/search/shares all hang off it. Files & AI stay global.
let apiBase = '';
let SAVE_URL = SHARE_TOKEN ? `/api/share/${SHARE_TOKEN}/doc` : '/api/doc';

function setSaveUI(mode) {
  saveStateEl.classList.toggle('saving', mode === 'saving');
  saveStateEl.classList.toggle('offline', mode === 'offline');
  $('.save-label', saveStateEl).textContent =
    mode === 'saving' ? 'saving' : mode === 'offline' ? 'offline' : 'saved';
  // no title attribute: the native tooltip would cover the sync popover
}

const scheduleSave = debounce(() => doSave(), 600);

function markDirty() {
  if (state.readOnly) return;
  dirty = true;
  changeSeq++;
  setSaveUI('saving');
  scheduleSave();
}

// pins/stars live in doc.meta, which the op-sync delta protocol doesn't carry. Route the
// next save through the whole-doc PUT (its body includes doc.meta) so the change actually
// reaches the server instead of being dropped by the empty-pendingOps early-return.
function markMetaDirty() {
  metaDirty = true;
  markDirty();
}
window.markMetaDirty = markMetaDirty;

// every doc that arrives from the network passes through the whitelist
// serializer — guests with edit-share tokens can PUT arbitrary markup
function sanitizeDocTexts(d) {
  for (const id of Object.keys(d.nodes)) {
    const n = d.nodes[id];
    n.text = sanitizeHtml(n.text || '');
    if (!Array.isArray(n.children)) n.children = [];
  }
  return d;
}

// graft any nodes that exist on the server but not locally (e.g. captured via API
// or added from another device) into our copy before we overwrite the server.
function graftMissing(serverDoc) {
  if (!serverDoc || !serverDoc.nodes) return;
  sanitizeDocTexts(serverDoc);
  // reconcile the CONTENT of nodes present on both sides by last-modified: if the server's copy
  // is newer (another device edited it after us), take its content so the whole-doc PUT fallback
  // doesn't silently clobber that edit. Structure (children) is left to the graft/move logic.
  const CONTENT = ['text', 'note', 'done', 'collapsed', 'format', 'files', 'cal', 'cd', 'cm', 'cy'];
  for (const id in serverDoc.nodes) {
    const sn = serverDoc.nodes[id], ln = doc.nodes[id];
    if (!ln || (sn.m || 0) <= (ln.m || 0)) continue;
    for (const k of CONTENT) { if (k in sn) ln[k] = sn[k]; else delete ln[k]; }
    ln.m = sn.m;
  }
  const queue = [serverDoc.root];
  while (queue.length) {
    const pid = queue.shift();
    const sn = serverDoc.nodes[pid];
    if (!sn) continue;
    for (const cid of sn.children || []) {
      if (!doc.nodes[cid] && doc.nodes[pid]) {
        // copy the whole missing subtree
        const stack = [cid];
        while (stack.length) {
          const x = stack.pop();
          if (!serverDoc.nodes[x] || doc.nodes[x]) continue;
          doc.nodes[x] = serverDoc.nodes[x];
          stack.push(...(serverDoc.nodes[x].children || []));
        }
        const idx = (sn.children || []).indexOf(cid);
        insertAt(pid, Math.min(idx, kidsOf(pid).length), cid);
      }
      queue.push(cid);
    }
  }
}

/* ---------------- offline cache (IndexedDB) ----------------
   A tiny key/value store so the app boots offline: we stash the last /api/me and
   the last-known doc per graph. A cold start with no network reads these instead
   of failing (localStorage's ~5MB cap is too small for a large graph). Every
   accessor resolves (never rejects) so callers can await it unguarded. */
const idb = (() => {
  const noStore = typeof indexedDB === 'undefined';
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('rhizome', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const run = (mode, fn) => open().then(db => new Promise((res, rej) => {
    const t = db.transaction('kv', mode);
    const req = fn(t.objectStore('kv'));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
  }));
  return {
    get: k => noStore ? Promise.resolve(null) : run('readonly', s => s.get(k)).catch(() => null),
    set: (k, v) => noStore ? Promise.resolve() : run('readwrite', s => s.put(v, k)).catch(() => {}),
  };
})();

// Snapshot the current doc into the offline boot cache, tagged with the live
// dirty flag so a cold offline start knows whether edits still need pushing.
function cacheDoc() {
  if (!doc || SHARE_TOKEN) return;
  idb.set('doc:' + state.graphId, { version: state.version, doc, dirty, at: Date.now() });
}

function stashOffline() {
  cacheDoc();
  try {
    localStorage.setItem('tendril-offline', JSON.stringify({ baseVersion: state.version, doc, at: Date.now() }));
  } catch { /* quota — best effort */ }
}

async function doSave() {
  if (saving || !doc || state.readOnly) return;
  saving = true;
  let seq = changeSeq;
  try {
    // Flush the active DOM edit into node state (and into an op if an undo txn is open) BEFORE the
    // path decision below — so neither the op path nor the PUT fallback can send a stale node.text
    // (the "last typed character never reached the server" bug). The flush may itself set
    // uncommittedNodeEdit (a commit with no open txn emits no op); the condition then routes to the
    // whole-doc PUT, whose body carries the full node text. `seq` is captured AFTER the flush so a
    // clean save can still clear `dirty`.
    commitActiveText(true);
    commitUndoTxn();
    seq = changeSeq;
    // Route B op delta-sync (default): send the ops the journal emitted — no baseline is
    // consulted, so the send path cannot drift. The server dedupes by op id and orders by
    // a monotonic version, so a re-send after a failure is safe. PUT remains the fallback.
    if (settings.opSync && !SHARE_TOKEN && serverHasDoc && !metaDirty && !uncommittedNodeEdit) {
      if (!pendingOps.length) {
        // Nothing to delta-sync. If the doc is CLEAN, we're genuinely up to date → "saved".
        // But if it's still DIRTY, a mutation reached node state WITHOUT emitting an op (e.g.
        // a debounced text commit that landed outside a transaction) — reporting "saved" here
        // would strand it on this device only: the "typed in the web, green, but it never
        // reached the server / iOS" truncation bug. Fall through (below) to the whole-doc PUT,
        // whose body carries the full node text, instead of POSTing an empty op batch.
        if (!dirty) {
          if (changeSeq === seq) { setSaveUI('saved'); localStorage.removeItem('tendril-offline'); }
          return;
        }
      } else {
        const batch = pendingOps;        // take the queue; edits during the await accumulate a fresh one
        pendingOps = [];
        const r = await fetch(apiBase + '/ops', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ops: batch, device: DEVICE_ID, deviceName: DEVICE_NAME }),
        });
        if (r.ok) {
          const rv = (await r.json()).version;
          if (rv > state.version) state.version = rv; // never regress if a peer broadcast already advanced us
          if (changeSeq === seq) { dirty = false; setSaveUI('saved'); localStorage.removeItem('tendril-offline'); }
          cacheDoc(); // refresh the offline boot snapshot with the just-synced state
          return;
        }
        pendingOps = batch.concat(pendingOps); // failed → requeue (idempotent), fall to the whole-doc PUT
      }
    }
    // ops journaled after this stringify are NOT in the PUT body — they must survive it
    const opsBeforePut = pendingOps.length;
    let res = await fetch(SAVE_URL, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseVersion: state.version, doc, device: DEVICE_ID, deviceName: DEVICE_NAME }),
    });
    if (res.status === 409) {
      const server = await res.json();
      graftMissing(server.doc);
      rebuildParentMap();
      res = await fetch(SAVE_URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseVersion: server.version, doc, device: DEVICE_ID, deviceName: DEVICE_NAME }),
      });
    }
    if (res.status === 401) { location.reload(); return; }
    if (res.status === 410 || res.status === 403) {
      setSaveUI('offline');
      showToast(res.status === 403 ? 'This share is view-only now.' : 'The shared item was deleted.');
      return;
    }
    if (!res.ok) throw new Error('save failed: ' + res.status);
    state.version = (await res.json()).version;
    pendingOps = pendingOps.slice(opsBeforePut); // drop only ops the PUT body already contained
    serverHasDoc = true; // the whole doc was just sent — ops queued before it are now redundant
    if (changeSeq === seq) {
      metaDirty = false; // doc.meta was just persisted in the PUT body
      uncommittedNodeEdit = false; // the full node text just went out in the PUT body
      dirty = false;
      setSaveUI('saved');
      localStorage.removeItem('tendril-offline');
      bc?.postMessage({ version: state.version }); // just a nudge — peers refetch (no whole-doc clone)
    }
    cacheDoc(); // refresh the offline boot snapshot with the just-synced state
  } catch {
    setSaveUI('offline');
    stashOffline();
    setTimeout(() => { if (dirty) doSave(); }, 5000);
  } finally {
    saving = false;
    if (changeSeq !== seq && dirty) scheduleSave();
  }
}

function adoptRemote(version, remoteDoc) {
  doc = sanitizeDocTexts(remoteDoc);
  state.version = version;
  rebuildParentMap();
  serverHasDoc = true;
  pendingOps = []; // adopting the server's whole doc supersedes any queued local ops (only happens when not dirty)
  if (!doc.nodes[state.zoom]) state.zoom = HOME;
  renderPage();
}

bc?.addEventListener('message', async e => {
  // another tab saved — refetch the whole doc instead of receiving it cloned over the channel
  if (dirty || !e.data || e.data.version <= state.version) return;
  try {
    const full = await (await fetch(apiBase + '/doc')).json();
    if (!dirty && full.version > state.version) adoptRemote(full.version, full.doc);
  } catch { /* offline */ }
});

/* ---------------- 8b. op sync (Phase 2/4) ----------------
   Delta sync over /api/ops is the default save path (settings.opSync, on unless
   disabled): common edits (insert/update/move) go as a minimal op set; deletes /
   trash changes fall back to the whole-doc PUT so trash stays consistent (op-based
   trash is the remaining cutover step). Receiving the server's authoritative op
   broadcast is always on, and replaying it is safe because the PUT path broadcasts
   no `ops` — so a PUT-only peer just refetches as before. */
// Per-SESSION actor id (fresh per page load), NOT per device. It tags op ids, the HLC
// tiebreak, and the broadcast origin. It must be unique per tab so the origin-skip only
// ignores *this* tab's own echo — two tabs of one browser share localStorage, so a
// persisted id would make them wrongly ignore each other's ops.
const DEVICE_ID = Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 6);
// A human-readable device name sent with edits, so page history can show where a change came
// from. Auto-guessed from the platform, remembered in localStorage, and user-editable in Settings.
function guessDeviceName() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Web';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} · ${os}`;
}
let DEVICE_NAME = localStorage.getItem('rhizome-device-name') || guessDeviceName();
window.setDeviceName = name => { DEVICE_NAME = String(name || '').trim() || guessDeviceName(); localStorage.setItem('rhizome-device-name', DEVICE_NAME); };
window.getDeviceName = () => DEVICE_NAME;
const pad = (n, w) => String(n).padStart(w, '0');
const hlcClock = {
  p: 0, c: 0,
  tick() { const w = Date.now(); if (w > this.p) { this.p = w; this.c = 0; } else this.c++; return `${pad(this.p, 13)}:${pad(this.c, 5)}:${DEVICE_ID}`; },
  recv(s) { const [rp, rc] = s.split(':'); const w = Date.now(); const p = Math.max(w, this.p, +rp);
    if (p === this.p && p === +rp) this.c = Math.max(this.c, +rc) + 1; else if (p === this.p) this.c++; else if (p === +rp) this.c = +rc + 1; else this.c = 0; this.p = p; },
};
let opSeq = 0;
const OP_SKIP = new Set(['id', 'children', '$hlc']); // structural/metadata — never a field patch
const deepEq = (a, b) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// apply the server's authoritative op stream to the local doc (server already merged)
function applyRemoteOps(ops) {
  for (const o of ops) {
    hlcClock.recv(o.hlc);
    const n = doc.nodes[o.node];
    if (o.kind === 'insert') {
      if (doc.nodes[o.node]) continue;
      doc.nodes[o.node] = { ...o.data, id: o.node, children: [] };
      const p = doc.nodes[o.parent] || doc.nodes[ROOT];
      if (p) p.children.splice(Math.min(o.ord | 0, p.children.length), 0, o.node);
    } else if (o.kind === 'update') {
      if (n) { for (const k in o.patch) n[k] = o.patch[k]; if (o.unset) for (const k of o.unset) delete n[k]; }
    } else if (o.kind === 'move') {
      if (n && doc.nodes[o.parent] && !isAncestor(o.node, o.parent)) {
        detach(o.node); const p = doc.nodes[o.parent]; p.children.splice(Math.min(o.ord | 0, p.children.length), 0, o.node);
      }
    } else if (o.kind === 'delete') {
      if (n) { const ids = subtreeOf(o.node), nodes = {}; for (const x of ids) nodes[x] = doc.nodes[x];
        if (!doc.trash) doc.trash = []; const par = parentOf(o.node);
        doc.trash.unshift({ ts: o.ts != null ? o.ts : Date.now(), parent: par, index: par ? kidsOf(par).indexOf(o.node) : 0, root: o.node, nodes });
        detach(o.node); for (const x of ids) delete doc.nodes[x]; }
    } else if (o.kind === 'untrash') {
      if (doc.trash && o.ts != null) { const i = doc.trash.findIndex(t => t.ts === o.ts); if (i >= 0) doc.trash.splice(i, 1); }
    }
  }
  rebuildParentMap();
}
window.__applyRemoteOps = applyRemoteOps;  // for the convergence e2e test

// Route B: derive the structured ops for ONE operation straight from the undo journal's
// touched-set (O(change)). There is no baseline doc to diff against, so nothing can drift
// — the journal already knows exactly which nodes changed and their prior state.
function opsFromJournal(txn) {
  const ops = [];
  const mk = (kind, node, extra) => ops.push({ id: `${DEVICE_ID}-${opSeq++}`, hlc: hlcClock.tick(), kind, node, ...extra });

  // prior parent/ord, reconstructed from the old children arrays of touched nodes
  const oldParent = new Map(), oldOrd = new Map();
  for (const [pid, old] of txn.nodes) if (old) (old.children || []).forEach((c, i) => { oldParent.set(c, pid); oldOrd.set(c, i); });

  const handled = new Set();
  // inserts in tree order (parents before children), then moves/reorders — walk the NEW
  // children of every touched node, breadth-first from the touched roots.
  // A NEW node may only be walked as a parent AFTER its own insert op is emitted (it is
  // re-queued right below the mk('insert')): the seed queue is in touch order, and walking a
  // new node early would emit its children's inserts ahead of its own. That happened on the
  // first day of a month (ensureMonth touches the new month before the new day): the server
  // received [insert day parent=month, insert month] and root-fell-back the day.
  const queue = [...txn.nodes.keys()];
  while (queue.length) {
    const pid = queue.shift();
    const pn = doc.nodes[pid];
    if (!pn) continue;
    if (txn.nodes.get(pid) === null && !handled.has(pid)) continue;   // new + not yet inserted
    (pn.children || []).forEach((c, ord) => {
      if (handled.has(c)) return;
      const isNew = txn.nodes.has(c) && txn.nodes.get(c) === null;
      if (isNew) { handled.add(c); const { children, ...data } = doc.nodes[c]; mk('insert', c, { parent: pid, ord, data }); queue.push(c); }
      else {
        handled.add(c);
        const op_ = oldParent.has(c) ? oldParent.get(c) : pid;     // parent unchanged if it never left a touched parent
        const oo = oldOrd.has(c) ? oldOrd.get(c) : ord;
        if (op_ !== pid || oo !== ord) mk('move', c, { parent: pid, ord });
      }
    });
  }
  // deletes: was a child of a touched node, now gone from the doc (carry the trash ts)
  for (const [c] of oldParent) if (!doc.nodes[c] && !handled.has(c)) {
    handled.add(c);
    const ts = (doc.trash || []).find(t => t.root === c)?.ts;
    mk('delete', c, ts != null ? { ts } : {});
  }
  for (const [id, old] of txn.nodes) if (old && !doc.nodes[id] && !handled.has(id)) { handled.add(id); mk('delete', id, {}); }
  // field updates for surviving touched nodes (incl. the root's own fields). `unset`
  // distinguishes a removed key (delete n.format) from a key set to null (note = null).
  for (const [id, old] of txn.nodes) {
    if (!old || !doc.nodes[id]) continue;
    const nn = doc.nodes[id], patch = {}, unset = [];
    for (const k of new Set([...Object.keys(old), ...Object.keys(nn)])) {
      if (OP_SKIP.has(k)) continue;
      if (!deepEq(old[k], nn[k])) { if (nn[k] === undefined) unset.push(k); else patch[k] = nn[k]; }
    }
    if (Object.keys(patch).length || unset.length) mk('update', id, unset.length ? { patch, unset } : { patch });
  }
  // untrash: a trash entry that disappeared this op (restore-cleanup / purge)
  if (txn.trash !== ABSENT) { const live = new Set((doc.trash || []).map(t => t.ts)); for (const t of txn.trash) if (!live.has(t.ts)) mk('untrash', t.root, { ts: t.ts }); }
  return ops;
}
window.__opsFromJournal = () => undoTxn ? opsFromJournal(undoTxn) : []; // for the emission oracle

// queue an operation's sync ops (Route B). No baseline is consulted — the ops come
// straight from the journal, so the send path cannot drift.
function queueOps(txn) {
  if (!settings.opSync || SHARE_TOKEN) return;
  const ops = opsFromJournal(txn);
  if (ops.length) pendingOps.push(...ops);
}

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') { flushBeforeHide(); return; } // backgrounded → persist NOW
  if (document.visibilityState !== 'visible' || !doc) return;
  if (!SHARE_TOKEN && (!sse || sse.readyState === 2)) openSSE(); // revive the stream after sleep
  if (dirty) return;
  try {
    if (SHARE_TOKEN) {
      const full = await (await fetch(SAVE_URL)).json();
      if (!dirty && full.version > state.version) adoptRemote(full.version, full.doc);
      return;
    }
    const v = await (await fetch(apiBase + '/version')).json();
    if (v.version > state.version) {
      const full = await (await fetch(apiBase + '/doc')).json();
      if (!dirty) adoptRemote(full.version, full.doc);
    }
  } catch { /* offline */ }
});

// Flush a pending edit + save when the page is backgrounded or torn down. On mobile,
// switching apps or locking the screen FREEZES timers, so the 450 ms commit-debounce and
// 600 ms save-debounce may never fire — characters typed just before the switch stay only
// in the contenteditable DOM and are lost, so the node syncs a truncated PREFIX (e.g. a
// bullet becomes "History einer Sei…"). beforeunload is unreliable on mobile; pagehide and
// visibilitychange:hidden fire dependably, so we commit the live DOM text and beacon the doc.
function flushBeforeHide() {
  if (!doc || state.readOnly) return;
  commitActiveText(); // pull the live contenteditable text into node.text before we serialize
  if (!dirty) return;
  // stash first: if the beacon loses a version race the server rejects it,
  // and the next load merges the stash via graftMissing instead
  stashOffline();
  navigator.sendBeacon?.(SAVE_URL, new Blob(
    [JSON.stringify({ baseVersion: state.version, doc, device: DEVICE_ID, deviceName: DEVICE_NAME })],
    { type: 'application/json' }
  ));
}
window.addEventListener('pagehide', flushBeforeHide);
window.addEventListener('beforeunload', flushBeforeHide);

let sse = null;
// (re)open the live event stream; called on connect and again after the tab wakes / the
// network returns, so a laptop opened after sleep resumes live sync without a manual refresh
function openSSE() {
  try {
    if (sse) { try { sse.close(); } catch { /* already closed */ } }
    sse = new EventSource(apiBase + '/events');
    sse.onmessage = async e => {
      try {
        const data = JSON.parse(e.data);
        // our own op echo: we already applied these locally — just track the version,
        // never re-apply (this closes the POST-response vs SSE-broadcast race)
        if (data.origin && data.origin === DEVICE_ID) { if (data.version > state.version) state.version = data.version; return; }
        if (data.version <= state.version || dirty) return;
        if (data.ops && data.version === state.version + 1) {
          // contiguous authoritative op batch → replay locally (no whole-doc refetch)
          applyRemoteOps(data.ops);
          state.version = data.version;
          renderPage();
        } else {
          const full = await (await fetch(apiBase + '/doc')).json();
          if (!dirty && full.version > state.version) adoptRemote(full.version, full.doc);
        }
      } catch { /* ignore */ }
    };
  } catch { sse = null; /* SSE unsupported */ }
}

function connectSSE() {
  if (SHARE_TOKEN) {
    // shares poll instead (no cookie auth)
    setInterval(async () => {
      if (dirty || document.visibilityState !== 'visible') return;
      try {
        const full = await (await fetch(SAVE_URL)).json();
        if (!dirty && full.version > state.version) adoptRemote(full.version, full.doc);
      } catch { /* offline */ }
    }, 20000);
    return;
  }
  openSSE();
  // the network returning is a strong wake signal — reopen the stream if it died while offline
  window.addEventListener('online', () => { if (!sse || sse.readyState === 2) openSSE(); });
}

/* ---------------- 9. text commit ---------------- */

let pendingCommit = null;

const commitDebounced = debounce(() => commitActiveText(true), 450);

function scheduleCommit(el) {
  const ctx = editableCtx(el);
  if (!ctx) return;
  if (pendingCommit && pendingCommit.el !== el) commitPending();
  pendingCommit = { el, ctx };
  commitDebounced();
}

function commitPending(redecorateOk = false) {
  if (!pendingCommit) return;
  const { el, ctx } = pendingCommit;
  pendingCommit = null;
  commitDebounced.cancel();
  if (!doc.nodes[ctx.id]) return;
  // editing a mirror row edits the CONTENT OWNER (Workflowy equivalence): text and note
  // commits route to the target; the mirror node itself never holds content
  const node = N(contentIdOf(ctx.id));
  if (ctx.field === 'note' || ctx.field === 'zoom-note') {
    const v = (el.innerText || '').replace(/ /g, ' ').replace(/\n$/, '');
    if (node.note !== v) {
      recOld(node.id); node.note = v; touch(node.id); markDirty();
      if (!undoTxn) uncommittedNodeEdit = true;   // no open txn → no op carries this note; force a PUT
    }
  } else {
    let html = serializeEl(el);
    // reveal: the editing DOM holds markdown source → resolve it back to stored HTML. But do NOT
    // turn [[wiki links]] into pages while the caret is still in this line: auto-closed brackets make
    // the link "complete" at every keystroke, so a debounced commit would getOrCreatePage() one page
    // per prefix (SO, SOTA, SOTA-, …). Finalise links only once editing leaves the line (blur).
    const stillEditing = document.activeElement === el;
    // A line break at the very end of the box leaves the browser's caret placeholder behind it
    // ("…\n\n" in the DOM for one Shift+Enter). While the caret is still here that placeholder
    // must stay — trimming it mid-edit would make the redecorate rewrite the line under the
    // caret — but once editing leaves, store only what the user actually wrote.
    if (!stillEditing) html = html.replace(/\n\n$/, '\n');
    if (ctx.field === 'text' && node.format !== 'codeblock') html = resolveEditSource(html, !stillEditing);
    // Block markers are VIEW-ONLY: a leading "# / ## / ### / > " never reaches node.text
    // (the redecorate below restores it from the live DOM). The FORMAT only follows the
    // marker once editing leaves the line — mid-edit the old format stays. ('>' arrives as
    // &gt; through serializeEl.) Demotion is judged in the focusout healer, which knows
    // whether this visit actually revealed a marker.
    if (ctx.field === 'text' && node.format !== 'codeblock') {
      const m = html.match(/^(#{1,3}|&gt;) /);
      if (m) {
        html = html.slice(m[0].length);
        const want = { '#': 'h1', '##': 'h2', '###': 'h3', '&gt;': 'quote' }[m[1]];
        if (!stillEditing && want !== node.format) {
          recOld(node.id);
          node.format = want;
          markDirty();
          if (!undoTxn) uncommittedNodeEdit = true;
          const item = el.closest('.item');
          if (item) {
            item.classList.remove('fmt-h1', 'fmt-h2', 'fmt-h3', 'fmt-quote');
            item.classList.add('fmt-' + want);
          }
        }
      }
    }
    if (settings.capitalize && (ctx.field === 'text' || ctx.field === 'title')) html = applyCapitalize(html);
    if (node.text !== html) {
      const oldTitle = ctx.field === 'title' ? plainOf(node.text) : null;
      recOld(node.id);
      node.text = html;
      touch(node.id);
      markDirty();
      if (!undoTxn) uncommittedNodeEdit = true;   // no open txn → no op carries this text; force a PUT
      if (ctx.field === 'title') {
        updateDocTitle();
        // a rename follows through to every link that still carries the old title as label
        window.relabelPageLinks?.(node.id, oldTitle, plainOf(html));
      }
      syncMirrorRows(node.id);
    }
    if (redecorateOk && document.activeElement === el && !composing && !window.caretPopOpen?.()) {
      // the line is focused → show its markdown source (links/formatting/refs raw) while editing
      const display = ctx.field !== 'text'
        ? displayHtml(node)
        : node.format === 'codeblock'
          ? decorate(node.text, { plain: true, editing: true })
          : (() => {
            // preserve the LIVE DOM's leading block marker instead of re-deriving it from the
            // format — re-adding a marker the user just deleted would undo their edit mid-line
            let d = editSourceHtml(node.text);
            const dm = ((el.textContent || '').match(/^(#{1,3}|>) /) || [])[0];
            if (dm) d = dm.replace('>', '&gt;') + d;
            return d;
          })();
      if (display !== el.innerHTML) {
        // offsets in source characters — `display` IS the source, and it can be longer than
        // what the caret was measured against (a just-picked [[link]] anchor, say)
        const off = sourceCaretOffsets(el);
        el.innerHTML = display;
        if (off) selectPlainRange(el, off[0], off[1]);
      }
    }
  }
}

function commitActiveText(redecorateOk = false) {
  if (pendingCommit) { commitPending(redecorateOk); return; }
  const ctx = editableCtx(document.activeElement);
  if (ctx) { pendingCommit = { el: ctx.el, ctx }; commitPending(redecorateOk); }
}

// refresh every other DOM instance of a node's row after its text changed: mirror rows
// (data-mirror) AND transcluded/duplicate copies of the node itself (same data-id can
// render in several places once mirrors transclude their subtree)
function syncMirrorRows(targetId) {
  window.refreshTableBlocks?.(targetId);   // a cell's source changed → rebuild its {{table}}
  const html = displayHtml(N(targetId));
  const sel = `.item[data-mirror="${targetId}"] > .row .content, .item[data-id="${targetId}"] > .row .content`;
  for (const el of treeEl.querySelectorAll(sel)) {
    if (el === document.activeElement) continue; // never clobber the caret being typed in
    if (el.innerHTML !== html) el.innerHTML = html;
  }
}

/* ---------------- 10. search (operator engine) ---------------- */

const searchActive = () => state.search.trim().length > 0;

function parseQuery(q) {
  const rawTokens = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(q))) {
    if (m[1] !== undefined) rawTokens.push({ text: m[1], quoted: true });
    else rawTokens.push({ text: m[2], quoted: false });
  }
  const segments = [[]];
  let pendingOr = false;
  const pushCond = cond => {
    const seg = segments[segments.length - 1];
    if (pendingOr && seg.length) {
      seg[seg.length - 1].or.push(cond);
      pendingOr = false;
    } else {
      seg.push({ or: [cond] });
    }
  };
  for (const tok of rawTokens) {
    if (!tok.quoted && tok.text === '>') { segments.push([]); pendingOr = false; continue; }
    if (!tok.quoted && tok.text === 'OR') { pendingOr = true; continue; }
    let text = tok.text;
    let neg = false;
    if (!tok.quoted && (text.startsWith('-') || text.startsWith('–')) && text.length > 1) {
      neg = true;
      text = text.slice(1);
    }
    let cond = null;
    if (!tok.quoted) {
      // longest operator names first so e.g. `date-before:` wins over `date:`
      const op = text.match(/^(is|has|text|highlight|changed|created|in|on|link|namespace|date-before|date-after|day-of-week|date):(.*)$/i);
      // 'text:' gets its own kind so it can't collide with plain search terms
      if (op) cond = { neg, kind: op[1].toLowerCase() === 'text' ? 'textfmt' : op[1].toLowerCase(), value: op[2].toLowerCase() };
    }
    if (!cond) cond = { neg, kind: 'text', value: text.toLowerCase() };
    if (cond.value !== '' || cond.kind !== 'text') pushCond(cond);
  }
  return { segments: segments.map(s => s.filter(c => c.or.length)), raw: q };
}

// every ISO date an item references: <time> pills (both ends of a range) plus
// rhizome day-page links (a date is a link now, so date search must see it too)
function pillDates(html) {
  const out = [];
  for (const m of (html || '').matchAll(/datetime="(\d{4}-\d{2}-\d{2})(?:\/(\d{4}-\d{2}-\d{2}))?/g)) {
    out.push(m[1]);
    if (m[2]) out.push(m[2]);
  }
  for (const m of (html || '').matchAll(/#\/n\/([A-Za-z0-9]+)/g)) {
    const t = doc.nodes[m[1]];
    if (t && t.cal === 'day' && t.cd) out.push(t.cd);
  }
  return out;
}

// resolve a date-filter value (ISO, natural-language, or a named span) to an
// inclusive {from, to} ISO range; null if it can't be parsed
function resolveDateRange(value) {
  const raw = (value || '').trim().toLowerCase();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { from: raw, to: raw };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const span = (a, b) => ({ from: isoOf(a), to: isoOf(b) });
  const shift = days => { const d = new Date(today); d.setDate(d.getDate() + days); return d; };
  const weekStart = settings.weekStart === 'sun' ? 0 : 1;
  const weekOf = base => {
    const s = new Date(base); s.setDate(s.getDate() - ((s.getDay() - weekStart + 7) % 7));
    const e = new Date(s); e.setDate(s.getDate() + 6);
    return span(s, e);
  };
  const monthOf = (y, m) => span(new Date(y, m, 1), new Date(y, m + 1, 0));
  switch (raw.replace(/[-_]/g, ' ')) {
    case 'today': return span(today, today);
    case 'tomorrow': return span(shift(1), shift(1));
    case 'yesterday': return span(shift(-1), shift(-1));
    case 'this week': return weekOf(today);
    case 'next week': return weekOf(shift(7));
    case 'last week': return weekOf(shift(-7));
    case 'this month': return monthOf(today.getFullYear(), today.getMonth());
    case 'next month': return monthOf(today.getFullYear(), today.getMonth() + 1);
    case 'last month': return monthOf(today.getFullYear(), today.getMonth() - 1);
  }
  const hit = nlDate(raw); // "next friday", "oct 7", "jun 12 - jun 15", …
  return hit ? { from: hit.iso, to: hit.iso2 || hit.iso } : null;
}

function nodeMeetsCond(n, cond, hay, html) {
  let hit = false;
  switch (cond.kind) {
    case 'text':
      hit = hay.includes(cond.value);
      break;
    case 'is':
      if (cond.value === 'complete' || cond.value === 'completed' || cond.value === 'done') hit = !!n.done;
      else if (cond.value === 'incomplete') hit = !n.done;
      else if (cond.value === 'todo') hit = n.format === 'todo';
      else if (cond.value === 'mirror') hit = !!n.mirror;
      else if (cond.value === 'heading') hit = /^h[123]$/.test(n.format || '');
      else if (cond.value === 'shared') hit = state.shares.some(s => s.id === n.id);
      break;
    case 'has':
      if (cond.value === 'note') hit = !!(n.note && n.note.trim());
      else if (cond.value === 'date') hit = pillDates(html).length > 0; // rhizome: pills + day-links
      else if (cond.value === 'file' || cond.value === 'image') hit = !!(n.files && n.files.length);
      else if (cond.value === 'comment') hit = !!(n.comments && n.comments.length);
      else if (cond.value === 'link') hit = html.includes('<a ');
      else if (cond.value === 'tag') hit = /[#@][\w]/.test(plainOf(n.text));
      break;
    case 'highlight':
      hit = cond.value === 'any' || cond.value === ''
        ? /class="[^"]*hl-/.test(html)
        : html.includes(`hl-${cond.value}`);
      break;
    case 'attr': {
      // {attr:Key} → the block (or a direct child) carries a "Key:: …" attribute;
      // {attr:Key=needle} additionally requires the value to contain the needle
      const eq = cond.value.indexOf('=');
      const key = (eq >= 0 ? cond.value.slice(0, eq) : cond.value).trim().toLowerCase();
      const needle = eq >= 0 ? cond.value.slice(eq + 1).trim().toLowerCase() : '';
      const a = key && window.attrsOf?.(n.id)?.get(key);
      hit = !!a && (!needle || (a.values || [a]).some(v => v.value.toLowerCase().includes(needle)));
      break;
    }
    case 'changed':
    case 'created': {
      const ts = cond.kind === 'created' ? (n.c || n.m || 0) : (n.m || 0);
      const now = Date.now();
      let ms = null;
      if (cond.value === 'today') ms = now - new Date(new Date().setHours(0, 0, 0, 0)).getTime();
      else {
        const dm = cond.value.match(/^(\d+)([dhwm])$/);
        if (dm) ms = parseInt(dm[1], 10) *
          (dm[2] === 'h' ? 3600e3 : dm[2] === 'w' ? 604800e3 : dm[2] === 'm' ? 2592000e3 : 86400e3);
      }
      hit = ms !== null && now - ts <= ms;
      break;
    }
    case 'date': {
      const r = resolveDateRange(cond.value);
      hit = !!r && pillDates(html).some(p => p >= r.from && p <= r.to);
      break;
    }
    case 'date-before': {
      const r = resolveDateRange(cond.value);
      hit = !!r && pillDates(html).some(p => p < r.from);
      break;
    }
    case 'date-after': {
      const r = resolveDateRange(cond.value);
      hit = !!r && pillDates(html).some(p => p > r.to);
      break;
    }
    case 'day-of-week': {
      const wd = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 }[cond.value];
      hit = wd != null && pillDates(html).some(p => {
        const [y, m, d] = p.split('-').map(Number);
        return new Date(y, m - 1, d).getDay() === wd;
      });
      break;
    }
    case 'in':
      hit = (n.note || '').toLowerCase().includes(cond.value.replace(/^note:/, ''));
      break;
    case 'on':
      hit = pillDates(html).includes(cond.value); // rhizome: matches pills and day-links
      break;
    case 'link': {
      // match by URL/href even when the link's display text was changed
      const hrefs = [...html.matchAll(/href="([^"]*)"/gi)].map(x => x[1].toLowerCase());
      hit = cond.value ? hrefs.some(h => h.includes(cond.value)) : hrefs.length > 0;
      break;
    }
    case 'namespace': {
      // Roam-style: match pages whose own title sits under the "Foo/" namespace prefix.
      // Accepts "Foo" or "Foo/"; with no value, matches any namespaced (slash-bearing) title.
      const title = plainOf(n.text).trim().toLowerCase();
      const v = cond.value.replace(/\/+$/, '');
      hit = v ? title.startsWith(v + '/') : title.slice(1).includes('/');
      break;
    }
  }
  return cond.neg ? !hit : hit;
}

// 'text:' operator handled separately since it inspects formatting
function nodeMeetsTextFormat(n, cond, html) {
  const map = { bold: '<b>', italic: '<i>', underline: '<u>', strike: '<s>', code: '<code>', color: 'tc-' };
  const needle = map[cond.value] || null;
  const hit = needle ? html.includes(needle) : false;
  return cond.neg ? !hit : hit;
}

// Evaluate one parsed search-DSL condition ({kind,value,neg}) against a node id. Shared with the
// live {{query}} engine so embedded queries get the same is:/has:/created:/date:/highlight:/… field
// operators the search bar has. Handles mirrors (matches on the target's content) like the search.
window.nodeMatchesCond = function nodeMatchesCond(id, cond) {
  const n = N(contentIdOf(id));
  if (!n) return false;
  const html = (n.text || '') + ' ' + (n.note || '');
  const hay = (plainOf(n.text) + ' ' + (n.note || '')).toLowerCase();
  return cond.kind === 'textfmt' ? nodeMeetsTextFormat(n, cond, html) : nodeMeetsCond(n, cond, hay, html);
};

function nodeMatchesSegment(id, seg) {
  const n = N(contentIdOf(id)); // a mirror matches when its target's content matches
  const html = (n.text || '') + ' ' + (n.note || '');
  const hay = (plainOf(n.text) + ' ' + (n.note || '')).toLowerCase();
  for (const clause of seg) {
    const ok = clause.or.some(cond =>
      cond.kind === 'textfmt'
        ? nodeMeetsTextFormat(n, cond, html)
        : nodeMeetsCond(n, cond, hay, html));
    if (!ok) return false;
  }
  return true;
}

// Build an FTS query for a segment: the plain positive (non-negated, single-term) text
// conditions, space-joined. The /api/search endpoint prefix-wraps and ANDs them, yielding a
// candidate superset the full predicate below then filters exactly. Returns '' when nothing
// can bound the set (pure is:/has:/date:, OR-of-text, negation-only) → caller does a full walk.
function ftsQueryForSegment(seg) {
  const words = [];
  for (const group of seg) {
    if (group.or.length !== 1) continue;           // an OR alternative can't bound the candidates
    const c = group.or[0];
    if (c.kind === 'text' && !c.neg && c.value) words.push(c.value);
  }
  return words.join(' ');
}

// the ancestor-chain (`a > b > c`) constraint — shared by the full walk and the FTS path
function passesAncestorChain(id, ancestorSegs) {
  if (!ancestorSegs.length) return true;
  const chain = ancestorsOf(id).filter(a => a !== ROOT); // top-down
  let ci = 0;
  for (const segA of ancestorSegs) {
    let found = false;
    while (ci < chain.length) { if (nodeMatchesSegment(chain[ci], segA)) { found = true; ci++; break; } ci++; }
    if (!found) return false;
  }
  return true;
}

let treeFtsThreshold = 4000;   // above this the in-tree search bar uses the SQLite FTS index
let searchSeq = 0;             // guards against a stale FTS response clobbering a newer query

function computeSearch() {
  if (!searchActive()) { state.matchSet = null; state.openSet = null; state.matchCount = 0; state.query = null; state.ftsCandidates = null; state.semantic = null; return; }

  // "~frage" → meaning-based search: the server ranks by embedding similarity (all local),
  // and we render the returned ids in that order through the normal results view
  if (!SHARE_TOKEN && state.search.trim().startsWith('~')) {
    const q = state.search.trim().slice(1).trim();
    state.query = null;
    if (q.length < 2) { state.matchSet = null; state.openSet = null; state.matchCount = 0; return; }
    const cache = state.semantic;
    if (!cache || cache.q !== q) {
      const seq = ++searchSeq;
      state.semantic = { q, ids: null, pending: true, error: null };
      fetch(apiBase + '/semantic?q=' + encodeURIComponent(q) + '&limit=40')
        .then(r => r.ok ? r.json() : r.json().then(e => Promise.reject(new Error(e.error || r.status))))
        .then(({ results }) => {
          if (seq !== searchSeq) return;
          state.semantic = { q, ids: (results || []).map(x => x.id), pending: false, error: null };
          renderPage();
        })
        .catch(err => {
          if (seq !== searchSeq) return;
          state.semantic = { q, ids: [], pending: false, error: err.message };
          renderPage();
        });
      return;   // keep the previous view until the answer lands
    }
    if (cache.pending) return;
    const matches = new Set((cache.ids || []).filter(id => doc.nodes[id]));   // score order preserved
    const open = new Set();
    for (const id of matches) {
      let p = parentOf(id);
      while (p && p !== HOME && !open.has(p)) { open.add(p); p = parentOf(p); }
    }
    state.matchSet = matches;
    state.openSet = open;
    state.matchCount = matches.size;
    return;
  }
  state.semantic = null;
  state.query = parseQuery(state.search);
  const segs = state.query.segments.filter(s => s.length);
  if (!segs.length) { state.matchSet = null; state.openSet = null; state.matchCount = 0; state.query = null; return; }
  const lastSeg = segs[segs.length - 1];
  const ancestorSegs = segs.slice(0, -1);

  // Large docs: let SQLite FTS5 produce the candidate set (O(matches)) instead of walking
  // every node on every render. The full operator predicate still runs over those candidates,
  // so is:/has:/date:/negation/ancestor-chains all keep working; only plain-text matching
  // takes FTS token-prefix semantics (same trade the quick-jump already makes above its
  // threshold). Shares and offline keep the exact client-side walk.
  const ftsQ = (!SHARE_TOKEN && Object.keys(doc.nodes).length > treeFtsThreshold) ? ftsQueryForSegment(lastSeg) : '';
  let candidates = null;        // null → walk the whole zoom subtree
  if (ftsQ) {
    const cache = state.ftsCandidates;
    if (!cache || cache.q !== ftsQ) {
      // fetch once per distinct FTS query; re-render when it lands. The current matchSet stays
      // on screen meanwhile — with the 160ms debounce and a local query that's a few ms.
      const seq = ++searchSeq;
      state.ftsCandidates = { q: ftsQ, ids: null, ok: false, pending: true };
      fetch(apiBase + '/search?q=' + encodeURIComponent(ftsQ))
        .then(r => r.json())
        .then(({ ids }) => { if (seq === searchSeq) { state.ftsCandidates = { q: ftsQ, ids: ids || [], ok: true, pending: false }; renderPage(); } })
        .catch(() => { if (seq === searchSeq) { state.ftsCandidates = { q: ftsQ, ids: null, ok: false, pending: false }; renderPage(); } });
      return;                                    // keep prior results until candidates arrive
    }
    if (cache.pending) return;                   // in flight → leave the prior results up
    if (cache.ok) candidates = cache.ids;        // got them → evaluate over candidates
    // cache.ok === false (offline / error) → candidates stays null → full-walk fallback
    // mirror instances of a matching node match too (FTS only indexes the real node)
    if (candidates && mirrorInstances.size) {
      const extra = [];
      for (const c of candidates) { const ms = mirrorInstances.get(c); if (ms) extra.push(...ms); }
      if (extra.length) candidates = candidates.concat(extra);
    }
  }

  // rhizome: search spans the whole outline (Roam-style), rendered grouped by
  // page in the results view — not scoped to the current zoom
  const scope = HOME;
  const matches = new Set();
  const open = new Set();
  const consider = id => {
    if (id === ROOT || id === scope) return;
    if (nodeMatchesSegment(id, lastSeg) && passesAncestorChain(id, ancestorSegs)) matches.add(id);
  };
  if (candidates) {
    for (const id of candidates) if (N(id) && (scope === ROOT || isAncestor(scope, id))) consider(id);
  } else {
    const visit = id => { consider(id); for (const c of N(id).children) visit(c); };
    visit(scope);
  }
  for (const id of matches) {
    let p = parentOf(id);
    while (p && p !== scope && !open.has(p)) { open.add(p); p = parentOf(p); }
  }
  state.matchSet = matches;
  state.openSet = open;
  state.matchCount = matches.size;
}

function setSearch(q, { fromInput = false, append = false } = {}) {
  if (append && state.search.trim()) q = state.search.trim() + ' ' + q;
  state.search = q;
  if (!fromInput) searchEl.value = q;
  searchBoxEl.classList.toggle('has-query', q.length > 0);
  renderPage();   // → computeSearch(): for large docs this fetches FTS candidates, then re-renders
}

// rhizome: a #tag / @mention is a page (Roam-style) — clicking opens that page,
// whose Linked References gather every block that tags it
function openTag(tag) {
  const name = tag.replace(/^[#@]/, '').trim();
  if (!name || SHARE_TOKEN) return;
  commitActiveText();
  snapshot();
  const page = window.getOrCreatePage(name);
  markDirty();
  zoomTo(page);
}

const searchDebounced = debounce(q => setSearch(q, { fromInput: true }), 160);

/* ---------------- 11. rendering ---------------- */

function updateDocTitle() {
  document.title = state.zoom === HOME && !SHARE_TOKEN
    ? (state.view === 'pages' ? 'All Pages — Rhizome' : state.view === 'assets' ? 'Assets — Rhizome' : state.view === 'map' ? 'Map — Rhizome' : state.view === 'graph' ? 'Graph — Rhizome' : state.view === 'daily' ? 'Daily Notes — Rhizome' : 'Outline — Rhizome')
    : (plainOf(N(state.zoom).text).trim() || 'Untitled') + ' — Rhizome';
}

function crumbLabel(id) {
  const t = plainOf(N(id).text).trim();
  return t || 'Untitled';
}

function renderCrumbs() {
  crumbsEl.innerHTML = '';
  if (state.zoom === HOME) { crumbsEl.style.display = 'none'; return; }
  let chain = ancestorsOf(state.zoom).filter(id => id === HOME || isAncestor(HOME, id));
  if (!chain.includes(HOME)) chain.unshift(HOME);
  // rhizome: crumbs start at the containing page, not at a "Home" root, and the
  // calendar containers stay invisible — a day page is a normal page
  if (!SHARE_TOKEN) chain = chain.filter(id => id !== HOME && !['root', 'year', 'month'].includes(N(id)?.cal));
  if (!chain.length) { crumbsEl.style.display = 'none'; return; }
  crumbsEl.style.display = '';
  chain.forEach((id, i) => {
    if (i > 0) {
      const sep = document.createElement('span');
      sep.className = 'crumb-sep';
      sep.textContent = '›';
      crumbsEl.append(sep);
    }
    const a = document.createElement('a');
    a.href = id === HOME ? '#/' : '#/n/' + id;
    a.textContent = id === HOME ? (SHARE_TOKEN ? crumbLabel(HOME) : 'Home') : crumbLabel(id);
    crumbsEl.append(a);
  });
}

function renderZoomHead() {
  const showHead = state.zoom !== HOME || (SHARE_TOKEN && state.zoom === HOME);
  if (!showHead) { zoomHeadEl.style.display = 'none'; return; }
  zoomHeadEl.style.display = '';
  const n = N(state.zoom);
  const editable = !state.readOnly;
  zoomTitleEl.contentEditable = editable ? 'true' : 'false';
  zoomTitleEl.spellcheck = false;
  zoomTitleEl.dataset.ph = 'Untitled';
  zoomTitleEl.classList.toggle('done', !!n.done);
  zoomTitleEl.innerHTML = decorate(n.text);
  if (n.note !== null && n.note !== undefined) {
    zoomNoteEl.hidden = false;
    zoomNoteEl.contentEditable = editable ? 'true' : 'false';
    zoomNoteEl.spellcheck = false;
    zoomNoteEl.dataset.ph = 'Add a note…';
    zoomNoteEl.textContent = n.note;
  } else {
    zoomNoteEl.hidden = true;
    zoomNoteEl.textContent = '';
  }
}

const CHEVRON = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 1.5 7 5 2.5 8.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CHECK = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 5.2 4 7.6 8.5 2.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function isExpandedInView(id) {
  const p = parentOf(id);
  if (p && N(p) && N(p).format === 'board') return true;
  if (searchActive() && state.openSet && state.openSet.has(id)) return true;
  return !N(id).collapsed;
}

function shouldShow(id, underMatch) {
  if (!searchActive() || !state.matchSet) return true;
  return underMatch || state.matchSet.has(id) || state.openSet.has(id);
}

// a PDF attachment (by extension or mime) — rendered inline like an image, opened in the lightbox
function isPdfFile(f) {
  const nm = f.name || f.url || '';
  return /\.pdf(\?|#|$)/i.test(nm) || (f.type || '').includes('pdf');
}

function buildAttachments(n) {
  if (!n.files || !n.files.length) return null;
  const wrap = document.createElement('div');
  wrap.className = 'attachments';
  // every image on this bullet, so the lightbox can page through them with ← / →
  const shots = n.files
    .filter(f => looksLikeImage(f.name || f.url))
    .map(f => ({ f, url: fileHref(f.url) }))
    .filter(s => s.url);
  for (const f of n.files) {
    const url = fileHref(f.url); // null for javascript: and other unsafe schemes
    if (looksLikeImage(f.name || f.url)) {
      const img = document.createElement('img');
      img.className = 'att-img';
      img.src = url || '';
      img.alt = f.name;
      img.loading = 'lazy';
      const editable = !state.readOnly && !SHARE_TOKEN;
      img.title = editable ? 'Click to enlarge · Alt-click to edit the line' : 'Click to enlarge';
      img.addEventListener('click', e => {
        // Alt/⌘-click focuses the bullet instead, revealing its file-name text for editing
        // (the image hides while the row is focused) — plain click opens the lightbox
        if (editable && (e.altKey || e.metaKey)) { focusItem(n.id, 'text', 'end'); return; }
        if (url) openImageLightbox(shots, url);
      });
      wrap.append(img);
      if (!state.readOnly) {
        const rm = document.createElement('button');
        rm.className = 'att-remove';
        rm.title = 'Remove attachment';
        rm.textContent = '×';
        rm.addEventListener('click', () => removeAttachment(n.id, f.url));
        wrap.append(rm);
      }
    } else if (isPdfFile(f) && url) {
      // show the PDF inline like a photo (native first-page render); click → lightbox preview
      const box = document.createElement('div');
      box.className = 'att-pdf';
      box.title = f.name || 'PDF';
      const emb = document.createElement('embed');
      emb.className = 'att-pdf-embed';
      emb.type = 'application/pdf';
      emb.src = url + '#toolbar=0&navpanes=0&scrollbar=0&view=FitH';
      box.append(emb);
      const nameTag = document.createElement('span');
      nameTag.className = 'att-pdf-name';
      nameTag.textContent = f.name || 'PDF';
      box.append(nameTag);
      box.addEventListener('click', () => openFilePreview(f, url));
      if (!state.readOnly) {
        const rm = document.createElement('button');
        rm.className = 'att-remove att-pdf-remove';
        rm.title = 'Remove attachment';
        rm.textContent = '×';
        rm.addEventListener('click', e => { e.stopPropagation(); removeAttachment(n.id, f.url); });
        box.append(rm);
      }
      wrap.append(box);
    } else {
      const chip = document.createElement('a');
      chip.className = 'att-chip';
      chip.href = url || '#';
      chip.target = '_blank';
      chip.rel = 'noopener';
      chip.innerHTML = `<span>${icon('attachment')}</span><span class="att-name">${escHtml(f.name || 'file')}</span>`;
      // click → in-app preview overlay (PDFs render inline); the href stays as a download fallback
      chip.addEventListener('click', e => {
        if (e.target.closest('.att-remove') || !url) return;
        e.preventDefault();
        openFilePreview(f, url);
      });
      if (!state.readOnly) {
        const rm = document.createElement('button');
        rm.className = 'att-remove';
        rm.title = 'Remove attachment';
        rm.textContent = '×';
        rm.addEventListener('click', e => { e.preventDefault(); removeAttachment(n.id, f.url); });
        chip.append(rm);
      }
      wrap.append(chip);
    }
  }
  // an image bullet hides its own text behind the picture, so a click on the free space
  // beside the attachments still puts the caret in the line (the tap-to-edit path on touch)
  if (!state.readOnly && !SHARE_TOKEN) {
    wrap.addEventListener('click', e => { if (e.target === wrap) focusItem(n.id, 'text', 'end'); });
  }
  return wrap;
}

// full-screen image lightbox: click an attached image to see it at full size.
// `shots` are the {f, url} images of the same bullet — ← / → page through them.
function openImageLightbox(shots, url) {
  if (!shots.length) return;
  let i = Math.max(0, shots.findIndex(s => s.url === url));
  const ov = document.createElement('div');
  ov.className = 'overlay img-lightbox';
  ov.tabIndex = -1;
  ov.innerHTML = `<div class="lb-head">
      <span class="lb-name"></span>
      <a class="lb-dl" target="_blank" rel="noopener" download title="Open / download">${icon('download')}</a>
      <button class="lb-close" aria-label="Close">✕</button>
    </div>
    <button class="lb-nav lb-prev" aria-label="Previous image">‹</button>
    <img class="lb-img" alt="">
    <button class="lb-nav lb-next" aria-label="Next image">›</button>`;
  const imgEl = ov.querySelector('.lb-img');
  const nameEl = ov.querySelector('.lb-name');
  const dlEl = ov.querySelector('.lb-dl');
  const solo = shots.length < 2;
  ov.querySelector('.lb-prev').hidden = solo;
  ov.querySelector('.lb-next').hidden = solo;
  const show = k => {
    i = (k + shots.length) % shots.length;
    const s = shots[i];
    imgEl.src = s.url;
    imgEl.alt = s.f.name || '';
    nameEl.textContent = (s.f.name || 'image') + (solo ? '' : ` (${i + 1}/${shots.length})`);
    dlEl.href = s.url;
  };
  show(i);
  document.body.append(ov);
  const close = () => ov.remove();
  // clicking the backdrop closes; the picture and the chrome do not
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
  ov.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); show(i - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); show(i + 1); }
  });
  ov.querySelector('.lb-close').addEventListener('click', close);
  ov.querySelector('.lb-prev').addEventListener('click', () => show(i - 1));
  ov.querySelector('.lb-next').addEventListener('click', () => show(i + 1));
  ov.focus();
}

// in-app preview of a non-image attachment: PDFs embed inline; other types offer download/open
function openFilePreview(f, url) {
  const name = f.name || 'file';
  const isPdf = /\.pdf$/i.test(name) || /\.pdf(\?|$)/i.test(url) || (f.type || '').includes('pdf');
  const ov = document.createElement('div');
  ov.className = 'overlay file-preview-ov';
  ov.tabIndex = -1;
  ov.innerHTML = `<div class="file-preview" role="dialog" aria-label="${escAttr(name)}">
      <div class="fp-head">
        <span class="fp-name">${escHtml(name)}</span>
        <a class="fp-dl" href="${escAttr(url)}" target="_blank" rel="noopener" download title="Open / download">${icon('download')}</a>
        <button class="fp-close" aria-label="Close">✕</button>
      </div>
      ${isPdf
      ? `<iframe class="fp-frame" src="${escAttr(url)}" title="${escAttr(name)}"></iframe>`
      : `<div class="fp-noprev">${icon('attachment')}<p>No inline preview for this file type.</p><a class="textbtn" href="${escAttr(url)}" target="_blank" rel="noopener" download>Download “${escHtml(name)}”</a></div>`}
    </div>`;
  document.body.append(ov);
  const close = () => ov.remove();
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
  ov.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  ov.querySelector('.fp-close').addEventListener('click', close);
  ov.focus();
}

function removeAttachment(id, url) {
  snapshot();
  const n = N(id);
  recOld(id);
  n.files = (n.files || []).filter(f => f.url !== url);
  if (!n.files.length) delete n.files;
  touch(id);
  renderPage();
  markDirty();
}

function buildEmbed(n) {
  if (!settings.embeds) return null;
  const text = n.text || '';
  const div = document.createElement('div');
  div.className = 'embed';
  let yt = text.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{11})/);
  if (yt) {
    div.classList.toggle('embed-short', text.includes('/shorts/'));
    div.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${yt[1]}" loading="lazy" allowfullscreen title="YouTube embed"></iframe>`;
    return div;
  }
  let loom = text.match(/loom\.com\/share\/([\w-]+)/);
  if (loom) {
    div.innerHTML = `<iframe src="https://www.loom.com/embed/${loom[1]}" loading="lazy" allowfullscreen title="Loom embed"></iframe>`;
    return div;
  }
  // tweets/X: a privacy-respecting link card (no Twitter tracking script)
  let tw = text.match(/(?:twitter\.com|x\.com)\/(\w+)\/status\/(\d+)/);
  if (tw) {
    div.classList.add('embed-tweet');
    div.innerHTML = `<a href="https://x.com/${tw[1]}/status/${tw[2]}" target="_blank" rel="noopener">
      <span class="tw-bird">𝕏</span><span class="tw-meta"><b>@${escHtml(tw[1])}</b><span>View post on X →</span></span></a>`;
    return div;
  }
  return null;
}

// targets currently being transcluded up the render stack — a mirror sitting inside its
// own target's subtree (or two mirrors of each other's ancestors) must not recurse forever
const transcludeStack = [];

function mountItem(id, underMatch = false) {
  const n = N(id);
  const mirror = isMirror(id);
  // a live mirror is a full instance of its target: the cycle guard falls back to the
  // old one-line pointer when this target is already being transcluded above us
  let target = mirror ? mirrorTarget(id) : null;
  const looped = !!target && transcludeStack.includes(target);
  if (looped) target = null;
  const cn = target ? N(target) : n;             // the node that owns the displayed content
  const cfmt = target ? (cn.format || 'bullet') : fmtOf(id);
  const expanded = isExpandedInView(id);

  const item = document.createElement('div');
  item.className = 'item fmt-' + cfmt;
  item.dataset.id = id;
  if (mirror) {
    item.classList.add('is-mirror');
    if (target) item.dataset.mirror = target;
    else item.classList.add('broken');
    if (looped) item.classList.add('looped');
  }
  if (!mirror && mirrorCounts.has(id)) item.classList.add('mirrored'); // original of ≥1 mirror → diamond too
  if (cn.done) item.classList.add('done');
  if (cn.files && cn.files.length) {
    item.classList.add('has-files');
    // a row whose attachments are all non-image chips needs a slightly different vertical pull
    // than the image case, so the bullet dot lines up with the chip's centre
    if (cn.files.every(f => !looksLikeImage(f.name || f.url) && !isPdfFile(f))) item.classList.add('has-file-chip');
  }
  if (kidsOf(cn.id).length) item.classList.add('has-children');
  if (!expanded) item.classList.add('collapsed');
  if (state.shares.some(s => s.id === id)) item.classList.add('shared-ring');
  // transcluded copies (and right-sidebar panes) must not steal the id→element mapping from the
  // node's real location in the main tree; renderRightbar() re-points elById at the sidebar element
  // only for nodes that aren't currently in #tree, so caret restore lands in the correct surface
  if (!transcludeStack.length && !window.mountingSidebar) elById.set(id, item);
  else if (!elById.has(id)) elById.set(id, item);

  const row = document.createElement('div');
  row.className = 'row';

  const gutter = document.createElement('div');
  gutter.className = 'gutter';
  const menuBtn = document.createElement('button');
  menuBtn.className = 'itemmenu-btn';
  menuBtn.title = 'Item menu';
  menuBtn.setAttribute('aria-haspopup', 'true');
  menuBtn.tabIndex = -1;
  menuBtn.textContent = '⋯';
  const toggle = document.createElement('button');
  toggle.className = 'toggle';
  toggle.title = 'Expand / collapse';
  toggle.tabIndex = -1;
  toggle.innerHTML = CHEVRON;
  gutter.append(menuBtn, toggle);
  row.append(gutter);

  if (cfmt === 'todo') {
    const box = document.createElement('button');
    box.className = 'todo-box';
    box.title = 'Complete (Ctrl+Enter)';
    box.tabIndex = -1;
    box.innerHTML = CHECK;
    row.append(box);
  } else if (cfmt === 'number') {
    const bullet = document.createElement('a');
    bullet.className = 'bullet num-bullet';
    bullet.title = 'Zoom in';
    bullet.innerHTML = `<span class="num">${numberFor(id)}.</span><span class="dot"></span>`;
    row.append(bullet);
  } else {
    const bullet = document.createElement('a');
    bullet.className = 'bullet';
    bullet.title = mirror ? 'Open original' : 'Zoom in';
    bullet.innerHTML = '<span class="dot"></span>';
    row.append(bullet);
  }

  const content = document.createElement('div');
  content.className = 'content';
  // a live mirror row is fully editable — commits route to the target (commitPending)
  const editable = !state.readOnly && cfmt !== 'divider' && (!mirror || !!target);
  content.contentEditable = editable ? 'true' : 'false';
  content.spellcheck = false;
  if (mirror && !target) {
    content.innerHTML = looped ? '↻ (mirror loop)' : '(original was deleted)';
    if (looped) content.title = 'This mirror sits inside the subtree it mirrors — rendering stops here to avoid an infinite loop';
  } else if (cfmt !== 'divider') {
    content.innerHTML = displayHtml(cn);
  }
  row.append(content);

  const refs = blockRefCounts.get(cn.id);
  if (refs) {
    const rc = document.createElement('a');
    rc.className = 'ref-count';
    rc.href = '#/n/' + cn.id;   // zooming in lists the referencing blocks under "Linked from"
    rc.title = `Referenced ${refs} time${refs === 1 ? '' : 's'}`;
    rc.textContent = String(refs);
    rc.contentEditable = 'false';
    row.append(rc);
  }
  if (cn.comments && cn.comments.length) {
    const chip = document.createElement('button');
    chip.className = 'comment-chip';
    chip.title = 'Comments';
    chip.innerHTML = `${icon('chat')} ${cn.comments.length}`;
    row.append(chip);
  }

  item.append(row);

  if (cn.note !== null && cn.note !== undefined) {
    item.append(buildNoteEl(cn.note));
  }
  const atts = buildAttachments(cn); // attachments are content — shown at every instance (handlers close over cn.id)
  if (atts) item.append(atts);
  if (uploadingIds.has(cn.id)) {
    const up = document.createElement('div');
    up.className = 'att-uploading';
    up.innerHTML = '<span class="att-spinner"></span><span>Uploading…</span>';
    item.append(up);
  }
  const embed = buildEmbed(cn);
  if (embed) item.append(embed);
  const qr = window.buildQueryResults?.(cn); // live {{query:…}} result list
  if (qr) item.append(qr);
  const tbl = window.buildTableBlock?.(cn); // {{table}}: children rendered as a table
  if (tbl) item.append(tbl);
  const geoMini = window.buildGeoMini?.(cn); // small map under a bullet linking to a location page
  if (geoMini) item.append(geoMini);
  const sotaMini = !geoMini && window.buildSotaMini?.(cn); // SOTA summit link → same mini map
  if (sotaMini) item.append(sotaMini);

  const um = underMatch || (searchActive() && state.matchSet?.has(id));

  // children: a live mirror transcludes its target's subtree (real nodes, fully
  // interactive — they exist once in the data, several times in the DOM)
  if (target) transcludeStack.push(target);
  const kidsRoot = target || id;
  if (cfmt === 'board') {
    if (expanded) item.append(buildBoardEl(kidsRoot, false)); // collapsing the board node hides its columns
  } else if (expanded && kidsOf(kidsRoot).length) {
    const wrap = buildChildrenWrap(kidsRoot, um);
    if (wrap) item.append(wrap);
  }
  if (target) transcludeStack.pop();
  return item;
}

function buildNoteEl(noteText) {
  const note = document.createElement('div');
  note.className = 'note';
  note.contentEditable = state.readOnly ? 'false' : 'true';
  note.spellcheck = false;
  note.dataset.ph = 'Add a note…';
  note.textContent = noteText;
  return note;
}

function buildBoardEl(boardId, zoomed) {
  const board = document.createElement('div');
  board.className = 'board' + (zoomed ? ' board-zoomed' : '');
  for (const col of kidsOf(boardId).filter(c => shouldShow(c, true))) {
    const collapsed = !!N(col).collapsed && !searchActive();
    const colEl = document.createElement('div');
    colEl.className = 'board-col' + (collapsed ? ' collapsed' : '');
    if (!searchActive()) {
      const tog = document.createElement('button');
      tog.className = 'col-toggle';
      tog.dataset.colToggle = col;
      tog.title = collapsed ? 'Expand column' : 'Collapse column';
      tog.tabIndex = -1;
      tog.innerHTML = CHEVRON;
      colEl.append(tog);
    }
    if (collapsed) {
      const bar = document.createElement('button');
      bar.className = 'col-collapsed';
      bar.dataset.colToggle = col;
      const cards = kidsOf(contentIdOf(col)).length;
      bar.innerHTML = `<span class="cc-title">${escHtml(plainOf(N(contentIdOf(col)).text).trim() || 'Untitled')}</span>`
        + `<span class="cc-count">${cards} card${cards === 1 ? '' : 's'}</span>`
        + '<span class="cc-hint">Expand column</span>';
      colEl.append(bar);
    } else {
      colEl.append(mountItem(col, true));
      if (!state.readOnly && !searchActive()) {
        const add = document.createElement('button');
        add.className = 'board-add';
        add.dataset.addCard = col;
        add.textContent = '+ New card';
        colEl.append(add);
      }
    }
    board.append(colEl);
  }
  if (!state.readOnly && !searchActive()) {
    const addCol = document.createElement('button');
    addCol.className = 'board-add-col';
    addCol.dataset.addCol = boardId;
    addCol.title = 'Add column';
    addCol.textContent = '+';
    board.append(addCol);
  }
  return board;
}

function buildChildrenWrap(id, underMatch) {
  const visible = kidsOf(id).filter(c => shouldShow(c, underMatch));
  if (!visible.length) return null;
  const anim = document.createElement('div');
  anim.className = 'children-anim';
  const box = document.createElement('div');
  box.className = 'children';
  for (const c of visible) box.append(mountItem(c, underMatch));
  anim.append(box);
  return anim;
}

function renderPage() {
  closeAllPopovers();
  selClear(false);
  elById.clear();
  rebuildMirrorCounts();
  rebuildBlockRefCounts();
  computeSearch();
  renderCrumbs();
  renderZoomHead();
  window.renderGeo?.();   // mini-map + reverse-geocoded title for location pages
  updateDocTitle();

  const scrollY = window.scrollY;
  treeEl.innerHTML = '';
  treeEl.classList.toggle('hide-done', !settings.showCompleted);
  pageEl.classList.toggle('board-page', N(state.zoom).format === 'board');
  // rhizome: day pages are normal pages — cal-page styling only wraps year/month navigation
  pageEl.classList.toggle('cal-page', ['year', 'month'].includes(N(state.zoom).cal));
  // the map view breaks out of the reading-width cap so the map can use the full page
  pageEl.classList.toggle('map-page', !!window.mapViewActive?.() || !!window.graphViewActive?.());
  const roots = kidsOf(state.zoom).filter(c => shouldShow(c, false));
  const frag = document.createDocumentFragment();
  // rhizome: an active search renders whole-outline results grouped by page
  const specialView = searchActive() && window.renderSearchResults ? 'search'
    : window.assetsViewActive?.() ? 'assets'
    : window.mapViewActive?.() ? 'map'
    : window.graphViewActive?.() ? 'graph'
    : window.pagesViewActive?.() ? 'pages' : window.dailyViewActive?.() ? 'daily' : null;
  if (specialView === 'search') {
    window.renderSearchResults(frag);
  } else if (specialView === 'assets') {
    window.renderAssetsView(frag);
  } else if (specialView === 'map') {
    window.renderMapView(frag);
  } else if (specialView === 'graph') {
    window.renderGraphView(frag);
  } else if (specialView === 'pages') {
    window.renderPagesView(frag);
  } else if (specialView === 'daily') {
    window.renderDailyView(frag);
  } else if (N(state.zoom).format === 'board') {
    // a zoomed board stays a board: children render as full-page columns
    frag.append(buildBoardEl(state.zoom, true));
  } else {
    for (const c of roots) frag.append(mountItem(c, false));
  }
  treeEl.append(frag);

  if (searchActive()) {
    searchBannerEl.hidden = false;
    searchBannerEl.innerHTML =
      `<b>${state.matchCount}</b> match${state.matchCount === 1 ? '' : 'es'} for “${escHtml(state.search.trim())}” — Esc to clear`;
  } else {
    searchBannerEl.hidden = true;
  }

  const visibleRoots = roots.filter(id => settings.showCompleted || !N(id).done);
  if (specialView) {
    emptyHintEl.hidden = true;
  } else if (N(state.zoom).format === 'board') {
    emptyHintEl.hidden = true;
  } else if (!visibleRoots.length && !searchActive()) {
    emptyHintEl.hidden = false;
    emptyHintEl.textContent = kidsOf(state.zoom).length
      ? 'Everything here is complete.'
      : state.readOnly ? 'Nothing here.' : 'An empty page. Click here, or press Enter, to begin.';
  } else if (!roots.length && searchActive()) {
    emptyHintEl.hidden = false;
    emptyHintEl.textContent = 'Nothing matches.';
  } else {
    emptyHintEl.hidden = true;
  }

  window.scrollTo(0, scrollY);
  window.renderCalStrip?.();
  window.renderSidebar?.();
  window.renderRightbar?.();   // rebuild the editable right-sidebar panes in the same cycle
  window.renderBacklinks?.();
  window.updateStarBtn?.();
  applyUserCSS();
}

// --- Custom CSS (Roam-style theming) -------------------------------------------------
// A page titled "rhizome/css" whose codeblocks are injected as a <style>, so users can
// theme the whole app from inside their own graph (synced across devices, edited live).
const USER_CSS_PAGE = 'rhizome/css';
let _userCSS = null;
// codeblock text → literal source: keep newlines (<br>/<div> boundaries) and decode entities
function codeblockText(html) {
  return stripTags(String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/div>|<\/p>/gi, '\n'));
}
function collectUserCSS() {
  const page = window.findPageByTitle?.(USER_CSS_PAGE);
  if (!page) return '';
  const parts = [];
  const walk = id => {
    const n = N(id); if (!n) return;
    // a codeblock marked done (struck through, Ctrl+Enter) is treated as disabled — a one-key toggle
    // for keeping several themes on the page and switching between them
    if (n.format === 'codeblock' && !n.done && n.text) parts.push(codeblockText(n.text));
    for (const c of kidsOf(id)) walk(c);
  };
  for (const c of kidsOf(page)) walk(c);
  return parts.join('\n\n').trim();
}
function applyUserCSS() {
  if (!doc) return;
  const css = collectUserCSS();
  if (css === _userCSS) return;                 // unchanged → no DOM churn
  _userCSS = css;
  let el = document.getElementById('rz-user-css');
  if (!el) { el = document.createElement('style'); el.id = 'rz-user-css'; document.head.appendChild(el); }
  el.textContent = css;
}
window.applyUserCSS = applyUserCSS;

function refreshItemShell(id) {
  if (!doc.nodes[id]) return;
  const n = N(id);
  // every DOM instance: the node's own rows (possibly transcluded copies) + mirror rows of it
  for (const item of treeEl.querySelectorAll(`.item[data-id="${id}"], .item[data-mirror="${id}"]`)) {
    item.classList.toggle('done', !!n.done);
    item.classList.toggle('has-children', hasKids(id)); // a mirror row's kids ARE the target's
    if (item.dataset.id === id) item.classList.toggle('collapsed', !isExpandedInView(id));
  }
}

/* ---------------- 12. structural operations ---------------- */

/* A new bullet directly under a "#Log" bullet gets an HH:mm stamp, so a running log
   timestamps itself (Settings → Editing → "Timestamp #Log entries"). Only for genuinely
   empty new bullets — a split that carries text along keeps what the user typed. */
const LOG_TAG_RE = /(^|[\s(])#log(\b|$)/i;
function isLogBullet(id) {
  const n = id && N(id);
  return !!n && LOG_TAG_RE.test(plainOf(n.text || ''));
}
function logStampFor(parentId) {
  if (settings.logTimestamp === false || !isLogBullet(parentId)) return '';
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} `;
}

// The rule is simply: level 1 under #Log carries a timestamp, deeper levels don't. Moving a
// line between levels therefore has to work both ways — indenting away from #Log drops the
// stamp, outdenting back up to #Log adds one (with the current time).
const LEADING_STAMP_RE = /^(\d{2}:\d{2})(\s|&nbsp;)+/;
window.dropStampOnMove = function dropStampOnMove(id, oldParent, newParent) {
  if (settings.logTimestamp === false || newParent === oldParent) return;
  const n = N(contentIdOf(id));
  if (!n) return;
  const has = LEADING_STAMP_RE.test(plainOf(n.text || ''));
  const wants = isLogBullet(newParent);
  if (has === wants) return;
  recOld(n.id);
  n.text = wants
    ? escHtml(logStampFor(newParent)) + (n.text || '')
    : (n.text || '').replace(LEADING_STAMP_RE, '');
  touch(n.id);
  // the caret offset was captured BEFORE the stamp was prepended, so restoring it verbatim
  // would drop the caret right behind the time. Park it at the end of the line instead —
  // that's where you keep writing a log entry.
  justStampedNode = wants ? n.id : null;
};

function opNewAt(parent, index, text = '', focusOffset = 0) {
  if (state.readOnly) return null;
  parent = contentIdOf(parent); // new children of a mirror belong to the shared subtree
  commitActiveText();
  snapshot();
  if (!text) {
    const stamp = logStampFor(parent);
    if (stamp) { text = escHtml(stamp); focusOffset = stamp.length; }
  }
  const id = makeNode(text);
  insertAt(parent, index, id);
  renderPage();
  elById.get(id)?.classList.add('entering');
  focusItem(id, 'text', focusOffset);
  markDirty();
  return id;
}

function opSplit(ctx) {
  const { el, id } = ctx;
  const n = N(contentIdOf(id)); // splitting a mirror row splits the shared content
  const host = mirrorHostOf(el); // keep the caret in the same transcluded copy after render
  const sel = getSelection();
  if (!sel.rangeCount) return;
  commitActiveText();

  const offset = caretOffsetIn(el) ?? textLen(el);
  const len = textLen(el);

  if (offset === 0 && len > 0) {
    snapshot();
    const nid = makeNode('');
    if (ctx.field === 'title') insertAt(id, 0, nid);
    else insertAt(parentOf(id), kidsOf(parentOf(id)).indexOf(id), nid);
    renderPage();
    elById.get(nid)?.classList.add('entering');
    focusItem(id, 'text', 0, host);
    markDirty();
    return;
  }

  const r = sel.getRangeAt(0);
  const afterRange = document.createRange();
  afterRange.selectNodeContents(el);
  afterRange.setStart(r.endContainer, r.endOffset);
  const afterHtml = sanitizeHtml((() => {
    const tmp = document.createElement('div');
    tmp.append(afterRange.cloneContents());
    return tmp.innerHTML;
  })());
  const beforeRange = document.createRange();
  beforeRange.selectNodeContents(el);
  beforeRange.setEnd(r.startContainer, r.startOffset);
  const beforeHtml = sanitizeHtml((() => {
    const tmp = document.createElement('div');
    tmp.append(beforeRange.cloneContents());
    return tmp.innerHTML;
  })());

  // reveal: both halves come straight from the editing DOM (raw markdown) → resolve to stored HTML
  const doResolve = ctx.field === 'text' && n.format !== 'codeblock';
  let beforeText = doResolve ? resolveEditSource(beforeHtml) : beforeHtml;
  let afterText = doResolve ? resolveEditSource(afterHtml) : afterHtml;

  // block markers are VIEW-ONLY (see commitPending): an Enter-split serializes the editing
  // DOM, so a revealed "# / ## / ### / >" must be stripped here too or it leaks into
  // node.text. The format follows the marker exactly like the blur finalize would have.
  const markFmt = { '#': 'h1', '##': 'h2', '###': 'h3', '&gt;': 'quote' };
  let ownFmt = null, afterFmt = null;
  if (doResolve) {
    const mb = beforeText.match(/^(#{1,3}|&gt;) /);
    if (mb) { beforeText = beforeText.slice(mb[0].length); ownFmt = markFmt[mb[1]]; }
    const ma = afterText.match(/^(#{1,3}|&gt;) /);
    if (ma) { afterText = afterText.slice(ma[0].length); afterFmt = markFmt[ma[1]]; }
  }

  snapshot();
  recOld(n.id);
  n.text = beforeText;
  if (ownFmt && ownFmt !== n.format) n.format = ownFmt;
  touch(n.id);
  // a split item inherits to-do / numbered format so lists stay homogeneous; a marker
  // that travelled into the after-half (caret before it) carries its format along
  const inherit = (n.format === 'todo' || n.format === 'number') ? { format: n.format } : {};
  if (afterFmt) inherit.format = afterFmt;
  // where the new half lands decides its parent — and thus whether it gets a #Log stamp
  const target = ctx.field === 'title' ? id
    : (kidsOf(n.id).length && isExpandedInView(id)) ? n.id
      : parentOf(id);
  const stamp = afterText ? '' : logStampFor(target);   // only stamp an empty new line
  const nid = makeNode(stamp ? escHtml(stamp) : afterText, inherit);
  if (ctx.field === 'title') {
    insertAt(id, 0, nid);
  } else if (kidsOf(n.id).length && isExpandedInView(id)) {
    insertAt(n.id, 0, nid); // first child of the shared subtree → appears at every instance
  } else {
    insertAt(parentOf(id), kidsOf(parentOf(id)).indexOf(id) + 1, nid);
  }
  renderPage();
  elById.get(nid)?.classList.add('entering');
  focusItem(nid, 'text', stamp ? stamp.length : 0, host);
  markDirty();
}

function visiblePrevNextContent(el, dir) {
  const all = editables();
  const i = all.indexOf(el);
  if (i < 0) return null;
  const isContent = x => x.classList.contains('content') || x === zoomTitleEl;
  if (dir < 0) {
    for (let j = i - 1; j >= 0; j--) if (isContent(all[j])) return all[j];
  } else {
    for (let j = i + 1; j < all.length; j++) if (isContent(all[j])) return all[j];
  }
  return null;
}

// absorb `goneId` into `keepId`: append its text/note, reparent its children
// (preserving sibling order), delete it, and leave the caret at the join point
function mergeInto(keepId, goneId) {
  const keep = N(keepId), gone = N(goneId);
  snapshot();
  const joinAt = plainOf(keep.text).length;
  recOld(keepId); recOld(goneId); // keep absorbs text/note/children; gone is deleted
  keep.text = keep.text + gone.text;
  if (gone.note) keep.note = keep.note ? keep.note + '\n' + gone.note : gone.note;
  const kids = [...kidsOf(goneId)];
  if (parentOf(goneId) === keepId) {
    const arr = kidsOf(keepId);
    arr.splice(arr.indexOf(goneId), 1, ...kids); // replace gone in place with its children
    parentMap.delete(goneId);
    for (const k of kids) parentMap.set(k, keepId);
  } else {
    detach(goneId);
    for (const k of kids) { kidsOf(keepId).push(k); parentMap.set(k, keepId); }
  }
  N(goneId).children = [];
  delete doc.nodes[goneId];
  if (kids.length) keep.collapsed = false;
  touch(keepId);
  renderPage();
  focusItem(keepId, 'text', joinAt);
  markDirty();
}

function opMergeBack(ctx) {
  const { el, id } = ctx;
  if (isMirror(id)) return; // a mirror row holds no text of its own — merging would corrupt
  const n = N(id);
  commitActiveText();
  const prevEl = visiblePrevNextContent(el, -1);
  if (!prevEl) return;
  const prevCtx = editableCtx(prevEl);
  if (prevCtx && prevCtx.field !== 'title' && isMirror(prevCtx.id)) return;
  const isEmpty = !plainOf(n.text).length && !hasKids(id) && (n.note == null || n.note === '');

  // an empty item just disappears into the previous line (or the page title)
  if (isEmpty) {
    snapshot();
    deleteSubtree(id);
    renderPage();
    if (prevCtx.field === 'title') setCaretOffset(zoomTitleEl, 'end');
    else focusItem(prevCtx.id, 'text', 'end');
    markDirty();
    return;
  }
  if (prevCtx.field === 'title') return; // can't merge text up into the page title
  if (window.crossDayMerge?.(prevCtx.id, id)) return; // day sections never merge into each other
  mergeInto(prevCtx.id, id);
}

function opMergeForward(ctx) {
  const { el, id } = ctx;
  if (ctx.field === 'title') return;
  commitActiveText();
  const nextEl = visiblePrevNextContent(el, 1);
  if (!nextEl) return;
  const nextCtx = editableCtx(nextEl);
  if (!nextCtx || nextCtx.field === 'title') return;
  if (isMirror(id) || isMirror(nextCtx.id)) return; // mirror rows hold no text — never merge
  if (window.crossDayMerge?.(id, nextCtx.id)) return; // day sections never merge into each other
  mergeInto(id, nextCtx.id);
}

function opIndent(id, focus) {
  const p = parentOf(id);
  if (!p) return;
  const arr = kidsOf(p);
  const i = arr.indexOf(id);
  if (i <= 0) return;
  let newParent = arr[i - 1];
  if (isMirror(newParent)) {
    // a mirror node's own children never render — indenting under a mirror row means
    // indenting into the shared subtree it shows
    const t = mirrorTarget(newParent);
    if (!t) return; // a broken mirror can't hold children
    newParent = t;
  }
  if (newParent === id || isAncestor(id, newParent)) return; // mirror of own subtree → would cycle
  commitActiveText();
  snapshot();
  recOld(newParent);
  N(newParent).collapsed = false;
  moveNode(id, newParent, kidsOf(newParent).length);
  renderPage();
  restoreFocus(focus);
  markDirty();
}

function opOutdent(id, focus) {
  const p = parentOf(id);
  if (!p || p === state.zoom || window.isDayBoundary?.(p)) return;
  const gp = parentOf(p);
  if (!gp) return;
  commitActiveText();
  snapshot();
  moveNode(id, gp, kidsOf(gp).indexOf(p) + 1);
  renderPage();
  restoreFocus(focus);
  markDirty();
}

function opMoveVert(id, dir, focus) {
  const p = parentOf(id);
  if (!p) return;
  const arr = kidsOf(p);
  const i = arr.indexOf(id);
  const j = i + dir;
  if (j < 0 || j >= arr.length) {
    // at the edge of this level → pop the item out to its parent's level (Workflowy-style),
    // unless we'd escape the zoomed view or a day section
    const gp = parentOf(p);
    if (!gp || p === state.zoom || window.isDayBoundary?.(p)) return;
    commitActiveText();
    snapshot();
    moveNode(id, gp, kidsOf(gp).indexOf(p) + (dir > 0 ? 1 : 0)); // down → after the parent, up → before it
    renderPage();
    restoreFocus(focus);
    markDirty();
    return;
  }
  // if the neighbour we're moving toward is an expanded parent, descend INTO it instead of
  // swapping past it (Workflowy-style): up → become its last child, down → its first child.
  // Its last child is the row directly above us and its first child the row directly below,
  // so this is still a one-row move — just one that enters the nested level.
  const sib = arr[j];
  const sc = contentIdOf(sib);
  if (!N(sib).collapsed && kidsOf(sc).length) {
    commitActiveText();
    snapshot();
    moveNode(id, sc, dir > 0 ? 0 : kidsOf(sc).length);
    renderPage();
    restoreFocus(focus);
    markDirty();
    return;
  }
  commitActiveText();
  snapshot();
  [arr[i], arr[j]] = [arr[j], arr[i]];
  renderPage();
  restoreFocus(focus);
  markDirty();
}

function opToggleDone(id) {
  if (state.readOnly) return;
  id = contentIdOf(id); // completing a mirror completes every instance
  commitActiveText();
  snapshot();
  const n = N(id);
  recOld(id);
  n.done = !n.done;
  touch(id);
  if (id === state.zoom) {
    zoomTitleEl.classList.toggle('done', n.done);
  } else {
    refreshItemShell(id);
    if (n.done && !settings.showCompleted) {
      const item = elById.get(id);
      const nf = neighborFocus(item);
      if (item) {
        item.classList.add('vanishing');
        setTimeout(() => { renderPage(); applyNeighborFocus(nf); }, 230);
      }
    }
  }
  markDirty();
  applyUserCSS();   // completing a rhizome/css codeblock disables that theme (and vice versa)
}

function opToggleCollapse(id, collapse) {
  const n = N(id);
  if (!kidsOf(contentIdOf(id)).length) return; // a mirror's kids are the target's
  const want = collapse === undefined ? !n.collapsed : collapse;
  if (want === n.collapsed) return;
  commitActiveText();
  snapshot();
  recOld(id); // journal it — Route B emits ops from the journal, so an un-recorded collapse never syncs or persists
  n.collapsed = want;
  markDirty();
  const item = elById.get(id);
  // mirrors and multiply-rendered nodes re-render in full — the animated partial
  // rebuild below only patches one DOM instance
  const multi = isMirror(id) || treeEl.querySelectorAll(`.item[data-id="${id}"]`).length > 1;
  if (!item || multi || fmtOf(id) === 'board') {
    // boards re-render in full (no children-anim wrap to animate); keep the caret
    // where it was so you can keep toggling from the keyboard
    const f = captureFocus();
    renderPage();
    if (f && doc.nodes[f.id]) restoreFocus(f);
    return;
  }
  const wrap = item.querySelector(':scope > .children-anim');
  if (want) {
    item.classList.add('collapsed');
    if (wrap) {
      wrap.classList.add('closing', 'anim');
      wrap.addEventListener('transitionend', () => wrap.remove(), { once: true });
      setTimeout(() => wrap.remove(), 320);
    }
  } else {
    item.classList.remove('collapsed');
    wrap?.remove();
    const fresh = buildChildrenWrap(id, searchActive() && state.matchSet.has(id));
    if (fresh) {
      fresh.classList.add('closing', 'anim');
      item.append(fresh);
      requestAnimationFrame(() => requestAnimationFrame(() => fresh.classList.remove('closing')));
      fresh.addEventListener('transitionend', () => fresh.classList.remove('anim'), { once: true });
      setTimeout(() => fresh.classList.remove('anim'), 320);
    }
  }
}

// where the caret should land after `items` disappear: end of the previous
// visible line; else start of the next line outside the vanishing subtrees;
// else the page title (when zoomed). Computed BEFORE the items are removed.
function neighborFocus(items) {
  const list = (Array.isArray(items) ? items : [items]).filter(Boolean);
  if (!list.length) return null;
  // prefer the previous bullet, then the next one; the page title only as a
  // last resort — deleting the first bullet should land on the line that
  // slides up into its place, not jump out of the list
  const all = editables().filter(e => e.classList.contains('content') && !list.some(it => it.contains(e)));
  const first = list[0], last = list[list.length - 1];
  let prev = null, next = null;
  for (const e of all) {
    if (first.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_PRECEDING) prev = e;
    if (!next && (last.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)) next = e;
  }
  const el = prev || next;
  if (!el) {
    return state.zoom !== HOME && !state.readOnly ? { id: state.zoom, field: 'title', offset: 'end' } : null;
  }
  const ctx = editableCtx(el);
  if (!ctx) return null;
  return { id: ctx.id, field: 'text', offset: prev ? 'end' : 0 };
}

function applyNeighborFocus(nf) {
  if (!nf) return;
  if (nf.field === 'title' ? state.zoom !== nf.id : !doc.nodes[nf.id]) return;
  focusItem(nf.id, nf.field, nf.offset);
}

// All instances are equivalent (Workflowy): deleting whatever subtree happens to hold a
// mirrored node's content must not kill its other instances. Every doomed node with a
// surviving outside mirror hands content + children to its oldest mirror, the remaining
// mirrors repoint, and the doomed node itself BECOMES a mirror of the heir — so the trash
// entry it is about to enter restores as a live instance (not a content duplicate), and
// the server, replaying the same emitted ops, builds an identical trash entry. Runs inside
// the caller's snapshot/journal, so undo and op-sync cover it like any compound edit.
function promoteOne(id, heirs) {
  const hid = heirs[0], h = N(hid), o = N(id);
  recOld(hid); recOld(id);
  for (const k of ['text', 'note', 'done', 'format', 'files', 'comments', 'cal', 'c', 'm']) {
    if (o[k] !== undefined) h[k] = o[k];
    else delete h[k];
  }
  delete h.mirror;
  for (const c of [...kidsOf(id)]) { detach(c); insertAt(hid, kidsOf(hid).length, c); }
  for (const m of heirs.slice(1)) { recOld(m); N(m).mirror = hid; touch(m); }
  o.text = ''; o.note = null; o.done = false;
  delete o.format; delete o.files; delete o.comments; delete o.cal;
  o.mirror = hid;
  touch(hid); touch(id);
  mirrorsDirty = true;
}

// promote every node in the doomed subtree that still has mirrors outside it; promoting a
// parent moves its children OUT of the subtree, which can rescue mirrored descendants, so
// recompute after each promotion until nothing doomed is mirrored anymore
function promoteDoomed(rootId) {
  let promoted = false;
  for (let guard = 0; guard < 1000; guard++) {
    const doomed = new Set(subtreeOf(rootId));
    const heirsOf = new Map();
    for (const k in doc.nodes) {
      const t = doc.nodes[k].mirror;
      if (t && doomed.has(t) && !doomed.has(k) && !N(t).mirror) {
        if (!heirsOf.has(t)) heirsOf.set(t, []);
        heirsOf.get(t).push(k);
      }
    }
    if (!heirsOf.size) return promoted;
    const [t, heirs] = heirsOf.entries().next().value;
    promoteOne(t, heirs);
    promoted = true;
  }
  return promoted;
}

function opDelete(id, { toast = true } = {}) {
  if (state.readOnly) return;
  commitActiveText();
  snapshot();
  const label = plainOf(N(contentIdOf(id)).text).trim() || 'item'; // before promotion clears it
  const promoted = promoteDoomed(id);
  const count = countDescendants(id); // after promotion: counts what actually disappears
  const item = elById.get(id);
  const nf = neighborFocus(item);

  // move to trash before removing
  recTrash();
  const nodes = {};
  const stack = [id];
  while (stack.length) {
    const x = stack.pop();
    nodes[x] = structuredClone(N(x));
    stack.push(...kidsOf(x));
  }
  trashList().unshift({
    ts: Date.now(),
    parent: parentOf(id),
    index: kidsOf(parentOf(id)).indexOf(id),
    root: id,
    nodes,
  });
  if (trashList().length > 200) doc.trash = trashList().slice(0, 200);

  deleteSubtree(id);
  if (state.zoom === id || !doc.nodes[state.zoom]) state.zoom = HOME;
  renderPage();
  applyNeighborFocus(nf);
  markDirty();
  if (toast) {
    showToast(promoted
      ? `Deleted “${label.slice(0, 40)}” — its content lives on in a mirror`
      : `Deleted “${label.slice(0, 40)}”${count ? ` and ${count} sub-item${count === 1 ? '' : 's'}` : ''}`,
    { label: 'Undo', fn: undo });
  }
}

// Move a batch of pages to the trash as ONE undoable step — used by the empty-page cleanup
// (pages.js), which may take several at a time and should not cost several undos.
window.trashPages = function trashPages(ids, { toast = true } = {}) {
  if (state.readOnly || !ids.length) return;
  commitActiveText();
  snapshot();
  recTrash();
  const label = plainOf(N(ids[0]).text).trim() || 'page';
  for (const id of ids) {
    if (!doc.nodes[id]) continue;
    const nodes = {};
    const stack = [id];
    while (stack.length) {
      const x = stack.pop();
      nodes[x] = structuredClone(N(x));
      stack.push(...kidsOf(x));
    }
    trashList().unshift({ ts: Date.now(), parent: parentOf(id), index: kidsOf(parentOf(id)).indexOf(id), root: id, nodes });
    deleteSubtree(id);
  }
  if (trashList().length > 200) doc.trash = trashList().slice(0, 200);
  if (!doc.nodes[state.zoom]) state.zoom = HOME;
  renderPage();
  markDirty();
  if (toast) {
    showToast(ids.length === 1
      ? `Removed the empty page “${label.slice(0, 40)}” — nothing links to it`
      : `Removed ${ids.length} empty pages nothing links to`,
    { label: 'Undo', fn: undo });
  }
};

// every `#/n/<id>` in a single block's stored html
function linkIdsIn(html) {
  const out = new Set();
  const re = /#\/n\/([A-Za-z0-9_-]+)/g;
  let m;
  while ((m = re.exec(html || ''))) out.add(m[1]);
  return out;
}

function opDuplicate(id) {
  if (state.readOnly) return;
  commitActiveText();
  snapshot();
  const copy = cloneSubtree(id);
  if (settings.copyTag && !plainOf(N(copy).text).includes('#copy')) {
    N(copy).text = N(copy).text + ' <span class="tag" data-tag="#copy">#copy</span>';
    N(copy).text = sanitizeHtml(N(copy).text);
  }
  insertAt(parentOf(id), kidsOf(parentOf(id)).indexOf(id) + 1, copy);
  renderPage();
  elById.get(copy)?.classList.add('entering');
  focusItem(copy, 'text', 'end');
  markDirty();
}

function opAddNote(ctx) {
  if (state.readOnly) return;
  const id = contentIdOf(ctx.id); // a mirror's note IS the target's note
  const n = N(id);
  commitActiveText();
  if (n.note === null || n.note === undefined) {
    snapshot();
    recOld(id);
    n.note = '';
    markDirty();
  }
  if (id === state.zoom) {
    renderZoomHead();
    setCaretOffset(zoomNoteEl, 'end');
    return;
  }
  // data lives on the content owner; the caret stays on the instance the user invoked from
  const at = doc.nodes[ctx.id] ? ctx.id : id;
  const item = elById.get(at);
  if (item && !item.querySelector(':scope > .note')) {
    item.querySelector(':scope > .row').after(buildNoteEl(n.note));
  }
  focusItem(at, 'note', 'end');
}

function opRemoveNote(id) {
  const owner = contentIdOf(id);
  const n = N(owner);
  if (n.note === null || n.note === undefined) return;
  snapshot();
  recOld(owner);
  n.note = null;
  markDirty();
  if (owner === state.zoom) { renderZoomHead(); setCaretOffset(zoomTitleEl, 'end'); return; }
  for (const it of treeEl.querySelectorAll(`.item[data-id="${owner}"], .item[data-mirror="${owner}"]`)) {
    it.querySelector(':scope > .note')?.remove();
  }
  focusItem(id, 'text', 'end');
}

function opSetFormat(id, fmt, { focus = true } = {}) {
  if (state.readOnly) return;
  id = contentIdOf(id); // format is content — shared by every instance
  commitActiveText();
  snapshot();
  const n = N(id);
  recOld(id);
  if (fmt === 'bullet' || n.format === fmt) delete n.format;
  else n.format = fmt;
  touch(id);
  renderPage();
  if (focus && editableNode(id)) focusItem(id, 'text', 'end');
  markDirty();
}

function opMirror(id) {
  if (state.readOnly) return;
  commitActiveText();
  snapshot();
  const target = isMirror(id) ? (mirrorTarget(id) || id) : id;
  const mid = makeNode('', { mirror: target, collapsed: true }); // start folded: no subtree wall
  insertAt(parentOf(id), kidsOf(parentOf(id)).indexOf(id) + 1, mid);
  renderPage();
  elById.get(mid)?.classList.add('entering');
  markDirty();
  showToast('Mirror created — it stays in sync with the original');
}

function opSort(id, dir) {
  id = contentIdOf(id); // a mirror's children are the target's
  if (state.readOnly || !hasKids(id)) return;
  commitActiveText();
  snapshot();
  const key = c => plainOf(N(c).text).trim().toLowerCase();
  kidsOf(id).sort((a, b) => dir * key(a).localeCompare(key(b), undefined, { numeric: true }));
  touch(id);
  renderPage();
  markDirty();
  showToast(`Sorted ${dir > 0 ? 'A → Z' : 'Z → A'}`, { label: 'Undo', fn: undo });
}

// expand/collapse every item on the current page (the whole-page case of setSubtreeCollapsed)
const setCollapseAll = collapsed => setSubtreeCollapsed(state.zoom, collapsed);

/* ---------------- 13. zoom & routing ---------------- */

// a target is only zoomable if it exists and (in a share) sits within the shared subtree
function resolveZoomTarget(id) {
  if (!id || !doc.nodes[id]) return HOME;
  id = contentIdOf(id); // zooming a mirror shows the shared page (its own node is empty)
  if (SHARE_TOKEN && id !== HOME && !isAncestor(HOME, id)) return HOME;
  return id;
}

function zoomTo(id) {
  id = resolveZoomTarget(id);
  if (id === state.zoom) return;
  // rhizome: zooming out of a page lands on the Daily Notes home (no unified outline)
  location.hash = id === HOME ? '#/' : '#/n/' + id;
}

// per-view caret memory: leaving a view stores where the caret was, so
// returning to it (zoom out, breadcrumb, back) lands exactly there again
const viewFocus = new Map();

// rebuild the page for a new zoom target and place the caret intelligently
function renderZoomView(target, leaving) {
  state.zoom = target;
  if (searchActive()) setSearch('');
  renderPage();
  if (state.readOnly) { window.scrollTo(0, 0); return; }
  const saved = viewFocus.get(target);
  if (saved && doc.nodes[saved.id] && (saved.id === target || elById.has(saved.id))) {
    restoreFocus(saved);
    if (saved.id !== target) elById.get(saved.id)?.scrollIntoView({ block: 'center' });
    else window.scrollTo(0, 0);
  } else if (target !== HOME) {
    const off = (leaving && leaving.id === target && leaving.field === 'text') ? leaving.offset : 'end';
    setCaretOffset(zoomTitleEl, off);
    window.scrollTo(0, 0);
  } else {
    window.scrollTo(0, 0);
  }
}

const rowContentOf = id => elById.get(id)?.querySelector(':scope > .row > .content') || null;

// rhizome: which root-level view the current hash names (null → a node view)
function parseHashView() {
  if (SHARE_TOKEN) return null;
  if (/^#\/pages\b/.test(location.hash)) return 'pages';
  if (/^#\/assets\b/.test(location.hash)) return 'assets';
  if (/^#\/map\b/.test(location.hash)) return 'map';
  if (/^#\/graph\b/.test(location.hash)) return 'graph';
  if (/^#\/outline\b/.test(location.hash)) return null; // legacy: the full root outline
  const m = location.hash.match(/^#\/n\/([A-Za-z0-9]+)/);
  return m ? null : 'daily';
}

function applyHash() {
  const m = location.hash.match(/^#\/n\/([A-Za-z0-9]+)/);
  if (!SHARE_TOKEN && m && m[1] === ROOT) { location.hash = '#/'; return; } // re-fires applyHash
  const nextView = parseHashView();
  const target = resolveZoomTarget(m ? m[1] : HOME);
  if (target === state.zoom && nextView === state.view) return;
  state.view = nextView;
  window.resetRefFilters?.();   // linked-references filters are ephemeral, per navigation
  window.onViewChange?.();

  // remember the caret in the view we're leaving (before it's torn down)
  const leaving = captureFocus();
  commitActiveText();
  if (leaving) viewFocus.set(state.zoom, leaving);

  const prevZoom = state.zoom;
  const dirFwd = isAncestor(prevZoom, target) || prevZoom === HOME;
  // the explicit setting wins over the OS reduced-motion preference, since the
  // animation is opt-out here; turn it off in the menu to honor reduced motion.
  // automated browsers get instant navigation so e2e timing stays deterministic.
  // calendar navigation is lateral page-flipping, not a zoom — render it instantly
  // so the scrolling date strip doesn't slide sideways under the cross-fade.
  const calNav = !!(N(target)?.cal || N(prevZoom)?.cal);
  const animate = settings.animations !== false && (!navigator.webdriver || window.__tendrilForceAnim) && !calNav;
  const useVT = animate && typeof document.startViewTransition === 'function';

  if (!useVT) {
    pageEl.classList.remove('anim-fwd', 'anim-back');
    if (animate) { void pageEl.offsetWidth; pageEl.classList.add(dirFwd ? 'anim-fwd' : 'anim-back'); }
    renderZoomView(target, leaving);
    return;
  }

  // Smooth morph: the item that swaps between a row and the title glides into
  // place, while the rest of the page cross-fades. The morphing item is the
  // zoom target (when zooming in) or the item we were zoomed into (zooming out).
  const morphId = dirFwd ? target : prevZoom;
  const oldEl = dirFwd ? rowContentOf(target) : (prevZoom !== HOME ? zoomTitleEl : null);
  if (oldEl) oldEl.style.viewTransitionName = 'zoom-morph';
  document.documentElement.classList.add(dirFwd ? 'vt-fwd' : 'vt-back');

  let newEl = null;
  const vt = document.startViewTransition(() => {
    if (oldEl) oldEl.style.viewTransitionName = '';   // clear before the new snapshot
    renderZoomView(target, leaving);
    newEl = dirFwd ? (target !== HOME ? zoomTitleEl : null) : rowContentOf(morphId);
    if (newEl) newEl.style.viewTransitionName = 'zoom-morph';
  });
  const cleanup = () => {
    if (newEl) newEl.style.viewTransitionName = '';
    zoomTitleEl.style.viewTransitionName = '';
    document.documentElement.classList.remove('vt-fwd', 'vt-back');
  };
  vt.finished.then(cleanup, cleanup);
}

window.addEventListener('hashchange', () => { if (doc) applyHash(); });

/* ---------------- 14. selection mode ---------------- */

// item ids in top-to-bottom visible order (deduped across transcluded copies). Selection ranges run
// over THIS order, so they span indentation levels — a parent and its children select together.
function visibleItemIds() {
  const seen = new Set(), out = [];
  for (const item of treeEl.querySelectorAll('.item')) {
    const id = item.dataset.id;
    if (id && item.offsetParent !== null && !seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}

function selIds() {
  if (!state.sel) return [];
  const vis = visibleItemIds();
  const a = vis.indexOf(state.sel.anchor), f = vis.indexOf(state.sel.focus);
  if (a < 0 || f < 0) return [];
  const [lo, hi] = a <= f ? [a, f] : [f, a];
  return vis.slice(lo, hi + 1);
}

// the top-level items of a selection: those whose parent isn't also selected. Their subtrees follow
// them for move/delete, so selecting a parent (with or without its children) acts on it once.
function selRoots(ids) {
  const set = new Set(ids);
  return ids.filter(id => !set.has(parentOf(id)));
}

function selRender() {
  $$('.item.selected', treeEl).forEach(el => el.classList.remove('selected'));
  // a node may render in several places (transcluded under mirrors) — highlight them all
  for (const id of selIds()) {
    for (const el of treeEl.querySelectorAll(`.item[data-id="${id}"]`)) el.classList.add('selected');
  }
}

function selEnter(id) {
  commitActiveText();
  if (!parentOf(id)) return;
  state.sel = { anchor: id, focus: id };
  document.activeElement?.blur?.();
  getSelection().removeAllRanges();
  selRender();
}

// Shift+click a bullet → select the visible range from the anchor (existing selection or the line
// being edited) to the clicked item, across indentation levels
function selShiftClick(id, anchor) {
  commitActiveText();
  state.sel = { anchor: anchor || id, focus: id };
  document.activeElement?.blur?.();
  getSelection().removeAllRanges();
  selRender();
}

function selClear(rerender = true) {
  if (!state.sel) return;
  state.sel = null;
  if (rerender) $$('.item.selected', treeEl).forEach(el => el.classList.remove('selected'));
}

function selExtend(dir) {
  if (!state.sel) return;
  const vis = visibleItemIds();
  const i = vis.indexOf(state.sel.focus);
  if (i < 0) return;
  const j = clamp(i + dir, 0, vis.length - 1);
  state.sel.focus = vis[j];
  selRender();
  elById.get(vis[j])?.scrollIntoView({ block: 'nearest' });
}

function selKeydown(e) {
  const mod = e.ctrlKey || e.metaKey;
  const ids = selIds();
  if (!ids.length) { selClear(); return false; }
  const sel = state.sel;
  // a menu auto-opened by Ctrl+A shouldn't block extending/acting on the selection
  // (Escape is intercepted earlier while a popover is open, so it never reaches here)
  if (currentPopover) closeAllPopovers();

  if (e.key === 'Escape') {
    e.preventDefault();
    const f = sel.focus;
    selClear();
    focusItem(f, 'text', 'end');
    return true;
  }
  if (e.shiftKey && !mod && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    selExtend(e.key === 'ArrowDown' ? 1 : -1);
    return true;
  }
  if (state.readOnly) return true;
  const roots = selRoots(ids);
  // structural moves (indent/outdent, reorder) need the selection's roots to be siblings; a
  // mixed-level range (e.g. some children plus a following top-level item) is left untouched
  const rootsSiblings = roots.length > 0 && roots.every(id => parentOf(id) === parentOf(roots[0]));
  if (e.key === 'Tab') {
    e.preventDefault();
    if (!rootsSiblings) return true;
    const p = parentOf(roots[0]);
    if (e.shiftKey) {
      if (p === state.zoom || !parentOf(p)) return true; // impossible move — no undo entry
      commitActiveText();
      snapshot();
      const gp = parentOf(p);
      let at = kidsOf(gp).indexOf(p) + 1;
      for (const id of roots) { moveNode(id, gp, at); at = kidsOf(gp).indexOf(id) + 1; }
    } else {
      const arr = kidsOf(p);
      const first = arr.indexOf(roots[0]);
      if (first <= 0) return true; // impossible move — no undo entry
      commitActiveText();
      snapshot();
      const np = arr[first - 1];
      N(np).collapsed = false;
      for (const id of roots) moveNode(id, np, kidsOf(np).length);
    }
    renderPage();
    state.sel = sel;
    selRender();
    markDirty();
    return true;
  }
  if ((mod || e.altKey) && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    if (!rootsSiblings) return true;
    const dir = e.key === 'ArrowDown' ? 1 : -1;
    const arr = kidsOf(parentOf(roots[0]));
    const lo = arr.indexOf(roots[0]);
    const hi = arr.indexOf(roots[roots.length - 1]);
    if (dir < 0 && lo === 0) return true;
    if (dir > 0 && hi === arr.length - 1) return true;
    snapshot();
    if (dir < 0) { const [mv] = arr.splice(lo - 1, 1); arr.splice(hi, 0, mv); }
    else { const [mv] = arr.splice(hi + 1, 1); arr.splice(lo, 0, mv); }
    renderPage();
    state.sel = sel;
    selRender();
    markDirty();
    return true;
  }
  if (e.key === 'Backspace' || e.key === 'Delete') {
    e.preventDefault();
    snapshot();
    const count = ids.length;
    const nf = neighborFocus(ids.map(x => elById.get(x)).filter(Boolean));
    for (const id of roots) { promoteDoomed(id); deleteSubtree(id); }  // roots' subtrees cover the rest
    selClear(false);
    renderPage();
    applyNeighborFocus(nf);
    markDirty();
    showToast(`Deleted ${count} item${count === 1 ? '' : 's'}`, { label: 'Undo', fn: undo });
    return true;
  }
  // Ctrl+C / Ctrl+X on selected items: nothing is focused in selection mode, so the browser
  // never fires copy/cut events — write the clipboard ourselves (markdown, so pasting into
  // rhizome rebuilds the bullets with nesting/todos, and other apps get a sane list)
  if (mod && !e.shiftKey && !e.altKey && ['c', 'C', 'x', 'X'].includes(e.key)) {
    e.preventDefault();
    const text = roots.map(id => subtreeToMarkdown(id, 0)).join('');
    navigator.clipboard?.writeText(text).catch(() => {});
    const count = ids.length;
    if (e.key === 'x' || e.key === 'X') {
      snapshot();
      const nf = neighborFocus(ids.map(x => elById.get(x)).filter(Boolean));
      for (const id of roots) { promoteDoomed(id); deleteSubtree(id); }
      selClear(false);
      renderPage();
      applyNeighborFocus(nf);
      markDirty();
      showToast(`Cut ${count} item${count === 1 ? '' : 's'}`, { label: 'Undo', fn: undo });
    } else {
      showToast(`Copied ${count} item${count === 1 ? '' : 's'}`);
    }
    return true;
  }
  if (mod && e.key === 'Enter') {
    e.preventDefault();
    snapshot();
    const allDone = ids.every(id => N(id).done);
    for (const id of ids) { recOld(id); N(id).done = !allDone; touch(id); }
    renderPage();
    state.sel = sel;
    selRender();
    markDirty();
    return true;
  }
  if (mod && (e.key === 'a' || e.key === 'A')) {
    // grow the selection to every visible item
    e.preventDefault();
    const vis = visibleItemIds();
    if (vis.length) state.sel = { anchor: vis[0], focus: vis[vis.length - 1] };
    selRender();
    elById.get(state.sel.focus)?.scrollIntoView({ block: 'nearest' });
    return true;
  }
  if (mod && (e.key === 'c' || e.key === 'C')) return true;
  if (mod && (e.key === 'd' || e.key === 'D')) { e.preventDefault(); return true; }
  if (mod && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) return false;
  if (e.key.length === 1 && !mod && !e.altKey) {
    // exit selection mode; no preventDefault, so the typed character still
    // lands in the freshly focused item instead of being swallowed
    const f = sel.focus;
    selClear();
    focusItem(f, 'text', 'end');
    return true;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const f = sel.focus;
    selClear();
    focusItem(f, 'text', e.key === 'ArrowUp' ? 0 : 'end');
    return true;
  }
  return true;
}

// fallback for copy events that DO fire (e.g. the browser's Edit menu) — roots only
// (mapping every selected id duplicated the subtrees), markdown like the keyboard path
document.addEventListener('copy', e => {
  if (!state.sel) return;
  const ids = selIds();
  if (!ids.length) return;
  e.preventDefault();
  e.clipboardData.setData('text/plain', selRoots(ids).map(id => subtreeToMarkdown(id, 0)).join(''));
});

/* ---------------- 15. keyboard ---------------- */

document.addEventListener('keydown', onKeydown);

function onKeydown(e) {
  if (e.isComposing) return;
  // a caret popover (slash menu / tag / date / link / block-ref autocomplete) always closes on
  // Escape first — before any other overlay or shortcut can claim the key
  // (routed through caretPopKeydown so a bracket-wrap pop can park the caret behind its ]] first)
  if (e.key === 'Escape' && window.caretPopOpen?.()) { window.caretPopKeydown?.(e); e.preventDefault(); window.closeCaretPop(); return; }
  const mod = e.ctrlKey || e.metaKey;

  // overlays & caret popovers first
  if (window.presentKeydown?.(e)) return;
  if (!$('#cmd-overlay').hidden) { window.paletteKeydown?.(e); return; }
  if (!$('#jump-overlay').hidden) { jumpKeydown(e); return; }
  if (!$('#link-overlay').hidden) { window.linkDlgKeydown?.(e); return; }
  if (!$('#capture-overlay').hidden) { window.captureKeydown?.(e); return; }
  if (!$('#help-overlay').hidden) {
    if (e.key === 'Escape' || (mod && (e.key === '/' || e.key === '?'))) { e.preventDefault(); hideHelp(); }
    return;
  }
  if (!$('#trash-overlay').hidden) {
    if (e.key === 'Escape') { e.preventDefault(); $('#trash-overlay').hidden = true; }
    return;
  }
  if (window.caretPopKeydown?.(e)) return;
  if (currentPopover && e.key === 'Escape') { e.preventDefault(); closeAllPopovers(); return; }

  // global shortcuts
  if (mod && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undo(); return; }
  if (mod && ((e.shiftKey && (e.key === 'z' || e.key === 'Z')) || e.key === 'y')) { e.preventDefault(); redo(); return; }
  if (mod && (e.key === 'k' || e.key === 'K') && !e.shiftKey) {
    // Ctrl+K: link when text is selected, jump otherwise
    const sel = getSelection();
    const ctx0 = editableCtx(document.activeElement);
    if (ctx0 && sel.rangeCount && !sel.getRangeAt(0).collapsed && !state.readOnly) {
      e.preventDefault();
      window.openLinkDialog?.(ctx0);
      return;
    }
    e.preventDefault();
    showJump();
    return;
  }
  // Ctrl+L: link the selected text (same dialog as Ctrl+K-with-selection);
  // without a selection the browser keeps its default (address bar)
  if (mod && !e.shiftKey && (e.key === 'l' || e.key === 'L')) {
    const sel = getSelection();
    const ctx0 = editableCtx(document.activeElement);
    if (ctx0 && sel.rangeCount && !sel.getRangeAt(0).collapsed && !state.readOnly) {
      e.preventDefault();
      window.openLinkDialog?.(ctx0);
      return;
    }
  }
  if (e.altKey && e.shiftKey && (e.key === 'p' || e.key === 'P' || e.code === 'KeyP')) { e.preventDefault(); window.openCommandPalette?.(); return; }
  // Ctrl+U → jump to search (Roam). While editing a block it stays underline (handled below).
  if (mod && !e.shiftKey && (e.key === 'u' || e.key === 'U') && !editableCtx(document.activeElement)) {
    e.preventDefault();
    $('#search').focus();
    $('#search').select();
    return;
  }
  if (mod && (e.key === '/' || e.key === '?')) { e.preventDefault(); showHelp(); return; }
  if (mod && e.key === "'") { e.preventDefault(); if (SHARE_TOKEN) zoomTo(HOME); else location.hash = '#/'; return; } // rhizome: home = daily notes
  if (mod && !e.shiftKey && (e.key === 'o' || e.key === 'O')) {
    e.preventDefault();
    settings.showCompleted = !settings.showCompleted;
    saveSettings();
    renderPage();
    showToast(settings.showCompleted ? 'Showing completed items' : 'Hiding completed items');
    return;
  }
  if (mod && e.shiftKey && e.key === '8' && !SHARE_TOKEN) { e.preventDefault(); window.toggleStar?.(); return; }
  if (mod && e.shiftKey && e.code === 'Space' && !SHARE_TOKEN) { e.preventDefault(); window.showCapture?.(); return; }

  if (state.sel) { if (selKeydown(e)) return; }

  if (e.target === searchEl) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (window.searchPanelBack?.()) return; // pop a drilled level / active chip first
      setSearch('');
      searchEl.blur();
      const first = editables()[0];
      if (first) setCaretOffset(first, 'end');
    }
    if (e.key === 'Enter' && e.shiftKey && searchEl.value.trim() && !state.readOnly) {
      // Shift+Enter creates (or opens) a page named like the query — like the jump dialog
      e.preventDefault();
      const name = searchEl.value.trim();
      window.closeSearchPanel?.();
      commitActiveText();
      snapshot();
      const pid = window.getOrCreatePage(name);
      markDirty();
      setSearch('');
      searchEl.blur();
      zoomTo(pid);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (searchEl.value.trim()) { searchEl.blur(); }
      else { window.closeSearchPanel?.(); showJump(); } // empty query → jump-to menu
    }
    return;
  }

  const ctx = editableCtx(e.target);
  if (!ctx) {
    if (e.key === 'Escape' && searchActive()) { setSearch(''); }
    // zoom-out works even without focus
    if ((e.altKey && e.key === 'ArrowLeft') || (mod && e.key === '[') || (e.altKey && e.key === ',')) {
      e.preventDefault();
      if (state.zoom !== HOME) zoomTo(parentOf(state.zoom) || HOME);
    }
    return;
  }
  const { el, id, field } = ctx;
  const isNote = field === 'note' || field === 'zoom-note';
  const isTitle = field === 'title';
  const fmt = isTitle || isNote ? null : fmtOf(id);

  if (!['ArrowUp', 'ArrowDown'].includes(e.key)) navGoalX = null;

  /* ----- Home ----- */
  // Home goes to the start of the BULLET, not the start of the visual line: a wrapped or
  // multi-line bullet is one unit of text here, so its beginning is offset 0. (Reading, so
  // it stays available in read-only mode — hence before the guard below.)
  if (e.key === 'Home' && !mod && !e.altKey) {
    e.preventDefault();
    if (e.shiftKey) selectPlainRange(el, 0, selFocusOffsetIn(el) ?? 0);
    else setCaretOffset(el, 0);
    return;
  }

  if (state.readOnly) return;

  /* ----- formatting ----- */
  if (mod && !e.shiftKey && ['b', 'i', 'u'].includes(e.key.toLowerCase()) && !isNote) {
    e.preventDefault();
    snapshot();
    document.execCommand({ b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()]);
    scheduleCommit(el);
    return;
  }
  if (mod && e.shiftKey && (e.key === 'x' || e.key === 'X') && !isNote) {
    e.preventDefault();
    snapshot();
    document.execCommand('strikeThrough');
    scheduleCommit(el);
    return;
  }
  if (mod && !e.shiftKey && (e.key === 'e' || e.key === 'E') && !isNote) {
    e.preventDefault();
    window.wrapSelectionTag?.('code', null, el);
    return;
  }

  /* ----- markdown shortcuts (space after a marker at line start) ----- */
  if (e.key === ' ' && !mod && !isNote && !isTitle && fmt !== 'codeblock') {
    const sel = getSelection();
    if (sel.rangeCount && sel.getRangeAt(0).collapsed) {
      const off = caretOffsetIn(el);
      const before = (el.textContent || '').slice(0, off);
      let fmt = BLOCK_MARKERS[before];
      if (!fmt && /^\d+[.)]$/.test(before)) fmt = 'number';
      // same format again = the revealed marker of this very line (opSetFormat would toggle it OFF)
      if (fmt === (N(id).format || 'bullet')) fmt = null;
      if (fmt) {
        e.preventDefault();
        // remove ONLY the typed marker; anything after the caret survives with its
        // formatting intact (typing "> " at the start of an existing line used to wipe it)
        selectPlainRange(el, 0, off);
        document.execCommand('delete');
        opSetFormat(id, fmt); // re-serializes this element via commitActiveText
        return;
      }
    }
  }

  /* ----- Enter family ----- */
  if (e.key === 'Enter' && !e.shiftKey && !mod && !e.altKey) {
    if (isNote || fmt === 'codeblock') {
      e.preventDefault();
      document.execCommand('insertLineBreak');
      scheduleCommit(el);
      return;
    }
    // '---' + Enter → divider
    if ((el.textContent || '') === '---') {
      e.preventDefault();
      el.textContent = ''; // opSetFormat re-serializes this element via commitActiveText
      N(id).text = '';
      opSetFormat(id, 'divider', { focus: false });
      const nid = makeNode('');
      insertAt(parentOf(id), kidsOf(parentOf(id)).indexOf(id) + 1, nid);
      renderPage();
      focusItem(nid, 'text', 0);
      markDirty();
      return;
    }
    // in a board, Enter on a column header adds a card to that column, not a new lane
    if (N(parentOf(id))?.format === 'board') {
      e.preventDefault();
      opNewAt(id, 0);
      return;
    }
    e.preventDefault();
    opSplit(ctx);
    return;
  }
  // Shift+Enter breaks the line INSIDE the bullet (the content box is white-space: pre-wrap,
  // so the browser inserts a real "\n" that serializes, stores and re-renders as-is). Adding a
  // note used to live here; it's still on the context menu, the slash menu and the palette.
  if (e.key === 'Enter' && e.shiftKey && !mod) {
    e.preventDefault();
    if (isNote) { focusItem(id, field === 'zoom-note' ? 'title' : 'text', 'end'); return; }
    if (isTitle) return;   // page titles stay single-line
    document.execCommand('insertLineBreak');
    scheduleCommit(el);
    return;
  }
  if (e.key === 'Enter' && mod && !e.shiftKey) {
    e.preventDefault();
    opToggleDone(id);
    return;
  }

  /* ----- Tab ----- */
  if (e.key === 'Tab' && !e.shiftKey && window.dateSuggestActive?.()) {
    // typed a date phrase ("today", "next thu", "oct 7") — Tab turns it into a pill
    e.preventDefault();
    if (window.applyDateSuggest()) return;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    if (isTitle || field === 'zoom-note') return;
    const focus = { id, field, offset: caretOffsetIn(el) ?? 0, host: mirrorHostOf(el) };
    if (e.shiftKey) opOutdent(id, focus);
    else opIndent(id, focus);
    return;
  }

  /* ----- delete / merge ----- */
  if (e.key === 'Backspace' && !mod && !e.altKey) {
    const sel = getSelection();
    const collapsed = sel.rangeCount && sel.getRangeAt(0).collapsed;
    if (isNote && collapsed && !textLen(el)) {
      e.preventDefault();
      opRemoveNote(field === 'zoom-note' ? state.zoom : id);
      return;
    }
    if (!isNote && !isTitle && collapsed && caretOffsetIn(el) === 0) {
      const n = N(id);
      if (n.format && !plainOf(n.text).length && !hasKids(id)) {
        // backspace on an empty formatted item resets it to a plain bullet first
        e.preventDefault();
        opSetFormat(id, 'bullet');
        return;
      }
      if (hasKids(id) && plainOf(n.text).length > 0) return;
      e.preventDefault();
      opMergeBack(ctx);
      return;
    }
    return;
  }
  if (e.key === 'Delete' && !mod && !e.altKey && !isNote && !isTitle) {
    const sel = getSelection();
    const collapsed = sel.rangeCount && sel.getRangeAt(0).collapsed;
    if (collapsed && caretOffsetIn(el) === textLen(el)) {
      e.preventDefault();
      opMergeForward(ctx);
      return;
    }
    return;
  }
  if (mod && e.shiftKey && (e.key === 'Backspace' || e.key === 'Delete')) {
    e.preventDefault();
    if (!isTitle && field !== 'zoom-note') opDelete(id);
    else if (state.zoom !== HOME) { const z = state.zoom; zoomTo(parentOf(z) || HOME); setTimeout(() => opDelete(z), 50); }
    return;
  }

  /* ----- duplicate / mirror / copy link ----- */
  if ((mod && !e.shiftKey && (e.key === 'd' || e.key === 'D') && !isTitle && field !== 'zoom-note') ||
      (e.altKey && e.shiftKey && (e.key === 'd' || e.key === 'D') && !isTitle)) {
    e.preventDefault();
    opDuplicate(id);
    return;
  }
  if (e.altKey && e.shiftKey && (e.key === 'm' || e.key === 'M') && !isTitle && !isNote) {
    e.preventDefault();
    opMirror(id);
    return;
  }
  if (e.altKey && mod && (e.key === 'm' || e.key === 'M') && !isTitle && !isNote && !state.readOnly) {
    e.preventDefault();
    openNodePicker('Move to…', t => moveItemTo(id, t), subtreeOf(id));
    return;
  }
  if (e.altKey && e.shiftKey && (e.key === 'l' || e.key === 'L')) {
    e.preventDefault();
    navigator.clipboard?.writeText(location.origin + location.pathname + '#/n/' + id);
    showToast('Link copied');
    return;
  }

  /* ----- move item ----- */
  if ((mod || e.altKey) && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !isTitle && field !== 'zoom-note') {
    e.preventDefault();
    const focus = { id, field, offset: caretOffsetIn(el) ?? 0, host: mirrorHostOf(el) };
    opMoveVert(id, e.key === 'ArrowDown' ? 1 : -1, focus);
    return;
  }
  if (e.altKey && e.shiftKey && (e.key === '9' || e.key === '0') && !isTitle) {
    e.preventDefault();
    const focus = { id, field, offset: caretOffsetIn(el) ?? 0, host: mirrorHostOf(el) };
    opMoveVert(id, e.key === '0' ? 1 : -1, focus);
    return;
  }

  /* ----- indent aliases ----- */
  if (e.altKey && e.shiftKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !isTitle && field !== 'zoom-note') {
    e.preventDefault();
    const focus = { id, field, offset: caretOffsetIn(el) ?? 0, host: mirrorHostOf(el) };
    if (e.key === 'ArrowRight') opIndent(id, focus);
    else opOutdent(id, focus);
    return;
  }

  /* ----- collapse / expand ----- */
  if (mod && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !isTitle) {
    e.preventDefault();
    opToggleCollapse(id, e.key === 'ArrowUp');
    return;
  }

  /* ----- zoom ----- */
  if ((e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowDown')) || (mod && e.key === ']') || (e.altKey && e.key === '.')) {
    e.preventDefault();
    if (!isTitle) zoomTo(isMirror(id) ? (mirrorTarget(id) || id) : id);
    return;
  }
  if ((e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowUp')) || (mod && e.key === '[') || (e.altKey && e.key === ',')) {
    e.preventDefault();
    if (state.zoom !== HOME) zoomTo(parentOf(state.zoom) || HOME);
    return;
  }

  /* ----- select whole item (and surface its menu, like Workflowy) ----- */
  if (mod && (e.key === 'a' || e.key === 'A') && !isTitle && !isNote) {
    const sel = getSelection();
    const allSelected = sel.rangeCount &&
      sel.toString().replace(/ /g, ' ') === (el.textContent || '').replace(/ /g, ' ') &&
      textLen(el) > 0;
    if (allSelected || textLen(el) === 0) {
      e.preventDefault();
      selEnter(id);
      // open the item menu for quick action; any further selection move dismisses it
      const it = elById.get(id);
      window.showItemMenu?.(it?.querySelector(':scope > .row .bullet') || it?.querySelector(':scope > .row .content') || document.body, id);
    }
    return;
  }

  /* ----- escape ----- */
  if (e.key === 'Escape') {
    e.preventDefault();
    if (window.dateSuggestActive?.()) { window.clearDateSuggest(); return; }
    if (isNote) { focusItem(id, field === 'zoom-note' ? 'title' : 'text', 'end'); return; }
    if (searchActive()) {
      // clearing search shouldn't lose your place
      const here = { id, field, offset: caretOffsetIn(el) ?? 0 };
      setSearch('');
      if (doc.nodes[here.id]) restoreFocus(here);
      return;
    }
    el.blur();
    return;
  }

  /* ----- shift+vertical at the text edge → escalate to item selection ----- */
  if (e.shiftKey && !mod && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !isTitle && !isNote) {
    const off = selFocusOffsetIn(el);
    const atEdge = e.key === 'ArrowDown' ? off === textLen(el) : off === 0;
    if (off !== null && atEdge) {
      e.preventDefault();
      selEnter(id);
    }
    return; // not at the edge: native selection keeps extending inside the bullet
  }

  /* ----- vertical navigation ----- */
  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !mod && !e.altKey && !e.shiftKey) {
    const info = caretLineInfo(el);
    const up = e.key === 'ArrowUp';
    if ((up && info.first) || (!up && info.last)) {
      const list = navTargets();
      const i = list.indexOf(el);
      const target = list[i + (up ? -1 : 1)];
      if (target) {
        e.preventDefault();
        const x = navGoalX ?? info.x;
        navGoalX = x;
        focusNavTarget(target, up ? 'last' : 'first', x);
      } else if (!up && (isTitle || field === 'zoom-note') && !state.readOnly && !kidsOf(state.zoom).length) {
        // ArrowDown off the header of an empty page starts the first bullet
        e.preventDefault();
        opNewAt(state.zoom, 0);
      }
    }
    return;
  }

  /* ----- horizontal hop (in a board: to the neighbouring column) ----- */
  if (e.key === 'ArrowLeft' && !mod && !e.altKey && !e.shiftKey) {
    const sel = getSelection();
    if (sel.rangeCount && sel.getRangeAt(0).collapsed && caretOffsetIn(el) === 0) {
      const hop = boardHopTarget(el, -1);
      if (hop) {
        e.preventDefault();
        if (hop.classList.contains('col-collapsed')) { focusNavTarget(hop, 'first', 0); return; }
        setCaretOffset(hop, 'end');
        hop.scrollIntoView({ block: 'nearest' });
        return;
      }
      const list = editables();
      const target = list[list.indexOf(el) - 1];
      if (target) { e.preventDefault(); setCaretOffset(target, 'end'); }
    }
    return;
  }
  if (e.key === 'ArrowRight' && !mod && !e.altKey && !e.shiftKey) {
    const sel = getSelection();
    if (sel.rangeCount && sel.getRangeAt(0).collapsed && caretOffsetIn(el) === textLen(el)) {
      const hop = boardHopTarget(el, 1);
      if (hop) {
        e.preventDefault();
        if (hop.classList.contains('col-collapsed')) { focusNavTarget(hop, 'first', 0); return; }
        setCaretOffset(hop, 0);
        hop.scrollIntoView({ block: 'nearest' });
        return;
      }
      const list = editables();
      const target = list[list.indexOf(el) + 1];
      if (target) { e.preventDefault(); setCaretOffset(target, 0); }
    }
    return;
  }

  /* ----- slash command ----- */
  if (e.key === '/' && !mod && !e.altKey && !isNote && fmt !== 'codeblock') {
    const sel = getSelection();
    if (sel.rangeCount && sel.getRangeAt(0).collapsed) {
      const off = caretOffsetIn(el) ?? 0;
      const before = (el.textContent || '').slice(0, off);
      if (off === 0 || /[\s ]$/.test(before)) {
        window.slashWillOpen?.(ctx, off);
      }
    }
    return;
  }
}

/* ---------------- 16. editing events ---------------- */

shellEl.addEventListener('beforeinput', e => {
  const ctx = editableCtx(e.target);
  if (!ctx) return;
  if (state.readOnly) { e.preventDefault(); return; }
  redoStack.length = 0;
  const key = ctx.id + ':' + ctx.field;
  const now = Date.now();
  if (key !== burst.key || now - burst.at > 800) snapshot();
  burst = { key, at: now };

  // rhizome: auto-close brackets ([ → [], (( → (())) and type over the close
  if (e.inputType === 'insertText' && fmtOf(ctx.id) !== 'codeblock') {
    const sel = getSelection();
    if (!sel.rangeCount) return;
    const CLOSE = { '[': ']', '(': ')' };
    // a bracket typed over a SELECTION wraps it instead of replacing it — the selection
    // stays on the text, so typing [[ around it builds [[text]] (a link on blur), (( a block ref
    if (!sel.getRangeAt(0).collapsed && CLOSE[e.data]
        && ctx.el.contains(sel.anchorNode) && ctx.el.contains(sel.focusNode)) {
      e.preventDefault();
      const rng = sel.getRangeAt(0);
      // is this bracket COMPLETING a pair around the selection ([txt] → [[txt]])?
      const chBefore = rng.startContainer.nodeType === 3 ? rng.startContainer.textContent[rng.startOffset - 1] : '';
      const chAfter = rng.endContainer.nodeType === 3 ? rng.endContainer.textContent[rng.endOffset] : '';
      const completesPair = chBefore === e.data && chAfter === CLOSE[e.data];
      const txt = sel.toString();
      document.execCommand('insertText', false, e.data + txt + CLOSE[e.data]);
      if (completesPair) {
        // pair done → park the caret at the text's end (inside the closes), so the
        // [[/(( autocomplete opens FILTERED by the wrapped text, like normal typing
        sel.modify('move', 'backward', 'character');
        scheduleCommit(ctx.el);
        window.editorInputHook?.(ctx);
        // …but the wrapped text IS the query already — the list only offers alternatives.
        // Mark the pop passive so Enter/Tab/arrows mean "done here" (step past the closing
        // brackets and let the editor have the key) instead of being swallowed by the list:
        // otherwise the caret can never leave the line and the [[link]] stays raw source.
        window.markCaretPopPassive?.();
      } else {
        // first bracket → keep the text selected so the next one nests around it
        sel.modify('move', 'backward', 'character');
        for (let i = 0; i < txt.length; i++) sel.modify('extend', 'backward', 'character');
        scheduleCommit(ctx.el);
      }
      return;
    }
    if (!sel.getRangeAt(0).collapsed) return;
    if (CLOSE[e.data]) {
      e.preventDefault();
      const r = sel.getRangeAt(0);
      const t = document.createTextNode(e.data + CLOSE[e.data]);
      r.insertNode(t);
      const caret = document.createRange();
      caret.setStart(t, 1); caret.collapse(true);
      sel.removeAllRanges(); sel.addRange(caret);
      ctx.el.normalize();
      scheduleCommit(ctx.el);
      window.editorInputHook?.(ctx);
    } else if ((e.data === ']' || e.data === ')') && (ctx.el.textContent || '')[caretOffsetIn(ctx.el)] === e.data) {
      e.preventDefault(); // step over the auto-inserted close instead of doubling it
      sel.modify('move', 'forward', 'character');
      window.editorInputHook?.(ctx);
    }
  }
});

shellEl.addEventListener('input', e => {
  const ctx = editableCtx(e.target);
  if (!ctx) return;
  if (ctx.el.innerHTML === '<br>') ctx.el.innerHTML = '';
  scheduleCommit(ctx.el);
  window.editorInputHook?.(ctx);
});

shellEl.addEventListener('compositionstart', () => { composing = true; });
shellEl.addEventListener('compositionend', e => {
  composing = false;
  const ctx = editableCtx(e.target);
  if (ctx) scheduleCommit(ctx.el);
});

shellEl.addEventListener('focusout', e => {
  const ctx = editableCtx(e.target);
  if (!ctx) return;
  // the live DOM's leading block marker, read BEFORE commitActiveText — the commit's
  // syncMirrorRows repaints this (no longer active) element to display HTML, marker gone
  const preBlockMark = ctx.field === 'text'
    ? (((ctx.el.textContent || '').match(/^(#{1,3}|>) /) || [])[1] || null)
    : null;
  window.clearDateSuggest?.();
  // A commit that ran with the caret still inside kept the browser's trailing line-break
  // placeholder ("…\n\n" for one Shift+Enter at the end). Drop it now that the caret is gone —
  // and ONLY it: re-serializing the element wholesale would resurrect stale text, because a
  // programmatic re-render (opSplit and friends) fires focusout too, on a DOM that has already
  // moved on.
  if (!pendingCommit && ctx.field === 'text' && ctx.el.isConnected) {
    const cn = N(contentIdOf(ctx.id));
    if (cn && /\n\n$/.test(cn.text || '') && /\n\n$/.test(ctx.el.textContent || '')) {
      recOld(cn.id);
      cn.text = cn.text.replace(/\n\n$/, '\n');
      touch(cn.id);
      markDirty();
      if (!undoTxn) uncommittedNodeEdit = true;
      syncMirrorRows(cn.id);
    }
  }
  commitActiveText();
  // rhizome: a page can't be renamed onto an existing page/day title — revert if it collides.
  // Only when this visit actually changed the title: two pages may already share a name (created
  // e.g. on two devices at once), and merely putting the caret in such a heading is not a rename —
  // without the guard it reverted onto itself and toasted on every focus.
  if (ctx.field === 'title' && titleBeforeEdit != null) {
    const before = titleBeforeEdit;
    titleBeforeEdit = null;
    const node = N(contentIdOf(ctx.id));
    const target = node && node.text !== before ? window.pageCollisionTarget?.(node.id) : null;
    // a journal day is calendar structure — it never merges away (its rename is reverted below)
    if (target && !SHARE_TOKEN && !node.cal && confirm(`“${plainOf(N(target).text).trim()}” already exists. Merge this page into it?\n\nIts bullets move to the end of that page and every link to this page points there.`)) {
      snapshot();
      window.mergePageInto(node.id, target);
      markDirty();
      zoomTo(target);
      showToast('Pages merged');
      return;
    }
    if (target) {
      recOld(node.id);
      node.text = before;
      touch(node.id);
      markDirty();
      renderZoomHead();
      updateDocTitle();
      showToast('A page with that title already exists — rename reverted');
      return;
    }
  }
  // rhizome: leaving a line renders its block refs back to the live target text
  if (ctx.field === 'text' && doc.nodes[ctx.id] && document.activeElement !== ctx.el) {
    const cid = contentIdOf(ctx.id);
    // resolve any raw markdown left in the stored text (idempotent on already-HTML content) — heals
    // bullets that were saved as literal source and would otherwise render as **foo** until re-edited
    if (N(cid).format !== 'codeblock') {
      let resolved = resolveEditSource(N(cid).text);
      // Block-marker round-trip. What the user LEFT IN THE LINE decides the format — the
      // editing DOM still shows the revealed marker here (before the display swap below).
      // The stored text only carries a marker when a mid-edit commit ran; strip it either way.
      const live = ctx.el.isConnected;   // re-renders fire focusout on detached elements
      const domWant = live && preBlockMark ? { '#': 'h1', '##': 'h2', '###': 'h3', '>': 'quote' }[preBlockMark] : null;
      const storedM = resolved.match(/^(#{1,3}|&gt;) /);
      if (storedM) resolved = resolved.slice(storedM[0].length);
      const wasRevealed = live && ctx.el.dataset.blockMark === '1';
      delete ctx.el.dataset.blockMark;
      if ((domWant || wasRevealed) && domWant !== (N(cid).format || null)) {
        recOld(cid);
        if (domWant) N(cid).format = domWant; else delete N(cid).format;
        markDirty();
        if (!undoTxn) uncommittedNodeEdit = true;   // no open txn → force a PUT
        for (const it of treeEl.querySelectorAll(`.item[data-id="${cid}"], .item[data-mirror="${cid}"]`)) {
          it.classList.remove('fmt-h1', 'fmt-h2', 'fmt-h3', 'fmt-quote');
          if (N(cid).format) it.classList.add('fmt-' + N(cid).format);
        }
      }
      if (resolved !== N(cid).text) { recOld(cid); N(cid).text = resolved; touch(cid); markDirty(); syncMirrorRows(cid); }
    }
    const display = displayHtml(N(cid));
    if (ctx.el.innerHTML !== display) ctx.el.innerHTML = display;
    // A link you edited away may have been the only thing keeping its page alive. Checked
    // here, on the way out, not per keystroke: mid-edit the link is briefly gone with every
    // backspace, and collecting the page then would delete it under a half-typed word.
    if (linksBeforeEdit && linksBeforeEdit.size) {
      const after = linkIdsIn(N(cid).text);
      const dropped = [...linksBeforeEdit].filter(id => !after.has(id) && window.pageIsEmptyOrphan?.(id));
      if (dropped.length) window.trashPages(dropped);
    }
  }
  linksBeforeEdit = null;
  if ((ctx.field === 'note' || ctx.field === 'zoom-note') && doc.nodes[ctx.id]) {
    const n = N(contentIdOf(ctx.id)); // a mirror's note lives on the target
    if (n.note === '' && document.activeElement !== ctx.el) {
      n.note = null;
      markDirty();
      if (ctx.field === 'zoom-note') { zoomNoteEl.hidden = true; }
      else { // the note may render under several instances — clear them all
        for (const it of treeEl.querySelectorAll(`.item[data-id="${n.id}"], .item[data-mirror="${n.id}"]`)) {
          it.querySelector(':scope > .note')?.remove();
        }
      }
    }
  }
});

treeEl.addEventListener('dragstart', e => e.preventDefault());

/* ---------------- 17. clicks ---------------- */

// Activate a tapped link / #tag / attribute / date. Shared by the click handler (desktop) and the
// pointerup handler below: iOS Safari does not emit a `click` for an <a>/element inside a
// contenteditable, so on touch we drive the same navigation from pointerup instead. Returns true
// when the tap was consumed (so the caller preventDefaults and stops).
function activateTarget(target) {
  const attrKey = target.closest?.('.attr-key');
  if (attrKey) { openTag(attrKey.dataset.attr); return true; }
  const tag = target.closest?.('.tag');
  if (tag) { openTag(tag.dataset.tag); return true; }
  const dateEl = target.closest?.('time[datetime]');
  if (dateEl && !target.closest('a')) { setSearch('on:' + dateEl.getAttribute('datetime').slice(0, 10)); return true; }
  const link = target.closest?.('a[href]');
  if (link && !link.classList.contains('bullet') && !link.classList.contains('att-chip')) {
    const href = link.getAttribute('href');
    const m = href.match(/#\/n\/([A-Za-z0-9]+)/);
    if (m && doc.nodes[m[1]]?.orphanRef) { showToast('Not part of this share'); return true; }
    if (m && doc.nodes[m[1]]) zoomTo(m[1]);
    else window.open(href, '_blank', 'noopener');
    return true;
  }
  return false;
}

// set by the touch pointerup handler so the synthetic click that may follow (Android) is ignored
let suppressActivationClick = 0;

// clicks inside a right-sidebar pane: activate #tags / dates / links the same way the main tree
// does (shift-click is intercepted elsewhere to open a target in the sidebar). Plain clicks fall
// through to contenteditable for caret placement.
shellEl.addEventListener('click', e => {
  if (e.shiftKey || !e.target.closest('#right-sidebar')) return;
  if (activateTarget(e.target)) e.preventDefault();
});

// Mouse multi-select. Two ways, no modifier needed:
//  • DRAG across bullets — pressing on a bullet's text and dragging up/down over other bullets
//    selects the range (across indentation levels). Dragging WITHIN one bullet still selects text.
//  • Shift+click — click a bullet, then Shift+click another to select the range between them.
// We track the anchor ourselves (not document.activeElement, which may have moved by click time).
let mouseAnchor = null;
let dragSel = null;   // { startId } while a press-and-drag block selection is in progress
let blockSelectAt = 0;   // timestamp of the last drag-select, so the trailing click doesn't clear it
treeEl.addEventListener('mousedown', e => {
  if (e.button !== 0) return;
  const item = e.target.closest('.item[data-id]');
  if (!item || !treeEl.contains(item)) return;
  const id = item.dataset.id;
  if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    selShiftClick(id, state.sel?.anchor || mouseAnchor || id);
    return;
  }
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  mouseAnchor = id;
  // arm a drag-select from the TEXT area only (the bullet dot / gutter drag to reorder instead)
  if (e.target.closest('.content')) dragSel = { startId: id };
}, true);

document.addEventListener('mousemove', e => {
  if (!dragSel || (e.buttons & 1) === 0) return;
  const item = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.item[data-id]');
  if (!item || !treeEl.contains(item)) return;
  const id = item.dataset.id;
  // still hovering the start bullet and no block selection yet → leave it to normal text selection
  if (id === dragSel.startId && !dragSel.active) return;
  e.preventDefault();
  dragSel.active = true;
  document.activeElement?.blur?.();
  getSelection().removeAllRanges();
  document.body.classList.add('block-selecting');
  state.sel = { anchor: dragSel.startId, focus: id };
  selRender();
});

document.addEventListener('mouseup', () => {
  // a drag across bullets is followed by a click on the common ancestor (not a selected row) which
  // "clicked outside" logic would treat as a deselect — remember when we drag-selected so the two
  // click/mousedown deselect guards can ignore that immediate trailing event
  if (dragSel && dragSel.active) blockSelectAt = Date.now();
  document.body.classList.remove('block-selecting');
  dragSel = null;
});

treeEl.addEventListener('click', e => {
  if (suppressActivationClick && Date.now() < suppressActivationClick) { suppressActivationClick = 0; return; }
  if (state.sel && e.shiftKey) { e.preventDefault(); return; }   // the mousedown already range-selected
  if (activateTarget(e.target)) { e.preventDefault(); return; }
  const colTog = e.target.closest('[data-col-toggle]');
  if (colTog) {
    const col = colTog.dataset.colToggle;
    if (N(col)) { N(col).collapsed = !N(col).collapsed; touch(col); renderPage(); markDirty(); }
    return;
  }
  const addCard = e.target.closest('.board-add');
  if (addCard) {
    const col = addCard.dataset.addCard;
    N(col).collapsed = false;
    opNewAt(col, kidsOf(col).length);
    return;
  }
  const addCol = e.target.closest('.board-add-col');
  if (addCol) {
    const boardId = addCol.dataset.addCol;
    opNewAt(boardId, kidsOf(boardId).length);
    return;
  }
  const todoBox = e.target.closest('.todo-box');
  if (todoBox) {
    const id = todoBox.closest('.item').dataset.id;
    opToggleDone(id);
    return;
  }
  const commentChip = e.target.closest('.comment-chip');
  if (commentChip) {
    const id = commentChip.closest('.item').dataset.id;
    window.showComments?.(commentChip, id);
    return;
  }
  const toggle = e.target.closest('.toggle');
  if (toggle) {
    const id = toggle.closest('.item').dataset.id;
    opToggleCollapse(id);
    return;
  }
  const menuBtn = e.target.closest('.itemmenu-btn');
  if (menuBtn) {
    const id = menuBtn.closest('.item').dataset.id;
    window.showItemMenu?.(menuBtn, id);
    return;
  }
  // live mirror rows are editable — clicking places the caret like any row; only a
  // BROKEN mirror's text (not editable) keeps click-through behavior, which is a no-op
  if (state.sel && !e.target.closest('.item.selected') && Date.now() - blockSelectAt > 250) selClear();
});

zoomHeadEl.addEventListener('click', e => {
  const attrKey = e.target.closest('.attr-key');
  if (attrKey) { e.preventDefault(); openTag(attrKey.dataset.attr); return; }
  const tag = e.target.closest('.tag');
  if (tag) { e.preventDefault(); openTag(tag.dataset.tag); }
});

emptyHintEl.addEventListener('click', () => {
  if (!kidsOf(state.zoom).length && !state.readOnly) {
    opNewAt(state.zoom, 0);
  }
});

pageEl.addEventListener('click', e => {
  if (e.target !== pageEl || state.readOnly) return;
  const container = window.newItemTarget?.() ?? state.zoom; // rhizome: daily view targets today
  if (!container) return;
  const kids = kidsOf(container);
  if (!kids.length) { opNewAt(container, 0); return; }
  const last = editables().filter(x => x.classList.contains('content')).pop();
  if (last) {
    const c = editableCtx(last);
    if (c && !plainOf(N(c.id).text).length) { setCaretOffset(last, 'end'); return; }
  }
  opNewAt(container, kids.length);
});

document.addEventListener('mousedown', e => {
  if (state.sel && !e.target.closest('.item.selected') && !e.target.closest('.popover') && Date.now() - blockSelectAt > 250) selClear();
});

/* ---------------- 18. paste ---------------- */

shellEl.addEventListener('paste', e => {
  const ctx = editableCtx(e.target);
  if (!ctx || state.readOnly) return;

  // pasted images / files become attachments
  const files = [...(e.clipboardData.files || [])];
  if (files.length && ctx.field === 'text') {
    e.preventDefault();
    window.uploadAttachments?.(ctx.id, files);
    return;
  }

  const text = (e.clipboardData.getData('text/plain') || '').replace(/\r/g, '');
  if (!text) { e.preventDefault(); return; }
  if (!text.includes('\n') || ctx.field === 'note' || ctx.field === 'zoom-note' ||
      (ctx.field === 'text' && fmtOf(ctx.id) === 'codeblock')) {
    e.preventDefault();
    const keepNewlines = ctx.field === 'note' || ctx.field === 'zoom-note' || (ctx.field === 'text' && fmtOf(ctx.id) === 'codeblock');
    document.execCommand('insertText', false, keepNewlines ? text : text.replace(/\n+/g, ' '));
    scheduleCommit(ctx.el);
    return;
  }
  e.preventDefault();
  const forest = parseIndentedText(text);
  if (!forest.length) return;
  commitActiveText();
  snapshot();
  insertForest(ctx, forest);
});

function parseIndentedText(text) {
  const lines = text.split('\n').filter(l => l.trim().length);
  if (!lines.length) return [];
  const md = settings.markdownPaste !== false;
  const items = lines.map(line => {
    const m = line.match(/^[\t ]*/)[0];
    const depth = [...m].reduce((d, ch) => d + (ch === '\t' ? 2 : 1), 0);
    let body = line.trim();
    const spec = { depth, children: [] };
    if (md) {
      // detect markdown block markers
      let mm;
      if ((mm = body.match(/^(#{1,3})\s+(.*)$/))) { spec.format = 'h' + mm[1].length; body = mm[2]; }
      else if ((mm = body.match(/^([-*])\s+\[([ xX])\]\s+(.*)$/))) { spec.format = 'todo'; spec.done = mm[2].toLowerCase() === 'x'; body = mm[3]; }
      else if ((mm = body.match(/^>\s+(.*)$/))) { spec.format = 'quote'; body = mm[1]; }
      else if (/^([-*_]){3,}$/.test(body)) { spec.format = 'divider'; body = ''; }
      else body = body.replace(/^([-*•]|\d+[.)])\s+/, '');
    } else {
      body = body.replace(/^([-*•]|\d+[.)])\s+/, '');
    }
    spec.text = md ? mdInline(body) : escHtml(body);
    return spec;
  });
  const levels = [...new Set(items.map(i => i.depth))].sort((a, b) => a - b);
  for (const it of items) it.depth = levels.indexOf(it.depth);
  const rootList = [];
  const stack = [];
  for (const it of items) {
    while (stack.length && stack[stack.length - 1].depth >= it.depth) stack.pop();
    if (!stack.length) rootList.push(it);
    else stack[stack.length - 1].children.push(it);
    stack.push(it);
  }
  return rootList;
}

function specOpts(spec) {
  const o = {};
  if (spec.format) o.format = spec.format;
  if (spec.done) o.done = true;
  return o;
}

// the one place a parsed forest (paste, import, capture, AI) becomes real nodes —
// goes through specOpts so format/done survive
function materializeForest(forest, parent, index = kidsOf(parent).length) {
  const make = (spec, p, i) => {
    const id = makeNode(spec.text, specOpts(spec));
    insertAt(p, i, id);
    spec.children.forEach((c, j) => make(c, id, j));
    return id;
  };
  let last = null;
  forest.forEach((spec, i) => { last = make(spec, parent, index + i); });
  return last;
}

function insertForest(ctx, forest) {
  let lastId = null;
  if (ctx.field === 'title') {
    lastId = materializeForest(forest, state.zoom, 0);
  } else {
    const id = ctx.id;
    const n = N(id);
    const p = parentOf(id);
    // a mirror row's OWN text is empty but it displays its target's — never treat it as
    // a disposable empty bullet (pasting would silently delete the instance)
    if (!plainOf(n.text).length && !hasKids(id) && !isMirror(id)) {
      const at = kidsOf(p).indexOf(id);
      deleteSubtree(id);
      lastId = materializeForest(forest, p, at);
    } else {
      lastId = materializeForest(forest, p, kidsOf(p).indexOf(id) + 1);
    }
  }
  renderPage();
  if (lastId) focusItem(lastId, 'text', 'end');
  markDirty();
}

/* ---------------- 19. drag & drop ---------------- */

let drag = null;

// Internal links ([[page]], #tag, ((ref))) reveal to markdown source on focus (reveal-on-focus),
// which detaches the <a> before the click can navigate. Block the focus on pointerdown so the
// anchor survives and the click handler follows it. Capture phase, on #page so it also covers the
// hover-preview panel (which lives outside #tree). Left-button only; bullets keep their drag.
pageEl.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  const a = e.target.closest?.('a[href]');
  if (a && !a.classList.contains('bullet') && !a.classList.contains('att-chip')) e.preventDefault();
  // attribute keys (a <span>, not an anchor) reveal to "Key::" on focus the same way —
  // keep the span alive so the click can open the attribute's references
  if (e.target.closest?.('.attr-key')) e.preventDefault();
}, true);

// iOS Safari doesn't fire `click` on links/tags inside a contenteditable — it just places the caret.
// So on touch/pen, activate the tapped link/tag/date from pointerup instead (mouse keeps using click).
// A tap only: if the finger moved (a scroll or text selection), leave it to place the caret.
let touchLinkStart = null;
pageEl.addEventListener('pointerdown', e => {
  touchLinkStart = e.pointerType === 'mouse' ? null : { x: e.clientX, y: e.clientY };
}, true);
pageEl.addEventListener('pointerup', e => {
  if (e.pointerType === 'mouse') return;
  const start = touchLinkStart; touchLinkStart = null;
  if (!start) return;
  if (Math.abs(e.clientX - start.x) > 10 || Math.abs(e.clientY - start.y) > 10) return; // moved → not a tap
  if (!e.target.closest?.('.attr-key, .tag, time[datetime], a[href]')) return;          // plain text → caret
  if (activateTarget(e.target)) { e.preventDefault(); suppressActivationClick = Date.now() + 700; }
}, true);

treeEl.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  const bullet = e.target.closest('.bullet');
  // in a board, the whole card / column header is a drag handle — natural kanban dragging.
  // (no pointer capture for these, so a plain click still places the text caret)
  const boardRow = (!bullet && e.target.closest('.board') &&
    !e.target.closest('.board-add, .col-toggle, .col-collapsed, .todo-box, .itemmenu-btn, .toggle, a, button'))
    ? e.target.closest('.board-col .item > .row') : null;
  const handle = bullet || boardRow;
  if (!handle) return;
  const item = handle.closest('.item');
  if (!item) return;
  const id = item.dataset.id;
  const isTouch = e.pointerType === 'touch';
  drag = {
    id, started: false, allowed: !isTouch && !state.readOnly,
    startX: e.clientX, startY: e.clientY,
    pointerId: e.pointerId, ghost: null, target: null, fromBody: !bullet,
  };
  if (isTouch && !state.readOnly) {
    drag.holdTimer = setTimeout(() => { if (drag) drag.allowed = true; }, 350);
  }
  if (bullet) { try { bullet.setPointerCapture(e.pointerId); } catch { /* synthetic events */ } }
});

document.addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
  if (!drag.started) {
    if (!drag.allowed) {
      if (Math.hypot(dx, dy) > 8) { clearTimeout(drag.holdTimer); drag = null; }
      return;
    }
    if (Math.hypot(dx, dy) < 5) return;
    startDrag(e);
  }
  if (!drag.started) return;
  e.preventDefault();
  drag.ghost.style.left = e.clientX + 'px';
  drag.ghost.style.top = e.clientY + 'px';
  updateDropTarget(e.clientX, e.clientY);
  autoScroll(e.clientY);
});

document.addEventListener('pointerup', () => {
  if (!drag) return;
  clearTimeout(drag.holdTimer);
  if (!drag.started) {
    const { id, fromBody } = drag;
    drag = null;
    // a tap on the dot zooms; a tap on a card body just edits (caret already placed)
    if (!fromBody) zoomTo(isMirror(id) ? (mirrorTarget(id) || id) : id);
    return;
  }
  finishDrag();
});

document.addEventListener('pointercancel', () => { if (drag) cancelDrag(); });

function startDrag(e) {
  commitActiveText();
  if (drag.fromBody) { document.activeElement?.blur?.(); getSelection().removeAllRanges(); } // stop text selection mid-drag
  drag.started = true;
  document.body.classList.add('dragging-item');
  const item = elById.get(drag.id);
  item?.classList.add('dragging');
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  const count = countDescendants(drag.id);
  ghost.textContent = plainOf(N(contentIdOf(drag.id)).text).trim() || 'Untitled';
  if (count) {
    const c = document.createElement('span');
    c.className = 'ghost-count';
    c.textContent = `+${count}`;
    ghost.append(c);
  }
  document.body.append(ghost);
  ghost.style.left = e.clientX + 'px';
  ghost.style.top = e.clientY + 'px';
  drag.ghost = ghost;
}

function rowsForDrop() {
  const dragged = elById.get(drag.id);
  return $$('.row', treeEl).filter(r => !dragged || !dragged.contains(r));
}

function contentLeftOf(id) {
  const el = elById.get(id)?.querySelector(':scope > .row .content');
  return el ? el.getBoundingClientRect().left : treeEl.getBoundingClientRect().left;
}

// board columns flow horizontally, so the generic top-to-bottom row scan
// picks the wrong column — resolve board drops against the hovered column.
function boardDropTarget(x, y) {
  const stack = document.elementsFromPoint(x, y);
  let colEl = stack.find(el => el.classList?.contains('board-col'));
  if (!colEl) {
    // over the board but between/below columns: snap to the nearest column
    const boardEl = stack.find(el => el.classList?.contains('board'));
    if (!boardEl) return null;
    let bestDist = Infinity;
    for (const c of boardEl.querySelectorAll(':scope > .board-col')) {
      const r = c.getBoundingClientRect();
      const dist = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      if (dist < bestDist) { bestDist = dist; colEl = c; }
    }
    if (!colEl) return null;
  }
  const colItem = colEl.querySelector(':scope > .item');
  const colId = colItem?.dataset.id;
  if (!colId || colId === drag.id || isAncestor(drag.id, colId)) return null;
  const boardId = parentOf(colId);
  const colRect = colEl.getBoundingClientRect();

  // dragging a column itself → reorder columns within the board
  if (parentOf(drag.id) === boardId) {
    const sibs = kidsOf(boardId);
    let index = sibs.indexOf(colId);
    if (x > colRect.left + colRect.width / 2) index++;
    return { parent: boardId, index, top: colRect.top - 4, left: colRect.left, width: colRect.width };
  }

  const dragged = elById.get(drag.id);
  const cardRows = [...colEl.querySelectorAll(':scope > .item > .children-anim > .children > .item > .row')]
    .filter(r => !dragged || !dragged.contains(r));
  let index = kidsOf(colId).length;
  let top = null;
  for (const r of cardRows) {
    const rc = r.getBoundingClientRect();
    if (y < rc.top + rc.height / 2) {
      index = kidsOf(colId).indexOf(r.closest('.item').dataset.id);
      top = rc.top - 4;
      break;
    }
  }
  if (top === null) {
    top = cardRows.length
      ? cardRows[cardRows.length - 1].getBoundingClientRect().bottom + 4
      : colItem.querySelector(':scope > .row').getBoundingClientRect().bottom + 4;
  }
  return { parent: colId, index, top, left: colRect.left + 8, width: colRect.width - 16 };
}

function updateDropTarget(x, y) {
  const boardTarget = boardDropTarget(x, y);
  if (boardTarget) {
    drag.target = boardTarget;
    dropIndicatorEl.hidden = false;
    dropIndicatorEl.style.top = (boardTarget.top - 1) + 'px';
    dropIndicatorEl.style.left = boardTarget.left + 'px';
    dropIndicatorEl.style.width = boardTarget.width + 'px';
    return;
  }
  // outside a board, ignore rows that live inside one
  const rows = rowsForDrop().filter(r => !r.closest('.board'));
  const treeRect = treeEl.getBoundingClientRect();
  let target = null;

  if (!rows.length) {
    target = { parent: state.zoom, index: 0, top: treeRect.top + 4, left: treeRect.left };
  } else {
    let row = rows.find(r => { const rc = r.getBoundingClientRect(); return y < rc.bottom; }) || rows[rows.length - 1];
    const rc = row.getBoundingClientRect();
    const id = row.closest('.item').dataset.id;
    if (y < rc.top + rc.height / 2) {
      const p = parentOf(id) ?? state.zoom;
      target = { parent: p, index: kidsOf(p).indexOf(id), top: rc.top, left: contentLeftOf(id) - 14 };
    } else {
      const itemEl2 = elById.get(id);
      const expandedKids = itemEl2?.querySelector(':scope > .children-anim');
      const cp = contentIdOf(id); // dropping into a mirror drops into the shared subtree
      if (expandedKids && isExpandedInView(id) && hasKids(cp)) {
        target = { parent: cp, index: 0, top: rc.bottom, left: contentLeftOf(id) + 12 };
      } else if (x > contentLeftOf(id) + 16 && (!isMirror(id) || cp !== id)) {
        target = { parent: cp, index: kidsOf(cp).length, top: rc.bottom, left: contentLeftOf(id) + 12 };
      } else {
        let cur = id;
        while (true) {
          const p = parentOf(cur);
          if (!p || p === state.zoom || window.isDayBoundary?.(p)) break;
          const sibs = kidsOf(p);
          if (sibs.indexOf(cur) !== sibs.length - 1) break;
          if (x >= contentLeftOf(cur) - 6) break;
          cur = p;
        }
        const p = parentOf(cur) ?? state.zoom;
        target = { parent: p, index: kidsOf(p).indexOf(cur) + 1, top: rc.bottom, left: contentLeftOf(cur) - 14 };
      }
    }
  }

  if (target && (target.parent === drag.id || isAncestor(drag.id, target.parent))) target = null;

  drag.target = target;
  if (target) {
    dropIndicatorEl.hidden = false;
    dropIndicatorEl.style.top = (target.top - 1) + 'px';
    dropIndicatorEl.style.left = target.left + 'px';
    dropIndicatorEl.style.width = Math.max(60, treeEl.getBoundingClientRect().right - target.left) + 'px';
  } else {
    dropIndicatorEl.hidden = true;
  }
}

let scrollRAF = null;
function autoScroll(y) {
  const margin = 70;
  let dy = 0;
  if (y < margin) dy = -(margin - y) / 4;
  else if (y > innerHeight - margin) dy = (y - (innerHeight - margin)) / 4;
  if (dy && !scrollRAF) {
    const step = () => {
      scrollRAF = null;
      if (!drag || !drag.started) return;
      window.scrollBy(0, dy);
    };
    scrollRAF = requestAnimationFrame(step);
  }
}

function finishDrag() {
  const { id, target } = drag;
  cancelDrag();
  if (!target || state.readOnly) return;
  snapshot();
  N(target.parent).collapsed = false;
  moveNode(id, target.parent, target.index);
  renderPage();
  const el = elById.get(id);
  el?.classList.add('dropped');
  el?.scrollIntoView({ block: 'nearest' });
  markDirty();
}

function cancelDrag() {
  document.body.classList.remove('dragging-item');
  dropIndicatorEl.hidden = true;
  drag?.ghost?.remove();
  if (drag) elById.get(drag.id)?.classList.remove('dragging');
  drag = null;
}

/* ---------------- 20. popovers & toasts ---------------- */

let currentPopover = null;
let popoverAnchor = null;
let popoverOpts = null;
let popoverCloser = null; // the active outside-mousedown listener, cleared when the popover closes

function closeAllPopovers() {
  // drop the outside-mousedown listener too, or a closed popover's stale listener
  // fires on the NEXT popover and closes it before its click lands (nested menus)
  if (popoverCloser) { document.removeEventListener('mousedown', popoverCloser); popoverCloser = null; }
  currentPopover?.remove();
  currentPopover = null;
  popoverAnchor = null;
  popoverOpts = null;
  window.closeCaretPop?.();
}

// Place a popover so it is ALWAYS fully on-screen: prefer below the anchor,
// flip above if it fits better there, and when it fits neither side cap its
// height to the larger gap and let it scroll. Width is clamped horizontally.
function positionPopover(pop, anchor, opts = {}) {
  const margin = 8, gap = 6;
  pop.style.maxHeight = '';
  const ar = anchor.getBoundingClientRect();
  let pr = pop.getBoundingClientRect();
  const below = innerHeight - margin - (ar.bottom + gap);
  const above = (ar.top - gap) - margin;
  let placeAbove, maxH = innerHeight - 2 * margin;
  if (pr.height <= below) placeAbove = false;
  else if (pr.height <= above) placeAbove = true;
  else { placeAbove = above > below; maxH = Math.max(below, above); }
  pop.style.maxHeight = Math.max(120, maxH) + 'px';
  pr = pop.getBoundingClientRect();
  let top = placeAbove ? ar.top - gap - pr.height : ar.bottom + gap;
  top = clamp(top, margin, Math.max(margin, innerHeight - pr.height - margin));
  const left = clamp(opts.alignX ?? ar.left, margin, Math.max(margin, innerWidth - pr.width - margin));
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}

function openPopover(anchor, build, opts = {}) {
  closeAllPopovers();
  const pop = document.createElement('div');
  pop.className = 'popover' + (opts.className ? ' ' + opts.className : '');
  build(pop);
  document.body.append(pop);
  positionPopover(pop, anchor, opts);
  currentPopover = pop;
  popoverAnchor = anchor;
  popoverOpts = opts;
  setTimeout(() => {
    if (currentPopover !== pop) return; // superseded before the listener even armed
    popoverCloser = ev => { if (!pop.contains(ev.target)) closeAllPopovers(); };
    document.addEventListener('mousedown', popoverCloser);
  });
  return pop;
}

// keep an open popover on-screen as the viewport changes; close it if the
// page (not the popover's own content) scrolls out from under it
addEventListener('resize', () => {
  if (currentPopover && popoverAnchor && document.body.contains(popoverAnchor)) {
    positionPopover(currentPopover, popoverAnchor, popoverOpts || {});
  }
});
addEventListener('scroll', e => {
  if (currentPopover && e.target !== currentPopover && !currentPopover.contains(e.target)) closeAllPopovers();
}, true);

function menuItem(label, icon, fn, opts = {}) {
  const b = document.createElement('button');
  b.innerHTML = `<span class="ic">${icon}</span><span>${escHtml(label)}</span>${opts.hint ? `<span class="kbd-hint">${opts.hint}</span>` : ''}`;
  if (opts.danger) b.classList.add('danger');
  b.addEventListener('click', () => { if (!opts.keepOpen) closeAllPopovers(); fn(); });
  return b;
}

function showToast(text, action) {
  const t = document.createElement('div');
  t.className = 'toast';
  const span = document.createElement('span');
  span.className = 'toast-text';
  span.textContent = text;
  t.append(span);
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.addEventListener('click', () => { dismiss(); action.fn(); });
    t.append(b);
  }
  toastsEl.append(t);
  const dismiss = () => {
    t.classList.add('leaving');
    setTimeout(() => t.remove(), 220);
  };
  setTimeout(dismiss, 5200);
}

/* ---------------- 21. quick jump (Ctrl+K) ---------------- */

const jumpOverlay = $('#jump-overlay');
const jumpInput = $('#jump-input');
const jumpResults = $('#jump-results');
let jumpItems = [];
let jumpActive = 0;

function showJump() {
  commitActiveText();
  jumpOverlay.hidden = false;
  jumpInput.value = '';
  renderJump('');
  jumpInput.focus();
}

function hideJump() { jumpOverlay.hidden = true; }

function searchNodes(q, limit = 14) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  const walk = (id, path) => {
    for (const c of kidsOf(id)) {
      const n = N(c);
      const plain = plainOf(n.text).trim();
      if (plain && !n.mirror) {
        const hay = plain.toLowerCase();
        let score = -1;
        if (!terms.length) score = 0;
        else if (terms.every(t => hay.includes(t))) {
          score = 100 - hay.indexOf(terms[0]) - Math.min(40, path.length);
        }
        if (score >= 0) out.push({ id: c, plain, path: path.join(' › '), done: n.done, score });
      }
      walk(c, [...path, plain || 'Untitled']);
    }
  };
  walk(HOME, []);
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit);
}

// the type chip (Page / Journal / Mention / New) shown on a jump/search row
function jumpChip(it) {
  if (it.createPage) return '<span class="chip accent">New</span>';
  const n = it.id && doc.nodes[it.id];
  if (!n) return '';
  if (n.cal === 'day') return '<span class="chip accent">Journal</span>';
  if ((doc.nodes[doc.root]?.children || []).includes(it.id) && n.cal !== 'root') return '<span class="chip accent">Page</span>';
  return '<span class="chip">Mention</span>';
}

// one search-result row, shared by quick-jump, the node picker, and the link dialog
function jumpRow(it, active, onClick, { showDone = false } = {}) {
  const b = document.createElement('button');
  b.className = 'jump-row' + (active ? ' active' : '');
  b.innerHTML = `<div class="jr-main"><div class="jr-text${showDone && it.done ? ' done' : ''}">${escHtml(it.plain.slice(0, 90))}</div>` +
    (it.path ? `<div class="jr-path">${escHtml(it.path)}</div>` : '') +
    `</div>` + jumpChip(it);
  b.addEventListener('click', onClick);
  return b;
}

// ancestor breadcrumb for a node (used when results come from the FTS index, which
// returns ids without the path the local walk computes inline)
function jumpPath(id) {
  const parts = []; let p = parentOf(id);
  while (p && p !== HOME) { parts.unshift(plainOf(N(p).text).trim() || 'Untitled'); p = parentOf(p); }
  return parts.join(' › ');
}

let jumpSeq = 0;
let jumpFtsThreshold = 4000; // below this the local walk is instant; above, use the server FTS index

function renderJump(q) {
  const seq = ++jumpSeq;
  // large docs: let SQLite FTS5 do the scan (O(matches)) instead of walking every node per keystroke
  if (!SHARE_TOKEN && q.trim() && Object.keys(doc.nodes).length > jumpFtsThreshold) {
    fetch(apiBase + '/search?q=' + encodeURIComponent(q))
      .then(r => r.json())
      .then(({ ids }) => {
        if (seq !== jumpSeq) return; // a newer keystroke superseded this response
        const items = (ids || [])
          .filter(id => doc.nodes[id] && !N(id).mirror && plainOf(N(id).text).trim())
          .slice(0, 14)
          .map(id => ({ id, plain: plainOf(N(id).text).trim(), path: jumpPath(id), done: N(id).done }));
        paintJump(items, q);
      })
      .catch(() => { if (seq === jumpSeq) paintJump(searchNodes(q), q); }); // offline → local fallback
    return;
  }
  paintJump(searchNodes(q), q);
}

function paintJump(items, q = '') {
  jumpItems = items;
  // rhizome: offer to create a page unless the query already names one exactly
  const title = q.trim();
  if (title && !SHARE_TOKEN && !state.readOnly && !window.findPageByTitle?.(title)) {
    jumpItems = [...items, { createPage: title, plain: `Create page “${title.slice(0, 80)}”`, path: '' }];
  }
  jumpActive = 0;
  jumpResults.innerHTML = '';
  if (!jumpItems.length) {
    jumpResults.innerHTML = '<div class="jump-empty">Nothing found.</div>';
    return;
  }
  jumpItems.forEach((it, i) => {
    const row = jumpRow(it, i === 0, () => { hideJump(); jumpPick(it); }, { showDone: true });
    if (it.createPage) {
      row.classList.add('jump-create');
      const kbd = document.createElement('span');
      kbd.className = 'jr-kbd';
      kbd.textContent = 'Shift+↵ to create';
      row.append(kbd);
    }
    jumpResults.append(row);
  });
}

// shared by click and Enter: create-page rows materialize on pick
function jumpPick(it) {
  if (it.createPage) {
    snapshot();
    const id = getOrCreatePage(it.createPage);
    markDirty();
    zoomTo(id);
  } else {
    zoomTo(it.id);
  }
}

jumpInput.addEventListener('input', () => renderJump(jumpInput.value));

// shared Esc/↑↓/Enter handling for the result lists (quick-jump, node picker,
// link dialog, caret popovers). Returns true if it consumed the key.
function listNavKey(e, { rowSel, container, count, getActive, setActive, onEnter, onEscape, scroll = true }) {
  if (e.key === 'Escape') { e.preventDefault(); onEscape?.(); return true; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!count()) return true;
    const next = clamp(getActive() + (e.key === 'ArrowDown' ? 1 : -1), 0, count() - 1);
    setActive(next);
    const rows = $$(rowSel, container);
    rows.forEach((el, i) => el.classList.toggle('active', i === next));
    if (scroll) rows[next]?.scrollIntoView({ block: 'nearest' });
    return true;
  }
  if (e.key === 'Enter') { e.preventDefault(); onEnter?.(); return true; }
  return false;
}

function jumpKeydown(e) {
  // Shift+Enter: create (or jump to) a page named exactly by the typed text — no need to arrow
  // down to the "Create page" row.
  if (e.key === 'Enter' && e.shiftKey) {
    e.preventDefault();
    const title = jumpInput.value.trim();
    if (title && !SHARE_TOKEN && !state.readOnly) { hideJump(); jumpPick({ createPage: title }); }
    return;
  }
  listNavKey(e, {
    rowSel: '.jump-row', container: jumpResults,
    count: () => jumpItems.length,
    getActive: () => jumpActive, setActive: v => { jumpActive = v; },
    onEscape: hideJump,
    onEnter: () => { const it = jumpItems[jumpActive]; if (it) { hideJump(); jumpPick(it); } },
  });
}

jumpOverlay.addEventListener('mousedown', e => { if (e.target === jumpOverlay) hideJump(); });

/* ---------------- 22. help ---------------- */

const HELP = [
  ['Editing', [
    ['New item / split at caret', 'Enter'],
    ['New line inside the item', 'Shift+Enter'],
    ['Jump to start of the item', 'Home'],
    ['Complete', 'Ctrl+Enter'],
    ['Indent / outdent', 'Tab / Shift+Tab'],
    ['Move item up / down', 'Alt+Shift+↑ ↓'],
    ['Duplicate item', 'Ctrl+D'],
    ['Mirror item', 'Alt+Shift+M'],
    ['Move item to…', 'Alt+Ctrl+M'],
    ['Delete item + children', 'Ctrl+Shift+⌫'],
    ['Copy link to item', 'Alt+Shift+L'],
  ]],
  ['Formatting', [
    ['Bold / italic / underline', 'Ctrl+B I U'],
    ['Strikethrough', 'Ctrl+Shift+X'],
    ['Inline code', 'Ctrl+E'],
    ['Link selected text', 'Ctrl+K / Ctrl+L'],
    ['Heading / quote / to-do', '# ## ### > [] + space'],
    ['Numbered list', '1. + space'],
    ['Divider', '--- + Enter'],
    ['All block types & more', '/ slash menu'],
    ['Link to another item', '[[ …'],
    ['Type a date', 'today / next fri + Tab'],
    ['Date picker', '!! or /date'],
  ]],
  ['Navigation', [
    ['Zoom in', 'Alt+→ or Alt+.'],
    ['Zoom out', 'Alt+← or Alt+,'],
    ['Daily Notes', "Ctrl+'"],
    ['Expand / collapse', 'Ctrl+↓ / Ctrl+↑'],
    ['Find or create a page', 'Ctrl+K · Shift+↵ creates'],
    ['Jump to search', 'Ctrl+U'],
    ['Command palette', 'Alt+Shift+P'],
    ['Star this page', 'Ctrl+Shift+8'],
    ['Show / hide completed', 'Ctrl+O'],
  ]],
  ['Selection & misc', [
    ['Select item + open menu', 'Ctrl+A twice'],
    ['Extend selection', 'Shift+↑ ↓'],
    ['Quick capture to Inbox', 'Ctrl+Shift+Space'],
    ['Undo / redo', 'Ctrl+Z / Ctrl+Shift+Z'],
    ['Filter by tag', 'click · Shift+click adds'],
    ['Search operators', '"…" -x OR is: has: date: changed:'],
    ['Quick filters', 'focus search → chip row'],
    ['This panel', 'Ctrl+/'],
  ]],
];

function showHelp() {
  const cols = $('#help-cols');
  cols.innerHTML = '';
  for (const [group, rows] of HELP) {
    const g = document.createElement('div');
    g.className = 'help-group';
    g.innerHTML = `<h3>${group}</h3>`;
    for (const [label, keys] of rows) {
      const r = document.createElement('div');
      r.className = 'help-row';
      r.innerHTML = `<span>${escHtml(label)}</span><kbd>${escHtml(keys)}</kbd>`;
      g.append(r);
    }
    cols.append(g);
  }
  $('#help-overlay').hidden = false;
}
function hideHelp() { $('#help-overlay').hidden = true; }
$('#help-close').addEventListener('click', hideHelp);
$('#btn-help').addEventListener('click', showHelp);
// quick light/dark flip; pins the theme (leaves 'auto'), Settings → Theme can restore auto
$('#btn-theme').addEventListener('click', () => {
  settings.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  saveSettings();
  applyTheme();
});
$('#help-overlay').addEventListener('mousedown', e => { if (e.target.id === 'help-overlay') hideHelp(); });

/* ---------------- 23. import / export ---------------- */

// Text exporters follow mirrors (content + transcluded subtree). `stack` carries the
// targets being transcluded up the recursion so a mirror loop exports once, not forever.
function subtreeToText(id, depth, stack = []) {
  const cid = contentIdOf(id);
  const n = N(cid);
  let out = '  '.repeat(depth) + '- ' + plainOf(n.text) + (n.done ? ' ✓' : '') + '\n';
  if (n.note) out += n.note.split('\n').map(l => '  '.repeat(depth + 1) + l).join('\n') + '\n';
  if (cid === id || !stack.includes(cid)) {
    const next = cid === id ? stack : [...stack, cid];
    for (const c of n.children) out += subtreeToText(c, depth + 1, next);
  }
  return out;
}

function subtreeToMarkdown(id, depth, stack = []) {
  const cid = contentIdOf(id);
  const n = N(cid);
  const fmt = n.format || 'bullet';
  const indent = '  '.repeat(depth);
  let line;
  const text = plainOf(n.text);
  if (fmt === 'h1' && depth === 0) line = `# ${text}`;
  else if (fmt === 'h2' && depth === 0) line = `## ${text}`;
  else if (fmt === 'h3' && depth === 0) line = `### ${text}`;
  else if (fmt === 'divider') line = `${indent}---`;
  else if (fmt === 'todo') line = `${indent}- [${n.done ? 'x' : ' '}] ${text}`;
  else if (fmt === 'quote' && depth === 0) line = `> ${text}`;
  else line = `${indent}- ${text}${n.done ? ' ~~done~~' : ''}`;
  let out = line + '\n';
  if (n.note) out += n.note.split('\n').map(l => indent + '  ' + l).join('\n') + '\n';
  if (cid === id || !stack.includes(cid)) {
    const next = cid === id ? stack : [...stack, cid];
    for (const c of n.children) out += subtreeToMarkdown(c, depth + 1, next);
  }
  return out;
}

function subtreeToOpml(id, stack = []) {
  const cid = contentIdOf(id);
  const n = N(cid);
  const attrs = [`text="${escAttr(plainOf(n.text))}"`];
  if (n.note) attrs.push(`_note="${escAttr(n.note)}"`);
  if (n.done) attrs.push(`_complete="true"`);
  const follow = cid === id || !stack.includes(cid);
  if (!n.children.length || !follow) return `<outline ${attrs.join(' ')}/>`;
  const next = cid === id ? stack : [...stack, cid];
  return `<outline ${attrs.join(' ')}>${n.children.map(c => subtreeToOpml(c, next)).join('')}</outline>`;
}

function download(name, mime, content) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// off-thread JSON serialization (a Web Worker), so exporting a huge document doesn't
// freeze the UI during stringify; falls back to the main thread if Workers are unavailable
const serializeWorker = (() => { try { return ('Worker' in window) ? new Worker('/serialize-worker.js') : null; } catch { return null; } })();
let serializeSeq = 0;
const serializePending = new Map();
serializeWorker?.addEventListener('message', e => {
  const { id, json, error } = e.data || {};
  const r = serializePending.get(id);
  if (r) { serializePending.delete(id); error ? r.reject(new Error(error)) : r.resolve(json); }
});
serializeWorker?.addEventListener('error', () => { for (const r of serializePending.values()) r.reject(new Error('worker failed')); serializePending.clear(); }); // → callers fall back to the main thread
function serializeAsync(payload, indent = 0) {
  if (!serializeWorker) return Promise.resolve(JSON.stringify(payload, null, indent));
  const id = ++serializeSeq;
  return new Promise((resolve, reject) => { serializePending.set(id, { resolve, reject }); serializeWorker.postMessage({ id, payload, indent }); });
}

function exportDoc(format) {
  commitActiveText();
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'json') {
    serializeAsync(doc, 1)
      .then(json => download(`rhizome-${stamp}.json`, 'application/json', json))
      .catch(() => download(`rhizome-${stamp}.json`, 'application/json', JSON.stringify(doc, null, 1)));
  } else if (format === 'txt') {
    download(`rhizome-${stamp}.txt`, 'text/plain',
      kidsOf(HOME).map(id => subtreeToText(id, 0)).join(''));
  } else if (format === 'md') {
    download(`rhizome-${stamp}.md`, 'text/plain',
      kidsOf(HOME).map(id => subtreeToMarkdown(id, 0)).join('\n'));
  } else if (format === 'opml') {
    const body = kidsOf(HOME).map(subtreeToOpml).join('\n');
    download(`rhizome-${stamp}.opml`, 'text/xml',
      `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>Rhizome export</title></head><body>\n${body}\n</body></opml>`);
  }
}

$('#import-file').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const text = await file.text();
  try {
    if (file.name.endsWith('.json')) {
      const data = JSON.parse(text);
      const incoming = data.doc || data;
      if (!incoming.nodes || !incoming.nodes[incoming.root || ROOT]) throw new Error('not a Tendril document');
      if (!confirm('Replace the entire outline with this file? Your current outline will be overwritten (undo is available).')) return;
      snapshot();
      if (!incoming.nodes[ROOT]) {
        // a share-guest export is rooted at the shared node — wrap it in a fresh home
        incoming.nodes[ROOT] = { id: ROOT, text: '', note: null, done: false, collapsed: false, children: [incoming.root] };
      }
      incoming.root = ROOT;
      // strip mirror pointers whose targets aren't in the file (e.g. an old subtree
      // export) — a dangling pointer would render as a broken mirror forever
      for (const k of Object.keys(incoming.nodes)) {
        const nn = incoming.nodes[k];
        if (nn && nn.mirror && !incoming.nodes[nn.mirror]) delete nn.mirror;
      }
      doc = sanitizeDocTexts(incoming); // also normalizes missing children arrays
      rebuildParentMap();
      state.zoom = HOME;
      window.migrateWikiLinks?.();
      renderPage();
      markDirty();
      showToast('Outline imported', { label: 'Undo', fn: undo });
    } else if (file.name.endsWith('.opml') || file.name.endsWith('.xml')) {
      const xml = new DOMParser().parseFromString(text, 'text/xml');
      if (xml.querySelector('parsererror')) throw new Error('invalid OPML');
      snapshot();
      const addOutline = (el, parent) => {
        const id = makeNode(escHtml(el.getAttribute('text') || ''), {
          note: el.getAttribute('_note') || null,
          done: el.getAttribute('_complete') === 'true',
        });
        insertAt(parent, kidsOf(parent).length, id);
        for (const c of el.children) if (c.tagName === 'outline') addOutline(c, id);
        return id;
      };
      let count = 0;
      for (const el of xml.querySelectorAll('body > outline')) { addOutline(el, state.zoom); count++; }
      markDirty();
      window.migrateWikiLinks?.();
      renderPage();
      showToast(`Imported ${count} top-level item${count === 1 ? '' : 's'} from OPML`);
    } else {
      const forest = parseIndentedText(text);
      if (!forest.length) throw new Error('no items found');
      snapshot();
      materializeForest(forest, state.zoom);
      markDirty();
      window.migrateWikiLinks?.();
      renderPage();
      showToast('Text outline imported');
    }
  } catch (err) {
    showToast('Import failed: ' + err.message);
  }
});

/* ---------------- 24. theme & settings ---------------- */

const darkMQ = matchMedia('(prefers-color-scheme: dark)');

function applyTheme() {
  const mode = settings.theme === 'auto' ? (darkMQ.matches ? 'dark' : 'light') : settings.theme;
  const html = document.documentElement;
  // for the switch itself, every element shares ONE colour transition (0.45s):
  // the stylesheet's staggered per-element fades read as flicker when the palette flips
  if (html.dataset.theme && html.dataset.theme !== mode) {
    html.classList.add('theme-flip');
    clearTimeout(applyTheme._flipTimer);
    applyTheme._flipTimer = setTimeout(() => html.classList.remove('theme-flip'), 500);
  }
  html.dataset.theme = mode;
  // one look: the Roam palette (light and dark). The old Tendril skin and its accent colours are
  // gone — a stored skin/accent from earlier versions is simply ignored.
  html.dataset.skin = 'roam';
  delete html.dataset.accent;
  if (settings.font && settings.font !== 'default') html.dataset.font = settings.font;
  else delete html.dataset.font;
  if (settings.density && settings.density !== 'cozy') html.dataset.density = settings.density;
  else delete html.dataset.density;
  if (settings.width === 'full') html.dataset.width = 'full'; else delete html.dataset.width;
  if (settings.arrows === 'always') html.dataset.arrows = 'always'; else delete html.dataset.arrows;
  html.classList.toggle('no-anim', settings.animations === false);
  html.classList.toggle('hide-logo', settings.showLogo === false);
  html.classList.toggle('ns-abbrev', settings.nsAbbrev === true);
  document.body.classList.toggle('sidebar-open', !!settings.sidebar && !SHARE_TOKEN);
}
darkMQ.addEventListener('change', () => { if (settings.theme === 'auto') applyTheme(); });

function saveSettings() {
  localStorage.setItem('tendril-settings', JSON.stringify(settings));
}

// preferences shared across devices for the signed-in account (web ⇄ iOS)
const SHARED_PREF_KEYS = ['captureTimestamp', 'captureParent', 'logTimestamp', 'showLogo'];

// on load, the server's stored value wins for shared keys (so a change on iOS shows up here)
// adopt the server's Ask AI model list and settle on a current model (persisted, validated)
function applyAiModels(me) {
  state.aiModels = Array.isArray(me.aiModels) ? me.aiModels : [];
  const saved = localStorage.getItem('aiModel');
  state.aiModel = state.aiModels.includes(saved) ? saved : (state.aiModels[0] || null);
}
window.setAiModel = function setAiModel(m) {
  if (!state.aiModels.includes(m)) return;
  state.aiModel = m;
  localStorage.setItem('aiModel', m);
};

function applySharedPrefs(me) {
  if (!me || !me.user || !me.prefs) return;
  for (const k of SHARED_PREF_KEYS) {
    if (Object.prototype.hasOwnProperty.call(me.prefs, k)) settings[k] = me.prefs[k];
    // a key that became account-wide later (showLogo): the device that already set it seeds the account
    else if (k === 'showLogo' && settings.showLogo === false) pushSharedPref(k);
  }
  saveSettings();
  document.documentElement.classList.toggle('hide-logo', settings.showLogo === false);
}

// on change, mirror a shared key up to the server (best-effort; local save already happened)
function pushSharedPref(key) {
  if (!SHARED_PREF_KEYS.includes(key) || !state.user || state.offline) return;
  fetch('/api/account/prefs', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefs: { [key]: settings[key] } }),
  }).catch(() => {});
}
window.pushSharedPref = pushSharedPref;

/* ---------------- 25. search & mobile wiring ---------------- */

searchEl.addEventListener('input', () => searchDebounced(searchEl.value));
$('#search-clear').addEventListener('click', () => { setSearch(''); searchEl.focus(); });

const isCoarse = matchMedia('(pointer: coarse)').matches;
let lastItemId = null;

let titleBeforeEdit = null; // the page title as it was when editing began (to revert a colliding rename)
let linksBeforeEdit = null; // the page links this block carried when editing began (to collect what it orphans)
// while a line is edited its block refs show their raw ((id)) source (Roam-style),
// so they can be selected, edited or removed; on blur they render back to live text
// reveal-on-focus: turn a bullet's rendered inline HTML into its editable MARKDOWN SOURCE, in
// place (preserving the caret). Block refs → ((id)), page links → [[Name]], external links →
// [text](url) (bare URLs stay bare), formatting <b>/<i>/<u>/<s>/<code> → ** * __ ~~ `. Highlight/
// colour spans, tags, <time> stay as they are (not markdown). The inverse is resolveEditSource().
const EDIT_MARK = { B: '**', STRONG: '**', I: '*', EM: '*', U: '__', S: '~~', STRIKE: '~~', DEL: '~~', CODE: '`' };
// block formats whose marker is revealed while editing (and parsed back on leaving the line)
const BLOCK_EDIT_MARK = { h1: '# ', h2: '## ', h3: '### ', quote: '> ' };

function toEditSource(el, fmt) {
  // attribute keys render as "Key:" (decorate consumes the second colon) — restore the raw
  // "Key::" source, or a commit after editing would store a single colon and kill the attribute
  for (const k of el.querySelectorAll('span.attr-key')) {
    k.replaceWith(document.createTextNode(k.textContent + ':'));
  }
  // default-colour highlights → ==…== (other colours keep their span: == carries no colour,
  // so converting them would lose it on the round-trip)
  let hl;
  while ((hl = [...el.querySelectorAll('span.hl-yellow')].find(n => (n.getAttribute('class') || '').trim() === 'hl-yellow'))) {
    const frag = document.createDocumentFragment();
    frag.append(document.createTextNode('=='));
    while (hl.firstChild) frag.append(hl.firstChild);
    frag.append(document.createTextNode('=='));
    hl.replaceWith(frag);
  }
  // formatting → markers, innermost first so nesting stays balanced
  let f;
  const fmtSel = 'b,strong,i,em,u,s,strike,del,code';
  while ((f = [...el.querySelectorAll(fmtSel)].find(n => !n.querySelector(fmtSel)))) {
    const mk = EDIT_MARK[f.tagName];
    const frag = document.createDocumentFragment();
    frag.append(document.createTextNode(mk));
    while (f.firstChild) frag.append(f.firstChild);
    frag.append(document.createTextNode(mk));
    f.replaceWith(frag);
  }
  // links → their markdown source
  for (const a of el.querySelectorAll('a')) {
    const href = a.getAttribute('href') || '';
    if (a.classList.contains('block-ref')) {
      const m = href.match(/#\/n\/([A-Za-z0-9]+)/);
      a.replaceWith(document.createTextNode(m ? `((${m[1]}))` : ''));
    } else if (a.classList.contains('tag')) {
      a.replaceWith(document.createTextNode(a.getAttribute('data-tag') || a.textContent));
    } else if (href.startsWith('#/n/') && isBlockTarget(href.slice(4))) {
      // a block reference with its own link text (Roam's [text](((uid))))
      a.replaceWith(document.createTextNode(`[${a.textContent}](((${href.slice(4)})))`));
    } else if (href.startsWith('#/n/')) {
      a.replaceWith(document.createTextNode(`[[${a.textContent}]]`));
    } else {
      const text = a.textContent;
      const bare = href === text || href === 'https://' + text;   // an auto-linked bare URL
      a.replaceWith(document.createTextNode(bare ? text : `[${text}](${href})`));
    }
  }
  // the block format's marker, revealed at the start of the line (h1/h2/h3/quote)
  const mark = BLOCK_EDIT_MARK[fmt];
  if (mark && !(el.textContent || '').startsWith(mark)) {
    el.prepend(document.createTextNode(mark));
  }
  el.normalize();
}

// the innerHTML for a bullet's editing view: its stored HTML shown as markdown source
function editSourceHtml(text, fmt) {
  const tpl = document.createElement('div');
  tpl.innerHTML = text || '';
  toEditSource(tpl, fmt);
  return tpl.innerHTML;
}

// inverse of toEditSource: markdown source (as serialized from the editing DOM) → stored HTML.
// Runs on commit, after serializeEl. ((id)) is already turned into a block-ref by serializeChildren.
function resolveEditSource(html, resolveWiki = true) {
  let out = html;
  const unesc = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  // [text](((id))) → a block reference with its own link text. serializeChildren has already
  // turned the inner ((id)) into an empty block-ref anchor; the alias is a plain link to the block.
  out = out.replace(/\[([^[\]\n]+)\]\(<a href="#\/n\/([A-Za-z0-9]+)" class="block-ref"><\/a>\)/g,
    (m, text, id) => doc.nodes[id] ? `<a href="#/n/${id}" rel="noopener">${text}</a>` : m);
  // [text](url) → external link
  out = out.replace(/\[([^[\]\n]+)\]\((https?:\/\/[^\s()]+|www\.[^\s()]+|mailto:[^\s()]+)\)/g, (m, text, url) => {
    if (/^www\./i.test(url)) url = 'https://' + url;
    return `<a href="${escAttr(url)}" rel="noopener">${text}</a>`;
  });
  // [[Name]] → internal page link (found or created); #[[Name]] / @[[Name]] keep their sigil
  // and become a tag pill / mention, matching what the caret-pop pick would have made.
  // Skipped while still typing (resolveWiki=false) so partially-typed links don't spawn a
  // page per prefix — see commitPending.
  if (resolveWiki) out = out.replace(/([#@]?)\[\[([^[\]\n]+)\]\]/g, (m, sig, name) => {
    const plain = unesc(name).trim();
    if (!plain) return m;
    const id = getOrCreatePage(plain);
    if (!id) return m;
    if (sig) {
      return `<a href="#/n/${id}" rel="noopener" class="tag${sig === '@' ? ' mention' : ''}"`
        + ` data-tag="${escAttr(sig + plain)}">${sig}${name.trim()}</a>`;
    }
    return `<a href="#/n/${id}" rel="noopener">${name.trim()}</a>`;
  });
  // bare SOTA summit references (LA/FM-178) autolink to their sotl.as page. Finalised
  // with the wiki links (not mid-typing). Skipped inside an existing link/code (the next
  // closing tag would be </a>/</code>) and inside URLs/attributes (preceded by / " = or \w).
  if (resolveWiki) {
    out = out.replace(/(?<![\w/"=-])([A-Z0-9]{1,3}\/[A-Z]{2}-\d{3})(?![\w-])(?![^<]*<\/(?:a|code)>)/g,
      (m, ref) => `<a href="https://sotl.as/summits/${ref}" rel="noopener">${ref}</a>`);
  }
  // inline formatting → tags (code first; bold before italic so ** isn't eaten by *)
  out = out.replace(/`([^`\n]+?)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^\n]+?)\*\*/g, '<b>$1</b>');
  out = out.replace(/__([^\n]+?)__/g, '<u>$1</u>');
  out = out.replace(/~~([^\n]+?)~~/g, '<s>$1</s>');
  out = out.replace(/==([^=\n]+?)==/g, '<span class="hl-yellow">$1</span>');
  out = out.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '<i>$1</i>');
  return out;
}

pageEl.addEventListener('focusin', e => {
  const ctx = editableCtx(e.target);
  if (ctx && ctx.field === 'text' && fmtOf(ctx.id) !== 'codeblock') {
    toEditSource(ctx.el, fmtOf(ctx.id));
    // remember that THIS visit revealed a block marker — the focusout round-trip may only
    // demote when that is true (stale/empty elements from re-renders must never demote)
    if (BLOCK_EDIT_MARK[fmtOf(ctx.id)]) ctx.el.dataset.blockMark = '1';
  }
  // what this block linked when you arrived — compared on the way out, so a link you edit
  // away can take its empty, unreferenced page with it
  linksBeforeEdit = ctx && ctx.field === 'text' ? linkIdsIn(N(contentIdOf(ctx.id)).text) : null;
  if (ctx && ctx.field !== 'title' && ctx.field !== 'zoom-note') lastItemId = ctx.id;
  if (ctx && ctx.field === 'title') titleBeforeEdit = N(contentIdOf(ctx.id))?.text ?? null;
  if (isCoarse && ctx && !state.readOnly) mobilebarEl.hidden = false;
});
pageEl.addEventListener('focusout', () => {
  setTimeout(() => {
    if (!editableCtx(document.activeElement)) mobilebarEl.hidden = true;
  }, 150);
});

mobilebarEl.addEventListener('pointerdown', e => e.preventDefault());
mobilebarEl.addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn || !lastItemId || !doc.nodes[lastItemId]) return;
  const id = lastItemId;
  const focus = captureFocus() || { id, field: 'text', offset: 0 };
  switch (btn.dataset.act) {
    case 'indent': opIndent(id, focus); break;
    case 'outdent': opOutdent(id, focus); break;
    case 'move-up': opMoveVert(id, -1, focus); break;
    case 'move-down': opMoveVert(id, 1, focus); break;
    case 'note': opAddNote({ id, field: 'text' }); break;
    case 'complete': opToggleDone(id); break;
    case 'zoom': zoomTo(id); break;
  }
});

/* ---------------- 26. welcome document ---------------- */

function welcomeDoc() {
  const d = { root: ROOT, nodes: { [ROOT]: { id: ROOT, text: '', note: null, done: false, collapsed: false, children: [] } } };
  doc = d;
  parentMap = new Map();
  const add = (parent, text, opts = {}) => {
    const id = makeNode(text, opts);
    insertAt(parent, kidsOf(parent).length, id);
    return id;
  };
  const w = add(ROOT, 'Welcome to <b>Rhizome</b> 🌱');
  add(w, 'Your notes live on <b>pages</b> — this is one — and your days live in <b>Daily Notes</b>, the view you land on.');
  const basics = add(w, 'The basics', { collapsed: false });
  add(basics, 'Write into today. Every day gets its own page; scroll down for the days before');
  add(basics, 'Press <b>Enter</b> to make a new item, <b>Tab</b> to indent, <b>Shift+Tab</b> to outdent');
  add(basics, 'Click a bullet — or press <b>Alt+→</b> — to zoom into it. <b>Alt+←</b> zooms back out');
  add(basics, 'Type <b>[[</b> to link to a page — or create it on the spot. <b>Ctrl+K</b> finds or creates pages by name');
  add(basics, 'Every page shows its <b>Linked References</b> below — and unlinked mentions you can link with one click');
  add(basics, 'Press <b>Shift+Enter</b> for a new line inside the same item — one bullet, several lines', { note: 'Notes look like this. They can run as long as you like — right-click an item to add one.' });
  add(basics, 'Press <b>Ctrl+Enter</b> to complete something', { done: true });
  const power = add(w, 'Power moves', { collapsed: true });
  add(power, 'Tag things with #tags and @people, then click a tag to filter');
  add(power, 'Type <b>/</b> for block types: headings, to-dos, numbered lists, boards, code, dividers…');
  add(power, 'Type a date in plain words — <b>today</b>, <b>next friday</b>, <b>oct 7</b>, <b>in 3 days</b> — then press <b>Tab</b>');
  add(power, 'Drag any bullet to reorganize. Drop it deeper or shallower by moving sideways');
  add(power, '<b>Ctrl+A</b> twice (or <b>Shift+click</b> / <b>Shift+↑↓</b>) selects whole items — across levels, so a parent + its children — then Tab, move, complete or delete in bulk');
  add(power, 'Select text to format it — colors and highlights included');
  add(power, 'Search supports <code>"phrases"</code>, <code>-not</code>, <code>OR</code>, <code>is:complete</code>, <code>has:note</code>, <code>changed:7d</code>…');
  const sample = add(ROOT, 'Try it: plan something #example', { collapsed: true });
  add(sample, 'A trip, a project, an essay…');
  add(sample, 'Every top-level item is a page — this one too');
  return d;
}

/* ---------------- 27. login & bootstrap (init lives in app2.js) ---------------- */

// choose the active graph (the saved one, else the first) and point the API base at it
function pickActiveGraph(me) {
  state.graphs = me.graphs || [];
  const saved = localStorage.getItem('rhizome-active-graph');
  const pick = state.graphs.find(g => g.id === saved) || state.graphs[0];
  state.graphId = pick?.id || 'default'; // open mode has no graphs → the default graph
  apiBase = '/api/g/' + state.graphId;
  if (!SHARE_TOKEN) SAVE_URL = apiBase + '/doc';
}

// switch the active graph: remember it and reload so the whole app rebinds to it
window.switchGraph = function switchGraph(gid) {
  if (gid === state.graphId) return;
  localStorage.setItem('rhizome-active-graph', gid);
  location.hash = '#/';
  location.reload();
};

async function ensureAuth() {
  let me;
  try {
    me = await (await fetch('/api/me')).json();
    idb.set('me', me); // remember who we are so a cold offline start can boot without the network
  } catch {
    // offline: boot from the last known session instead of a blank screen. First-ever
    // login still needs the network, but a returning user gets straight to their data.
    me = await idb.get('me');
    if (me && (me.user || me.authRequired === false)) {
      state.offline = true;
      state.authRequired = me.authRequired;
      state.aiEnabled = !!me.ai;
      applyAiModels(me);
      state.user = me.user || null;
      applySharedPrefs(me);
      pickActiveGraph(me);
      return;
    }
    throw new Error('offline and no cached session');
  }
  state.authRequired = me.authRequired;
  state.aiEnabled = !!me.ai;
  state.oidc = me.oidc || null;
  applyAiModels(me);
  state.user = me.user || null;
  applySharedPrefs(me);
  if (me.user) { // back from linking the account to the external sign-in (settings → Account)
    const q = new URLSearchParams(location.search);
    const n = (me.oidc && me.oidc.name) || 'SSO';
    const msg = q.get('oidc') === 'linked' ? `Linked — you can now sign in with ${n}.`
      : q.get('oidc_error') === 'taken' ? `That ${n} account is already linked to another Rhizome account.`
      : q.get('oidc_error') ? `Linking ${n} failed. Try again.` : '';
    if (msg) { history.replaceState(null, '', location.pathname + location.hash); setTimeout(() => showToast(msg), 800); }
  }
  if (!me.authRequired || me.user) { pickActiveGraph(me); return; } // open instance, or already logged in

  const screen = $('#login-screen');
  screen.hidden = false;
  const err = $('#login-error');
  let mode = 'login'; // 'login' | 'register'
  const setMode = m => {
    mode = m;
    const reg = mode === 'register';
    $('#login-sub').textContent = reg ? 'Create your account.' : 'Sign in to your account.';
    $('#login-submit').textContent = reg ? 'Register' : 'Sign in';
    $('#login-invite').hidden = !(reg && me.inviteRequired);
    $('#login-code').hidden = !(!reg && me.totp);
    $('#login-toggle-text').textContent = reg ? 'Already have an account?' : 'No account yet?';
    $('#login-toggle').textContent = reg ? 'Sign in' : 'Register';
    $('#login-username').setAttribute('autocomplete', reg ? 'username' : 'username');
    $('#login-password').setAttribute('autocomplete', reg ? 'new-password' : 'current-password');
    err.hidden = true;
  };
  setMode('login');
  // external sign-in (Pocket ID & co.), offered next to the password when the server has it
  if (me.oidc) {
    $('#login-sso').hidden = false;
    $('#login-sso-btn').textContent = 'Sign in with ' + me.oidc.name;
  }
  const oidcErr = new URLSearchParams(location.search).get('oidc_error');
  if (oidcErr) {
    const n = (me.oidc && me.oidc.name) || 'SSO';
    err.textContent = {
      unlinked: `This ${n} account isn't linked to a Rhizome account yet. Sign in with your password, then link it under Settings → Account.`,
      expired: 'The sign-in took too long or was started elsewhere. Try again.',
      denied: 'The sign-in was cancelled.',
      locked: 'This account is locked — try again later or ask an admin.',
      signin: 'Sign in first, then link your account.',
    }[oidcErr] || `Sign-in with ${n} failed. Try again or use your password.`;
    err.hidden = false;
    history.replaceState(null, '', location.pathname + location.hash);
  }
  $('#login-username').focus();
  $('#login-toggle').addEventListener('click', e => { e.preventDefault(); setMode(mode === 'login' ? 'register' : 'login'); });

  await new Promise(resolve => {
    $('#login-form').addEventListener('submit', async e => {
      e.preventDefault();
      err.hidden = true;
      const payload = { username: $('#login-username').value.trim(), password: $('#login-password').value };
      if (mode === 'register') payload.invite = $('#login-invite').value.trim();
      else if (me.totp) payload.code = $('#login-code').value;
      const res = await fetch(mode === 'register' ? '/api/register' : '/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      if (res.ok) {
        state.user = (await res.json()).user;
        const me2 = await (await fetch('/api/me')).json(); // learn the new user's graphs
        applySharedPrefs(me2);
        pickActiveGraph(me2);
        screen.hidden = true;
        resolve();
      }
      else {
        err.textContent = (await res.json()).error || 'Something went wrong';
        err.hidden = false;
        $('#login-password').select();
      }
    });
  });
}

async function loadDoc() {
  if (SHARE_TOKEN) {
    const data = await (await fetch(SAVE_URL)).json();
    if (data.error) throw new Error(data.error);
    doc = data.doc;
    doc.root = data.root;
    HOME = data.root;
    state.zoom = HOME;
    state.version = data.version || 0;
    state.shareMode = data.mode;
    state.readOnly = data.mode !== 'edit';
    sanitizeDocTexts(doc);
    rebuildParentMap();
    const banner = $('#share-banner');
    banner.hidden = false;
    banner.innerHTML = state.readOnly
      ? 'You are viewing a <b>shared outline</b> (read-only).'
      : 'You are editing a <b>shared outline</b> — changes save to its owner.';
    return;
  }
  let data;
  try {
    data = await (await fetch(apiBase + '/doc')).json();
  } catch {
    // offline cold start: boot from the last cached doc for this graph instead of a
    // blank/broken screen. If the cache carried unsaved edits, mark dirty so reconnect
    // flushes them; the periodic save retry + the `online` listener pick it up.
    state.offline = true;
    const cached = await idb.get('doc:' + state.graphId);
    if (cached && cached.doc && cached.doc.nodes) {
      doc = cached.doc;
      doc.root = doc.root || ROOT;
      serverHasDoc = true;
      state.version = cached.version || 0;
      sanitizeDocTexts(doc);
      rebuildParentMap();
      setSaveUI('offline');
      if (cached.dirty) { markDirty(); showToast('Offline — your changes will sync when you reconnect'); }
      else showToast('Offline — showing your last synced data');
    } else {
      welcomeDoc();
      rebuildParentMap();
      setSaveUI('offline');
    }
    return;
  }
  if (data.doc && data.doc.nodes && data.doc.nodes[data.doc.root || ROOT]) {
    doc = data.doc;
    doc.root = doc.root || ROOT;
    serverHasDoc = true;
    state.version = data.version || 0; // = the server's op-log head (seq); ops apply contiguously from here
    sanitizeDocTexts(doc);
    rebuildParentMap();
    cacheDoc(); // seed the offline boot snapshot with the freshly loaded server doc
  } else {
    // fresh install: the server has no doc yet → the first save is a whole-doc PUT that
    // seeds the welcome outline (there are no ops to send for a doc the server lacks)
    welcomeDoc();
    rebuildParentMap();
    markDirty();
  }
  // restore changes that were stranded offline
  try {
    const stash = JSON.parse(localStorage.getItem('tendril-offline') || 'null');
    if (stash && stash.doc) {
      const server = stash.baseVersion < state.version ? doc : null;
      doc = stash.doc;
      if (server) graftMissing(server); // keep offline edits, graft newer server nodes in
      rebuildParentMap();
      markDirty();
      showToast('Restored unsaved offline changes');
    }
  } catch { /* ignore */ }
  // prune trash older than 30 days
  if (doc.trash) {
    const cutoff = Date.now() - 30 * 86400e3;
    const before = doc.trash.length;
    doc.trash = doc.trash.filter(t => t.ts > cutoff);
    if (doc.trash.length !== before) markDirty();
  }
  // Debris from before the on-unlink collection existed (or from a block deleted whole).
  // Offered, never swept silently — and as a toast rather than a dialog, so declining it
  // doesn't mean answering a modal on every single load.
  setTimeout(() => {
    const stale = window.emptyOrphanPages?.() || [];
    if (stale.length) {
      showToast(`${stale.length} empty page${stale.length === 1 ? '' : 's'} nothing links to`,
        { label: 'Clean up', fn: () => window.sweepEmptyPages() });
    }
  }, 2500);
}
