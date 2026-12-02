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
 const notes=folder(t,name+'-notes'),data=folder(t,name+'-data'),bin=folder(t,name+'-bin'),deleted=[],downloads=[];
 const trash=async file=>{const target=path.join(bin,path.basename(file)+'-'+deleted.length);fs.renameSync(file,target);deleted.push({path:file,deletedAt:new Date().toISOString(),saved:target});};
 const host=createSyncHost({notesFolder:notes,platform,trash,download:file=>downloads.push(file),openState:file=>open.get(file)??null,deletedItems:async()=>deleted});
 const sync=createSync({host,cloud,store:jsonStore(path.join(data,'icloud-sync-state.json')),digest,device:name,legacyRemove});
 return {notes,data,bin,deleted,downloads,host,sync,open,trash};
}
/** Sync never deletes, trashes or moves a picture file: every file of `before` (tree) is still here, byte for byte. */
function kept(root,before,label){for(const [rel,bytes] of Object.entries(before))assert.equal(fs.existsSync(path.join(root,...rel.split('/')))?fs.readFileSync(path.join(root,...rel.split('/'))).toString('base64'):null,bytes,(label||'kept')+': '+rel);}
const pictures=root=>Object.fromEntries(tree(root).filter(rel=>/\.assets\//i.test(rel)).map(rel=>[rel,fs.readFileSync(path.join(root,...rel.split('/'))).toString('base64')]));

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
 // Deleted in NoteMind on the PC: on the Mac the Notepad file goes to the recycle folder (NoteMind's own delete); its picture
 // folder stays where it is, as NoteMind's own delete leaves it.
 await pc.trash(path.join(pc.notes,'Trip.md'));
 await pc.sync.run();
 const arrived=await mac.sync.run();
 assert.equal(arrived.removed,1);
 assert.equal(read(mac.notes,'Trip.md'),null);
 assert.equal(mac.deleted.length,1,'only the Notepad, recoverable');
 assert.equal(read(mac.notes,sidecar+'/x.png'),'PNG','its picture folder stays');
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

/** Does this folder's disk ignore case (as Mac and Windows disks do by default)? */
function caseInsensitive(dir){const probe=path.join(dir,'.Case-probe');fs.writeFileSync(probe,'');try{return fs.existsSync(path.join(dir,'.case-PROBE'));}finally{fs.rmSync(probe,{force:true});}}

test('a folder renamed in case only ("Work" to "work") converges: no Notepad goes back and forth, and a rename records the name as spelled on disk',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),other=computer(t,cloud,'Other',{platform:'darwin'});
 if(!caseInsensitive(mac.notes))return t.skip('this disk compares names with case');
 write(mac.notes,'Work/a.md','hello');
 await mac.sync.run();await other.sync.run();
 assert.equal(read(other.notes,'Work/a.md'),'hello');
 fs.renameSync(path.join(mac.notes,'Work'),path.join(mac.notes,'work'));   // Finder: the folder renamed in case only
 for(let i=0;i<4;i++){
  const a=await mac.sync.run(),b=await other.sync.run();
  assert.deepEqual([a.errors,b.errors],[[],[]]);
  assert.equal(a.sent+a.received+b.sent+b.received,0,'nothing goes back and forth (pass '+i+')');
 }
 assert.deepEqual(tree(mac.notes),['work/a.md']);assert.deepEqual(tree(other.notes),['Work/a.md']);
 // A rename to another case of the folder renames the file alone on disk: the name it gives back is the one on disk.
 await other.host.list();
 const at=await other.host.rename('work/a.md','work/A.md');
 assert.equal(at.name,'Work/A.md');
 assert.deepEqual(tree(other.notes),['Work/A.md']);
 assert.equal((await other.host.list()).find(d=>d.key===at.key).name,at.name);
});

test('a picture iCloud Drive moved off this Mac (".x.png.icloud") holds its Markdown Notepad back whole: nothing goes up without it, and nothing is removed anywhere',async t=>{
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
 // Back on the Mac: the edit goes up with both pictures.
 fs.rmSync(path.join(mac.notes,sidecar,'.y.png.icloud'));write(mac.notes,sidecar+'/y.png','PNG-Y');
 assert.equal((await mac.sync.run()).sent,1);
 await pc.sync.run();
 assert.match(read(pc.notes,'Trip.md'),/edited$/);
 assert.equal(read(pc.notes,sidecar+'/y.png'),'PNG-Y');
 // A picture removed in a later revision stays on the other computer (a stray is harmless), and its record stays in iCloud.
 fs.rmSync(path.join(mac.notes,sidecar,'x.png'));
 assert.equal((await mac.sync.run()).sent,1);
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,sidecar+'/x.png'),'PNG-X');
 assert.deepEqual(cloud.calls.remove,[],'no picture record is removed from iCloud');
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
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);}
 for(const side of [mac,pc]){assert.equal(read(side.notes,trip+'/a.png'),'PNG-A');assert.equal(read(side.notes,trip+'/b.png'),'PNG-B');}
});

test('a Notepad renamed and rewritten elsewhere removes no picture anywhere: its old folder stays and is copied to its new name',async t=>{
 const notes=folder(t,'renamed-linked');
 const host=createSyncHost({notesFolder:notes,platform:'darwin'});
 const trip=sidecarFolder(path.join(notes,'Trip.md')),copy=sidecarFolder(path.join(notes,'Trip copy.md')),renamed=sidecarFolder(path.join(notes,'Beach.md'));
 write(notes,'Trip.md','![a]('+trip+'/a.png)');write(notes,trip+'/a.png','PNG-A');
 write(notes,'Trip copy.md','![a]('+trip+'/a.png) ![c]('+copy+'/c.png)');write(notes,copy+'/c.png','PNG-C');write(notes,copy+'/old.png','OLD');
 await host.list();
 const bytes=Buffer.from('![c]('+renamed+'/c.png)');
 await host.replace(host.fold('Trip copy.md'),{name:'Beach.md',payload:{bytes,companions:[{rel:renamed+'/c.png',bytes:Buffer.from('PNG-C')}]}});
 assert.equal(read(notes,'Beach.md'),'![c]('+renamed+'/c.png)');
 assert.equal(read(notes,renamed+'/c.png'),'PNG-C');
 assert.equal(read(notes,trip+'/a.png'),'PNG-A','the original keeps its picture');
 assert.equal(read(notes,copy+'/c.png'),'PNG-C');assert.equal(read(notes,copy+'/old.png'),'OLD','the old name\'s folder stays');
 assert.equal(read(notes,renamed+'/old.png'),'OLD','what the revision does not list is copied with it, never lost');
});

test('an old-layout picture folder two Notepads share by name ("A B.md", "A-B.md") is never removed, moved or emptied for the one that does not link it',async t=>{
 const setup=name=>{
  const notes=folder(t,name),bin=folder(t,name+'-bin'),trashed=[];
  const trash=async file=>{fs.renameSync(file,path.join(bin,'t'+trashed.length+'-'+path.basename(file)));trashed.push(path.relative(notes,file).split(path.sep).join('/'));};
  const host=createSyncHost({notesFolder:notes,platform:'darwin',trash});
  write(notes,'A-B.md','![x](A-B.assets/x.png)');write(notes,'A-B.assets/x.png','PNG-X');write(notes,'A B.md','plain');
  return {notes,trashed,host};
 };
 {const {notes,host}=setup('shared-read');await host.list();
  assert.deepEqual((await host.read(host.fold('A B.md'))).companions,[],'the plain Notepad does not carry the shared folder');
  assert.deepEqual((await host.read(host.fold('A-B.md'))).companions.map(c=>c.rel),['A-B.assets/x.png']);
  await host.replace(host.fold('A B.md'),{payload:{bytes:Buffer.from('edited'),companions:[]}});
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');}
 {const {notes,host,trashed}=setup('shared-remove');await host.list();
  await host.remove(host.fold('A B.md'));
  assert.deepEqual(trashed,['A B.md'],'only the Notepad goes to the Trash');
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');}
 {const {notes,host}=setup('shared-rename');await host.list();
  await host.rename(host.fold('A B.md'),'C.md');
  assert.equal(read(notes,'C.md'),'plain');
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X','the shared folder stays under its name');
  assert.equal(fs.existsSync(path.join(notes,'C.assets')),false);}
 {const {notes,host}=setup('shared-replace');await host.list();
  await host.replace(host.fold('A B.md'),{name:'C.md',payload:{bytes:Buffer.from('renamed'),companions:[]}});
  assert.equal(read(notes,'C.md'),'renamed');
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');assert.equal(fs.existsSync(path.join(notes,'C.assets')),false);}
 // Its own notemind.json names the owner: a deletion still trashes only the Notepad file, its folder stays.
 {const {notes,host,trashed}=setup('shared-source');write(notes,'A-B.assets/notemind.json',JSON.stringify({sourceName:'A B.md'}));fs.writeFileSync(path.join(notes,'A-B.md'),'plain');await host.list();
  await host.remove(host.fold('A B.md'));
  assert.deepEqual(trashed,['A B.md']);assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');}
 // ...unless the other Notepad's writing links it: a notemind.json can be stale (a rename in Finder), a link is not.
 {const {notes,host,trashed}=setup('shared-source-linked');write(notes,'A-B.assets/notemind.json',JSON.stringify({sourceName:'A B.md'}));await host.list();
  await host.remove(host.fold('A B.md'));
  assert.deepEqual(trashed,['A B.md']);assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');}
 // Alone, the old-layout folder is still the Notepad's own: a rename copies it to the new name (the old one stays), a deletion
 // leaves it.
 {const notes=folder(t,'alone'),bin=folder(t,'alone-bin'),trashed=[];
  const host=createSyncHost({notesFolder:notes,platform:'darwin',trash:async file=>{fs.renameSync(file,path.join(bin,trashed.length+'-'+path.basename(file)));trashed.push(path.basename(file));}});
  write(notes,'A B.md','plain');write(notes,'A-B.assets/y.png','PNG-Y');await host.list();
  assert.deepEqual((await host.read(host.fold('A B.md'))).companions.map(c=>c.rel),['A-B.assets/y.png']);
  await host.rename(host.fold('A B.md'),'C D.md');assert.equal(read(notes,'C-D.assets/y.png'),'PNG-Y');assert.equal(read(notes,'A-B.assets/y.png'),'PNG-Y');
  await host.remove(host.fold('C D.md'));assert.deepEqual(trashed,['C D.md']);assert.equal(read(notes,'C-D.assets/y.png'),'PNG-Y');}
});

test('an old-layout picture folder stays shared while the other Notepad is evicted (".A-B.md.icloud"): never removed, moved or sent for "A B.md"',async t=>{
 const setup=name=>{
  const notes=folder(t,name),bin=folder(t,name+'-bin'),trashed=[];
  const trash=async file=>{fs.renameSync(file,path.join(bin,'t'+trashed.length+'-'+path.basename(file)));trashed.push(path.relative(notes,file).split(path.sep).join('/'));};
  const host=createSyncHost({notesFolder:notes,platform:'darwin',trash});
  write(notes,'.A-B.md.icloud','placeholder');write(notes,'A-B.assets/x.png','PNG-X');write(notes,'A B.md','plain');
  return {notes,trashed,host};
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
 {const {notes,host}=setup('evicted-replace');await host.list();
  await host.replace(host.fold('A B.md'),{payload:{bytes:Buffer.from('edited'),companions:[]}});
  await host.replace(host.fold('A B.md'),{name:'C.md',payload:{bytes:Buffer.from('renamed'),companions:[]}});
  assert.equal(read(notes,'C.md'),'renamed');
  assert.equal(read(notes,'A-B.assets/x.png'),'PNG-X');assert.equal(fs.existsSync(path.join(notes,'C.assets')),false);}
});

test('a revision renamed here that newly links another Notepad\'s picture folder never takes that Notepad\'s pictures',async t=>{
 const notes=folder(t,'renamed-new-link');
 const host=createSyncHost({notesFolder:notes,platform:'darwin'});
 const trip=sidecarFolder(path.join(notes,'Trip.md'));
 write(notes,'Trip.md','![x]('+trip+'/x.png) ![p]('+trip+'/p.png)');write(notes,trip+'/x.png','PNG-X');write(notes,trip+'/p.png','PNG-P');
 write(notes,'Notes.md','old');
 await host.list();
 // Machine 1 renamed Notes.md, linked Trip's folder, and lists that folder as it had it (without p.png, added here since).
 const bytes=Buffer.from('![x]('+trip+'/x.png)');
 await host.replace(host.fold('Notes.md'),{name:'Notes 2.md',payload:{bytes,companions:[{rel:trip+'/x.png',bytes:Buffer.from('PNG-X')}]}});
 assert.equal(read(notes,'Notes 2.md'),'![x]('+trip+'/x.png)');
 assert.equal(read(notes,trip+'/p.png'),'PNG-P','Trip keeps the picture this revision never knew');
 // In place, the same: a folder only the revision names is not this Notepad's to empty.
 await host.replace(host.fold('Notes 2.md'),{payload:{bytes,companions:[{rel:trip+'/x.png',bytes:Buffer.from('PNG-X')}]}});
 assert.equal(read(notes,trip+'/p.png'),'PNG-P');assert.equal(read(notes,trip+'/x.png'),'PNG-X');
});

/** Every file under one folder, byte for byte, to compare before and after. */
function snapshot(root,rel){const dir=path.join(root,...rel.split('/'));if(!fs.existsSync(dir))return null;return Object.fromEntries(tree(dir).map(inner=>[inner,fs.readFileSync(path.join(dir,...inner.split('/'))).toString('base64')]));}
/** The relative picture links of a Markdown Notepad, each with the file it reaches here (null when it reaches nothing). */
function links(root,name){
 const text=read(root,name),dir=path.dirname(path.join(root,...name.split('/')));
 return [...text.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map(m=>{const url=decodeURIComponent(m[1]);return [url,(()=>{try{return fs.readFileSync(path.join(dir,...url.split('/')),'utf8');}catch{return null;}})()];});
}
const meta=(id,sourceName,attachments={})=>JSON.stringify({sourceName,id,title:'',meta:{tags:[id+'-tag'],attachments},extraAssets:[]});
function oneHost(t,name,platform='darwin'){
 const notes=folder(t,name),bin=folder(t,name+'-bin'),trashed=[];
 const trash=async file=>{fs.renameSync(file,path.join(bin,'t'+trashed.length+'-'+path.basename(file)));trashed.push(path.relative(notes,file).split(path.sep).join('/'));};
 return {notes,trashed,host:createSyncHost({notesFolder:notes,platform,trash})};
}

test('a Notepad arriving under another local name (X.md is taken here) writes its pictures only into its own sidecar: X.md\'s folder and notemind.json stay byte for byte',async t=>{
 for(const layout of [2,undefined]){
  const {notes,host,trashed}=oneHost(t,'collide-'+layout);
  const x=sidecarFolder(path.join(notes,'X.md')),x2=sidecarFolder(path.join(notes,'X (2).md'));
  write(notes,'X.md','![a]('+x+'/a.png)');write(notes,x+'/a.png','MINE-A');write(notes,x+'/notemind.json',meta('mine','X.md',{[x+'/a.png']:{}}));
  const before=snapshot(notes,x);
  await host.list();
  // The other computer's X.md: its own sidecar has the same name as this X.md's.
  const payload={bytes:Buffer.from('![b]('+x+'/b.png) ![a]('+x+'/a.png)'),layout,from:'X.md',companions:[
   {rel:x+'/a.png',bytes:Buffer.from('THEIRS-A')},{rel:x+'/b.png',bytes:Buffer.from('THEIRS-B')},{rel:x+'/notemind.json',bytes:Buffer.from(meta('theirs','X.md',{[x+'/b.png']:{}}))}]};
  const made=await host.create({name:'X.md',payload});
  assert.equal(made.name,'X (2).md');assert.equal(made.rewritten,true);
  assert.deepEqual(snapshot(notes,x),before,'X.md\'s own folder, notemind.json included, is untouched');
  assert.equal(read(notes,'X.md'),'![a]('+x+'/a.png)');
  assert.deepEqual(links(notes,'X (2).md'),[[x2+'/b.png','THEIRS-B'],[x2+'/a.png','THEIRS-A']],'the new Notepad links its own pictures');
  const sidecar=JSON.parse(read(notes,x2+'/notemind.json'));
  assert.equal(sidecar.sourceName,'X (2).md');assert.equal(sidecar.id,'theirs');assert.deepEqual(Object.keys(sidecar.meta.attachments),[x2+'/b.png']);
  // Deleting X.md later trashes only the X.md file: its folder stays.
  await host.list();await host.remove(host.fold('X.md'));
  assert.deepEqual(trashed,['X.md']);assert.deepEqual(snapshot(notes,x),before);
  assert.equal(read(notes,x2+'/b.png'),'THEIRS-B');assert.equal(read(notes,x2+'/a.png'),'THEIRS-A');
 }
});

test('a Notepad renamed elsewhere onto a name taken here goes to "Trip (2).md" with its pictures in its own sidecar; Trip.md\'s folder stays byte for byte',async t=>{
 const {notes,host}=oneHost(t,'rename-taken');
 const trip=sidecarFolder(path.join(notes,'Trip.md')),notesFolder=sidecarFolder(path.join(notes,'Notes.md')),trip2=sidecarFolder(path.join(notes,'Trip (2).md'));
 write(notes,'Trip.md','![a]('+trip+'/a.png)');write(notes,trip+'/a.png','TRIP-A');write(notes,trip+'/notemind.json',meta('trip','Trip.md'));
 write(notes,'Notes.md','![n]('+notesFolder+'/n.png)');write(notes,notesFolder+'/n.png','NOTES-N');
 const before=snapshot(notes,trip);
 await host.list();
 // Elsewhere Notes.md became Trip.md (that computer had no Trip.md), its picture in that name's sidecar.
 const at=await host.replace(host.fold('Notes.md'),{name:'Trip.md',payload:{bytes:Buffer.from('![n]('+trip+'/n.png)'),layout:2,from:'Trip.md',
  companions:[{rel:trip+'/n.png',bytes:Buffer.from('NOTES-N')},{rel:trip+'/notemind.json',bytes:Buffer.from(meta('notes','Trip.md'))}]}});
 assert.equal(at.name,'Trip (2).md');
 assert.deepEqual(snapshot(notes,trip),before,'Trip.md\'s folder and notemind.json are untouched');
 assert.equal(read(notes,'Trip.md'),'![a]('+trip+'/a.png)');
 assert.deepEqual(links(notes,'Trip (2).md'),[[trip2+'/n.png','NOTES-N']]);
 assert.equal(JSON.parse(read(notes,trip2+'/notemind.json')).sourceName,'Trip (2).md');
 assert.equal(read(notes,'Notes.md'),null);
 assert.equal(read(notes,notesFolder+'/n.png'),'NOTES-N','the old name\'s own folder stays, its picture copied into the new folder');
});

test('a conflict copy keeps its pictures in its own sidecar on both computers; the Notepad it sits beside keeps its folder byte for byte',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const trip=sidecarFolder(path.join(mac.notes,'Trip.md'));
 write(mac.notes,'Trip.md','![a]('+trip+'/a.png)');write(mac.notes,trip+'/a.png','PNG-A');write(mac.notes,trip+'/notemind.json',meta('trip','Trip.md',{[trip+'/a.png']:{}}));
 await mac.sync.run();await pc.sync.run();
 // Both change it: the Mac adds a picture, the PC edits its writing and its metadata.
 write(mac.notes,trip+'/m.png','MAC-M');fs.writeFileSync(path.join(mac.notes,'Trip.md'),'![a]('+trip+'/a.png) ![m]('+trip+'/m.png)');
 fs.writeFileSync(path.join(pc.notes,'Trip.md'),'![a]('+trip+'/a.png) pc');write(pc.notes,trip+'/notemind.json',meta('trip-pc','Trip.md',{[trip+'/a.png']:{}}));
 await mac.sync.run();
 const pcBefore=snapshot(pc.notes,trip);
 const clash=await pc.sync.run();
 assert.deepEqual(clash.errors,[]);assert.equal(clash.conflicts.length,1);
 const copy=clash.conflicts[0].copy,copyFolder=sidecarFolder(path.join(pc.notes,copy));
 assert.deepEqual(snapshot(pc.notes,trip),pcBefore,'the PC\'s Trip.md folder is untouched by the copy');
 assert.equal(read(pc.notes,'Trip.md'),'![a]('+trip+'/a.png) pc');
 assert.deepEqual(links(pc.notes,copy),[[copyFolder+'/a.png','PNG-A'],[copyFolder+'/m.png','MAC-M']]);
 assert.equal(JSON.parse(read(pc.notes,copyFolder+'/notemind.json')).sourceName,path.basename(copy));
 // On the Mac: the PC's version over its Trip.md, the copy beside it with its own folder.
 assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.deepEqual(links(mac.notes,copy),[[copyFolder+'/a.png','PNG-A'],[copyFolder+'/m.png','MAC-M']]);
 assert.equal(read(mac.notes,'Trip.md'),'![a]('+trip+'/a.png) pc');
 assert.equal(JSON.parse(read(mac.notes,trip+'/notemind.json')).id,'trip-pc');
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
});

test('round trip with a rename in Finder: the picture folder left under the old name travels as the Notepad\'s own, and every computer, a new one too, ends with working links',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const old=sidecarFolder(path.join(mac.notes,'Trip.md')),now=sidecarFolder(path.join(mac.notes,'Trip 2024.md'));
 write(mac.notes,'Trip.md','![x]('+old+'/x.png)');write(mac.notes,old+'/x.png','PNG-X');write(mac.notes,old+'/notemind.json',meta('trip','Trip.md',{[old+'/x.png']:{}}));
 write(mac.notes,'Other.md','![o]('+old+'/x.png)');   // another Notepad linking that folder: never sends it as its own
 await mac.sync.run();await pc.sync.run();
 fs.renameSync(path.join(mac.notes,'Trip.md'),path.join(mac.notes,'Trip 2024.md'));
 assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.deepEqual(links(pc.notes,'Trip 2024.md'),[[old+'/x.png','PNG-X']]);
 // Edited on the PC: the Mac takes it, its pictures now in the sidecar for "Trip 2024.md", links pointed there.
 fs.writeFileSync(path.join(pc.notes,'Trip 2024.md'),'![x]('+old+'/x.png) from the PC');
 assert.equal((await pc.sync.run()).sent,1);
 assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.equal(read(mac.notes,'Trip 2024.md'),'![x]('+now+'/x.png) from the PC');
 assert.deepEqual(links(mac.notes,'Trip 2024.md'),[[now+'/x.png','PNG-X']]);
 assert.equal(JSON.parse(read(mac.notes,now+'/notemind.json')).sourceName,'Trip 2024.md');
 assert.deepEqual(Object.keys(JSON.parse(read(mac.notes,now+'/notemind.json')).meta.attachments),[now+'/x.png']);
 assert.equal(read(mac.notes,old+'/x.png'),'PNG-X','the old folder stays (Other.md still links it)');
 assert.deepEqual(links(mac.notes,'Other.md'),[[old+'/x.png','PNG-X']]);
 // A third computer joins: everything arrives with working links.
 const air=computer(t,cloud,'Air',{platform:'darwin'});
 assert.deepEqual((await air.sync.run()).errors,[]);
 assert.deepEqual(links(air.notes,'Trip 2024.md'),[[now+'/x.png','PNG-X']]);
 // Edited on the Mac: back on the PC in place, into its own sidecar.
 fs.writeFileSync(path.join(mac.notes,'Trip 2024.md'),'![x]('+now+'/x.png) from the Mac');
 assert.equal((await mac.sync.run()).sent,1);
 for(const side of [pc,air])assert.deepEqual((await side.sync.run()).errors,[]);
 for(const side of [mac,pc,air]){
  assert.equal(read(side.notes,'Trip 2024.md'),'![x]('+now+'/x.png) from the Mac');
  assert.deepEqual(links(side.notes,'Trip 2024.md'),[[now+'/x.png','PNG-X']]);
  assert.equal(read(side.notes,old+'/x.png')??'PNG-X','PNG-X');
 }
 for(const side of [mac,pc,air]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
});

test('a Notepad arriving under the name a rename in Finder left on an old-layout folder goes to "Untitled (2).md"; the renamed Notepad keeps its pictures on every computer',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 // 1.6.0's "Untitled.md", renamed in Finder to "Meeting.md": its pictures stay in "Untitled.assets", whose notemind.json still
 // names the old name.
 write(mac.notes,'Meeting.md','![p](Untitled.assets/pic.png) meeting');write(mac.notes,'Untitled.assets/pic.png','PIC');
 write(mac.notes,'Untitled.assets/notemind.json',JSON.stringify({sourceName:'Untitled.md'}));
 assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
 const meeting=sidecarFolder(path.join(pc.notes,'Meeting.md'));
 assert.deepEqual(links(pc.notes,'Meeting.md'),[[meeting+'/pic.png','PIC']]);
 // A new "Untitled.md" on the PC.
 write(pc.notes,'Untitled.md','new');
 assert.equal((await pc.sync.run()).sent,1);
 const arrived=await mac.sync.run();
 assert.deepEqual(arrived.errors,[]);
 assert.equal(read(mac.notes,'Untitled (2).md'),'new','the name whose old-layout folder is here is taken');
 assert.equal(read(mac.notes,'Untitled.md'),null);
 assert.equal(read(mac.notes,'Untitled.assets/pic.png'),'PIC');
 assert.equal(arrived.sent,0,'Meeting.md is not sent again without its pictures');
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
 // Deleted on the PC: the Mac trashes only that Notepad.
 await pc.trash(path.join(pc.notes,'Untitled.md'));
 await pc.sync.run();assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.equal(read(mac.notes,'Untitled (2).md'),null);
 assert.deepEqual(links(mac.notes,'Meeting.md'),[['Untitled.assets/pic.png','PIC']]);
 assert.deepEqual(links(pc.notes,'Meeting.md'),[[meeting+'/pic.png','PIC']]);
});

test('an old-layout folder another Notepad here links is never this Notepad\'s by name or notemind.json: not sent, removed, moved or emptied for it',async t=>{
 const setup=name=>{
  const one=oneHost(t,name);
  write(one.notes,'Meeting.md','![p](Untitled.assets/pic.png)');write(one.notes,'Untitled.assets/pic.png','PIC');
  write(one.notes,'Untitled.assets/notemind.json',JSON.stringify({sourceName:'Untitled.md'}));write(one.notes,'Untitled.md','new');
  return one;
 };
 {const {host}=setup('linked-read');await host.list();
  assert.deepEqual((await host.read(host.fold('Untitled.md'))).companions,[]);
  assert.deepEqual((await host.read(host.fold('Meeting.md'))).companions.map(c=>c.rel).sort(),['Untitled.assets/notemind.json','Untitled.assets/pic.png'],'the Notepad that links it sends it');}
 {const {notes,host,trashed}=setup('linked-remove');await host.list();
  await host.remove(host.fold('Untitled.md'));
  assert.deepEqual(trashed,['Untitled.md']);assert.equal(read(notes,'Untitled.assets/pic.png'),'PIC');}
 {const {notes,host}=setup('linked-rename');await host.list();
  await host.rename(host.fold('Untitled.md'),'Other.md');
  assert.equal(read(notes,'Untitled.assets/pic.png'),'PIC');assert.equal(fs.existsSync(path.join(notes,'Other.assets')),false);}
 {const {notes,host}=setup('linked-replace');await host.list();
  await host.replace(host.fold('Untitled.md'),{name:'Other.md',payload:{bytes:Buffer.from('renamed'),companions:[]}});
  assert.equal(read(notes,'Untitled.assets/pic.png'),'PIC');assert.equal(fs.existsSync(path.join(notes,'Other.assets')),false);}
 {const {host}=setup('linked-create');await host.list();
  fs.rmSync(path.join(host.fileOf('Untitled.md')));await host.list();
  assert.equal((await host.create({name:'Untitled.md',payload:{bytes:Buffer.from('x'),companions:[]}})).name,'Untitled (2).md');}
});

test('a revision never empties a sidecar: pictures it neither carries nor links stay where they are',async t=>{
 const {notes,host}=oneHost(t,'unplaced');
 const meeting=sidecarFolder(path.join(notes,'Meeting.md'));
 write(notes,'Meeting.md','![p]('+meeting+'/pic.png) ![q]('+meeting+'/gone.png)');write(notes,meeting+'/pic.png','PIC');write(notes,meeting+'/gone.png','GONE');write(notes,meeting+'/loose.png','LOOSE');
 await host.list();
 await host.replace(host.fold('Meeting.md'),{name:'Meeting.md',payload:{bytes:Buffer.from('![p](Untitled.assets/pic.png) edited'),layout:2,from:'Meeting.md',companions:[]}});
 const before={[meeting+'/pic.png']:Buffer.from('PIC').toString('base64'),[meeting+'/gone.png']:Buffer.from('GONE').toString('base64'),[meeting+'/loose.png']:Buffer.from('LOOSE').toString('base64')};
 kept(notes,before);
 // A revision whose writing links nothing at all: every picture still stays.
 await host.replace(host.fold('Meeting.md'),{name:'Meeting.md',payload:{bytes:Buffer.from('plain'),layout:2,from:'Meeting.md',companions:[]}});
 assert.equal(read(notes,'Meeting.md'),'plain');
 kept(notes,before);
});

test('an upgraded old-layout Notepad edited back and forth sends one copy of each picture, from the sidecar; the old folder stays where it was',async t=>{
 for(const name of ['Trip.md','A B.md']){
  const cloud=createFakeCloud();
  const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
  const old=name==='Trip.md'?'Trip.assets':'A-B.assets',side=sidecarFolder(path.join(mac.notes,name));
  write(mac.notes,name,'![p]('+old+'/photo.png) v0');write(mac.notes,old+'/photo.png','PHOTO');
  assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
  for(let round=1;round<=3;round++){
   for(const [from,to] of [[pc,mac],[mac,pc]]){
    const file=path.join(from.notes,name);
    fs.writeFileSync(file,fs.readFileSync(file,'utf8')+' '+round);fs.utimesSync(file,new Date(),new Date(Date.now()+round*10000+(from===mac?5000:0)));
    const sent=await from.sync.run();assert.deepEqual(sent.errors,[]);assert.equal(sent.sent,1);
    assert.deepEqual((await to.sync.run()).errors,[]);
   }
  }
  assert.deepEqual(tree(mac.notes),[name,old+'/photo.png',side+'/photo.png'].sort(),name+': the old folder stays on the Mac');
  assert.deepEqual(tree(pc.notes),[name,side+'/photo.png'].sort(),name+': one copy of the picture, in the sidecar');
  for(const side_ of [mac,pc])assert.deepEqual(links(side_.notes,name),[[side+'/photo.png','PHOTO']]);
  const entry=[...parseSyncIndex(cloud.record(SYNC_INDEX).fields.files).values()][0];
  assert.deepEqual(entry.companions.map(c=>c[0]),[side+'/photo.png'],'the picture is sent once, from the sidecar');
  for(const side_ of [mac,pc]){const quiet=await side_.sync.run();assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
 }
});

test('the same picture sent from the old-layout folder and the sidecar is placed once',async t=>{
 const {notes,host}=oneHost(t,'same-bytes');
 const side=sidecarFolder(path.join(notes,'Trip.md'));
 await host.list();
 const made=await host.create({name:'Trip.md',payload:{bytes:Buffer.from('![a]('+side+'/photo.png) ![b](Trip.assets/photo.png) ![c](Trip.assets/other.png)'),layout:2,from:'Trip.md',companions:[
  {rel:side+'/photo.png',bytes:Buffer.from('PHOTO')},{rel:'Trip.assets/photo.png',bytes:Buffer.from('PHOTO')},{rel:'Trip.assets/other.png',bytes:Buffer.from('OTHER')}]}});
 assert.equal(made.name,'Trip.md');
 assert.deepEqual(tree(notes),[side+'/other.png',side+'/photo.png','Trip.md'].sort());
 assert.deepEqual(links(notes,'Trip.md'),[[side+'/photo.png','PHOTO'],[side+'/photo.png','PHOTO'],[side+'/other.png','OTHER']]);
});

test('a Notepad that took a revision never reads as changed here without an edit, whatever folder it keeps beside it',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 write(mac.notes,'Plain.md','v0');write(mac.notes,'Plain.assets/x.png','X');
 await mac.sync.run();await pc.sync.run();
 // The PC drops the picture and edits: the Mac keeps its old-layout folder (the revision does not hold that picture).
 const side=sidecarFolder(path.join(pc.notes,'Plain.md'));
 fs.rmSync(path.join(pc.notes,side),{recursive:true});fs.writeFileSync(path.join(pc.notes,'Plain.md'),'v1');
 assert.equal((await pc.sync.run()).sent,1);
 assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.equal(read(mac.notes,'Plain.md'),'v1');
 const file=path.join(mac.notes,'Plain.md');fs.utimesSync(file,new Date(),new Date(Date.now()+60000));
 const touched=await mac.sync.run();
 assert.deepEqual(touched.errors,[]);assert.equal(touched.sent,0,'a touch is not a revision');
});

test('a rename in Finder there and back keeps the original name on the other computer',async t=>{
 {const {notes,host}=oneHost(t,'there-and-back');
  const x=sidecarFolder(path.join(notes,'X.md'));
  write(notes,'X.md','![x]('+x+'/p.png)');write(notes,x+'/p.png','PNG');
  await host.list();
  assert.equal((await host.rename(host.fold('X.md'),'Y.md')).name,'Y.md');
  await host.list();
  assert.equal((await host.rename(host.fold('Y.md'),'X.md')).name,'X.md');
  assert.deepEqual(links(notes,'X.md'),[[x+'/p.png','PNG']]);}
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const x=sidecarFolder(path.join(mac.notes,'X.md'));
 write(mac.notes,'X.md','![x]('+x+'/p.png)');write(mac.notes,x+'/p.png','PNG');
 await mac.sync.run();await pc.sync.run();
 fs.renameSync(path.join(mac.notes,'X.md'),path.join(mac.notes,'Y.md'));
 await mac.sync.run();assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,'Y.md'),'![x]('+x+'/p.png)');
 fs.renameSync(path.join(mac.notes,'Y.md'),path.join(mac.notes,'X.md'));
 await mac.sync.run();assert.deepEqual((await pc.sync.run()).errors,[]);
 const y=sidecarFolder(path.join(pc.notes,'Y.md'));
 assert.deepEqual(tree(pc.notes),['X.md',x+'/p.png',y+'/p.png'].sort(),'the copy made for Y.md stays (a stray, never a loss)');
 assert.deepEqual(links(pc.notes,'X.md'),[[x+'/p.png','PNG']]);
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
});

// Sync never deletes, trashes or moves a picture or picture folder (owners' notes are irreplaceable): the regressions below each
// lost pictures in an earlier build.
test('a Markdown Notepad moved into a subfolder on one computer keeps working links on both, nothing is trashed, and iCloud keeps every picture record',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const x=sidecarFolder(path.join(mac.notes,'X.md'));
 write(mac.notes,'X.md','![p]('+x+'/p.png)');write(mac.notes,x+'/p.png','PNG-P');write(mac.notes,x+'/notemind.json',meta('x','X.md',{[x+'/p.png']:{}}));
 assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
 // Moved into Sub/ on the PC with its folder (as NoteMind or Finder moves it).
 fs.mkdirSync(path.join(pc.notes,'Sub'));
 fs.renameSync(path.join(pc.notes,'X.md'),path.join(pc.notes,'Sub','X.md'));fs.renameSync(path.join(pc.notes,x),path.join(pc.notes,'Sub',x));
 assert.deepEqual((await pc.sync.run()).errors,[]);
 const arrived=await mac.sync.run();
 assert.deepEqual(arrived.errors,[]);
 assert.equal(read(mac.notes,'X.md'),null);
 assert.deepEqual(links(mac.notes,'Sub/X.md'),[[x+'/p.png','PNG-P']],'the Mac\'s copy links resolve in Sub/');
 assert.equal(read(mac.notes,x+'/p.png'),'PNG-P','the folder at the old place stays (copied, never moved)');
 // Edited on the Mac, then on the PC: pictures resolve on both and nothing goes to the Trash anywhere.
 fs.writeFileSync(path.join(mac.notes,'Sub','X.md'),'![p]('+x+'/p.png) mac edit');
 assert.equal((await mac.sync.run()).sent,1);
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.deepEqual(links(pc.notes,'Sub/X.md'),[[x+'/p.png','PNG-P']]);
 assert.equal(read(pc.notes,'Sub/'+x+'/notemind.json')!==null,true,'the PC keeps its metadata');
 fs.writeFileSync(path.join(pc.notes,'Sub','X.md'),'![p]('+x+'/p.png) pc edit');
 assert.equal((await pc.sync.run()).sent,1);
 assert.deepEqual((await mac.sync.run()).errors,[]);
 for(const side of [mac,pc]){
  assert.match(read(side.notes,'Sub/X.md'),/pc edit$/);
  assert.deepEqual(links(side.notes,'Sub/X.md'),[[x+'/p.png','PNG-P']]);
  assert.deepEqual(side.deleted,[],'nothing trashed');
  assert.deepEqual(fs.readdirSync(side.bin),[]);
 }
 assert.deepEqual(cloud.calls.remove,[],'no record is removed from iCloud');
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
});

test('a Markdown Notepad renamed in Finder whose sidecar holds files its writing does not link (notemind.json, an attachment): they go with it and stay everywhere',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const old=sidecarFolder(path.join(mac.notes,'Lecture.md')),now=sidecarFolder(path.join(mac.notes,'Lecture 1.md'));
 write(mac.notes,'Lecture.md','notes, no links');write(mac.notes,old+'/notemind.json',meta('lecture','Lecture.md',{[old+'/slides.pdf']:{}}));write(mac.notes,old+'/slides.pdf','PDF');
 assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,old+'/slides.pdf'),'PDF');
 const pcBefore=pictures(pc.notes),macBefore=pictures(mac.notes);
 fs.renameSync(path.join(mac.notes,'Lecture.md'),path.join(mac.notes,'Lecture 1.md'));
 assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.equal(read(mac.notes,now+'/slides.pdf'),'PDF','the attachment is copied to the new name\'s sidecar here');
 assert.equal(JSON.parse(read(mac.notes,now+'/notemind.json')).sourceName,'Lecture 1.md','and its metadata names the new file');
 const entry=[...parseSyncIndex(cloud.record(SYNC_INDEX).fields.files).values()].find(e=>!e.deleted);
 assert.equal(entry.name,'Lecture 1.md');
 assert.deepEqual(entry.companions.map(c=>c[0]).sort(),[now+'/notemind.json',now+'/slides.pdf'],'they go up with it');
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,'Lecture 1.md'),'notes, no links');
 assert.equal(read(pc.notes,now+'/slides.pdf'),'PDF');
 assert.equal(JSON.parse(read(pc.notes,now+'/notemind.json')).sourceName,'Lecture 1.md');
 kept(pc.notes,pcBefore,'PC');kept(mac.notes,macBefore,'Mac');
 for(const side of [mac,pc])assert.deepEqual(fs.readdirSync(side.bin),[]);
 assert.deepEqual(cloud.calls.remove,[]);
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
});

test('renamed and edited elsewhere, or deleted elsewhere: an old-layout folder here, with files never sent, stays whole',async t=>{
 for(const what of ['rename','delete']){
  const cloud=createFakeCloud();
  const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
  const side=sidecarFolder(path.join(mac.notes,'X.md'));
  // An old-layout Notepad already saved by this NoteMind: links into its sidecar, X.assets still holds a scan only this Mac has.
  write(mac.notes,'X.md','![p]('+side+'/p.png)');write(mac.notes,side+'/p.png','PNG-P');
  write(mac.notes,'X.assets/notemind.json',JSON.stringify({sourceName:'X.md'}));write(mac.notes,'X.assets/scan-only-here.jpg','SCAN');
  assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
  assert.equal(read(pc.notes,'X.assets/scan-only-here.jpg'),null,'never sent: only the Mac has it');
  const before=pictures(mac.notes);
  if(what==='rename'){
   const y=sidecarFolder(path.join(pc.notes,'Y.md'));
   // Renamed (sent), then edited (sent) on the PC before the Mac syncs: the Mac gets both at once.
   fs.renameSync(path.join(pc.notes,'X.md'),path.join(pc.notes,'Y.md'));
   assert.deepEqual((await pc.sync.run()).errors,[]);
   fs.renameSync(path.join(pc.notes,side),path.join(pc.notes,y));fs.writeFileSync(path.join(pc.notes,'Y.md'),'![p]('+y+'/p.png) edited');
  }else await pc.trash(path.join(pc.notes,'X.md'));
  assert.deepEqual((await pc.sync.run()).errors,[]);
  const arrived=await mac.sync.run();
  assert.deepEqual(arrived.errors,[]);
  kept(mac.notes,before,what);
  assert.equal(read(mac.notes,'X.md'),null);
  if(what==='rename'){
   const y=sidecarFolder(path.join(mac.notes,'Y.md'));
   assert.deepEqual(links(mac.notes,'Y.md'),[[y+'/p.png','PNG-P']]);
   assert.equal(read(mac.notes,'Y.assets/scan-only-here.jpg'),'SCAN','its own old-layout folder is copied to the new name');
   assert.deepEqual(mac.deleted,[]);
  }else{
   assert.equal(arrived.removed,1);
   assert.deepEqual(mac.deleted.map(d=>path.basename(d.path)),['X.md'],'only the Notepad file goes to the Trash');
  }
 }
});

test('a deletion from another computer moves only the Notepad file to the Trash: its sidecar and old-layout folders stay',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const trip=sidecarFolder(path.join(mac.notes,'Trip.md'));
 write(mac.notes,'Trip.md','![a]('+trip+'/a.png) ![b](Trip.assets/b.png)');write(mac.notes,trip+'/a.png','A');write(mac.notes,'Trip.assets/b.png','B');write(mac.notes,trip+'/notemind.json',meta('trip','Trip.md'));
 assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
 const macBefore=pictures(mac.notes);
 await pc.trash(path.join(pc.notes,'Trip.md'));
 await pc.sync.run();
 const arrived=await mac.sync.run();
 assert.equal(arrived.removed,1);
 assert.equal(read(mac.notes,'Trip.md'),null);
 assert.deepEqual(mac.deleted.map(d=>path.basename(d.path)),['Trip.md']);
 kept(mac.notes,macBefore,'Mac');
 assert.deepEqual(cloud.calls.remove,[],'its picture records stay in iCloud too');
});

test('a Notepad that arrived under a taken name ("Todo (2).md") keeps that name through every edit elsewhere, and takes them while open',async t=>{
 const cloud=createFakeCloud(),open=new Map();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC',{open});
 write(mac.notes,'Todo.md','mac todo');write(pc.notes,'TODO.md','pc todo');
 assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,'Todo (2).md'),'mac todo');
 open.set(path.join(pc.notes,'Todo (2).md'),'clean');
 for(let round=1;round<=4;round++){
  const file=path.join(mac.notes,'Todo.md');fs.writeFileSync(file,'mac todo '+round);fs.utimesSync(file,new Date(),new Date(Date.now()+round*10000));
  assert.equal((await mac.sync.run()).sent,1);
  const pass=await pc.sync.run();
  assert.deepEqual(pass.errors,[]);assert.equal(pass.waiting,0,'open without edits, it takes the edit');
  assert.equal(read(pc.notes,'Todo (2).md'),'mac todo '+round);
  assert.deepEqual(tree(pc.notes),['TODO.md','Todo (2).md']);
 }
 assert.deepEqual(tree(mac.notes),['TODO (2).md','Todo.md']);
 assert.equal(read(mac.notes,'Todo.md'),'mac todo 4','the Mac\'s name is never changed by the PC\'s');
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
});

test('a Notepad whose name cleanName changes ("Meeting 12:01.md") syncs once, then a quiet pass writes nothing, and the other computer\'s name does not churn',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 write(mac.notes,'Meeting 12:01.md','minutes');
 assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,'Meeting 12-01.md'),'minutes');
 for(const side of [mac,pc,mac,pc]){
  const saves=cloud.calls.save.length,quiet=await side.sync.run();
  assert.deepEqual(quiet.errors,[]);assert.equal(cloud.calls.save.length,saves,'nothing is saved on a quiet pass');
 }
 fs.writeFileSync(path.join(pc.notes,'Meeting 12-01.md'),'minutes, edited');
 await pc.sync.run();assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.equal(read(mac.notes,'Meeting 12:01.md'),'minutes, edited','the Mac keeps its own spelling');
 for(const side of [mac,pc]){const saves=cloud.calls.save.length;await side.sync.run();assert.equal(cloud.calls.save.length,saves);}
});

test('a Notepad renamed elsewhere while it is evicted here (".Y.md.icloud") is never sent as deleted, and is the same Notepad once it is back',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 write(mac.notes,'X.md','writing');
 assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
 // The PC renames it; on the Mac iCloud Drive applies the rename to an evicted file.
 fs.renameSync(path.join(pc.notes,'X.md'),path.join(pc.notes,'Y.md'));
 assert.deepEqual((await pc.sync.run()).errors,[]);
 fs.rmSync(path.join(mac.notes,'X.md'));write(mac.notes,'.Y.md.icloud','placeholder');
 const held=await mac.sync.run();
 assert.deepEqual(held.errors,[]);
 const entry=[...parseSyncIndex(cloud.record(SYNC_INDEX).fields.files).values()][0];
 assert.equal(entry.deleted,false,'the rename is not overwritten by a deletion');assert.equal(entry.name,'Y.md');
 assert.equal(read(mac.notes,'Y (2).md'),null,'nothing brought in twice');
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.equal(read(pc.notes,'Y.md'),'writing');assert.deepEqual(pc.deleted,[]);
 // Downloaded again: one Notepad, nothing sent or removed.
 fs.rmSync(path.join(mac.notes,'.Y.md.icloud'));write(mac.notes,'Y.md','writing');
 const back=await mac.sync.run();
 assert.deepEqual(back.errors,[]);assert.equal(back.removed,0);
 assert.deepEqual(tree(mac.notes),['Y.md']);
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
 assert.equal([...parseSyncIndex(cloud.record(SYNC_INDEX).fields.files).values()].filter(e=>!e.deleted).length,1);
});

test('a rename from elsewhere seen half-way (the old name gone here, the new one not here yet) is never sent as deleted',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 write(mac.notes,'X.md','writing');
 assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
 fs.renameSync(path.join(pc.notes,'X.md'),path.join(pc.notes,'Y.md'));
 assert.deepEqual((await pc.sync.run()).errors,[]);
 fs.rmSync(path.join(mac.notes,'X.md'));   // iCloud Drive (Desktop & Documents) removed the old name; the new one is still on its way
 assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.equal([...parseSyncIndex(cloud.record(SYNC_INDEX).fields.files).values()][0].deleted,false);
 write(mac.notes,'Y.md','writing');
 const back=await mac.sync.run();
 assert.deepEqual(back.errors,[]);
 assert.deepEqual(tree(mac.notes),['Y.md']);assert.deepEqual(tree(pc.notes),['Y.md']);
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
 assert.equal([...parseSyncIndex(cloud.record(SYNC_INDEX).fields.files).values()].filter(e=>!e.deleted).length,1);
});

/** NoteMind's own File > Move / Rename (src/file-actions.cjs): markdown-files.copy with move, which rewrites the picture links to the new name's sidecar. */
const noteMindMove=(root,from,to)=>{fs.mkdirSync(path.dirname(path.join(root,...to.split('/'))),{recursive:true});return require('../src/markdown-files.cjs').copy(path.join(root,...from.split('/')),path.join(root,...to.split('/')),{move:true});};

test('Markdown Notepads with pictures moved in NoteMind (picture links rewritten) sync as renames, never as deletions plus new Notepads',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const names=['A','B','C','D'];
 for(const name of names){
  const side=sidecarFolder(path.join(mac.notes,name+'.md'));
  write(mac.notes,name+'.md','# '+name+'\n\n![p]('+side+'/p.png)\n');write(mac.notes,side+'/p.png','PNG '+name);write(mac.notes,side+'/notemind.json',meta('doc-'+name,name+'.md'));
 }
 assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
 const before=pictures(pc.notes);
 // State from a build before shapes were kept: found by NoteMind's id alone.
 const stateFile=path.join(mac.data,'icloud-sync-state.json'),saved=JSON.parse(fs.readFileSync(stateFile,'utf8'));
 for(const account of Object.values(saved.accounts))for(const doc of Object.values(account.docs))delete doc.shape;
 fs.writeFileSync(stateFile,JSON.stringify(saved));
 for(const name of names)await noteMindMove(mac.notes,name+'.md','Sub/'+name+' moved.md');
 const moved=await mac.sync.run();
 assert.deepEqual(moved.errors,[],'four moves at once are not "went missing"');assert.equal(moved.held,0);
 const received=await pc.sync.run();
 assert.deepEqual(received.errors,[]);assert.equal(received.removed,0);
 assert.deepEqual(pc.deleted,[],'nothing sent to the Trash on the other computer');
 for(const name of names){
  assert.equal(read(pc.notes,name+'.md'),null,'the Notepad file moved');
  assert.match(read(pc.notes,'Sub/'+name+' moved.md'),new RegExp('# '+name));
 }
 kept(pc.notes,before,'old sidecar folders stay');
 const live=[...parseSyncIndex(cloud.record(SYNC_INDEX).fields.files).values()].filter(e=>!e.deleted);
 assert.equal(live.length,4,'the same four Notepads, renamed');
 assert.deepEqual(live.map(e=>e.name).sort(),names.map(n=>'Sub/'+n+' moved.md'));
 for(const side of [mac,pc]){const quiet=await side.sync.run();assert.deepEqual(quiet.errors,[]);assert.equal(quiet.sent+quiet.received+quiet.removed,0);}
});

test('a Markdown Notepad without a NoteMind id moved in NoteMind is still found by its writing with pictures by content',async t=>{
 const cloud=createFakeCloud();
 const mac=computer(t,cloud,'Mac',{platform:'darwin'}),pc=computer(t,cloud,'PC');
 const side=sidecarFolder(path.join(mac.notes,'X.md'));
 write(mac.notes,'X.md','# X\n\n![p]('+side+'/p.png)\n');write(mac.notes,side+'/p.png','PNG fake');
 assert.deepEqual((await mac.sync.run()).errors,[]);assert.deepEqual((await pc.sync.run()).errors,[]);
 const id=[...parseSyncIndex(cloud.record(SYNC_INDEX).fields.files).keys()][0];
 await noteMindMove(mac.notes,'X.md','Sub/Y.md');
 assert.deepEqual((await mac.sync.run()).errors,[]);
 const received=await pc.sync.run();
 assert.deepEqual(received.errors,[]);assert.equal(received.removed,0);assert.deepEqual(pc.deleted,[]);
 assert.equal(read(pc.notes,'X.md'),null);assert.match(read(pc.notes,'Sub/Y.md'),/# X/);
 const entries=parseSyncIndex(cloud.record(SYNC_INDEX).fields.files);
 assert.deepEqual([...entries.keys()],[id],'the same Notepad, renamed');assert.equal(entries.get(id).deleted,false);assert.equal(entries.get(id).name,'Sub/Y.md');
});

test('a Markdown Notepad received under another name keeps its PDF ink: the paths inside {ink=…} follow the picture folder',async t=>{
 const notes=folder(t,'ink'),host=createSyncHost({notesFolder:notes,platform:'darwin'});
 fs.writeFileSync(path.join(notes,'Notes.md'),'local\n');await host.list();
 const sender=sidecarFolder('Notes.md'),ref={version:1,id:sender+'/report.pdf',sourceHash:'a'.repeat(64),pages:{'2':{asset:sender+'/pdf-ink-1.json',revision:'b'.repeat(64),generation:1}}};
 const text="---\ntitle: kept\n---\n[Report.pdf]("+sender+"/report.pdf){ink='"+JSON.stringify(ref)+"'}\n";
 const placed=await host.create({name:'Notes.md',payload:{bytes:Buffer.from(text),layout:2,from:'Notes.md',companions:[{rel:sender+'/report.pdf',bytes:Buffer.from('%PDF')},{rel:sender+'/pdf-ink-1.json',bytes:Buffer.from('{"ink":1}')}]}});
 assert.notEqual(placed.name,'Notes.md');const file=path.join(notes,placed.name),written=fs.readFileSync(file,'utf8'),own=sidecarFolder(placed.name);
 assert.ok(written.startsWith('---\ntitle: kept\n---\n'),written);assert.equal(written.includes('"asset":"'+sender+'/'),false,written);assert.equal(written.includes('('+sender+'/'),false,written);
 const doc=await require('../src/markdown-files.cjs').read(file,written),asset=Object.values(doc.meta.attachments)[0].reference.pages[2].asset;
 assert.equal(asset,own+'/pdf-ink-1.json');assert.equal(Buffer.from(doc.assets[asset],'base64').toString(),'{"ink":1}');
});
