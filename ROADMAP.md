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
| ✅ | **SmartBlocks-light** | Templates mit Variablen (`<%DATE%>`, `<%CURSOR%>`, Prompts) | Umgesetzt 2026-12-30: `<%DATE%>` (auch `:+1`, `:-1`, `:tomorrow`, `:yesterday`), `<%TIME%>`, `<%INPUT:Frage%>` (gleiche Frage nur einmal), `<%CURSOR%>`. In `#template` beim Einfügen (Datum = heute) und im `#daily-template` (Datum = der Tag; ohne Rückfrage; ein anderer, noch nicht vorhandener Tag wird Text statt Link, sonst legte jeder Tag den nächsten an). Web, Server und iOS (ab App 0.4.54, nur Daily-Template – die App fügt keine `#template` ein). Test: `tests/test-template-vars.js` |

## Phase 3 — Visualisierung & Medien

| Status | Feature | Kern | Notiz |
|---|---|---|---|
| ✅ | **Graph-View** | Zero-dep SVG/Canvas-Force-Layout aus dem Backlink-Graphen | Roams ikonisches Feature, hoher „Wow"-Wert — umgesetzt: `public/graph.js` (`#/graph`), Test `tests/test-graph.js` |
| ⬜ | **PDF-Highlights → Blocks** | PDF-Viewer, Markierungen werden zu verlinkten Blocks | Researcher-Workflow, client-seitig aufwändig |
| ✅ | **Web-Clipper** | Firefox-Extension, clippt die Seite als Link unter einen frei wählbaren Node | Umgesetzt 2026-07-21 (eigenes Repo `~/dev/rhizome-clipper`): MV3, schreibt über `/api/v1` (rzk-Key), Ziel-Node + Server frei konfigurierbar |
| ✅ | **Obsidian-Sync** | Obsidian-Plugin, synct Seiten und Journal-Tage in beide Richtungen, im Hintergrund | Umgesetzt 2026-12-27 (eigenes Repo `~/dev/rhizome-obsidian`): Seiten ↔ Ordner `Rhizome/`, Tage ↔ Daily Notes (per Datum erkannt, egal welches Namensformat; mehrere Dateien pro Tag gehen), keine IDs im Markdown (Zuordnung im Plugin-Zustand), SSE + Datei-Events, läuft auf genau einem Gerät. Server: `POST /api/v1/ops` (Delta-Sync mit API-Key). Test: `tests/test-v1-ops.js` + Suite im Plugin-Repo |
| ✅ | **Single Sign-on (OIDC)** | Anmeldung über einen OIDC-Anbieter wie Pocket ID, zusätzlich zum Passwort, in Web und iOS-App | Umgesetzt 2026-12-30: `oidc.js` (ohne Abhängigkeiten; PKCE, Prüfung des ID-Tokens gegen JWKS), keine Konten per SSO angelegt, Verknüpfen unter Einstellungen → Account, iOS über `ASWebAuthenticationSession` + `rhizome://oidc` mit einmaligem Code und Verifier. Passwort bleibt (App Store, Zugang ohne Homelab). Test: `tests/test-oidc.js` |
| ✅ | **Query-Ansichten mit Attributen** | Tabelle mit Attribut-Spalten, Board nach Attribut | Umgesetzt 2026-12-30: `{view:table}` zeigt die Attribute der Treffer als Spalten (häufigste zuerst, höchstens 5) oder `{cols:A, B}`; `{view:board} {group:Status}` bildet Spalten nach Wert, „No Status“ zuletzt. Test: `tests/test-query.js` |
| ✅ | **Live-Queries in der iOS-App** | `{{query:…}}` in der App auswerten statt als Text zeigen | Umgesetzt 2026-12-30 (App 0.4.54): Swift-Port der Web-Engine (`Sources/RhizomeKit/LiveQuery.swift`) mit Liste, Tabelle, Board, Kalender, `{cols:}` und `{group:}`; gegen den Web-Code mit 55 Queries und 38 Datumsausdrücken abgeglichen. Abweichungen: `is:shared` nicht unterstützt (Hinweis im Block), Woche beginnt fest Montag. |
| ✅ | **Seiten zusammenführen** | Umbenennen auf einen vorhandenen Titel führt zusammen (Roam) | Umgesetzt 2026-12-30: nach Rückfrage wandern die Punkte ans Ende der Zielseite, Notiz, Links und Mirrors ziehen mit; Tage werden nie wegfusioniert. Ablehnen nimmt die Umbenennung zurück. Test: `tests/test-block-alias-merge.js`, `tests/test-pages.js` |
| ✅ | **Block-Ref mit eigenem Text + Zähler** | `[Text](((id)))` und Referenzzahl am Block | Umgesetzt 2026-12-30: gespeichert als normaler Link auf den Block (alle Clients und Sanitizer kennen ihn), beim Bearbeiten `[Text](((id)))`; referenzierte Blöcke zeigen ihre Anzahl, ein Klick öffnet den Block mit „Linked from“. Test: `tests/test-block-alias-merge.js` |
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
