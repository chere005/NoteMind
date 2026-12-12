((root, factory) => { if (typeof module !== 'undefined' && module.exports) module.exports = factory(); else root.sidebarOrder = factory(); })(globalThis, () => {
  const key = path => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  function sortItems(items, order = []) {
    const positions = new Map(order.map((path, index) => [key(path), index]));
    return items.map((item, index) => ({ item, index, position: positions.get(key(item.path)) })).sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) || a.index - b.index).map(entry => entry.item);
  }
  function reorder(paths, source, target, after = false) {
    if (key(source) === key(target)) return [...paths];
    const result = paths.filter(path => key(path) !== key(source)), index = result.findIndex(path => key(path) === key(target));
    if (index < 0) return [...paths];
    result.splice(index + (after ? 1 : 0), 0, source); return result;
  }
  // The top section of a linking project lists unsaved drafts and attached files as one list. A token is 'draft:<noteId>' or a file path;
  // `natural` is the list as it comes (drafts, then attached files) and `stored` is workspace.topOrder. Stored entries that exist keep
  // their order; a draft not stored yet goes on top, a file not stored yet goes after them. Stale tokens are ignored.
  const isDraft = token => /^draft:/.test(token);
  function arrange(natural, stored = []) {
    const live = new Map(natural.map(token => [key(token), token])), seen = new Set(), ordered = [];
    for (const token of stored) { const k = key(token); if (live.has(k) && !seen.has(k)) { seen.add(k); ordered.push(live.get(k)); } }
    const rest = natural.filter(token => !seen.has(key(token)));
    return [...rest.filter(isDraft), ...ordered, ...rest.filter(token => !isDraft(token))];
  }
  // `stored` without the tokens that are not in `live` any more (and without repeats).
  function prune(stored, live) {
    const keep = new Set(live.map(key)), seen = new Set();
    return stored.filter(token => { const k = key(token); if (!keep.has(k) || seen.has(k)) return false; seen.add(k); return true; });
  }
  // `files` (a project's file list) with the files named in `order` put in that relative order, in the slots those files held.
  function syncFiles(files, order) {
    const have = new Map(files.map(file => [key(file), file])), queue = []; const seen = new Set();
    for (const token of order) { const k = key(token); if (!isDraft(token) && have.has(k) && !seen.has(k)) { seen.add(k); queue.push(have.get(k)); } }
    let next = 0; return files.map(file => seen.has(key(file)) ? queue[next++] : file);
  }
  function remap(orders, from, to) {
    const source = key(from); const change = path => { const normal = key(path); return normal === source || normal.startsWith(source + '/') ? to + path.slice(from.length) : path; };
    return Object.fromEntries(Object.entries(orders).map(([parent, paths]) => [change(parent), paths.map(change)]));
  }
  const within = (file, base) => { const f = key(file), b = key(base); return f === b || f.startsWith(b + '/'); };
  // The first-level folder of a project's content folder that holds the file, or null for files directly in it or outside it.
  function sectionFor(file, contentFolder) {
    if (!file || !contentFolder) return null; const f = key(file), b = key(contentFolder);
    if (!f.startsWith(b + '/')) return null; const first = f.slice(b.length + 1).split('/')[0];
    if (!first || f.length === b.length + 1 + first.length) return null;
    return file.replace(/\\/g, '/').slice(0, b.length + 1 + first.length).replace(/\//g, file.includes('\\') ? '\\' : '/');
  }
  // Folders of the project that a candidate folder would swallow whole (a strict ancestor of them, or equal to the project file's own folder).
  function swallowed(candidate, folders, contentFolder) {
    const c = key(candidate), list = folders.filter(f => key(f) !== c && within(f, candidate));
    if (contentFolder && within(contentFolder, candidate) && !list.length) list.push(contentFolder);
    return list;
  }
  // True when `path` is an immediate child of `folder`.
  const direct = (path, folder) => { const f = key(path), b = key(folder); return f.length > b.length + 1 && f.startsWith(b + '/') && !f.slice(b.length + 1).includes('/'); };
  // What the Default Workspace takes in from its own folder: `entries` ({path, type}) that are not linked, not under a linked, hidden or deleted folder.
  // Null when there is nothing to add; the inputs are never changed.
  function adopt({ files = [], folders = [], excluded = [], deleted = [] }, entries) {
    const have = new Set([...files, ...folders].map(key)), added = { files: [], folders: [] };
    for (const entry of entries) {
      const k = key(entry.path), directory = entry.type === 'directory';
      if (have.has(k) || [folders, excluded, deleted].some(list => list.some(base => within(entry.path, base))) || (directory && folders.some(base => within(base, entry.path)))) continue;
      have.add(k); (directory ? added.folders : added.files).push(entry.path);
    }
    return added.files.length || added.folders.length ? { files: [...files, ...added.files], folders: [...folders, ...added.folders], added } : null;
  }
  return { direct, adopt, sortItems, reorder, arrange, prune, syncFiles, isDraft, remap, sectionFor, swallowed };
});
