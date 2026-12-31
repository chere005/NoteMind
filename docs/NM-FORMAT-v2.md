# NoteMind file format, version 2

Normative definition of `.nm` documents, `.nmpr` projects and Markdown mode. Supersedes the version 1 format (the former `FORMAT.md`, which this document absorbed). MUST, SHOULD and MAY are as in RFC 2119. Grammars are ABNF (RFC 5234); `WSP` is space or tab; `LF` ends a line (a preceding `CR` is accepted and preserved). A *reader* opens files, a *writer* produces them, an *editor* is an application that does both interactively.

## 1. Overview

A `.nm` is a ZIP archive: the Markdown text, its pictures and attachments, and one SQLite database per inked drawing. The text names ink by id and never contains stroke data. A save writes only what changed (§2.7, §7.3). Files are local; the format contains no sync or cloud identifier.

## 2. Container

### 2.1 ZIP rules

1. Single-volume ZIP (APPNOTE 6.3). ZIP64, encryption, multi-disk and methods other than 0 (stored) and 8 (deflate) MUST NOT be used; a reader MUST reject them.
2. A writer MUST store `strokes/` and `img/` entries and MUST deflate `manifest.json` and `document.md`. An `assets/` entry SHOULD be stored when already compressed and MAY be deflated otherwise. A reader MUST accept either method on any entry.
3. Names are UTF-8 with `/` separators, at most 255 bytes, unique in the central directory (also under ASCII case folding), and MUST match:

   ```abnf
   entry-name  = "manifest.json" / "document.md" / stroke-name / folder-name
   stroke-name = "strokes/" ink-id ".sqlite"                 ; ink-id: §4.4
   folder-name = ("img/" / "assets/") segment *("/" segment)
   segment     = 1*(ALPHA / DIGIT / "_" / "." / " " / "-")   ; not "." or ".."
   ```

   Directory entries MUST NOT be written; a reader ignores a zero-length entry whose name ends in `/`.
4. A reader MUST reject an archive whose central directory lists any other name, a duplicate name, or lacks `manifest.json` or `document.md`.
5. The central directory SHOULD list `manifest.json` first and `document.md` second; a full rewrite SHOULD write entries in the order manifest, document, `strokes/`, `img/`, `assets/`.
6. A writer changes a file only by **full rewrite** (complete archive to a temporary file in the same folder, flush, rename over the target) or by **append** (§2.7, §7.3). At every instant the file contains a complete valid archive.

### 2.2 Entries

| Entry | Required | Contents |
| --- | --- | --- |
| `manifest.json` | yes | §2.3 |
| `document.md` | yes | The text (§3, §4) |
| `img/…` | no | Pictures, drawing previews, drawing backdrops |
| `assets/…` | no | Every other attached file |
| `strokes/<ink-id>.sqlite` | no | Ink of one drawing or one PDF (§5) |

### 2.3 `manifest.json`

```json
{ "format": "notemind", "version": 2, "id": "3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a70", "created": "2026-12-08T09:30:00.000Z" }
```

| Member | Rule |
| --- | --- |
| `format` | `"notemind"` |
| `version` | `2`. A reader MUST reject any other value except `1` (§6) |
| `id` | String, 1–1000 characters; writers generate a lowercase UUID v4. Kept across saves |
| `created` | ISO 8601 UTC, kept across saves |
| `unplaced` | Optional. What the note knows of an entry that `document.md` has no place for: `attachments` (`{"<entry>": {"ink", "title", "thumbnail"}}`, every member optional), `drawings` (`{"<entry>": {"version": 1, "ink", …}}`) and `widths` (`{"<entry>": <number>}`). What `document.md` says of the same entry wins; a name that is no entry is ignored, and so is the `ink` of a PDF whose SHA-256 is not the `source_hash` of that database. A database named here is not an orphan (§5.6) |

UTF-8 JSON, at most 64 KiB. Unknown members MUST be preserved. The title is derived from the document body (front matter excluded); the modification time is the file's. Caches (attachment sizes, page counts, previews, search text) MUST NOT be stored in the file.

**Duplicate ids.** When two files at different paths with the same `id` are open in one application instance, the one opened later MUST get a new `id` at its next pack. An application MAY detect duplicates more widely. A file that is only read is not modified.

### 2.4 Integrity

A reader MUST verify the CRC-32 and uncompressed size of every entry it reads against the central directory, and each stroke database per §5.7. There is no other checksum.

### 2.5 Limits

Entry limits apply to live entries (§2.7). A reader MUST enforce them while expanding and reject a file exceeding them; a writer MUST NOT exceed them.

| Limit | Value |
| --- | --- |
| Live entries | 9,999 |
| `manifest.json` | 64 KiB |
| `document.md`; any `img/` or `assets/` entry | 50 MiB each |
| Any `strokes/` entry | 150 MiB |
| Sum of uncompressed live entries | 199 MiB |
| File, including dead space | 400 MiB |

### 2.6 Folder assignment

A file referenced as a picture (`![…](…)`), a drawing preview and a backdrop go in `img/`; a file attached as a link goes in `assets/`. A reader resolves a destination to whichever entry the text names. A drawing's preview keeps one name for the life of the drawing. An entry referenced neither by `document.md` nor by a `pages.backdrop` is unused; a writer MAY remove unused entries only on an explicit cleanup.

### 2.7 Appended archives

An archive is one or more **generations**. An append adds the new and changed entries, then a new central directory (CD), then a new end record (EOCD), all after the previous EOCD; no earlier byte is modified. Superseded and removed entries and earlier CDs and EOCDs are **dead space**. The newest valid CD is **authoritative**; the end of its EOCD is the **valid end**.

Writer, every generation: (1) the EOCD has no comment and is the last 22 bytes of the file; (2) the CD lists every live entry once with the absolute offset of its current local header and immediately precedes the EOCD; (3) a full rewrite starts at offset 0; (4) an append flushes entry data to disk before writing the CD and EOCD.

Reader: test the last 22 bytes as an EOCD; if not valid, scan backwards to offset 0 for `50 4B 05 06`, testing each occurrence nearest the end first; the first valid one is authoritative and bytes after it are ignored; if none is valid, reject. A reader MUST read entries only through the authoritative CD, and MUST NOT modify a file because a scan was needed.

An EOCD at offset *p* is valid when: disk numbers are 0, both entry counts are equal, comment length is 0; `CD offset + CD size = p`; the CD parses as exactly that many headers filling exactly its size; each header has an allowed method, no encryption flag, an allowed unrepeated name, and a local header with the local signature and the same name that lies (with its data) wholly before the CD and overlaps no other live entry; and the required entries are listed (`document.md`, plus `manifest.json` unless a version 1 draft, §6).

## 3. Markdown: base dialect

Applies to NoteMind documents and to Markdown mode (§8.1). Text is UTF-8; a writer MUST preserve a leading byte order mark and the file's line endings. The dialect is CommonMark (markdown-it) with:

* GFM tables, strikethrough `~~text~~`, and autolinked bare URLs.
* GFM footnotes: reference `[^label]`; definition `[^label]: text` at the start of a line, continued by indented lines. A reference without a definition is literal. Notes are numbered by first reference and rendered at the end; the source is unchanged.
* Raw HTML off (shown as text), except `<u>` (§4.10) and `<br>` (§4.14).
* A single newline is a soft break; no typographic replacement.
* A destination matches an entry as written, percent-decoded, or percent-encoded as markdown-it normalizes it.

A writer regenerating Markdown writes ATX headings, fenced code, `-` bullets, `*` emphasis, and backslash-escapes literal `<`, `>`, `~`. Fenced code, indented code and code spans are never read for extensions and never changed. Text the user did not edit MUST stay byte-identical.

**Display colours.** Rendered text takes its colours from the application palette (`agentsuite-palette` version 1) for the current mode, light or dark: heading levels 1–3 from the roles `heading-1`, `heading-2`, `heading-3`, levels 4–6 from `heading-3`; links from `link`; code spans and code blocks from `code-text` on `code-background`; highlight (§4.8) from `highlight-background`. Print, PDF and Word export use the light variant. These are display rules for both modes: nothing is written to the file, and a writer MUST NOT store a resolved colour in the text.

## 4. Markdown: NoteMind extensions

Complete list. NoteMind documents only; in Markdown mode only §4.9, §4.12 and §4.14 apply, and §4.10 is rendered but not offered. A reader MUST accept every spelling listed; a writer MUST emit the one marked *written* and only for text it changes. Anything failing an extension's rules is ordinary Markdown and is preserved.

### 4.1 Front matter

```abnf
front-matter = [BOM] "---" *WSP LF *fm-line ("---" / "...") *WSP [LF]     ; written: "---"
fm-line      = blank / (*WSP "#" text) / key-line / continuation
key-line     = key *WSP ":" [WSP value]        ; key plain, "double-quoted" or 'single-quoted'
continuation = (WSP / "-" WSP) text            ; only after a key-line
```

Starts at the first byte. If a line fits no form, or a continuation precedes the first key, there is no front matter.

| Key | Read | Written |
| --- | --- | --- |
| `tags` | Flow list, block list, or one comma-separated scalar | Flow list `[a, "b, c"]`; omitted when empty |
| `pinned` | `true`/`yes`/`on`, `false`/`no`/`off`, unquoted, case-insensitive | `pinned: true`; omitted when false |
| `collapsed` | List of `<heading text>#<occurrence>` (0-based) | Flow list; omitted when empty |
| `quickReference` | Number or string | As read |
| `notemind-id` | Ignored (the manifest `id` is the identity); read only by §8.1 rule 6 | Never |

New keys are written first, in the order above. Tags are normalized for use (trimmed, one leading `#` removed, ≤ 60 characters, deduplicated, ≤ 100) without rewriting the line. A writer MUST keep verbatim and in place: other keys, comments, an unreadable value of a known key, a repeated known key (the first wins), and a known key whose value is unchanged. A string is written plain when it matches `^[\p{L}\p{N}_][\p{L}\p{N}_ ./+()-]*$`, has no trailing space and does not read as a YAML boolean, null, number or date; otherwise as a JSON string. A body that itself begins with a valid block is written after an empty `---`/`---` block; an existing empty block stays.

### 4.2 Attribute blocks and literal braces

```abnf
attr-block = "{" *WSP attr *(1*WSP attr) *WSP "}"      ; one line, no "{" outside quotes
attr       = "." 1*word / key / key "=" (bare / dq / sq)
key        = (ALPHA / "_") *word
word       = ALPHA / DIGIT / "_" / "-"
bare       = 1*<any char but WSP, DQUOTE, "'", "{", "}">
dq         = DQUOTE *(("\" CHAR) / <not DQUOTE, "\", LF>) DQUOTE       ; "\c" means c; sq likewise with "'"
```

A block is metadata only when (1) it directly follows the `)` of an inline picture or link, or the `]` of a reference-style picture whose definition exists; (2) every attribute is one §4.3–§4.6 allow there, none repeats, every value is valid; (3) for a link, the destination is an entry of the document. The one other metadata block is the colour block of a colour span (§4.17). Any other block MUST be preserved byte for byte as text. Text that would qualify is written `\{…}` and read back as `{…}`. Written order: `.drawing`, `ink`, `docked`, `ink-only`, `width`; link: `title`, `ink`. A value is written bare when it matches `^[\w./%+-]+$`, else double-quoted with `\` and `"` escaped.

### 4.3 Picture width

`![Alt](img/photo.png){width=320}` — `width-attr = "width=" 1*5DIGIT ["px"]`; integer CSS pixels 16–8192 (otherwise not metadata); written without `px`; default natural width. Any picture.

### 4.4 Drawing

`![Drawing](img/7c1f.svg){.drawing ink=7c1f0b52-6e0a-4d6c-9a8e-2f4f8f1d3b10 docked=false ink-only=true width=640}`

```abnf
drawing-attrs = ".drawing" [ink-attr] [docked-attr] [ink-only-attr] [width-attr]    ; any order
ink-attr      = "ink=" ink-id
ink-id        = 1*64(ALPHA / DIGIT / "_" / "-")            ; names strokes/<ink-id>.sqlite
docked-attr   = "docked=" ("true" / "false")
ink-only-attr = "ink-only=true" / ".ink-only" / "ink-only" ; written: ink-only=true
```

* The picture is a rendered preview (SVG); the strokes are in `strokes/<ink-id>.sqlite`. The database is the truth; a writer regenerates the preview when strokes change.
* `ink` absent or naming no entry: an empty ink layer over the picture; the value is kept as written.
* `docked` default: true, or false when `ink-only` is set. `ink-only` (strokes shown without paper) default false.
* `ink`, `docked`, `ink-only` without `.drawing`: not metadata.
* The version 1 attribute `strokes=<value>` is accepted and ignored on read, never written.
* Writers generate lowercase UUID v4 ids, unique in the document under ASCII case folding. Copying a drawing MUST copy its database under a new id. Two pictures naming one id are one drawing.

### 4.5 Attachment title

`[Report.pdf](assets/report.pdf)` — the link text is the title, with `[`, `]`, `\` backslash-escaped. `title-attr = "title=" (dq / sq)`, non-empty, is written only when the title differs from the unescaped link text, and wins on read.

### 4.6 PDF ink

`[Report.pdf](assets/report.pdf){ink=5b0e7c1a-9d2f-4a37-8c55-0a1b2c3d4e5f}` — `link-attrs = [title-attr] [ink-attr]`, at least one. `ink` names a stroke database of kind `pdf` (§5.3). If the attachment no longer hashes to its `source_hash`, a reader MUST keep the ink and SHOULD offer it as ink of an earlier version instead of painting it. The version 1 form `ink='<JSON object>'` is accepted and converted (§6).

### 4.7 Document link

`[Title](notemind:<id>)`, `<id>` a manifest `id`. Resolved locally: first a note of the same project (§8.2), then the library folder and recently opened files. An unresolved link is kept and shown as unavailable.

### 4.8 Highlight

`highlight = "==" 1*<any char but LF> "=="` — closed by the next `==` on the line; content is inline Markdown; rendered `<mark>`.

### 4.9 Task item

A list item whose first paragraph begins `[ ] `, `[x] ` or `[X] ` (trailing space required). Written `- [ ] ` / `- [x] `.

### 4.10 Underline

`<u>` inline `</u>`, tags case-insensitive, both in one inline run; an unclosed `<u>` is text.

### 4.11 Inline footnote

`footnote = "^[" 1*note-char "]"` — brackets nest, `\` escapes, content not blank and not scanned for footnotes. Numbered in document order; the rendered list is never written.

### 4.12 Callout

```abnf
callout = ">" [SP] "[!" kind "]" *WSP [text] LF *(">" line LF)
kind    = "NOTE" / "TIP" / "IMPORTANT" / "WARNING" / "CAUTION"     ; case-insensitive
```

The marker begins the block quote's first text. Written uppercase on its own line, then the quoted body.

### 4.13 Page break

`page-break = 0*3SP "\newpage" *WSP LF` — a block; written with a blank line before and after.

### 4.14 Line break

`<br>`, `<br/>`, `<br />` (case-insensitive) is a hard break anywhere inline; written `<br>`.

### 4.15 Graphic block

A closed fenced block whose info string's first word, lowercased, is a registered kind is drawn as that graphic; the source stays in the file. Registered kinds: `timeline`.

* An unclosed graphic fence is ordinary code.
* A writer keeps the info string and fence exactly, lengthening a backtick fence only when the body has a line starting with a fence that long.
* `width-line = %i"width" *WSP ":" [WSP] 1*DIGIT [comment]` — unindented header line before the first body line; whole CSS pixels read clamped to 160–2400; default natural width. It is the layout frame for a kind that lays itself out (never below its narrowest layout); other kinds are scaled. A non-integer value is kept and reported as not shown. A writer changes only this line, inserts it after the kind's own header keys, and removes it on reset.
* Lines a kind cannot read are not drawn, MUST be listed to the user, and MUST be kept.

### 4.16 Timeline

````markdown
```timeline
title: NoteMind
layout: horizontal
today: true
- 2025-09-14 10:00: Launch       # a comment
  note: Shipped 1.0
  color: green
- 2026-01 .. 2026-03: Beta
```
````

```abnf
timeline    = *header-line *entry
header-line = key *WSP ":" [WSP] value [comment] LF          ; unindented, before the first entry
entry       = "-" 1*WSP when *WSP [":" [WSP] title] [comment] LF *entry-line
entry-line  = 1*WSP (key *WSP ":" [WSP] value / note-text) [comment] LF
when        = date [*WSP ".." *WSP date]
date        = 4DIGIT ["-" 1*2DIGIT ["-" 1*2DIGIT [(SP / "T") 1*2DIGIT ":" 2DIGIT]]]
key         = ALPHA *(ALPHA / DIGIT / "_" / "-")             ; case-insensitive
comment     = (start-of-line / 1*WSP) "#" (WSP text / end-of-line)     ; "\#" is a literal "#"
```

| Header key | Values | Default |
| --- | --- | --- |
| `title` | text | none |
| `layout` | `horizontal`; anything else is `vertical` | `vertical` |
| `scale` | `time`; anything else is `even` | `even` |
| `today` | `true`/`yes`/`on`/`1`; anything else is false | `false` |
| `width` | §4.15 | natural |

| Entry key | Value |
| --- | --- |
| `note` | Second line of text; an indented line without a key continues it |
| `color` (read also `colour`) | `blue`, `green`, `orange`, `red`, `purple`, `teal`, `gray`, or `#rrggbb` |
| `icon` | First grapheme is drawn in place of the dot; the text is kept |

Month 1–12, day valid for the month, hour 0–23, minute 0–59. New dates are written zero-padded; existing date text is kept. A range covers its whole last period and a reversed range is drawn in order. Entries are drawn and saved sorted by start (ties keep file order, a point before a range); an unreadable date is drawn last as written. An unindented `key: value` after the first entry is an unread line (§4.15). A rewrite keeps unknown keys, comments with their preceding spacing, and unread lines in place, and writes header keys in the order `title`, `layout`, `scale`, `today`, `width`, others.

### 4.17 Text colour

`[overdue]{color=red}` — a bracketed span directly followed by a colour block.

```abnf
colour-span  = "[" span-text "]" colour-block               ; one line; nothing between "]" and "{"
colour-block = "{" *WSP %s"color=" colour-value *WSP "}"    ; written: {color=red}
colour-value = name / DQUOTE name DQUOTE / "'" name "'"
name         = %i"black" / %i"gray" / %i"red" / %i"orange" / %i"amber" / %i"green" / %i"blue" / %i"purple" / %i"pink"     ; written lowercase
```

* **Names only.** The nine names are the palette's `colors`. Nothing else is a colour: not `#rrggbb`, not `rgb()`, not another CSS name, not `grey` or `colour=`. Every name has a light and a dark variant, so coloured text reads in both modes.
* **`span-text`** is inline Markdown on one line containing at least one non-whitespace character. Its brackets balance as in CommonMark link text; a literal `[`, `]` or `\` is `\[`, `\]`, `\\`, and a writer escapes every one (as §4.5). A literal `{` or `}` needs no escape. Whitespace inside the brackets belongs to the span; a writer SHOULD leave leading and trailing whitespace outside it.
* **Allowed inside:** emphasis, strikethrough, code spans, highlight (§4.8), underline (§4.10), inline links with their attribute blocks, document links (§4.7). **Not allowed:** a picture, a footnote of either kind (§3, §4.11), `<br>`, a line break; with one of these the brackets and block are text. Colour spans do not nest: the innermost is the span, and the brackets and block around it are text.
* **Not a span:** a `[` directly preceded by an unescaped `!`, `^` or `]` (picture, inline footnote, `[a][b]`), or `span-text` beginning with `^`. A block after `)` belongs to the link (§4.2), where `color` is not allowed, so `[a](b){color=red}` is a link followed by text; a coloured link is `[[a](b)]{color=red}`. A valid colour span is never read as a shortcut reference link, even when a definition `[text]: …` exists.
* **Anything else** (an unknown name, a second or repeated attribute, `color` without a value, a character between `]` and `{`) is not a span: it is ordinary text, shown as written and uncoloured; its text MUST be preserved, and a reader MUST NOT drop the block or the brackets. A writer that regenerates the Markdown of text the user edited MAY write that text's brackets escaped as in §4.5 (`\[a\]{color=teal}`), which reads back as the same text; text the user did not edit stays byte-identical (§3), and once written a second save changes nothing. A reader that does not implement this section, and any other Markdown application, shows `[overdue]{color=red}` literally. Literal text of this shape is written `[overdue]\{color=red}` (§4.2).
* **Rendering.** The text is drawn in `colors.<name>` for the current mode; print, PDF and Word export use the light variant, and Word export sets it as the run colour. The span's colour replaces the role colour (§3) of a heading, link or code text inside or around it; backgrounds (code, highlight) are kept. The brackets and the block are not shown.
* A writer adding, changing or removing a colour changes only the brackets, their escapes and the block.

### 4.18 Code output

````markdown
```python
print("hi")
```

```output
hi
```
````

```abnf
code-output = runnable-fence *blank-line output-fence
output-info = %s"output" [ 1*WSP %s"exit=" ["-"] 1*9DIGIT ]   ; exit omitted when 0
```

* An `output` fence is the last run of the fenced code block directly before it (only blank lines between) whose language resolves to Python, C, C++ or Rust (§3 code block languages). Its content is that run's standard output and error, as text; `exit=N` is the non-zero exit status.
* Anything else (an `output` fence after another kind of block, a second `output` fence, an info string with other words) is an ordinary code block with language `output`.
* **Writing.** An editor writes the output fence only for a run that finished (an exit status); a run that could not start is not written. The fence is backticks, at least three and longer than any backtick run at a line start inside. Removing the output removes the fence. Not in Markdown mode (§8.1).
* **Rendering.** Shown under the code as the block's output, labelled with its status; it is never executed and never treated as Markdown. Other Markdown applications show a second code block.

## 5. Stroke databases

### 5.1 File

`strokes/<ink-id>.sqlite` is a SQLite 3 database holding the ink of one drawing (§4.4) or one PDF (§4.6). The id is the file name only.

| Property | Value |
| --- | --- |
| `application_id` | `0x4E4D494B` (`NMIK`) |
| `user_version` | `1` |
| `page_size` | `4096` |
| `encoding` | `UTF-8` |
| `auto_vacuum` | `NONE` |
| `journal_mode` at rest | `DELETE`; no `-wal`, `-shm`, `-journal` file is ever packed |

A packed database MUST be a self-contained consistent snapshot and SHOULD have no free pages (`VACUUM INTO` or the backup API). The schema MUST be exactly §5.2: no views, triggers, virtual or `WITHOUT ROWID` tables. A missing database is an empty drawing. A database is never used inside the archive; how the working copy (§7) holds it (WAL with per-stroke transactions, or rebuilt whole when its drawing changes) is the application's choice.

### 5.2 Schema

```sql
PRAGMA application_id = 0x4E4D494B;
PRAGMA user_version   = 1;

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL                 -- JSON
);
CREATE TABLE pages (
  id       INTEGER PRIMARY KEY,
  page     INTEGER NOT NULL UNIQUE,   -- pane: 0; pdf: 1-based page number
  aspect   REAL    NOT NULL,          -- sheet width / height
  extent_x REAL, extent_y REAL, extent_w REAL, extent_h REAL,   -- all NULL = unit sheet
  paper    TEXT    NOT NULL DEFAULT '{}',   -- JSON object, preserved verbatim
  backdrop TEXT                       -- img/ entry name, or NULL
);
CREATE TABLE strokes (
  id          INTEGER PRIMARY KEY,
  page_id     INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL,       -- z-order, painted ascending
  tool        INTEGER NOT NULL DEFAULT 0,
  color       TEXT    NOT NULL,       -- '#rrggbb', letter case as captured
  width       REAL    NOT NULL,       -- > 0, thousandths of the sheet width
  format      INTEGER NOT NULL,       -- §5.4
  point_count INTEGER NOT NULL,
  points      BLOB    NOT NULL,
  x0 REAL NOT NULL, y0 REAL NOT NULL, x1 REAL NOT NULL, y1 REAL NOT NULL   -- bounds of the points
);
CREATE UNIQUE INDEX strokes_order ON strokes (page_id, order_index);
```

### 5.3 Semantics

| `meta` key | JSON value | Required |
| --- | --- | --- |
| `kind` | `"pane"` (drawing) or `"pdf"` (ink on a PDF) | yes |
| `name` | string | no (`""`) |
| `source_hash` | lowercase hex SHA-256 of the PDF's bytes | `pdf` only |
| `page_count` | 1–10000 | `pdf` only |
| `extra` | object, preserved verbatim | no |
| `generator` | string | no |

Unknown `meta` keys MUST be preserved.

| Column | Rule |
| --- | --- |
| `pages.page` | `pane`: exactly one page, 0. `pdf`: pages within 1..`page_count`; a page without ink has no row |
| `pages.aspect` | `pane`: 0.1–10. `pdf`: > 0 and ≤ 1,000,000 |
| extent | All NULL, or `x ≤ 0`, `y ≤ 0`, `w ≥ 1`, `h ≥ 1` and containing the unit square |
| `pages.backdrop` | An existing `img/` entry of the same document: PNG, JPEG, WebP, GIF, BMP, AVIF or SVG |
| `strokes.tool` | `0` pen, `1` marker, `2` fountain pen, `3` highlighter. Unknown: painted as pen, preserved |
| `strokes.color` | Letter case MUST be preserved |
| `order_index` | Unique per page, gaps allowed |
| stroke rows | Immutable: an edit deletes the row and inserts a new one. `id` is stable for the row's life |
| bounds | `x0 ≤ x1`, `y0 ≤ y1`, points only (not width). A cache: recomputed when inconsistent |

### 5.4 Point encoding

`x` is in units of the sheet's width and `y` of its height (the unit square is the sheet). Numbers are IEEE 754 binary64 little-endian, finite, with `n × 10000` finite; they are never rounded.

| `format` | `points` | `length(points)` |
| --- | --- | --- |
| `1` | `point_count` × (`x`, `y`) | `16 × point_count` |
| `2` | `point_count` × (`x`, `y`, `pressure`) | `24 × point_count` |

A reader MUST NOT edit a page containing an unknown `format`, MUST preserve it, and SHOULD show the preview.

### 5.5 Limits

Per page 2,000,000 strokes and 2,000,000 points; per `pdf` database 10,000 pages; per database 150 MiB; each `meta` value and each `paper` value 16 KiB.

### 5.6 Invariants

1. Every `strokes.page_id` names a `pages` row. Writers MUST maintain this without relying on foreign-key enforcement.
2. `meta.kind` exists; `pane` has no `source_hash` or `page_count`; `pdf` has both.
3. A non-NULL `backdrop` names an existing `img/` entry.
4. Dangling reference (`ink=<id>` without a database): legal (§4.4).
5. Orphan (a database no `ink=` names): legal. A reader ignores it; a writer MUST keep it and MAY remove it only on an explicit cleanup.
6. A database violating 1–2 or §5.3–§5.5 makes that drawing unreadable (preview shown, entry preserved, no editing), not the document.

### 5.7 Opening and versioning

A reader MUST open a database with extensions disabled and `trusted_schema=OFF`, then check in order: `application_id`; `user_version`; each table's columns exactly as §5.2 in order; `PRAGMA quick_check`. On failure that drawing is unreadable: the reader MUST still open everything else, tell the user, keep the entry byte for byte, and not replace it without the user's decision. A database with a higher `user_version` MUST NOT be written and MUST be preserved byte for byte. New `tool` values and `meta` keys do not raise `user_version`; a new `format`, column or table does.

### 5.8 Display of ink and paper

Display rules only; the format is unchanged. `strokes.color` and `pages.paper` are the authored values and MUST NOT be rewritten for display, for a mode change, or because a file was opened in dark mode.

1. **Light mode, print, PDF and Word export:** paper and strokes are shown as authored.
2. **Dark mode, paper.** A page whose `paper.colour` is `white` or `cream` is displayed on the application's dark paper colour. A page whose `paper.colour` is `dark` was chosen by the author and is displayed as authored, strokes included, in both modes.
3. **Dark mode, strokes** on a page changed by rule 2. Each stroke colour is displayed as the first that applies: (a) a colour equal (ASCII case-insensitive) to a palette `ink` light value is shown as that entry's dark value; (b) a colour whose contrast ratio (WCAG 2) against the displayed paper is at least 3 is kept; (c) otherwise its OKLCH lightness is flipped (`L` to `1 − L`, chroma and hue kept) and moved further from the paper's until the ratio is at least 3. A highlighter stroke (`tool` 3) is first un-mixed from the authored paper colour, adapted, then re-mixed with the displayed one.
4. **Previews.** A drawing preview (`img/*.svg`, §4.4) written by the application carries both appearances: the authored (light) colours as the default and the rule 2–3 colours in an embedded `<style>` under `@media (prefers-color-scheme: dark)`, as timeline graphics do, so a viewer that ignores the query shows the light version. A preview without that style (written by an earlier version) is adapted by rules 2–3 when displayed and is not rewritten for that reason alone.
5. Pictures, camera and PDF backdrops (`pages.backdrop`) and PDF pages are never altered; ink over a backdrop or a PDF page is shown as authored.

## 6. Reading version 1 and converting

A reader MUST read a `.nm` with manifest `version: 1`, a `.wm`, and an archive with `document.md` and no manifest, by the version 1 rules (including a manifest `meta` without `"markdownMetadata": 1`: `document.md` is all body and its metadata comes from `meta`; where both hold a value the Markdown wins). A writer MUST NOT write version 1. Conversion happens at the first pack, which is a full rewrite; before it replaces the file the original MUST be put byte for byte into version history. If a step would lose ink, conversion MUST fail and leave the file untouched.

1. **Manifest.** Keep `id` and `created` (generate for a draft); drop every other member.
2. **Metadata.** Serialize front matter and attributes per §4.
3. **Folders.** Each `assets/` entry referenced as a picture, and each drawing preview, moves to `img/` under the same remaining path (a new name on collision); destinations are rewritten in the spelling they used.
4. **Drawings.** For each picture with `.drawing` or an adjacent `<picture>.json` entry (JSON `notemind-graphics` v1 or binary `NMGFX2`): create `strokes/<new UUID>.sqlite` with `kind` `"pane"`, `name`, and page 0 (`aspect`, `extent`, `paper`); write a `backdrop` data URL as an `img/` entry; insert one row per stroke in order (`order_index` = position, `tool` 0, `format` 2 with pressures else 1, points copied bit for bit, bounds computed). Replace `strokes=…` with `ink=<UUID>`, keeping `docked`, `ink-only`, `width`. Delete the `.json` entry.
5. **PDF ink.** For each link with `ink='{"version":1,"id":…,"sourceHash":…,"pages":{…}}'` (or the same object in `meta.attachments[…].reference`): create a `pdf` database whose id is the reference's `id` if that is an unused lowercase UUID, else a new one, with `source_hash` and `page_count`. For each `pages[n].asset`: take `aspect` from the file's `paper.pdfReference` (not the sheet's), verify its `sourceHash` and `page`, insert page `n` and its strokes as in step 4. Replace the attribute with `ink=<id>`; drop `revision` and `generation`; delete the ink entries.
6. **Kinds.** A `drawing` archive converts by steps 3–4 and `drawing.json` is dropped. A `workspace` archive becomes a project (§8.2). `recovery.json` is dropped.
7. **Extension.** A `.wm` is saved as a `.nm` beside it and left in place.

A version 1 Markdown document (`.md` with a `<name>.assets/` companion) is not converted in place (§8.1 rules 5–6).

A version 1 notepad that is only being shown is not converted: like a version 2 file (§7.1 item 2) it is read through its CD, its `manifest.json` and `document.md`, and the first bytes of each picture for its size; nothing else is read until a picture is shown. A change to the file is detected by the same stamp as for version 2 (§7.2: length, `mtimeMs`, hash of the authoritative CD, which lists every entry's CRC-32, size and offset), never by hashing the whole file, which on a network drive costs a read of every byte. An entry's local header MAY be checked when the entry is first read rather than when the CD is read: its signature and name MUST agree with the CD and its data MUST end at or before the next entry's local header (or the CD).

## 7. Working copy

Normative for editors of `.nm` files and projects. Standalone Markdown files have no working copy (§8.1).

### 7.1 Working folder

1. Opening `X.nm` creates `<userData>/open/<manifest id>/` (numeric suffix when taken by a working copy of another file), never beside the document or inside the user's document folders.
2. It holds `working.json` (§7.2), the lock file `working.lock`, and only the entries being edited, in the archive's layout: `manifest.json` and `document.md` when the document is opened; `strokes/<ink-id>.sqlite` when that drawing is first edited or its strokes are first needed; a picture, backdrop or attachment only while it is new or replaced and not yet packed. Existing `img/` and `assets/` entries MUST NOT be unpacked to be shown; they are read from the archive through the CD. Entries not in the folder are **pass-through**: a pack copies their CD records and never reads their data. Read handles MUST be closed before a compaction's rename and the CD re-read after it. A version 1 file is converted (§6) into a complete working folder when opened for editing.
3. Files in the folder are replaced by write-to-temporary and rename. Any other application-private file in the folder is never packed.
4. The lock names the owning process. A second open of the same document MUST join the owner or be read-only; it MUST NOT create a second working copy.
5. Reading a file for the library MUST NOT close or replace a working copy a window has open.

### 7.2 `working.json`

```json
{ "format": "notemind-working", "version": 1, "id": "<manifest id>",
  "source": { "path": "C:/…/X.nm", "size": 1048576, "mtimeMs": 1796722200000, "directory": "<hex SHA-256 of the authoritative CD>" },
  "unpacked": "<ISO time>", "changed": "<ISO time or null>", "packed": "<ISO time or null>",
  "packing": { "from": 1048576 } }
```

| Member | Meaning |
| --- | --- |
| `source` | The **stamp** of the file, of the generation that was opened, and after a pack of the bytes the pack wrote (never of whatever is at the path by then); `size` is its length (`null` for a file not yet written) |
| `changed`, `packed` | Time of the last change in the working copy; of the last successful pack |
| `packing` | Present only during an append; `from` is the length the append started at (= `source.size`) |

A file **matches** the stamp when its length equals `source.size` and the CD ending 22 bytes before that length hashes to `source.directory` (equal path, size and `mtimeMs` MAY be taken as a match without hashing). While `packing` is present it matches when its length is ≥ `from` and a valid EOCD ends exactly at `from` with that CD.

### 7.3 Packing

Triggers: 30 s after the last change (each change restarts the wait); every *N* minutes while there are unpacked changes (setting, default 5); explicit Save; closing the document; application exit. Timed packs MUST NOT block input. A pack is skipped when `changed` is not later than `packed`.

1. **Check.** If the target does not match `source`, the pack MUST NOT write to it; the editor asks the user (overwrite by full rewrite, save the working copy under another name, or discard it). An overwrite replaces only the version the user was asked about; a later one is asked about again.
2. **Snapshot.** The change set is, against the authoritative CD: new entries, entries whose content differs (size and CRC-32), entries to remove. Text and each changed database are taken as of one moment; the preview of each drawing whose strokes changed is regenerated and joins the set. Unchanged databases are not read. An empty set writes nothing.
3. **Choose** compaction if a condition below holds, else append.
4. Write `packing: {from: <file length>}` to `working.json` and flush. If `packing` was already present, first truncate the target to `from` and flush.
5. Append a local header and data for each new or changed entry, starting at the end of the file. The file is opened for appending. Directly before each write, with nothing in between, the path MUST still lead to the open file and its length MUST be the expected one (before the first write also its time).
6. Flush the file.
7. Append the new CD (unchanged entries at their existing offsets, removed entries omitted, order per §2.1(5)) and EOCD (§2.7).
8. Flush and close the file, and open the path afresh. It MUST still lead to that file, with the length written; the new CD and EOCD MUST end it, and the old ones MUST still end at `from`.
9. Update `source` and `packed`, remove `packing`.

When a check in 5–8 fails, another program has changed the file: `packing` is removed, `source` and `packed` stay as before the pack, the changes stay in the working copy, and the user is asked as in step 1. Bytes appended to another program's version are taken off again if nothing follows them; where that is refused they stay, and the conflict is the same. (Windows: a file opened for appending cannot be shortened, so it is opened a second time for that before the first write.)

Some drives refuse every write to a file opened for appending (a network share seen from Windows). When the first write is refused and nothing was written, that is not a conflict: the file is closed, `packing` is removed, and this pack becomes a compaction. Until the application ends, later appends on that volume write at the position instead, with the checks of step 5 directly before; what another program appends between such a check and the write is overwritten there. A volume that refuses this too, with nothing written, gets only compactions. When step 8 finds other bytes in a file that nobody else changed since, every later pack on that volume is a compaction. A length that is only wrong while the file is open, with nothing written, is no change either: that pack is a compaction, with its own checks.

On Windows, no volume but the computer's own NTFS and ReFS drives is ever opened for appending: a cloud drive has been seen to write two programs' appends within the same milliseconds over each other, and a share, after one it refused, to give a wrong length. From step 5 to the end of step 8, and while an interrupted append is taken off, the file is open there with read and write access and shared for reading only. Google Drive, exFAT and an SMB share all honour that: others read the file, before and after, and nobody else can open it to write; only the cloud drive still lets another file take its name, and ends the open one. It is written at the position, and its path and length are compared before the first write and after the last. A program that has it open to write is waited for 200 ms, once for as long as it stays; after that the file is written at the position with the checks of step 5.

**A drive that goes away** (a disconnected share, a drive that was pulled out) has changed nothing. Only while its folder is there does a missing file, or an error of the open file, count as another program's doing; else the drive's own error is reported, and `packing` stays, so that the next pack knows which bytes in the file are its own. A folder that is gone while its volume is there is a missing file when step 1 finds it so. In the same way, a file that cannot be read just now (busy, access denied, its drive away, any error but that it is not there, alone or with its folder) is never taken for a changed or a missing one, nor a picture in it for one that is gone; Windows: such a file is tried again for 200 ms first.

**Compaction** writes a single-generation archive containing all live entries by full rewrite (§2.1(6)), replaces the file by §7.5, flushes the directory where the platform allows, then performs step 9. A pack MUST be a compaction when: the target does not exist or is not version 2; the target violates the writer rules of §2.7; after the append, dead space (file length minus live entries' headers and data, the authoritative CD and its EOCD) would exceed 50 % of the file length; after the append, the file would exceed its limit (§2.5); the volume does not write appends reliably (above); or the user requests Compact or a cleanup.

On any failure the target keeps its previous valid end, the working folder is kept, and the pack is retried at the next trigger. A failure on close MUST be reported and MUST NOT delete the working folder.

### 7.4 Close and recovery

After a clean close the working folder is deleted. On opening a `.nm`, a working folder with the same `id` and `source.path` and no live owner is settled:

| Working copy | File | Action |
| --- | --- | --- |
| `changed` null or not later than `packed`; no `packing` | any | Delete the folder; open the file |
| `changed` later than `packed`, or `packing` | matches `source` | MUST offer the working copy as recovery; MAY use it without asking |
| same | does not match | MUST ask; MUST be able to keep both. Neither is discarded silently |
| same | missing | Offer the working copy as a recovered document (also at startup) |
| `working.json` unreadable | any | Open the file; keep the folder aside |

### 7.5 Replacing a file

Every full rewrite of a file the user can see (`.nm`, `.nmpr`, `.md`, text, exports) goes through one routine. No file system replaces a file only if it is still the one that was checked, so a version another program puts there in between is noticed and kept:

1. Take the file's identity (volume, number, length, modification time), check its content, and compare the identity again directly before the replacement, with nothing in between. A file that was absent is created only if the name is still free.
2. **Exchange** the finished temporary file and the file in one step (macOS, Linux). Where that is not possible, give the old file a second name first and rename over it (Windows, other drives); without second names, only rename, and on Windows hold the file from the comparison to the rename: opened to read and write, shared for reading and deleting and not for writing, so that no program can open it to write meanwhile, and no other NoteMind can hold it. The identity is compared again under that hold, which is closed in every case. Refused because a program has the file open to write, it is waited for 200 ms, once for as long as it stays, with the check repeated, and after that the file is replaced without the hold; so it is, after another comparison, where a drive refuses the rename because of it (twice in a row: that drive is not held again while the application runs). exFAT and network shares do refuse it, as NTFS does, so the hold protects files on cloud drives only. A free name is taken by a rename that refuses a taken one; a system call that is only documented to refuse MUST NOT be relied on for a network or cloud drive (from Windows, `MoveFileExW` without `MOVEFILE_REPLACE_EXISTING` has been seen to replace the file on a share): there a hard link, which does refuse, comes first.
3. Look at the file that was replaced. If it is not the one that was checked, it goes back to its place at once and the check starts again, which then finds the change. The new file, which was in place for an instant, is not used again but looked at as in step 4; a copy of it goes on.
4. Look at it once more some seconds later: a program that had it open can have written into it. Unchanged, or with another time over the same content, it is deleted. Changed, it becomes a file beside the replaced one, `<name> (from another program)`, byte for byte, and the user is told. A file that gets, changes or loses its password, and a project that moves to or from its neutral name (§8.2), is looked at only once, directly after step 3: its old content and a record of its name MUST NOT wait anywhere.

The target is never missing. The old file waits in `<userData>/replaced/` when that is on the same volume, else hidden beside the file, with a flushed record there of what it is. Its name has the length and time too (`.~<name>.<id>-<length>-<time>.tmp`, base 36), for when there is no record: no room for one (then it waits beside the file), or a power cut. The next start deletes what a crash left, except a version it does not know, which is kept as in step 4, or, without a record of its folder, left where it is and shown to the user.

It waits beside the file only when NoteMind's data is on another volume than the file and that volume has exchanges or second names (a second internal drive, an external one). In a folder there that a sync program watches, the old file can be uploaded and removed again with each full rewrite, like the temporary file every such save needs. The name is of a form several of those programs leave out. Network shares and cloud drives without second names never have one.

A **removal** (the last step of a move that had to copy) writes a record like that of a replacement, takes the file away under such a name, and looks at it then. A start after a crash in between finds the record: the expected file is deleted, another version is kept as in step 4. From there on a refused deletion is not a failure: the file goes later. No error path may delete the copy at the new place unless the original is whole at its own name at that moment.

What cannot be seen: a change that leaves the length and the time as they were; a program that writes into the old file after its last look; without the exchange, a file put there by a rename between the last comparison and the rename: microseconds on a computer's own drive, some milliseconds on a network share or cloud drive. Where the file could not be held (exFAT, a network share), the same goes for what is written into it in that time. It also goes for a program that keeps the file open to write for longer than it is waited for.

**A drive that ends an open file** when another one takes its name (seen on a cloud drive: `ENOENT`, `EINVAL` or `UNKNOWN` for a read, a write or a question about the open file) has not failed: if the path leads to another file than the one that was opened, or to none in a folder that is there, that is the change of another program (§7.3 step 1), never an error shown to the user and never a reason to treat the volume differently. What was only being read is read again from the path. With the same file at the path it stays an error.

## 8. Related formats

### 8.1 Markdown mode (standalone `.md` and `.markdown`)

A `.nm` or a project note is a NoteMind document (§3 + §4). A standalone `.md` or `.markdown` file is in Markdown mode: the file is the whole document and only the following is available.

| Available (rendered and offered) | Not available (preserved; shown as) |
| --- | --- |
| CommonMark | Drawings, PDF ink (§4.4, §4.6): the picture or link, then literal `{…}` |
| GFM tables, strikethrough, autolinks | Attribute blocks, picture width, attachment title (§4.2, §4.3, §4.5): literal `{…}` |
| Task items (§4.9) | Graphic blocks, timelines (§4.15, §4.16): a code block |
| Footnotes `[^label]` (§3) | Highlight (§4.8), inline footnote (§4.11), page break (§4.13), text colour (§4.17), code output (§4.18): literal text |
| Alerts `> [!NOTE]` … (§4.12) | Underline (§4.10): rendered, not offered |
| `<br>` (§4.14) | `notemind:` links (§4.7): an ordinary link; none inserted; a `.md` has no id |
| YAML front matter: shown as a block, editable as text | NoteMind's front-matter keys (§4.1): not read as settings, never written |

1. Nothing is rewritten: every construct is preserved byte for byte unless the user edits that text; the escape of §4.2 is not applied. A reader MUST NOT interpret, and an editor MUST NOT offer or write, a NoteMind extension.
2. Saving is a direct atomic write of the text (temporary file in the same folder, flush, rename), after checking the file is still the one read (size, modification time, content hash); an outside change is not overwritten without asking. No working copy, stroke database, identity or companion metadata is written. A crash-recovery draft MAY be kept in the application's data directory.
3. Pictures and links are destinations relative to the file. A relative link to another Markdown file opens it. A picture or file inserted, pasted or attached is saved as a file in `<name>.assets/` beside the file and linked relatively. A file already there is never replaced: one with the same bytes is used, else the new one gets a free name (`report (2).pdf`; names differing only in case or Unicode form are one name). Remote content is not fetched on open.
4. The title is the body's (front matter excluded). Pin and folded headings are application state keyed by the file's path, never written into the file. Tags are not available.
5. A version 1 companion (`<name>.assets/` with `notemind.json`, `.svg` previews, `.svg.json` and `pdf-ink-….json` stroke files) is left untouched and not read; previews show as plain pictures. The editor SHOULD offer rule 6 once on opening such a file. No companion is written.
6. **Convert to NoteMind note** writes a new `.nm` and leaves the `.md` and its folder unchanged. The text becomes `document.md`; every picture and file it links to that lies in the folder of the `.md` or below is taken in (`img/`, `assets/`) and its destination rewritten, a fragment kept (`report.pdf#page=2`). What counts is the decoded link and, after following links of the file system, an ordinary file. Links to notes, folders, remote content and anything outside that folder stay links that lead to the same place from the new file. A file that is not taken in (outside, missing, unreadable, too large, or named only by an `<img>` tag) MUST be named before anything is written, one outside with its full path; the same for a `.md` saved as `.nm`. A reader MUST NOT look at a network path, a device, or a place on another drive because a text names it. Text that is not UTF-8 or UTF-16 is refused. Import as an unsaved note reads the file the same way. A version 1 companion is converted per §6 (a `notemind.json` without `"markdownMetadata": 1`: front matter is read, `{…}` blocks are text, metadata comes from that file); the id is the front matter's `notemind-id`, else `notemind.json`'s `id`, else new.
7. A Markdown file taken into a project becomes a note by rule 6 (§8.2).
8. The size limit is that of `document.md` (§2.5).
9. **Saving a NoteMind document as Markdown.** Attachments and pictures go to `<name>.assets/` by rule 3. A PDF with ink (§4.6) is written with its marks drawn into its pages; a drawing is its picture. Attribute blocks are removed, a literal `\{…}` loses its escape, the person's own front matter stays as written (a known key already in it follows its setting) and no key is added. What the file cannot hold (editable strokes and marks, picture widths, attachment titles, unlinked attachments, tags, pinned, folded headings) MUST be named before anything is written, with Cancel as the default; nothing is asked when nothing is lost. A PDF that cannot be written with its marks stops the save. The same list is shown for `.txt` and code files, which hold no attachments. Ink a newer version made that this one cannot show is named by PDF and page. An autosave or plain save never drops content: it refuses, says why for as long as the file is behind, and says so again when the tab or the app is closed. A picture width alone does not stop it.
10. After such a save the `.nm` still has everything, including edits not yet autosaved; a note without a file keeps its full recovery draft, and the full document is also a version in the history of the new file. A save that fails or is refused leaves no file, folder, version or library entry behind.
11. **Moving.** A `.md` saved in another folder takes the files in its old folder that it links to into its `<name>.assets/`; other relative links are rewritten to lead to the same file. A `.md` that is moved takes its pictures folder along and its other relative links, `<img>` tags included, are rewritten; a dead link is left as written, and so is everything in the front matter. A folder that is moved does the same for every `.md` in it. Undo restores each byte. Deleting a `.md` keeps the pictures and files of its folders with it, or does not delete it.
12. A version in the history of a `.md` is the exact text of the file; restoring it writes that text and brings back a picture that was deleted since. No other save does: a picture another program changed or deleted is left as it is, with its link, unless the tab changed it too. While the tab holds a linked file that another program deleted, the editor MUST show its name, offer to write it back, and name it again before the tab or the app closes, also for a tab that was never edited. Writing back never replaces a file that is there by then and never leaves the folder of the `.md`. The library stores linked files under names of its own and keeps the original destinations in `meta.markdown.links`.
13. **A file or the data folder that cannot be written.** A tab whose file does not have its latest changes says so with the reason until a save works, and closing the tab, the window or the app names it and says whether the changes are kept. One closing asks about each file once: one whose changes only its working copy has is offered as a new document when NoteMind ends, and the window then does not name it as well. One that another program changed or deleted is named by the window, also when that happened after the last autosave, and its changes are offered at the next start. If only the recovery draft or the version cannot be written, the file is written all the same and that is reported. A write that would remove text of which no other copy could be kept is refused by autosave and asked by a save, Cancel first; text this tab wrote itself, and a change that only adds, need no copy.

### 8.2 Project, `.nmpr` (container, version 3)

A project is one ZIP holding its notes and files. First bytes `50 4B 03 04`: container. First non-whitespace byte (after an optional BOM) `{`: a version 1–2 JSON project (see Migration). Otherwise not a project.

```abnf
project-entry = "project.json" / note-entry / file-entry
note-entry    = "notes/" note-id "/" ("manifest.json" / "document.md" / stroke-name / folder-name)
file-entry    = "files/" file-id "/" segment
note-id       = <lowercase UUID v4, equal to "id" in that note's manifest.json>
file-id       = <lowercase UUID v4>
```

Each `notes/<note-id>/` is laid out and governed exactly as the inside of a `.nm` (§2–§5); destinations in its `document.md` are relative to that prefix. §2.1 applies with `project-entry` as the grammar, and §2.7 with `project.json` as the required entry. `project.json` is deflated and SHOULD be listed first; a `files/` entry follows the `assets/` compression rule.

**`project.json`** — UTF-8 JSON, at most 4 MiB; unknown members at every level MUST be preserved.

```json
{ "format": "notemind-project", "version": 3, "id": "<uuid>", "created": "<ISO time>",
  "items": [
    { "note": "<note-id>", "name": "Meeting notes" },
    { "group": "Research", "collapsed": false, "items": [
      { "file": "<file-id>/analysis.py", "name": "analysis.py", "hidden": true } ] } ],
  "external": [] }
```

| Member | Rule |
| --- | --- |
| `format`, `version` | `"notemind-project"`, `3`. A higher version is opened read-only and never written |
| `id`, `created` | As §2.3 |
| `name` (top level) | Optional string: the real name of a password protected project (§11), written only while it is protected. The version stays 3: a reader that does not know it preserves it and shows the file's name |
| `items` | The tree in display order. Each item is exactly one of `note` (a note-id), `file` (a file-entry without `files/`), `group` (a name, with `items`) |
| `name` | Display name of a note or file; renaming changes only this |
| `hidden` | Optional, any item: not shown |
| `collapsed` | Optional, group: folded |
| `external` | Optional: links a converted project did not take in; shown as not included, never read |

**The project's name.** A protected project's shown name is `name` when it is a non-empty string, otherwise the file's name (a project protected before `name` existed). In an unprotected project the file's name is the name, and a leftover `name` is ignored.

Each note and file appears in at most one item. A note or file with entries but no item is shown at the end of the root and gets an item at the next pack; an item without entries is shown as missing and preserved. Deleting a note removes its item and its entries from the next CD.

| Limit | Value |
| --- | --- |
| Live entries | 65,535 |
| One note | §2.5 and §5.5 applied to its entries |
| One `files/` entry | 50 MiB |
| `project.json` | 4 MiB |
| Sum of uncompressed live entries | 1.5 GiB |
| File, including dead space | 3 GiB |

**Working copy.** §7 applies to the project file, with:

1. Opening a project unpacks nothing: the CD and `project.json` are read from the container; `project.json` is written to the working folder only when it changes.
2. The working folder `<userData>/open/<project id>/` holds only the notes and files open now: `notes/<note-id>/` with what §7.1(2) allows, `files/<file-id>/` for an open file. `working.json` stamps the `.nmpr`.
3. Listings, names, titles, previews and search MUST use the CD and entries read directly from the container, never an unpacked note. Indexes and caches are application-side, keyed by project `id`, entry name, CRC-32 and size, and MUST NOT be stored in the container.
4. One pack covers the project: the change set is computed over the unpacked prefixes and `project.json`; one CD and EOCD are written; §7.3 applies unchanged.
5. A compaction due only to the 50 % rule SHOULD run in the background when the project is idle or closing and SHOULD copy pass-through entries as raw bytes; one required by the file limit MUST run before the append.
6. One process owns an open project.
7. Closing a note or file packs its changes and, on success, deletes its folder at once; on failure the folder stays and the failure is reported. Closing the project packs what is open and deletes the working folder. Recovery (§7.4) is per project.

**Links.** `notemind:<id>` resolves to `notes/<id>/` in the same project first (§4.7).

**Notes in and out** are byte copies of entry data (compressed bytes and CRC-32 reused; only names and headers rewritten).

* Export note as `.nm`: a single-generation `.nm` from `notes/<note-id>/`, prefix removed, id kept.
* Import `.nm` (also by dragging in): its live entries are appended under `notes/<id>/` with an item, in one pack; version 1 is converted first (§6). An id that is not a lowercase UUID or already exists is replaced by a new UUID and `manifest.json` rewritten.
* Importing several notes at once: `notemind:` links inside the imported set that point at a replaced id are rewritten to the new id in the same pack; links of notes already in the project are unchanged.
* Any other file is appended under a new `files/<file-id>/<its name>` and exported under its item's `name`.

**Migration.** A version 1–2 JSON `.nmpr` (or older `.wmpr`, which is renamed to `.nmpr` on open) and a version 1 workspace `.wm` open as they are and are converted at the first save by full rewrite, after the original is put into version history; a workspace `.wm` is left in place and the `.nmpr` written beside it. A JSON project with `version` above 2 is not converted and is read-only.

1. Every linked file and every file under a linked folder, except `excluded` ones, is copied in, whether inside or outside the project file's folder. Originals are left untouched and are no longer part of the project; the editor MUST say so once.
2. A `.nm` or `.wm` becomes a note (§6 if version 1); a Markdown file becomes a note by §8.1 rule 6; every other file goes to `files/`.
3. Folders become groups; the sidebar order, folded state and hidden sections become item order, `collapsed` and `hidden`. Duplicate ids are resolved as for importing several notes.
4. If the total to copy exceeds the limits the editor MUST NOT convert as is; above 500 MiB or 5,000 files it MUST ask first. The user chooses which links to take in; each link left out is recorded in `external` as written. Hidden items of a linked folder are not taken in and are no links.

### 8.3 Other local files

Version history, Recently Deleted, recovery drafts and caches are application state, not part of any document. `.txt` and `.py` files are plain UTF-8 text.

## 9. Conformance

**Reader MUST:** locate the authoritative CD and read only through it (§2.7); enforce §2.1, §2.4, §2.5 before using content and never write outside its extraction area; accept manifest versions 1 and 2 and reject others without modifying the file; parse per §3 and recognise every extension of §4 in every accepted spelling (NoteMind documents) or none of them (Markdown mode, §8.1); resolve `ink=<id>` per §5 and degrade per drawing (§5.6, §5.7); show a bracketed span whose block is not a valid colour block as uncoloured text (§4.17); fetch no remote content on open; ignore unknown manifest members, front-matter keys and `meta` keys, orphans and dead space.

**Writer MUST:** produce archives satisfying §2 in every generation and databases satisfying §5.1–§5.6; write nothing when nothing was edited, and leave every unedited entry's content byte-identical; preserve what §3–§5 mark as preserved; write canonical spellings only for text it changes; write a text colour only as one of the nine names in lowercase, and never in Markdown mode (§4.17, §8.1); never store a display colour (§3, §5.8) in `document.md`, `strokes.color` or `pages.paper`; never put stroke data, version 1 attributes, sidecar stroke files, or sync or cloud identifiers into a file; keep `id` and `created` (except §2.3 duplicates); change files only per §2.1(6) and §7.3.

**Editor MUST** additionally follow §7 (`.nm`), §8.2 (projects) and §8.1 (Markdown files), and put a version 1 original into version history before converting it (§6); it MUST take display colours from the palette for the current mode and use the light appearance for print, PDF and Word export (§3, §4.17, §5.8).

A writer MAY remove unused entries and orphans only on an explicit cleanup.

## 10. Notes

* The version 1 reader removes an attribute-shaped block after a link that is not an attachment (`[a](https://example.com){title="x"}`) and does not write it back. §4.2 requires it to be preserved; a version 2 implementation MUST NOT have this defect.
* A version 1 application rejects a version 2 `.nm` by its manifest version and a container `.nmpr` as not JSON.
* Code output (§4.18) was added without a version change: an older reader shows it as a second code block and preserves it.
* Text colour (§4.17) and the display rules for palette roles, ink and paper (§3, §5.8) were added without a version change: stored data is unchanged, and a version 2 reader written before them shows a colour span literally and preserves it (§4.2).

## 11. Password protection

Opt in, per file: a `.nm` or a `.nmpr` (one password for the whole project). A protected file keeps its extension, and a Notepad keeps its name; a project's file takes a neutral name (below). Inside it is one encrypted envelope around the ordinary ZIP of §2 or §8.2, so entry names, counts, sizes, ids, dates, tags and the project tree are all hidden. ZIP encryption (§2.1) is still not used.

**A protected project's file name.** The file is called `Protected Project.nmpr`, then `Protected Project 2.nmpr`, `3` and so on: the first free one in its folder, taken without replacing anything. The real name is `name` in `project.json` (§8.2), inside the envelope, and appears only after the password.

### 11.1 Envelope

A 48-byte header, then blocks. All integers little-endian.

| Offset | Bytes | |
|---|---|---|
| 0 | 8 | `NMSEAL`, 0x00, 0x01 |
| 8 | 4 | key derivation 1 (scrypt), log2 N (17), r (8), p (1) |
| 12 | 16 | salt, one per password set |
| 28 | 16 | file id, new at every write |
| 44 | 4 | block size, 65536 |

- Master key: scrypt(password in Unicode NFC, salt, N, r, p), 32 bytes. File key: HKDF-SHA256(master, file id, `notemind-seal-block`), 32 bytes.
- Each block is up to 65536 plaintext bytes in AES-256-GCM followed by its 16-byte tag. Nonce: the block number as 12 bytes (four zero bytes, then u64). Associated data: the header, then one byte that is 1 for the last block and 0 otherwise. Every block but the last is full.
- Plaintext: the ZIP, zero padding, then the ZIP's length as u64. The padded total is at least 4096 bytes and rounds up by the Padmé rule, so the file size tells the content size only roughly.
- A reader MUST reject a block that does not authenticate (wrong password, changed or cut file).
- A writer writes the whole file to a temporary sibling and renames it; a protected file is never appended to (§2.7 does not apply).

### 11.2 In the app

- A password is asked for when a protected file is first opened, and is held in memory only. Eight hours after it was given, the app saves and closes what is open from the file and asks again at the next open. Quitting forgets it. Each NoteMind window process asks for itself.
- A protected Notepad locks in place when it loses focus: a tab from another file is shown, its tab closes, or the window loses focus to another app or window (the password window, the app's file and message dialogs and its drawing window on a pen display do not count). Its tab stays open behind a cover, also after its file is renamed or moved, and the password is asked again when it is shown. Its text and unsaved changes stay in the window and its encrypted working copy; the key stays held until the eight hours end, but only for what is already open: while it is locked, opening the same content any other way (the file again, a copy or duplicate, another note of the project) asks for the password first, and the sidebar search skips it.
- A forgotten password cannot be recovered.
- New Project is the app's own window (name, folder, optional password), not the system save dialog, which would record the typed name. With a password the file is encrypted from its first byte: neither the name nor the plain container is written to disk, in a temporary file or a temporary file's name either.
- Set Password moves the project's name inside and renames the file to the neutral name; Change Password does the same for a project protected without `name`. Remove Password gives the file its name back (`name 2` and so on when taken) and removes `name`. Rename Project on a protected project changes `name` only (and gives a project protected without one the neutral file name). Each step leaves one complete file that still has its name: it is written inside before the file stops showing it, and the file is renamed back before the password comes off. When the file cannot be renamed, the change stands and the app says so. Save Project As suggests a free neutral name; the copy keeps the password and `name`.
- A protected project's real name is shown only in a window that has it unlocked: the project name at the foot of the sidebar, the window title, tab tooltips, the Rename prompt and the password window when managing it. Everywhere else (Open Recent, the Welcome window, the list of projects in Documents, other windows' menus, the unlock window, messages about a locked file) the file's name is shown. The app holds the real name in memory only: never in the registry, recents, window storage, library, logs, recovery records, or any file or folder name, apart from the rename record below while a rename runs or after a crash cut it short.
- `startup.log` has one writer, which takes note and project names out of each line: from the first quote or absolute path to the last `.nm`, `.wm`, `.nmpr` or `.wmpr` becomes `<file>`. A project that takes a neutral name has its earlier log lines cleaned the same way.
- While a password is set, changed or removed, opening and saving what belongs to the file wait, then follow it to its new name; text typed meanwhile is saved there, or the window says that it is not saved yet. The old path leads to the new one only while the same project is there. A version of a Notepad that another machine wrote meanwhile is not overwritten without asking.
- The registry entry, which links a project to its window's unsaved work, follows the file and is never dropped just because the file is absent. A rename is written down first (`moving-<id>.json` beside the registry) until the registry has followed: a busy registry is tried again, and what a crash cut short is finished or undone at the next start, where a window the project got meanwhile with unsaved work is kept. When a project takes a neutral name, other entries with its project id whose file is missing take that name in their own folders and link up again when the project is opened there. One whose window folder holds unsaved work takes a large random number that no file is given, so no other project takes its place; one without is forgotten when the name is taken. The seeds, tabs and drafts window folders keep follow each entry, and drafts without unsaved text are deleted; one that only shares the old name, only when also one of the two has no project id and its folder is there without the file (nor its cloud placeholder).
- The working copy (§7) of a protected file is encrypted with the same key; unsaved changes left by a crash are recovered after the password.
- Set, change and remove: File › Notepad Password (a `.nm`), Projects › Project Password. A note inside a project uses the project's password. Save As from a protected note, and a note exported from a protected project, keep the password; saving as Markdown or code asks before writing unprotected.
- Nothing from inside a protected file is kept by the app: the library lists it by file name, with no text, title or tags, and keeps no recovery draft, version history, picture text or display copy of it. Setting a password deletes what was kept before; what a busy library or a crash left of it is deleted at the next start, before the file is opened. Until then a small file (`notes-library/sealing/<uuid>.json`, written before the file is encrypted) names the library records it is about, by id only, so that this also holds for a file that was renamed or deleted meanwhile; until the file is encrypted it also holds the salt of the password and names the process and computer that set it. What is not certain to be of a protected file, or to be saved, stays: a record that only has the path of a protected file keeps its history until the file is listed or opened, and an unsaved Notepad that an earlier version saved over the file, with words that the file's history lacks, is listed in the sidebar again.
- A small lock, named "Password protected", follows the name of a protected Notepad or project wherever it is listed: the sidebar, the tabs, the Notepads list, File › Open Recent and Projects › Open Recent, the Welcome window and the project name at the foot of the sidebar. It comes from the library record, the open document or the first bytes of the file (§11.1), never from decrypting it, and follows a password set or removed at once.
- Outside the protection: exports and prints you make; a project's file opened in another application (a plain copy while the project is open); PDF markup drawn in the reference pane; copies of the file made before the password was set, including backups and cloud history; the old file name of an existing project, which can remain in cloud history, backups, this computer's browser storage until it is rewritten, and other computers' recent lists.

