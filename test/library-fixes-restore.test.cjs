const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs'),nmproject=require('../src/archive/nm-project.cjs');
const trash=async(h,file)=>{assert.equal((await h.run('trash-entry',file)).missing,false);return (await h.store.deleted()).at(-1);};
// A folder holding a plain note and a project whose note has been opened and edited.
const school=async h=>{
 const folder=path.join(h.notes,'School');await fs.mkdir(folder);
 const plain=await h.note(path.join(folder,'Plain.nm'),'plain');await h.close(plain.path);
 const made=await h.project(path.join('School','Term'),['one','two']);
 return {folder,plain,virtual:made.path,noteId:made.id,doc:made.doc,project:made.project.file,history:await h.history(made.doc.id)};
};

test('a trashed folder with a project comes back whole, in place and elsewhere',async t=>{
 for(const elsewhere of [null,'School again']){
  const h=await library(t),s=await school(h),item=await trash(h,s.folder),target=elsewhere?path.join(h.notes,elsewhere):s.folder;
  assert.equal(await h.store.restoreDeleted(item.id,elsewhere?target:undefined),target);
  assert.deepEqual(await h.store.deleted(),[]);
  const plain=await h.open(path.join(target,'Plain.nm'));assert.equal(plain.id,s.plain.id);await h.edit(plain,'plain, edited');
  const virtual=nmproject.notePath(path.join(target,'Term.nmpr'),s.noteId),note=await h.open(virtual);
  assert.equal(note.id,s.doc.id);assert.equal(note.text,'two');assert.deepEqual(await h.history(note.id),s.history);
  await h.edit(note,'three');assert.equal((await h.history(note.id)).at(-1),'three');
 }
});

test('Undo of deleting a folder with a project brings it back, and the undo before it still works',async t=>{
 const h=await library(t),s=await school(h),renamed=await h.run('rename-entry',s.plain.path,'Simple.nm');
 await trash(h,s.folder);
 assert.equal((await h.run('file-history','undo')).restored,s.folder);assert.deepEqual(await h.store.deleted(),[]);
 assert.equal((await h.open(s.virtual)).text,'two');
 await h.run('file-history','undo');
 assert.equal(await h.exists(renamed),false);assert.equal((await h.open(s.plain.path)).id,s.plain.id);
});

test('a trashed project comes back with its notes',async t=>{
 const h=await library(t),s=await school(h),item=await trash(h,s.project);
 await h.store.restoreDeleted(item.id);
 const note=await h.open(s.virtual);assert.equal(note.id,s.doc.id);assert.deepEqual(await h.history(note.id),s.history);
});

test('a note is restored after its folder was renamed, in place and elsewhere',async t=>{
 for(const elsewhere of [false,true])for(const legacy of [false,true]){
  const h=await library(t),folder=path.join(h.notes,'Trip'),file=path.join(folder,'Plan.nm');await fs.mkdir(folder);
  let doc=await h.note(file,'pack');doc=await h.edit(doc,'pack, go');await h.close(file);
  const item=await trash(h,file);await h.run('rename-entry',folder,'Trip 2026');
  // 3.3.0 took the deleted note's record along to the renamed folder.
  if(legacy)await h.store.transaction(index=>{index.records[doc.id].path=path.join(h.notes,'Trip 2026','Plan.nm');});
  const target=elsewhere?path.join(h.root,'Somewhere','Plan 2.nm'):file;
  await h.store.restoreDeleted(item.id,elsewhere?target:undefined);
  assert.deepEqual(await h.store.deleted(),[]);assert.equal((await h.store.record(doc.id)).path,target);
  assert.deepEqual(await h.store.pruneStale(),[]);
  const back=await h.open(target);assert.equal(back.id,doc.id);assert.equal(back.text,'pack, go');assert.deepEqual(await h.history(doc.id),['pack','pack, go']);
 }
});

test('a folder whose records 3.3.0 moved to a renamed parent is restored with each note at its file',async t=>{
 const h=await library(t),s=await school(h),item=await trash(h,s.folder),wrong=file=>path.join(h.root,'Papers',path.relative(h.notes,file));
 await h.store.transaction(index=>{for(const [id,file] of [[s.plain.id,s.plain.path],[s.doc.id,s.virtual]])index.records[id].path=wrong(file);});
 await h.store.restoreDeleted(item.id);
 assert.equal((await h.store.record(s.plain.id)).path,s.plain.path);assert.equal((await h.store.record(s.doc.id)).path,s.virtual);
 assert.equal((await h.open(s.virtual)).id,s.doc.id);
});

test('a note trashed with unsaved typing opens with it after a restore, without a question, and saves',async t=>{
 const h=await library(t),file=path.join(h.notes,'Diary.nm');
 const doc=await h.note(file,'monday');await h.close(file);
 // The page keeps what was typed in the recovery draft before it asks for the deletion.
 await h.store.draft({...doc,text:'monday, tuesday',dirty:true});
 const item=await trash(h,file);await new Promise(resolve=>setTimeout(resolve,20));await h.store.restoreDeleted(item.id);
 const back=await h.open(file);
 assert.deepEqual(h.dialogs.map(options=>options.message),[]);
 assert.equal(back.text,'monday, tuesday');assert.equal(back.dirty,true);
 const saved=await h.save(back,false,true);assert.equal(saved.id,doc.id);await h.close(file);assert.equal(await h.text(file),'monday, tuesday');
});

test('undoing the newer of two deletions with one name keeps the older one in Recently Deleted',async t=>{
 const h=await library(t),file=path.join(h.notes,'List.nm');
 await h.note(file,'older');await h.close(file);const older=await trash(h,file);
 await h.note(file,'newer');await h.close(file);await trash(h,file);
 assert.equal((await h.run('file-history','undo')).restored,file);
 assert.deepEqual((await h.store.deleted()).map(item=>item.id),[older.id]);assert.equal((await h.open(file)).text,'newer');
 const other=path.join(h.notes,'List older.nm');await h.store.restoreDeleted(older.id,other);assert.equal((await h.open(other)).text,'older');
});
