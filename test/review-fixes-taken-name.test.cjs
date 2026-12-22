// A note takes a name another file had: files renamed or deleted in Explorer or Finder leave their record at the old path until the next
// clean-up, and its version history was shown as the new note's. Runs the app's own save, rename and move code.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs');
const last=(texts,count)=>texts.slice(-count);
// Plan.nm with two versions, then renamed outside NoteMind.
async function plan(t,name='Plan.nm'){
 const h=await library(t);let doc=await h.note(name,'first plan');doc=await h.edit(doc,'first plan, more');await h.close(doc.path);
 const away=path.join(h.notes,'Plan old.nm');await fs.rename(doc.path,away);return {h,file:doc.path,away,doc};
}
const draft=async(h,name='Draft.nm')=>{let doc=await h.note(name,'other');doc=await h.edit(doc,'other, more');await h.close(doc.path);return doc;};
test('a note renamed or moved to a name that is free again shows its own history only',async t=>{
 for(const how of ['rename','move','folder']){
  const {h,file}=await plan(t,how==='rename'?'Plan.nm':'Work/Plan.nm');let at;const doc=await draft(h,how==='rename'?'Draft.nm':how==='move'?'Plan.nm':'New/Plan.nm');
  if(how==='rename')at=await h.run('rename-entry',doc.path,'Plan.nm');
  else if(how==='move')at=await h.run('move-entry',doc.path,path.dirname(file));
  else{await fs.rmdir(path.dirname(file));at=path.join(await h.run('rename-entry',path.dirname(doc.path),'Work'),'Plan.nm');}
  assert.equal(at,file);const opened=await h.open(at);
  assert.equal(opened.id,doc.id);assert.deepEqual(await h.history(opened.id),['other','other, more'],how);
  const saved=await h.edit(opened,'other, last');assert.equal(saved.id,doc.id);assert.deepEqual(await h.history(doc.id),['other','other, more','other, last']);
 }
});
test('a new note saved under a name that is free again starts with no history',async t=>{
 const {h,file,doc}=await plan(t),made=await h.note(file,'brand new');
 assert.notEqual(made.id,doc.id);assert.deepEqual(await h.history(made.id),['brand new']);
});
test('Save As to a name that is free again leaves the other history out',async t=>{
 const {h,file,doc}=await plan(t),other=await h.open((await draft(h)).path);h.dialog.picked=file;
 const saved=await h.save({...other,text:'other, elsewhere'},true);assert.equal(saved.path,file);assert.notEqual(saved.id,doc.id);
 assert.ok((await h.history(saved.id)).every(text=>text.startsWith('other')));
});
test('a note keeps its history when only the case of its name changes, and when it is saved again after its file was deleted',async t=>{
 const h=await library(t),doc=await draft(h);const at=await h.run('rename-entry',doc.path,'DRAFT.nm');
 assert.equal((await h.open(at)).id,doc.id);assert.deepEqual(await h.history(doc.id),['other','other, more']);
 const open=await h.open(at);await h.close(at);await fs.rm(at);h.dialog.picked=at;
 const again=await h.save({...open,text:'other, again'},true);assert.deepEqual(last(await h.history(again.id),3),['other','other, more','other, again']);
});
