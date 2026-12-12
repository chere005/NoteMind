'use strict';

// The sidebar's folder watchers: `recursive` folders and `shallow` ones. The same lists keep their watchers; a folder that could not be watched
// (it does not exist yet, or it went away) is tried again on the next call with the same lists. New lists rebuild everything.
function createFolderWatch({watch, onChange}) {
  let key = '', watchers = [], failed = [];
  const valid = list => Array.isArray(list) && list.every(item => typeof item === 'string');
  function arm(items) {
    for (const item of items) {
      try {
        const watcher = watch(item.folder, {recursive: item.recursive}, onChange);
        watcher.on?.('error', () => { try { watcher.close(); } catch { /* already closed */ } watchers = watchers.filter(w => w !== watcher); if (key && !failed.includes(item)) failed.push(item); });
        watchers.push(watcher);
      } catch { failed.push(item); }
    }
  }
  function close() { watchers.forEach(w => { try { w.close(); } catch { /* already closed */ } }); watchers = []; failed = []; key = ''; }
  function set(folders, shallow = []) {
    if (!valid(folders) || !valid(shallow)) throw Error('Invalid folders');
    const next = folders.join('\n') + '\u0000' + shallow.join('\n');
    if (next === key) { const retry = failed; failed = []; arm(retry); return; }
    close(); key = next;
    arm([...folders.map(folder => ({folder, recursive: true})), ...shallow.map(folder => ({folder, recursive: false}))]);
  }
  return {set, close, count: () => watchers.length};
}

module.exports = {createFolderWatch};
