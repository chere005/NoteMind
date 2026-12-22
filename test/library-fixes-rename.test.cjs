const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library,cut}=require('./library-fixes-main.cjs'),{keyPath,physicalPath}=require('../src/main/path-key.cjs');
// The page moves an open tab along when its path is the renamed one (renderer.js, notemind-path-renamed).
const follow=(doc,from,to)=>doc.path.toLowerCase()===from.toLowerCase()?{...doc,path:to}:doc;

for(const name of ['L','a folder link with a much longer name than the folder'])test('a note renamed through a folder link ('+name.length+' characters) keeps its record, its history and the text typed afterwards',async t=>{
 const h=await library(t),link=path.join(h.root,name);
 let doc=await h.note('Budget.nm','first');doc=await h.edit(doc,'second');const {id}=doc;await h.close(doc.path);
 await fs.symlink(h.notes,link,'junction');
 // Add Folder: the sidebar lists the folder by the path its notes are opened and recorded under.
 h.dialog.picked=link;const row=path.join(await h.run('choose-folder'),'Budget.nm');
 doc=await h.open(row);
 const target=await h.run('rename-entry',row,'Budget 2027.nm');
 doc=await h.edit(follow(doc,row,target),'typed after the rename',{automatic:true});await h.close(doc.path);
 assert.equal(doc.fileMissing,false);
 assert.equal(await h.text(path.join(h.notes,'Budget 2027.nm')),'typed after the rename');
 assert.deepEqual(await h.store.pruneStale(),[]);
 assert.deepEqual(await h.history(id),['first','second','typed after the rename']);
});

test('the library follows a rename whose folder is spelled through a link',async t=>{
 const h=await library(t),link=path.join(h.root,'L'),file=path.join(h.notes,'Budget.nm'),inside=path.join(h.notes,'Trips','Plan.nm');
 const first=await h.note(file,'one'),second=await h.note(inside,'two');await h.close(file);await h.close(inside);
 await fs.symlink(h.notes,link,'junction');
 await fs.rename(file,path.join(h.notes,'Budget 2027.nm'));await h.store.rename(path.join(link,'Budget.nm'),path.join(link,'Budget 2027.nm'));
 await fs.rename(path.join(h.notes,'Trips'),path.join(h.notes,'Journeys'));await h.store.rename(path.join(link,'Trips'),path.join(link,'Journeys'));
 assert.equal((await h.store.record(first.id)).path,path.join(h.notes,'Budget 2027.nm'));
 assert.equal((await h.store.record(second.id)).path,path.join(h.notes,'Journeys','Plan.nm'));
 assert.deepEqual(await h.store.pruneStale(),[]);
 assert.equal((await h.store.versions(second.id)).length,1);
 assert.equal(keyPath((await h.store.record(first.id)).path),keyPath(path.join(link,'Budget 2027.nm')));
});

test('Add Files lists a file picked through a folder link by the path it is opened under',async t=>{
 const h=await library(t),link=path.join(h.root,'L'),source=await fs.readFile(require.resolve('../src/main/features.cjs'),'utf8'),picked=path.join(link,'Budget.nm');
 await fs.writeFile(path.join(h.notes,'Budget.nm'),'x');await fs.symlink(h.notes,link,'junction');
 let choose;require('node:vm').runInNewContext(cut(source,"ipcMain.handle('choose-files',"," ipcMain.handle('workspace-seed'"),{ipcMain:{handle:(_,run)=>{choose=run;}},dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[picked]})},win:()=>null,require:name=>{assert.equal(name,'./path-key.cjs');return {physicalPath};}});
 assert.deepEqual([...await choose()],[path.join(h.notes,'Budget.nm')]);
});
test('the pictures of a Markdown file stay with it when it is renamed after a rename that only changed upper and lower case',async t=>{
 const h=await library(t),pictures=path.join(h.notes,'Mark.assets'),read=async file=>{const text=await fs.readFile(file,'utf8'),url=/\]\(([^)]+)\)/.exec(text)[1];return fs.readFile(path.join(path.dirname(file),decodeURIComponent(url)),'utf8');};
 await fs.mkdir(pictures);await fs.writeFile(path.join(pictures,'m.png'),'the picture');await fs.writeFile(path.join(h.notes,'Mark.md'),'# Mark\n\n![M](Mark.assets/m.png)\n');
 const upper=await h.run('rename-entry',path.join(h.notes,'Mark.md'),'MARK.md');assert.equal(await read(upper),'the picture');
 const next=await h.run('rename-entry',upper,'Next.md');assert.equal(await read(next),'the picture');
 await h.run('file-history','undo');assert.equal(await read(upper),'the picture');await h.run('file-history','redo');assert.equal(await read(next),'the picture');
 const copy=await h.run('duplicate-entry',next);assert.equal(await read(copy),'the picture');
});
test('the pictures of a Markdown file stay with it when it is renamed and its links begin with ./',async t=>{
 const h=await library(t),pictures=path.join(h.notes,'Mark.assets');await fs.mkdir(pictures);await fs.writeFile(path.join(pictures,'m.png'),'the picture');
 await fs.writeFile(path.join(h.notes,'Mark.md'),'![M](./Mark.assets/m.png) ![O](./Mark.assets2/m.png) ![U](../Mark.assets/m.png)\n');
 const next=await h.run('rename-entry',path.join(h.notes,'Mark.md'),'My Next.md');
 assert.equal(await fs.readFile(next,'utf8'),'![M](./My%20Next.assets/m.png) ![O](./Mark.assets2/m.png) ![U](../Mark.assets/m.png)\n');
 assert.equal(await fs.readFile(path.join(h.notes,'My Next.assets','m.png'),'utf8'),'the picture');
});
