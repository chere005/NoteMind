# Architecture

NoteMind is an Electron app written in plain JavaScript (CommonJS `.cjs` in the main process and workers, browser scripts in the renderer) with a TypeScript/React tablet and welcome UI bundled by esbuild.

## Processes

- **Main** (`src/main/main.cjs`): windows, menus, IPC, files, library, updater, Python, input monitoring. It loads `src/preload/preload.cjs` into every window and `src/renderer/index.html` as the editor page.
- **Renderer**: `index.html` loads about fifty plain scripts in a fixed order (`notes-*.js`, `renderer.js`, shared UMD files) plus `generated/tablet-bundle.js` (the drawing, camera and reference panes in React). Many scripts are UMD: they set `module.exports` and also run through `<script>`.
- **Workers**: archive (`archive/archive-worker.cjs`), pack (`archive/nm-pack-worker.cjs`), sheet persistence, PDF reference jobs, Word preview and export, scan PDF, OCR (`helpers/text-ocr/worker.mjs`), plus hidden converter windows for documents and images (`document/`), and browser workers built into `generated/`.

## `src/` folders

| Folder | Holds |
| --- | --- |
| `main/` | Application lifecycle, windows, library and notes IPC, projects and workspaces, recents, file actions and guarded writes, Python, updaters, input monitoring, quick reference |
| `preload/` | The two preload scripts |
| `renderer/` | The editor page, welcome page, stylesheets, `notes-*.js` editor modules, sidebar, tooltips, the tablet and welcome entry points |
| `shared/` | Code loaded both by `require` (main, workers, tests) and by `<script>` (renderer): graphics pane, asset admission, Markdown footnotes and mode model, timeline and graphic blocks, syntax highlighting, TIFF |
| `archive/` | The `.nm` container: ZIP reader and writer, pack, working copy sessions, recovery, projects (`nm-*`), the v1 codec and raw-asset spool (`archive-*`), Markdown files and metadata, stroke databases |
| `ink/` | Drawing sheets and strokes: sheet store and persistence, ink identity, selection, history, export, page overview |
| `pdf/` | PDF reference, ink, import and text |
| `word/` | Word import, export and the bounded preview |
| `camera/` | Camera sessions, scan pages and PDFs, paper cleanup |
| `ocr/` | OCR engine, pipeline and host, image index, image search |
| `document/` | Document conversion IO and workers, asset sessions, the renderer-side bridge `document-bridge.js` |
| `print/` | Print preview and staging |
| `pad/` | The Wacom pad host |
| `tablet/` | The tablet UI and the native pen subsystem (TypeScript) |
| `assets/` | Application icons |
| `generated/` | esbuild outputs (some tracked, some ignored); never edit |
| `vendor/` | Patched PDF.js (`scripts/pdfjs-patch.cjs`) |
| `helpers/` | Native pen helpers and the OCR models |

`generated/` is produced by `scripts/build-documents.cjs` and `scripts/build-tablet.cjs`; the worker bundles in it are ignored by Git and made by `scripts/build-workers.cjs`, which the build, `npm start` and the hidden app checks run, so a fresh checkout works without a build. `scripts/build.cjs` syntax-checks every script under `src/` and copies `src/` whole into the packaged app, so the folders ship as they are.

Paths that cross folders are relative requires, relative `<script>` and `<link>` paths in the HTML, and `path.join(__dirname, …)` loads of the icon, preload, HTML pages and helpers. Worker URLs built in the renderer (`new URL('../generated/…', document.baseURI)`) are relative to `renderer/index.html`.

## Where state lives

Documents are visible files. Application state, drafts, versions, the library and the working copies of open documents (`open/<id>/`) live under the user data folder. Drawing strokes live in one SQLite database per drawing inside the `.nm` (`strokes/`); the working copy holds the unpacked database while the file is open. See [NM-FORMAT-v2.md](NM-FORMAT-v2.md) §5 and §7.
