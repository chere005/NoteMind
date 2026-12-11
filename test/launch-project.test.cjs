const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

const cases = {
  finder: 'cold Finder open starts only the requested project',
  argv: 'cold command-line open starts only the requested project',
  duplicate: 'the same argv and Finder request launches one project',
  legacy: 'cold open of a legacy workspace starts only the converted project',
  welcome: 'opening a recent project from Welcome leaves Default Workspace hidden',
};

for (const [route, label] of Object.entries(cases)) {
  test(label, {
    skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
    timeout: 35000,
  }, async () => {
    const results = path.join(repo, 'test-results');
    fs.mkdirSync(results, {recursive: true});
    const root = fs.mkdtempSync(path.join(results, `launch-project-${route}-`));
    const home = path.join(root, 'home');
    const name = 'Independent Research Project';
    const note = path.join(root, 'Experiments and observations.md');
    const defaultNote = path.join(root, 'Default-only notes.md');
    const file = path.join(root, name + '.nmpr');
    const launchFile = route === 'legacy' ? path.join(root, name + '.wm') : file;
    const project = {id: 'known-research-project', name, file, folders: [], files: [note]};
    fs.writeFileSync(note, '# Project notebook\n\nExperiment observations are recorded in the linked Notepad.\n');
    fs.writeFileSync(defaultNote, '# Default Workspace notebook\n');
    const legacyBytes = route === 'legacy' ? require('../src/main/workspaces.cjs').encode(project) : null;
    fs.writeFileSync(launchFile, legacyBytes || JSON.stringify({version: 2, folders: [], files: [path.basename(note)]}));
    fs.mkdirSync(path.join(home, 'workspaces'), {recursive: true});
    const projects = [{id: 'default', name: 'Default Workspace', folders: [], files: [defaultNote]}];
    if (!legacyBytes) projects.push(project);
    fs.writeFileSync(path.join(home, 'workspaces', 'index.json'), JSON.stringify(projects));
    fs.writeFileSync(path.join(home, 'recent.json'), JSON.stringify({version: 1, files: [], projects: [{path: file, at: Date.now()}]}));
    fs.writeFileSync(path.join(root, 'expected.json'), JSON.stringify({...project, launchFile, defaultNote}));

    const env = {...process.env, NOTEMIND_PROJECT_LAUNCH_ROOT: root, NOTEMIND_PROJECT_LAUNCH_CAPTURE: route === 'finder' ? '1' : '0'};
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NOTEMIND_UPDATE_API;
    delete env.NOTEMIND_PAD_OWNER;
    const argv = ['test/hidden-runner.cjs', 'launch-project', route];
    if (['argv', 'duplicate'].includes(route)) argv.push(launchFile);
    const run = spawnSync(require('./helpers/electron-bin.cjs').electronBin(), argv, {windowsHide:true,cwd: repo, env, encoding: 'utf8', timeout: 16000});
    const parentFile = path.join(root, 'parent.json');
    assert.ok(fs.existsSync(parentFile), 'The launcher wrote no report: ' + (run.stderr || run.error || ''));
    const parent = read(parentFile);
    const childFile = path.join(root, 'child.json');
    for (let attempt = 0; parent.launches.length && !fs.existsSync(childFile) && attempt < 200; attempt++) await delay(45);
    if (route === 'welcome') {
      assert.ok(parent.welcomeState, parent.welcomeError || 'Welcome did not finish opening the project');
      const {before, after, wasVisible, revealed, isVisible} = parent.welcomeState;
      assert.equal(before.name, 'Default Workspace');
      assert.deepEqual(before, after);
      assert.deepEqual([wasVisible, revealed, isVisible], [false, false, false], 'Opening from Welcome revealed Default Workspace');
    } else {
      assert.deepEqual(parent.windows, [], 'The launcher created an extra window: ' + JSON.stringify(parent.windows));
    }
    assert.equal(parent.timedOut, false);
    assert.equal(run.status, 0, run.stderr || String(run.error || ''));
    if (['finder', 'duplicate', 'legacy'].includes(route)) assert.equal(parent.consumedOpenFile, true);
    assert.equal(parent.launches.length, 1, 'One editor process should start for this project');
    assert.equal(parent.launches[0].seed.id, project.id);
    assert.equal(parent.launches[0].seed.file, file);
    assert.ok(fs.existsSync(childFile), 'The named project editor wrote no report');
    const child = read(childFile);
    assert.equal(child.ok, true, child.error);
    assert.equal(child.profile, path.join(home, 'workspaces', project.id));
    if (legacyBytes) {
      assert.deepEqual(fs.readFileSync(launchFile), legacyBytes);
      assert.deepEqual(read(file).files, [path.basename(note)]);
    }
    if (route === 'finder') for (const theme of ['light', 'dark']) assert.ok(fs.existsSync(path.join(root, `named-project-${theme}.png`)));
  });
}
