'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {keyPath} = require('./path-key.cjs');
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
function visibleEntries(folder, dirents) {
  return dirents
    .filter(e => !e.name.startsWith('.') && !strayTemp(e.name) && !(e.isDirectory() && hiddenFolder(folder, e.name)) && (e.isDirectory() || (e.isFile() && LISTED.test(e.name))))
    .map(e => ({name: e.name, path: path.join(folder, e.name), type: e.isDirectory() ? 'directory' : 'file'}))
    .sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name, undefined, {numeric: true}) : a.type === 'directory' ? -1 : 1);
}

const quiet = error => { if (!MISSING.includes(error?.code)) throw error; };

// A folder with a project file of its own is that project's folder.
async function holdsProject(folder) {
  try { return (await fs.readdir(folder)).some(name => PROJECT_FILE.test(name)); } catch (error) { quiet(error); return true; }
}

async function entries(folder) {
  let dirents;
  try { dirents = await fs.readdir(folder, {withFileTypes: true}); } catch (error) { quiet(error); return []; }
  const visible = visibleEntries(folder, dirents);
  const own = await Promise.all(visible.map(entry => entry.type === 'directory' ? holdsProject(entry.path) : false));
  return visible.filter((_, index) => !own[index]);
}

module.exports = {defaultFolder, adoptable, visibleEntries, entries};
