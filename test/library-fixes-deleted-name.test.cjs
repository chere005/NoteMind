const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs');
const trash=async(h,file)=>assert.equal((await h.run('trash-entry',file)).missing,false);

test('the name of a trashed note can be used again, and the trashed note can still be restored',async t=>{
 const h=await library(t),file=path.join(h.notes,'Shopping.nm');
 const first=await h.note(file,'milk');await h.close(file);await trash(h,file);
 let second=await h.note(file,'bread');
 assert.notEqual(second.id,first.id);assert.equal(second.path,file);
 second=await h.edit(second,'bread and butter',{automatic:true});await h.close(file);
 assert.equal(await h.text(file),'bread and butter');
 const reopened=await h.open(file);assert.equal(reopened.id,second.id);await h.close(file);
 const [item]=await h.store.deleted();assert.equal(item.path,file);
 await assert.rejects(h.store.restoreDeleted(item.id),/already exists/);
 const elsewhere=path.join(h.notes,'Shopping old.nm');await h.store.restoreDeleted(item.id,elsewhere);
 const old=await h.open(elsewhere);assert.equal(old.id,first.id);assert.equal(old.text,'milk');assert.deepEqual(await h.history(first.id),['milk']);
 assert.deepEqual(await h.history(second.id),['bread','bread and butter']);assert.equal((await h.store.record(second.id)).path,file);
});

test('a new note can take a trashed name twice over, and clearing the entries leaves the note in use alone',async t=>{
 const h=await library(t),file=path.join(h.notes,'Untitled.nm'),ids=[];
 for(const text of ['one','two','three']){const doc=await h.note(file,text);ids.push(doc.id);await h.close(file);if(text!=='three')await trash(h,file);}
 assert.equal(new Set(ids).size,3);assert.equal((await h.store.deleted()).length,2);
 await h.store.clearDeleted();
 assert.equal((await h.open(file)).text,'three');assert.deepEqual(await h.history(ids[2]),['three']);
});

test('a note put back from the Recycle Bin opens with its record, its history and what was typed but never saved',async t=>{
 const h=await library(t),file=path.join(h.notes,'Shopping.nm');
 let doc=await h.note(file,'milk');doc=await h.edit(doc,'milk, eggs');await h.close(file);
 await h.store.draft({...doc,text:'milk, eggs, never saved',dirty:true});
 await trash(h,file);await assert.rejects(h.open(file));
 await h.shell.putBack();
 const back=await h.open(file);assert.equal(back.id,doc.id);assert.equal(back.text,'milk, eggs');
 assert.deepEqual(await h.history(doc.id),['milk','milk, eggs','milk, eggs, never saved']);
 await h.edit(back,'milk, eggs, tea',{automatic:true});await h.close(file);assert.equal(await h.text(file),'milk, eggs, tea');
 // Its entry stays until the user clears it, which no longer touches the note in use.
 assert.equal((await h.store.deleted()).length,1);await h.store.clearDeleted();
 assert.equal((await h.open(file)).text,'milk, eggs, tea');assert.equal((await h.history(doc.id)).length,4);
});

test('a folder put back from the Recycle Bin opens its notes and the notes of its project, and a Markdown note is known by its text',async t=>{
 const h=await library(t),folder=path.join(h.notes,'School');await fs.mkdir(folder);
 const plain=await h.note(path.join(folder,'Plain.nm'),'plain'),{path:virtual,doc:inProject}=await h.project(path.join('School','Term'),['term']);await h.close(plain.path);
 const markdown=path.join(folder,'List.md');await fs.writeFile(markdown,'# List\n');const listed=await h.open(markdown);
 const before=await h.history(inProject.id);
 await trash(h,folder);await h.shell.putBack();
 assert.equal((await h.open(plain.path)).id,plain.id);
 assert.equal((await h.open(markdown)).id,listed.id);
 const opened=await h.open(virtual);assert.equal(opened.id,inProject.id);assert.equal(opened.text,'term');assert.deepEqual(await h.history(inProject.id),before);
});

test('another file at the path of a trashed note opens as itself',async t=>{
 const h=await library(t),file=path.join(h.notes,'Plan.nm'),other=path.join(h.root,'Other.nm');
 const first=await h.note(file,'mine');await h.close(file);const second=await h.note(other,'theirs');await h.close(other);
 await trash(h,file);await fs.copyFile(other,file);await fs.unlink(other);
 const opened=await h.open(file);assert.equal(opened.text,'theirs');assert.notEqual(opened.id,first.id);
 const [item]=await h.store.deleted();await h.store.restoreDeleted(item.id,path.join(h.notes,'Plan mine.nm'));
 assert.deepEqual(await h.history(first.id),['mine']);assert.deepEqual(await h.history(opened.id),['theirs']);assert.equal(opened.id,second.id);
});
