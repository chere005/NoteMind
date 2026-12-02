# NoteMind archive format, version 1

The `.nm` extension identifies a ZIP archive. Existing `.wm` archives remain readable and can be saved as `.nm`. Entry names use forward slashes. All JSON and Markdown text is UTF-8. Absolute paths, empty path components, and parent traversal are rejected.

Every current archive has:

* `manifest.json`: `format: "notemind"`, `version: 1`, `kind`, `id`, `title`, `created`, `modified`, `meta`, `content: "document.md"`, and `files`.
* `document.md`: ordinary Markdown. Images and attachment links reference relative paths under `assets/`. Task lists use `- [ ]` and `- [x]`; highlights use `==text==`; tables and nested lists use Markdown syntax. Links to another Notepad use `[Title](notemind:<id>)`.
* `assets/`: binary images, PDFs and other file attachments, preview images, and optional editable drawing descriptions. Images remain ordinary document content.

`files` maps each entry other than the manifest to `{bytes, sha256}`. The reader checks size and checksum and rejects unlisted entries. Readers reject unknown versions and kinds. Writers retain the document ID across saves and update the ISO timestamp. Files are replaced atomically after a complete archive is written.

`meta` contains `tags`, `pinned`, `collapsed` heading keys, and an `attachments` map. Each attachment entry may contain its display title, byte count, PDF page count, preview asset name, and extracted search text. Existing archives without this metadata remain readable.

Kinds are `notepad`, `drawing`, and `workspace`. A drawing adds `drawing.json` describing its page proportions, pressure samples, stroke colors and widths, paper, and optional background. A workspace adds `workspace.json` describing folder/file links, section order, and hidden sections. This kind is the older way to save a project: opening one writes a `.wmpr` beside it and leaves the `.wm` untouched.

## Timeline blocks (NoteMind Markdown extension)

A fenced code block whose info string is `timeline` is drawn as a timeline. The `.md` text always keeps the fence; NoteMind shows only the graphic, and other Markdown readers show the fence as readable text.

````markdown
```timeline
title: NoteMind
layout: vertical        # vertical (default) | horizontal
scale: even             # even (default) | time
today: true             # marker at today's date (default false)
- 2025-03: First sketch
- 2025-09-14: Launch
  note: Shipped 1.0
  color: green
- 2026-01 .. 2026-03: Beta
```
````

* **Header keys**, all optional, in any order, before the first entry: `title`, `layout` (`vertical` or `horizontal`), `scale` (`even` spacing, or `time` for spacing proportional to the dates) and `today` (`true`/`false`; also `yes`/`no`).
* **`width: N`** is a header key every graphic block accepts (not only timelines): the display width in whole CSS pixels, read clamped to 160–2400. The whole drawing scales to that width (its `viewBox` and proportions are unchanged, so text scales with it); without it the graphic has its natural width. In NoteMind it is never drawn wider than the editor column; Save as SVG writes it as the file's `width`/`height`; PDF and Word use it, capped to the page width (a horizontal timeline redrawn vertically for the page keeps the same scale). Dragging a selected graphic's corner handle, Display Size… and the editor's Width field write this line; Reset Size removes it; NoteMind changes only that line. A value that is not a whole number is kept as written and listed as not shown. A rewrite puts it right after `title`, `layout`, `scale` and `today`.
* **Entries** are lines `- DATE: Title`. `DATE` is `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, optionally followed by ` HH:MM` (or `THH:MM`). A range is `DATE .. DATE` and is drawn as a bar; a range covers its whole last period, so `2026-01 .. 2026-03` runs to the end of March. The title is optional.
* **Entry keys** are indented `key: value` lines under an entry: `note` (a second line of text), `color` (`blue`, `green`, `orange`, `red`, `purple`, `teal`, `gray`, or `#rrggbb`) and `icon` (one emoji or character, drawn in place of the dot; only the first character is drawn, the file keeps what was written). An indented line without a key continues the note.
* **Comments**: `#` starts a comment at the start of a line or after whitespace, when a space or the line end follows it, so `#22aa55` and `C#` are not comments. Write `\#` for a literal `#` in that position. Comments, with the spacing before them, are kept when NoteMind rewrites the block.
* Unknown header and entry keys are kept when NoteMind rewrites the block. Entries are drawn sorted by date (equal dates keep their order); the editor saves them in that order. An entry whose date cannot be read is drawn last with its date text as written. Lines that are neither keys nor entries are not drawn: the rendered view lists them under the graphic, and a rewrite keeps them as written, after the header or after the entry they followed. A ```` ```timeline ```` fence without its closing fence is shown as ordinary code, so it never hides the rest of the note. A rewrite keeps the fence's info string exactly (```` ```timeline extra ````).
* The graphic is a self-contained SVG: system fonts, transparent background, `viewBox` with an intrinsic width (640 for vertical, at least 720 for horizontal), and colours in a `<style>` that follows `prefers-color-scheme`, so one file reads on light and dark pages. A `#rrggbb` colour has no dark variant, so its marks get an outline that follows the scheme. Vertical titles wrap; horizontal titles are shortened with the full text in a `<title>` tooltip. PDF export prints it in the light theme and Word export inserts it as a picture; in both, a horizontal timeline wider than 960 is drawn vertically so its text stays readable on the page; and Save as SVG writes the standalone file.
* Other graphics may follow under their own info strings; each one is a fenced block whose source the `.md` file keeps.

## Project file, `.wmpr`

A project is a name (the file's own name) and the files and folders put in it. The file is UTF-8 JSON with the keys `excluded`, `files`, `folders` and `version` (2), printed with sorted keys, two-space indent and `"key" : value`. Paths are relative to the project file's folder when they lie at or under it, absolute otherwise; a reader takes both and keeps a path from another kind of machine exactly as written. Unknown keys are kept. A version above 2 opens read-only and is never written. The project saves itself after every change. Links refer to external files; a project is not a backup of their contents.

Imported images receive stable relative asset names. An image can have an adjacent `.json` asset holding editable strokes so Edit with Tablet can recover the drawing. Cleaning unused assets retains the drawing description while its image is referenced.

Limits are 9,999 indexed entries, 50 MiB per entry, and 199 MiB of indexed uncompressed content. The ZIP reader also limits total expanded size and checks ZIP integrity. Earlier NoteMind drafts containing `document.md` without a manifest remain readable and receive a manifest when saved.

Markdown export uses a companion `<document>.assets` folder with content-derived names. The companion directory includes `notemind.json` for identity, tags, pins, previews, and editable drawing references. Import reads local attachments contained inside the Markdown file's directory, resolves real paths, and does not download remote content. Text and Python files store plain UTF-8 text.

Local recovery stores atomic `.wm` draft snapshots plus a session index. Version history stores independent complete archives, and restoring a version first preserves the current state. Saved files have a content revision so autosave rejects external edits. Recently Deleted keeps a recovery copy and refuses to overwrite occupied restore destinations. These local stores are separate from a shared document archive.
