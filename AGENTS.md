<!-- AgentSuite:reference:begin -->
Read and follow the shared baseline at `~/GIT/AgentSuite/AGENTS.md` before working here.
If the checkout is elsewhere, locate `AgentSuite/AGENTS.md` beside this repository's main checkout.
The shared `dtp` and `tdtp` definitions, authorization, and installed result apply in every project and worktree; local lane details do not redefine them.
@~/GIT/AgentSuite/AGENTS.md
<!-- AgentSuite:reference:end -->

# Working in NoteMind

- Use NoteMind namespaces for app identifiers, preferences, native helpers and test fixtures.
- Treat committed strokes and point arrays as immutable; drawing caches use their identity.
- Fix small UX defects found during an audit before finishing it.
- Releases: `npm run release` is the dtp lane (README, "Updates, signing and releases"). Sign with the full Developer ID name and the hardened runtime, notarize with the `DisplayMind` profile, never ship an ad hoc build, no Windows Authenticode signing (decided). Windows updating is tested end to end by `windows-update-test.yml` (README, Windows); run it after changes that touch Windows, saving, closing or updates (`-f from=build` before a release), and after publishing with `-f from=<previous tag>`.
- Do not add persistent instructional or diagnostic prose to the drawing pane; use existing controls and requested tooltips.
- **Standing rule: the pen buttons must never break.** `docs/PEN-BUTTONS.md` is the behaviour Sean set and confirmed: lower held + tip = delete, lower double-tap = Undo; upper held + tip = selection box, upper double-tap = Redo; lower tapped then upper held + tip drag = zoom (up in, down out); upper tapped then lower held + tip drag = scroll. A held button alone does nothing, and a held button is a mode until let go. Change it only on Sean's explicit word, with that page and its tests in the same commit. Never weaken, skip or remove `test/pen-buttons-contract.test.cjs`, `test/pen-buttons-app.test.cjs` or `test/pen-buttons-native.test.cjs`; `test/pen-contract-doc.test.cjs` checks they exist. Run them after any change to pen input, the helper, the sheet or event routing, and ship nothing that fails them. Read `pen.log` and the `[pen]` lines in `startup.log` first when a button seems wrong.
- Icons: `assets/icons/` holds the full set (iOS, Android foreground/background/monochrome, desktop, favicons, Apple touch, web 192/512), drawn from `assets/logo.svg` by `node ../MindSuite/tools/make-app-icons.mjs --svg assets/logo.svg --out assets/icons`; rerun it whenever the mark changes. The desktop build input keeps its own tool.

## .nm files: structure and editing in place

Full rules: `docs/NM-FORMAT-v2.md` (version 2). This is the short form for inspecting or changing a `.nm` by hand.

**Inside** (a ZIP, §1–§2):

- `manifest.json`: `format`, `version` (2), `id`, `created`. Nothing else (§2.3).
- `document.md`: the text, Markdown plus the extensions below (§3–§4).
- `img/…`: pictures, drawing previews (SVG), drawing backdrops. `assets/…`: everything attached as a link (§2.6).
- `strokes/<uuid>.sqlite`: one SQLite database per drawing and per inked PDF (§5).

**References.** `![Drawing](img/x.svg){.drawing ink=<uuid>}` and `[Report.pdf](assets/report.pdf){ink=<uuid>}` name `strokes/<uuid>.sqlite`; the uuid is the file name, not stored inside the database. `pages.backdrop` in a database names an `img/` entry. An `ink=` with no file is an empty drawing; a file with no `ink=` is an orphan and is kept until an explicit cleanup (§5.6).

**Markdown extensions** (§4, section number first):

- 4.1 front matter: `---` block with `tags`, `pinned`, `collapsed`, `quickReference`; other keys kept verbatim.
- 4.2 attribute block `{…}` directly after a picture or link; a literal one is written `\{…}`.
- 4.3 `{width=320}` on a picture (16–8192). 4.4 `{.drawing ink=<uuid> docked=false ink-only=true}`.
- 4.5 `{title="…"}` on an attachment link. 4.6 `{ink=<uuid>}` on a PDF link.
- 4.7 `[Title](notemind:<id>)`. 4.8 `==highlight==`. 4.9 `- [ ]` / `- [x]`. 4.10 `<u>underline</u>`.
- 4.11 `^[inline footnote]`. 4.12 `> [!NOTE]` (TIP, IMPORTANT, WARNING, CAUTION). 4.13 `\newpage`. 4.14 `<br>`.
- 4.15 graphic fences with optional `width: N`; 4.16 ```` ```timeline ```` is the only kind.

**Before touching a file: close it in NoteMind.** While a document is open NoteMind edits a working copy in `<userData>/open/<manifest id>/` (userData: `%APPDATA%\NoteMind`, `~/Library/Application Support/NoteMind`, or `NOTEMIND_DATA`) with a lock file and `working.json`, and packs it back into the `.nm` (§7). That folder holds only what is being edited (`document.md`, the stroke databases of drawings that were opened, newly added files); pictures and attachments are read straight from the `.nm` and are not there. If that folder exists for your file, NoteMind has it open or crashed with unsaved changes; do not edit the `.nm` behind it.

**Unpack, edit, repack** (a full rewrite, always valid; work on a copy):

```sh
# Windows (PowerShell or cmd: tar is C:\Windows\System32\tar.exe, bsdtar, and reads ZIP;
# in Git Bash call that path, Git's own GNU tar cannot) and macOS
mkdir work
tar -xf Note.nm -C work          # macOS also: unzip Note.nm -d work
tar -tvf Note.nm                 # list; macOS also: unzip -lv Note.nm
```

Both tools read the last central directory, so they see the current state of a file NoteMind has appended to (§2.7). Repack with these rules (§2.1): `manifest.json` first, `document.md` second, both deflated; `strokes/` and `img/` stored (method 0); no directory entries; no `-wal`/`-shm`/`-journal` files; no ZIP64, no encryption, no archive comment; write to a temporary name and rename. `Compress-Archive` and Finder's Compress break these rules. Save this as `pack-nm.cjs` outside the repo (Node 22+, both platforms):

```js
// node pack-nm.cjs <folder> <out.nm>
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const [dir, out] = process.argv.slice(2);
const rank = n => n === 'manifest.json' ? 0 : n === 'document.md' ? 1 : n.startsWith('strokes/') ? 2 : n.startsWith('img/') ? 3 : 4;
const walk = d => fs.readdirSync(path.join(dir, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(d + e.name + '/') : [d + e.name]);
const names = walk('').filter(n => /^(manifest\.json|document\.md|strokes\/[\w-]+\.sqlite|(img|assets)\/[\w./ -]+)$/.test(n)).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
const parts = [], central = []; let offset = 0;
for (const name of names) {
  const data = fs.readFileSync(path.join(dir, name)), deflate = rank(name) < 2, body = deflate ? zlib.deflateRawSync(data) : data;
  const n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(deflate ? 8 : 0, 8); h.writeUInt32LE(0x00210000, 10);
  h.writeUInt32LE(zlib.crc32(data), 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(offset, 42);
  parts.push(h, n, body); central.push(c, n); offset += 30 + n.length + body.length;
}
const cd = Buffer.concat(central), end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(names.length, 8); end.writeUInt16LE(names.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
fs.writeFileSync(out + '.tmp', Buffer.concat([...parts, cd, end])); fs.renameSync(out + '.tmp', out);
```

`node pack-nm.cjs work Note.nm`, then check with `tar -tvf Note.nm` (or `unzip -tq Note.nm`). The script skips names the format does not allow, so `working.json` and WAL files never get in.

**Changing one entry by append** is what NoteMind's own pack does (§2.7, §7.3): after the existing end-of-central-directory record, write the new entry (local header and data), flush, then a complete new central directory (every live entry once, the replaced one at its new offset) and a 22-byte EOCD with no comment, flush. Nothing before the old end is touched; the old copy becomes dead space until NoteMind compacts at 50 % dead space. By hand, prefer the full rewrite above.

**Editing strokes** with any SQLite tool, on the unpacked `strokes/<uuid>.sqlite` (§5):

```sh
# macOS
sqlite3 work/strokes/<uuid>.sqlite "PRAGMA application_id; PRAGMA user_version; SELECT page_id, count(*), sum(point_count) FROM strokes GROUP BY page_id;"
# Windows or macOS (Node 22.5+)
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);db.exec('PRAGMA foreign_keys=ON');console.log(db.prepare('SELECT page_id,count(*) strokes,sum(point_count) points FROM strokes GROUP BY page_id').all());db.exec('PRAGMA journal_mode=DELETE; VACUUM');db.close()" work/strokes/<uuid>.sqlite
```

- Keep `application_id` = `0x4E4D494B` (1313687883), `user_version` = 1, `page_size` = 4096, and exactly the tables `meta`, `pages`, `strokes` and the index `strokes_order` (§5.1–§5.2). No views, triggers or extra tables.
- Leave the file in `journal_mode=DELETE` and `VACUUM` it before packing; never pack a `-wal` or `-shm` file.
- Run `PRAGMA foreign_keys=ON` in your session, or delete a page's strokes yourself: it is off by default and the format does not rely on it (§5.6).
- `order_index` is the z-order and is unique per page; gaps are fine. To insert between two strokes use a free number, or renumber in two passes (the unique index rejects a transient duplicate).
- `color` is `#rrggbb` with the letter case as captured; do not normalise it, stroke fingerprints cover it (§5.3).
- Committed strokes are immutable: to change one, delete the row and insert a new row; do not update `points` in place. `points` is little-endian float64 `x, y` (`format` 1) or `x, y, pressure` (`format` 2), `length(points)` = 16 or 24 × `point_count`, and `x0..y1` are the bounds of the points (§5.4).
- `meta.kind` (`"pane"` or `"pdf"`, JSON-quoted) must stay; a pane has exactly page 0 (§5.3, §5.6).

**Standalone `.md` / `.markdown` files are Markdown mode (§8.1), not NoteMind documents.** Only standard Markdown applies: CommonMark plus GFM (tables, task items, strikethrough, autolinks, `[^1]` footnotes, `> [!NOTE]` alerts, `<br>`), front matter kept verbatim. None of the extensions above are interpreted, offered or written there (a timeline fence is a code block, `{…}` is text), nothing in the file is rewritten, saving is a plain atomic write of the text, and NoteMind creates no `notemind.json` or stroke files. A version 1 `<name>.assets/` with `notemind.json` and `.svg.json` strokes is left untouched. Extensions exist only after "Convert to NoteMind note", which writes a `.nm` and leaves the `.md` alone; a `.md` taken into a project becomes a note.

**Projects (`.wmpr`).** A project is the same kind of ZIP, holding many notes flattened, not nested (§8.2): `project.json` (format `notemind-project`, version 3, `id`, `created`, and `items`, the sidebar tree of notes, files and groups with `name`, `hidden`, `collapsed`), `notes/<note-id>/…` (each note laid out exactly like the inside of a `.nm`, its manifest `id` equal to the folder name) and `files/<file-id>/<name>` (any other file). A file starting with `PK` is a container; one starting with `{` is an old linking-JSON project, converted on first save. Renaming or reordering touches only `project.json`. Everything above applies: close the project first (its working copy is `<userData>/open/<project id>/`, holding only the notes open right now; a note's folder is removed as soon as the note is closed), unpack with `tar -xf`, edit, and repack with the same rules. `pack-nm.cjs` as written refuses project names: for a project, allow `project.json`, `notes/<uuid>/…` and `files/<uuid>/<name>` in its filter, list `project.json` first, and deflate `project.json` and each note's `manifest.json` and `document.md`. Limits: 65,535 entries, 1.5 GiB of content, 3 GiB file, no ZIP64. Do not add a note's entries without adding its item to `project.json` (it would only show up at the end of the list), and do not change a note's folder name without changing its manifest `id` and every `notemind:` link to it.

**Do not:** change or drop the manifest `id` (it is what `notemind:` links and the working copy key on); edit a `.nm` while it is open in NoteMind; rename a `strokes/` file without changing its `ink=` (or the reverse); delete an `img/` file a `pages.backdrop` names; put stroke data, `strokes=` or JSON `ink='{…}'` (version 1 forms) into `document.md`; add files outside the five names above; hand-edit `document.md` with an editor that changes its line endings or strips its byte order mark.
