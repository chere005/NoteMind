'use strict';
// Which path of keep-everything-app.cjs, or which test file, proves that a channel of the app loses nothing of a note. Every channel, bridge
// operation and note property the app has is listed here once; keep-everything.test.cjs fails while one is missing. A new channel that writes, copies or
// converts a note needs a path (or a test of its own that compares what comes out) before it goes in `CONTENT`; `NO_CONTENT` is for channels
// that cannot lose any, with the reason.
const CONTENT = {
  save: ['Save', 'Save As over another note', 'Save of an older (version 1) note', 'Save As Markdown from a saved note', 'Save As .txt'],
  'document-call': ['Autosave after typing', 'Attaching two files with one name', 'A draft that was never saved'],
  'open-path': ['Save inside a project', 'Save of a Markdown file with files'], 'open-path-fresh': ['Save of a Markdown file with files'], open: ['Save inside a project'], 'start-open': ['Save inside a project'], 'start-open-path': ['Save inside a project'], 'open-link-path': ['Save inside a project'],
  'notes-autosave': ['Autosave after typing'], 'notes-meta': ['Autosave after typing'],
  'notes-attach': ['Attaching two files with one name'], 'notes-attach-path': ['Attaching two files with one name'],
  'notes-draft': ['A draft that was never saved'], 'notes-draft-open': ['A draft that was never saved'], 'notes-session': ['A draft that was never saved'], 'notes-recover': ['A draft that was never saved', 'notes-recovery.cjs'], 'notes-resolve': ['A draft that was never saved'],
  'notes-snapshot': ['An earlier version'], 'notes-versions': ['An earlier version'], 'notes-version': ['An earlier version', 'An earlier version of a Markdown file'],
  'duplicate-entry': ['Duplicate', 'Markdown file moved, renamed and duplicated'], 'rename-entry': ['Rename and move', 'Markdown file moved, renamed and duplicated'], 'move-entry': ['Rename and move', 'Markdown file moved, renamed and duplicated'], 'file-history': ['Rename and move'],
  'trash-entry': ['Recently Deleted and back', 'Markdown file in Recently Deleted and back'], 'notes-restore-deleted': ['Recently Deleted and back', 'Markdown file in Recently Deleted and back'],
  'import-markdown': ['Markdown file imported as a new note'], 'convert-markdown': ['Markdown file converted to a note'], 'markdown-companion': ['Markdown file converted to a note'],
  'project-import': ['Into a project and out of it', 'Markdown file into a project'], 'project-import-paths': ['Into a project and out of it', 'Markdown file into a project'], 'project-export-note': ['Into a project and out of it'],
  'project-open-file': ['keep-channels.test.cjs'], 'project-export-file': ['keep-channels.test.cjs'], 'project-adopt': ['keep-channels.test.cjs'],
  'copy-project-notepad': ['keep-channels.test.cjs', 'files-fixes-protected.test.cjs'], 'workspace-save': ['Save Project As', 'A linking project converted'], 'workspace-put': ['A linking project converted', 'project-convert-app.test.cjs'],
  'recovery-ask': ['keep-drafts.test.cjs', 'keep-drafts-app.test.cjs'],
  'protect-manage': ['Password set and removed', 'protected-project.test.cjs'], 'compact-file': ['nm-session.test.cjs'],
  'document-export': ['export-fixes-app.test.cjs', 'keep-export-left-out.test.cjs'], 'document-print-html': ['keep-channels.test.cjs'], 'export-image': ['feature-publication.test.cjs'],
  'document-pdf-left-out': ['keep-export-left-out.test.cjs'],
  'document-import': ['document-io-lifecycle.test.cjs', 'keep-import-left-out.test.cjs'], 'document-convert-path': ['keep-channels.test.cjs'],
  'copy-drawing': ['drawing-clipboard.test.cjs', 'keep-drawing-clipboard.test.cjs'], 'read-drawing-clipboard': ['drawing-clipboard.test.cjs', 'keep-drawing-clipboard.test.cjs'], 'copy-table': ['keep-channels.test.cjs'], 'copy-png': ['keep-channels.test.cjs'], 'edit-native': ['keep-channels.test.cjs', 'keep-clipboard-app.test.cjs'],
  'open-pane': ['drawing-open-transport.test.cjs'], 'save-pane': ['drawing-file-guard.test.cjs'], 'drawing-save-begin': ['drawing-file-guard.test.cjs'], 'drawing-save-write': ['drawing-file-guard.test.cjs'], 'drawing-save-cancel': ['drawing-file-guard.test.cjs'],
  'pdf-reference-call': ['Save after marking one PDF page again', 'pdf-reference-export.test.cjs'], 'notes-attachment-export': ['keep-channels.test.cjs'],
};
const because = (reason, names) => Object.fromEntries(names.split(' ').map(name => [name, reason]));
const NO_CONTENT = {
  ...because('only asks the person for a place or a choice', 'choose-files choose-folder closing-offers close-sheet-choice notes-close-draft-choice notes-go-ahead'),
  ...because('makes a new, empty item or one of the app\'s own files', 'create-folder create-project-section project-new-group project-new-note start-new-project workspace-new default-project-folder welcome-note quick-reference'),
  ...because('hands the page the bytes of a document it opens or saves; the operation it serves is the content path', 'document-asset-ack document-asset-adopt document-asset-hold-release document-asset-read document-asset-receiver-open document-asset-reference-cancel document-asset-reference-finish document-asset-reference-open document-asset-release document-asset-upload-begin document-asset-upload-cancel document-asset-upload-finish document-asset-upload-write document-retain nm-asset-read'),
  ...because('reads, shows or searches only', 'document-preview document-preview-capture document-open-default markdown-missing-links list-folder search-folder reveal-path notes-list notes-deleted notes-deleted-paths notes-files-presence notes-scan notes-index-images notes-index-cancel notes-attachment-preview notes-attachment-release open-file-change-check pdf-geometry picture-cache-get picture-cache-put picture-cache-drop project-tree start-info start-guide start-workspace watch-folders word-preview- word-preview-attribute word-preview-cancel word-preview-open word-preview-release word-preview-releaseAssets workspace-list workspace-recent workspace-seed overview-thumbnail-cancel document-print-release'),
  ...because('text recognition: reads pictures and gives back text', 'notes-ocr-asset-cancel notes-scan-pdf notes-scan-pdf-cancel notes-import-preflight-cancel ocr-available ocr-begin ocr-cancel ocr-read ocr-ready ocr-transport-settled image image-cancel document-convert-cancel'),
  ...because('the person removes it, or it was removed already', 'notes-clear-deleted notes-delete-draft notes-purge-draft notes-forget-missing project-delete-item'),
  ...because('the project\'s list only; the notes in it are not written', 'project-collapse project-hide project-history project-move project-rename-item project-unlock workspace-forgotten workspace-open workspace-open-path workspace-reload workspace-rename workspace-window recent-remember start-forget'),
  ...because('the drawing pad\'s own pages, not a note', 'ack-sheet-chunk cancel-camera-page-load cancel-sheet-page-load finish-sheet-load list-camera-pages list-sheets load-camera-page load-camera-pages load-sheet-chunk load-sheet-page load-sheet-state load-sheets save-camera-pages save-camera-pages-delta save-sheets save-sheets-delta pad:close pad:ready pad:request-access pad:retry pad:set pad:state'),
  ...because('a setting, a window or a password box', 'dirty document-closed document-mode notes-settings open-external password-cancel password-folder password-info password-submit preference-get preference-set protect-leave protect-locked protect-verify shortcuts-list spell-add'),
  ...because('runs or completes code; the note is saved by its own path', 'code-complete code-completion-engines code-completion-install code-environment-choose code-environment-install code-environment-reset code-environments code-hover code-signature python-select python-stop run-code run-code-block run-python'),
};
// What the page asks through the one `document-call` channel.
const OPERATIONS = {
  draft: 'A draft that was never saved', autosave: 'Autosave after typing', save: 'Save', snapshot: 'An earlier version', exportDocument: 'keep-export-left-out.test.cjs', printHtml: 'keep-channels.test.cjs', exportAttachment: 'keep-channels.test.cjs',
  indexImages: null, previewImages: null, previewAttachment: null, scanPDF: null, ocrAsset: null, validateImport: null, overviewThumbnail: null, pdfReconcile: null, pdfMatch: null,   // read only
};
// A property of a note, and the kinds of content (helpers/keep-kinds.cjs) that hold it.
const PROPERTIES = {
  attachments: ['attached PDF', 'PDF marks', 'attached file', 'attached .json', 'attachment title'], graphicsPanes: ['drawing picture', 'drawing strokes'], imageWidths: ['picture width'],
  tags: ['tags'], pinned: ['pinned'], collapsed: ['folded headings'], frontMatter: ['front matter'],
};
const NOT_A_PROPERTY = {
  ...because('a property of a drawing or a pad page, held with its strokes', 'aspect extent paper name label saved camera revision page kind generator extra source source_hash page_count'),
  ...because('a token of the Markdown renderer', 'checked content output unclosedGraphic'),
  ...because('not a note: import.meta, a Map or one call\'s own argument', 'url get set text attachment scanPages'),
  ...because('the app\'s mark on its own Quick Reference', 'quickReference'),
  ...because('how a stored version of a .md spells its links; "An earlier version of a Markdown file" restores one', 'markdown'),
};
module.exports = {CONTENT, NO_CONTENT, OPERATIONS, PROPERTIES, NOT_A_PROPERTY};
