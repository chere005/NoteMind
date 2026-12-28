'use strict';
// A saved note as {id, text, meta, assets} with its pictures and attachments in base64, whichever version of the format the
// file has: the app saves version 2 (docs/NM-FORMAT-v2.md), and a check that prepares a file with notepad-format.cjs writes version 1.
// Used in the app's main process. An autosave goes to the note's working copy, and a timer packs that into the file 30 s after the
// last change (section 7.3): the timer's own pack is run now, so a check reads what the app saves without the wait. `pack: false`
// reads the file as it is.
const fs = require('node:fs'), path = require('node:path');
const archive = path.join(process.env.NOTEMIND_TEST_APP || path.resolve(__dirname, '../../src'), 'archive');
async function readNote(file, {pack = true} = {}) {
  if (pack) await require(path.join(archive, 'nm-open-files.cjs')).sessions().get(file)?.timedPack('debounce');
  const document = require(path.join(archive, 'nm-document.cjs'));
  if (await document.kind(file) === 'v2') return document.read(file, {assets: 'inline'});
  return require(path.join(archive, 'notepad-format.cjs')).decode(fs.readFileSync(file));
}
module.exports = {readNote};
