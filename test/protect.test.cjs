'use strict';
// The app side of password protection (src/main/protect.cjs): setting, asking, locking after eight hours, changing, removing.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const seal=require('../src/archive/nm-seal.cjs'),{NmSessions}=require('../src/archive/nm-session.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs'),{createRecovery}=require('../src/archive/nm-recovery.cjs'),{createProtect}=require('../src/main/protect.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');
const SECRET='quetzal-secret-text',TITLE='Quetzal Plans',ID='3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a72';
const everyFile=dir=>fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name));
const holds=(dir,needle)=>everyFile(dir).filter(file=>fs.readFileSync(file).includes(needle));

async function setup(t){
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'nm-protect-'));
 const work=path.join(dir,'work'),data=path.join(dir,'data'),options={workRoot:work,setTimer:()=>null,clearTimer:()=>{},tempDirectory:dir};
 const sessions=new NmSessions(options),projects=new ProjectSessions(options),recovery=createRecovery({workRoot:work,dialog:{showMessageBox:async(...args)=>({response:h.recovery?args.at(-1).buttons.indexOf(h.recovery):0})}});
 const store=new NotesStore(path.join(data,'notes-library'),path.join(data,'note-recovery'));
 const h={dir,data,sessions,projects,store,time:Date.now(),answers:[],asked:[],told:[]};
 h.protect=createProtect({
  ask:async(info,submit)=>{h.asked.push(info);for(;;){const values=h.answers.shift();if(!values)return null;const result=await submit(values);if(!result.error)return result.value;h.lastError=result.error;}},
  tell:async files=>{h.told.push(files);},
  nmFiles:{sessions:()=>sessions,projectSessions:()=>projects,recoverer:()=>recovery},notesStore:store,userData:()=>data,now:()=>h.time,
 });
 t.after(async()=>{await sessions.closeAll().catch(()=>{});await projects.closeAll().catch(()=>{});seal.forgetAll();await fsp.rm(dir,{recursive:true,force:true});});
 return h;
}
async function note(h){
 const file=path.join(await fsp.realpath(h.dir),'Note.nm'),text='# '+TITLE+'\n\n'+SECRET+'\n';
 await h.sessions.save({id:ID,text,meta:{tags:['quetzal-tag']},assets:{}},file,{pack:true});await h.sessions.closeAll();
 // What the library keeps of an open note: its text, a recovery draft and a version.
 const opened=await h.store.draft({path:file,id:ID,text,meta:{tags:['quetzal-tag']},assets:{}});await h.store.version(opened,'Saved');
 assert.ok(holds(h.data,SECRET).length);
 return file;
}

test('setting a password removes what the app kept of the note',async t=>{
 const h=await setup(t),file=await note(h);
 h.answers=[{password:'pw',confirm:'other'},{password:'pw',confirm:'pw'}];
 assert.deepEqual(await h.protect.manage(file),{action:'set'});
 assert.equal(h.lastError,'The passwords do not match.');
 assert.ok(fs.readFileSync(file).subarray(0,8).equals(seal.MAGIC));
 for(const needle of [SECRET,TITLE,'quetzal-tag'])assert.deepEqual(holds(h.dir,needle),[],needle);
 const record=await h.store.record(ID);assert.equal(record.title,'Note');assert.equal(record.text,'');assert.deepEqual(await h.store.versions(ID),[]);
 const again=await h.store.draft({path:file,id:ID,text:SECRET,meta:{},assets:{}});await h.store.version(again,'Saved');
 assert.deepEqual(holds(h.data,SECRET),[],'nothing new is kept either');
});

test('a password is asked for once, then again eight hours later',async t=>{
 const h=await setup(t),file=await note(h);
 h.answers=[{password:'pw',confirm:'pw'}];await h.protect.manage(file);
 await h.protect.open(file);assert.equal(h.asked.length,1,'just set: not asked again');
 seal.forgetAll();
 await assert.rejects(h.protect.open(file,{ask:false}),{code:'SEAL_LOCKED'});
 h.answers=[{password:'no'},{password:'pw'}];await h.protect.open(file);assert.equal(h.lastError,'Wrong password.');
 h.answers=[];await h.protect.open(file);assert.equal(h.asked.length,2);
 const session=(await h.sessions.openDocument(file));await h.sessions.save({...session.doc,text:SECRET+' typed'},file,{pack:false});
 h.time+=seal.TTL_MS-1;await h.protect.sweep();assert.equal(h.told.length,0);
 h.time+=1;
 assert.equal(await h.protect.isLocked(file),true);
 await h.protect.open(file,{held:true,ask:false});   // what is open can still be written
 await h.protect.sweep();
 assert.equal(h.told.length,1);assert.equal(h.sessions.list().length,0);assert.equal(seal.anyKeys(),false);
 assert.deepEqual(holds(h.dir,SECRET),[]);
 h.answers=[];await assert.rejects(h.protect.open(file),{code:'SEAL_LOCKED'});
 await assert.rejects(h.sessions.open(file));
 h.answers=[{password:'pw'}];await h.protect.open(file);
 assert.match((await h.sessions.openDocument(file)).doc.text,/typed/);
});

test('opening a protected file leaves the key of a working folder that is being made for another one',async t=>{
 const h=await setup(t),files=['A.nm','B.nm'].map(name=>path.join(h.dir,name)),work=path.join(h.dir,'work');
 for(const file of files){await h.sessions.save({id:require('node:crypto').randomUUID(),text:'x',meta:{},assets:{}},file,{pack:true});await h.sessions.closeAll();await seal.rewrite(file,await seal.create('pw'));}
 const folder=path.join(work,'made'),left=path.join(work,'left');for(const at of [folder,left])await fsp.mkdir(at,{recursive:true});
 seal.coverLike(folder,files[0]);
 await createRecovery({workRoot:work,dialog:{showMessageBox:async()=>({response:0})}}).beforeOpen(files[1]);
 assert.equal(seal.coverOf(folder),await seal.sealedId(files[0]));assert.equal(seal.coverOf(left),null);
});

test('changing and removing need the current password',async t=>{
 const h=await setup(t),file=await note(h);
 h.answers=[{password:'pw',confirm:'pw'}];await h.protect.manage(file);
 h.answers=[{action:'change',current:'wrong',password:'next',confirm:'next'}];assert.equal(await h.protect.manage(file),null);assert.equal(h.lastError,'Wrong password.');
 h.answers=[{action:'change',current:'pw',password:'next',confirm:'next'}];assert.deepEqual(await h.protect.manage(file),{action:'change'});
 seal.forgetAll();assert.equal(await seal.unlock(file,'pw'),false);assert.equal(await seal.unlock(file,'next'),true);
 h.answers=[{action:'remove',current:'next'}];assert.deepEqual(await h.protect.manage(file),{action:'remove'});
 assert.equal(fs.readFileSync(file).subarray(0,2).toString(),'PK');assert.equal(seal.anyKeys(),false);
});

test('text typed after the password of a renamed note was removed is recovered after a crash',async t=>{
 const h=await setup(t),file=await note(h),renamed=path.join(path.dirname(file),'Renamed.nm'),work=path.join(h.dir,'work');
 h.answers=[{password:'pw',confirm:'pw'}];await h.protect.manage(file);
 await require('../src/archive/move-entry.cjs').moveEntry(file,renamed);await h.protect.open(renamed);
 h.answers=[{action:'remove',current:'pw'}];assert.deepEqual(await h.protect.manage(renamed),{action:'remove'});
 const session=await h.sessions.openDocument(renamed);await h.sessions.save({...session.doc,text:'typed since'},renamed,{pack:false});
 // A crash: the lock names a process that is gone. The next start knows no key, and an unprotected file asks for no password.
 const [name,...others]=await fsp.readdir(work);assert.deepEqual(others,[]);await fsp.writeFile(path.join(work,name,'working.lock'),JSON.stringify({pid:999999,host:os.hostname(),token:'gone'}));seal.forgetAll();
 const [left]=await require('../src/archive/nm-document.cjs').scan(work);
 assert.equal(left.status,'newer');assert.match(fs.readFileSync(path.join(left.folder,'document.md'),'utf8'),/typed since/);
});

// The lock names a process that is gone, and nothing of this run is known any more.
async function crash(h,sessions){for(const session of sessions.list()){session.clearTimers();session.closed=true;sessions.forget(session);await fsp.writeFile(path.join(session.folder,'working.lock'),JSON.stringify({pid:999999,host:os.hostname(),token:'gone'}));}}
for(const action of ['change','remove'])test('a password is not '+action+'d while text from before a crash still waits for it',async t=>{
 const h=await setup(t),file=await note(h);h.answers=[{password:'pw',confirm:'pw'}];await h.protect.manage(file);
 const {doc}=await h.sessions.openDocument(file);await h.sessions.save({...doc,text:'typed before'},file);await crash(h,h.sessions);
 const answer={action,current:'pw',password:'next',confirm:'next'};h.recovery='Later';h.answers=[answer];
 await assert.rejects(h.protect.manage(file),/"Note" has unsaved changes from before NoteMind last closed\. Recover or discard them first\. Nothing was changed\./);
 h.recovery='Recover';h.answers=[answer];assert.deepEqual(await h.protect.manage(file),{action});
 assert.equal((await h.sessions.openDocument(file)).doc.text,'typed before');
});
for(const action of ['set','change','remove'])test('a password is not '+action+(action==='set'?'':'d')+' while a program has a file of the project open',process.platform==='win32'?{}:{skip:'only Windows keeps an open file from being deleted'},async t=>{
 const {DatabaseSync}=require('node:sqlite'),h=await setup(t),dir=await fsp.realpath(h.dir),from=path.join(dir,'Data.db');let file=path.join(dir,'P.nmpr');   // a protected project takes a neutral file name
 await require('../src/archive/nm-project.cjs').writeNew(file);new DatabaseSync(from).close();
 if(action!=='set'){h.answers=[{password:'pw',confirm:'pw'}];({file}=await h.protect.manage(file));}
 const session=await h.projects.open(file),{files:[ref]}=await session.importPaths([from]),shown=await session.openFile(ref),db=new DatabaseSync(shown);db.exec('create table t(a)');
 const before=fs.readFileSync(file).subarray(0,8),answer={action,current:'pw',password:'next',confirm:'next'};
 try{h.answers=[answer];await assert.rejects(h.protect.manage(file),{message:'"Data.db" from the project "'+path.basename(file,'.nmpr')+'" is open in another program. Close it there first. Nothing was changed.'});db.exec('insert into t values (1)');}finally{db.close();}
 assert.deepEqual(fs.readFileSync(file).subarray(0,8),before);
 h.recovery='Recover';h.answers=[answer];const done=await h.protect.manage(file);assert.equal(done.action,action);file=done.file||file;
 const again=await h.projects.open(file),copy=new DatabaseSync(await again.openFile(ref),{readOnly:true});try{assert.equal(copy.prepare('select a from t').get().a,1);}finally{copy.close();}
});
test('a protected note that is open stays encrypted when its file is renamed outside NoteMind and opened there',async t=>{
 const h=await setup(t),file=await note(h),renamed=path.join(path.dirname(file),'Renamed.nm');h.answers=[{password:'pw',confirm:'pw'}];await h.protect.manage(file);
 const {session,doc}=await h.sessions.openDocument(file);await fsp.rename(file,renamed);await h.protect.open(renamed);await h.sessions.openDocument(renamed);
 await h.sessions.save({...doc,text:SECRET+' typed'},file);
 assert.deepEqual(holds(h.dir,SECRET),[]);assert.equal(fs.readFileSync(path.join(session.folder,'document.md')).subarray(0,6).toString(),'NMSEAL');assert.match(await session.readText(),/typed/);
});
test('text typed after a password was removed is recovered although the old working folder could not be deleted then',async t=>{
 const h=await setup(t),file=await note(h);h.answers=[{password:'pw',confirm:'pw'}];await h.protect.manage(file);
 // A duplicate has the same password, so the key stays in memory.
 await require('../src/archive/markdown-files.cjs').copy(file,path.join(path.dirname(file),'Copy.nm'),{duplicate:true});
 const {folder}=await h.sessions.open(file),{rm}=fsp;t.mock.method(fsp,'rm',async(at,...options)=>{if(at===folder)throw Object.assign(Error('EBUSY'),{code:'EBUSY'});return rm(at,...options);});
 h.answers=[{action:'remove',current:'pw'}];assert.equal((await h.protect.manage(file)).action,'remove');t.mock.restoreAll();assert.ok(seal.coverOf(folder));
 const {doc}=await h.sessions.openDocument(file);await h.sessions.save({...doc,text:'typed since'},file);await crash(h,h.sessions);seal.forgetAll();
 const [left]=await require('../src/archive/nm-document.cjs').scan(path.join(h.dir,'work'));assert.equal(left.status,'newer');assert.match(fs.readFileSync(path.join(left.folder,'document.md'),'utf8'),/typed since/);
});
for(const how of ['renamed','copied'])test('after a protected Notepad was '+how+' its password can be removed and what is typed then is saved',async t=>{
 const h=await setup(t),file=await note(h),next=path.join(path.dirname(file),'Second.nm');
 h.answers=[{password:'one',confirm:'one'}];await h.protect.manage(file);
 // Its working copy is closed and one is made for the other file, with the same id: Rename in the sidebar, or a copy made in Finder.
 await h.sessions.open(file);await h.sessions.closeAll();await fsp[how==='renamed'?'rename':'copyFile'](file,next);
 await seal.adopt(next);await h.sessions.open(next);
 h.answers=[{action:'remove',current:'one'}];assert.equal((await h.protect.manage(next)).action,'remove');
 await h.sessions.save({id:ID,text:'typed afterwards',meta:{},assets:{}},next,{pack:true});await h.sessions.closeAll();
 assert.equal(await seal.sealedId(next),null);
 assert.equal((await h.sessions.openDocument(next)).doc.text.trim(),'typed afterwards');
 if(how==='copied')assert.match((await h.sessions.openDocument(file)).doc.text,new RegExp(SECRET),'the original keeps its key');
});

test('a project takes one password for everything in it',async t=>{
 const h=await setup(t);let file=path.join(await fsp.realpath(h.dir),'P.nmpr');
 await require('../src/archive/nm-project.cjs').writeNew(file);
 const project=await h.projects.open(file),id=await project.createNote({name:TITLE});await (await project.openNote(id)).applyDocument({id,text:SECRET,meta:{},assets:{}});await h.projects.closeAll();
 h.answers=[{password:'pw',confirm:'pw'}];const hidden=path.join(path.dirname(file),'Protected Project.nmpr');assert.deepEqual(await h.protect.manage(file),{action:'set',file:hidden});
 file=hidden;
 assert.deepEqual(holds(h.dir,SECRET),[]);assert.deepEqual(holds(h.dir,TITLE),[]);
 seal.forgetAll();await assert.rejects(h.projects.open(file));
 h.answers=[{password:'pw'}];await h.protect.open(path.join(file,'notes',id+'.nm'));
 assert.match((await (await (await h.projects.open(file)).openNote(id)).document()).text,new RegExp(SECRET));
});

test('a Notepad that lost focus asks for its password again and keeps its key and session',async t=>{
 const h=await setup(t),file=await note(h);
 h.answers=[{password:'pw',confirm:'pw'}];
 await h.protect.manage(file);
 const session=await h.sessions.open(file);
 h.asked=[];h.answers=[{password:'wrong'},{password:'pw'}];
 h.time+=60*60*1000;
 assert.equal(await h.protect.verify(file),true);
 assert.deepEqual(h.asked,[{mode:'unlock',name:'Note'}]);
 assert.equal(h.lastError,'Wrong password.');
 assert.ok(seal.isUnlocked(seal.coverOf(file),h.time+7.9*60*60*1000),'the eight hours start again from the new password');
 assert.equal(session.closed,false,'the open copy stays open');
 h.answers=[];
 assert.equal(await h.protect.verify(file),false,'closing the password window leaves it locked');
 assert.ok(seal.coverOf(file),'and keeps the key for the open copy');
 // Two requests at once share one password window.
 h.asked=[];h.answers=[{password:'pw'}];
 assert.deepEqual(await Promise.all([h.protect.verify(file),h.protect.verify(file)]),[true,true]);
 assert.equal(h.asked.length,1);
 await assert.rejects(h.protect.verify('relative.nm'),/no file/);
 await session.close({interactive:false});
 // Without a password there is nothing to ask.
 h.answers=[{action:'remove',current:'pw'}];
 await h.protect.manage(file);
 h.asked=[];
 assert.equal(await h.protect.verify(file),true);
 assert.deepEqual(h.asked,[]);
});

test('while a Notepad is locked in place, every other way to its content asks for the password first',async t=>{
 const shown=[];
 const h=await setup(t),file=await note(h);
 h.protect=createProtect({
  ask:async(info,submit)=>{h.asked.push(info);for(;;){const values=h.answers.shift();if(!values)return null;const result=await submit(values);if(!result.error)return result.value;h.lastError=result.error;}},
  shown:files=>shown.push(files),nmFiles:{sessions:()=>h.sessions,projectSessions:()=>h.projects,recoverer:()=>({beforeOpen:async()=>{}})},notesStore:h.store,userData:()=>h.data,now:()=>h.time,
 });
 h.answers=[{password:'pw',confirm:'pw'}];await h.protect.manage(file);
 const session=await h.sessions.open(file),copy=path.join(path.dirname(file),'Note copy.nm');
 h.protect.leave([file,'relative.nm',42]);
 assert.equal(h.protect.isAway(file),true);
 fs.copyFileSync(file,copy);
 h.asked=[];h.answers=[];
 await assert.rejects(h.protect.open(copy),{code:'SEAL_LOCKED'},'a copy made while it is locked does not open on the held key');
 await assert.rejects(h.protect.open(file),{code:'SEAL_LOCKED'},'nor does the file itself');
 await assert.rejects(h.protect.open(copy,{ask:false}),{code:'SEAL_LOCKED'});
 assert.equal(h.asked.length,2);
 assert.equal(seal.coverOf(copy),null,'the copy is not readable');
 await h.protect.open(file,{held:true,ask:false});   // the open copy can still be saved
 assert.equal(session.closed,false);
 // Two opens at once share one password window; the right password opens it and shows the locked tabs again.
 h.asked=[];h.answers=[{password:'wrong'},{password:'pw'}];
 await Promise.all([h.protect.open(copy),h.protect.verify(file)]);
 assert.equal(h.asked.length,1);assert.equal(h.lastError,'Wrong password.');
 assert.equal(h.protect.isAway(file),false);
 assert.ok(shown.length===1&&shown[0].some(item=>item.toLowerCase()===file.toLowerCase()),'the windows are told: '+JSON.stringify(shown));
 assert.ok(seal.coverOf(copy));
 h.asked=[];await h.protect.open(copy);assert.equal(h.asked.length,0,'after the password, nothing is asked again');
 await session.close({interactive:false});
});

test('a NoteMind window that loses focus to another app is told; the password window and dialogs do not count',async t=>{
 const {installProtect}=require('../src/main/protect.cjs'),{EventEmitter}=require('node:events');
 const app=new EventEmitter(),handlers=new Map(),sent=[];let focused=null;
 app.whenReady=()=>new Promise(()=>{});app.getPath=()=>os.tmpdir();
 const windows=[];
 class Window extends EventEmitter{
  constructor({url='file:///app/src/renderer/index.html'}={}){super();this.focused=false;this.webContents={id:windows.length+1,getURL:()=>url,send:(...args)=>sent.push([this.webContents.id,...args])};windows.push(this);}
  isDestroyed(){return false;}isFocused(){return this.focused;}
  static getFocusedWindow(){return focused;}static getAllWindows(){return windows;}
 }
 let release;const dialog={showSaveDialog:()=>new Promise(resolve=>{release=resolve;})};
 installProtect({app,BrowserWindow:Window,ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},nativeTheme:{},powerMonitor:()=>new EventEmitter(),dialog,nmFiles:{},getWindow:()=>null,companion:(focusedWindow,window)=>window===windows[0]&&focusedWindow.webContents.getURL()==='about:blank'});
 assert.ok(handlers.has('protect-verify')&&handlers.has('protect-leave'));
 const main=new Window(),other=new Window({url:'file:///app/src/renderer/welcome.html'});
 const wait=()=>new Promise(resolve=>setTimeout(resolve,250));
 app.emit('browser-window-blur',{},main);await wait();
 assert.deepEqual(sent,[[1,'protect:blur']],'another app took focus');
 sent.length=0;main.focused=true;app.emit('browser-window-blur',{},main);await wait();
 assert.deepEqual(sent,[],'focus came back before the check');
 main.focused=false;const saving=dialog.showSaveDialog();app.emit('browser-window-blur',{},main);await wait();
 assert.deepEqual(sent,[],'a file dialog of the app does not lock');
 release({canceled:true});await saving;
 app.emit('browser-window-blur',{},other);await wait();
 assert.deepEqual(sent,[],'only NoteMind document windows are told');
 const pad=new Window({url:'about:blank'});focused=pad;
 app.emit('browser-window-blur',{},main);await wait();
 assert.deepEqual(sent,[],'the drawing window on a pen display is part of the document window');
 focused=other;app.emit('browser-window-blur',{},main);await wait();
 assert.deepEqual(sent,[[1,'protect:blur']],'another app window is not');
 sent.length=0;focused=null;
 t.after(()=>{app.removeAllListeners();});
});
