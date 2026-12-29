// A note or project that stays open while it, or the folder it is in, is renamed, moved or trashed: its pictures (which the window lists at
// the old path) go on being readable, Undo still brings a deleted one back, and everything typed is in the file first. Runs the app's own code.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{randomBytes}=require('node:crypto');
require('./helpers/plain-rename.cjs');
const {library}=require('./library-fixes-main.cjs');
const nmdoc=require('../src/archive/nm-document.cjs'),nmproject=require('../src/archive/nm-project.cjs'),working=require('../src/archive/nm-working.cjs');
const P=randomBytes(5000),Q=randomBytes(6000),TEXT='# Trip\n\nwords\n\n![P](assets/p.png)\n\n![Q](assets/q.png)\n';
const LISTED={adopt:async({bytes,describe})=>bytes>0?describe():''};
const assetsOf=async file=>Object.fromEntries(Object.entries((await nmdoc.read(file,{assets:'inline'})).assets).map(([name,value])=>[name,Buffer.from(value,'base64')]));
// A note with two pictures in Notes/Trips, open the way a window has it: its pictures are listed, not read.
async function trip(t){
 const h=await library(t),folder=path.join(h.notes,'Trips'),file=path.join(folder,'Trip.nm');await fs.mkdir(folder);await fs.mkdir(path.join(h.notes,'Else'));
 await nmdoc.write({id:'trip',text:TEXT,meta:{},assets:{'assets/p.png':P.toString('base64'),'assets/q.png':Q.toString('base64')}},file,{workRoot:path.join(h.root,'seed')});
 h.sessions=h.nmFiles.sessions();const {doc}=await h.sessions.openDocument(file,LISTED);
 h.type=async(at,doc,words)=>{await h.sessions.save({...doc,text:doc.text+'\n'+words+'\n'},at,{pack:true});return (await nmdoc.read(at)).text;};
 h.leftovers=async()=>(await fs.readdir(h.sessions.workRoot).catch(()=>[])).filter(name=>name.includes('.aside-'));
 return {h,folder,file,doc,without:{...doc,text:doc.text.replace('\n![P](assets/p.png)\n',''),assets:{'assets/q.png':doc.assets['assets/q.png']}}};
}
const MOVES={
 'the note is renamed':async({h,file})=>h.run('rename-entry',file,'Rome.nm'),
 'the note is moved':async({h,file})=>h.run('move-entry',file,path.join(h.notes,'Else')),
 'its folder is renamed':async({h,folder})=>path.join(await h.run('rename-entry',folder,'Travels'),'Trip.nm'),
 'it is renamed, renamed again and that is undone':async({h,file})=>{const next=await h.run('rename-entry',file,'Rome.nm');await h.run('rename-entry',next,'Paris.nm');await h.run('file-history','undo');return next;},
};
for(const [how,move] of Object.entries(MOVES)){
 test('typing is saved with the pictures after '+how,async t=>{
  const d=await trip(t),at=await move(d);
  assert.match(await d.h.type(at,d.doc,'typed after'),/typed after/);
  const held=await assetsOf(at);assert.ok(held['assets/p.png'].equals(P)&&held['assets/q.png'].equals(Q));
 });
 test('Undo brings back a picture deleted before '+how,async t=>{
  const d=await trip(t);await d.h.sessions.save(d.without,d.file,{pack:true});assert.deepEqual(Object.keys(await assetsOf(d.file)),['assets/q.png']);
  const at=await move(d);assert.deepEqual(await d.h.leftovers(),[]);
  await d.h.type(at,d.doc,'typed after Undo');assert.ok((await assetsOf(at))['assets/p.png'].equals(P));
 });
}
test('Undo brings back a picture deleted before Save As',async t=>{
 const {h,file,doc,without}=await trip(t),to=path.join(h.notes,'Other.nm');await h.sessions.save(without,file,{pack:true});
 await h.sessions.save(without,to,{pack:true});await h.nmFiles.releaseAfterSaveAs(file,to);assert.ok(!h.sessions.get(file));
 await h.type(to,doc,'typed after Undo');assert.ok((await assetsOf(to))['assets/p.png'].equals(P));
});
test('another file that takes the old name does not lend its pictures',async t=>{
 const {h,file,doc}=await trip(t),at=await h.run('rename-entry',file,'Rome.nm');
 await nmdoc.write({id:'new',text:TEXT,meta:{},assets:{'assets/p.png':randomBytes(5000).toString('base64'),'assets/q.png':randomBytes(10).toString('base64')}},file,{workRoot:path.join(h.root,'seed')});
 await h.type(at,doc,'typed after');const held=await assetsOf(at);assert.ok(held['assets/p.png'].equals(P)&&held['assets/q.png'].equals(Q));
});
test('a rename that fails leaves the open note as it was: the next save works',async t=>{
 const h=await library(t);let doc=await h.note('Trip.nm','one');doc=await h.edit(doc,'two',{automatic:true});
 const {rename}=fs,target=path.join(h.notes,'New.nm');t.after(()=>{fs.rename=rename;});
 fs.rename=async(from,to)=>{if(to===target)throw Object.assign(Error('EPERM: held'),{code:'EPERMX'});return rename(from,to);};
 await assert.rejects(h.run('rename-entry',doc.path,'New.nm'),/held/);fs.rename=rename;
 await h.edit(doc,'three');await h.close(doc.path);assert.equal(await h.text(doc.path),'three');
});

// An open project with typing that is autosaved and not in the project file yet.
async function field(t){
 const h=await library(t),folder=path.join(h.notes,'Work');await fs.mkdir(folder);
 const made=await h.project('Work/Field.nmpr',['first']);await h.edit(await h.open(made.path),'first and typed',{automatic:true});
 const id=nmproject.parseNotePath(made.path).id;
 h.inFile=async file=>{const {archive}=await nmproject.readContainer(file);try{return (await require('../src/archive/nm-zip.cjs').readEntry(archive,archive.byName.get('notes/'+id+'/document.md'))).toString();}finally{await archive.close();}};
 return {h,folder,file:made.project.file,id};
}
for(const how of ['folder','project file'])test('a renamed '+how+' has what was typed in the open project, which goes on at its new place',async t=>{
 const {h,folder,file,id}=await field(t),at=how==='folder'?path.join(await h.run('rename-entry',folder,'Jobs'),'Field.nmpr'):await h.run('rename-entry',file,'Site.nmpr');
 assert.match(await h.inFile(at),/first and typed/);assert.ok(!h.nmFiles.projectSessions().get(file));
 const doc=await h.open(nmproject.notePath(at,id));assert.equal(doc.text,'first and typed');await h.edit(doc,'and more');
 await h.nmFiles.projectSessions().closeAll();assert.match(await h.inFile(at),/and more/);assert.deepEqual(h.dialogs,[]);
});
test('a folder in the Recycle Bin has what was typed in the open project',async t=>{
 const {h,folder}=await field(t);await h.run('trash-entry',folder);
 const [item]=await h.store.deleted(),back=path.join(h.notes,'Back');await h.store.restoreDeleted(item.id,back);
 assert.match(await h.inFile(path.join(back,'Field.nmpr')),/first and typed/);assert.deepEqual(h.nmFiles.projectSessions().list(),[]);
});
test('a project whose file is open in another program is not moved from under it',async t=>{
 const {h,folder,file}=await field(t),session=h.nmFiles.projectSessions().get(file),shown=path.join(h.root,'Plan.docx');await fs.writeFile(shown,'x');
 session.openFiles.set('files/x/Plan.docx',{shown});t.mock.method(working,'inUse',async at=>at===shown);
 await assert.rejects(h.run('rename-entry',folder,'Jobs'),/"Plan\.docx" from the project "Field" is open in another program\. Close it there first\. Nothing was moved\./);
 assert.equal(h.nmFiles.projectSessions().get(file),session);assert.equal(await h.exists(file),true);session.openFiles.clear();
});
