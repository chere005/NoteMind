// Nothing a note holds may be lost without a word. A made-up note with every kind of content (helpers/keep-kinds.cjs) goes through every path of
// the app that writes, copies or converts one; what comes out is read back from disk and compared by its bytes and strokes. A kind that a format
// cannot hold must have been named in a question asked before anything was written, and Cancel must leave every file as it was.
// Every path runs, whatever the ones before it found: the report lists all losses.
const {app, dialog, shell} = require('electron');
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
const fs = require('node:fs'), path = require('node:path');
const source = path.resolve(process.env.NOTEMIND_TEST_APP || 'src'), kinds = require('./helpers/keep-kinds.cjs'), {readNote} = require('./helpers/read-note.cjs');
const nmproject = require(path.join(source, 'archive', 'nm-project.cjs')), format = require(path.join(source, 'archive', 'notepad-format.cjs'));
const {KINDS, sample, inventory, markdownInventory, lostFrom, b64} = kinds;

const root = require('./helpers/fixture-root.cjs').fixtureRoot('keep-everything'), data = path.join(root, 'data');
fs.mkdirSync(data, {recursive: true});
Object.assign(process.env, {NOTEMIND_DATA: data, NOTEMIND_HOME: data});
delete process.env.NOTEMIND_UPDATE_API; delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root); app.disableHardwareAcceleration();
const report = {root, checks: [], paths: {}, losses: []}, pause = require('./helpers/app-pause.cjs');

// Dialogs: `answer` accepts or cancels; what was asked is kept with the state of the disk at that moment.
let answer = 'accept', target = null, asked = [], stamp = () => '';
const box = async (...args) => { const options = args.at(-1), buttons = options.buttons || ['OK'], cancel = options.cancelId ?? buttons.length - 1; asked.push({text: [options.title, options.message, options.detail].filter(Boolean).join('\n'), disk: stamp()}); return {response: answer === 'cancel' ? cancel : buttons.findIndex((label, index) => index !== cancel || buttons.length === 1), checkboxChecked: false}; };
dialog.showMessageBox = box;
dialog.showMessageBoxSync = (...args) => { const options = args.at(-1), cancel = options.cancelId ?? (options.buttons || ['OK']).length - 1; asked.push({text: [options.title, options.message, options.detail].filter(Boolean).join('\n'), disk: stamp()}); return answer === 'cancel' ? cancel : Math.max(0, (options.buttons || ['OK']).findIndex((_, index) => index !== cancel)); };
dialog.showErrorBox = (title, text) => asked.push({text: title + '\n' + text, disk: stamp()});
let picked = null;
dialog.showOpenDialog = async () => ({canceled: !picked, filePaths: picked ? [picked] : []});
dialog.showSaveDialog = async () => ({canceled: !target, filePath: target});
// Nothing of a test goes to the Trash of the person at this computer: the file is only gone, and what the app kept of it has to bring it back.
shell.trashItem = async file => fs.promises.rm(file, {recursive: true});
const everyFile = dir => fs.existsSync(dir) ? fs.readdirSync(dir, {recursive: true, withFileTypes: true}).filter(item => item.isFile()).map(item => path.join(item.parentPath, item.name)).sort() : [];
const snapshot = dir => () => everyFile(dir).map(file => path.relative(dir, file) + ':' + kinds.sha(fs.readFileSync(file))).join('\n');

// The password window, answered as the person would.
let password = null;
app.on('browser-window-created', (_, window) => window.webContents.on('did-finish-load', () => { if (window.webContents.getURL().endsWith('/password.html')) void window.webContents.executeJavaScript(`window.passwordWindow.submit(${JSON.stringify(password)})`); }));

app.once('browser-window-created', (_, win) => {
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', async () => {
    // A call of the page's own bridge, with values that cross it as the page sends them.
    const run = async code => { const result = await win.webContents.executeJavaScript(`(async()=>{${code}})().then(value=>({value}),error=>({error:String(error?.message||error)}))`); if (result.error) throw Error(result.error); return result.value; };
    const call = (name, ...args) => run(`const value=await window.notemind.${name}(...${JSON.stringify(args).replace(/\u2028|\u2029/g, '')});return value===undefined?null:JSON.parse(JSON.stringify(value));`);
    // Reads and saves the way a tab does: through the page's document bridge, which fetches the files a document only refers to.
    const page = code => run(`const bridge=window.NoteMindDocumentSync,notes=bridge.api(window.notemind.notes),open=async file=>bridge.hydrate(await window.notemind.openPath(file)),save=bridge.save;${code}`);
    let count = 0;
    /** One path in a folder of its own. `take` returns what was found afterwards; `want` is what went in. */
    const through = async (name, take) => {
      const dir = path.join(root, String(++count).padStart(2, '0')); fs.mkdirSync(dir);
      answer = 'accept'; target = null; asked = []; stamp = snapshot(dir);
      const row = report.paths[name] = {};
      try {
        const {want, got, before} = await take(dir), lost = lostFrom(want, got);
        const told = before === undefined ? [] : asked.filter(item => item.disk === before).map(item => item.text);
        const silent = lost.filter(kind => !told.some(text => KINDS[kind].test(text)));
        Object.assign(row, {ok: !silent.length, ...(lost.length ? {told: lost.filter(kind => !silent.includes(kind))} : {}), ...(silent.length ? {lost: silent} : {})});
      } catch (error) { Object.assign(row, {ok: false, error: String(error?.stack || error).slice(0, 700)}); }
      if (!row.ok) report.losses.push(name + ': ' + (row.lost ? row.lost.join(', ') : row.error.split('\n')[0])); else report.checks.push(name);
    };
    const must = (passed, label) => { if (!passed) throw Error(label); };
    /** A saved note of its own, opened the way a tab holds it. */
    const saved = async (dir, mark = 'n' + count, file = path.join(dir, 'Note.nm')) => { const doc = await sample(mark); target = file; const result = await call('save', doc, true); target = null; must(result?.path, 'the note was not saved'); return {doc: {...doc, id: result.id, path: result.path, revision: result.revision}, file: result.path, want: inventory(doc)}; };
    const note = async file => inventory(await readNote(file));
    const projectNotes = async file => { const sessions = require(path.join(source, 'archive', 'nm-open-files.cjs')).projectSessions(), out = path.join(path.dirname(file), 'out-' + Date.now() + '.nm'), tree = await call('project.tree', file), found = []; const walk = items => { for (const item of items || []) { if (item.id && item.type === 'note') found.push(item); walk(item.children || item.items); } }; walk(tree.items || tree.rows || tree.tree || tree); await sessions.get(file)?.timedPack?.('debounce'); must(found.length, 'the project lists no note'); target = out; await call('project.exportNote', file, found.at(-1).id, 'out'); target = null; return {found, got: await note(out)}; };
    try {
      for (let i = 0; i < 600 && !await win.webContents.executeJavaScript('!!window.NoteMindNotes?.ready'); i++) await pause(100);

      // The note's own file
      await through('Save', async dir => { const {file, want} = await saved(dir); return {want, got: await note(file)}; });
      await through('Autosave after typing', async dir => { const {doc, file, want} = await saved(dir); await call('notes.autosave', {...doc, text: doc.text + '\nMore.\n'}); const read = await readNote(file); must(read.text.includes('More.'), 'the typing is not in the file'); return {want, got: inventory(read)}; });
      await through('Save after marking one PDF page again', async dir => {
        const {doc, file} = await saved(dir), hash = doc.meta.attachments['assets/report.pdf'].reference.sourceHash;
        const next = structuredClone(doc); next.assets['assets/pdf-ink-aaaaaaaaaaaaaaaaaaaa-3.json'] = b64(kinds.inkPage(hash, 3, .9));
        const first = await call('save', next, false), again = {...next, revision: first.revision, text: next.text + '\nLater.\n'}; await call('save', again, false); return {want: inventory(next), got: await note(file)};
      });
      await through('Save As over another note', async dir => { const {doc, want} = await saved(dir), other = path.join(dir, 'Other.nm'); await saved(dir, 'other', other); target = other; await call('save', doc, true); return {want, got: await note(other)}; });
      await through('Save of an older (version 1) note', async dir => { const doc = await sample('v1', {id: 'keep-v1'}), file = path.join(dir, 'Old.nm'); fs.writeFileSync(file, format.encode(doc)); const opened = await call('openPath', file); await call('save', {...doc, id: opened.id, path: opened.path, revision: opened.revision, text: doc.text + '\nMore.\n'}, false); return {want: inventory(doc), got: await note(file)}; });
      await through('Attaching two files with one name', async dir => {
        for (const sub of ['a', 'b']) { fs.mkdirSync(path.join(dir, sub)); fs.writeFileSync(path.join(dir, sub, 'list.txt'), 'list ' + sub); }
        const held = await win.webContents.executeJavaScript(`(async()=>{NoteMindNotes.command('newNote');await new Promise(r=>setTimeout(r,300));for(const file of ${JSON.stringify(['a', 'b'].map(sub => path.join(dir, sub, 'list.txt')))})await NoteMindAttachments.insert(await window.notemind.notes.attachPath(file));await NoteMindNotes.flush();const text=currentText();return [...text.matchAll(/\\]\\(<?(assets\\/[^)>]+)>?\\)/g)].map(match=>{const value=doc.assets[decodeURI(match[1])]??doc.assets[match[1]];return typeof value==='string'?atob(value):'?';});})()`);
        must(held.slice().sort().join() === 'list a,list b', 'the note holds ' + JSON.stringify(held)); return {want: {}, got: {}};
      });

      // Copies and moves of a file
      await through('Duplicate', async dir => { const {file, want} = await saved(dir); await call('duplicateEntry', file); return {want, got: await note(path.join(dir, 'Note copy.nm'))}; });
      await through('Rename and move', async dir => { const {file, want} = await saved(dir); fs.mkdirSync(path.join(dir, 'sub')); const renamed = await call('renameEntry', file, 'Renamed.nm'); return {want, got: await note(await call('moveEntry', renamed, path.join(dir, 'sub')))}; });
      await through('Recently Deleted and back', async dir => { const {file, want} = await saved(dir); await call('trashEntry', file); must(!fs.existsSync(file), 'the note is still there'); const item = (await call('notes.deleted')).find(entry => entry.path === file); await call('notes.restoreDeleted', item.id); return {want, got: await note(file)}; });
      await through('An earlier version', async dir => {
        const {doc, file, want} = await saved(dir), bare = {...doc, text: '# Replaced\n', assets: {}, meta: {}}, replaced = await call('save', bare, false), versions = await call('notes.versions', replaced.id);
        for (const version of versions) { const kept = await page(`const old=await notes.version(${JSON.stringify(replaced.id)},${JSON.stringify(version.id)});if(!old.text.includes('Folded part'))return null;const done=await save({...old,id:${JSON.stringify(replaced.id)},path:${JSON.stringify(file)},revision:${JSON.stringify(replaced.revision)}},false);return !!done;`); if (kept) return {want, got: await note(file)}; }
        throw Error('no version holds the note');
      });
      await through('A draft that was never saved', async dir => { const doc = await sample('draft', {id: 'keep-draft'}); await call('notes.draft', {...doc, dirty: true}); target = path.join(dir, 'Draft.nm'); const done = await page(`const draft=await notes.openDraft('keep-draft');return !!await save(draft,true);`); must(done, 'the draft was not saved'); return {want: inventory(doc), got: await note(target)}; });

      // Projects
      const project = async dir => { const file = path.join(dir, 'Project.nmpr'); await nmproject.writeNew(file); return file; };
      await through('Into a project and out of it', async dir => { const {file, want} = await saved(dir), container = await project(dir); await call('project.importPaths', container, [file], []); return {want, got: (await projectNotes(container)).got}; });
      await through('Save inside a project', async dir => {
        const {doc, file, want} = await saved(dir), container = await project(dir); await call('project.importPaths', container, [file], []); const {found} = await projectNotes(container), virtual = nmproject.notePath(container, found.at(-1).id);
        await page(`const held=await open(${JSON.stringify(virtual)});await save({...held,text:held.text+'\\nMore.\\n'},false);`); return {want, got: (await projectNotes(container)).got};
      });

      await through('A linking project converted', async dir => {
        const {file, want} = await saved(dir), linking = path.join(dir, 'Linking.nmpr'); fs.writeFileSync(linking, JSON.stringify({version: 2, folders: [], files: [path.basename(file)]}));
        const workspace = await call('workspaceOpenPath', linking); target = path.join(dir, 'Converted.nmpr'); const made = target; const copy = await call('workspaceSave', workspace); must(copy, 'the project was not saved'); await call('workspacePut', await call('workspaceOpenPath', made)); must(await nmproject.sniff(made) === 'container', 'the new project is no container'); must(!lostFrom(want, await note(file)).length, 'the linked note changed'); return {want, got: (await projectNotes(made)).got};
      });
      await through('Save Project As', async dir => { const {file, want} = await saved(dir), container = await project(dir); await call('project.importPaths', container, [file], []); const workspace = await call('workspaceOpenPath', container); target = path.join(dir, 'Second.nmpr'); const made = target; must(await call('workspaceSave', workspace), 'the project was not saved'); return {want, got: (await projectNotes(made)).got}; });

      // A password set, the note changed and copied under it, and the password removed
      await through('Password set and removed', async dir => {
        const {doc, file, want} = await saved(dir); password = {action: 'set', password: 'pw', confirm: 'pw'}; await call('protection.manage', file); must(await require(path.join(source, 'archive', 'nm-seal.cjs')).sealedId(file), 'the note has no password');
        const held = await call('openPath', file); await page(`const held=await open(${JSON.stringify(file)});await save({...held,text:held.text+'\\nMore.\\n'},false);`); must(held.id === doc.id, 'another note opened'); const copy = await call('duplicateEntry', file);
        password = {action: 'remove', current: 'pw'}; for (const item of [file, copy]) await call('protection.manage', item);
        const read = await readNote(file); must(read.text.includes('More.'), 'the edit is gone'); must(!lostFrom(want, await note(copy)).length, 'the copy lost ' + lostFrom(want, await note(copy)).join(', ')); return {want, got: inventory(read)};
      });

      // Markdown
      const markdown = async (dir, doc, name = 'Text.md') => { target = path.join(dir, name); const before = stamp(); const result = await call('save', doc, true).catch(error => ({error: String(error.message || error)})); return {file: target, before, result}; };
      for (const [name, open] of [['a saved note', saved], ['a note that was never saved', async () => { const doc = await sample('new', {id: 'keep-new-' + count}); return {doc, want: inventory(doc)}; }]]) {
        await through('Save As Markdown from ' + name, async dir => {
          const {doc, want, file: original} = await open(dir), {file, before, result} = await markdown(dir, doc); must(result && !result.error, 'refused: ' + result?.error);
          const got = await markdownInventory(file); must(!original || !lostFrom(want, await note(original)).length, 'the original note changed');
          must(got.drawnPages === '1,3', 'the marks on the PDF are drawn on pages ' + (got.drawnPages || 'none')); if (got['attached PDF']) got['attached PDF'] = want['attached PDF'];
          if (fs.existsSync(path.join(dir, 'Text.assets', want['attachment title'] + '.pdf'))) got['attachment title'] = want['attachment title'];   // the title is the name of the file
          return {want, got, before};
        });
        await through('Cancel of Save As Markdown from ' + name, async dir => { const {doc, want} = await open(dir); answer = 'cancel'; const {file, before} = await markdown(dir, doc); must(asked.length, 'nothing was asked'); must(!fs.existsSync(file) && stamp() === before, 'files were written'); return {want, got: want}; });
      }
      const exported = async dir => { const {doc} = await saved(dir), {file} = await markdown(dir, doc); fs.rmSync(path.join(dir, 'Note.nm')); must(fs.existsSync(file), 'no Markdown file'); const want = await markdownInventory(file); must(want['attached PDF'] && want['attached file'] && want['attached .json'], 'the Markdown file came without its files'); return {file, want}; };
      const same = (want, got) => { must(got.drawnPages === want.drawnPages, 'the marks on the PDF are gone'); return {want, got}; };
      await through('Save of a Markdown file with files', async dir => { const {file, want} = await exported(dir); await page(`const held=await open(${JSON.stringify(file)});await save({...held,text:held.text+'\\nMore.\\n'},false);`); return same(want, await markdownInventory(file)); });
      await through('Markdown file saved to another folder', async dir => { const {file, want} = await exported(dir); fs.mkdirSync(path.join(dir, 'sub')); target = path.join(dir, 'sub', 'Moved.md'); await page(`const held=await open(${JSON.stringify(file)});await save(held,true);`); fs.renameSync(path.join(dir, 'Text.assets'), path.join(dir, 'gone')); return same(want, await markdownInventory(target)); });
      await through('Markdown file moved, renamed and duplicated', async dir => { const {file, want} = await exported(dir); fs.mkdirSync(path.join(dir, 'sub')); const renamed = await call('renameEntry', file, 'Renamed.md'), moved = await call('moveEntry', renamed, path.join(dir, 'sub')); await call('duplicateEntry', moved); same(want, await markdownInventory(moved)); return same(want, await markdownInventory(path.join(dir, 'sub', 'Renamed copy.md'))); });
      await through('Markdown file in Recently Deleted and back', async dir => { const {file, want} = await exported(dir); await call('trashEntry', file); const item = (await call('notes.deleted')).find(entry => entry.path === file); await call('notes.restoreDeleted', item.id); return same(want, await markdownInventory(file)); });
      await through('An earlier version of a Markdown file', async dir => {
        const {file, want} = await exported(dir), before = fs.readFileSync(file, 'utf8');
        const done = await page(`const file=${JSON.stringify(file)},held=await open(file);await save({...held,text:held.text+'\\nFirst.\\n'},false);const bare=await open(file),saved=await save({...bare,text:'# Replaced\\n',assets:{},meta:{}},false);
          for(const version of await notes.versions(saved.id)){const old=await notes.version(saved.id,version.id);if(old.text.includes('First.'))return !!await save({...old,id:saved.id,path:file,revision:saved.revision},false);}return false;`);
        must(done, 'no version holds the text'); must(fs.readFileSync(file, 'utf8') === before + '\nFirst.\n', 'the text is not the one that was there'); return same(want, await markdownInventory(file));
      });
      await through('Markdown file converted to a note', async dir => { const {file, want} = await exported(dir); target = path.join(dir, 'Converted.nm'); await call('convertMarkdownToNote', file); return {want, got: await note(target)}; });
      await through('Markdown file imported as a new note', async dir => { const {file, want} = await exported(dir); picked = file; const id = await call('importMarkdown'); picked = null; must(id, 'nothing was imported'); target = path.join(dir, 'Imported.nm'); await page(`await save(await notes.openDraft(${JSON.stringify(id)}),true);`); return {want, got: await note(target)}; });
      await through('Markdown file into a project', async dir => { const {file, want} = await exported(dir), container = await project(dir); await call('project.importPaths', container, [file], []); return {want, got: (await projectNotes(container)).got}; });

      // Formats that hold text only: refused, or said beforehand
      for (const ext of ['txt', 'py']) await through('Save As .' + ext, async dir => { const {doc, file, want} = await saved(dir); target = path.join(dir, 'Plain.' + ext); const before = stamp(), result = await call('save', doc, true).catch(error => ({error: String(error)})); if (result?.error) { must(!fs.existsSync(target) && stamp() === before, 'a refused save wrote files'); return {want, got: await note(file)}; } return {want, got: {text: want.text}, before}; });
      await through('Save As .txt of a note without files', async dir => { const doc = {path: null, text: '# Plain\n\nBody plain.\n\nInside.\n', assets: {}, meta: {tags: ['kept'], pinned: true}}; target = path.join(dir, 'Plain.txt'); const before = stamp(); await call('save', doc, true); return {want: {tags: 'kept', pinned: true}, got: {}, before}; });
      report.ok = !report.losses.length;
    } catch (error) { report.ok = false; report.error = error.stack; }
    fs.writeFileSync(path.resolve('test-results', 'keep-everything-app.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ok: report.ok, error: report.error, checks: report.checks, losses: report.losses}, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
require(path.join(source, 'main', 'main.cjs'));
setTimeout(() => { console.error('Timed out'); app.exit(1); }, 600000).unref();
