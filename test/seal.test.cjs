'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const seal=require('../src/archive/nm-seal.cjs'),zip=require('../src/archive/nm-zip.cjs'),{NmSessions}=require('../src/archive/nm-session.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs'),nmproject=require('../src/archive/nm-project.cjs'),nmdoc=require('../src/archive/nm-document.cjs');
const tempDir=async t=>{const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'nm-seal-'));t.after(()=>{seal.forgetAll();return fsp.rm(dir,{recursive:true,force:true});});return dir;};
const everyFile=dir=>fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name));
const holds=(dir,needle)=>everyFile(dir).filter(file=>fs.readFileSync(file).includes(needle));
const SECRET='xylophone-secret-text',NAME='private-holiday-photo',PICTURE=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('zebra-picture-bytes'.repeat(20000))]);
const docOf=(id,text)=>({id,text:text+'\n\n![p](assets/'+NAME+'.png)\n',meta:{},assets:{['assets/'+NAME+'.png']:PICTURE.toString('base64')}});

test('envelope: round trip at block edges, wrong password, tampering and truncation',async t=>{
 const dir=await tempDir(t),file=path.join(dir,'f.bin');
 const salt=await seal.create('correct horse',{kdf:{logN:10,r:8,p:1}});seal.cover(file,salt);
 for(const size of [0,1,4095,4096,seal.BLOCK-8,seal.BLOCK-7,seal.BLOCK,seal.BLOCK*3+17,1024*1024+5]){
  const data=require('node:crypto').randomBytes(size);await seal.fsp.writeFile(file,data);
  assert.ok((await seal.fsp.readFile(file)).equals(data),'size '+size);assert.ok(seal.fs.readFileSync(file).equals(data));
  assert.equal((await seal.fsp.stat(file)).size,size);assert.equal(seal.fs.statSync(file).size,size);
  const raw=fs.readFileSync(file);assert.ok(raw.subarray(0,8).equals(seal.MAGIC));if(size>64)assert.equal(raw.indexOf(data.subarray(0,32)),-1);
 }
 const good=fs.readFileSync(file);
 seal.forgetAll();
 assert.equal(await seal.unlock(file,'wrong'),false);
 await assert.rejects(seal.fsp.readFile(file).then(b=>{if(b.subarray(0,8).equals(seal.MAGIC))throw Error('still sealed');}),/still sealed/);
 assert.equal(await seal.unlock(file,'correct horse'),true);
 const bad=Buffer.from(good);bad[good.length-40]^=1;fs.writeFileSync(file,bad);await assert.rejects(seal.fsp.readFile(file),/damaged/);
 fs.writeFileSync(file,good.subarray(0,48+seal.BLOCK+16));await assert.rejects(seal.fsp.readFile(file),/damaged/);
});

test('a key is held for eight hours from the password',async t=>{
 const dir=await tempDir(t),file=path.join(dir,'f.bin'),salt=await seal.create('pw',{kdf:{logN:10,r:8,p:1},now:1000});
 seal.cover(file,salt);await seal.fsp.writeFile(file,'x');
 assert.equal(seal.isUnlocked(salt,1000+seal.TTL_MS-1),true);assert.equal(seal.isUnlocked(salt,1000+seal.TTL_MS),false);
 assert.deepEqual(seal.expired(1000+seal.TTL_MS),[salt]);
});

test('a protected note: working copy and file hold no plaintext through edit, save and reopen',async t=>{
 const dir=await tempDir(t),file=path.join(dir,'Note.nm'),work=path.join(dir,'work');
 const open=()=>new NmSessions({workRoot:work,setTimer:()=>null,clearTimer:()=>{},tempDirectory:dir});
 let sessions=open();await sessions.save(docOf('3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a70',SECRET),file,{pack:true});await sessions.closeAll();
 assert.ok((await nmdoc.kind(file))==='v2');
 const salt=await seal.create('pw');await seal.rewrite(file,salt);
 assert.deepEqual(holds(dir,NAME),[]);assert.deepEqual(holds(dir,SECRET),[]);
 sessions=open();
 const {doc}=await sessions.openDocument(file);assert.match(doc.text,new RegExp(SECRET));
 assert.equal(Buffer.from(Object.values(doc.assets)[0],'base64').equals(PICTURE),true);
 const saved=await sessions.save({...doc,text:doc.text.replace(SECRET,SECRET+' edited')},file,{pack:false});
 assert.deepEqual(holds(dir,SECRET),[],'working copy before packing');assert.deepEqual(holds(dir,NAME),[]);
 await saved.session.pack({reason:'save'});await sessions.closeAll();
 assert.deepEqual(holds(dir,SECRET),[]);assert.ok(fs.readFileSync(file).subarray(0,8).equals(seal.MAGIC));
 seal.forgetAll();assert.equal(await nmdoc.kind(file),null,'locked: nothing readable');
 assert.equal(await seal.unlock(file,'pw'),true);
 sessions=open();const again=await sessions.openDocument(file);assert.match(again.doc.text,/secret-text edited/);await sessions.closeAll();
 await seal.rewrite(file,null);assert.ok(fs.readFileSync(file).subarray(0,2).toString()==='PK');
});

test('a protected note: unsaved changes are recovered after the password',async t=>{
 const dir=await tempDir(t),file=path.join(dir,'Note.nm'),work=path.join(dir,'work');
 const open=()=>new NmSessions({workRoot:work,setTimer:()=>null,clearTimer:()=>{},tempDirectory:dir});
 let sessions=open();await sessions.save(docOf('3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a71','first'),file,{pack:true});await sessions.closeAll();
 await seal.rewrite(file,await seal.create('pw'));
 sessions=open();const {doc}=await sessions.openDocument(file);
 await sessions.save({...doc,text:SECRET},file,{pack:false});   // then the process dies: no pack, no close
 for(const folder of fs.readdirSync(work))fs.rmSync(path.join(work,folder,'working.lock'),{force:true});
 seal.forgetAll();
 assert.equal((await nmdoc.scan(work))[0].status,'unreadable','without the password it is left alone');
 assert.equal(await seal.unlock(file,'pw'),true);
 const recovery=require('../src/archive/nm-recovery.cjs').createRecovery({workRoot:work,dialog:{showMessageBox:async()=>({response:0})}});
 const results=await recovery.beforeOpen(file);assert.equal(results[0].action,'pack');
 sessions=open();assert.match((await sessions.openDocument(file)).doc.text,new RegExp(SECRET));await sessions.closeAll();
 assert.deepEqual(holds(dir,SECRET),[]);
});

test('a protected project: tree, names and notes are hidden and still work',async t=>{
 const dir=await tempDir(t),file=path.join(dir,'P.nmpr'),work=path.join(dir,'work');
 await nmproject.writeNew(file);await seal.rewrite(file,await seal.create('pw'));
 const open=()=>new ProjectSessions({workRoot:work,setTimer:()=>null,clearTimer:()=>{},tempDirectory:dir});
 let sessions=open(),project=await sessions.open(file);
 const id=await project.createNote({name:'hidden-note-name'});await project.newGroup('hidden-group-name');
 const note=await project.openNote(id);await note.applyDocument(docOf(id,SECRET));
 assert.deepEqual(holds(dir,SECRET),[]);assert.deepEqual(holds(dir,'hidden-note-name'),[]);
 await project.pack({reason:'save'});await sessions.closeAll();
 for(const needle of [SECRET,NAME,'hidden-note-name','hidden-group-name',id,'project.json','document.md'])assert.deepEqual(holds(dir,needle),[],needle);
 sessions=open();project=await sessions.open(file);
 const rows=(await project.listing()).rows;assert.deepEqual(rows.map(row=>row.name),['hidden-note-name','hidden-group-name']);
 assert.match((await (await project.openNote(id)).document()).text,new RegExp(SECRET));
 const out=path.join(dir,'exported.nm');await project.exportNote(id,out);
 assert.ok(fs.readFileSync(out).subarray(0,8).equals(seal.MAGIC),'an exported note keeps the password');
 await sessions.closeAll();assert.deepEqual(holds(dir,SECRET),[]);
});
