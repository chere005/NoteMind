# Testing

`npm test` runs `node --test --test-concurrency=1 test/*.test.cjs`. Run only the focused tests while developing and the whole suite once the change is complete; take the repo's heavy lock first when running the full suite or any Electron test.

`test/` holds three kinds of file:

- `*.test.cjs`: run by `npm test`. They cover archives, checksums, Word round trips, Markdown files, file history, projects and the `.nmpr` format, image processing, Python, selections, tab buffers, storage validation, the pen-button contract, the release lane and the packaging scripts. Several load a source file by path and run it in a `vm` context with stubbed `require`, so a moved file or a changed `require` specifier shows up here first.
- `*-app.cjs`, `*-native.cjs`, `*-ui.cjs` and other plain `.cjs` probes: Electron or hidden-window drivers. The `*-app.test.cjs` wrappers launch the app hidden with a scratch `NOTEMIND_DATA`. The older drivers (`review.cjs`, `restart.cjs`, `sidebar.cjs`, `document-pane.cjs`, `welcome.cjs` and so on) are run by hand; `restart.cjs` reads the profile `review.cjs` leaves, so run them in that order. `test/pen-smoke.cjs` is a plain Node script, `node test/portable.cjs` checks the packaged executable, and the document integration check also opens the exported DOCX in LibreOffice.
- `*-bench.cjs` and `*-performance*.cjs`: manual measurements; not maintained as pass/fail checks.

**Nothing in a note may be lost.** `test/keep-everything.test.cjs` takes a made-up note with every kind of content (`test/helpers/keep-kinds.cjs`) through every path that saves, copies or converts one (`test/keep-everything-app.cjs`), reads the result back from disk and compares bytes and strokes. What a format cannot hold has to be named in a question before anything is written, and Cancel has to leave every file as it was. The test also fails when the app has a channel, a document operation or a note property that `test/helpers/keep-coverage.cjs` does not list, so a new way to write a note, or a new kind of content, needs a path in the check. It is part of `npm test`, and `npm run release` runs it before it builds.

`node test/validate-round.cjs source` and `node test/validate-round.cjs packaged` run the two complete validation rounds. `npm run ocr:platform-gate` checks OCR on the current platform (see [OCR.md](OCR.md)).

Fixtures are disposable; no test reaches production, the network or the real user data folder. `test/helpers/` holds shared drivers and `test/fixtures/` data. The pen-button tests (`pen-buttons-contract`, `pen-buttons-app`, `pen-buttons-native`, `pen-contract-doc`) enforce [PEN-BUTTONS.md](PEN-BUTTONS.md) and must never be weakened.
