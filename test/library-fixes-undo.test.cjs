const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs');
const undo=h=>h.run('file-history','undo'),redo=h=>h.run('file-history','redo');

test('a section that got a note after it was made does not block undoing the deletion before it',async t=>{
 const h=await library(t),file=path.join(h.notes,'Plan.nm'),section=path.join(h.notes,'Ideas');
 await h.note(file,'plan');await h.close(file);await h.run('trash-entry',file);
 await h.run('create-folder',h.notes,'Ideas');await h.note(path.join(section,'First.nm'),'idea');await h.close(path.join(section,'First.nm'));
 const said=await undo(h).catch(error=>error.message);assert.equal(h.fileActions.status().undo,'New Section');
 const result=await undo(h);assert.equal(said,'Could not undo "New Section": "Ideas" is not empty. Undo again to skip it.');assert.equal(result.label,'Move to Trash');assert.equal(result.restored,file);
 assert.equal((await h.open(file)).text,'plan');assert.equal(await h.text(path.join(section,'First.nm')),'idea');
 assert.equal(await undo(h),null);
 assert.equal((await redo(h)).label,'Move to Trash');assert.equal(await redo(h),null);assert.equal(await h.exists(section),true);
});

test('a refused undo works on the next try once its obstacle is gone',async t=>{
 const h=await library(t),section=path.join(h.notes,'Ideas');
 await h.run('create-folder',h.notes,'Ideas');await fs.writeFile(path.join(section,'x.txt'),'x');
 await assert.rejects(undo(h),/is not empty/);await fs.unlink(path.join(section,'x.txt'));
 assert.equal((await undo(h)).label,'New Section');assert.equal(await h.exists(section),false);
 await fs.mkdir(section);await assert.rejects(redo(h),/^Error: Could not redo "New Section": "Ideas" already exists\. Redo again to skip it\.$/);
 assert.equal(await redo(h),null);assert.deepEqual(h.fileActions.status(),{undo:null,redo:null});
});

test('a renamed note deleted outside NoteMind does not block the actions before it, also while it is open with unsaved changes',async t=>{
 for(const open of [false,true]){
  const h=await library(t),first=path.join(h.notes,'A.nm'),second=path.join(h.notes,'B.nm');
  await h.note(first,'a');await h.close(first);let doc=await h.note(second,'b');await h.close(second);
  await h.run('rename-entry',first,'A2.nm');const target=await h.run('rename-entry',second,'B2.nm');
  if(open)await h.edit({...await h.open(target)},'typed',{automatic:true});
  await fs.unlink(target);
  await assert.rejects(undo(h),/Could not undo "Move \/ Rename": "B2\.nm" is no longer there\. Undo again to skip it\./);
  assert.equal((await undo(h)).change.to,first);assert.equal((await h.open(first)).text,'a');
  if(open)assert.ok(h.nmFiles.sessions().get(target),'the working copy with the unsaved typing is kept');
 }
});

test('each step that cannot be undone is said once, and a new action asks again',async t=>{
 const h=await library(t);
 for(const name of ['One','Two']){await h.run('create-folder',h.notes,name);await fs.writeFile(path.join(h.notes,name,'x.txt'),'x');}
 await assert.rejects(undo(h),/"Two" is not empty/);
 await h.run('create-folder',h.notes,'Three');assert.equal((await undo(h)).label,'New Section');
 await assert.rejects(undo(h),/"Two" is not empty/);await assert.rejects(undo(h),/"One" is not empty/);assert.equal(await undo(h),null);
});

test('a section left out of the history stays listed when earlier project changes are undone and redone',async t=>{
 const h=await library(t),section=path.join(h.notes,'Ideas'),before={folders:[],files:[],excluded:[]},after={folders:[h.notes],files:[],excluded:[]};
 await h.fileActions.project('Add Folder',before,after);await h.fileActions.create(section,after);
 await fs.writeFile(path.join(section,'x.txt'),'x');
 await assert.rejects(undo(h),/is not empty/);
 assert.deepEqual((await undo(h)).project.folders,[section]);assert.deepEqual((await redo(h)).project.folders,[h.notes,section]);
 assert.deepEqual(after.folders,[h.notes]);
});
