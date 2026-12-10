// A linking (JSON, version 1-2) project as an older NoteMind created it. A new project is now the section 8.2 container, so the tests of
// the linking project's own write, rename and conflict rules start from this.
const path = require('node:path');

module.exports = async function linkingProject(service, file) {
  const workspaces = require('../../src/main/workspaces.cjs');
  file = path.resolve(file.toLowerCase().endsWith('.nmpr') ? file : file + '.nmpr');
  const project = {id: workspaces.idFor(file), name: path.basename(file, '.nmpr'), folders: [], files: [], excluded: [], file};
  await workspaces.save(file, project, {expectedRevision: null});
  await service.registry.put(project);
  await service.recents.remember(file, 'project');
  return project;
};
