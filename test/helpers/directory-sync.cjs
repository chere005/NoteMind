'use strict';
// src/main/fs-durability.cjs skips directory fsync on Windows (Node has no Windows
// contract for it), so tests that inject a directory-sync failure, or race
// inside that sync, have nothing to observe there. Elsewhere they always run.
const REASON = 'Windows has no directory fsync; src/main/fs-durability.cjs skips it there';
const directorySyncs = (platform = process.platform) => platform !== 'win32';
const skipWithoutDirectorySync = () => (directorySyncs() ? false : REASON);
module.exports = {directorySyncs, skipWithoutDirectorySync, DIRECTORY_SYNC_REASON: REASON};
