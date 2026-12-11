# Drawing panes

A graphics pane is a block in a Notepad. Incoming drawing and camera captures always create a pane on its own line; they never create an inline graphic.

Markdown keeps a normal image reference with an attribute block, `![Drawing](img/<name>.svg){.drawing ink=<uuid>}`, so previews work in exports and other readers. The editable strokes are one SQLite database per drawing inside the `.nm`, `strokes/<uuid>.sqlite`; `ink=` names it. A picture without strokes opens as a background with an empty ink layer. The container layout, the database schema and the point encoding are specified in [NM-FORMAT-v2.md](NM-FORMAT-v2.md) §4.4 and §5.

Strokes are rows of `strokes` with their page, z-order, tool, colour, width and a points blob (normalized coordinates with optional pressure); the page keeps the aspect, paper and backdrop. Each preview loads as one image; the editor does not create a DOM element for every stroke. Files written by version 1 (an `assets/<id>.svg` preview with an adjacent `.json` or binary `NMGFX2` sidecar) are read and converted at their first save.

Choose **Edit in Wacom** on a pane, or **Edit with Tablet** in its context menu. The editor loads its editable strokes and background. **Update** (the primary Save to Original action) replaces that pane's preview and stroke data as one undoable Notepad change. Closing the original Notepad prevents replacement. Bringing the drawing in separately creates an independent pane.

The drawing bar has Pen, Eraser and Select tools, colour swatches and a width dropdown. Tap a stroke or drag a box to select ink. Drag inside the selection to move it. Undo reverses a move or Clear Sheet. See the default held-button gestures and Undo/Redo in [Drawing pen buttons](PEN-BUTTONS.md).

The pen menu's kinds are Pen, Marker, Fountain Pen and Highlighter. With the Fountain Pen chosen, **Nib** opens its settings beside it, over a live preview: Angle (the direction of the hairline), Edge (how thin the hairline is), Contrast (light touch against full press), Pressure (how firmly to press), Entry and Exit tapers, and Flow (wetter ink swells and blends). Each row's tooltip says what it does; Reset returns the classic nib. The nib is remembered with the pen settings and shapes only the pressures a new stroke captures, so the stored stroke format is unchanged and strokes already made stay as they are.

Readers reject unsupported database versions, invalid numeric data and excessive point counts, and say so while opening everything else. Saving, autosave and Notepad undo preserve both the preview and the editable data.

The drawing-location icon toggles In this window or Wacom screen. The Wacom pane covers the entire extended display, including the menu and Dock area. Only an extended Wacom display can own a separate pane; a mirrored screen draws directly in the application window. The location is remembered and switching retains sheets, strokes and selections.

Committed strokes and their points are immutable. New samples paint incrementally; selection drags reuse bitmap layers and transform vector coordinates once on release. Stroke bounds and dirty-state fingerprints are cached. The editor keeps binary image URLs outside its markup and defers offscreen image decoding.

Use the orientation icon beside Paper to turn a normal sheet between landscape, portrait and their reversed orientations. Imported pictures retain their original aspect ratio while pen mapping follows the selected orientation.

The capture source menu switches Drawing, Camera and Document without closing their pages. Drawing options holds Save Drawing As, Open Drawing and project copies. Camera options retains rotation and ink actions when the pane is narrow; Insert names the capture format.

## Paper follows the theme

The paper and ink on disk are authored values: `pages.paper` and each stroke's `color` (letter case kept) never change with the theme. What is shown follows `prefers-color-scheme`:

- White and cream paper show as the dark paper in a dark theme; dark paper stays dark. A page with a picture backdrop (camera, PDF reference) keeps its look.
- Ink is adapted to the shown paper by `src/shared/palette.cjs` (the AgentSuite palette rule, `palette/palette.json`): the app's own inks take their dark variants, a colour that would not read is lightened, a highlighter's stored tint is re-mixed with the shown paper. The stroke model carries no tool (the desktop app writes tool 0 and the reader drops it), so a highlight is recognised only as the exact tint of one of the app's pen presets on the authored paper; a pale pen colour is never mistaken for one. On light paper nothing changes. `inkOn(paper, hex, dark)` in `tabletPaper.ts` is the one entry; workers get `dark` in their job.
- Preview SVGs (`img/*.svg`) hold the light look as literal colours and an embedded `<style id="nm-dark">` that switches paper and strokes under a dark scheme. Dense previews hold a light and a dark PNG. Previews written before this (no `nm-dark` style) are recoloured by a stylesheet filter in the editor (`data-legacy-light`).
- Print, PDF and Word stay light: the print page pins `color-scheme: light`. Pictures (Page, selection, text reading) are painted light.
