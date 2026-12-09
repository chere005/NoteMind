# NoteMind file format

The file format is specified in [docs/NM-FORMAT-v2.md](docs/NM-FORMAT-v2.md). That document is the only normative description.

Files written by older versions (format version 1, `.nm` and `.wm`) are still opened and are converted to version 2 on their first save.

## Project file, `.nmpr`

A project is a name (the file's own name) and the files and folders put in it. The file is UTF-8 JSON with the keys `excluded`, `files`, `folders` and `version` (2), printed with sorted keys, two-space indent and `"key" : value`. Paths are relative to the project file's folder when they lie at or under it, absolute otherwise; a reader takes both and keeps a path from another kind of machine exactly as written. Unknown keys are kept. A version above 2 opens read-only and is never written. The project saves itself after every change. Links refer to external files; a project is not a backup of their contents. `.wmpr` is the older name; it is read, and renamed to `.nmpr` when opened.

This JSON project is what NoteMind writes today; the ZIP container in docs/NM-FORMAT-v2.md §8.2 is not implemented yet.
