const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs');
const deleted=async h=>(await h.store.deleted()).map(item=>path.basename(item.path));

test('Duplicate passes by the name of an edited copy in Recently Deleted, which stays there with its versions',async t=>{
 const h=await library(t),report=await h.note('Report.nm','the original');await h.close(report.path);
 const copy=await h.run('duplicate-entry',report.path);assert.equal(path.basename(copy),'Report copy.nm');
 let mine=await h.open(copy);mine=await h.edit(mine,'an afternoon of my own work');await h.close(copy);
 await h.run('trash-entry',copy);
 const again=await h.run('duplicate-entry',report.path);
 assert.equal(path.basename(again),'Report copy 2.nm');assert.equal(await h.text(again),'the original');
 assert.deepEqual(await deleted(h),['Report copy.nm']);assert.equal((await h.history(mine.id)).at(-1),'an afternoon of my own work');
 const [item]=await h.store.deleted();await h.store.restoreDeleted(item.id);assert.equal(await h.text(copy),'an afternoon of my own work');
 // With nothing deleted under it the first free name is taken as before.
 assert.equal(path.basename(await h.run('duplicate-entry',report.path)),'Report copy 3.nm');
});

test('a Notepad copied in from another project passes by the name of a different note in Recently Deleted',async t=>{
 const h=await library(t),mine=await h.note('Meeting.nm','my own meeting');await h.close(mine.path);
 const other=await h.note(path.join(h.root,'elsewhere','Meeting.nm'),'the meeting of another project');await h.close(other.path);
 await h.run('trash-entry',mine.path);
 const target=await h.fileActions.copyNotepad(other.path,h.notes,null);
 assert.equal(path.basename(target),'Meeting (2).nm');assert.equal(await h.text(target),'the meeting of another project');
 assert.deepEqual(await deleted(h),['Meeting.nm']);assert.deepEqual(await h.history(mine.id),['my own meeting']);
 const [item]=await h.store.deleted();await h.store.restoreDeleted(item.id);assert.equal(await h.text(mine.path),'my own meeting');
});
