// The name of a password protected note or project is free again (deleted, renamed, an undone duplicate, deleted by another program) and
// something else is saved under it: that does not get the old password. Runs the app's own save, trash, rename and undo code.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm');
const {library,cut}=require('./library-fixes-main.cjs');
const seal=require('../src/archive/nm-seal.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),nmproject=require('../src/archive/nm-project.cjs'),working=require('../src/archive/nm-working.cjs');
const kdf={logN:10,r:8,p:1};
// A protected note whose password was given in this session.
async function diary(t){
 const h=await library(t),file=path.join(h.notes,'Diary.nm');t.after(()=>seal.forgetAll());
 await h.note(file,'secret');await h.close(file);const salt=await seal.create('old password',{kdf});await seal.rewrite(file,salt);await h.store.seal(file);
 const doc=await h.open(file);await h.close(file);assert.equal(await seal.sealedId(file),salt);return {h,file,salt,doc};
}
for(const [how,free] of [
 ['moved to Recently Deleted',async({h,file})=>{await h.run('trash-entry',file);return file;}],
 ['renamed',async({h,file})=>{await h.run('rename-entry',file,'Diary 2025.nm');return file;}],
 ['an undone duplicate',async({h,file})=>{const copy=await h.run('duplicate-entry',file);await h.run('file-history','undo');return copy;}],
 ['deleted by another program',async({file})=>{await fs.rm(file);return file;}],
])test('a new note under the name of a protected one ('+how+') is an ordinary note',async t=>{
 const d=await diary(t),{h}=d,file=await free(d);assert.equal(await h.exists(file),false);
 const made=await h.note(file,'an ordinary note');await h.edit(made,'an ordinary note, changed');await h.close(file);
 assert.equal(await seal.sealedId(file),null);assert.deepEqual(await h.history(made.id),['an ordinary note','an ordinary note, changed']);assert.notEqual((await h.store.record(made.id)).sealed,true);
 seal.forgetAll();assert.equal((await h.open(file)).text,'an ordinary note, changed','it opens without a password');
});
test('a trashed protected note comes back with its password after its name was used',async t=>{
 const {h,file,salt}=await diary(t);await h.run('trash-entry',file);await h.note(file,'an ordinary note');await h.close(file);
 const [item]=await h.store.deleted(),target=path.join(h.notes,'Back.nm');await h.store.restoreDeleted(item.id,target);
 assert.equal(await seal.sealedId(target),salt);assert.equal(await seal.adopt(target),'unlocked');assert.equal((await h.open(target)).text,'secret');
});
test('text still open from a protected note keeps its password when its file is gone',async t=>{
 for(const detached of [false,true]){
  const {h,file,salt,doc}=await diary(t);await fs.rm(file);h.dialog.picked=file;assert.equal(doc.sealed,true);
  await h.save({...doc,text:'secret, changed',...(detached?{path:null,revision:undefined}:{})},true);await h.close(file);
  assert.equal(await seal.sealedId(file),salt);
 }
});
test('replacing a protected note that is there still keeps its password',async t=>{
 const {h,file,salt}=await diary(t);await h.note(file,'an ordinary note');await h.close(file);assert.equal(await seal.sealedId(file),salt);
});
test('a new project, a converted Markdown file and a rescued working copy do not get it either',async t=>{
 const {h,file,salt}=await diary(t),freed=name=>{const at=path.join(h.notes,name);seal.cover(at,salt);return at;};
 const project=await h.projectService.create(freed('Team.nmpr'));assert.equal(await seal.sealedId(project.file),null);assert.equal(await nmproject.sniff(project.file),'container');
 // Convert to NoteMind Note, taken out of main.cjs.
 const main=require.resolve('../src/main/main.cjs'),handlers={},source=await fs.readFile(main,'utf8'),markdown=path.join(h.notes,'Plan.md'),target=freed('Plan.nm');await fs.writeFile(markdown,'# Plan\n');
 vm.runInNewContext(cut(source,"ipcMain.handle('convert-markdown'","ipcMain.handle('dirty'"),{path,Error,win:null,physicalPath:value=>value,ipcMain:{handle:(name,run)=>{handlers[name]=run;}},fileOperationRequests:{run:job=>job()},dialog:{showSaveDialog:async()=>({canceled:false,filePath:target})},require:require('node:module').createRequire(main)});
 assert.equal(await handlers['convert-markdown'](null,markdown),target);assert.equal(await seal.sealedId(target),null);assert.match((await nmdoc.read(target)).text,/Plan/);
 // A changed file's own text saved as another one.
 const {exportWorkingCopy}=require('../src/archive/nm-session.cjs'),plain=path.join(h.notes,'Plain.nm');await h.note(plain,'an ordinary note');const session=h.nmFiles.sessions().get(plain);
 const saved=await exportWorkingCopy({folder:session.folder,state:working.readState(session.folder),target:freed('Rescued.nm')});
 assert.equal(await seal.sealedId(saved),null);assert.equal(await seal.sealedId(file),salt,'the protected note itself is as it was');
});
