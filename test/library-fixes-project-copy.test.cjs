const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs'),nmproject=require('../src/archive/nm-project.cjs');
const last=(texts,count=3)=>texts.slice(-count);
// A project with one note of three versions, and its copy made with Save Project As.
const pair=async h=>{
 const made=await h.project('Field',['one','two','three']),{project,id,doc}=made;
 const copy=await h.projectService.saveAs(project,path.join(h.notes,'Field 2'));
 return {original:project.file,copy:copy.file,id,doc,first:nmproject.notePath(project.file,id),second:nmproject.notePath(copy.file,id)};
};
const remove=async(h,file)=>{h.answers.push('Delete');return h.run('project-delete-item',file,[0],'Plan');};
// The library as 3.3.0 leaves it when the note was opened last in the copy: one record, now at the copy's path.
const takenOver=(h,{doc,second})=>h.store.transaction(index=>{index.records[doc.id].path=second;});

test('deleting a note in a project copy leaves the original note its version history',async t=>{
 const h=await library(t),p=await pair(h),before=await h.history(p.doc.id);
 const opened=await h.open(p.second);
 assert.equal(opened.text,'three');assert.notEqual(opened.id,p.doc.id);
 assert.deepEqual(last(await h.history(opened.id)),['one','two','three'],'the copy starts with the history so far');
 await h.edit(opened,'copy only');await h.close(p.second);
 assert.deepEqual(await h.history(p.doc.id),before,'an edit in the copy is not in the original history');
 assert.equal((await h.store.record(p.doc.id)).path,p.first);
 await remove(h,p.copy);
 assert.deepEqual(await h.history(opened.id),[]);
 const again=await h.open(p.first);assert.equal(again.id,p.doc.id);assert.equal(again.text,'three');
 assert.deepEqual(await h.history(again.id),before);
});

test('deleting the original note leaves the copy its version history, and the copy opens as the same record again',async t=>{
 const h=await library(t),p=await pair(h),opened=await h.open(p.second),before=await h.history(opened.id);await h.close(p.second);
 await remove(h,p.original);
 assert.equal((await h.open(p.second)).id,opened.id);assert.deepEqual(await h.history(opened.id),before);
 // Nothing inside the files changed identity: 3.3.0 finds the note by the same id in both.
 for(const file of [p.original,p.copy]){await h.nmFiles.projectSessions().get(file)?.close();}
 const {archive,catalog}=await nmproject.readContainer(p.copy);await archive.close();assert.deepEqual([...catalog.notes.keys()],[p.id]);
});

test('a library where 3.3.0 let the copy take over the record gives both sides their history',async t=>{
 const h=await library(t),p=await pair(h),before=await h.history(p.doc.id);await takenOver(h,p);
 const original=await h.open(p.first);
 assert.notEqual(original.id,p.doc.id);assert.deepEqual(await h.history(original.id),before);assert.deepEqual(await h.history(p.doc.id),before);
 await h.close(p.first);await remove(h,p.copy);
 assert.deepEqual(await h.history(original.id),before);
});

test('a record 3.3.0 moved to the copy goes back to the original when the copy or its note is deleted first',async t=>{
 for(const how of ['note','file']){
  const h=await library(t),p=await pair(h),before=await h.history(p.doc.id);await takenOver(h,p);
  if(how==='note')await remove(h,p.copy);
  else{await h.nmFiles.projectSessions().get(p.copy)?.close();await fs.unlink(p.copy);await h.store.pruneStale();}
  assert.equal((await h.store.record(p.doc.id)).path,p.first);assert.deepEqual(await h.history(p.doc.id),before);
  // The last project holding the note takes the record with it.
  await remove(h,p.original);
  assert.deepEqual(await h.history(p.doc.id),[]);await assert.rejects(h.store.record(p.doc.id),/could not be found/);
 }
});

test('saving a project note as a file of its own leaves the note in the project its history',async t=>{
 const h=await library(t),{path:virtual,doc}=await h.project('Field',['one','two']),before=await h.history(doc.id);
 h.dialog.picked=path.join(h.notes,'Alone.nm');const alone=await h.save({...await h.open(virtual),text:'alone'},true);
 assert.notEqual(alone.id,doc.id);assert.deepEqual(last(await h.history(alone.id)),['one','two','alone']);
 assert.equal((await h.store.record(doc.id)).path,virtual);assert.deepEqual(await h.history(doc.id),before);
});

test('a record is kept while the other project cannot be read, and never goes to one protected since',async t=>{
 for(const [code,kept] of [['EBUSY',true],['SEAL_LOCKED',false],['ENOENT',false]]){
  const h=await library(t),p=await pair(h);await takenOver(h,p);
  h.store.knownProjects.notes=async()=>{throw Object.assign(Error('not now'),{code});};
  await remove(h,p.copy);
  assert.equal((await h.store.readIndex()).records[p.doc.id]?.path,kept?p.first:undefined,code);assert.equal((await h.history(p.doc.id)).length>0,kept,code);
 }
});

test('a protected project saved over its earlier copy without a password leaves nothing of that copy readable',async t=>{
 const seal=require('../src/archive/nm-seal.cjs'),h=await library(t),p=await pair(h),word='Blorptitle';t.after(()=>seal.forgetAll());
 const inCopy=await h.open(p.second);await h.edit(inCopy,word+' in the copy');await h.close(p.second);
 const holding=async()=>{
  const found=[];
  for(const entry of await fs.readdir(path.join(h.root,'data'),{recursive:true,withFileTypes:true}))if(entry.isFile()){
   const file=path.join(entry.parentPath,entry.name);if((await fs.readFile(file)).includes(word))found.push(path.relative(h.root,file));
  }
  return found;
 };
 assert.notDeepEqual(await holding(),[],'the copy without a password is in the library');
 await h.nmFiles.projectSessions().get(p.original)?.close();
 await seal.rewrite(p.original,await seal.create('password',{kdf:{logN:10,r:8,p:1}}));await h.store.seal(p.original);
 const project=await h.projectService.open(p.original);await h.projectService.saveAs({...project,file:p.original},p.copy);
 assert.ok(await seal.sealedId(p.copy),'the copy is protected now');
 const record=(await h.store.readIndex()).records[inCopy.id];
 assert.deepEqual([record.sealed,record.text,record.versions],[true,'',undefined]);assert.deepEqual(await holding(),[]);
});
