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
 const sessions=new NmSessions(options),projects=new ProjectSessions(options),recovery=createRecovery({workRoot:work,dialog:{showMessageBox:async()=>({response:0})}});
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

test('changing and removing need the current password',async t=>{
 const h=await setup(t),file=await note(h);
 h.answers=[{password:'pw',confirm:'pw'}];await h.protect.manage(file);
 h.answers=[{action:'change',current:'wrong',password:'next',confirm:'next'}];assert.equal(await h.protect.manage(file),null);assert.equal(h.lastError,'Wrong password.');
 h.answers=[{action:'change',current:'pw',password:'next',confirm:'next'}];assert.deepEqual(await h.protect.manage(file),{action:'change'});
 seal.forgetAll();assert.equal(await seal.unlock(file,'pw'),false);assert.equal(await seal.unlock(file,'next'),true);
 h.answers=[{action:'remove',current:'next'}];assert.deepEqual(await h.protect.manage(file),{action:'remove'});
 assert.equal(fs.readFileSync(file).subarray(0,2).toString(),'PK');assert.equal(seal.anyKeys(),false);
});

test('a project takes one password for everything in it',async t=>{
 const h=await setup(t),file=path.join(await fsp.realpath(h.dir),'P.nmpr');
 await require('../src/archive/nm-project.cjs').writeNew(file);
 const project=await h.projects.open(file),id=await project.createNote({name:TITLE});await (await project.openNote(id)).applyDocument({id,text:SECRET,meta:{},assets:{}});await h.projects.closeAll();
 h.answers=[{password:'pw',confirm:'pw'}];assert.deepEqual(await h.protect.manage(file),{action:'set'});
 assert.deepEqual(holds(h.dir,SECRET),[]);assert.deepEqual(holds(h.dir,TITLE),[]);
 seal.forgetAll();await assert.rejects(h.projects.open(file));
 h.answers=[{password:'pw'}];await h.protect.open(path.join(file,'notes',id+'.nm'));
 assert.match((await (await (await h.projects.open(file)).openNote(id)).document()).text,new RegExp(SECRET));
});
