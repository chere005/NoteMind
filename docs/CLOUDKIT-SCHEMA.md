# CloudKit schema for Sync with iCloud

Sync with iCloud (`src/icloud-sync.cjs`) keeps Notepads in the private database of the container `iCloud.com.seancheren.acctmind`, in the **development** environment, default zone. That container is AcctMind's, and NoteMind and ScrollMind share it.

CloudKit Web Services with the API token does **not** create record types or fields when it saves. A save that names a missing type fails with `NOT_FOUND: could not find record_type with name '…'`. ScrollMind's live run on Windows hit this with `ScrollMindFile`. The Windows machine may not change the schema, so changes are made on the Mac in CloudKit Console.

## What NoteMind needs: no new record types and no new fields

Sync uses only the record types and fields that NoteMind 1.6.0's "Notepads on the web" publisher (`src/icloud-web.cjs` up to 1.6.0) already saved. If those saves went through for this Apple ID's container, everything below is already in the development schema:

- Sync's own facts go inside the existing `meta` string field, as JSON under the `sync` key.
- The sync list is a second record of the existing `NoteMindIndex` type, named `notemind-sync`, whose list goes in the existing `files` field.

### `NoteMindFile`

| Field | Type | Written by sync | Read by the web reader |
|---|---|---|---|
| `path` | String | The Notepad's place in Documents/NoteMind, `/`-separated, with what a file name cannot hold on every computer replaced (`:` becomes `-`) so every computer reads the same name (for a picture: its place beside the Notepad) | yes |
| `bytes` | Int(64) | The file's size (0 for a tombstone) | yes |
| `modified` | Int(64) | Milliseconds since 1970 when this revision was written | yes |
| `sha256` | String | SHA-256 of the file (empty for a tombstone) | yes |
| `format` | Int(64) | `1` | no |
| `text` | String | The Notepad's text without front matter or metadata attributes (FORMAT.md, "Metadata in the Markdown"), cut to 100,000 characters / 600,000 bytes | yes |
| `meta` | String | JSON: `{pinned, tags, id, kind, sync: {format: 1, id, revision, content, deleted, device, companions, companionFormat: 2}}`; `companions` lists only files in the Notepad's own picture folders as `<own folder>/<path inside>` (the sending computer's folder name), and the receiving computer puts them in its own sidecar folder for the Notepad's name there and points the links there (no `companionFormat`: a 1.7 development list, of which only the sender's own folders by name are taken) | yes (pinned, tags, id, kind) |
| `file` | Asset | The file itself, when it is at most 12 MiB | yes |
| `parts` | Asset (list) | The file in ordered 12 MiB parts, when it is larger | yes |

Picture-folder files of a Markdown Notepad are `NoteMindFile` records too, with `path`, `bytes`, `modified`, `sha256`, `format` and `file`/`parts`, and no `text` or `meta`. Sync never removes one: a picture record that no revision lists any more stays as harmless storage, and a computer receiving a revision only adds or rewrites files in the Notepad's own sidecar folder, never deleting one there.

### `NoteMindIndex`

| Field | Type | Use |
|---|---|---|
| `files` | String | `notemind-index`: the web reader's list, `{"format":1,"files":[[path, recordName, bytes, modified], …]}`. `notemind-sync`: the sync list, `{"format":1,"sync":1,"files":[{id, record, name, revision, content, deleted, modified, device, bytes, companions}, …]}` |
| `written` | Int(64) | Milliseconds since 1970 when the list was written |
| `app` | String | The writing computer's name |

### Record names

| Record | Name |
|---|---|
| A Notepad | `nmf-` + the first 40 hex digits of SHA-256(`"sync:" + syncId`) |
| A picture of a Markdown Notepad | `nmf-` + the first 40 hex digits of SHA-256(`"sync:" + syncId + "/" + rel + "@" + sha256`) |
| The sync list | `notemind-sync` |
| The web reader's list | `notemind-index` |

The reader accepts only `nmf-` and 40 hex digits for file records.

### Indexes

None are needed. Nothing is queried: every record is fetched by name, and the two lists name the rest. The default system indexes are enough. No queryable `recordName`, no sortable or searchable fields, and no subscriptions.

## If the development schema does not have them

This happens if 1.6.0's publisher never saved here, or if the schema was reset. Sync then shows this message in its window:

> NoteMind's storage in iCloud is not set up yet (iCloud has no "NoteMindFile"). Nothing was changed here or in iCloud; sync starts once it is set up.

When that happens:

- Nothing more is saved that pass.
- No Notepad here is deleted or changed.
- The next try waits for the regular five-minute interval.

On the Mac, in CloudKit Console → `iCloud.com.seancheren.acctmind` → Development → Schema → Record Types, create:

1. `NoteMindFile` with the fields `path` (String), `bytes` (Int(64)), `modified` (Int(64)), `sha256` (String), `format` (Int(64)), `text` (String), `meta` (String), `file` (Asset) and `parts` (Asset list).
2. `NoteMindIndex` with the fields `files` (String), `written` (Int(64)) and `app` (String).

There are no indexes to add.

The types must match what is already stored. Before adding anything, check what 1.6.0 created in the Console. A field 1.6.0 created as a different type, for example `modified` as a Date/Time, must keep that type. In that case the save sends a number where the schema wants a date, and sync must change to match.

Production deployment is not needed while the container's web token is a development token.
