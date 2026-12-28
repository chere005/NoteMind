// Save Project As: every note of the new project starts with the history of the same note in the project it was made from, as it was then.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs'),nmproject=require('../src/archive/nm-project.cjs');
async function start(t,texts=['plan']){
 const h=await library(t),{project,id}=await h.project('A',texts),file=name=>path.join(h.notes,name+'.nmpr'),at=name=>nmproject.notePath(file(name),id);
 const edit=async(name,text)=>{await h.edit(await h.open(at(name)),text);await h.close(at(name));};
 const copy=async(from,to)=>h.projectService.saveAs(from==='A'?project:await h.projectService.open(file(from)),file(to));
 const history=async name=>{const doc=await h.open(at(name));await h.close(at(name));return h.history(doc.id);};
 return {h,file,at,edit,copy,history};
}
const versionFiles=async h=>(await fs.readdir(path.join(h.root,'data','notes-library','versions'))).length;

test('a copy of a copy has the history of the copy, not of the first project',async t=>{
 const {edit,copy,history}=await start(t);
 await copy('A','B');await edit('B','B 1');await edit('B','B 2');await edit('A','A after the copy');await copy('B','C');
 assert.deepEqual(await history('C'),['plan','B 1','B 2']);assert.deepEqual(await history('B'),['plan','B 1','B 2']);assert.deepEqual(await history('A'),['plan','A after the copy']);
 await edit('C','C 1');assert.deepEqual(await history('C'),['plan','B 1','B 2','C 1']);assert.deepEqual(await history('B'),['plan','B 1','B 2']);
});
test('what is written in the first project after the copy never joins the copy, however late that is opened',async t=>{
 const {edit,copy,history}=await start(t,['one','two']);
 await copy('A','B');await edit('A','three');
 assert.deepEqual(await history('B'),['one','two']);assert.deepEqual(await history('A'),['one','two','three']);
});
test('the copy keeps its history when the first project is deleted before the copy is opened, and takes it along when it goes itself',async t=>{
 const {h,file,copy,history}=await start(t,['one','two']);
 const before=await versionFiles(h);await copy('A','B');assert.equal(await versionFiles(h),2*before);
 await h.nmFiles.projectSessions().get(file('A'))?.close();await fs.rm(file('A'));await h.store.pruneStale();
 assert.deepEqual(await history('B'),['one','two']);assert.equal(await versionFiles(h),before);
 await h.nmFiles.projectSessions().get(file('B'))?.close();await fs.rm(file('B'));await h.store.pruneStale();
 assert.equal(await versionFiles(h),0);assert.deepEqual(Object.values((await h.store.readIndex()).records),[]);
});
test('a library that cannot be written does not fail Save Project As and leaves no version files behind',async t=>{
 const {h,file,copy,history}=await start(t,['one','two']),before=await versionFiles(h);
 const busy=t.mock.method(h.store,'transaction',async()=>{throw Error('The Notepad library is busy. Try again.');});
 const made=await copy('A','B');busy.mock.restore();assert.equal(made.file,file('B'));assert.equal(await versionFiles(h),before);
 assert.deepEqual(await history('B'),['one','two'],'listed when it is first opened');
});
test('versions that cannot be copied are named before Save Project As writes anything, and the copy is made without them or not at all; one whose file is gone is no question',async t=>{
 const {h,file,edit,copy,history}=await start(t,['one','two']);await edit('A','three');const before=await versionFiles(h),versions=path.join(h.root,'data','notes-library','versions'),records=Object.keys((await h.store.readIndex()).records).sort();
 const bad=(await fs.readdir(versions)).sort()[0],fail=(name,run)=>async(from,...rest)=>{if(path.basename(String(from))===bad)throw Object.assign(Error('EIO: i/o error'),{code:'EIO'});return run.call(fs,from,...rest);},link=t.mock.method(fs,'link',fail('link',fs.link)),copied=t.mock.method(fs,'copyFile',fail('copyFile',fs.copyFile));
 await fs.writeFile(file('B'),'what was there');h.dialogs.length=0;assert.equal(await copy('A','B'),null,'Cancel is the default');
 const [box]=h.dialogs.splice(0);assert.match(box.detail,/"Plan": 1 of 3 versions/);assert.deepEqual([box.buttons[box.defaultId],box.buttons[box.cancelId]],['Cancel','Cancel']);await assert.rejects(h.store.copyProject(file('A'),file('B')),/version history of .* could not be copied/);
 assert.equal(await fs.readFile(file('B'),'utf8'),'what was there');assert.deepEqual((await fs.readdir(h.notes)).filter(name=>/tmp/.test(name)),[]);assert.equal(await versionFiles(h),before);assert.deepEqual(Object.keys((await h.store.readIndex()).records).sort(),records);
 h.answers.push('Copy Without Them');assert.equal((await copy('A','B')).file,file('B'));assert.equal(await versionFiles(h),2*before-1);assert.equal((await history('B')).length,2);assert.equal((await history('A')).length,3);
 link.mock.restore();copied.mock.restore();await fs.rm(path.join(versions,bad));h.dialogs.length=0;await copy('A','C');assert.deepEqual(h.dialogs,[]);assert.equal((await history('C')).length,2);
});
test('a project copied by another program still starts with the history so far',async t=>{
 const {h,file,history}=await start(t,['one','two']);await h.nmFiles.projectSessions().get(file('A'))?.close();
 await fs.copyFile(file('A'),file('B'));assert.deepEqual(await history('B'),['one','two']);assert.deepEqual(await history('A'),['one','two']);
});
test('a project nobody opened here: what is written in its copy never shows in the first project, whichever is opened first',async t=>{
 for(const first of ['A','B']){
  const {h,file,edit,copy,history}=await start(t,['one']);await h.nmFiles.projectSessions().closeAll();
  await h.store.transaction(index=>{index.records={};});   // as on another computer
  await copy('A','B');
  if(first==='A')assert.deepEqual(await history('A'),[]);
  await edit('B','B 1');await edit('B','B 2');
  assert.deepEqual((await history('A')).filter(text=>text.startsWith('B')),[]);assert.deepEqual((await history('B')).slice(-2),['B 1','B 2']);
  await edit('A','A 1');assert.deepEqual((await history('A')).filter(text=>text.startsWith('B')),[]);assert.deepEqual((await history('B')).filter(text=>text.startsWith('A')),[]);
  assert.equal(await h.exists(file('B')),true);
 }
});
