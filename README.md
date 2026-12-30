<h1 align="center">Rhizome 🌱</h1>

<p align="center"><b>A calm, page-based outliner that's entirely yours.</b><br>
A Roam-flavored fork of <a href="https://github.com/SharifIsmail/tendril">Tendril</a>: daily notes first, discrete pages with
linked &amp; unlinked references,<br>
one process, zero runtime dependencies, and everything in a single SQLite file on your own machine.</p>

<p align="center"><sub>Fork changes: Daily-Notes start view (infinite scroll) · pages instead of one unified outline ·
find-or-create pages via <code>Ctrl+K</code> and <code>[[…]]</code> · All-Pages table · Roam-style linked/unlinked references sections</sub></p>

<p align="center">
  <img alt="Node 22+" src="https://img.shields.io/badge/node-%E2%89%A5%2022-43853d">
  <img alt="Runtime dependencies: zero" src="https://img.shields.io/badge/runtime%20deps-0-4c8dae">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-97ca00">
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/tendril-dark.png">
  <img alt="Rhizome showing a daily note with nested bullets, to-dos, tags, notes and a quote block" src="docs/screenshots/tendril-light.png">
</picture>

<p align="center"><sub>Light &amp; dark themes in a Roam-style look · 4 fonts · cozy or compact</sub></p>

## ⚡ Quick start

```sh
git clone https://github.com/ituri/rhizome.git
cd rhizome
node server.js
```

Now open **http://localhost:3000** — that's the whole install.

No `npm install`. No build step. No database to set up. All you need is **Node 22+**
(the outline is stored with Node's built-in `node:sqlite`).

Prefer Docker?

```sh
docker compose up -d
```

## ✨ What you can do

| | |
|---|---|
| ✍️ **Outline everything** | Infinite nesting; zoom into any bullet with breadcrumbs and browser back/forward; notes on any item; drag & drop (touch too); multi-select with bulk indent/move/complete/delete; full split/merge editing at the caret; 200-step undo/redo for everything; trash with 30-day retention |
| 🧱 **Rich blocks** | Headings, quotes, code blocks, dividers, to-do checkboxes, numbered lists and kanban boards — via markdown shortcuts (`# `, `> `, `[] `, `1. `, `---`, ```` ``` ````) or the `/` menu; bold/italic/underline/strikethrough, 8 text colors + 8 highlights |
| 🏷️ **Tags & dates** | `#tags` and `@mentions` with autocomplete — click to filter; natural-language dates (type `next friday` or `in 3 days`, press **Tab**), date ranges, overdue/today styling; a month-grid calendar and a `Calendar › Year › Month › Day` journal with a Today button |
| 🔍 **Search that understands you** | `"exact phrases"`, `-exclusion`, `OR`, `is:complete`, `has:note`, `changed:7d`, nested `ancestor > term` queries and more; `Ctrl+K` jumps anywhere; star your favorite pages and searches |
| 🧠 **Semantic search, self-hosted** | Prefix a query with `~` to search by *meaning* instead of keywords — powered by an embedding model you run yourself next to the app (no cloud API, no note text leaves your server) |
| 🪞 **Reuse & review** | `[[wiki links]]` (and page **aliases** via `Aliases::`) with linked + unlinked references on every page; mirrors you can edit from any instance; templates; comments; presentation slides |
| 🔗 **Roam-style references** | Inline **block references** `(( ))` that show a block's live text (editing the line reveals its `((id))` source), or your own link text with `[text](((id)))`, and a count at every referenced block; **attributes** `Key:: Value` you can click and query; live **queries** `{{query: {and:…}{or:…}{not:…}{between:…}}}` as list, table (attributes become columns, `{cols:…}`), board (`{group:Status}`) or calendar; renaming a page onto an existing title **merges** the two; **template variables** `<%DATE%>`, `<%DATE:+1%>`, `<%TIME%>`, `<%INPUT:Question%>`, `<%CURSOR%>`; multi-word tags `#[[…]]`; a **right sidebar** (shift-click) to view pages side-by-side |
| 📎 **Files & media** | Attach files or paste images straight onto items; YouTube / Shorts / Loom embeds and tracking-free X link-cards |
| 📥 **Capture from anywhere** | `Ctrl+Shift+Space` quick-capture overlay, plus a token-protected capture API for email automations, iOS Shortcuts and the [Firefox clipper](https://github.com/ituri/rhizome-clipper) — items land under today's journal in an `Inbox` bullet |
| 🤝 **Sharing & sync** | Live cross-device sync (SSE) and instant cross-tab sync; share any subtree by secret link — view-only or editable, revocable |
| 📲 **Installable & offline** | Installs as a PWA (home-screen icon, standalone window); cold-boots offline from a local IndexedDB cache and keeps editing — changes sync automatically the moment you reconnect |
| 📤 **Your data is portable** | Import and export Markdown, OPML, plain text and JSON; print any page; hourly rotating backups (last 40) |
| 🔐 **Accounts & privacy** | Self-hosted, no tracking. Optional **accounts** (username + password, invite-gated self-registration, sessions); an admin account is bootstrapped from an env password. With no accounts configured it runs fully open, single-user. Optional TOTP on login; optional per-account lockout after repeated failed logins. Optional **encryption at rest** (`RHIZOME_ENCRYPTION_KEY`) for backups and uploaded files. Everything lives in one folder you can copy |
| 🤖 **Friendly to scripts & AI** | A per-node REST API built for agents, and an optional in-app ✨ Ask AI assistant (bring your own Anthropic key) |

Press `Ctrl+/` in the app for the full keyboard reference. For the complete
feature inventory — including what's deliberately not built — see
[docs/FEATURES.md](docs/FEATURES.md).

## 🧩 Companion apps

Rhizome is one small server, but it speaks a clean HTTP API — so a few native clients plug
straight into your own instance:

- **[Rhizome iOS](https://github.com/ituri/rhizome-app)** — a fully native SwiftUI iPhone
  client: journal, pages, server-side search, live SSE sync, a rich inline editor with
  `[[links]]` / `#tags` / `((refs))`, image uploads, page history and Face ID lock. Built
  Xcode-free from Linux or macOS with [xtool](https://github.com/xtool-org/xtool).
- **[Rhizome Clipper](https://github.com/ituri/rhizome-clipper)** — a Firefox extension that
  drops the page you're reading into today's journal under a bullet you name (e.g. `Read`),
  through the capture API.
- **[Rhizome for Obsidian](https://github.com/ituri/rhizome-obsidian)** — an Obsidian plugin that
  syncs both ways in the background: pages become notes in a folder, journal days become daily
  notes (matched by date, whatever the file is called), edits on either side reach the other.
- **Built-in terminal client** — `npm run tui` opens a zero-dependency, ncurses-style
  outliner against the same `/api/v1`, straight from this repo.

## ⚙️ Configuration (environment variables)

Rhizome runs with zero configuration. When you want more, everything is an environment variable:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `HOST` | `0.0.0.0` | Interface to bind |
| `DATA_DIR` | `./data` | Where the outline, accounts, attachments + backups live |
| `RHIZOME_ADMIN_USER` | `phil` | Username of the bootstrapped admin account |
| `RHIZOME_ADMIN_PASSWORD` | *(unset)* | If set, creates the admin account on first run and requires login |
| `RHIZOME_INVITE_CODE` | *(unset)* | If set, self-registration requires this invite code |
| `RHIZOME_TOTP_SECRET` | *(unset)* | If set (base32), login also requires a 6-digit TOTP code. Generate with `node server.js --gen-totp` |
| `RHIZOME_OIDC_ISSUER` | *(unset)* | Adds “Sign in with …” through an OpenID Connect provider (Pocket ID, Authentik, Keycloak …), next to the password. Callback: `https://<your host>/api/oidc/callback` |
| `RHIZOME_OIDC_CLIENT_ID` / `RHIZOME_OIDC_CLIENT_SECRET` | *(unset)* | The client registered at that provider (confidential, PKCE is always used) |
| `RHIZOME_OIDC_NAME` | `SSO` | Button label, e.g. `Pocket ID`. No accounts are created: each user links their provider account under Settings → Account |
| `RHIZOME_AGENT_TOKEN` | *(unset)* | Enables the per-node REST API at `/api/v1` for scripts and AI agents (`Authorization: Bearer …` or `?token=…`) |
| `ANTHROPIC_API_KEY` | *(unset)* | Enables the in-app ✨ Ask AI assistant |
| `RHIZOME_AI_MODEL` | `claude-opus-4-8` | Claude model used by Ask AI |
| `RHIZOME_GEOCODER_URL` | public Nominatim | Reverse-geocoder for location pages (coords → address). Point it at a self-hosted Nominatim/Photon for full privacy |
| `RHIZOME_EMBEDDINGS_URL` | *(unset)* | Enables semantic search (`~query`). Point it at a local embedding server — see [INSTALL.md](INSTALL.md#optional-semantic-search-runs-entirely-on-your-machine) for a ready-made Compose block; your notes never leave the host |

> The legacy `TENDRIL_*` names (`TENDRIL_PASSWORD`, `TENDRIL_AGENT_TOKEN`, `TENDRIL_TOTP_SECRET`, `TENDRIL_AI_MODEL`) are still honored as fallbacks.

If you expose Rhizome to the internet, set `RHIZOME_ADMIN_PASSWORD` (and, for open sign-ups,
`RHIZOME_INVITE_CODE`) and put it behind HTTPS — any reverse proxy (Caddy, nginx, Traefik)
works; it's plain HTTP on one port. The full HTTP API is documented in [docs/API.md](docs/API.md).

Create a **write-scoped API key** in the app (Account → API keys) and anything can
drop a thought into your Inbox:

```sh
curl -X POST "https://your-host/api/capture?token=rzk_…" -d "call mom tomorrow"
```

Add `&deviceName=<name>` (or a JSON body `{"text":"…","deviceName":"…"}`) to label the
capture in the page history, so you can tell which device or script added a note:

```sh
curl -X POST "https://your-host/api/capture?token=rzk_…&deviceName=r-cli" -d "call mom tomorrow"
```

## 🤖 Node API (for scripts & AI agents)

A small per-node REST API lives at `/api/v1`, designed for an AI agent collaborating
with you in real time: it reads context in one call, writes surgically by node ID
(so it doesn't clobber what you're typing), and every write broadcasts over SSE —
so the agent's edits appear in your open tab instantly. Authenticate with
`Authorization: Bearer <token>` or `?token=<token>` using `RHIZOME_AGENT_TOKEN`.
Like the rest of the app, it's open when no `RHIZOME_ADMIN_PASSWORD` is set — the token
matters once the app is password-protected. `GET /api/v1` returns a self-describing
endpoint index.

| Method & path | Does |
|---|---|
| `GET /api/v1/doc` | The whole document (agent context) |
| `GET /api/v1/search?q=&limit=` | Matching nodes with their ancestor path |
| `GET /api/v1/nodes/:id` | One node (`?tree=1&depth=N` for the subtree) |
| `GET /api/v1/nodes/:id/children` | A node's direct children |
| `POST /api/v1/nodes` | Create `{parent, text, note?, done?, format?, index?}` |
| `PATCH /api/v1/nodes/:id` | Update `{text?, note?, done?, collapsed?, format?}` |
| `POST /api/v1/nodes/:id/complete` | `{done?}` (defaults to `true`) |
| `POST /api/v1/nodes/:id/move` | `{parent, index?}` |
| `DELETE /api/v1/nodes/:id` | Delete the subtree (recoverable from Trash) |
| `GET /api/v1/journal/today` | Find-or-create today's journal day node (+ its children) |
| `POST /api/v1/capture` | `{text}` (or raw text) → today's journal `Inbox` |
| `GET /api/v1/events` | SSE stream — `{version}` on connect and on every change |

```sh
# create a node, then complete it
curl -s -X POST localhost:3000/api/v1/nodes \
  -H "Authorization: Bearer $RHIZOME_AGENT_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"parent":"root","text":"Drafted by the agent"}'
```

`text` accepts the same inline markup the app uses (`<b>`, `<i>`, `<a href>`, `#tags`);
it's sanitized server-side and again on render. `GET` responses include a derived
`plain` field so an agent never has to parse HTML. Notes: writes use the same
last-writer-wins model as the rest of the app — per-node writes keep the conflict
surface tiny, but it is not a real-time CRDT.

## 🗂️ Where your data lives

Your outline is a single SQLite database — `data/outline.db` (WAL mode, with an FTS5
full-text index). Everything else sits alongside it in `data/`:

| Path | Holds |
|---|---|
| `data/outline.db` | The outline itself (one row per node) |
| `data/accounts.db` | Users, sessions, graphs and memberships |
| `data/files/` | Attachments and pasted images |
| `data/backups/` | Hourly rotating `.db` snapshots (last 40) |
| `data/shares.json` | Share tokens |

Copy the `data` folder and you've backed up everything.

**Upgrading from an older JSON build?** On first launch Rhizome imports an existing
`data/outline.json` into the database once, then renames it to `data/outline.json.migrated`.
Nothing writes back to the JSON file after that.

> **Multi-user graphs:** every account gets its own **isolated document** — create, rename and
> switch between **graphs**, and share any graph with other users for collaborative editing.
> API keys are per-graph and scope-gated, and an admin panel manages users. See
> [docs/API.md](docs/API.md) for the HTTP API.

## 🛠️ Development

The app is plain JS — no build step; edit and refresh. Server-side it's `server.js` plus a
small SQLite store (`db.js`), an accounts store (`accounts.js`) and an op-merge engine
(`opsdoc.js` / `ops.js`); the client is `public/app.js` + `public/app2.js`, with the
Roam-flavored pages/daily-notes/references layer in `public/pages.js`.

```sh
npm run lint          # eslint
npm run typecheck     # tsc --noEmit (JSDoc types)
npm run test:db       # pure-Node store + convergence suites (test:converge, test:ops, …)
```

Browser end-to-end suites (250+ assertions via `puppeteer-core` + headless Chrome) and the
full list of `npm run test:*` suites live in [`tests/`](tests/README.md), with per-suite run
instructions there.

## 🤝 Notes on collaboration

Sharing gives others scoped view/edit access to subtrees, and all devices sync live —
but conflict resolution is last-writer-wins (with additive merging), not a real-time CRDT.
For a single person across devices plus occasional shared lists, that's the sweet spot;
it is not Google-Docs-style simultaneous co-typing.
