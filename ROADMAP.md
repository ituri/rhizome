# Rhizome Roadmap 🌱

> **Pflege-Regel:** Diese Datei wird bei **jeder** Feature-Änderung aktualisiert —
> wenn ein Feature umgesetzt wird (→ Status auf ✅, Datum ergänzen) **oder**
> wenn entschieden wird, es *nicht* zu bauen (→ nach „Bewusst nicht geplant"
> verschieben, mit kurzer Begründung).

Diese Roadmap listet Features, die Roam Research bietet und Rhizome noch nicht —
priorisiert nach *Community-Nachfrage × Passung zu Rhizomes Philosophie*
(zero runtime deps, ein Prozess, eine SQLite-Datei, single-owner).

Der vollständige Ist-Stand steht in [docs/FEATURES.md](docs/FEATURES.md).

Status: ⬜ geplant · 🚧 in Arbeit · ✅ umgesetzt · ❌ verworfen

---

## Phase 1 — Roam-Killerfeatures, die sauber ins Modell passen

| Status | Feature | Kern | Notiz |
|---|---|---|---|
| ⬜ | **Spaced Repetition / Flashcards** | `{{card}}`-Marker, SM-2-Intervalle als Block-Attribute, Review-Ansicht (`#/review`) | Höchster Hebel: meistgefeiertes Roam-Feature, fehlt komplett, 100 % lokal/zero-dep |
| ✅ | **Query Builder mit Ergebnis-Views** | Visuelles Query-Bauen + Tabellen-/Kanban-/Kalender-Rendering der Treffer | Umgesetzt 2026-07-26. (1) Feld-Operatoren der Such-DSL in die Live-`{{query}}` gehoben: `{is:todo}`, `{has:image}`, `{created:7d}`, `{date:this week}`, … (geteilte `nodeMatchesCond`), kombinierbar mit `{and/or/not/between}` und Ref-/Datums-Matches. (2) Ergebnis-Views via `{view:table\|board\|calendar}`. (3) Visueller Builder (`querybuilder.js`, Command Palette → „Insert query…") mit Live-Preview. Test: `tests/test-query.js` |
| ✅ | **Live Hover-Preview** | Editierbare Vorschau über `[[links]]` / `((refs))` beim Hover | Umgesetzt 2026-07-21 (`public/preview.js`): editierbare Transklusion des Ziels, synct über den Op-Pfad; nur bei echtem Pointer (hover), abschaltbar |
| ✅ | **Globale Command Palette** | Fuzzy-Zugriff auf alle Aktionen (Alt+Shift+P) | Umgesetzt 2026-07-21 (`public/palette.js`): gruppierte Befehle, Fuzzy-Filter; Alt+Shift+P (Ctrl+P/Ctrl+Shift+P sind belegt; Print bleibt und ist zudem als Befehl drin) |

## Phase 2 — Zeit & Struktur

| Status | Feature | Kern | Notiz |
|---|---|---|---|
| ⬜ | **Reminders / recurring / Uhrzeiten** | Uhrzeit- & Wiederholungs-Erweiterung der Datums-Pills; Zustellung über SSE-Hub + Web-Push | Löst zwei `❌` aus FEATURES.md, ohne SMTP |
| ✅ | **Version History browsen** | „Verlauf ansehen/wiederherstellen" | Bereits umgesetzt (Bestand vor Roadmap): seitenbasierte Snapshots (server, debounced ~45s, 60/​Seite), Ansehen + Inline-Diff + Restore in Web (Menü + Palette) und iOS (`PageHistoryView`). Granularität ist pro Seite, nicht pro Block/Op-Log |
| ⬜ | **SmartBlocks-light** | Templates mit Variablen (`<%DATE%>`, `<%CURSOR%>`, Prompts) | Zero-dep, großer Workflow-Gewinn |

## Phase 3 — Visualisierung & Medien

| Status | Feature | Kern | Notiz |
|---|---|---|---|
| ⬜ | **Graph-View** | Zero-dep SVG/Canvas-Force-Layout aus dem Backlink-Graphen | Roams ikonisches Feature, hoher „Wow"-Wert |
| ⬜ | **PDF-Highlights → Blocks** | PDF-Viewer, Markierungen werden zu verlinkten Blocks | Researcher-Workflow, client-seitig aufwändig |
| ✅ | **Web-Clipper** | Firefox-Extension, clippt die Seite als Link unter einen frei wählbaren Node | Umgesetzt 2026-07-21 (eigenes Repo `~/dev/rhizome-clipper`): MV3, schreibt über `/api/v1` (rzk-Key), Ziel-Node + Server frei konfigurierbar |
| ✅ | **Obsidian-Sync** | Obsidian-Plugin, synct Seiten und Journal-Tage in beide Richtungen, im Hintergrund | Umgesetzt 2026-12-27 (eigenes Repo `~/dev/rhizome-obsidian`): Seiten ↔ Ordner `Rhizome/`, Tage ↔ Daily Notes (per Datum erkannt, egal welches Namensformat; mehrere Dateien pro Tag gehen), keine IDs im Markdown (Zuordnung im Plugin-Zustand), SSE + Datei-Events, läuft auf genau einem Gerät. Server: `POST /api/v1/ops` (Delta-Sync mit API-Key). Test: `tests/test-v1-ops.js` + Suite im Plugin-Repo |
| ✅ | **Single Sign-on (OIDC)** | Anmeldung über einen OIDC-Anbieter wie Pocket ID, zusätzlich zum Passwort, in Web und iOS-App | Umgesetzt 2026-12-30: `oidc.js` (ohne Abhängigkeiten; PKCE, Prüfung des ID-Tokens gegen JWKS), keine Konten per SSO angelegt, Verknüpfen unter Einstellungen → Account, iOS über `ASWebAuthenticationSession` + `rhizome://oidc` mit einmaligem Code und Verifier. Passwort bleibt (App Store, Zugang ohne Homelab). Test: `tests/test-oidc.js` |
| ⬜ | **LaTeX / Math-Rendering** | `$$…$$` rendern | Nur wenn eine gekapselte Client-Lib akzeptiert wird (Bruch mit zero-dep → bewusste Entscheidung) |
| ⬜ | **Mermaid / Diagramme** | Diagramm-Blocks | Wie LaTeX: Dependency-Abwägung nötig |

---

## Bewusst nicht geplant

Diese Roam-Features kollidieren fundamental mit Rhizomes Kern und bleiben Nicht-Ziele.
Rhizome adressiert die Nische stattdessen über **MCP + REST-API**.

| Feature | Warum nicht |
|---|---|
| **Plugin-/roam-js-Ökosystem** | Widerspricht „zero runtime deps, ein Prozess" |
| **Multiplayer / Echtzeit-Kollaboration** | Single-owner-Modell by design; Rhizome nutzt Last-writer-wins + additives Merging |
| **Editierbare Tabellen / Attribut-Tabellen** | Sizable Feature, Workflowy-Parität — vorerst außerhalb des Fokus |
| **Audio-Aufnahme (+ Transkript)** *im Web* | Native Web-Aufnahme passt schlecht zu zero-dep. **Gibt es aber in der iOS-App** (seit 2026-07-25, `ituri/rhizome-app`): On-Device-Diktat via `SpeechAnalyzer`/`SpeechTranscriber`, transcript-only → schreibt reinen Text in den Node, daher **kein Web-/Server-Änderungsbedarf**. Web bleibt bei Nicht-Ziel für native Aufnahme |
