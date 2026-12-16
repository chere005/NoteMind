'use strict';
const fs = require('node:fs');
const path = require('node:path');

// The app opens canonical paths. Compare them with the same physical files
// even when the directory for test reports is on another volume.
function fixtureRoot(name, parent = 'test-results') {
  fs.mkdirSync(parent, {recursive: true});
  return fs.mkdtempSync(path.join(fs.realpathSync(parent), name + '-'));
}

module.exports = {fixtureRoot};
