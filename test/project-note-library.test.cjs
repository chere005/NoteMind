const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {NotesStore}=require('../src/main/notes-store.cjs'),nmproject=require('../src/archive/nm-project.cjs');

// A project note's library record is addressed by its virtual path (<project>.nmpr/notes/<id>.nm). It lives as long as its project file
// does, keeps its version history, and is never listed by a path-based or cross-project query.
const ID='5b1f0d3a-7c2e-4a55-9c1d-0123456789ab';
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-project-note-library-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const project=path.join(root,'Field project.nmpr'),virtual=nmproject.notePath(project,ID),store=new NotesStore(path.join(root,'library'),path.join(root,'recovery'));
 await fs.writeFile(project,'x');
 const doc=await store.register({path:virtual,text:'# Field note\n\nbody',assets:{},title:'Field note'});
 await store.version({...doc,path:virtual,text:'# Field note\n\nbody v1'},'Saved');
 await store.version({...doc,path:virtual,text:'# Field note\n\nbody v2'},'Saved');
 return {root,project,virtual,store,doc};
}

test('a project note record survives pruning while its project file exists, with its versions',async t=>{
 const {store,doc,virtual}=await fixture(t);
 assert.deepEqual(await store.pruneStale(),[]);
 assert.deepEqual(await store.pruneStale({only:virtual}),[]);
 const versions=await store.versions(doc.id);
 assert.ok(versions.length>=2,'versions kept: '+versions.length);
 assert.equal((await store.record(doc.id)).path,virtual);
});

test('a project note record is dropped, with its versions, when its project file is gone',async t=>{
 const {store,doc,project}=await fixture(t);
 const versions=await store.versions(doc.id);
 await fs.rm(project);
 const removed=await store.pruneStale();
 assert.equal(removed.length,1);
 assert.deepEqual(await store.versions(doc.id),[]);
 for(const version of versions)await assert.rejects(fs.stat(path.join(store.root,'versions',version.id+'.wm')));
});

test('project note records are left out of the library list unless asked for by exact path or projectNotes',async t=>{
 const {store,virtual,project,root}=await fixture(t);
 const plain=await store.register({path:path.join(root,'Plain.nm'),text:'# Plain',assets:{}});
 assert.deepEqual((await store.list({})).map(r=>r.id),[plain.id]);
 assert.deepEqual((await store.list({paths:[root]})).map(r=>r.id),[plain.id]);
 assert.deepEqual((await store.list({paths:[project]})).map(r=>r.id),[]);
 assert.equal((await store.list({paths:[virtual]})).length,1);
 assert.equal((await store.list({projectNotes:true})).length,2);
});

test('dropPaths removes a deleted project note record and its versions',async t=>{
 const {store,doc,virtual}=await fixture(t);
 const removed=await store.dropPaths([virtual]);
 assert.equal(removed.length,1);
 assert.deepEqual(await store.versions(doc.id),[]);
 assert.deepEqual(await store.dropPaths([virtual]),[]);
});

test('a window keeps to its own project when a copy of it was used last, and follows the record when the project has moved',async t=>{
 const {root,project,virtual,store,doc}=await fixture(t);
 await store.draft({...doc,path:virtual,text:'# Field note\n\nmine',dirty:false});await store.session({tabs:[{id:doc.id,path:virtual,visual:true}],active:doc.id});
 // Save Project As or Finder: the notes in the copy have the same ids. Its window has a folder of its own beside the shared library.
 const copy=path.join(root,'Field project backup.nmpr');await fs.copyFile(project,copy);
 await new NotesStore(store.root,path.join(root,'recovery of the copy')).draft({...doc,path:nmproject.notePath(copy,ID),text:'# Field note\n\nthe copy',dirty:false});
 assert.deepEqual([(await store.loadDraft(doc.id)).path,(await store.recover()).tabs[0].path],[virtual,virtual]);
 // The copy's note has an entry of its own in the library, so what happens to one leaves the other alone.
 assert.deepEqual((await store.list({projectNotes:true})).map(r=>r.path).filter(Boolean).filter(file=>nmproject.parseNotePath(file)).sort(),[virtual,nmproject.notePath(copy,ID)].sort());
 const moved=path.join(root,'Moved project.nmpr');await store.rename(project,moved,{move:()=>fs.rename(project,moved)});
 assert.equal((await store.loadDraft(doc.id)).path,nmproject.notePath(moved,ID));
});
