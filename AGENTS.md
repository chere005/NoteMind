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
- Releases: `npm run release` is the dtp lane (`docs/RELEASING.md`). Sign with the full Developer ID name and the hardened runtime, notarize with the App Store Connect key when `ASC_KEY_ID` and `ASC_ISSUER_ID` are set, else with the `DisplayMind` profile, never ship an ad hoc build, no Windows Authenticode signing (decided). Windows updating is tested end to end by `windows-update-test.yml` (`docs/RELEASING.md`, Windows); run it after changes that touch Windows, saving, closing or updates (`-f from=build` before a release), and after publishing with `-f from=<previous tag>`.
- Do not add persistent instructional or diagnostic prose to the drawing pane; use existing controls and requested tooltips.
- **Standing rule: the pen buttons must never break.** `docs/PEN-BUTTONS.md` is the behaviour Sean set and confirmed: lower held + tip = delete, lower double-tap = Undo; upper held + tip = selection box, upper double-tap = Redo; lower tapped then upper held + tip drag = zoom (up in, down out); upper tapped then lower held + tip drag = scroll. A held button alone does nothing, and a held button is a mode until let go. Change it only on Sean's explicit word, with that page and its tests in the same commit. Never weaken, skip or remove `test/pen-buttons-contract.test.cjs`, `test/pen-buttons-app.test.cjs` or `test/pen-buttons-native.test.cjs`; `test/pen-contract-doc.test.cjs` checks they exist. Run them after any change to pen input, the helper, the sheet or event routing, and ship nothing that fails them. Read `pen.log` and the `[pen]` lines in `startup.log` first when a button seems wrong.
- Icons: `assets/icons/` holds the full set (iOS, Android foreground/background/monochrome, desktop, favicons, Apple touch, web 192/512), drawn from `assets/logo.svg` by `node ../MindSuite/tools/make-app-icons.mjs --svg assets/logo.svg --out assets/icons`; rerun it whenever the mark changes. The desktop build input keeps its own tool.

## .nm files: structure and editing in place

Rules: `docs/NM-FORMAT-v2.md` (section numbers below). Short form for inspecting or changing a file by hand.

**Inside a `.nm`** (a ZIP, §2): `manifest.json` (`format`, `version` 2, `id`, `created`); `document.md` (Markdown + extensions, §3–§4); `img/…` (pictures, drawing previews, backdrops); `assets/…` (anything attached as a link); `strokes/<uuid>.sqlite` (one database per drawing or inked PDF, §5).

**References.** `![Drawing](img/x.svg){.drawing ink=<uuid>}` and `[Report.pdf](assets/report.pdf){ink=<uuid>}` name `strokes/<uuid>.sqlite` (the id is only the file name). `pages.backdrop` names an `img/` entry. `ink=` without a file is an empty drawing; a file without `ink=` is an orphan, kept until an explicit cleanup (§5.6).

**Extensions** (§4.x): 1 front matter (`tags`, `pinned`, `collapsed`, `quickReference`; other keys verbatim) · 2 `{…}` attribute block after a picture or link, literal one written `\{…}` · 3 `{width=320}` · 4 `{.drawing ink=<uuid> docked=false ink-only=true}` · 5 `{title="…"}` · 6 `{ink=<uuid>}` on a PDF link · 7 `[T](notemind:<id>)` · 8 `==highlight==` · 9 `- [ ]` / `- [x]` · 10 `<u>…</u>` · 11 `^[inline footnote]` · 12 `> [!NOTE]` (TIP, IMPORTANT, WARNING, CAUTION) · 13 `\newpage` · 14 `<br>` · 15 graphic fences with `width: N` · 16 ```` ```timeline ```` · 17 `[text]{color=red}` text colour (§4.17: one of nine palette names, any case read, written lowercase; `[a](b){color=red}` is a link plus text, a coloured link is `[[a](b)]{color=red}`; anything else stays text; never in Markdown mode; display colours come from `palette/palette.json` through `scripts/build-palette.cjs`, never stored in the file). · 18 ```` ```output ```` (optionally `exit=N`) fence right after a Python/C/C++/Rust block = its last run (§4.18; never in Markdown mode).

**Standalone `.md` / `.markdown` = Markdown mode (§8.1).** CommonMark + GFM only (tables, task items, strikethrough, autolinks, `[^1]` footnotes, alerts, `<br>`), front matter verbatim. No extension is interpreted, offered or written; nothing is rewritten; saving is an atomic write of the text; no `notemind.json` or stroke files. A version 1 `<name>.assets/` is left untouched. "Convert to NoteMind note" writes a `.nm` and leaves the `.md` alone.

**Projects, `.nmpr` (§8.2; an old JSON version 1-2 file is read and converted at its first save, §8.2 "Migration").** One ZIP, notes flattened: `project.json` (`notemind-project`, version 3, `id`, `created`, `items` = tree of `note` / `file` / `group` with `name`, `hidden`, `collapsed`), `notes/<note-id>/…` (exactly the inside of a `.nm`; manifest `id` = folder name), `files/<file-id>/<name>`. Starts with `PK`: container; starts with `{`: old linking JSON, converted on first save. Renaming and reordering change only `project.json`. Limits: 65,535 entries, 1.5 GiB content, 3 GiB file.

**Password protected** (§11): a file that starts with `NMSEAL` is an encrypted envelope around the same ZIP; it can be neither unpacked nor repacked by hand. A protected project's file is named `Protected Project(.nmpr, 2, 3 …)` and its real name is the `name` member of `project.json` (§8.2), ignored while unprotected; never let that name reach stored app state, logs or file names.

**Close the file in NoteMind first.** An open document has a working copy in `<userData>/open/<id>/` (`%APPDATA%\NoteMind`, `~/Library/Application Support/NoteMind`, or `NOTEMIND_DATA`) with `working.lock` and `working.json`, holding only what is being edited (§7). If that folder exists, the file is open or has unsaved changes from a crash: do not edit the file behind it.

**Unpack, edit, repack** (full rewrite; work on a copy):

```sh
# Windows: C:\Windows\System32\tar.exe (bsdtar, reads ZIP; Git Bash's own tar cannot). macOS: tar or unzip.
mkdir work
tar -xf Note.nm -C work
tar -tvf Note.nm
```

Both read the last central directory, so they see the current state of an appended file (§2.7). Repack rules (§2.1): `manifest.json` then `document.md`, both deflated; `strokes/` and `img/` stored; no directory entries, `-wal`/`-shm`/`-journal` files, ZIP64, encryption or archive comment; write to a temporary name and rename. `Compress-Archive` and Finder's Compress break them. Save as `pack-nm.cjs` outside the repo (Node 22+):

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

`node pack-nm.cjs work Note.nm`, then `tar -tvf Note.nm`. Names the format does not allow are skipped. For a `.nmpr`, extend the filter to `project.json`, `notes/<uuid>/…`, `files/<uuid>/<name>`, list `project.json` first, and deflate it and each note's `manifest.json` and `document.md`.

**Append** (what NoteMind's own pack does, §2.7, §7.3): after the existing end record write the changed entries, flush, then a complete new central directory and a 22-byte end record without comment, flush. Old copies become dead space until compaction at 50 %. By hand, use the full rewrite.

**Strokes** (§5), on the unpacked database:

```sh
# macOS
sqlite3 work/strokes/<uuid>.sqlite "PRAGMA application_id; PRAGMA user_version; SELECT page_id, count(*), sum(point_count) FROM strokes GROUP BY page_id;"
# Windows or macOS (Node 22.5+)
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);db.exec('PRAGMA foreign_keys=ON');console.log(db.prepare('SELECT page_id,count(*) strokes,sum(point_count) points FROM strokes GROUP BY page_id').all());db.exec('PRAGMA journal_mode=DELETE; VACUUM');db.close()" work/strokes/<uuid>.sqlite
```

- Keep `application_id` 0x4E4D494B, `user_version` 1, `page_size` 4096, and exactly the tables `meta`, `pages`, `strokes` and the index `strokes_order`.
- End in `journal_mode=DELETE`, `VACUUM`, and never pack a `-wal` or `-shm` file.
- `PRAGMA foreign_keys=ON` in your session, or delete a page's strokes yourself: the format does not rely on it.
- `order_index` is the z-order, unique per page, gaps allowed; renumber in two passes.
- `color` keeps its letter case. Strokes are immutable: delete and insert, never update `points` (little-endian float64 `x, y` for `format` 1, `x, y, pressure` for 2; `x0..y1` are the points' bounds).
- `meta.kind` (`"pane"` or `"pdf"`, JSON-quoted) stays; a pane has exactly page 0.

**Do not:** change or drop a manifest `id`; edit a file that is open; rename a `strokes/` file without its `ink=` (or the reverse); delete an `img/` file a `backdrop` names; put stroke data, `strokes=` or JSON `ink='{…}'` into `document.md`; add entries outside the allowed names; change `document.md`'s line endings or byte order mark; in a project, add a note without its `project.json` item or rename a note folder without its manifest `id` and every `notemind:` link to it.
