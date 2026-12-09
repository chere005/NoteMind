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
| `strokes/<ink-id>.sqlite` | one per inked drawing or inked PDF | The pen strokes of that drawing, or the ink on that PDF's pages (§5) |

Everything a person sets lives in `document.md`; all ink lives in the stroke databases; the Markdown points at ink by id (`ink=<ink-id>` names `strokes/<ink-id>.sqlite`) and never contains stroke data. There is no cloud or sync component: a `.nm` is an ordinary file in an ordinary folder, and nothing in this format refers to a remote store.

A save writes only what changed: each drawing is its own entry, and a pack appends the changed entries and a new central directory instead of rewriting the file (§2.7, §7.3).

Changes from version 1, in short: `assets/` is split into `img/` and `assets/`; stroke sidecars (`<picture>.json`, `pdf-ink-….json`) are replaced by one SQLite database per drawing; the manifest loses `kind`, `title`, `modified`, `meta`, `content` and the `files` checksum index; the kinds `drawing` and `workspace` are gone; archives may be appended to.

## 2. Container

### 2.1 ZIP rules

1. The file MUST be a single-volume ZIP archive (APPNOTE 6.3 subset). ZIP64, encryption, multi-disk archives and compression methods other than 0 (stored) and 8 (deflate) MUST NOT be used; a reader MUST reject an archive using them.
2. Compression is chosen so that packing is close to a file copy (§7 packs often). A writer MUST store (method 0) every `strokes/` and `img/` entry, MUST deflate `manifest.json` and `document.md`, and for an `assets/` entry SHOULD store it when it is already compressed (PDF, JPEG, PNG, ZIP, gzip, zstd, Office files) and MAY deflate it otherwise. A reader MUST accept either method on any entry.

   *(rationale)* Pictures are already compressed and binary64 stroke data deflates poorly, so compressing them costs time on every pack for little gain. With them stored, writing an entry is a sequential copy plus CRC-32. tar+zstd was considered and rejected: tar has no index, so reading one entry means scanning the file, and zstd is not read by standard ZIP tools. ZIP also has what incremental saves need and tar lacks: an index at the end that can be superseded by appending a new one (§2.7), so a save costs the size of what changed, not the size of the document.
3. Entry names are UTF-8, use `/` as the separator, and MUST match:

   ```abnf
   entry-name  = "manifest.json" / "document.md" / stroke-name / folder-name
   stroke-name = "strokes/" ink-id ".sqlite"          ; ink-id: §4.4
   folder-name = ("img/" / "assets/") segment *("/" segment)
   segment     = 1*name-char            ; and not "." or ".."
   name-char   = ALPHA / DIGIT / "_" / "." / " " / "-"
   ```

   This is the version 1 asset-name rule (`^assets\/[\w./ -]+$`) applied to both folders. Absolute paths, backslashes, empty segments, `.` and `..` segments, and drive prefixes cannot match and MUST be rejected. Each name is at most 255 bytes. Names in the central directory MUST be unique, also under ASCII case folding. Directory entries MUST NOT be written; a reader MUST ignore a zero-length entry whose name ends in `/`.
4. A reader MUST reject an archive whose central directory lists any other entry (including a `-wal`, `-shm` or `-journal` companion of a stroke database), a duplicate name, or lacks `manifest.json` or `document.md`.
5. The central directory SHOULD list `manifest.json` first and `document.md` second. A full rewrite (§7.3) SHOULD also write the entries in that physical order, followed by `strokes/`, `img/` and `assets/`.
6. A writer changes a `.nm` in exactly two ways: by a **full rewrite** (the complete archive written to a temporary file in the same folder, flushed to disk, and renamed over the target) or by an **append** (§2.7, §7.3). In both, at every instant the file under the document's name contains a complete, valid archive.

### 2.2 Why these names

`document.md` is kept from version 1: unzipping a `.nm` yields a Markdown file whose relative links (`img/…`, `assets/…`) resolve in any Markdown viewer. `strokes/<ink-id>.sqlite` says what it holds and what it is, the generic extension lets any SQLite tool open the extracted file, and the file name is the reference: no index is needed to get from `ink=<ink-id>` in the text to the entry.

### 2.3 `manifest.json`

A manifest stays, kept to the minimum, for two reasons. First, a version 1 reader that meets a manifest with `version: 2` refuses the file cleanly; without a manifest it would take the archive for a pre-manifest draft, ignore every attribute and silently lose the drawings on its next save. Second, a document's identity must change when the file is duplicated without `document.md` changing.

```json
{ "format": "notemind", "version": 2, "id": "3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a70", "created": "2026-12-08T09:30:00.000Z" }
```

| Member | Type | Rule |
| --- | --- | --- |
| `format` | string | MUST be `"notemind"` |
| `version` | integer | MUST be `2`. A reader MUST reject any other value except `1`, which selects §6 |
| `id` | string | 1 to 1000 characters; writers generate a lowercase UUID v4. Retained across saves; a duplicate made by NoteMind gets a new one |
| `created` | string | ISO 8601 UTC timestamp, retained across saves |

UTF-8 JSON, at most 64 KiB. Unknown members MUST be preserved by a writer and ignored by a reader. The title is derived from the document text and the modification time is the file's own; neither is stored. Rebuildable caches (attachment byte counts, PDF page counts, previews, extracted search text) are not part of the file; an application MAY keep them outside it, keyed by content.

**Duplicate ids.** A file copied outside NoteMind keeps its `id`. When an application knows two files at different paths with the same `id`, the copy it came to know later MUST be given a new `id` at that copy's next pack (the changed `manifest.json` is written like any other changed entry). The copy known first keeps the id, so existing `notemind:` links keep pointing at it. A file that is only read is not modified for this.

### 2.4 Integrity

A reader MUST verify the CRC-32 and uncompressed size of each entry it reads against the central directory and reject the entry's archive on mismatch. It MUST verify each stroke database as in §5.7. Version 2 has no per-entry SHA-256 index: the ZIP CRC covers accidental damage, which is the threat for a local file. Because stroke databases are stored uncompressed, the CRC-32 is the only whole-file check on them and MUST NOT be skipped.

### 2.5 Limits

Limits on entries apply to **live** entries: those listed in the authoritative central directory (§2.7).

| Limit | Value |
| --- | --- |
| Live entries | 9,999 |
| `document.md` | 50 MiB |
| Any `img/` or `assets/` entry | 50 MiB |
| Any `strokes/` entry (one database) | 150 MiB |
| Sum of uncompressed sizes of live entries | 199 MiB |
| Archive file, including dead space | 400 MiB |

A reader MUST enforce these while expanding (never trusting declared sizes alone) and MUST reject an archive exceeding them. A writer MUST NOT produce one; it compacts (§7.3) before an append would pass the file limit. The file limit is twice the content limit because compaction keeps dead space at or below half of the file.

### 2.6 Folder assignment

A file inserted as a picture (referenced with `![…](…)`), a drawing preview and a drawing backdrop go in `img/`. A file attached as a link (`[…](…)`) goes in `assets/`, whatever its type. A reader MUST resolve a destination to whichever entry the text names; the folder never changes how a reference is interpreted. Writers give imported files stable relative names; a drawing's preview keeps one name for the life of the drawing, so a changed preview replaces its entry. An entry referenced neither from `document.md` nor from a stroke database (`pages.backdrop`) is unused; a writer MAY remove unused entries only on an explicit cleanup.

### 2.7 Appended archives

An archive may consist of several **generations**. A full rewrite produces one. Each append adds one: the new or changed entries, then a new central directory, then a new end-of-central-directory record (EOCD), all placed after the previous EOCD. Nothing before the previous end of the file is modified. Earlier copies of a replaced entry, removed entries, and earlier central directories and EOCDs become **dead space**; they are not listed in the newest central directory and are never read. The newest valid central directory is **authoritative**, and the end of its EOCD is the archive's **valid end**.

Writer rules, for every generation:

1. The EOCD has a zero-length comment and is the last 22 bytes of the file.
2. The central directory lists every live entry exactly once, each with the absolute offset of its current local header; it immediately precedes the EOCD.
3. A full rewrite starts at offset 0 with no prefix data.
4. An append writes entry data first and flushes it to disk before writing the central directory and EOCD (§7.3).

Consequently, in every completed state the file is an ordinary ZIP: standard tools locate the last EOCD, read its central directory, and see each name once with its latest content. Unreferenced bytes between entries are permitted by the ZIP format. Tools that walk local headers from the start instead of using the central directory may show superseded copies; a conforming reader MUST NOT do that.

**Locating the authoritative central directory.** A reader MUST:

1. Test the last 22 bytes of the file as an EOCD candidate.
2. If that candidate is not valid, scan backwards from the end of the file to offset 0 for the EOCD signature `50 4B 05 06`, testing each occurrence in turn, nearest the end first. The first valid candidate is authoritative; everything after its EOCD is ignored.
3. If no candidate is valid, reject the file.

The scan is bounded by the file itself, hence by 400 MiB (§2.5); no smaller bound is correct, because an interrupted append can leave as much trailing data as one pack writes. It is one sequential read and happens only after an interrupted append.

A candidate EOCD at offset *p* is **valid** when all of these hold:

* disk numbers are 0, the two entry counts are equal, the comment length is 0;
* `central directory offset + central directory size = p`;
* the central directory parses as exactly that many central file headers and they occupy exactly its size;
* each header has an allowed method and no encryption flag, a name allowed for the manifest's version and not repeated, and a local header that carries the local-header signature and the same name, lies wholly (header and data) before the central directory, and overlaps no other live entry;
* `document.md` is listed (and `manifest.json`, unless it is a version 1 draft, §6).

These checks reject the EOCD of a ZIP-shaped file stored inside an entry (a `.docx` attachment, for example), whose offsets are relative to its own start.

A reader that had to scan MUST still treat the document as valid and MUST NOT modify the file merely because it opened it. Trailing bytes after the valid end are removed by the next pack (§7.3). A file changed by a full rewrite never needs the scan.

## 3. Markdown: base dialect

This section is the base for both modes: a NoteMind document (`document.md` in a `.nm` or in a project note) and a standalone Markdown file (§8.1). The extensions of §4 apply to NoteMind documents only; §8.1 lists the few that Markdown mode shares.

The text is UTF-8. A writer MUST preserve a leading byte order mark and the file's line endings. The base dialect is CommonMark as parsed by markdown-it with these settings, which a conforming reader MUST match:

* GFM tables and GFM strikethrough (`~~text~~`) are on.
* GFM footnotes are on: a reference `[^label]` and a definition `[^label]: text` at the start of a line, continued by indented lines. A reference without a definition is literal text. Notes are numbered in order of first reference and listed at the end of the rendered document; the source keeps references and definitions where they were written. (The inline form `^[text]` is an extension, §4.11.)
* Bare URLs are autolinked (linkify).
* Raw HTML is **off**: HTML is shown as text, with the exceptions of §4.10 (`<u>`) and §4.14 (`<br>`).
* A single newline is a soft break; typographic replacement is off.
* Link destinations are matched to archive entries as written, percent-decoded, or percent-encoded the way markdown-it normalizes them, in that order of availability.

A writer that regenerates Markdown from a rendered tree writes ATX headings, fenced code, `-` bullets and `*` emphasis, and backslash-escapes literal `<`, `>` and `~` in text. Fenced code, indented code and code spans are never read for extensions and never changed.

## 4. Markdown: NoteMind extensions

This is the complete list. The extensions are available in NoteMind documents only; in Markdown mode (§8.1) they are neither interpreted nor offered, except §4.9, §4.12 and §4.14, which are GitHub Flavored Markdown, and §4.10, which is rendered but not offered. A writer emits an extension only when there is something to say. For each: syntax, semantics, defaults and limits, preservation, and what a plain Markdown reader shows. Reading is lenient and writing canonical: where a section lists several accepted spellings, a reader MUST accept all of them and a writer MUST emit the one marked as written, leaving text it did not change exactly as it was.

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
| `notemind-id` | non-empty scalar | Kept as written and ignored: the manifest `id` is the identity. It is read only when a version 1 Markdown document is converted to a note (§8.1) | Never written |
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
ink-id        = 1*64(ALPHA / DIGIT / "_" / "-")      ; also the file name: strokes/<ink-id>.sqlite
docked-attr   = "docked=" ("true" / "false")
ink-only-attr = "ink-only=true" / ".ink-only" / "ink-only"
```

* A drawing is a picture with the class `drawing`. The picture is a rendered **preview** (SVG) so every Markdown reader shows the drawing; the editable strokes are in the entry `strokes/<ink-id>.sqlite` named by `ink` (§5). When preview and database differ, the database is the truth and a writer regenerates the preview on save.
* `ink` absent, or naming no entry: the picture opens as a background with an empty ink layer. A writer MUST keep an unresolved `ink` value as written.
* `docked`: whether the pane sits in the text flow. Default when absent: docked, unless `ink-only` is set, in which case floating.
* `ink-only`: the pane shows strokes without its paper. Default false. Three spellings are read; `ink-only=true` is written.
* `ink`, `docked` and `ink-only` without `.drawing` make the block text, not metadata.
* A reader MUST also accept the version 1 attribute `strokes=<value>` in this position and ignore its value; a version 2 writer never emits it.
* Writers generate `ink-id` as a lowercase UUID v4. Each id SHOULD be referenced by one picture; copying a drawing MUST copy its database under a new id. If two pictures name the same id they are the same drawing. Because the id is a file name, ids in one document MUST differ under ASCII case folding.

Why an id and not a path or inline data: stroke data is large and binary, so it cannot live in the text; an id survives renaming the preview, has no escaping problems, is itself the name of the entry to open, and gives drawings and PDF ink the same reference form. Version 1's path form had to be re-derived from the picture name anyway and its written value was not read.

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

`ink` names the stroke database `strokes/<ink-id>.sqlite` of kind `pdf`; its pages hold the ink written on the PDF's pages (§5.3). Its `meta` records the SHA-256 of the PDF it was written on. When the attachment's bytes no longer hash to that value, a reader MUST keep the ink and SHOULD offer it as ink of an earlier version rather than paint it on changed pages. A reader MUST also accept the version 1 form `ink='<JSON object>'` (value begins with `{`) and convert it per §6.

Degradation: a plain reader shows an ordinary link followed by the literal block.

### 4.7 Document link

```abnf
doc-link = "[" title "](notemind:" id ")"
```

`id` is the target's manifest `id`. A standalone Markdown file has no id and cannot be a target (§8.1). Resolution is local only: the application looks the id up among the files it knows on this machine, which are the documents in its library folder and its recently opened files. An unresolved link is kept as written and shown as unavailable. Degradation: a link with an unknown scheme.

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

## 5. Stroke databases, `strokes/<ink-id>.sqlite`

### 5.1 File

One SQLite 3 database per inked object: one per drawing (§4.4) and one per inked PDF attachment (§4.6). The entry `strokes/<ink-id>.sqlite` is the database that `ink=<ink-id>` in the Markdown names; the id is not repeated inside the database, so copying a drawing is copying the file under a new name. One database per drawing is what lets a save write only the drawings that changed.

The design is modeled on ScrollMind's `.sm` (application id, `user_version`, one row per stroke, an integer z-order column with an index, a key/value metadata table), with points as a binary blob rather than JSON text.

| Property | Value |
| --- | --- |
| `PRAGMA application_id` | `0x4E4D494B` (`NMIK`) |
| `PRAGMA user_version` | `1` (the schema version) |
| `PRAGMA page_size` | `4096` |
| `PRAGMA encoding` | `UTF-8` |
| `PRAGMA journal_mode` | `DELETE` at rest (in the archive): no `-wal`, `-shm` or `-journal` companion exists. WAL only in a working copy (§7) |
| `PRAGMA auto_vacuum` | `NONE` |

The copy at rest MUST be a self-contained, checkpointed database; a writer SHOULD produce it with `VACUUM INTO` or the backup API so it carries no free pages. The schema MUST contain only the tables and indexes below: no views, triggers, virtual tables or `WITHOUT ROWID` tables, so that a small read-only b-tree reader (as ScrollMind's `sm-file.mjs`) can read it without SQLite. A drawing that has no ink and no page properties to keep MAY have no database; a reader treats a missing entry as an empty drawing (§4.4).

A database is never used in place inside the archive: an application works on the extracted copy of §7, where saves are incremental per stroke as in ScrollMind, and snapshots it into the archive when packing.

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
  extent_x REAL, extent_y REAL, extent_w REAL, extent_h REAL,   -- paper extent; all NULL = unit sheet
  paper    TEXT    NOT NULL DEFAULT '{}',   -- JSON object: kind, spacing, colour; preserved verbatim
  backdrop TEXT                       -- entry name under img/, or NULL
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

* **`meta`** holds the drawing's own properties, each value JSON:

  | Key | Value | Required |
  | --- | --- | --- |
  | `kind` | `"pane"` (a drawing, §4.4) or `"pdf"` (ink on a PDF attachment, §4.6) | yes |
  | `name` | string, the drawing's name | no (default `""`) |
  | `source_hash` | pdf: lowercase hex SHA-256 of the PDF bytes the ink was written on | pdf only |
  | `page_count` | pdf: number of pages in that PDF, 1 to 10000 | pdf only |
  | `extra` | JSON object, preserved verbatim | no |
  | `generator` | string, the writing application and version | no |

  Unknown keys MUST be preserved.
* **`pages`**: a `pane` has exactly one page, numbered 0. A `pdf` has zero or more pages numbered 1 to `page_count`; a page without ink has no row.
* **`pages.aspect`**: 0.1 to 10 for a pane; greater than 0 and at most 1,000,000 for a PDF page.
* **Extent**: the paper may extend beyond the unit sheet. When set, `extent_x ≤ 0`, `extent_y ≤ 0`, `extent_w ≥ 1`, `extent_h ≥ 1`, and the extent contains the unit square.
* **`pages.backdrop`**: the picture drawn beneath the ink, stored as an `img/` entry (version 1 embedded it as a base64 data URL in the stroke file). Allowed types: PNG, JPEG, WebP, GIF, BMP, AVIF, SVG.
* **`strokes.tool`**: `0` pen, `1` marker, `2` fountain pen, `3` highlighter. A reader MUST paint an unknown value as pen and a writer MUST preserve it. A highlighter's transparency is a property of the tool; `color` keeps the picked colour.
* **`strokes.color`**: letter case is preserved because stroke fingerprints cover it.
* **`order_index`**: unique per page, not necessarily dense. A stroke's `id` is stable for the life of the row; strokes are immutable, so an edit deletes the row and inserts a new one.
* **Bounds** (`x0 ≤ x1`, `y0 ≤ y1`) cover the points only, not the stroke width. They are a cache: a reader MAY trust them for culling and hit-testing and MUST recompute them when they are inconsistent with the points.

### 5.4 Point encoding

Coordinates are normalized to the sheet: `x` in units of the sheet's width and `y` in units of its height, so the unit square is the sheet, and values outside it lie on the extended paper. All numbers are IEEE 754 binary64, little-endian, finite, and such that `n × 10000` is finite.

| `format` | Layout of `points` | Bytes |
| --- | --- | --- |
| `1` | `point_count` × (`x`, `y`) | `16 × point_count` |
| `2` | `point_count` × (`x`, `y`, `pressure`) | `24 × point_count` |

Pressure is the captured value (nominally 0 to 1); a stroke of format 1 has no pressure and is painted at constant width. `length(points)` MUST equal the size in the table. A reader MUST refuse to edit a page that has a stroke of unknown `format`, MUST preserve its rows, and SHOULD show the preview instead.

The encoding is exact on purpose: committed strokes are immutable and their identity and fingerprints depend on every bit, and the version 1 binary sidecar (`NMGFX2`) already stored binary64. It is the same byte layout as that sidecar's point records, so conversion is a copy. No compact or lossy `format` is defined (§10).

### 5.5 Limits

Per page: at most 2,000,000 strokes and 2,000,000 points. Per `pdf` database: at most 10,000 pages. Per database: 150 MiB. All databases together fall under the document's 199 MiB content limit (§2.5). A `meta` value or a `pages.paper` value is at most 16 KiB.

### 5.6 Invariants

1. Every `strokes.page_id` names a `pages` row. Writers MUST maintain this themselves; they MUST NOT rely on foreign-key enforcement being on.
2. `meta.kind` is present. `pane` implies exactly one page with `page = 0` and no `source_hash` or `page_count`; `pdf` implies a 64-digit `source_hash`, a `page_count`, and pages within `1..page_count`.
3. A non-NULL `pages.backdrop` names an existing `img/` entry of the same document.
4. **Dangling reference** (Markdown `ink=<ink-id>` with no `strokes/<ink-id>.sqlite`): legal; see §4.4.
5. **Orphan** (a `strokes/` entry that no `ink=` in `document.md` names): legal. A reader MUST ignore it. A writer MUST keep orphans on an ordinary save, so that cutting a drawing's line in the Markdown source and pasting it back loses nothing, and removes them only on an explicit cleanup.
6. A database violating invariants 1 or 2 or the numeric constraints of §5.3–§5.5 makes that one drawing unreadable (preview shown, entry preserved, no editing); it does not make the document unreadable.

### 5.7 Opening and versioning

A reader MUST open each database with extensions disabled and `trusted_schema=OFF` (and read-only when it is not editing), then check in order: `application_id`; `user_version`; that each table has exactly the columns of §5.2 in that order; `PRAGMA quick_check`. A wrong application id, a damaged layout or a failed check makes that drawing unreadable: the reader MUST still open the text, the pictures and the other drawings, MUST tell the user, MUST keep the entry byte for byte, and MUST NOT replace it without the user's decision.

`user_version` counts schema revisions. A reader MUST refuse to write a database whose `user_version` is higher than it knows and MUST preserve that entry byte for byte. New `tool` values and new `meta` keys do not raise it; a new `format` value, column or table does. The archive `version` (§2.3) rises only when the container or the Markdown rules change incompatibly.

## 6. Reading version 1 and converting

A version 2 reader MUST read: a `.nm` whose manifest has `version: 1`; a `.wm` (the same archive under its older extension); and an archive with `document.md` and no manifest (an early draft). It applies the version 1 rules of `FORMAT.md` to obtain the document, including the pre-1.11 case (a manifest `meta` without `"markdownMetadata": 1`: `document.md` is all body and tags, pin, folded headings, widths, panes, attachment titles and PDF ink references come from `meta`; where both hold a value, the Markdown wins).

A writer MUST NOT write version 1. A version 1 file is opened as it is and converted in place by its first pack, which is always a full rewrite (§7.3). Before that pack replaces the file, the application MUST put the original version 1 file, byte for byte, into its version history, because older NoteMind versions cannot open the converted file. If any step below cannot be completed without losing ink, the conversion MUST fail and leave the original file untouched.

1. **Manifest.** Keep `id` and `created` (generate them for a draft). Drop `kind`, `title`, `modified`, `content`, `files` and `meta`; values in `meta` that a person set are already in the Markdown by step 2.
2. **Metadata into Markdown.** Serialize front matter and attributes as §4 (this is the version 1.11 migration, unchanged), including the `\{…}` guard and the empty front-matter guard.
3. **Folders.** Every `assets/` entry referenced as a picture, and every drawing preview, moves to `img/` under the same remaining path; its destinations in `document.md` (inline and reference definitions) are rewritten in whichever spelling they used. Everything else stays in `assets/`. On a name collision the moved file gets a new stable name.
4. **Drawings.** For each picture with `.drawing`, or with an adjacent `<picture>.json` entry: read that entry (JSON `notemind-graphics` version 1, or binary `NMGFX2`); create `strokes/<new UUID>.sqlite` with `meta.kind = "pane"`, `meta.name`, and page 0 (`aspect`, `extent`, `paper`); write a decoded `backdrop` data URL as an `img/` entry; insert one `strokes` row per stroke in order (`order_index` = position, `tool` = 0, `format` = 2 when the stroke has pressures, else 1; points copied bit for bit; bounds computed). Replace `strokes=…` with `ink=<UUID>`; `docked`, `ink-only` and `width` carry over. A `strokes=` value that differs from the picture's name plus `.json` was never read in version 1 and is dropped. Delete the `.json` entry.
5. **PDF ink.** For each link with `ink='{"version":1,"id":…,"sourceHash":…,"pages":{…}}'` (or, lacking the attribute, the same object under `meta.attachments[…].reference`): create `strokes/<ink-id>.sqlite` with `meta.kind = "pdf"`, `source_hash` and `page_count` from the PDF; the `ink-id` is the reference's `id` if it is a lowercase UUID not already used, else a new UUID. For each `pages[n].asset`, read the ink file, take `aspect` from its `paper.pdfReference` (not the sheet's own aspect, which is 1), verify that its `sourceHash` and `page` agree, and insert page `n` and its strokes as in step 4. Replace the attribute with `ink=<ink-id>`. `revision` and `generation` are dropped: they guarded an external ink store that no longer exists. Delete the ink entries.
6. **Kinds.** A `drawing` archive (one picture plus `drawing.json`) converts by steps 3–4 and `drawing.json` is dropped. A `workspace` archive is not a note: it becomes a project container, a `.wmpr` written beside it (§8.2, "Migration"), and the file itself is left untouched. A `recovery.json` entry belongs to local recovery and is not carried over.
7. **Extension.** A `.wm` is saved as a `.nm` beside it; the `.wm` is left in place.

Conversion is one-way: a version 1 application refuses a version 2 file by its manifest version.

A version 1 Markdown document (`.md` with a `<name>.assets/` companion) is not converted in place: it opens in Markdown mode and its companion is left untouched; steps 2, 4 and 5 are applied only when the user converts it to a note (§8.1 rule 6).

## 7. Working copy

A document is never edited in place. This section is normative for an application that edits `.nm` files and projects (§8.2); standalone Markdown files are written directly and have no working copy (§8.1). It is normative because the format's safety (the file under the document's name always contains a complete, valid archive) depends on it.

### 7.1 Working folder

1. On opening `X.nm` the application creates a working folder for it in its own local data directory, `<userData>/open/<manifest id>/` (with a numeric suffix when that name is taken by a working copy of a different file). The working folder MUST NOT be beside the document or anywhere inside the user's document folders.
2. **Only what is open is unpacked.** The working folder uses the version 2 layout and holds `working.json` (§7.2), a lock file, and only the entries being edited:
   * `document.md` (and `manifest.json`), unpacked when the document is opened;
   * `strokes/<ink-id>.sqlite`, unpacked when that drawing is first opened for editing or its strokes are first needed. Showing a drawing uses its preview picture and unpacks nothing;
   * a picture, backdrop or attachment only when it is new or replaced and not yet packed.

   Existing `img/` and `assets/` entries MUST NOT be unpacked to be shown: they are read straight from the `.nm` through the central directory (a stored entry is a byte range at a known offset; a deflated one is inflated as a stream). Entries that are not in the working folder are **pass-through**: a pack copies their central-directory records unchanged and never reads their data. An append never moves existing entries, so offsets stay valid across appends; a compaction replaces the file, so the application MUST close its read handles before the rename and read the new central directory after it.

   A version 1 file is the exception: it is converted (§6) into a complete working folder when it is opened for editing; the file itself is not touched until the first pack.
3. Each stroke database is opened in WAL mode with `synchronous=FULL`; each committed stroke is one small transaction. `document.md` and other files are replaced by write-to-temporary-and-rename inside the folder.
4. The lock file names the owning process. A second open of the same document on the same machine MUST join the owner or open read-only; it MUST NOT unpack a second working copy of the same file.

### 7.2 `working.json`

```json
{
  "format": "notemind-working", "version": 1,
  "id": "3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a70",
  "source": { "path": "C:/Users/…/Notes/X.nm", "size": 1048576, "mtimeMs": 1796722200000, "directory": "<hex SHA-256 of the authoritative central directory>" },
  "unpacked": "2026-12-08T09:30:00.000Z",
  "changed": "2026-12-08T09:41:12.000Z",
  "packed": "2026-12-08T09:40:00.000Z",
  "packing": { "from": 1048576 }
}
```

* `source` is the **stamp** of the `.nm` this working copy corresponds to: taken when it is unpacked and again after every successful pack. `size` is the file's length, which for a file this application wrote is its valid end (§2.7). `directory` is the SHA-256 of the authoritative central directory's bytes; that directory holds every live entry's name, size, CRC-32 and offset, so its hash identifies the archive's content and layout without reading the whole file.
* A `.nm` **matches** the stamp when its length equals `source.size` and the central directory ending 22 bytes before that length hashes to `source.directory`. (`mtimeMs` is a shortcut: when path, size and time are all equal the hash need not be computed.) A file that an append made longer does not match; the stamp therefore covers appends by anyone else.
* `changed` is the time of the last change made in the working copy (null if none); `packed` the time of the last successful pack (null if none).
* `packing` exists only while an append is in progress (§7.3). `from` is the file length the append started at, equal to `source.size`. If it is present when no pack is running, the previous append was interrupted. Then the `.nm` matches the stamp when its length is at least `from` and a valid EOCD (§2.7) ends exactly at `from` with a central directory hashing to `source.directory`: everything after `from` was written by this working copy and is discarded by the next pack.

`working.json`, the lock file and SQLite's `-wal`/`-shm` files are never packed.

### 7.3 Packing

The working folder is packed back into the `.nm`:

* 30 seconds after the last change (debounced: each change restarts the wait);
* every *N* minutes while there are unpacked changes (a user setting, default 5), so continuous writing cannot postpone a pack indefinitely;
* on an explicit Save;
* on closing the document and on application exit, before the working folder is removed.

Timed packs run in the background and MUST NOT block input. A pack is skipped when `changed` is not later than `packed`, so a document that was only viewed (including a version 1 file) is never rewritten.

**A pack writes only what changed.** The normal pack is an append; a full rewrite happens only as compaction.

Common steps:

1. **Check the target.** If the target does not match `source` (§7.2: it was replaced, edited, appended to or deleted by something else), the pack MUST NOT write to it: the application asks the user (overwrite by full rewrite, save the working copy under another name, or discard it).
2. **Snapshot.** Determine the change set against the authoritative central directory: entries that are new, entries whose content differs (by size and CRC-32), and entries to remove. Take the document text as of one moment; snapshot each changed stroke database as of that moment with `VACUUM INTO` a temporary file (or `wal_checkpoint(TRUNCATE)` followed by a copy under a read transaction); regenerate the preview of every drawing whose strokes changed, which adds those previews to the change set. Unchanged stroke databases are not read. If the change set is empty, nothing is written.
3. **Choose** compaction if any condition under "Compaction" holds; otherwise append.

**Append (normal pack).**

4. Write `packing: { "from": <current file length> }` to `working.json` and flush it. If `packing` was already present, first truncate the target to `from` and flush: this removes the remains of an interrupted append.
5. Open the target for writing and append, starting at its current end (immediately after the EOCD), a local header and data for each new or changed entry. Compression per §2.1(2).
6. Flush the file to disk (`fsync`; on Windows through the writable handle).
7. Append the new central directory (every live entry once: unchanged entries with their existing offsets, changed and new entries with their new offsets, removed entries omitted; order per §2.1(5)) and the EOCD (§2.7 writer rules).
8. Flush the file to disk again.
9. Update `source` and `packed` and remove `packing` in `working.json`.

A crash leaves a readable file at every point:

| Crash | File contains | A reader sees | Next pack |
| --- | --- | --- | --- |
| during steps 5–6 | previous archive, then partial entry data | the previous state, by the scan of §2.7 | truncates to `from`, appends again |
| during steps 7–8 | previous archive, complete new data, partial directory or EOCD | the previous state, by the scan | truncates to `from`, appends again |
| after step 8, before step 9 | a complete new generation | the new state | truncates to `from`, appends again (same content) |

Bytes before `from` are never written, so the previous generation cannot be damaged by an append. If the target cannot be opened for writing (locked by another program), the pack fails and is retried.

**Compaction (full rewrite).** The application writes a complete single-generation archive (§2) to a temporary file in the target's folder, flushes it, renames it over the target, flushes the directory where the platform allows, then updates `source` and `packed` and removes `packing`. All live entries are copied; dead space is dropped. A pack MUST be a compaction when:

* the target does not exist, or is not a version 2 archive (first save, Save As, the first pack of a version 1 file);
* the target does not satisfy the writer rules of §2.7 (written by another tool with prefix data or an EOCD comment);
* after the append, dead space would exceed **50 % of the file's length**. Dead space is the file length minus the live entries (local header and data), the authoritative central directory and the EOCD. The threshold bounds the file at twice its content plus one pack, and makes compaction amortized: a rewrite of *n* bytes happens only after about *n* bytes of appends, so the total written stays within a small constant factor of what changed. A lower threshold would rewrite large documents often; a higher one would let files grow further for little saving;
* after the append, the file would exceed the 400 MiB limit (§2.5);
* the user asks for it: an explicit Compact, or a cleanup that removes unused entries or orphans (removal alone only drops names from the directory; compaction reclaims the space).

If any step of a pack fails, the target keeps its previous valid end, the working folder is kept, and the pack is retried at the next trigger; a failure on close MUST be reported and MUST NOT delete the working folder.

### 7.4 Close and recovery

After a clean close (final pack succeeded, or there was nothing to pack) the working folder is deleted. A working folder that exists with no live owner is the remains of a crash. On opening a `.nm`, the application looks for a working folder whose `working.json` has the same `id` and `source.path`, and:

| Working copy | The `.nm` now | Action |
| --- | --- | --- |
| `changed` is null or not later than `packed`, no `packing` | any | Nothing was lost. Delete the working folder; open the `.nm` |
| `changed` later than `packed`, or `packing` present | matches `source` (§7.2) | The working copy is newer. The application MUST offer it as recovery and MAY use it without asking; it then continues from the working folder and packs |
| `changed` later than `packed`, or `packing` present | does not match `source` | Both changed. The application MUST ask, and MUST be able to keep both (open the `.nm`, save the working copy as a separate file). Neither is discarded silently |
| unreadable (`working.json` missing or damaged) | any | Open the `.nm`; keep the folder aside for manual recovery rather than deleting it |

On recovery SQLite replays each WAL by itself when the database is opened, so strokes committed up to the crash are present. Entries that were never unpacked are still in the `.nm` and need no recovery. A stroke database in the working folder that then fails §5.7 is handled as that section says, for that drawing only. A leftover working folder whose `.nm` no longer exists at `source.path` is offered as a recovered document at startup.

## 8. Related files outside the container

### 8.1 Markdown mode (standalone `.md` and `.markdown` files)

NoteMind is also a standard Markdown viewer and editor. The mode is decided by the file type alone:

| File | Mode |
| --- | --- |
| `.nm`, or a note inside a `.wmpr` | **NoteMind document**: §3 and every extension of §4 |
| a standalone `.md` or `.markdown` | **Markdown mode**: this section. Only what standard Markdown supports is available |

In Markdown mode the file is the whole document. NoteMind writes nothing but that file (and the image files the user inserts, rule 3): no stroke databases, no `notemind.json`, no identity, no attributes, no front-matter keys of its own.

**Dialect.** CommonMark plus GitHub Flavored Markdown, as §3 defines the base (the same parser settings, including raw HTML off). What an editor offers and a reader renders:

| Available in Markdown mode | Source |
| --- | --- |
| Headings, paragraphs, emphasis, lists, block quotes, code spans, fenced and indented code, links, images, rules, hard breaks | CommonMark |
| Tables, strikethrough `~~text~~`, autolinked URLs | GFM |
| Task items `- [ ]` / `- [x]` (§4.9) | GFM |
| Footnotes `[^label]` with `[^label]: text` definitions (§3) | GFM |
| Alerts `> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION` (§4.12) | GitHub; any other reader shows an ordinary block quote |
| `<br>` as a line break (§4.14) | HTML that Markdown passes through; the only way to break a line inside a table cell |
| YAML front matter | Shown as a metadata block and editable as text; never interpreted, never rewritten |

| Not available in Markdown mode | An existing occurrence is shown as |
| --- | --- |
| Drawings and ink (§4.4), PDF ink (§4.6) | the picture or link, followed by the literal `{…}` text |
| Attribute blocks, picture width, attachment title (§4.2, §4.3, §4.5) | literal `{…}` text; a picture has its natural size |
| Graphic blocks and timelines (§4.15, §4.16) | an ordinary code block |
| Highlight `==text==` (§4.8) | literal `==text==` |
| Inline footnote `^[text]` (§4.11) | literal text |
| Page break `\newpage` (§4.13) | literal text |
| Underline `<u>` (§4.10) | underlined, because it is plain HTML that Markdown passes through; no command inserts it |
| `notemind:` links (§4.7) | an ordinary link; none are inserted, and a `.md` has no id to link to |
| NoteMind's front-matter keys `tags`, `pinned`, `collapsed`, `quickReference`, `notemind-id` (§4.1) | front matter like any other; not read as settings and never written |

Alerts are counted as standard because GitHub documents and renders them and every other reader degrades them to a quote; highlight, inline footnotes, `\newpage` and attribute blocks belong to Pandoc or other dialects and are not rendered by GitHub, so they are out. Underline is rendered but not offered: showing existing HTML is what a Markdown viewer does, while a command for it would write HTML into a Markdown file.

**Rules.**

1. **Nothing is rewritten.** Any construct in the file, available or not, is preserved byte for byte unless the user edits that text; the byte order mark and line endings are preserved (§3). The literal-brace escape of §4.2 is not applied. A reader MUST NOT interpret a NoteMind extension in Markdown mode, and an editor MUST NOT offer a command that would write one.
2. **Saving** is a direct atomic write of the text: a temporary file in the same folder, flush, rename. There is no working copy (§7), no packing and no companion metadata. Before replacing the file the application checks that it is still the file it read (size, modification time, content hash) and does not overwrite an outside change without asking. An application MAY keep an unsaved-changes draft in its own local data directory for crash recovery, never beside the file.
3. **Pictures and links** are ordinary destinations relative to the `.md`, pointing at files the user has. A relative link to another `.md` opens that file. A picture inserted or pasted in the editor is saved as an ordinary image file in a folder `<name>.assets/` beside the `.md` and linked relatively; that folder contains only such files. Remote content is not fetched when a file is opened.
4. **Local state.** Pin, folded headings, scroll position and the like MAY be kept by the application in its own data directory, keyed by the file's path. They are never written into the file. Tags are a NoteMind-document feature.
5. **Existing version 1 companions.** A `.md` written by an older NoteMind may have `<name>.assets/` with `notemind.json`, drawing previews (`.svg`) and stroke files (`.svg.json`, `pdf-ink-….json`). In Markdown mode these are left untouched and are not read: previews show as the plain pictures they are, attributes in the text show as literal text, and the ink is not editable. On opening such a file the application SHOULD offer the conversion below once.
6. **Convert to NoteMind note** (Save as `.nm`) is what unlocks the extensions. It writes a new `.nm` and leaves the `.md` and its companion folder exactly as they are. The text becomes `document.md`; local pictures it references are copied into `img/` and their destinations rewritten; other local links are left as written. A version 1 companion is converted as in §6: metadata from `notemind.json` is merged as that section describes (a `notemind.json` without `"markdownMetadata": 1` means front matter is read but `{…}` blocks are text), stroke files become stroke databases (§6 steps 4–5), and the note's id is the front matter's `notemind-id`, else `notemind.json`'s `id`, else new. Extension syntax already in the text becomes live in the note.
7. A `.md` taken into a project becomes a note in the same way (§8.2).
8. The size limit is that of `document.md` (§2.5). Text and Python files remain plain UTF-8 text.

### 8.2 Project file, `.wmpr` (container, version 3)

A project is one file: a ZIP container holding all of its notes and other files. It is built from the same parts as a `.nm` (the ZIP rules of §2.1, appended generations of §2.7, the working copy and packing of §7), so a save costs what changed in the notes that changed, whatever the size of the project. Versions 1 and 2 of `.wmpr` were a JSON list of links to files elsewhere; they are read and converted (see "Migration").

**Telling the two apart.** A file whose first four bytes are `50 4B 03 04` is a container. A file whose first non-whitespace byte (after an optional byte order mark) is `{` is a version 1 or 2 JSON project. Anything else is not a project.

**Layout: flattened, not nested.** Each note's entries sit under the note's own prefix, exactly as they would sit in its `.nm`:

```abnf
project-entry = "project.json" / note-entry / file-entry
note-entry    = "notes/" note-id "/" ("manifest.json" / "document.md" / stroke-name / folder-name)   ; §2.1
file-entry    = "files/" file-id "/" segment
note-id       = uuid          ; lowercase UUID v4, equal to the "id" in that note's manifest.json
file-id       = uuid
```

| Entry | Contents |
| --- | --- |
| `project.json` | The project's identity and its tree: order, groups, names, hidden items |
| `notes/<note-id>/…` | One note: `manifest.json`, `document.md`, `img/…`, `assets/…`, `strokes/<ink-id>.sqlite`, each exactly as §2–§5 define it |
| `files/<file-id>/<name>` | Any other file of the project (`.py`, `.txt`, a PDF, …), one file per id |

A `.nm` nested inside the ZIP was rejected: changing one stroke would mean appending a whole new copy of that note, and the note's own append structure would be unreachable from the outer directory. Flattened, the project's one central directory addresses every picture and every stroke database of every note directly, so §2.7 and §7.3 work unchanged on the project as a whole. Prefixes are ids, not names, so renaming or moving a note or file changes only `project.json` (a ZIP entry cannot be renamed without rewriting it). Inside a note, destinations in `document.md` stay relative to the note's prefix (`img/x.png`, `assets/report.pdf`) and `ink=<ink-id>` names `notes/<note-id>/strokes/<ink-id>.sqlite`; a note's text is byte-identical inside and outside a project.

All of §2.1 applies with `project-entry` as the name grammar (each name at most 255 bytes). §2.7 applies with `project.json` as the entry a valid central directory must list. Compression per §2.1(2); a `files/` entry follows the rule for `assets/`. The central directory SHOULD list `project.json` first.

**`project.json`.** UTF-8 JSON, deflated, at most 4 MiB. Unknown members, at every level, MUST be preserved.

```json
{
  "format": "notemind-project", "version": 3,
  "id": "0b6f2a1e-52c4-4c0a-9b1d-7e3f8a9c2d10", "created": "2026-12-08T09:30:00.000Z",
  "items": [
    { "note": "3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a70", "name": "Meeting notes" },
    { "group": "Research", "collapsed": false, "items": [
      { "file": "5b0e7c1a-9d2f-4a37-8c55-0a1b2c3d4e5f/analysis.py", "name": "analysis.py" },
      { "note": "7c1f0b52-6e0a-4d6c-9a8e-2f4f8f1d3b10", "name": "Findings", "hidden": true }
    ] }
  ],
  "external": []
}
```

| Member | Rule |
| --- | --- |
| `format`, `version` | `"notemind-project"`, `3`. A reader MUST open a higher version read-only and never write it |
| `id`, `created` | As §2.3. The project's name is the file's own name; no member holds it |
| `items` | The tree, in display order. An item is exactly one of: `note` (a `note-id`), `file` (the part of a `file-entry` after `files/`), `group` (a name, with its own `items`) |
| `name` | On a note or file: the name shown in the sidebar (what the file name was). Renaming changes only this |
| `hidden` | Optional, on any item: not shown in the sidebar (what `excluded` and hidden sections were) |
| `collapsed` | Optional, on a group: folded in the sidebar |
| `external` | Optional: paths a converted project linked to but did not take in (see "Migration"). Shown as not included; never read for content |

The tree and the entries are reconciled on read, so neither can strand the other: a note or file present in the central directory but named by no item is shown at the end of the root (a writer adds the item at its next pack); an item naming a note or file with no entries is shown as missing and is preserved. Each note and each file appears in at most one item. Deleting a note removes its item and drops its entries from the next central directory.

**Limits.** No ZIP64, so the ZIP format itself allows at most 65,535 entries and offsets below 4 GiB. Within that:

| Limit | Value |
| --- | --- |
| Live entries | 65,535 |
| One note | The limits of §2.5 and §5.5, applied to that note's entries (199 MiB, 9,999 entries) |
| One `files/` entry | 50 MiB |
| Sum of uncompressed sizes of live entries | 1.5 GiB |
| Project file, including dead space | 3 GiB |

The file limit is twice the content limit, as in §2.5, and leaves a quarter of the 4 GiB offset range as margin for one pack. A project that outgrows these is split into two projects; ZIP64 was not adopted because it would change the end-record format that §2.7's recovery scan validates, for a size few projects reach. One cost grows with the project rather than with the change: every append writes a complete central directory, about 46 bytes plus the name per live entry (roughly 120 bytes in a project). A 1,000-note project with 10,000 entries therefore adds about 1.2 MiB per pack. That is acceptable at the pack rate of §7.3 and is reclaimed by compaction.

**Working copy: lazy.** §7 applies to the project file as a whole, with these differences:

1. **Opening a project unpacks nothing.** The application reads the authoritative central directory and `project.json` straight from the container and builds the sidebar from `project.json` alone. `project.json` is written to the working folder only when it changes.
2. **The working copy holds only the notes and files that are open now.** Opening a note creates `<userData>/open/<project id>/notes/<note-id>/` and unpacks into it exactly what §7.1(2) allows for a `.nm`: its `document.md`, and a stroke database only when that drawing is opened; pictures and attachments are read from the container by offset. Opening a file unpacks it to `…/files/<file-id>/`. `working.json` (§7.2) stamps the `.wmpr` and lists the prefixes that are unpacked.
3. Entries that are not unpacked are **pass-through** (§7.1). Listings, names, titles, previews and search MUST come from the central directory and from reading the needed small entries directly out of the container (see "Search and indexing"); they MUST NOT unpack a note.
4. One pack covers the whole project: the change set (§7.3 step 2) is computed only over unpacked prefixes and `project.json`, all changed entries of all changed notes are appended, and one new central directory and end record are written. The append order, flush points, `packing` record, crash behaviour and stamp check are those of §7.3.
5. Compaction is §7.3's, with the limits above. Because a full rewrite of a large project is long, an application SHOULD run a compaction that is due only because of the 50 % rule when the project is idle or closing, in the background, copying pass-through entries as raw bytes without decompressing them. A compaction required by the file limit MUST run before the append that would pass it.
6. One process owns an open project (the lock of §7.1); a second window joins the owner.
7. **Closing a note or file packs its changes and removes its working folder at once**, not at project close: the close triggers a pack (§7.3) if that prefix has unpacked changes, and when the pack has succeeded the prefix's folder is deleted and it becomes pass-through again. If the pack fails, the folder stays and the failure is reported. Closing the project packs whatever is still open and removes the whole working folder (§7.4). Recovery is per project and covers the notes that were open at the crash.

**Search and indexing.** Titles, previews, the id-to-note map and the full-text index are an application-side cache, never stored in the container: a stored index would be rewritten by every edit and would make every save touch a shared entry. The cache is keyed by project `id`, entry name, and the entry's CRC-32 and size from the central directory, so a reader knows which notes changed without reading any of them, and indexes a changed note by inflating only its `document.md`.

**Links.** `notemind:<id>` (§4.7) resolves first to `notes/<id>/` in the same project (a lookup in the central directory), then among the library and recently opened files.

**Notes in and out.** These are byte copies of entries: the stored or deflated data is copied as it is, with its CRC-32, and only the local headers and names are rewritten. Nothing is recompressed.

* **Export note as `.nm`**: a single-generation `.nm` (§2) is written from the entries under `notes/<note-id>/`, with the prefix removed. The note keeps its id; the duplicate-id rule of §2.3 applies to the two copies from then on.
* **Import `.nm` into project** (also by dragging one in): the `.nm`'s live entries are appended under `notes/<id>/` and an item is added, in one pack. A version 1 file is converted first (§6). A note id that is not a lowercase UUID, or that already exists in the project, is replaced by a new UUID; `manifest.json` is then the one entry written fresh.
* **Importing several notes at once** (a folder, or another project): ids are assigned as above, and every `notemind:` link inside the imported set that pointed at a replaced id is rewritten to the new id in the same pack. Links from notes already in the project are not changed: they keep pointing at the note that already had the id.
* **Files**: any other file is appended under a new `files/<file-id>/` with its own name as the last segment. Export writes it back out under its item's `name`. A file is edited through the working copy like a note's `document.md`.

**Migration.** A version 1 or 2 JSON `.wmpr`, and a version 1 workspace `.wm` (§6 step 6), open as they are and are converted on the first save; the conversion is a full rewrite. Before it, the original JSON file (or the `.wm`) MUST go into version history. A workspace `.wm` is not replaced: the new `.wmpr` is written beside it.

1. Every linked file and every file under a linked folder, except those `excluded`, is **copied** in; the originals are left where they are, untouched, and are no longer part of the project. The application MUST tell the user this once, at conversion.
2. A `.nm` or `.wm` note becomes `notes/<id>/` (converted per §6 if version 1). A Markdown file (`.md` or `.markdown`, with a version 1 `<name>.assets/` companion if it has one) also becomes a note, by the conversion of §8.1 rule 6: its text becomes `document.md`, pictures are copied into the note's `img/` with destinations rewritten, and version 1 stroke files become stroke databases. Every other file goes to `files/`.
3. Folders become groups; the sidebar order, folded state and hidden sections the application held for the project become the order of `items`, `collapsed` and `hidden`. Duplicate note ids are resolved as for importing several notes.
4. Files inside the project file's own folder and files outside it are treated alike. Before copying, the application totals what would be taken in. If that exceeds the limits above it MUST NOT convert as it stands; if it exceeds 500 MiB or 5,000 files it MUST ask first. In both cases the user chooses which links to take in; each link left out is recorded in `external` as it was written, so nothing is silently forgotten.
5. A JSON project whose `version` is above 2 is not converted and stays read-only.

A version 2 application reading a container fails cleanly with "not a project", since the file is not JSON.

### 8.3 Local stores *(informative)*

Version history and Recently Deleted are application state, not part of a document. The working folder of §7 replaces version 1's separate recovery drafts for open documents. Text and Python files are plain UTF-8 text.

## 9. Conformance

**A conforming reader MUST:**

1. Locate the authoritative central directory per §2.7, read entries only through it, and enforce §2.1, §2.4 and §2.5 before using any content; never write an entry outside its own extraction area.
2. Accept manifest versions 1 and 2 and reject others without modifying the file.
3. Parse `document.md` per §3 and recognise every extension of §4 in every accepted spelling, treating anything that fails an extension's rules as ordinary Markdown.
4. Resolve `ink=<ink-id>` to `strokes/<ink-id>.sqlite` per §5, degrade per drawing per §5.6 and §5.7, and never fetch remote content while opening a document.
5. Ignore unknown manifest members, unknown front-matter keys, unknown `meta` keys, orphan stroke databases and dead space.

**A conforming writer MUST:**

1. Produce archives satisfying §2 (including the writer rules of §2.7 for every generation) and stroke databases satisfying §5.1–§5.6, with `version: 2`.
2. Round-trip: opening and saving a version 2 document without edits writes nothing; saving after an edit leaves every unedited entry's content byte-identical.
3. Preserve everything §4 and §5 mark as preserved: unknown keys, comments, line endings, the BOM, literal braces and non-metadata `{…}` blocks, unread graphic-block lines, unresolved `ink` values, unknown `tool` values, `extra`, `paper`, and orphans.
4. Write the canonical spelling wherever §4 names one, and only for text it changes.
5. Never place stroke data in `document.md`, and never write version 1 attributes (`strokes=`, JSON `ink=`), sidecar stroke files, or any sync or cloud identifier.
6. Keep `id` and `created` across saves (except the duplicate-id rule, §2.3), and change a file only by full rewrite or by append in the order of §7.3.

**A conforming editor** (an application that opens documents for editing) MUST additionally follow §7 for `.nm` files, §8.2 for projects and §8.1 for standalone Markdown files (in which it MUST NOT interpret, offer or write NoteMind extensions), and put a version 1 original into version history before converting it (§6).

**A writer SHOULD** order the central directory per §2.1(5) and regenerate a drawing's preview whenever its strokes change. **A writer MAY** remove unused entries and orphans on an explicit cleanup.

A plain Markdown reader is not a conforming reader; the "degradation" notes in §4 describe what it shows.

## 10. Decisions and notes for implementers

### 10.1 Decisions (owner, 2026-12-08)

| Topic | Decision |
| --- | --- |
| Container | One `.nm` ZIP; edited through a working copy that is packed in the background (§7). Not tar+zstd, not a folder package |
| Incremental saves | A save writes only what changed: one stroke database per drawing (§5.1), and the normal pack appends changed entries and a new central directory (§2.7, §7.3). Full rewrite only as compaction, at 50 % dead space, on request, or at the size limit |
| Compression | `strokes/` and `img/` stored, text deflated (§2.1) |
| Manifest | The four-field `manifest.json` stays (§2.3) |
| Duplicate ids | When two files share an id, the copy seen later is given a new id at its next pack (§2.3) |
| Version 1 files | `.nm` v1, `.wm` and manifest-less drafts open as they are and are converted in place on first save; the version 1 original goes into version history first (§6) |
| Projects | A `.wmpr` is one ZIP container holding all of the project's notes and files, flattened under `notes/<note-id>/` and `files/<file-id>/`, with `project.json` for the tree; same append saves and lazy working copy as a `.nm`. Linking-JSON projects and workspace `.wm` files are converted on first save, originals into version history (§8.2) |
| Markdown mode | A standalone `.md`/`.markdown` is edited as standard Markdown only: CommonMark + GFM (tables, task items, strikethrough, autolinks, footnotes, alerts), front matter kept verbatim. No NoteMind extensions, no ink, no companion metadata, direct atomic save. "Convert to NoteMind note" writes a `.nm` and leaves the `.md` as it is; a `.md` taken into a project becomes a note (§8.1) |
| Point precision | Exact binary64 only; no compact format (§5.4) |
| Backdrops | `img/` entries referenced from `pages.backdrop` (§5.3) |
| Orphan ink | Kept until an explicit cleanup (§5.6) |
| Caches | Not in the file; rebuilt or cached locally (§2.3) |
| Checksums | ZIP CRC-32 only; no SHA-256 index (§2.4) |
| Limits | Content limits unchanged from version 1; 150 MiB per stroke database; the archive file may reach 400 MiB including dead space (§2.5, §5.5) |
| Stroke tools | `strokes.tool` reserved now: pen, marker, fountain pen, highlighter (§5.3) |
| Drawing previews | An SVG preview per drawing in `img/`, regenerated from the database (§4.4) |
| `notemind:` links | Resolved among local files NoteMind knows: the library folder and recently opened files (§4.7) |
| Sync | None. No iCloud or other cloud identifier appears anywhere in the format |

### 10.2 Where this document differs from `FORMAT.md` version 1 *(informative)*

`FORMAT.md` had drifted from the code. This document describes what the code reads, and is authoritative. For an implementer comparing the two:

1. `\newpage`, `^[…]` footnotes, `<u>`, `<br>`, callouts and strikethrough were implemented but undocumented (§3, §4.10–§4.14).
2. The per-entry limit was documented as 50 MiB while binary stroke files were allowed 150 MiB; the latter is now the per-database limit (§2.5).
3. `.ink-only` and a bare `ink-only` are read besides `ink-only=true` (§4.4).
4. Timeline: `today` accepts `on` and `1`; one-digit months, days and hours are read; `colour` is an alias; unknown `layout` and `scale` values read as the default (§4.16).
5. Front matter: `...` closes a block; `pinned` accepts `yes`/`on`/`no`/`off` (§4.1).
6. A picture with an adjacent `.json` entry was a drawing even without `.drawing`; conversion handles both (§6 step 4).
7. Version 1 PDF ink references carried an undocumented `generation`; it is dropped with `revision` (§6 step 5).
8. `NMGFX3` and stroke kinds existed only as a plan (`docs/STROKE-KIND-PLAN.md`); `strokes.tool` takes their place (§5.3). A version 1 file never contains `NMGFX3`.
9. ScrollMind stores points as JSON text; the binary point layout here is NoteMind's own `NMGFX2` (§5.4).

**New work, not in the version 1 code.** GFM footnotes (`[^label]`, §3) are not parsed today; only the inline form is. Markdown mode (§8.1) as a restricted mode does not exist today: the code reads and writes NoteMind attributes, front-matter keys, `notemind.json` and stroke sidecars for `.md` files.

**Known bug to fix in the implementation.** The version 1 code removes an attribute-shaped block after a link that is not an attachment (`[a](https://example.com){title="x"}`) on read and does not write it back. §4.2 requires such a block to be preserved as text.
