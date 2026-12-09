# NoteMind file format

The file format is specified in [docs/NM-FORMAT-v2.md](docs/NM-FORMAT-v2.md). That document is the only normative description.

Files written by older versions (format version 1, `.nm` and `.wm`) are still opened and are converted to version 2 on their first save.

## Project file, `.nmpr`

A project is the ZIP container of docs/NM-FORMAT-v2.md §8.2: `project.json` (the items tree of notes, files and groups, with their names, `hidden` and `collapsed`), `notes/<note-id>/…` (each note exactly as the inside of a `.nm`) and `files/<file-id>/<name>`. A project holds its notes and files; it is a backup of them. A new project is written in this form, and notes are saved into it as they are edited. The file starts with `PK`.

A project written by an older NoteMind is UTF-8 JSON (version 1 or 2: the keys `excluded`, `files`, `folders` and `version`, links to files and folders by path, relative to the project file when they lie at or under it). It is still read as it is, and converted to the container by one full rewrite at its first save: the original goes into version history first, the linked files and folders are copied in (excluded ones are skipped, the originals are not changed, and NoteMind says once that they are no longer part of the project), and above 500 MiB or 5,000 files you choose which links to take in. Links left out are kept in `external`. A workspace `.wm` and the older `.wmpr` name convert the same way. The Default Workspace stays a linking project. A version above 3 opens read-only and is never written.
