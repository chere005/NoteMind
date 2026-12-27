# NoteMind

Bringing paper notes and a Wacom tablet to Markdown files. A desktop notepad with a visual and Markdown editor, a project sidebar, and drawing and camera panes beside the page.

![NoteMind: a note about watching the Moon, with a table and a checklist, beside a pen sketch of it](docs/screenshots/moon-note-and-sketch.webp)

## Quick start / Install

Download the [latest release](https://github.com/chere005/NoteMind/releases/latest). It updates itself.

## Platforms

- macOS (Apple silicon and Intel)
- Windows
- Linux (AppImage, x86_64 and arm64)

## Key features

- Write in a visual editor or in Markdown, with tabs, tables, footnotes and find and replace.
- Draw with a pressure-sensitive pen, on the page or on a Wacom display.
- Scan paper with a camera: page corners, perspective and paper-cast removal.
- Offline text recognition for handwriting and scans, in English and Japanese.
- Open, import and export Word and PDF.
- Projects, tags, links between notes, versions and optional passwords.
- Local files only: no account and no cloud.

## Tech stack

- Electron, with a React interface bundled by esbuild.
- markdown-it and Turndown for Markdown; pdf.js and pdf-lib for PDF; Mammoth and docx for Word.
- PaddleOCR models on ONNX Runtime for text recognition.
- A native tablet layer reached through koffi.
- Notes are `.nm` files: a ZIP holding Markdown, pictures and one SQLite database per drawing.

## Building

Needs Node.js. Python is only used to run `.py` scripts from inside the app.

```sh
npm install
npm start        # run from source
npm test
npm run build    # the app, in dist/NoteMind/
```

Signing, notarizing and publishing are in [docs/RELEASING.md](docs/RELEASING.md).

## Documentation

- [docs/GUIDE.md](docs/GUIDE.md): every feature, the file types and where data is kept.
- [docs/README.md](docs/README.md): the index of the rest (format, architecture, OCR, testing).

## Contributing

BSD 3-Clause, see [LICENSE](LICENSE). Third-party notices are in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
