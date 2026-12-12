'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {keyPath, physicalPath} = require('./path-key.cjs');
const {readOrigin} = require('./welcome-handoff.cjs');
const {strayTemp, hiddenFolder} = require('./app-state.cjs');

const LISTED = /\.(nm|wm|md|markdown|txt|py|c|h|cc|cpp|cxx|hpp|hh|rs|docx|pdf|png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const PROJECT_FILE = /\.(nmpr|wmpr)$/i;
const MISSING = ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'];

// The folder that defines the Default Workspace: everything in it belongs to that project. A project window keeps the first process's environment in NOTEMIND_ORIGIN.
function defaultFolder({env = process.env, documents, projectHome}) {
  const origin = readOrigin(env) || {data: env.NOTEMIND_DATA, home: env.NOTEMIND_HOME};
  if (origin.home) return projectHome;
  if (origin.data) return path.join(projectHome, 'NoteMind');
  return path.join(documents, 'NoteMind');
}

// Where NoteMind keeps its own state nothing is adopted.
function adoptable({folder, projectHome, userData}) {
  const key = keyPath(folder);
  return key !== keyPath(projectHome) && key !== keyPath(userData);
}

// The one rule for which direct children a sidebar folder shows: files of the listed types and folders, no dot names, stray temp files or app-state folders.
// `base` is where the returned paths are built (the resolved folder); visibility is decided with `folder` as the app was configured with it.
function visibleEntries(folder, dirents, base = folder) {
  return dirents
    .filter(e => !e.name.startsWith('.') && !strayTemp(e.name) && !(e.isDirectory() && hiddenFolder(folder, e.name)) && (e.isDirectory() || (e.isFile() && LISTED.test(e.name))))
    .map(e => ({name: e.name, path: path.join(base, e.name), type: e.isDirectory() ? 'directory' : 'file'}))
    .sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name, undefined, {numeric: true}) : a.type === 'directory' ? -1 : 1);
}

const quiet = error => { if (!MISSING.includes(error?.code)) throw error; };

// A folder with a project file of its own is that project's folder.
async function holdsProject(folder) {
  try { return (await fs.readdir(folder)).some(name => PROJECT_FILE.test(name)); } catch (error) { quiet(error); return true; }
}

async function entries(folder, given = folder) {
  let dirents;
  try { dirents = await fs.readdir(folder, {withFileTypes: true}); } catch (error) { quiet(error); return []; }
  const visible = visibleEntries(given, dirents, folder);
  const own = await Promise.all(visible.map(entry => entry.type === 'directory' ? holdsProject(entry.path) : false));
  return visible.filter((_, index) => !own[index]);
}

// The folder as the saved project spells it (links resolved, like workspaces.cjs save) and its entries built from that spelling.
async function listing(folder) {
  const resolved = physicalPath(folder);
  return {folder: resolved, entries: await entries(resolved, folder)};
}

// The project with `file` linked (after the files it has) and dropped from `excluded` by its exact path, as the sidebar's own link does; null when nothing changes.
function linkFile(project, file, same) {
  const files = project.files || [], excluded = project.excluded || [];
  const linked = files.some(item => same(item, file)), hidden = excluded.some(item => same(item, file));
  if (linked && !hidden) return null;
  return {...project, files: linked ? files : [...files, file], ...(hidden ? {excluded: excluded.filter(item => !same(item, file))} : {})};
}

// Links `file` into the Default Workspace (read, link, put). A save that landed between the read and the put makes the put fail with the
// "changed outside this window" conflict: read again and link once more; anything else, or a second conflict, goes to the caller.
async function linkDefault({registry, file, same, covered}) {
  for (let attempt = 0; ; attempt++) {
    const current = (await registry.list()).find(item => item.id === 'default') || {id: 'default', name: 'Default Workspace', folders: [], files: []};
    const linked = covered(current, file) ? null : linkFile(current, file, same);
    if (!linked) return;
    try { await registry.put(linked); return; } catch (error) { if (attempt > 0 || !/changed outside this window/.test(error?.message || '')) throw error; }
  }
}

module.exports = {linkDefault, defaultFolder, adoptable, visibleEntries, entries, listing, linkFile};
