'use strict';
const path = require('node:path');

// Both installers wrap an existing portable build. Never offer different
// terms from the ones the user keeps in the installed application.
function packagedLicense(appDir, fileSystem) {
  const license = fileSystem.readFileSync(path.join(__dirname, '..', 'LICENSE'), 'utf8');
  if (!license.trim() || fileSystem.readFileSync(path.join(appDir, 'LICENSE'), 'utf8') !== license) {
    throw Error('The packaged license differs from LICENSE. Rebuild the application.');
  }
  return license;
}

module.exports = { packagedLicense };
