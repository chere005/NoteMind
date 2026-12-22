// A project's file that another program has open while the project is renamed, moved, trashed or closed: what that program saves is in the
// project, or offered at the next start, and nothing waits for the program. Runs the app's own code. The programs are real: a file handle
// that lets others delete the file (as on macOS), and SQLite, which on Windows does not.
const {test}=require('node:test'),assert=require('node:assert/strict'),raw=require('node:fs'),fs=require('node:fs/promises'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const {library}=require('./library-fixes-main.cjs');
const nmproject=require('../src/archive/nm-project.cjs'),zip=require('../src/archive/nm-zip.cjs'),working=require('../src/archive/nm-working.cjs'),{createRecovery}=require('../src/archive/nm-recovery.cjs');
const windows=process.platform==='win32'?{timeout:20000}:{skip:'only Windows keeps an open file from being deleted'},soon=ms=>assert.ok(ms<5000,'took '+ms+' ms');
// Notes/Work/Field.nmpr with a note that is open and a file that was opened from it.
async function field(t,name='Data.csv',make=file=>fs.writeFile(file,'one')){
 const h=await library(t),folder=path.join(h.notes,'Work'),from=path.join(h.root,name);await fs.mkdir(folder);await fs.mkdir(path.join(h.notes,'Else'));await make(from);
 const made=await h.project('Work/Field.nmpr',['first']),file=made.project.file,projects=h.nmFiles.projectSessions(),doc=await h.edit(await h.open(made.path),'typed before',{automatic:true});
 const {files:[ref]}=await projects.get(file).importPaths([from]),shown=await h.run('project-open-file',file,ref),id=nmproject.parseNotePath(made.path).id;
 const entry=async(at,name)=>{const {archive}=await nmproject.readContainer(at);try{return await zip.readEntry(archive,archive.byName.get(name));}finally{await archive.close();}};
 h.fileIn=at=>entry(at,'files/'+ref);h.noteIn=async at=>(await entry(at,'notes/'+id+'/document.md')).toString();
 // The next start of NoteMind, answering `answer` to what it asks.
 h.nextStart=async answer=>{const asked=[];await createRecovery({workRoot:projects.workRoot,alive:()=>false,dialog:{showMessageBox:async(...args)=>{const options=args.at(-1);asked.push(options.message);return {response:options.buttons.indexOf(answer)};}}}).startup();return asked;};
 return {h,folder,file,projects,doc,id,ref,shown};
}
const database=file=>{const db=new DatabaseSync(file);db.exec('create table if not exists t(a)');db.close();};
const rows=async(t,h,at)=>{const copy=path.join(h.root,'copy.db');await fs.writeFile(copy,await h.fileIn(at));const db=new DatabaseSync(copy);try{return db.prepare('select a from t').all().map(row=>row.a);}finally{db.close();}};
// A SQLite tool that has the database open; closed before the test's folder is deleted.
function tool(t,shown){const db=new DatabaseSync(shown);db.prepare('select a from t').all();t.after(()=>{if(db.isOpen)db.close();});return db;}
const MOVES={
 'the folder of the project is renamed':async({h,folder})=>path.join(await h.run('rename-entry',folder,'Jobs'),'Field.nmpr'),
 'the project is renamed':async({h,file})=>h.run('rename-entry',file,'Site.nmpr'),
 'the project is moved':async({h,file})=>h.run('move-entry',file,path.join(h.notes,'Else')),
 'that rename is undone':async({h,folder,file})=>{await h.run('rename-entry',folder,'Jobs');await h.run('file-history','undo');return file;},
};
for(const [how,move] of Object.entries(MOVES))test('a program that has a project\'s file open saves into the project after '+how,async t=>{
 const d=await field(t),{h,file,projects,doc,id,shown}=d,held=await fs.open(shown,'r+');let at;
 try{at=await move(d);await held.truncate(0);await held.write('saved by the other program',0);}finally{await held.close();}
 assert.equal(at===file,how==='that rename is undone');if(at!==file)assert.equal(projects.get(file),null);
 const open=await h.edit({...doc,path:nmproject.notePath(at,id)},'typed after');assert.equal(open.path,nmproject.notePath(at,id));
 assert.equal(await h.noteIn(at),'typed after');
 assert.deepEqual((await projects.closeAll()).kept,[]);assert.equal((await h.fileIn(at)).toString(),'saved by the other program');
 assert.deepEqual(await fs.readdir(projects.workRoot),[]);assert.deepEqual(h.dialogs,[]);
});
test('an editor saves into the project after the file\'s item and then the folder are renamed',async t=>{
 const {h,folder,file,projects,shown}=await field(t),{rows}=await projects.get(file).listing();
 await h.run('project-rename-item',file,[rows.findIndex(row=>row.type==='file')],'Budget.csv');
 const at=path.join(await h.run('rename-entry',folder,'Jobs'),'Field.nmpr');await fs.writeFile(shown,'saved by the editor');
 await projects.closeAll();assert.equal((await h.fileIn(at)).toString(),'saved by the editor');
});
test('a folder is renamed at once while a database in its project is open, and the database goes on being saved',{timeout:20000},async t=>{
 const {h,folder,projects,shown}=await field(t,'Data.db',database),db=tool(t,shown),started=Date.now();
 const at=path.join(await h.run('rename-entry',folder,'Jobs'),'Field.nmpr');soon(Date.now()-started);
 db.exec('insert into t values (\'after the rename\')');db.close();
 await projects.closeAll();assert.deepEqual(await rows(t,h,at),['after the rename']);assert.equal(await h.noteIn(at),'typed before');
});
test('a folder whose project has a database open is not trashed, and that is said at once',windows,async t=>{
 const {h,folder,file,projects,shown}=await field(t,'Data.db',database),session=projects.get(file),db=tool(t,shown),started=Date.now();
 await assert.rejects(h.run('trash-entry',folder),/"Data\.db" from the project "Field" is open in another program\. Close it there first\. Nothing was moved\./);soon(Date.now()-started);
 assert.equal(projects.get(file),session);db.exec('insert into t values (\'still saved\')');db.close();
 await projects.closeAll();assert.deepEqual(await rows(t,h,file),['still saved']);
});
test('closing NoteMind does not wait for a program that has a project\'s file open, and what it saves later is offered',windows,async t=>{
 const {h,file,projects,shown}=await field(t,'Data.db',database),db=tool(t,shown),started=Date.now();
 assert.deepEqual((await projects.closeAll()).kept,[]);soon(Date.now()-started);
 const [left]=await fs.readdir(projects.workRoot);assert.deepEqual((await fs.readdir(path.join(projects.workRoot,left))).sort(),['files','open.json','working.json']);   // no text of a note stays behind
 // The next start, with the program still running: nothing to ask, and the project opens in a folder of its own.
 assert.deepEqual(await h.nextStart('Recover'),[]);await projects.open(file);soon(Date.now()-started);await projects.closeAll();
 db.exec('insert into t values (\'saved after NoteMind closed\')');db.close();
 assert.deepEqual(await h.nextStart('Recover'),['NoteMind found unsaved changes to "Field".']);
 assert.deepEqual(await rows(t,h,file),['saved after NoteMind closed']);assert.equal(await h.noteIn(file),'typed before');
 assert.deepEqual(await h.nextStart('Recover'),[]);assert.deepEqual(await fs.readdir(projects.workRoot),[]);
});
// NoteMind closes with the database open in its program, starts again, and the program saves once more.
async function savedAfterRestart(t){
 const d=await field(t,'Data.db',database),db=tool(t,d.shown);await d.projects.closeAll();assert.deepEqual(await d.h.nextStart('Recover'),[]);return {...d,db};
}
for(const [answer,edited] of [['Discard Changes',false],['Use File As Saved',true],['Keep Both',true]])test('a project opens after "'+answer+'" while a program still has its file open, and what that program saves next is offered',windows,async t=>{
 const {h,file,projects,doc,db}=await savedAfterRestart(t);
 // Edited so that the file no longer holds the note's old text, and with its database replaced: neither side can simply go into the other.
 if(edited){const session=await projects.open(file);await h.edit(await h.open(doc.path),'typed since');await session.edit(project=>{project.items=project.items.filter(item=>!item.file);});await session.pack();await projects.closeAll();}
 db.exec('insert into t values (\'one\')');const started=Date.now();assert.equal((await h.nextStart(answer)).length,1);
 const text=edited?'typed since':'typed before';assert.equal((await h.open(doc.path)).text.trim(),text);await h.edit(await h.open(doc.path),text+' and after');soon(Date.now()-started);
 await projects.closeAll();assert.deepEqual(await h.nextStart('Recover'),[],'the discarded rows are not offered again');
 db.exec('insert into t values (\'two\')');db.close();assert.equal((await h.nextStart('Later')).length,1);assert.equal(await h.noteIn(file),text+' and after');
});
test('what a program saves after a restart goes into the project although its notes were edited meanwhile',windows,async t=>{
 const {h,file,projects,doc,db}=await savedAfterRestart(t);
 await h.edit(await h.open(doc.path),'typed since');await projects.closeAll();db.exec('insert into t values (\'late\')');
 assert.deepEqual(await h.nextStart('Recover'),['NoteMind found unsaved changes to "Field".']);assert.deepEqual(await rows(t,h,file),['late']);
 await h.edit(await h.open(doc.path),'typed again');await projects.closeAll();db.exec('insert into t values (\'later\')');db.close();
 assert.deepEqual(await h.nextStart('Recover'),['NoteMind found unsaved changes to "Field".']);assert.deepEqual(await rows(t,h,file),['late','later']);
 assert.equal(await h.noteIn(file),'typed again');assert.deepEqual(await fs.readdir(projects.workRoot),[]);
});
test('text typed before a crash is recovered into the project, and so is what a program saved into its file since an earlier crash',windows,async t=>{
 const {h,file,projects,doc,shown}=await field(t,'Data.db',database),db=tool(t,shown);
 // A crash: the folders stay, their lock names a process that is gone, and nothing of this run is packed or closed any more.
 const crash=async()=>{for(const session of projects.list()){session.clearTimers();await fs.writeFile(path.join(session.folder,'working.lock'),JSON.stringify({pid:999999,host:require('node:os').hostname(),token:'gone'}));session.closed=true;projects.forget(session);}};
 await crash();assert.deepEqual(await h.nextStart('Recover'),[]);await h.edit(await h.open(doc.path),'typed since',{automatic:true});db.exec('insert into t values (\'since\')');await crash();
 const asked='NoteMind found unsaved changes to "Field".';assert.deepEqual(await h.nextStart('Recover'),[asked,asked]);db.close();
 assert.equal(await h.noteIn(file),'typed since');assert.deepEqual(await rows(t,h,file),['since']);assert.deepEqual(await h.nextStart('Recover'),[]);assert.deepEqual(await fs.readdir(projects.workRoot),[]);
});
test('a project opens while a program has a file of its own open in the folder left behind',windows,async t=>{
 const {h,file,projects,shown,doc}=await field(t),other=path.join(path.dirname(shown),'Copy.db');database(other);const db=tool(t,other);   // saved there under another name
 await projects.closeAll();const started=Date.now();assert.equal((await h.open(doc.path)).text.trim(),'typed before');soon(Date.now()-started);
 await projects.closeAll();db.close();assert.deepEqual(await h.nextStart('Recover'),[]);assert.deepEqual(await fs.readdir(projects.workRoot),[]);
});
test('a working folder that cannot be deleted is given up on within seconds',windows,async t=>{
 const {h}=await field(t),folder=path.join(h.root,'held'),file=path.join(folder,'notes','a','strokes','b.db');await fs.mkdir(path.dirname(file),{recursive:true});database(file);
 const db=tool(t,file),started=Date.now();assert.equal(await working.removeFolder(folder),false);soon(Date.now()-started);
 db.close();assert.equal(await working.removeFolder(folder),true);assert.equal(raw.existsSync(folder),false);
});
