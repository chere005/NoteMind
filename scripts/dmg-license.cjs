'use strict';

// hdiutil udifrez takes an XML property list of classic Mac resources. English
// TEXT uses MacRoman. Fail instead of garbling a future non-ASCII agreement.
function dmgLicensePlist(license) {
  if (!license.trim() || /[^\x09\x0a\x0d\x20-\x7e]/.test(license)) {
    throw Error('The disk image requires a nonempty ASCII license.');
  }
  const labels = [
    'English', 'Agree', 'Disagree', 'Print...', 'Save...',
    'Click Agree to accept the license and open this disk image. Click Disagree to cancel.',
  ];
  // STR# starts with a big-endian count, then length-prefixed strings.
  const buttons = Buffer.concat([
    Buffer.from([0, labels.length]),
    ...labels.map(label => Buffer.from(String.fromCharCode(label.length) + label, 'ascii')),
  ]);
  // LPic maps the default language (English, 0) to resource 5000 + 0.
  const languages = Buffer.from([0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  const resource = (key, name, data) => `<key>${key}</key><array><dict>
    <key>Attributes</key><string>0x0000</string>
    <key>ID</key><string>5000</string>
    <key>Name</key><string>${name}</string>
    <key>Data</key><data>${data.toString('base64')}</data>
  </dict></array>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  ${resource('LPic', '', languages)}
  ${resource('STR#', 'English', buttons)}
  ${resource('TEXT', 'English SLA', Buffer.from(license))}
</dict></plist>\n`;
}

module.exports = { dmgLicensePlist };
