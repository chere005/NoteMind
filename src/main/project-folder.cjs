'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {keyPath, physicalPath} = require('./path-key.cjs');
const {readOrigin} = require('./welcome-handoff.cjs');
const {strayTemp, hiddenFolder} = require('./app-state.cjs');
const {isProjectName, projectName} = require('./projectfile.cjs');

const LISTED = /\.(nm|wm|md|markdown|txt|py|c|h|cc|cpp|cxx|hpp|hh|rs|docx|pdf|png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const MISSING = ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'];

// The documents root shared by the Default Workspace and named projects. A project window keeps the first process's environment in NOTEMIND_ORIGIN.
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

// Both New Project dialogs start in the same tree that other machines can discover.
function newProjectPath(app, projectHome) {
  const folder = defaultFolder({documents: app.getPath('documents'), projectHome});
  return adoptable({folder, projectHome, userData: app.getPath('userData')}) ? path.join(folder, 'Project.nmpr') : 'Project.nmpr';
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

// Directory metadata only. Discovery must never open (or upgrade) a project, unpack a note or follow a link inside the tree.
// A project file in the documents root stands alone. Below it the file owns its folder and the project reader owns its contents.
// Explicitly linked trees in other workspaces keep the membership their project file specifies.
async function directoryTree(root, {given = root, discover = false} = {}) {
  const pending = [root], sections = [], projects = [], separate = new Set();
  for (let i = 0; i < pending.length;) {
    const batch = pending.slice(i, i + 8);
    i += batch.length;
    const listings = await Promise.all(batch.map(async folder => {
      try { return await fs.readdir(folder, {withFileTypes: true}); }
      catch (error) { if (folder === root) throw error; return null; }
    }));
    for (const [index, folder] of batch.entries()) {
      const dirents = listings[index];
      if (!dirents) continue;
      if (discover) {
        const markers = dirents.filter(e => e.isFile() && !e.name.startsWith('.') && isProjectName(e.name));
        for (const {name} of markers) projects.push({path: path.join(folder, name), name: projectName(name), folder});
        if (markers.length && folder !== root) { separate.add(folder); continue; }
      }
      const children = visibleEntries(folder === root ? given : folder, dirents, folder);
      sections.push([folder, children]);
      for (const child of children) if (child.type === 'directory') pending.push(child.path);
    }
  }
  for (const section of sections) section[1] = section[1].filter(child => !separate.has(child.path));
  projects.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}) || a.path.localeCompare(b.path));
  const names = new Set(), repeated = new Set();
  for (const {name} of projects) {
    if (names.has(name)) repeated.add(name);
    names.add(name);
  }
  for (const project of projects) project.label = repeated.has(project.name) ? path.relative(root, project.path) : project.name;
  return {sections, projects};
}

// The resolved spelling matches saved links, including a Documents folder reached through a Windows junction.
// An unavailable root is distinct from a successful empty listing. It must never clear the last saved links.
async function listing(given) {
  const folder = physicalPath(given);
  try {
    const {sections, projects} = await directoryTree(folder, {given, discover: true});
    const [, entries] = sections.shift();
    return {folder, given, entries, projects, sections};
  } catch (error) { quiet(error); return {folder, given, entries: []}; }
}

async function entries(folder) { return (await listing(folder)).entries; }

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
    // A pure addition is marked, so a Default Workspace window open elsewhere keeps the link instead of reporting an outside change.
    const added = linked.excluded === current.excluded ? {files: [file]} : undefined;
    try { await registry.put(linked, false, {added}); return; } catch (error) { if (attempt > 0 || !/changed outside this window/.test(error?.message || '')) throw error; }
  }
}

module.exports = {linkDefault, defaultFolder, newProjectPath, adoptable, visibleEntries, entries, listing, directoryTree, linkFile};
