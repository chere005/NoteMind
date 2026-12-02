'use strict';
// Sync with iCloud over real NoteMind folders (src/icloud-sync-host.cjs): what counts as a Notepad, Recently Deleted, iCloud
// placeholders, safe names, Markdown picture folders, unsaved edits, and two computers' folders (one comparing names as Windows
// does) kept the same through one fake CloudKit (test/icloud-fake-cloud.cjs), including a rename in case only on disk. Then the
// service (src/icloud-sync-service.cjs) as 1.6.0 left a computer, and the iCloud Drive copy waiting while sync is on.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createSync,parseSyncIndex,SYNC_INDEX}=require('../src/icloud-sync.cjs');
const {createSyncHost,digest,jsonStore}=require('../src/icloud-sync-host.cjs');
const {createSyncService}=require('../src/icloud-sync-service.cjs');
const {createICloudCopy}=require('../src/icloud-copy.cjs');
const {recordName:legacyRecordName}=require('../src/icloud-web.cjs');
const {sidecarFolder}=require('../src/markdown-files.cjs');
const {createFakeCloud}=require('./icloud-fake-cloud.cjs');

function folder(t,name){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-sync-'+name+'-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
const write=(root,rel,text)=>{const file=path.join(root,...rel.split('/'));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);return file;};
const read=(root,rel)=>{try{return fs.readFileSync(path.join(root,...rel.split('/')),'utf8');}catch{return null;}};
/** Every Notepad and picture file under a folder, '/'-separated, as spelled on disk. */
function tree(root){
 const out=[];
 const walk=(dir,rel)=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const inner=rel?rel+'/'+entry.name:entry.name;if(entry.isDirectory())walk(path.join(dir,entry.name),inner);else out.push(inner);}};
 walk(root,'');
 return out.sort();
}

/** One computer: a real NoteMind folder, NoteMind's delete standing in as a move into a recycle folder. */
function computer(t,cloud,name,{platform='win32',open=new Map(),legacyRemove=[]}={}){
 const notes=folder(t,name+'-notes'),data=folder(t,name+'-data'),bin=folder(t,name+'-bin'),deleted=[],discarded=[],downloads=[];
 const trash=async file=>{const target=path.join(bin,path.basename(file)+'-'+deleted.length);fs.renameSync(file,target);deleted.push({path:file,deletedAt:new Date().toISOString(),saved:target});};
 const discard=async file=>{fs.renameSync(file,path.join(bin,'picture-'+discarded.length+'-'+path.basename(file)));discarded.push(path.relative(notes,file).split(path.sep).join('/'));};
 const host=createSyncHost({notesFolder:notes,platform,trash,discard,download:file=>downloads.push(file),openState:file=>open.get(file)??null,deletedItems:async()=>deleted});
 const sync=createSync({host,cloud,store:jsonStore(path.join(data,'icloud-sync-state.json')),digest,device:name,legacyRemove});
 return {notes,data,bin,deleted,discarded,downloads,host,sync,open,trash};
}

test('a Notepad is a .nm, .wm, .md, .txt or .py in the NoteMind folder: not hidden files, temporaries, picture folders or NoteMind\'s working folders',async t=>{
 const notes=folder(t,'list');
 for(const rel of ['A.md','b/C.nm','b/D.wm','E.txt','F.py','G.png','.hidden.md','x.md.1234.tmp','Backups/Old.md','Pdf Markup/M.md','A.assets/inner.md','deep/one/two.md'])write(notes,rel,'x');
 write(notes,'.Evicted.md.icloud','placeholder');
 const host=createSyncHost({notesFolder:notes,platform:'win32',deletedItems:async()=>[{path:path.join(notes,'Gone.md'),deletedAt:'2026-12-01T00:00:00.000Z'},{path:path.join(notes,'Old Folder'),deletedAt:'2026-12-01T00:00:00.000Z'},{path:path.join(os.tmpdir(),'Elsewhere.md'),deletedAt:'x'}]});
 const listed=await host.list();
 assert.deepEqual(listed.filter(d=>!d.deleted&&!d.unavailable).map(d=>d.name).sort(),['A.md','E.txt','F.py','b/C.nm','b/D.wm','deep/one/two.md']);
 assert.deepEqual(listed.filter(d=>d.unavailable).map(d=>d.name),['Evicted.md'],'an evicted Notepad is unavailable, not gone');
 assert.deepEqual(listed.filter(d=>d.deleted).map(d=>[d.name,d.folder]),[['Gone.md',false],['Old Folder',true]],'Recently Deleted inside the folder only');
 assert.equal(listed.find(d=>d.name==='b/C.nm').key,'b/c.nm','Windows compares names without case');
 fs.rmSync(notes,{recursive:true,force:true});
 await assert.rejects(host.list(),error=>error.code==='UNAVAILABLE');
});

test('names from iCloud are made safe here: no climbing out, no hidden parts, no picture or working folder, a free name when taken',async t=>{
 const notes=folder(t,'names');
 const host=createSyncHost({notesFolder:notes,platform:'win32'});
 await host.list();
 const payload={bytes:new Uint8Array(Buffer.from('x')),companions:[]};
 assert.equal((await host.create({name:'../../escape.md',payload})).name,'escape.md');
 assert.equal((await host.create({name:'Backups/x.md',payload})).name,'Backups (synced)/x.md');
 assert.equal((await host.create({name:'.secret/y.md',payload})).name,'_secret/y.md');
 assert.equal((await host.create({name:'p.assets/z.md',payload})).name,'p.assets folder/z.md');
 assert.equal((await host.create({name:'Bad:Name?.md',payload})).name,'Bad-Name-.md');
 assert.equal((await host.create({name:'ESCAPE.md',payload})).name,'ESCAPE (2).md','another case of a taken name is taken on Windows');
 assert.deepEqual(tree(notes),['Backups (synced)/x.md','Bad-Name-.md','ESCAPE (2).md','_secret/y.md','escape.md','p.assets folder/z.md']);
 const listed=(await host.list()).map(d=>d.name).sort();
 assert.equal(listed.length,6,'everything created is listed again (nothing reads as deleted next pass)');
});

test('a write never lands over unsaved edits or a change made since the sync looked; deleting and renaming wait while the Notepad is open',async t=>{
 const notes=folder(t,'guard'),open=new Map(),trashed=[];
 const host=createSyncHost({notesFolder:notes,platform:'win32',openState:file=>open.get(file)??null,trash:async file=>{trashed.push(file);fs.rmSync(file);}});
 const file=write(notes,'A.md','mine');
 await host.list();
 const fingerprint=await host.fingerprint('a.md');
 const payload={bytes:new Uint8Array(Buffer.from('theirs')),companions:[]};
 open.set(file,'dirty');
 await assert.rejects(host.replace('a.md',{payload,name:'A.md'},{fingerprint}),error=>error.code==='BUSY');
 open.clear();
 fs.writeFileSync(file,'mine, edited');fs.utimesSync(file,new Date(),new Date(Date.now()+5000));
 await assert.rejects(host.replace('a.md',{payload,name:'A.md'},{fingerprint}),error=>error.code==='LOCAL_CHANGED');
 assert.equal(read(notes,'A.md'),'mine, edited');
 open.set(file,'clean');
 await assert.rejects(host.remove('a.md',{fingerprint:await host.fingerprint('a.md')}),error=>error.code==='BUSY');
 await assert.rejects(host.rename('a.md','B.md'),error=>error.code==='BUSY');
 open.clear();
 await host.remove('a.md',{fingerprint:await host.fingerprint('a.md')});
 assert.deepEqual(trashed,[file]);
});

test('two computers\' NoteMind folders: new, edited, renamed in case only on disk, moved, deleted to the recycle folder, a conflict keeps both, and pictures travel',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC',{platform:'win32'});
 write(mac.notes,'Ideas.md','# Ideas\n');
 write(mac.notes,'Work/Plan.txt','plan');
 const sidecar=sidecarFolder(path.join(mac.notes,'Trip.md'));
 write(mac.notes,'Trip.md','![x]('+sidecar+'/x.png)');
 write(mac.notes,sidecar+'/x.png','PNG');
 assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.deepEqual(tree(pc.notes),tree(mac.notes));
 assert.equal(read(pc.notes,sidecar+'/x.png'),'PNG');
 // Edited on the PC, back on the Mac.
 fs.writeFileSync(path.join(pc.notes,'Ideas.md'),'# Ideas\n\nmore\n');
 await pc.sync.run();await mac.sync.run();
 assert.equal(read(mac.notes,'Ideas.md'),'# Ideas\n\nmore\n');
 // Renamed in case only on the PC: the Mac's file takes the new spelling, nothing is deleted or doubled.
 fs.renameSync(path.join(pc.notes,'Ideas.md'),path.join(pc.notes,'IDEAS.md'));
 assert.equal((await pc.sync.run()).sent,1);
 await mac.sync.run();
 assert.ok(fs.readdirSync(mac.notes).includes('IDEAS.md'));
 assert.ok(!fs.readdirSync(mac.notes).includes('Ideas.md'));
 // Moved into a folder on the Mac.
 fs.mkdirSync(path.join(mac.notes,'Archive'));
 fs.renameSync(path.join(mac.notes,'Work','Plan.txt'),path.join(mac.notes,'Archive','Plan.txt'));
 await mac.sync.run();await pc.sync.run();
 assert.equal(read(pc.notes,'Archive/Plan.txt'),'plan');
 assert.equal(read(pc.notes,'Work/Plan.txt'),null);
 // Deleted in NoteMind on the PC: on the Mac it goes to the recycle folder (NoteMind's own delete), with its pictures.
 await pc.trash(path.join(pc.notes,'Trip.md'));fs.rmSync(path.join(pc.notes,sidecar),{recursive:true});
 await pc.sync.run();
 const arrived=await mac.sync.run();
 assert.equal(arrived.removed,1);
 assert.equal(read(mac.notes,'Trip.md'),null);
 assert.equal(mac.deleted.length,2,'the Notepad and its picture folder, both recoverable');
 // Changed on both: both kept.
 fs.writeFileSync(path.join(mac.notes,'IDEAS.md'),'mac');
 fs.writeFileSync(path.join(pc.notes,'IDEAS.md'),'pc');
 await mac.sync.run();
 const clash=await pc.sync.run();
 assert.equal(clash.conflicts.length,1);
 await mac.sync.run();
 assert.deepEqual(tree(mac.notes),tree(pc.notes));
 assert.equal(fs.readdirSync(pc.notes).filter(n=>/^IDEAS/.test(n)).length,2);
 // Nothing left to do on either side.
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
});

test('a picture iCloud Drive moved off this Mac (".x.png.icloud") holds its Markdown Notepad back whole: nothing goes up without it, and nothing is removed elsewhere',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const sidecar=sidecarFolder(path.join(mac.notes,'Trip.md'));
 write(mac.notes,'Trip.md','![x]('+sidecar+'/x.png) ![y]('+sidecar+'/y.png)');
 write(mac.notes,sidecar+'/x.png','PNG-X');write(mac.notes,sidecar+'/y.png','PNG-Y');
 assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.deepEqual((await pc.sync.run()).errors,[]);
 // Optimize Storage evicts y.png on the Mac, and the writing changes there too.
 fs.renameSync(path.join(mac.notes,sidecar,'y.png'),path.join(mac.notes,sidecar,'.y.png.icloud'));
 fs.writeFileSync(path.join(mac.notes,'Trip.md'),'![x]('+sidecar+'/x.png) ![y]('+sidecar+'/y.png) edited');
 const held=await mac.sync.run();
 assert.equal(held.sent,0,'nothing goes up while a picture is not here');
 assert.deepEqual(held.errors,[]);
 assert.deepEqual(mac.downloads,[path.join(mac.notes,sidecar,'y.png')],'iCloud Drive is asked for the picture');
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,sidecar+'/y.png'),'PNG-Y','the other computer keeps the picture');
 assert.deepEqual(pc.discarded,[]);
 // Back on the Mac: the edit goes up with both pictures.
 fs.rmSync(path.join(mac.notes,sidecar,'.y.png.icloud'));write(mac.notes,sidecar+'/y.png','PNG-Y');
 assert.equal((await mac.sync.run()).sent,1);
 await pc.sync.run();
 assert.match(read(pc.notes,'Trip.md'),/edited$/);
 assert.equal(read(pc.notes,sidecar+'/y.png'),'PNG-Y');
 // A picture removed in a later revision goes to the Recycle Bin / Trash on the other computer, never deleted outright.
 fs.rmSync(path.join(mac.notes,sidecar,'x.png'));
 assert.equal((await mac.sync.run()).sent,1);
 await pc.sync.run();
 assert.equal(read(pc.notes,sidecar+'/x.png'),null);
 assert.deepEqual(pc.discarded,[sidecar+'/x.png']);
});

test('a Markdown Notepad renamed in Finder or Explorer keeps the pictures its writing links to on every computer',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const sidecar=sidecarFolder(path.join(mac.notes,'Trip.md'));
 write(mac.notes,'Trip.md','![x]('+sidecar+'/x.png)');
 write(mac.notes,sidecar+'/x.png','PNG');
 await mac.sync.run();await pc.sync.run();
 fs.renameSync(path.join(mac.notes,'Trip.md'),path.join(mac.notes,'Trip 2024.md'));
 const renamed=await mac.sync.run();
 assert.deepEqual(renamed.errors,[]);
 assert.equal(renamed.sent,1);
 const entry=[...parseSyncIndex(cloud.record(SYNC_INDEX).fields.files).values()].find(e=>!e.deleted);
 assert.equal(entry.name,'Trip 2024.md');
 assert.deepEqual(entry.companions.map(c=>c[0]),[sidecar+'/x.png'],'the linked picture folder travels under its own name');
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,'Trip.md'),null);
 assert.equal(read(pc.notes,'Trip 2024.md'),'![x]('+sidecar+'/x.png)');
 assert.equal(read(pc.notes,sidecar+'/x.png'),'PNG','the picture the Notepad links to is still there');
 assert.deepEqual(pc.discarded,[]);
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
});

test('1.6.0 left this computer signed in: the service syncs from launch, removes what 1.6.0 published here, and the iCloud Drive copy waits while sync is on',async t=>{
 const cloud=createFakeCloud(),notes=folder(t,'svc-notes'),data=folder(t,'svc-data');
 write(notes,'Ideas.md','ideas');
 const old=legacyRecordName('Ideas.md');
 cloud.put(old,'NoteMindFile',{path:'Ideas.md',bytes:5,modified:1,sha256:'x',format:1,text:'ideas',meta:'{}'},{file:[Buffer.from('ideas')]});
 fs.writeFileSync(path.join(data,'icloud-web-state.json'),JSON.stringify({appleId:'_apple-a',records:{'Ideas.md':{name:old,size:5,mtime:1,listed:true}},index:'x',published:1}));
 const turned=[];
 const service=createSyncService({notesFolder:notes,dataDirectory:data,cloud,startMs:1,onSignedIn:on=>turned.push(on)});
 t.after(()=>service.dispose());
 assert.equal(service.isOn(),true,'on from launch: 1.6.0 was signed in here');
 const result=await service.now();
 assert.deepEqual(result.errors,[]);
 assert.equal(result.sent,1);
 assert.equal(cloud.record(old),null);
 assert.ok(!fs.existsSync(path.join(data,'icloud-web-state.json')),'1.6.0\'s state is retired once sync is in');
 assert.equal(service.status().files[path.join(notes,'Ideas.md')].state,'synced');
 // The iCloud Drive copy pauses while sync is on and carries on when it is off.
 const target=folder(t,'drive'),copy=createICloudCopy({home:folder(t,'home'),notesFolder:notes,target:path.join(target,'NoteMind'),iCloudRoot:target,prefsFile:path.join(data,'icloud-copy.json'),stateFile:path.join(data,'icloud-copy-state.json'),paused:()=>service.isOn()});
 await copy.setEnabled(true);
 assert.equal(copy.isPaused(),true);
 assert.deepEqual({...copy.status(),files:{...copy.status().files},drafts:{...copy.status().drafts}},{enabled:false,paused:true,files:{},drafts:{}});
 assert.ok(!fs.existsSync(path.join(target,'NoteMind','Ideas.md')),'nothing copied while paused');
 await service.signOut();
 assert.equal(service.isOn(),false);
 assert.deepEqual(turned,[false]);
 await copy.sweep();
 assert.equal(read(path.join(target,'NoteMind'),'Ideas.md'),'ideas','signed out, the iCloud Drive copy carries on');
});

test('a copy of a Markdown Notepad that stops linking the original\'s picture folder never takes the original\'s pictures, on any computer',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const trip=sidecarFolder(path.join(mac.notes,'Trip.md')),copy=sidecarFolder(path.join(mac.notes,'Trip copy.md'));
 write(mac.notes,'Trip.md','![a]('+trip+'/a.png) ![b]('+trip+'/b.png)');
 write(mac.notes,trip+'/a.png','PNG-A');write(mac.notes,trip+'/b.png','PNG-B');
 write(mac.notes,'Trip copy.md','![a]('+trip+'/a.png)');   // duplicated in Finder: links the original's folder
 assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,trip+'/b.png'),'PNG-B');
 // NoteMind saves the copy: its picture moves into its own folder and the link follows.
 write(mac.notes,copy+'/a.png','PNG-A');
 fs.writeFileSync(path.join(mac.notes,'Trip copy.md'),'![a]('+copy+'/a.png)');
 assert.equal((await mac.sync.run()).sent,1);
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,'Trip copy.md'),'![a]('+copy+'/a.png)');
 assert.equal(read(pc.notes,copy+'/a.png'),'PNG-A');
 assert.equal(read(pc.notes,trip+'/a.png'),'PNG-A','the original keeps its pictures');
 assert.equal(read(pc.notes,trip+'/b.png'),'PNG-B');
 assert.deepEqual(pc.discarded,[]);
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);}
 for(const side of [mac,pc]){assert.equal(read(side.notes,trip+'/a.png'),'PNG-A');assert.equal(read(side.notes,trip+'/b.png'),'PNG-B');assert.deepEqual(side.discarded,[]);}
});

test('a Notepad renamed and rewritten elsewhere removes pictures only from its own folders, never a folder its old text linked',async t=>{
 const notes=folder(t,'renamed-linked'),bin=folder(t,'renamed-linked-bin'),discarded=[];
 const discard=async file=>{fs.renameSync(file,path.join(bin,discarded.length+'-'+path.basename(file)));discarded.push(path.relative(notes,file).split(path.sep).join('/'));};
 const host=createSyncHost({notesFolder:notes,platform:'darwin',discard});
 const trip=sidecarFolder(path.join(notes,'Trip.md')),copy=sidecarFolder(path.join(notes,'Trip copy.md')),renamed=sidecarFolder(path.join(notes,'Beach.md'));
 write(notes,'Trip.md','![a]('+trip+'/a.png)');write(notes,trip+'/a.png','PNG-A');
 write(notes,'Trip copy.md','![a]('+trip+'/a.png) ![c]('+copy+'/c.png)');write(notes,copy+'/c.png','PNG-C');write(notes,copy+'/old.png','OLD');
 await host.list();
 const bytes=Buffer.from('![c]('+renamed+'/c.png)');
 await host.replace(host.fold('Trip copy.md'),{name:'Beach.md',payload:{bytes,companions:[{rel:renamed+'/c.png',bytes:Buffer.from('PNG-C')}]}});
 assert.equal(read(notes,'Beach.md'),'![c]('+renamed+'/c.png)');
 assert.equal(read(notes,renamed+'/c.png'),'PNG-C');
 assert.equal(read(notes,trip+'/a.png'),'PNG-A','the original keeps its picture');
 assert.deepEqual(discarded.sort(),[copy+'/c.png',copy+'/old.png'],'only the renamed Notepad\'s own old pictures go, to the Trash');
});

test('an old-layout picture folder two Notepads share by name ("A B.md", "A-B.md") is never removed, moved or emptied for the one that does not link it',async t=>{
 const setup=name=>{
  const notes=folder(t,name),bin=folder(t,name+'-bin'),discarded=[],trashed=[];
  const discard=async file=>{fs.renameSync(file,path.join(bin,discarded.length+'-'+path.basename(file)));discarded.push(path.relative(notes,file).split(path.sep).join('/'));};
  const trash=async file=>{fs.renameSync(file,path.join(bin,'t'+trashed.length+'-'+path.basename(file)));trashed.push(path.relative(notes,file).split(path.sep).join('/'));};
  const host=createSyncHost({notesFolder:notes,platform:'darwin',discard,trash});
  write(notes,'A-B.md','![x](A-B.assets/x.png)');write(notes,'A-B.assets/x.png','PNG-X');write(notes,'A B.md','plain');
  return {notes,discarded,trashed,host};
 };
 {const {notes,host,discarded}=setup('shared-read');await host.list();
  assert.deepEqual((await host.read(host.fold('A B.md'))).companions,[],'the plain Notepad does not carry the shared folder');
  assert.deepEqual((await host.read(host.fold('A-B.md'))).companions.map(c=>c.rel),['A-B.assets/x.png']);
  await host.replace(host.fold('A B.md'),{payload:{bytes:Buffer.from('edited'),companions:[]}});
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');assert.deepEqual(discarded,[]);}
 {const {notes,host,trashed}=setup('shared-remove');await host.list();
  await host.remove(host.fold('A B.md'));
  assert.deepEqual(trashed,['A B.md'],'only the Notepad goes to the Trash');
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');}
 {const {notes,host}=setup('shared-rename');await host.list();
  await host.rename(host.fold('A B.md'),'C.md');
  assert.equal(read(notes,'C.md'),'plain');
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X','the shared folder stays under its name');
  assert.equal(fs.existsSync(path.join(notes,'C.assets')),false);}
 {const {notes,host,discarded}=setup('shared-replace');await host.list();
  await host.replace(host.fold('A B.md'),{name:'C.md',payload:{bytes:Buffer.from('renamed'),companions:[]}});
  assert.equal(read(notes,'C.md'),'renamed');
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');assert.deepEqual(discarded,[]);}
 // Its own notemind.json names the owner: then it is that Notepad's, whichever shares the name.
 {const {notes,host,trashed}=setup('shared-source');write(notes,'A-B.assets/notemind.json',JSON.stringify({sourceName:'A B.md'}));await host.list();
  await host.remove(host.fold('A B.md'));
  assert.deepEqual(trashed.sort(),['A B.md','A-B.assets'].sort());}
 // Alone, the old-layout folder is still the Notepad's own.
 {const notes=folder(t,'alone'),bin=folder(t,'alone-bin'),trashed=[];
  const host=createSyncHost({notesFolder:notes,platform:'darwin',trash:async file=>{fs.renameSync(file,path.join(bin,trashed.length+'-'+path.basename(file)));trashed.push(path.basename(file));}});
  write(notes,'A B.md','plain');write(notes,'A-B.assets/y.png','PNG-Y');await host.list();
  assert.deepEqual((await host.read(host.fold('A B.md'))).companions.map(c=>c.rel),['A-B.assets/y.png']);
  await host.rename(host.fold('A B.md'),'C D.md');assert.equal(read(notes,'C-D.assets/y.png'),'PNG-Y');
  await host.remove(host.fold('C D.md'));assert.deepEqual(trashed,['C D.md','C-D.assets']);}
});

test('an old-layout picture folder stays shared while the other Notepad is evicted (".A-B.md.icloud"): never removed, moved or sent for "A B.md"',async t=>{
 const setup=name=>{
  const notes=folder(t,name),bin=folder(t,name+'-bin'),discarded=[],trashed=[];
  const discard=async file=>{fs.renameSync(file,path.join(bin,discarded.length+'-'+path.basename(file)));discarded.push(path.relative(notes,file).split(path.sep).join('/'));};
  const trash=async file=>{fs.renameSync(file,path.join(bin,'t'+trashed.length+'-'+path.basename(file)));trashed.push(path.relative(notes,file).split(path.sep).join('/'));};
  const host=createSyncHost({notesFolder:notes,platform:'darwin',discard,trash});
  write(notes,'.A-B.md.icloud','placeholder');write(notes,'A-B.assets/x.png','PNG-X');write(notes,'A B.md','plain');
  return {notes,discarded,trashed,host};
 };
 {const {host}=setup('evicted-read');const listed=await host.list();
  assert.ok(listed.some(e=>e.name==='A-B.md'&&e.unavailable));
  assert.deepEqual((await host.read(host.fold('A B.md'))).companions,[],'the evicted Notepad\'s pictures are not sent as this one\'s');}
 {const {notes,host,trashed}=setup('evicted-remove');await host.list();
  await host.remove(host.fold('A B.md'));
  assert.deepEqual(trashed,['A B.md'],'only the Notepad goes to the Trash');
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');}
 {const {notes,host}=setup('evicted-rename');await host.list();
  await host.rename(host.fold('A B.md'),'C.md');
  assert.equal(read(notes,'C.md'),'plain');
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X','the shared folder stays under its name');
  assert.equal(fs.existsSync(path.join(notes,'C.assets')),false);}
 {const {notes,host,discarded}=setup('evicted-replace');await host.list();
  await host.replace(host.fold('A B.md'),{payload:{bytes:Buffer.from('edited'),companions:[]}});
  await host.replace(host.fold('A B.md'),{name:'C.md',payload:{bytes:Buffer.from('renamed'),companions:[]}});
  assert.equal(read(notes,'C.md'),'renamed');
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');assert.deepEqual(discarded,[]);}
});

test('a revision renamed here that newly links another Notepad\'s picture folder never takes that Notepad\'s pictures',async t=>{
 const notes=folder(t,'renamed-new-link'),bin=folder(t,'renamed-new-link-bin'),discarded=[];
 const discard=async file=>{fs.renameSync(file,path.join(bin,discarded.length+'-'+path.basename(file)));discarded.push(path.relative(notes,file).split(path.sep).join('/'));};
 const host=createSyncHost({notesFolder:notes,platform:'darwin',discard});
 const trip=sidecarFolder(path.join(notes,'Trip.md'));
 write(notes,'Trip.md','![x]('+trip+'/x.png) ![p]('+trip+'/p.png)');write(notes,trip+'/x.png','PNG-X');write(notes,trip+'/p.png','PNG-P');
 write(notes,'Notes.md','old');
 await host.list();
 // Machine 1 renamed Notes.md, linked Trip's folder, and lists that folder as it had it (without p.png, added here since).
 const bytes=Buffer.from('![x]('+trip+'/x.png)');
 await host.replace(host.fold('Notes.md'),{name:'Notes 2.md',payload:{bytes,companions:[{rel:trip+'/x.png',bytes:Buffer.from('PNG-X')}]}});
 assert.equal(read(notes,'Notes 2.md'),'![x]('+trip+'/x.png)');
 assert.equal(read(notes,trip+'/p.png'),'PNG-P','Trip keeps the picture this revision never knew');
 assert.deepEqual(discarded,[]);
 // In place, the same: a folder only the revision names is not this Notepad's to empty.
 await host.replace(host.fold('Notes 2.md'),{payload:{bytes,companions:[{rel:trip+'/x.png',bytes:Buffer.from('PNG-X')}]}});
 assert.equal(read(notes,trip+'/p.png'),'PNG-P');assert.deepEqual(discarded,[]);
});
