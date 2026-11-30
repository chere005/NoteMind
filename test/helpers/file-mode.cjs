'use strict';
// Windows keeps only a read-only bit: a writable POSIX mode reads back as 0o666
// and a read-only one as 0o444. Elsewhere the exact POSIX mode is expected.
const fileMode = (posix, platform = process.platform) => (platform === 'win32' ? (posix & 0o200 ? 0o666 : 0o444) : posix);
module.exports = {fileMode};
