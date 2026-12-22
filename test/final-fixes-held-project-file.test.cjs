// A project's file that another program has open while the project is renamed or moved: what that program saves is in the project, and
// nothing waits for the program. Runs the app's own code. The programs are real: a file handle
// that lets others delete the file (as on macOS), and SQLite, which on Windows does not.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const {library}=require('./library-fixes-main.cjs');
const nmproject=require('../src/archive/nm-project.cjs'),zip=require('../src/archive/nm-zip.cjs');
const soon=ms=>assert.ok(ms<5000,'took '+ms+' ms');
// Notes/Work/Field.nmpr with a note that is open and a file that was opened from it.
async function field(t,name='Data.csv',make=file=>fs.writeFile(file,'one')){
 const h=await library(t),folder=path.join(h.notes,'Work'),from=path.join(h.root,name);await fs.mkdir(folder);await fs.mkdir(path.join(h.notes,'Else'));await make(from);
 const made=await h.project('Work/Field.nmpr',['first']),file=made.project.file,projects=h.nmFiles.projectSessions(),doc=await h.edit(await h.open(made.path),'typed before',{automatic:true});
 const {files:[ref]}=await projects.get(file).importPaths([from]),shown=await h.run('project-open-file',file,ref),id=nmproject.parseNotePath(made.path).id;
 const entry=async(at,name)=>{const {archive}=await nmproject.readContainer(at);try{return await zip.readEntry(archive,archive.byName.get(name));}finally{await archive.close();}};
 h.fileIn=at=>entry(at,'files/'+ref);h.noteIn=async at=>(await entry(at,'notes/'+id+'/document.md')).toString();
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
