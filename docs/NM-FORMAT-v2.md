# NoteMind file format, version 2 (`.nm`)

Status: draft, with the owner's decisions of 2026-12-08 recorded (§10). Supersedes `FORMAT.md` (version 1) once implemented; this document is then the single source of truth for what NoteMind reads and writes.

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are to be read as in RFC 2119. Grammars are ABNF (RFC 5234) unless marked otherwise; `WSP` is space or tab, `LF` ends a line (a preceding `CR` is tolerated on read and preserved on write). Sections marked *(informative)* carry no requirements.

## 1. Overview

A NoteMind document is one local file with the extension `.nm`. It is a ZIP archive holding:

| Entry | Required | Contents |
| --- | --- | --- |
| `manifest.json` | yes | Four fields: format, version, identity, creation time (§2.3) |
| `document.md` | yes | The document text: Markdown with the NoteMind extensions (§3, §4) |
| `img/…` | no | Pictures shown in the document, drawing previews, drawing backdrops |
| `assets/…` | no | Every other file that belongs to the document (PDFs, attachments) |
| `strokes.sqlite` | when the document has ink | All pen strokes: drawings and ink on PDF pages (§5) |

Everything a person sets lives in `document.md`; all ink lives in `strokes.sqlite`; the Markdown points at ink by id and never contains stroke data. There is no cloud or sync component: a `.nm` is an ordinary file in an ordinary folder, and nothing in this format refers to a remote store.

Changes from version 1, in short: `assets/` is split into `img/` and `assets/`; stroke sidecars (`<picture>.json`, `pdf-ink-….json`) are replaced by one SQLite database; the manifest loses `kind`, `title`, `modified`, `meta`, `content` and the `files` checksum index; the kinds `drawing` and `workspace` are gone.

## 2. Container

### 2.1 ZIP rules

1. The file MUST be a single-volume ZIP archive (APPNOTE 6.3 subset). ZIP64, encryption, multi-disk archives and compression methods other than 0 (stored) and 8 (deflate) MUST NOT be used; a reader MUST reject an archive using them.
2. Compression is chosen so that packing is close to a file copy (§7 packs often). A writer MUST store (method 0) `strokes.sqlite` and every `img/` entry, MUST deflate `manifest.json` and `document.md`, and for an `assets/` entry SHOULD store it when it is already compressed (PDF, JPEG, PNG, ZIP, gzip, zstd, Office files) and MAY deflate it otherwise. A reader MUST accept either method on any entry.

   *(rationale)* Pictures are already compressed and binary64 stroke data deflates poorly, so compressing them costs time on every pack for little gain. With them stored, a pack is a sequential copy plus CRC-32. tar+zstd was considered and rejected: tar has no index, so reading one entry means scanning the file, and zstd is not read by standard ZIP tools; a stored-entry ZIP gives the cheap repack and keeps random access and universal tooling.
3. Entry names are UTF-8, use `/` as the separator, and MUST match:

   ```abnf
   entry-name = "manifest.json" / "document.md" / "strokes.sqlite" / folder-name
   folder-name = ("img/" / "assets/") segment *("/" segment)
   segment     = 1*name-char            ; and not "." or ".."
   name-char   = ALPHA / DIGIT / "_" / "." / " " / "-"
   ```

   This is the version 1 asset-name rule (`^assets\/[\w./ -]+$`) applied to both folders. Absolute paths, backslashes, empty segments, `.` and `..` segments, and drive prefixes cannot match and MUST be rejected. Each name is at most 255 bytes. Names MUST be unique under ASCII case folding. Directory entries MUST NOT be written; a reader MUST ignore a zero-length entry whose name ends in `/`.
4. A reader MUST reject an archive containing any other entry (including `strokes.sqlite-wal`, `-shm` or `-journal`), a duplicate name, or a missing `manifest.json` or `document.md`.
5. A writer SHOULD emit `manifest.json` first, `document.md` second and `strokes.sqlite` third, so a streaming reader can identify and index a document without reading its media.
6. A writer MUST write the complete archive to a temporary file in the same folder, flush it to disk, and replace the target by rename (§7.3). A reader never sees a partly written `.nm`.

### 2.2 Why these names

`document.md` is kept from version 1: unzipping a `.nm` yields a Markdown file whose relative links (`img/…`, `assets/…`) resolve in any Markdown viewer. `strokes.sqlite` says what it holds and what it is; the generic extension lets any SQLite tool open the extracted file. Both names are fixed so that no index entry is needed to find them.

### 2.3 `manifest.json`

A manifest stays, kept to the minimum, for two reasons. First, a version 1 reader that meets a manifest with `version: 2` refuses the file cleanly; without a manifest it would take the archive for a pre-manifest draft, ignore every attribute and silently lose the drawings on its next save. Second, a document's identity must change when the file is duplicated without `document.md` changing.

```json
{ "format": "notemind", "version": 2, "id": "3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a70", "created": "2026-12-08T09:30:00.000Z" }
```

| Member | Type | Rule |
| --- | --- | --- |
| `format` | string | MUST be `"notemind"` |
| `version` | integer | MUST be `2`. A reader MUST reject any other value except `1`, which selects §6 |
| `id` | string | 1 to 1000 characters; writers generate a lowercase UUID v4. Retained across saves; a duplicate gets a new one |
| `created` | string | ISO 8601 UTC timestamp, retained across saves |

UTF-8 JSON, at most 64 KiB. Unknown members MUST be preserved by a writer and ignored by a reader. The title is derived from the document text and the modification time is the file's own; neither is stored. Rebuildable caches (attachment byte counts, PDF page counts, previews, extracted search text) are not part of the file; an application MAY keep them outside it, keyed by content.

### 2.4 Integrity

A reader MUST verify each entry's CRC-32 and uncompressed size against its ZIP headers and reject the archive on mismatch. It MUST verify `strokes.sqlite` as in §5.7. Version 2 has no per-entry SHA-256 index: the ZIP CRC covers accidental damage, which is the threat for a local file. Because the database is stored uncompressed, its CRC-32 is the only whole-file check on it and MUST NOT be skipped.

### 2.5 Limits

| Limit | Value |
| --- | --- |
| Entries | 9,999 |
| `document.md` | 50 MiB |
| Any `img/` or `assets/` entry | 50 MiB |
| `strokes.sqlite` | 150 MiB |
| Sum of uncompressed entry sizes | 199 MiB |
| Archive file | 200 MiB |

A reader MUST enforce these while expanding (never trusting declared sizes alone) and MUST reject an archive exceeding them. A writer MUST NOT produce one.

### 2.6 Folder assignment

A file inserted as a picture (referenced with `![…](…)`), a drawing preview and a drawing backdrop go in `img/`. A file attached as a link (`[…](…)`) goes in `assets/`, whatever its type. A reader MUST resolve a destination to whichever entry the text names; the folder never changes how a reference is interpreted. Writers give imported files stable relative names. An entry referenced neither from `document.md` nor from `strokes.sqlite` (`pages.backdrop`) is unused; a writer MAY remove unused entries only on an explicit cleanup.

## 3. Markdown: base dialect

`document.md` is UTF-8. A writer MUST preserve a leading byte order mark and the file's line endings. The base dialect is CommonMark as parsed by markdown-it with these settings, which a conforming reader MUST match:

* GFM tables and GFM strikethrough (`~~text~~`) are on.
* Bare URLs are autolinked (linkify).
* Raw HTML is **off**: HTML is shown as text, with the exceptions of §4.10 (`<u>`) and §4.14 (`<br>`).
* A single newline is a soft break; typographic replacement is off.
* Link destinations are matched to archive entries as written, percent-decoded, or percent-encoded the way markdown-it normalizes them, in that order of availability.

A writer that regenerates Markdown from a rendered tree writes ATX headings, fenced code, `-` bullets and `*` emphasis, and backslash-escapes literal `<`, `>` and `~` in text. Fenced code, indented code and code spans are never read for extensions and never changed.

## 4. Markdown: NoteMind extensions

This is the complete list. A writer emits an extension only when there is something to say. For each: syntax, semantics, defaults and limits, preservation, and what a plain Markdown reader shows. Reading is lenient and writing canonical: where a section lists several accepted spellings, a reader MUST accept all of them and a writer MUST emit the one marked as written, leaving text it did not change exactly as it was.

| § | Extension | Form |
| --- | --- | --- |
| 4.1 | Front matter | `---` YAML block at the top |
| 4.2 | Attribute blocks and literal braces | `{…}` after a picture or link, `\{…}` |
| 4.3 | Picture width | `{width=N}` |
| 4.4 | Drawing | `{.drawing ink=ID}` |
| 4.5 | Attachment title | `{title="…"}` |
| 4.6 | PDF ink | `{ink=ID}` on a PDF link |
| 4.7 | Document link | `notemind:<id>` |
| 4.8 | Highlight | `==text==` |
| 4.9 | Task item | `- [ ]`, `- [x]` |
| 4.10 | Underline | `<u>text</u>` |
| 4.11 | Inline footnote | `^[text]` |
| 4.12 | Callout | `> [!NOTE]` |
| 4.13 | Page break | `\newpage` |
| 4.14 | Line break | `<br>` |
| 4.15 | Graphic block | fenced block with a graphic kind |
| 4.16 | Timeline | ```` ```timeline ```` |

### 4.1 Front matter

```abnf
front-matter = [BOM] "---" *WSP LF *fm-line ("---" / "...") *WSP [LF]
fm-line      = blank / comment / key-line / continuation
key-line     = key *WSP ":" [WSP value]        ; key: plain, "double-quoted" or 'single-quoted'
continuation = (WSP / "-" WSP) text            ; only after a key-line
comment      = *WSP "#" text
```

The block must start at the first byte of the file (after an optional BOM). If any line fits none of the four forms, or a continuation precedes the first key, the file has no front matter and the whole text is body. Either `---` or `...` closes the block on read; `---` is written.

NoteMind's keys, written in this order ahead of other keys when new:

| Key | Value | Read | Written |
| --- | --- | --- | --- |
| `notemind-id` | non-empty scalar | In a `.nm` it is kept as written and ignored: the manifest `id` is the identity. In a Markdown document it is the identity (§8.1) | Never added to a `.nm`; in a Markdown document per §8.1 |
| `tags` | list of strings | Flow list `[a, "b, c"]`, block list, or one comma-separated scalar | Flow list; omitted when empty |
| `pinned` | boolean | `true`/`yes`/`on`, `false`/`no`/`off`, case-insensitive, unquoted | `pinned: true` only when pinned |
| `collapsed` | list of strings | Folded headings, each `<heading text>#<occurrence>` (0-based) | Flow list; omitted when empty |
| `quickReference` | number or string | Version stamp of the Quick Reference document | As read |

Defaults: no tags, not pinned, nothing collapsed. Tags are normalized by the library (trimmed, one leading `#` removed, at most 60 characters each, duplicates removed, at most 100); normalization alone MUST NOT rewrite the line.

Preservation. A writer MUST keep verbatim and in place: every other key (`title`, `date`, `id`, …), comments, a known key whose value it cannot read, a second occurrence of a known key (the first wins), and a known key whose value did not change. Strings are written plain when they match `^[\p{L}\p{N}_][\p{L}\p{N}_ ./+()-]*$`, have no trailing space and do not read as a YAML boolean, null, number or date; otherwise as a JSON string. A body that itself begins with a valid front-matter block is written after an empty `---`/`---` block. An empty block the file already had stays.

Degradation: a plain reader shows a YAML block or a rule and some text at the top.

### 4.2 Attribute blocks and literal braces

```abnf
attr-block = "{" *WSP attr *(1*WSP attr) *WSP "}"
attr       = class / pair / flag
class      = "." 1*word
flag       = key
pair       = key "=" (bare / dq / sq)
key        = (ALPHA / "_") *(word)
word       = ALPHA / DIGIT / "_" / "-"
bare       = 1*(%x21 / %x23-26 / %x28-7A / %x7C / %x7E-10FFFF)   ; no space, quote or brace
dq         = DQUOTE *(("\" CHAR) / <any char but DQUOTE, "\", LF>) DQUOTE
sq         = "'" *(("\" CHAR) / <any char but "'", "\", LF>) "'"
```

In a quoted value `\c` stands for `c`. A block is one line and contains no `{` outside quotes.

A block is **metadata** only when all of the following hold; otherwise it is ordinary text and MUST be left untouched:

1. It starts immediately after the closing `)` of an inline picture or link, or after the closing `]` of a reference-style picture (`![a][p]`, `![p][]`, `![p]`) whose definition exists.
2. Every attribute is one listed for that position in §4.3 to §4.6, no attribute repeats, and every value is valid.
3. For a link: the destination resolves to an entry of the document (`img/…` or `assets/…`).

A block that fails any rule is preserved byte for byte. In particular `[a](https://example.com){title="x"}` keeps its braces as text. (The version 1 implementation lifts such a block out on read and never writes it back, losing the text; that is a bug, and a version 2 implementation MUST NOT have it.)

Literal braces: text `{…}` that would satisfy these rules is written `\{…}` and read back as `{…}`. A writer MUST add the backslash; a reader MUST remove exactly that one.

A writer emits attributes in this order: picture `.drawing`, `ink`, `docked`, `ink-only`, `width`; link `title`, `ink`. A value is written bare when it matches `^[\w./%+-]+$`, otherwise double-quoted with `\` and `"` escaped.

Degradation: a plain reader shows the block as text after the picture or link.

### 4.3 Picture width

`![Alt](img/photo.png){width=320}`

```abnf
width-attr = "width=" 1*5DIGIT ["px"]
```

Display width in CSS pixels, an integer from 16 to 8192; outside that range the block is not metadata. Default: the picture's natural width. Written without `px`. Applies to any picture, including a remote one and a drawing.

### 4.4 Drawing

`![Drawing](img/7c1f….svg){.drawing ink=7c1f0b52-6e0a-4d6c-9a8e-2f4f8f1d3b10 docked=false ink-only=true width=640}`

```abnf
drawing-attrs = ".drawing" [ink-attr] [docked-attr] [ink-only-attr] [width-attr]   ; any order
ink-attr      = "ink=" ink-id
ink-id        = 1*64(ALPHA / DIGIT / "_" / "-")
docked-attr   = "docked=" ("true" / "false")
ink-only-attr = "ink-only=true" / ".ink-only" / "ink-only"
```

* A drawing is a picture with the class `drawing`. The picture is a rendered **preview** (SVG) so every Markdown reader shows the drawing; the editable strokes are the rows of `strokes.sqlite` whose `drawings.id` equals `ink` (§5). When preview and database differ, the database is the truth and a writer regenerates the preview on save.
* `ink` absent, or naming no row: the picture opens as a background with an empty ink layer. A writer MUST keep an unresolved `ink` value as written.
* `docked`: whether the pane sits in the text flow. Default when absent: docked, unless `ink-only` is set, in which case floating.
* `ink-only`: the pane shows strokes without its paper. Default false. Three spellings are read; `ink-only=true` is written.
* `ink`, `docked` and `ink-only` without `.drawing` make the block text, not metadata.
* A reader MUST also accept the version 1 attribute `strokes=<value>` in this position and ignore its value; a version 2 writer never emits it.
* Writers generate `ink-id` as a lowercase UUID v4. Each id SHOULD be referenced by one picture; copying a drawing MUST copy its rows under a new id. If two pictures name the same id they are the same drawing.

Why an id and not a path or inline data: stroke data is large and binary, so it cannot live in the text; an id survives renaming the preview, has no escaping problems, is one indexed lookup, and gives drawings and PDF ink the same reference form. Version 1's path form had to be re-derived from the picture name anyway and its written value was not read.

Degradation: a plain reader shows the preview picture followed by the literal `{.drawing ink=…}`.

### 4.5 Attachment title

`[Report.pdf](assets/report.pdf)` — the link is the truth and its text is the title, with `[`, `]` and `\` backslash-escaped.

```abnf
title-attr = "title=" (dq / sq)      ; non-empty
```

`{title="…"}` is written only when the stored title differs from the unescaped link text; on read it wins over the link text.

### 4.6 PDF ink

`[Report.pdf](assets/report.pdf){ink=5b0e7c1a-9d2f-4a37-8c55-0a1b2c3d4e5f}`, with a title: `{title="…" ink=…}`.

```abnf
link-attrs = [title-attr] [ink-attr]     ; any order, at least one
```

`ink` names a `drawings` row of kind `pdf`; its pages hold the ink written on the PDF's pages (§5.3). The row records the SHA-256 of the PDF it was written on. When the attachment's bytes no longer hash to that value, a reader MUST keep the ink and SHOULD offer it as ink of an earlier version rather than paint it on changed pages. A reader MUST also accept the version 1 form `ink='<JSON object>'` (value begins with `{`) and convert it per §6.

Degradation: a plain reader shows an ordinary link followed by the literal block.

### 4.7 Document link

```abnf
doc-link = "[" title "](notemind:" id ")"
```

`id` is the target's identity: a `.nm`'s manifest `id`, or a Markdown document's id (§8.1). Resolution is local only: the application looks the id up among the files it knows on this machine, which are the documents in its library folder and its recently opened files. An unresolved link is kept as written and shown as unavailable. Degradation: a link with an unknown scheme.

### 4.8 Highlight

```abnf
highlight = "==" 1*<any char but LF> "=="
```

The first following `==` on the same line closes it; there is no flanking rule; the content is parsed as inline Markdown. Rendered as `<mark>`. Degradation: literal `==`.

### 4.9 Task item

A list item (bulleted or ordered) whose first paragraph begins with `[ ] `, `[x] ` or `[X] ` (the trailing space is required) is a task; `x`/`X` means done. Written `- [ ] ` and `- [x] `. Degradation: GFM readers show a checkbox, others the literal brackets.

### 4.10 Underline

```abnf
underline = "<u>" inline "</u>"      ; tag names case-insensitive
```

Opening and closing tag must lie in the same inline run; an opening tag with no closing tag after it is text. This is the only inline HTML element interpreted. Degradation: HTML-enabled readers underline, others show the tags.

### 4.11 Inline footnote

```abnf
footnote = "^[" 1*note-char "]"
```

Pandoc inline note. Brackets inside nest; `\` escapes the next character; the content must not be blank and is not itself scanned for footnotes. Notes are numbered in document order; the list a renderer shows at the end is generated and MUST NOT be written to the file. Degradation: literal `^[text]` (a note in Pandoc).

### 4.12 Callout

```abnf
callout = ">" [SP] "[!" kind "]" *WSP [text] LF *(">" line LF)
kind    = "NOTE" / "TIP" / "IMPORTANT" / "WARNING" / "CAUTION"     ; case-insensitive on read
```

The marker must begin the first text of the block quote; text after it on the same line is the start of the body. Written uppercase on its own line, followed by the quoted body. Degradation: GitHub renders it; others show a quote starting with `[!NOTE]`.

### 4.13 Page break

```abnf
page-break = 0*3SP "\newpage" *WSP LF
```

A block on its own line; breaks the page in print, PDF and Word output. Written with a blank line before and after. Degradation: the literal `\newpage` (a page break in Pandoc/LaTeX).

### 4.14 Line break

`<br>`, `<br/>` or `<br />` (case-insensitive) is a hard line break anywhere inline. It is how a table cell or a heading holds more than one line; written `<br>`.

### 4.15 Graphic block

A fenced code block whose info string's first whitespace-separated word, lowercased, names a registered graphic kind is drawn as that graphic. The source stays in the file; the editor shows only the graphic. **Registered kinds in version 2: `timeline` only.** A new kind is added by a revision of this section.

Rules common to all kinds:

* The fence MUST be closed (a line of at least as many of the same fence character). An unclosed graphic fence is ordinary code, so it never hides the rest of the document.
* A writer MUST keep the info string exactly (```` ```timeline extra ````) and the fence characters, lengthening a backtick fence only when the body contains a line starting with a fence of that length.
* Header key `width`:

  ```abnf
  width-line = %i"width" *WSP ":" [WSP] 1*DIGIT [comment]
  ```

  Unindented, before the kind's first body line. Display width in whole CSS pixels, read clamped to 160–2400; default: the graphic's natural width. It is the width of the frame the graphic is laid out in: a kind that lays itself out (timeline) keeps its text size and never goes below its own narrowest layout; any other kind is scaled. A value that is not a whole number is kept as written and reported as not shown. A writer changes only this line, inserts a new one after the kind's own header keys, and removes it on reset.
* Lines a kind cannot read are not drawn, MUST be listed to the user, and MUST be kept by a rewrite.

Degradation: a plain reader shows the fence as a readable code block.

### 4.16 Timeline

````markdown
```timeline
title: NoteMind
layout: horizontal
scale: time
today: true
width: 900
- 2025-03: First sketch
- 2025-09-14 10:00: Launch       # a comment
  note: Shipped 1.0
  color: green
- 2026-01 .. 2026-03: Beta
```
````

```abnf
timeline   = *header-line *entry
header-line = key *WSP ":" [WSP] value [comment] LF      ; unindented, before the first entry
entry      = "-" 1*WSP when *WSP [":" [WSP] title] [comment] LF *entry-line
entry-line = 1*WSP (key *WSP ":" [WSP] value / note-text) [comment] LF
when       = date [*WSP ".." *WSP date]
date       = 4DIGIT ["-" 1*2DIGIT ["-" 1*2DIGIT [(SP / "T") 1*2DIGIT ":" 2DIGIT]]]
key        = ALPHA *(ALPHA / DIGIT / "_" / "-")          ; case-insensitive
comment    = (start-of-line / 1*WSP) "#" (WSP text / end-of-line)
```

Header keys (all optional, any order):

| Key | Values | Default |
| --- | --- | --- |
| `title` | text | none |
| `layout` | `horizontal`; anything else reads as `vertical` | `vertical` |
| `scale` | `time` (spacing proportional to dates); anything else reads as `even` | `even` |
| `today` | `true`/`yes`/`on`/`1` draw a marker at today's date; anything else is false | `false` |
| `width` | §4.15 | natural width |

Entries. Month is 1–12, day valid for the month, hour 0–23, minute 0–59; a time needs a full date. One-digit months, days and hours are read; a writer keeps a date's text as written and writes new dates zero-padded (`YYYY-MM-DD HH:MM`). A range is drawn as a bar and covers its whole last period (`2026-01 .. 2026-03` runs to the end of March); a reversed range is drawn in order. The title is optional. Entry keys: `note` (second line of text), `color` (`blue`, `green`, `orange`, `red`, `purple`, `teal`, `gray` or `#rrggbb`; `colour` is read as an alias and written `color`), `icon` (drawn in place of the dot: the first grapheme only; the file keeps what was written). An indented line without a key continues the note.

Comments: `#` starts a comment at the start of a line or after whitespace when a space or the line end follows, so `#22aa55` and `C#` are not comments; `\#` is a literal `#` in that position.

Semantics and preservation. Entries are drawn sorted by start date (equal dates keep file order; a point before a range); an editor saves them in that order. An entry whose date cannot be read is drawn last with its date text as written. An unindented `key: value` line after the first entry, and any other unreadable line, is not drawn and falls under the last rule of §4.15. A rewrite keeps unknown header and entry keys, comments with the spacing before them, and unread lines after the header or after the entry they followed; it writes header keys in the order `title`, `layout`, `scale`, `today`, `width`, then the rest. The graphic is a self-contained SVG with system fonts, a transparent background and colours that follow `prefers-color-scheme`.

## 5. Stroke database, `strokes.sqlite`

### 5.1 File

A SQLite 3 database, modeled on ScrollMind's `.sm` (application id, `user_version`, one row per stroke, an integer z-order column with an index, a key/value metadata table), with two differences that the volume of NoteMind ink requires: one database holds many drawings, and points are a binary blob rather than JSON text.

| Property | Value |
| --- | --- |
| `PRAGMA application_id` | `0x4E4D494B` (`NMIK`) |
| `PRAGMA user_version` | `1` (the schema version) |
| `PRAGMA page_size` | `4096` |
| `PRAGMA encoding` | `UTF-8` |
| `PRAGMA journal_mode` | `DELETE` at rest (in the archive, and in a closed Markdown document's folder): no `-wal`, `-shm` or `-journal` companion exists. WAL only in an open working copy (§7) |
| `PRAGMA auto_vacuum` | `NONE` |

The archived copy MUST be a self-contained, checkpointed database; a writer SHOULD produce it with `VACUUM INTO` or the backup API so it carries no free pages. The schema MUST contain only the tables and indexes below: no views, triggers, virtual tables or `WITHOUT ROWID` tables, so that a small read-only b-tree reader (as ScrollMind's `sm-file.mjs`) can read it without SQLite. A document without ink MAY omit the entry; a reader treats a missing entry as an empty database.

The database is never used in place inside the archive: an application works on the extracted copy of §7, where saves are incremental per stroke as in ScrollMind, and snapshots it into the archive when packing.

### 5.2 Schema

```sql
PRAGMA application_id = 0x4E4D494B;
PRAGMA user_version   = 1;

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL                 -- JSON
);

CREATE TABLE drawings (
  id          TEXT PRIMARY KEY,       -- ink-id (§4.4), the value of ink= in the Markdown
  kind        TEXT NOT NULL,          -- 'pane' | 'pdf'
  name        TEXT NOT NULL DEFAULT '',
  source_hash TEXT,                   -- pdf: lowercase hex SHA-256 of the PDF bytes; pane: NULL
  page_count  INTEGER,                -- pdf: pages in that PDF (1..10000); pane: NULL
  extra       TEXT                    -- JSON object or NULL; preserved verbatim
);

CREATE TABLE pages (
  id         INTEGER PRIMARY KEY,
  drawing_id TEXT    NOT NULL REFERENCES drawings(id) ON DELETE CASCADE,
  page       INTEGER NOT NULL,        -- pane: 0; pdf: 1-based page number
  aspect     REAL    NOT NULL,        -- sheet width / height
  extent_x   REAL, extent_y REAL, extent_w REAL, extent_h REAL,   -- paper extent; all NULL = unit sheet
  paper      TEXT    NOT NULL DEFAULT '{}',   -- JSON object: kind, spacing, colour; preserved verbatim
  backdrop   TEXT,                    -- entry name under img/, or NULL
  UNIQUE (drawing_id, page)
);

CREATE TABLE strokes (
  id          INTEGER PRIMARY KEY,
  page_id     INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL,       -- z-order: painted ascending
  tool        INTEGER NOT NULL DEFAULT 0,
  color       TEXT    NOT NULL,       -- '#rrggbb', letter case as captured
  width       REAL    NOT NULL,       -- > 0, in thousandths of the sheet width
  format      INTEGER NOT NULL,       -- point encoding, §5.4
  point_count INTEGER NOT NULL,
  points      BLOB    NOT NULL,
  x0 REAL NOT NULL, y0 REAL NOT NULL, x1 REAL NOT NULL, y1 REAL NOT NULL    -- bounds cache
);
CREATE UNIQUE INDEX strokes_order ON strokes (page_id, order_index);
```

### 5.3 Column semantics

* **`drawings`**: one row per inked object the Markdown can reference. `pane` is a drawing (§4.4) and has exactly one page, numbered 0. `pdf` is the ink of one PDF attachment (§4.6) and has zero or more pages numbered 1 to `page_count`; a page without ink has no row.
* **`pages.aspect`**: 0.1 to 10 for a pane; greater than 0 and at most 1,000,000 for a PDF page.
* **Extent**: the paper may extend beyond the unit sheet. When set, `extent_x ≤ 0`, `extent_y ≤ 0`, `extent_w ≥ 1`, `extent_h ≥ 1`, and the extent contains the unit square.
* **`pages.backdrop`**: the picture drawn beneath the ink, stored as an `img/` entry (version 1 embedded it as a base64 data URL in the stroke file). Allowed types: PNG, JPEG, WebP, GIF, BMP, AVIF, SVG.
* **`strokes.tool`**: `0` pen, `1` marker, `2` fountain pen, `3` highlighter. A reader MUST paint an unknown value as pen and a writer MUST preserve it. A highlighter's transparency is a property of the tool; `color` keeps the picked colour.
* **`strokes.color`**: letter case is preserved because stroke fingerprints cover it.
* **`order_index`**: unique per page, not necessarily dense. A stroke's `id` is stable for the life of the row; strokes are immutable, so an edit deletes the row and inserts a new one.
* **Bounds** (`x0 ≤ x1`, `y0 ≤ y1`) cover the points only, not the stroke width. They are a cache: a reader MAY trust them for culling and hit-testing and MUST recompute them when they are inconsistent with the points.
* **`meta`**: reserved keys `generator` (JSON string, the writing application and version). Unknown keys MUST be preserved.

### 5.4 Point encoding

Coordinates are normalized to the sheet: `x` in units of the sheet's width and `y` in units of its height, so the unit square is the sheet, and values outside it lie on the extended paper. All numbers are IEEE 754 binary64, little-endian, finite, and such that `n × 10000` is finite.

| `format` | Layout of `points` | Bytes |
| --- | --- | --- |
| `1` | `point_count` × (`x`, `y`) | `16 × point_count` |
| `2` | `point_count` × (`x`, `y`, `pressure`) | `24 × point_count` |

Pressure is the captured value (nominally 0 to 1); a stroke of format 1 has no pressure and is painted at constant width. `length(points)` MUST equal the size in the table. A reader MUST refuse to edit a page that has a stroke of unknown `format`, MUST preserve its rows, and SHOULD show the preview instead.

The encoding is exact on purpose: committed strokes are immutable and their identity and fingerprints depend on every bit, and the version 1 binary sidecar (`NMGFX2`) already stored binary64. It is the same byte layout as that sidecar's point records, so conversion is a copy. No compact or lossy `format` is defined (§10).

### 5.5 Limits

Per page: at most 2,000,000 strokes and 2,000,000 points. Per `pdf` drawing: at most 10,000 pages. Whole file: 150 MiB (§2.5). A `drawings.extra` or `pages.paper` value is at most 16 KiB.

### 5.6 Invariants

1. Every `pages.drawing_id` names a `drawings` row and every `strokes.page_id` a `pages` row. Writers MUST maintain this themselves; they MUST NOT rely on foreign-key enforcement being on.
2. `drawings.id` matches `ink-id`. `kind = 'pane'` implies exactly one page with `page = 0` and NULL `source_hash`/`page_count`; `kind = 'pdf'` implies a 64-digit `source_hash`, a `page_count`, and pages within `1..page_count`.
3. A non-NULL `pages.backdrop` names an existing `img/` entry (in a Markdown document, a path relative to the companion folder, §8.1).
4. **Dangling reference** (Markdown `ink=` with no row): legal; see §4.4.
5. **Orphan** (a `drawings` row no `ink=` in `document.md` names): legal. A reader MUST ignore it. A writer MUST keep orphans on an ordinary save, so that cutting a drawing's line in the Markdown source and pasting it back loses nothing, and removes them only on an explicit cleanup.
6. A reader MUST reject a row violating invariants 1 or 2 or the numeric constraints of §5.3–§5.5 by treating that drawing as unreadable (preview shown, rows preserved, no editing), not by rejecting the document.

### 5.7 Opening and versioning

A reader MUST open the database read-only with extensions disabled and `trusted_schema=OFF`, then check in order: `application_id`; `user_version`; that each table has exactly the columns of §5.2 in that order; `PRAGMA quick_check`. A wrong application id, a damaged layout or a failed check makes the document's ink unreadable: the reader MUST still open the text and pictures, MUST tell the user, and MUST NOT save over the file without the user's decision.

`user_version` counts schema revisions. A reader MUST refuse to write a database whose `user_version` is higher than it knows and MUST preserve the entry byte for byte if it saves the document. New `tool` values and new `meta` keys do not raise it; a new `format` value, column or table does. The archive `version` (§2.3) rises only when the container or the Markdown rules change incompatibly.

## 6. Reading version 1 and converting

A version 2 reader MUST read: a `.nm` whose manifest has `version: 1`; a `.wm` (the same archive under its older extension); and an archive with `document.md` and no manifest (an early draft). It applies the version 1 rules of `FORMAT.md` to obtain the document, including the pre-1.11 case (a manifest `meta` without `"markdownMetadata": 1`: `document.md` is all body and tags, pin, folded headings, widths, panes, attachment titles and PDF ink references come from `meta`; where both hold a value, the Markdown wins).

A writer MUST NOT write version 1. On the first save it writes version 2 as follows; if any step cannot be completed without losing ink, it MUST fail and leave the original file untouched.

1. **Manifest.** Keep `id` and `created` (generate them for a draft). Drop `kind`, `title`, `modified`, `content`, `files` and `meta`; values in `meta` that a person set are already in the Markdown by step 2.
2. **Metadata into Markdown.** Serialize front matter and attributes as §4 (this is the version 1.11 migration, unchanged), including the `\{…}` guard and the empty front-matter guard.
3. **Folders.** Every `assets/` entry referenced as a picture, and every drawing preview, moves to `img/` under the same remaining path; its destinations in `document.md` (inline and reference definitions) are rewritten in whichever spelling they used. Everything else stays in `assets/`. On a name collision the moved file gets a new stable name.
4. **Drawings.** For each picture with `.drawing`, or with an adjacent `<picture>.json` entry: read that entry (JSON `notemind-graphics` version 1, or binary `NMGFX2`); create a `drawings` row (`pane`, new UUID, `name`) and its page 0 (`aspect`, `extent`, `paper`); write a decoded `backdrop` data URL as an `img/` entry; insert one `strokes` row per stroke in order (`order_index` = position, `tool` = 0, `format` = 2 when the stroke has pressures, else 1; points copied bit for bit; bounds computed). Replace `strokes=…` with `ink=<id>`; `docked`, `ink-only` and `width` carry over. A `strokes=` value that differs from the picture's name plus `.json` was never read in version 1 and is dropped. Delete the `.json` entry.
5. **PDF ink.** For each link with `ink='{"version":1,"id":…,"sourceHash":…,"pages":{…}}'` (or, lacking the attribute, the same object under `meta.attachments[…].reference`): create a `drawings` row (`pdf`; `id` = the reference's `id` if it matches `ink-id`, else a new UUID; `source_hash`; `page_count` from the PDF). For each `pages[n].asset`, read the ink file, take `aspect` from its `paper.pdfReference`, verify that its `sourceHash` and `page` agree, and insert page `n` and its strokes as in step 4. Replace the attribute with `ink=<id>`. `revision` and `generation` are dropped: they guarded an external ink store that no longer exists. Delete the ink entries.
6. **Kinds.** A `drawing` archive (one picture plus `drawing.json`) converts by steps 3–4 and `drawing.json` is dropped. A `workspace` archive is not converted: as in version 1, opening it writes a `.wmpr` beside it and leaves the file untouched. A `recovery.json` entry belongs to local recovery and is not carried over.
7. **Extension.** A `.wm` is saved as a `.nm` beside it; the `.wm` is left in place.

Conversion is one-way: a version 1 application refuses a version 2 file by its manifest version.

## 7. Working copy

A `.nm` is never edited in place. This section is normative for an application that edits `.nm` files, because the format's safety (a `.nm` is always a complete, valid archive) depends on it.

### 7.1 Working folder

1. On opening `X.nm` the application unpacks it into a working folder in its own local data directory, `<userData>/open/<manifest id>/` (with a numeric suffix when that name is taken by a working copy of a different file). The working folder MUST NOT be beside the document or anywhere inside the user's document folders.
2. The working folder holds the version 2 layout exactly (`manifest.json`, `document.md`, `img/`, `assets/`, `strokes.sqlite`) plus `working.json` (§7.2) and a lock file. A version 1 file is converted (§6) while unpacking; the `.nm` itself is not touched until the first pack.
3. `strokes.sqlite` is opened in WAL mode with `synchronous=FULL`; each committed stroke is one small transaction. `document.md` and other files are replaced by write-to-temporary-and-rename inside the folder.
4. The lock file names the owning process. A second open of the same document on the same machine MUST join the owner or open read-only; it MUST NOT unpack a second working copy of the same file.

### 7.2 `working.json`

```json
{
  "format": "notemind-working", "version": 1,
  "id": "3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a70",
  "source": { "path": "C:/Users/…/Notes/X.nm", "size": 1048576, "mtimeMs": 1796722200000, "directory": "<hex SHA-256 of the ZIP central directory>" },
  "unpacked": "2026-12-08T09:30:00.000Z",
  "changed": "2026-12-08T09:41:12.000Z",
  "packed": "2026-12-08T09:40:00.000Z"
}
```

`source` is the **stamp** of the `.nm` this working copy corresponds to: taken when it is unpacked and again after every successful pack. The central directory holds every entry's name, size and CRC-32, so its hash identifies the archive's content without reading the whole file. A `.nm` *matches* the stamp when its size and central-directory hash are equal to the stamp's (`mtimeMs` is a shortcut: when path, size and time are all equal the hash need not be computed). `changed` is the time of the last change made in the working copy (null if none); `packed` the time of the last successful pack (null if none). `working.json`, the lock file and SQLite's `-wal`/`-shm` files are never packed.

### 7.3 Packing

The working folder is packed back into the `.nm`:

* 30 seconds after the last change (debounced: each change restarts the wait);
* every *N* minutes while there are unpacked changes (a user setting, default 5), so continuous writing cannot postpone a pack indefinitely;
* on an explicit Save;
* on closing the document and on application exit, before the working folder is removed.

Timed packs run in the background and MUST NOT block input. A pack is skipped when `changed` is not later than `packed`, so a document that was only viewed (including a version 1 file) is never rewritten.

Steps, in order:

1. Verify that the target still matches `source`. If it does not (the file was replaced, edited or deleted by something else), the pack MUST NOT overwrite it: the application asks the user (overwrite, save the working copy under another name, or discard it).
2. Take a consistent snapshot: the document text as of one moment, and the database as of the same moment by `VACUUM INTO` a temporary file (or `wal_checkpoint(TRUNCATE)` followed by a copy under a read transaction). Regenerate the preview of every drawing whose strokes changed.
3. Write a complete new archive (§2) to a temporary file in the target's folder.
4. Flush the temporary file to disk (`fsync`; on Windows through a writable handle).
5. Rename it over the target, and flush the directory where the platform allows.
6. Update `source` and `packed` in `working.json`.

If any step fails, the target is left as it was, the working folder is kept, and the pack is retried at the next trigger; a failure on close MUST be reported and MUST NOT delete the working folder. At no point does a partial `.nm` exist under the document's name.

### 7.4 Close and recovery

After a clean close (final pack succeeded, or there was nothing to pack) the working folder is deleted. A working folder that exists with no live owner is the remains of a crash. On opening a `.nm`, the application looks for a working folder whose `working.json` has the same `id` and `source.path`, and:

| Working copy | The `.nm` now | Action |
| --- | --- | --- |
| `changed` is null or not later than `packed` | any | Nothing was lost. Delete the working folder; open the `.nm` |
| `changed` later than `packed` | matches `source` | The working copy is newer. The application MUST offer it as recovery and MAY use it without asking; it then continues from the working folder and packs |
| `changed` later than `packed` | differs from `source` | Both changed. The application MUST ask, and MUST be able to keep both (open the `.nm`, save the working copy as a separate file). Neither is discarded silently |
| unreadable (`working.json` missing or damaged, database fails §5.7) | any | Open the `.nm`; keep the folder aside for manual recovery rather than deleting it |

On recovery SQLite replays the WAL by itself when the database is opened, so strokes committed up to the crash are present. A leftover working folder whose `.nm` no longer exists at `source.path` is offered as a recovered document at startup.

## 8. Related files outside the container

### 8.1 Markdown documents (`<name>.md` + `<name>.assets/`)

A plain Markdown document uses the dialect of §3–§4 unchanged and keeps its files in a companion folder beside it, laid out like the inside of a `.nm`:

| Path | Contents |
| --- | --- |
| `<name>.md` | The document text (what `document.md` is in a `.nm`) |
| `<name>.assets/img/…` | Pictures, drawing previews, backdrops |
| `<name>.assets/assets/…` | Other attached files |
| `<name>.assets/strokes.sqlite` | Ink, with exactly the schema and rules of §5; absent when there is no ink |
| `<name>.assets/notemind.json` | Optional: `{ "format": "notemind", "version": 2, "id": …, "created": … }` |

* Destinations are relative to the `.md`: `![Alt](<name>.assets/img/photo.png)`, `[Report.pdf](<name>.assets/assets/report.pdf)`, written percent-encoded or in `<…>` when the name needs it. The names below the companion folder follow `folder-name` (§2.1). `pages.backdrop` is relative to the companion folder (`img/…`). The companion folder is created only when there is something to put in it.
* Identity: front matter `notemind-id` when present, otherwise `notemind.json`'s `id`. NoteMind writes `notemind-id` when the front matter already has it or NoteMind writes another of its keys; a plain file it only edited stays plain, with its identity in `notemind.json`. `notemind.json` holds nothing a person set and no caches; deleting it loses only the identity of a file without `notemind-id`.
* There is no archive, so there is no working copy and no packing: the application edits the files in place, replacing `<name>.md` atomically and committing strokes to `strokes.sqlite` as they are made (WAL while open). On close it MUST checkpoint and return the database to `journal_mode=DELETE`, so that the folder at rest has no `-wal`/`-shm` companions and can be copied as plain files. The text and the database cannot be replaced in one atomic step; the dangling-reference and orphan rules (§5.6) make every intermediate state valid.
* The limits of §2.5 apply to the corresponding files. Import reads only local files inside the Markdown file's own directory, resolves real paths, and never downloads remote content.
* Conversion from version 1 on first save: files directly in `<name>.assets/` move into `img/` or `assets/` by the rule of §2.6 and their destinations are rewritten; `<picture>.json` stroke files and PDF ink files become rows as in §6 steps 4–5 and are deleted; `notemind.json` is rewritten to the four members above. A version 1 `notemind.json` without `"markdownMetadata": 1` means the front matter is read but a `{…}` after a picture or link is text, and its metadata comes from that file.

### 8.2 Project file, `.wmpr` (unchanged)

UTF-8 JSON with the keys `excluded`, `files`, `folders` and `version` (2), printed with sorted keys, two-space indent and `"key" : value`. Paths are relative to the project file's folder when at or under it, absolute otherwise; a path from another kind of machine is kept exactly as written. Unknown keys are kept. A version above 2 opens read-only and is never written. A project links to files; it does not contain them.

### 8.3 Local stores *(informative)*

Version history and Recently Deleted are application state, not part of a document. The working folder of §7 replaces version 1's separate recovery drafts for open documents. Text and Python files are plain UTF-8 text.

## 9. Conformance

**A conforming reader MUST:**

1. Enforce §2.1, §2.4 and §2.5 before using any content, and never write an entry outside its own extraction area.
2. Accept manifest versions 1 and 2 and reject others without modifying the file.
3. Parse `document.md` per §3 and recognise every extension of §4 in every accepted spelling, treating anything that fails an extension's rules as ordinary Markdown.
4. Resolve `ink=` through `strokes.sqlite` per §5, degrade per §5.6 and §5.7, and never fetch remote content while opening a document.
5. Ignore unknown manifest members, unknown front-matter keys, unknown `meta` keys and orphan drawings.

**A conforming writer MUST:**

1. Produce archives satisfying §2 and a database satisfying §5.1–§5.6, with `version: 2`.
2. Round-trip: opening and saving a version 2 document without edits yields a byte-identical `document.md` and logically identical rows in `strokes.sqlite`.
3. Preserve everything §4 and §5 mark as preserved: unknown keys, comments, line endings, the BOM, literal braces and non-metadata `{…}` blocks, unread graphic-block lines, unresolved `ink` values, unknown `tool` values, `extra`, `paper`, and orphans.
4. Write the canonical spelling wherever §4 names one, and only for text it changes.
5. Never place stroke data in `document.md`, and never write version 1 attributes (`strokes=`, JSON `ink=`), sidecar stroke files, or any sync or cloud identifier.
6. Keep `id` and `created` across saves, and replace files atomically.

**A conforming editor** (an application that opens documents for editing) MUST additionally follow §7 for `.nm` files and §8.1 for Markdown documents.

**A writer SHOULD** order entries per §2.1(5) and regenerate a drawing's preview whenever its strokes change. **A writer MAY** remove unused entries and orphans on an explicit cleanup.

A plain Markdown reader is not a conforming reader; the "degradation" notes in §4 describe what it shows.

## 10. Decisions and notes for implementers

### 10.1 Decisions (owner, 2026-12-08)

| Topic | Decision |
| --- | --- |
| Container | One `.nm` ZIP; edited through a working copy that is packed in the background (§7). Not tar+zstd, not a folder package |
| Compression | `strokes.sqlite` and `img/` stored, text deflated (§2.1) |
| Manifest | The four-field `manifest.json` stays (§2.3) |
| Version 1 files | `.nm` v1, `.wm` and manifest-less drafts open as they are and are converted in place on first save (§6) |
| Markdown documents | Same layout and the same `strokes.sqlite` inside `<name>.assets/` (§8.1) |
| Point precision | Exact binary64 only; no compact format (§5.4) |
| Backdrops | `img/` entries referenced from `pages.backdrop` (§5.3) |
| Orphan ink | Kept until an explicit cleanup (§5.6) |
| Caches | Not in the file; rebuilt or cached locally (§2.3) |
| Checksums | ZIP CRC-32 only; no SHA-256 index (§2.4) |
| Limits | Unchanged from version 1 (§2.5, §5.5) |
| Stroke tools | `strokes.tool` reserved now: pen, marker, fountain pen, highlighter (§5.3) |
| Drawing previews | An SVG preview per drawing in `img/`, regenerated from the database (§4.4) |
| `notemind:` links | Resolved among local files NoteMind knows: the library folder and recently opened files (§4.7) |
| Sync | None. No iCloud or other cloud identifier appears anywhere in the format |

### 10.2 Where this document differs from `FORMAT.md` version 1 *(informative)*

`FORMAT.md` had drifted from the code. This document describes what the code reads, and is authoritative. For an implementer comparing the two:

1. `\newpage`, `^[…]` footnotes, `<u>`, `<br>`, callouts and strikethrough were implemented but undocumented (§3, §4.10–§4.14).
2. The per-entry limit was documented as 50 MiB while binary stroke files were allowed 150 MiB; the latter is now the database limit (§2.5).
3. `.ink-only` and a bare `ink-only` are read besides `ink-only=true` (§4.4).
4. Timeline: `today` accepts `on` and `1`; one-digit months, days and hours are read; `colour` is an alias; unknown `layout` and `scale` values read as the default (§4.16).
5. Front matter: `...` closes a block; `pinned` accepts `yes`/`on`/`no`/`off` (§4.1).
6. A picture with an adjacent `.json` entry was a drawing even without `.drawing`; conversion handles both (§6 step 4).
7. Version 1 PDF ink references carried an undocumented `generation`; it is dropped with `revision` (§6 step 5).
8. `NMGFX3` and stroke kinds existed only as a plan (`docs/STROKE-KIND-PLAN.md`); `strokes.tool` takes their place (§5.3). A version 1 file never contains `NMGFX3`.
9. ScrollMind stores points as JSON text; the binary point layout here is NoteMind's own `NMGFX2` (§5.4).

**Known bug to fix in the implementation.** The version 1 code removes an attribute-shaped block after a link that is not an attachment (`[a](https://example.com){title="x"}`) on read and does not write it back. §4.2 requires such a block to be preserved as text.
