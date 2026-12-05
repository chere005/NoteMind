'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { generateNotices, noticesFile } = require('../scripts/notices.cjs');

test('the committed notices cover bundled software, native assets and Windows installer components', () => {
  const notices = generateNotices();
  assert.equal(fs.readFileSync(noticesFile, 'utf8').replace(/\r\n/g, '\n'), notices);
  for (const text of [
    'NoteMind (BSD-3-Clause)', 'Electron', 'LICENSES.chromium.html',
    'electron-updater', 'builder-util-runtime', 'lazy-val', 'Copyright (c) Vladimir Krivosheev',
    'isarray', 'Copyright (c) 2013 Julian Gruber', 'node-addon-api', 'node-api-headers',
    'NSIS (Windows installer)', 'SPECIAL EXCEPTION FOR LZMA COMPRESSION MODULE',
    'ONNX Runtime bundled third-party components', 'THIRD PARTY SOFTWARE NOTICES AND INFORMATION', 'Emscripten authors',
    'Adobe CMap resources', 'Foxit standard fonts', 'Liberation Sans 1.07.4', 'GNU GENERAL PUBLIC LICENSE',
    'OpenJPEG decoder', 'PDFium JBIG2 decoder', 'qcms color management', 'PaddleOCR PP-OCRv5',
  ]) {
    assert.ok(notices.toLowerCase().includes(text.toLowerCase()), text);
  }
});
