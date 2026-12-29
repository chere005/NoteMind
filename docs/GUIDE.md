# NoteMind guide

The long version of the [README](../README.md): everything it used to say.

Bringing paper notes and a Wacom tablet to Markdown files. A desktop Notepad application with a visual/Markdown editor, a folder and project sidebar, and integrated drawing and camera panes. The sidebar can be resized and adapts to small windows; Lists, Insert and Format group writing actions; the capture pane owns its source and device menu.

## Run

Install Node.js and Python, then `npm install`, `npm run build`, and `npm start`.

The portable Windows application is `dist/NoteMind/NoteMind.exe`. On Linux, launch `dist/NoteMind/NoteMind` and keep the generated runtime files alongside it. On Apple Silicon macOS the default build creates `dist/NoteMind/NoteMind.app` and `NOTEMIND_MAC_ARCH=x64 npm run build` creates `dist/NoteMind-x64/NoteMind.app` for Intel. Both are signed with the Developer ID and the hardened runtime (a build without that certificate is signed ad hoc and cannot be released); `npm run package:update` notarizes both. Windows has an installer and Linux has AppImages for x86_64 and arm64 (see [docs/RELEASING.md](RELEASING.md)).

The app logo lives in `assets/logo.svg`. The build renders its master PNG and platform icons from that source.

## Included

- Projects: a name plus files and folders, kept in a `.nmpr` file that saves itself on every change and opens in its own window, with a Default Workspace that shows loose files and sections in Documents/NoteMind (Remove from Project hides an item, Hidden Items brings it back), twelve recent files and twelve recent projects, rename by file, and Undo for adding or removing a project's files and folders. Older `.wm` workspace files convert to `.nmpr` when opened, and older `.wmpr` projects are renamed to `.nmpr` when opened. Older projects kept only in the local registry become project files in Documents/NoteMind Projects. Folder and file links, hidden sections, content search, live folder refresh, drag reordering and moving, rename, duplicate, Trash, and file-operation undo/redo.
- Document tabs, close/reopen, reordering, session restoration, resizable panes, and input-only layout.
- A footer with the word count of visible words, last-saved time and a 50–200% page zoom that is remembered. Autosave with external-change protection, recoverable drafts, automatic titles, and a global Ctrl+Alt+N quick-note shortcut.
- A text style picker in both editing modes: Body, Heading 1–6, Quote, Code Block, Bulleted List, Numbered List, and Checklist. Inline highlights and selection annotations, callouts, citations and numbered footnotes, collapsible headings, document undo/redo, and find within the current Notepad. Markdown source is coloured like the rendered page (headings, links, code, quotes, lists). Insert → Date inserts the long date; the format chosen last is the default until its window closes.
- Editing keys through one shortcut table and a Format menu: Ctrl+B/I/U, Ctrl+Shift+X, Ctrl+1–6 headings, Ctrl+7 body, Ctrl+Q quote, Ctrl+8 code block, Ctrl+Shift+L list, Ctrl+]/[; underline, strikethrough and inline code on the toolbar. Run Python is F5.
- Find and Replace as a floating card (match case, whole word, Replace All as one Undo, F3, Ctrl+H, Use Selection for Find). Move Section Up/Down, collapse and expand all headings, quote continuation, and auto-pairing in code blocks.
- Paste of an HTML-only clipboard becomes Markdown, a pasted or dropped picture is added to the Notepad, dropped Notepads and documents open, and the context menus have Cut, Copy, Copy as Markdown (the selection, or the whole Notepad), Paste, Select All and spelling suggestions.
- File → Open Recent and Projects → Open Recent, tab-wheel switching, the file actions in the tab menu, and each tab reopening at the same words.
- File → Export → Export as PDF… lets you page through the preview, choose A4 or Letter, adjust orientation and margins, add page numbers and remove picture backgrounds. Picture size gives every picture the same longest side (Small, Medium, Large or your own). Picture compression saves pictures as JPEG, which makes a photo-heavy note far smaller. F1 lists every menu shortcut. Help → Quick Reference opens a Notepad that refreshes after an update.
- Notes-style tables: immediate 2×2 insertion, row/column handles, add/delete/reorder, inline formatting, HTML and tab-separated copy/paste, and text conversion. Tab moves across entries; Return moves down; Shift+Return inserts a line break; Escape exits the table. Drag a handle to reorder, or use its menu. Delete clears a selected row/column before removing it on the next press.
- Pinned Notepads, tags, saved smart filters, title/date sorting, links between Notepads, persistent Recently Deleted, and version preview/restoration.
- Select an embedded picture for resize and rotate controls, or use its context menu to crop it. Edits make a new picture, so other uses of the original stay unchanged and the edit can be undone.
- Right-click a page scan to remove its paper cast and faint show-through, then open the writing on white, cream or dark Tablet paper. The original image stays unchanged until you save the Tablet edit.
- Embedded file attachments, inline PDF previews, an attachment browser, and multipage scans assembled from kept camera pages or pictures. Image and handwriting text is indexed offline for search.
- An extended Wacom display can show the drawing pane while its interactive mirror remains in the main window. The drawing-location icon switches between this window and the whole extended Wacom display. The right pane keeps full-size live controls and fits only the shared page. New drawing pages use A5 proportions. The orientation menu beside Paper can rotate the tablet menu bars with the page, accounting for the display orientation already set by the operating system. The tablet close button closes that window for the session; the chosen drawing location returns on the next launch. An enabled Wacom opens with the workspace immediately. Buttons show tooltips under the pen as well as the mouse. Right-click selects, moves or resizes ink without changing the drawing tool. On macOS, NoteMind requests Input Monitoring and opens its System Settings pane when access is missing.
- The native tablet subsystem, pressure, palm rejection and device mapping. Pen, Eraser, Select, colour swatches and the width dropdown are directly on the drawing bar. The [pen buttons](PEN-BUTTONS.md) say exactly what each side button does: delete, select, Undo, Redo, zoom and scroll. Mouse and pen can both draw or move selected ink. Clear Sheet has its own button.
- Persistent drawing sheets, paper types/spacing/colours, image backgrounds, editable graphics pane round trips, drawing files, project and document attachments, SVG/PNG exports, and copying selected drawings. Incoming graphics always land in a docked pane. See [drawing panes](DRAWING.md).
- Camera devices per tab, live and still tabs, editable annotations, hold, keep page, rotation, aspect cropping, selection movement/resizing, page corners and perspective correction, zoom, transparent writing captures, image captures, and rescanning drawing backgrounds. Captures from a live source clear the captured ink with one-step undo; Raw keeps the ink.
- A document viewer in the drawing pane for PDF, DOCX, and images: selections, text and picture extraction, background removal, fit/zoom, PDF search and page navigation, image rotation, and conversion to a new Notepad. Word displays a semantic, reflowed document.
- Offline text recognition with editable review, detected text positions, English and Japanese recognition, cancellation, insertion into the current or a new Notepad, and automatic reading of scanned PDF pages.
- DOCX and PDF import/export, including headings, paragraphs, lists, links, tables, pictures, and page-size choices.
- Saved `.py` scripts run through Python with streamed output and a Stop command. The interpreter can be selected in Tools.

## Documents

New Notepads and drawings use `.nm`; existing `.wm` and version 1 `.nm` files still open and convert to version 2 the first time they are saved. A version 2 `.nm` is a ZIP with `manifest.json`, `document.md`, pictures in `img/`, attachments in `assets/`, and one SQLite database per drawing or inked PDF in `strokes/`. Saving packs through a working folder under the data folder (`open/`) and appends only what changed; Library, Compact File… rewrites a file without its dead space. Projects use `.nmpr` (a `.wmpr` opens and is renamed). The format is specified in [docs/NM-FORMAT-v2.md](NM-FORMAT-v2.md).

NoteMind stores Notepads as local files in Documents/NoteMind or wherever you save them. It has no built-in cloud sync or account sign-in.

Passwords are opt-in. File → Notepad Password protects a `.nm`; Projects → Project Password protects a whole project with one password, which New Project can also set. A protected project's file is named `Protected Project` and its real name shows only after the password. Names, contents and structure are encrypted, the password is asked again eight hours after it was given and whenever a protected Notepad is shown again after leaving it (another tab or another app; it stays open behind a cover, with its changes kept, and a copy of it asks too), and a forgotten password cannot be recovered. A small lock follows the name of a protected Notepad or project wherever it is listed. See [section 11 of the format](NM-FORMAT-v2.md#11-password-protection).

When you share the Documents/NoteMind folder between machines, include the project files. Welcome and the Projects menu discover `.nmpr` and older `.wmpr` files automatically. Each project file at the top level stands alone. A subfolder with a project file belongs to that project. Other folders are sections of the Default Workspace. Counts include visible files in nested sections even when collapsed. Legacy projects use the links in their file, and container projects use their stored groups and notes.

On upgrade from 1.66, NoteMind replaces a local Default Workspace link to the whole document folder with links to its loose files and sections. It keeps hidden items and outside links. Discovery leaves project files and notes untouched.

Plain `.md`, `.txt`, and `.py` files open and save directly. A Notepad saved as Markdown puts its pictures and attached files in a `<name>.assets` folder beside the file, with ordinary links. A PDF keeps its pen marks, drawn into its pages; a drawing becomes a picture. If something cannot go along, such as strokes you could still edit, picture sizes or tags, NoteMind lists it before it writes anything, and the `.nm` keeps it all. If a file does not have your latest changes, because a `.md` cannot hold them, the file is read only, another program changed it or its disk is full, a bar above the page says so until it is saved, and closing the tab or NoteMind names the file. If another program deletes a picture or file that an open `.md` links to, the bar names it and Put Back writes it to its place again. Converting, importing or saving a `.md` as `.nm` takes in the files it links to in its own folder and the folders in it, and names every other one before it writes anything; those stay links. Only saved `.py` files can run. The editor switches between visual and Markdown modes. The formatting bar stays visible in both modes; the Notepad menu and context menu also expose writing tools.

File → Open shows Word, PDF, and image documents in the right pane. Convert makes a new Notepad; the input file stays intact. File → Import Word or PDF imports directly into a new Notepad. PDF import can retain page images for visual fidelity, editable text, or both. File → Export Word / Export PDF writes a separate document. Word support uses DOCX. Text recognition is local and supports review and correction; handwriting accuracy depends on the input.

**Text recognition engine.** Offline PaddleOCR models run through ONNX Runtime in a worker thread; see [docs/OCR.md](OCR.md).

Drawing sheets, camera pages, project membership, and window layout persist locally. Drafts, version snapshots, the searchable library, and deleted-item recovery copies live in the application's data directory. A failed or conflicting autosave leaves a recoverable draft and a visible status message. Named workspace files save their membership changes automatically.

## Releasing

See [docs/RELEASING.md](RELEASING.md) (`npm run release` is the whole lane: sign, notarize, publish, install).

## Checks

`npm test` runs every `test/*.test.cjs`; the Electron and native probes beside them are described in [docs/TESTING.md](TESTING.md). The source layout is in [docs/ARCHITECTURE.md](ARCHITECTURE.md) and the documentation index is [docs/README.md](README.md).

`node scripts/install-preview.cjs` installs the built app at `~/Applications/NoteMind Preview.app` without launching it or replacing the normal app. Preview uses its own bundle identity and stores all of its data and documents under `~/Documents/NoteMind Preview`.
