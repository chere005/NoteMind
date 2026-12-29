const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
require('./helpers/plain-rename.cjs');
const {library}=require('./library-fixes-main.cjs'),nmproject=require('../src/archive/nm-project.cjs');

test('renaming a project keeps the version history of its notes through the next clean-up',async t=>{
 const h=await library(t),{project,id,doc}=await h.project('Field',['one','two','three']);
 const before=await h.history(doc.id);assert.deepEqual(before.slice(-3),['one','two','three']);
 const next=await h.projectService.rename(project,'Survey');
 assert.deepEqual(next.renameWarnings,undefined);
 assert.deepEqual(await h.store.pruneStale(),[]);
 assert.deepEqual(await h.history(doc.id),before);
 const moved=nmproject.notePath(path.join(h.notes,'Survey.nmpr'),id);
 assert.equal((await h.store.record(doc.id)).path,moved);
 const opened=await h.open(moved);assert.equal(opened.id,doc.id);assert.equal(opened.text,'three');
});

test('a clean-up that runs while a project is being renamed does not drop the history',async t=>{
 const h=await library(t),{project,doc}=await h.project('Field',['one','two']),before=await h.history(doc.id),rename=fs.rename;let cleaning;
 t.mock.method(fs,'rename',async(from,to)=>{await rename(from,to);if(to===path.join(h.notes,'Survey.nmpr')){cleaning=h.store.pruneStale();await new Promise(resolve=>setTimeout(resolve,150));}});
 await h.projectService.rename(project,'Survey');
 assert.deepEqual(await cleaning,[]);assert.deepEqual(await h.history(doc.id),before);
});

test('a project is not renamed when the library cannot follow, and nothing is lost',async t=>{
 const h=await library(t),{project,doc}=await h.project('Field',['one','two']),before=await h.history(doc.id);
 t.mock.method(h.store,'transaction',async()=>{throw Error('The Notepad library is busy. Try again.');});
 await assert.rejects(h.projectService.rename(project,'Survey'),/busy/);
 t.mock.restoreAll();
 assert.equal(await h.exists(project.file),true);assert.equal(await h.exists(path.join(h.notes,'Survey.nmpr')),false);
 assert.deepEqual(await h.store.pruneStale(),[]);assert.deepEqual(await h.history(doc.id),before);
 assert.equal((await h.projectService.rename(project,'Survey')).name,'Survey');
});
