# NoteMind archive format, version 1

The `.nm` extension identifies a ZIP archive. Existing `.wm` archives remain readable and can be saved as `.nm`. Entry names use forward slashes. All JSON and Markdown text is UTF-8. Absolute paths, empty path components, and parent traversal are rejected.

Every current archive has:

* `manifest.json`: `format: "notemind"`, `version: 1`, `kind`, `id`, `title`, `created`, `modified`, `meta`, `content: "document.md"`, and `files`.
* `document.md`: ordinary Markdown. Images and attachment links reference relative paths under `assets/`. Task lists use `- [ ]` and `- [x]`; highlights use `==text==`; tables and nested lists use Markdown syntax. Links to another Notepad use `[Title](notemind:<id>)`.
* `assets/`: binary images, PDFs and other file attachments, preview images, and optional editable drawing descriptions. Images remain ordinary document content.

`files` maps each entry other than the manifest to `{bytes, sha256}`. The reader checks size and checksum and rejects unlisted entries. Readers reject unknown versions and kinds. Writers retain the document ID across saves and update the ISO timestamp. Files are replaced atomically after a complete archive is written.

Everything a person sets on a Notepad lives in `document.md` (see "Metadata in the Markdown" below). `meta` is only a cache: an `attachments` map whose entries may hold a byte count, PDF page count, preview asset name and extracted search text, all rebuildable from the attachment itself, plus an explicit "none" (`tags: []`, `pinned: false`, `collapsed: []`) and any value whose picture or link no longer appears in the text. A writer marks the cache `"markdownMetadata": 1`. Archives without the marker were written before NoteMind 1.11: their `document.md` is all body (nothing in it is read as front matter or attributes), and tags, pin, folded headings, picture widths, drawing panes, attachment titles and PDF ink references come from `meta`; the next save moves them into `document.md`, putting an empty `---`/`---` block in front of a body that begins like front matter and writing a literal `{…}` after a picture as `\{…}`. When both hold a value, the Markdown wins. A PDF's `reference` also stays in the cache as a compatibility copy, because an older NoteMind's Clean Unused keeps the ink files only through it. `id`, `title`, `created`, `modified` and `files` describe the archive and stay in the manifest.

## Metadata in the Markdown

NoteMind's Markdown extension. A writer emits it only when there is something to say; a reader that does not know it still sees ordinary Markdown.

**Front matter.** Notepad-level values are YAML front matter at the very top, between `---` lines, written only when non-empty, NoteMind's keys first in this order:

```markdown
---
notemind-id: 3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a70
tags: [work, ideas]
pinned: true
collapsed: ["Setup#0", "Old notes#0"]
quickReference: 4
---
```

* `notemind-id` (Markdown Notepads only): the identity `notemind:<id>` links use. It is written when the front matter already has it or NoteMind writes one of its other keys; a plain Markdown file NoteMind only edited stays plain, its identity in the `notemind.json` cache. A bare `id` belongs to the person (Jekyll, Hugo, Zettelkasten) and is kept verbatim like any other key. An `.nm` keeps its identity in `manifest.json`, because duplicating an archive gives it a new id without touching `document.md`; a `notemind-id` line in an `.nm`'s front matter is kept as written and ignored when the manifest has one.
* `tags`: a flow list (`[a, "b, c"]`); a block list or one comma-separated value is read too. The library lists tags without a leading `#`, at most 60 characters each and 100 in all; that alone never rewrites the line.
* `pinned: true`, written only when pinned.
* `collapsed`: the folded headings, as the editor keys them (`<heading text>#<occurrence>`).
* `quickReference`: the version stamp on the Quick Reference Notepad.

Other keys (`title`, `date`, `draft`, `id`, …) are kept verbatim and in place; a NoteMind key whose value is not one NoteMind can read is kept verbatim too. A known key whose value did not change keeps its original lines, and the block keeps its line endings and the file its byte order mark. Strings are written plain when safe, otherwise JSON-quoted. A body that itself begins with something that would read as front matter is written after an empty `---`/`---` block. The Markdown source view shows and edits the whole file text, front matter and attributes included; the rendered editor, automatic title, find, word count, library search, export, copy and the sync list work on the body; Tags and Pin edit the front matter.

**Pictures.** A picture's display width follows the image as a Pandoc-style attribute: `![Alt](assets/photo.png){width=320}`, or `![Alt][p]{width=320}` for a reference-style picture. The width is an integer number of CSS pixels from 16 to 8192; `px` is accepted on read. A link target is matched to its asset as written, decoded or percent-encoded the way markdown-it normalizes it, so `![a](Über.assets/a.png)` and `<pics/a b.png>` find their pictures.

**Drawings.** A graphics pane is a picture with the `drawing` class and a reference to its editable strokes: `![Drawing](assets/d.svg){.drawing strokes=assets/d.svg.json}`, adding `docked=false` or `docked=true` and `ink-only=true` only when set, and `width=` when sized. NoteMind writes the strokes file as the picture's name plus `.json`; it is the efficient copy of the drawing, and this attribute is its reference in the Markdown. A different `strokes=` value written elsewhere is kept as written (and repointed when sync renames the folder); NoteMind still reads the strokes from the picture's name plus `.json`.

**Attachments.** The link is the truth: `[Report.pdf](assets/report.pdf)`, its text the title (brackets escaped, `[Q3 \[draft\].pdf](…)`). A title that differs from the link text, such as an older NoteMind's title whose brackets its link text lost, is written `{title="…"}` after the link. Size, page count, preview and extracted search text are caches in `manifest.meta` (`notemind.json` for Markdown). Ink written on a PDF's pages is stored in its own asset files, referenced from the link: `[Report.pdf](assets/report.pdf){ink='{"version":1,"id":…,"sourceHash":…,"pages":{"2":{"asset":"assets/pdf-ink-….json","revision":…}}}'}` (JSON in single quotes, `\'` and `\\` escaped); with a title, `{title="…" ink='…'}`.

**Literal braces.** Only blocks of exactly these attributes directly after a picture or link are metadata; any other `{…}` stays text. A literal block that would read as metadata is written `\{…}` and read back as `{…}`. Fenced code, indented code and code spans are never read or changed.

Kinds are `notepad`, `drawing`, and `workspace`. A drawing adds `drawing.json` describing its page proportions, pressure samples, stroke colors and widths, paper, and optional background. A workspace adds `workspace.json` describing folder/file links, section order, and hidden sections. This kind is the older way to save a project: opening one writes a `.wmpr` beside it and leaves the `.wm` untouched.

## Project file, `.wmpr`

A project is a name (the file's own name) and the files and folders put in it. The file is UTF-8 JSON with the keys `excluded`, `files`, `folders` and `version` (2), printed with sorted keys, two-space indent and `"key" : value`. Paths are relative to the project file's folder when they lie at or under it, absolute otherwise; a reader takes both and keeps a path from another kind of machine exactly as written. Unknown keys are kept. A version above 2 opens read-only and is never written. The project saves itself after every change. Links refer to external files; a project is not a backup of their contents.

Imported images receive stable relative asset names. An image can have an adjacent `.json` asset holding editable strokes so Edit with Tablet can recover the drawing. Cleaning unused assets retains the drawing description while its image is referenced.

Limits are 9,999 indexed entries, 50 MiB per entry, and 199 MiB of indexed uncompressed content. The ZIP reader also limits total expanded size and checks ZIP integrity. Earlier NoteMind drafts containing `document.md` without a manifest remain readable and receive a manifest when saved.

Markdown export uses a companion `<document>.assets` folder with content-derived names. The Markdown file holds the metadata as above; the companion folder's `notemind.json` is a cache (`sourceName`, the id so sync can follow a moved Notepad, attachment caches, the `markdownMetadata` marker, and the list of `.json` stroke files) that can be deleted without losing anything a person set. A `notemind.json` without the marker was written by an older NoteMind: its Markdown's front matter is read, but a `{…}` after a picture or link stays text. Import reads local attachments contained inside the Markdown file's directory, resolves real paths, and does not download remote content. Text and Python files store plain UTF-8 text.

Local recovery stores atomic `.wm` draft snapshots plus a session index. Version history stores independent complete archives, and restoring a version first preserves the current state. Saved files have a content revision so autosave rejects external edits. Recently Deleted keeps a recovery copy and refuses to overwrite occupied restore destinations. These local stores are separate from a shared document archive.
