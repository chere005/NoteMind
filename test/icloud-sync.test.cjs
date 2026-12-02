'use strict';
// Sync with iCloud (src/icloud-sync.cjs) between in-memory computers that share one fake CloudKit database
// (test/icloud-fake-cloud.cjs): new, edited, renamed (also in case only) and deleted Notepads, conflicts, tombstones, the
// mass-delete guards, being offline or signed out, another Apple ID, a missing CloudKit schema, a save failing part-way, Markdown
// pictures, and what NoteMind 1.6.0 published for the web reader.
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createSync,createSyncScheduler,conflictName,cleanName,legacyIndex,parseSyncIndex,recordNameFor,SYNC_INDEX,LEGACY_INDEX,FILE_TYPE,INDEX_TYPE}=require('../src/icloud-sync.cjs');
const {recordName:legacyRecordName}=require('../src/icloud-web.cjs');
const {createFakeCloud}=require('./icloud-fake-cloud.cjs');

const digest=async bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const bytesOf=text=>new Uint8Array(Buffer.from(text));
const textOf=bytes=>Buffer.from(bytes).toString('utf8');

/** One computer: its NoteMind folder in memory (names compared without case, as on Mac and Windows), its own sync state. */
function computer(cloud,device,options={}){
 const files=new Map(),deletions=[],trash=[],notices=[],open=new Map();
 let saved=null,version=0;
 const key=name=>name.toLowerCase();
 const fail=(message,code)=>Object.assign(Error(message),{code});
 const host={
  list:async()=>{
   if(host.gone)throw fail('The NoteMind folder is not here.','UNAVAILABLE');
   return [...[...files.values()].map(file=>({key:key(file.name),name:file.name,...(file.unavailable?{unavailable:true}:{})})),...deletions];
  },
  fingerprint:async k=>{const file=files.get(k);if(!file)throw fail('gone','GONE');return String(file.version);},
  read:async k=>{const file=files.get(k);if(!file)throw fail('gone','GONE');return {bytes:file.bytes,companions:file.companions.map(c=>({...c}))};},
  facts:async(k,payload)=>({text:textOf(payload.bytes),meta:{tags:files.get(k)?.tags||[],pinned:false,kind:'md'}}),
  create:async({name,payload})=>{
   let target=name,n=2;
   while(files.has(key(target))){const dot=name.lastIndexOf('.');target=name.slice(0,dot)+' ('+n+++')'+name.slice(dot);}
   files.set(key(target),{name:target,bytes:payload.bytes,companions:payload.companions.map(c=>({...c})),version:++version});
   return {key:key(target),name:target};
  },
  replace:async(k,{payload,name},{fingerprint})=>{
   const file=files.get(k);
   if(open.get(file.name)==='dirty')throw fail('unsaved edits','BUSY');
   if(String(file.version)!==fingerprint)throw fail('changed here','LOCAL_CHANGED');
   Object.assign(file,{bytes:payload.bytes,companions:payload.companions.map(c=>({...c})),version:++version});
   return name&&name!==file.name?host.rename(k,name):{key:k,name:file.name};
  },
  rename:async(k,name)=>{
   const file=files.get(k);
   if(open.has(file.name))throw fail('open','BUSY');
   files.delete(k);file.name=name;files.set(key(name),file);
   return {key:key(name),name};
  },
  remove:async(k,{fingerprint})=>{
   const file=files.get(k);
   if(open.has(file.name))throw fail('open','BUSY');
   if(String(file.version)!==fingerprint)throw fail('changed here','LOCAL_CHANGED');
   files.delete(k);trash.push(file);   // NoteMind's own delete: Recently Deleted and the Recycle Bin, recoverable
  },
  notify:async what=>{notices.push(what);},
 };
 const store={load:async()=>saved?structuredClone(saved):null,save:async value=>{saved=structuredClone(value);}};
 let clock=Date.UTC(2026,11,1,9,0);
 const sync=createSync({host,cloud,store,digest,device,now:()=>(clock+=1000),...options});
 return {
  files,trash,notices,host,sync,deletions,open,state:()=>saved?.accounts?.['id:'+saved.current]??null,all:()=>saved,
  add(name,text,companions=[]){files.set(key(name),{name,bytes:bytesOf(text),companions:companions.map(([rel,body])=>({rel,bytes:bytesOf(body)})),version:++version});},
  write(name,text){const file=files.get(key(name));file.bytes=bytesOf(text);file.version=++version;},
  text:name=>{const file=files.get(key(name));return file?textOf(file.bytes):null;},
  names:()=>[...files.values()].map(file=>file.name).sort(),
  rename(from,to){const file=files.get(key(from));files.delete(key(from));file.name=to;files.set(key(to),file);},
  /** Deleted in NoteMind: gone from the folder and in Recently Deleted. */
  del(name){files.delete(key(name));deletions.push({key:key(name),name,deleted:true,deletedAt:new Date(Date.now()+60000).toISOString()});},
  /** Gone from the folder some other way (Explorer, Finder, a disk not ready). */
  vanish(name){files.delete(key(name));},
 };
}
const index=cloud=>parseSyncIndex(cloud.record(SYNC_INDEX).fields.files);
const readerList=cloud=>JSON.parse(cloud.record(LEGACY_INDEX).fields.files);

test('a Notepad written on one computer arrives on another, an edit there comes back, and a quiet pass sends nothing',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('Ideas.md','# Ideas\n\none\n');
 mac.add('Work/Plan.nm','NMARCHIVE plan');
 const first=await mac.sync.run();
 assert.equal(first.sent,2);assert.deepEqual(first.errors,[]);
 const second=await pc.sync.run();
 assert.equal(second.received,2);
 assert.deepEqual(pc.names(),['Ideas.md','Work/Plan.nm']);
 assert.equal(pc.text('Work/Plan.nm'),'NMARCHIVE plan');
 assert.deepEqual(pc.notices.at(-1).created.sort(),['ideas.md','work/plan.nm']);
 pc.write('Ideas.md','# Ideas\n\none\ntwo\n');
 assert.equal((await pc.sync.run()).sent,1);
 const back=await mac.sync.run();
 assert.equal(back.received,1);
 assert.equal(mac.text('Ideas.md'),'# Ideas\n\none\ntwo\n');
 assert.deepEqual(mac.notices.at(-1).changed,['ideas.md']);
 const saves=cloud.calls.save.length,quiet=await mac.sync.run();
 assert.equal(quiet.sent+quiet.received+quiet.removed,0);
 assert.equal(cloud.calls.save.length,saves,'nothing is written when nothing changed');
});

test('records are 1.6.0\'s types and fields: the web reader lists the Notepads by path and opens the file itself',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac');
 mac.add('Ideas.md','# Ideas\n');
 mac.files.get('ideas.md').tags=['work'];
 await mac.sync.run();
 const [entry]=index(cloud).values();
 const record=cloud.record(entry.record);
 assert.equal(record.recordType,FILE_TYPE);
 assert.equal(cloud.record(SYNC_INDEX).recordType,INDEX_TYPE);
 assert.equal(cloud.record(LEGACY_INDEX).recordType,INDEX_TYPE);
 assert.deepEqual(Object.keys(record.fields).sort(),['bytes','format','meta','modified','path','sha256','text']);
 assert.deepEqual(Object.keys(record.assets),['file']);
 assert.match(entry.record,/^nmf-[0-9a-f]{40}$/);
 assert.equal(record.fields.path,'Ideas.md');
 assert.equal(record.fields.text,'# Ideas\n');
 assert.equal(record.fields.sha256,crypto.createHash('sha256').update('# Ideas\n').digest('hex'));
 const meta=JSON.parse(record.fields.meta);
 assert.deepEqual([meta.pinned,meta.tags,meta.kind],[false,['work'],'md'],'the reader\'s list facts stay where 1.6.0 put them');
 assert.equal(meta.sync.id,entry.id);
 assert.equal(Buffer.from(record.assets.file[0],'base64').toString(),'# Ideas\n');
 const list=readerList(cloud);
 assert.equal(list.format,1);
 assert.deepEqual(list.files,[['Ideas.md',entry.record,8,record.fields.modified]]);
 for(const key of Object.keys(cloud.record(SYNC_INDEX).fields))assert.ok(['files','written','app'].includes(key),key);
});

test('a rename here keeps the Notepad (same record) and renames it on the other computer; so does a rename in case only',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('Notes/Week.md','# Week\n');
 await mac.sync.run();await pc.sync.run();
 const before=[...index(cloud).values()][0].record;
 mac.rename('Notes/Week.md','Archive/Week 48.md');
 const sent=await mac.sync.run();
 assert.equal(sent.sent,1);
 assert.equal([...index(cloud).values()].length,1,'no second Notepad');
 assert.equal([...index(cloud).values()][0].record,before);
 assert.equal((await pc.sync.run()).received,1);
 assert.deepEqual(pc.names(),['Archive/Week 48.md']);
 assert.equal(pc.text('Archive/Week 48.md'),'# Week\n');
 // Case only: the same key on Mac and Windows, a new spelling.
 pc.rename('Archive/Week 48.md','archive/WEEK 48.md');
 assert.equal((await pc.sync.run()).sent,1);
 await mac.sync.run();
 assert.deepEqual(mac.names(),['archive/WEEK 48.md']);
 assert.deepEqual(readerList(cloud).files.map(f=>f[0]),['archive/WEEK 48.md']);
 assert.equal(mac.trash.length+pc.trash.length,0,'a rename never deletes');
});

test('a Markdown Notepad renamed in NoteMind (its picture folder\'s metadata rewritten under the new name) is still a rename, not a deletion',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('Trip.md','# Trip\n',[['trip-aaa.assets/notemind.json','{"sourceName":"Trip.md"}']]);
 await mac.sync.run();await pc.sync.run();
 mac.vanish('Trip.md');
 mac.add('Journey.md','# Trip\n',[['journey-bbb.assets/notemind.json','{"sourceName":"Journey.md"}']]);
 const result=await mac.sync.run();
 assert.deepEqual(result.errors,[]);
 assert.equal([...index(cloud).values()].length,1,'the same Notepad, no tombstone and no new one');
 await pc.sync.run();
 assert.deepEqual(pc.names(),['Journey.md']);
 assert.deepEqual(pc.files.get('journey.md').companions.map(c=>c.rel),['journey-bbb.assets/notemind.json']);
 assert.equal(pc.trash.length,0);
});

test('renamed on one computer and written on the other: both changes are kept',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('A.md','first');
 await mac.sync.run();await pc.sync.run();
 mac.rename('A.md','B.md');
 pc.write('A.md','first, then more');
 await mac.sync.run();
 const result=await pc.sync.run();
 assert.deepEqual(result.conflicts,[]);
 assert.deepEqual(pc.names(),['B.md']);
 assert.equal(pc.text('B.md'),'first, then more');
 await mac.sync.run();
 assert.equal(mac.text('B.md'),'first, then more');
});

test('changed on two computers since they last agreed: both are kept, the other one beside it under a clear name, and the person is told',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('Ideas.md','base');
 await mac.sync.run();await pc.sync.run();
 mac.write('Ideas.md','mac version');
 pc.write('Ideas.md','pc version');
 await mac.sync.run();
 const clash=await pc.sync.run();
 assert.equal(clash.conflicts.length,1);
 const copy=clash.conflicts[0].copy;
 assert.match(copy,/^Ideas \(from Mac, 2026-12-01 \d\d\.\d\d\)\.md$/);
 assert.equal(pc.text('Ideas.md'),'pc version');
 assert.equal(pc.text(copy),'mac version');
 assert.deepEqual(pc.notices.at(-1).conflicts.map(c=>c.copy),[copy]);
 await mac.sync.run();
 assert.equal(mac.text('Ideas.md'),'pc version');
 assert.equal(mac.text(copy),'mac version');
 assert.equal((await pc.sync.run()).conflicts.length,0,'converged: no conflict again');
 assert.equal((await mac.sync.run()).conflicts.length,0);
 assert.deepEqual(mac.names(),pc.names());
});

test('a conflict copy\'s name keeps the folder and extension and drops what a file name cannot hold',()=>{
 assert.match(conflictName('Work/Plan.nm','PC: one',Date.UTC(2026,0,2,12,4)),/^Work\/Plan \(from PC one, 2026-01-02 \d\d\.04\)\.nm$/);
 assert.equal(cleanName('../x/./y.md'),'x/y.md');
 assert.equal(cleanName('nope.exe'),'Notepad.md');
});

test('deleted in NoteMind: a tombstone goes up, the other computer moves its copy to Recently Deleted, and the web reader no longer lists it',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('Old.md','old');mac.add('Keep.md','keep');
 await mac.sync.run();await pc.sync.run();
 mac.del('Old.md');
 await mac.sync.run();
 const entry=[...index(cloud).values()].find(e=>e.name==='Old.md');
 assert.equal(entry.deleted,true);
 const tomb=cloud.record(entry.record);
 assert.equal(JSON.parse(tomb.fields.meta).sync.deleted,1);
 assert.deepEqual(tomb.assets,{},'a tombstone carries no file');
 assert.deepEqual(readerList(cloud).files.map(f=>f[0]),['Keep.md']);
 const result=await pc.sync.run();
 assert.equal(result.removed,1);
 assert.deepEqual(pc.names(),['Keep.md']);
 assert.equal(textOf(pc.trash[0].bytes),'old','recoverable: NoteMind\'s own delete');
 assert.equal((await pc.sync.run()).removed,0);
 assert.deepEqual(mac.names(),['Keep.md'],'nothing comes back');
});

test('deleted here but changed elsewhere comes back; deleted elsewhere but changed here goes up again',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('A.md','a');mac.add('B.md','b');mac.add('C.md','c');
 await mac.sync.run();await pc.sync.run();
 mac.del('A.md');pc.write('A.md','a, edited on the PC');
 await pc.sync.run();
 await mac.sync.run();
 assert.equal(mac.text('A.md'),'a, edited on the PC');
 pc.del('B.md');mac.write('B.md','b, edited on the Mac');
 await mac.sync.run();
 await pc.sync.run();
 assert.equal(pc.text('B.md'),'b, edited on the Mac');
 assert.equal(mac.trash.length+pc.trash.length,0);
 assert.deepEqual(mac.names(),pc.names());
});

test('many Notepads missing at once (not deleted in NoteMind) are not deleted in iCloud; deleting them in NoteMind is',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 for(let i=1;i<=6;i++)mac.add('N'+i+'.md','note '+i);
 await mac.sync.run();await pc.sync.run();
 for(let i=1;i<=5;i++)mac.vanish('N'+i+'.md');
 const held=await mac.sync.run();
 assert.equal(held.held,5);
 assert.match(held.errors[0],/5 Notepads went missing from the NoteMind folder at once/);
 assert.equal([...index(cloud).values()].filter(e=>e.deleted).length,0,'no tombstone');
 await pc.sync.run();
 assert.equal(pc.names().length,6,'the other computer keeps every one');
 // One missing at a time is a person's deletion.
 const one=computer(createFakeCloud(),'Mac');
 for(let i=1;i<=6;i++)one.add('N'+i+'.md','note '+i);
 await one.sync.run();one.vanish('N1.md');
 assert.deepEqual((await one.sync.run()).errors,[]);
 // Deleted in NoteMind (Recently Deleted has them): however many, they go.
 const other=createFakeCloud(),a=computer(other,'Mac'),b=computer(other,'PC');
 for(let i=1;i<=6;i++)a.add('N'+i+'.md','note '+i);
 await a.sync.run();await b.sync.run();
 for(let i=1;i<=5;i++)a.del('N'+i+'.md');
 assert.deepEqual((await a.sync.run()).errors,[]);
 assert.equal([...index(other).values()].filter(e=>e.deleted).length,5);
 // ...but on the other computer, five of six deletions arriving at once look like a wipe: kept there, and it says so.
 const arriving=await b.sync.run();
 assert.equal(arriving.removed,0);
 assert.match(arriving.errors[0],/5 Notepads were deleted in iCloud at once/);
 assert.equal(b.names().length,6);
});

test('a Notepad that is not on this computer right now (an iCloud placeholder) is never a deletion, and a NoteMind folder that is not there stops the pass',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('A.md','a');mac.add('B.md','b');
 await mac.sync.run();await pc.sync.run();
 mac.files.get('a.md').unavailable=true;
 assert.deepEqual((await mac.sync.run()).errors,[]);
 assert.ok(![...index(cloud).values()].some(e=>e.deleted));
 mac.host.gone=true;
 await assert.rejects(mac.sync.run(),/not here/);
 assert.ok(![...index(cloud).values()].some(e=>e.deleted));
 await pc.sync.run();
 assert.deepEqual(pc.names(),['A.md','B.md']);
});

test('iCloud unreachable: the pass fails before anything here is looked at or changed, and catches up later',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('A.md','a');
 await mac.sync.run();await pc.sync.run();
 mac.write('A.md','a2');
 cloud.offline=true;
 await assert.rejects(mac.sync.run(),/offline/);
 await assert.rejects(pc.sync.run(),/offline/);
 assert.equal(pc.text('A.md'),'a');
 assert.equal(mac.text('A.md'),'a2');
 cloud.offline=false;
 await mac.sync.run();await pc.sync.run();
 assert.equal(pc.text('A.md'),'a2');
});

test('signed out: nothing is read or written; signing back in carries on without sending everything again',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac');
 mac.add('A.md','a');
 await mac.sync.run();
 await mac.sync.signOut();
 assert.equal(await mac.sync.wasSignedIn(),false);
 cloud.setAppleId(null);
 const calls=cloud.calls.fetch+cloud.calls.save.length;
 assert.deepEqual(await mac.sync.run(),{signedIn:false});
 assert.equal(cloud.calls.fetch+cloud.calls.save.length,calls);
 assert.equal(mac.text('A.md'),'a');
 cloud.setAppleId('_apple-a');
 const back=await mac.sync.run();
 assert.equal(back.sent+back.received,0);
});

test('another Apple ID: its own iCloud gets the Notepads here, the first one\'s is untouched, and a switch in the middle of a pass writes nothing into the other',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac');
 mac.add('A.md','a');
 await mac.sync.run();
 const first=structuredClone(cloud.db().databases['_apple-a']);
 cloud.setAppleId('_apple-b');
 const result=await mac.sync.run();
 assert.equal(result.sent,1);
 assert.deepEqual(cloud.db().databases['_apple-a'],first,'nothing deleted or changed in the first Apple ID\'s iCloud');
 assert.equal(mac.text('A.md'),'a');
 // Switch while a pass is under way: its saves are refused, so B's Notepad never lands in A's iCloud.
 mac.add('B.md','b');
 cloud.beforeSave=()=>{cloud.setAppleId('_apple-a');cloud.beforeSave=null;};
 const switched=await mac.sync.run();
 assert.ok(switched.errors.some(e=>/Apple ID changed/.test(e)));
 assert.ok(!Object.values(cloud.db().databases['_apple-a']).some(r=>r.fields?.path==='B.md'));
 assert.deepEqual(mac.names(),['A.md','B.md']);
});

test('a missing CloudKit record type gives a plain message and is never taken as everything deleted; once it exists, sync goes on',async()=>{
 const cloud=createFakeCloud({missingTypes:['NoteMindFile','NoteMindIndex']});
 const mac=computer(cloud,'Mac');
 mac.add('A.md','a');mac.add('B.md','b');
 const result=await mac.sync.run();
 assert.equal(result.schema,true);
 assert.match(result.errors[0],/^NoteMind's storage in iCloud is not set up yet \(iCloud has no “NoteMind(File|Index)”\)\. Nothing was changed here or in iCloud/);
 assert.ok(!result.errors.some(e=>/NOT_FOUND/.test(e)),'no raw CloudKit code in what the window shows');
 assert.equal(cloud.calls.save.length,0);
 assert.equal(cloud.calls.remove.length,0);
 assert.deepEqual(mac.names(),['A.md','B.md']);
 const again=await mac.sync.run();
 assert.equal(again.schema,true);
 assert.deepEqual(mac.names(),['A.md','B.md'],'still nothing deleted');
 cloud.missingTypes.clear();
 const ok=await mac.sync.run();
 assert.equal(ok.sent,2);assert.deepEqual(ok.errors,[]);
 // Another computer, while the schema is missing, reads an empty iCloud: it deletes nothing of its own either.
 const blank=createFakeCloud({missingTypes:['NoteMindIndex']}),pc=computer(blank,'PC');
 pc.add('Mine.md','mine');
 assert.equal((await pc.sync.run()).schema,true);
 assert.deepEqual(pc.names(),['Mine.md']);
});

test('a save that fails part-way: the others still go, the failed one is not listed, and it goes next time',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('A.md','a');mac.add('B.md','b');mac.add('C.md','c');
 cloud.failSave=record=>record.fields?.path==='B.md';
 const result=await mac.sync.run();
 assert.equal(result.sent,2);
 assert.equal(result.errors.length,1);
 assert.match(result.errors[0],/^B\.md: The network connection was lost\./);
 assert.deepEqual([...index(cloud).values()].map(e=>e.name).sort(),['A.md','C.md']);
 await pc.sync.run();
 assert.deepEqual(pc.names(),['A.md','C.md']);
 cloud.failSave=null;
 assert.equal((await mac.sync.run()).sent,1);
 await pc.sync.run();
 assert.deepEqual(pc.names(),['A.md','B.md','C.md']);
 // The sync list failing to save leaves what went; the next pass lists it.
 mac.add('D.md','d');
 cloud.failSave=record=>record.recordName===SYNC_INDEX;
 assert.equal((await mac.sync.run()).errors.length,1);
 cloud.failSave=null;
 await mac.sync.run();await pc.sync.run();
 assert.deepEqual(pc.names(),['A.md','B.md','C.md','D.md']);
});

test('a Notepad open with unsaved edits is never written over, and one open at all is not deleted or renamed under it until it is closed',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('A.md','a');mac.add('B.md','b');mac.add('C.md','c');mac.add('D.md','d');
 await mac.sync.run();await pc.sync.run();
 mac.write('A.md','a from the Mac');mac.del('B.md');mac.rename('C.md','C2.md');
 await mac.sync.run();
 pc.open.set('A.md','dirty');pc.open.set('B.md','clean');pc.open.set('C.md','clean');
 const result=await pc.sync.run();
 assert.equal(pc.text('A.md'),'a');
 assert.deepEqual(pc.names(),['A.md','B.md','C.md','D.md']);
 assert.equal(result.waiting,3);
 assert.deepEqual(result.errors,[],'waiting is not an error');
 pc.open.clear();
 await pc.sync.run();
 assert.equal(pc.text('A.md'),'a from the Mac');
 assert.deepEqual(pc.names(),['A.md','C2.md','D.md']);
});

test('deleted elsewhere but written here, with pictures: the pictures go back up with it, so every computer can bring it down',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC'),laptop=computer(cloud,'Laptop');
 mac.add('Trip.md','![a](trip-1.assets/a.png)',[['trip-1.assets/a.png','PNG-A']]);
 await mac.sync.run();await pc.sync.run();
 mac.del('Trip.md');pc.write('Trip.md','![a](trip-1.assets/a.png) edited on the PC');
 await mac.sync.run();   // the tombstone drops the picture's record
 assert.deepEqual((await pc.sync.run()).errors,[]);
 const entry=[...index(cloud).values()].find(e=>!e.deleted);
 assert.ok(cloud.record(entry.companions[0][1]),'the picture is in iCloud again');
 for(const side of [mac,laptop]){
  assert.deepEqual((await side.sync.run()).errors,[]);
  assert.equal(side.text('Trip.md'),'![a](trip-1.assets/a.png) edited on the PC');
  assert.deepEqual(side.files.get('trip.md').companions.map(c=>[c.rel,textOf(c.bytes)]),[['trip-1.assets/a.png','PNG-A']]);
 }
});

test('a picture not downloaded here holds its Notepad back: no error, nothing sent, nothing taken as deleted',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('Trip.md','t',[['trip-1.assets/a.png','PNG-A']]);mac.add('Other.md','o');
 await mac.sync.run();await pc.sync.run();
 const {fingerprint,read}=mac.host,away=Object.assign(Error('Pictures of Trip.md are not downloaded from iCloud Drive yet.'),{code:'UNAVAILABLE'});
 mac.host.fingerprint=async k=>{if(k==='trip.md')throw away;return fingerprint(k);};
 mac.host.read=async k=>{if(k==='trip.md')throw away;return read(k);};
 mac.write('Trip.md','t, edited');
 mac.add('New.md','new',[['new-1.assets/b.png','PNG-B']]);
 const original=mac.host.read;mac.host.read=async k=>{if(k==='new.md')throw away;return original(k);};
 const held=await mac.sync.run();
 assert.deepEqual(held.errors,[]);
 assert.equal(held.sent+held.removed,0);
 await pc.sync.run();
 assert.equal(pc.text('Trip.md'),'t');
 assert.deepEqual(pc.names(),['Other.md','Trip.md']);
 mac.host.fingerprint=fingerprint;mac.host.read=read;
 assert.equal((await mac.sync.run()).sent,2);
 await pc.sync.run();
 assert.deepEqual(pc.names(),['New.md','Other.md','Trip.md']);
 assert.equal(pc.text('Trip.md'),'t, edited');
});

test('first sync with two Notepads of the same writing here: the one with the cloud Notepad\'s name is adopted, the other is its own',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('X.md','same');
 await mac.sync.run();
 pc.add('X copy.md','same');pc.add('X.md','same');
 assert.deepEqual((await pc.sync.run()).errors,[]);
 assert.deepEqual(pc.names(),['X copy.md','X.md'],'nothing renamed here');
 assert.deepEqual([...index(cloud).values()].map(e=>e.name).sort(),['X copy.md','X.md']);
 await mac.sync.run();
 assert.deepEqual(mac.names(),['X copy.md','X.md']);
});

test('the same Notepad on two computers before either synced (say from the iCloud Drive copy) is one Notepad, not two',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('Ideas.md','same');pc.add('Ideas.md','same');pc.add('Only PC.md','pc');
 await mac.sync.run();
 const result=await pc.sync.run();
 assert.equal(result.received,0);
 assert.deepEqual(pc.names(),['Ideas.md','Only PC.md']);
 assert.equal([...index(cloud).values()].length,2);
 await mac.sync.run();
 assert.deepEqual(mac.names(),['Ideas.md','Only PC.md']);
 // Different writing under one name: both kept, the newcomer beside it.
 const other=createFakeCloud(),a=computer(other,'Mac'),b=computer(other,'PC');
 a.add('Plan.md','mac plan');b.add('Plan.md','pc plan');
 await a.sync.run();await b.sync.run();await a.sync.run();
 assert.deepEqual(a.names(),['Plan (2).md','Plan.md']);
 assert.deepEqual(new Set([a.text('Plan.md'),a.text('Plan (2).md')]),new Set(['mac plan','pc plan']));
});

test('a Markdown Notepad\'s pictures travel with it, the reader lists them beside it, and a picture a revision no longer uses stays in iCloud',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac'),pc=computer(cloud,'PC');
 mac.add('Trip/Day.md','![a](day-1.assets/a.png)',[['day-1.assets/a.png','PNG-A'],['day-1.assets/notemind.json','{}']]);
 await mac.sync.run();
 await pc.sync.run();
 assert.deepEqual(pc.files.get('trip/day.md').companions.map(c=>[c.rel,textOf(c.bytes)]),[['day-1.assets/a.png','PNG-A'],['day-1.assets/notemind.json','{}']]);
 assert.deepEqual(readerList(cloud).files.map(f=>f[0]),['Trip/Day.md','Trip/day-1.assets/a.png','Trip/day-1.assets/notemind.json']);
 const old=[...index(cloud).values()][0].companions.find(c=>c[0]==='day-1.assets/a.png')[1];
 mac.files.get('trip/day.md').companions[0].bytes=bytesOf('PNG-B');mac.files.get('trip/day.md').version++;
 assert.equal((await mac.sync.run()).sent,1);
 assert.ok(cloud.record(old),'the picture this revision no longer uses stays in iCloud (sync never removes one)');
 assert.deepEqual(cloud.calls.remove,[]);
 await pc.sync.run();
 assert.equal(textOf(pc.files.get('trip/day.md').companions[0].bytes),'PNG-B');
 assert.equal(cloud.calls.save.filter(s=>s.fields.path==='Trip/day-1.assets/notemind.json').length,1,'an unchanged picture is not sent again');
});

test('a large Notepad goes in ordered parts and comes back whole',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac',{partBytes:4}),pc=computer(cloud,'PC',{partBytes:4});
 mac.add('Big.nm','0123456789');
 await mac.sync.run();
 const record=cloud.record([...index(cloud).values()][0].record);
 assert.deepEqual(record.assets.parts.map(p=>Buffer.from(p,'base64').toString()),['0123','4567','89']);
 await pc.sync.run();
 assert.equal(pc.text('Big.nm'),'0123456789');
});

test('upgrading from 1.6.0: its records stay readable until sync\'s are in, the reader\'s list is rewritten from sync, and what 1.6.0 published from here is removed',async()=>{
 const cloud=createFakeCloud();
 // What 1.6.0 left: one record per file of iCloud Drive/NoteMind (named by its path) and the reader's list naming them.
 const published=['Ideas.md','Drafts/Old.nm'].map(rel=>legacyRecordName(rel));
 cloud.put(published[0],'NoteMindFile',{path:'Ideas.md',bytes:5,modified:1,sha256:'x',format:1,text:'ideas',meta:JSON.stringify({pinned:false,tags:[],id:null,kind:'md'})},{file:[Buffer.from('ideas')]});
 cloud.put(published[1],'NoteMindFile',{path:'Drafts/Old.nm',bytes:3,modified:1,sha256:'y',format:1,text:'old',meta:'{}'},{file:[Buffer.from('old')]});
 cloud.put(LEGACY_INDEX,'NoteMindIndex',{files:JSON.stringify({format:1,files:[['Drafts/Old.nm',published[1],3,1],['Ideas.md',published[0],5,1]]}),written:1,app:'1.6.0'});
 const mac=computer(cloud,'Mac',{legacyRemove:published});
 mac.add('Ideas.md','ideas');
 // A pass that cannot finish leaves 1.6.0's records where the reader finds them.
 cloud.failSave=record=>record.recordName===SYNC_INDEX;
 await mac.sync.run();
 assert.ok(cloud.record(published[0])&&cloud.record(published[1]));
 cloud.failSave=null;
 const result=await mac.sync.run();
 assert.deepEqual(result.errors,[]);
 assert.equal(result.received,0,'1.6.0\'s one-way copies are not taken as Notepads');
 assert.deepEqual(mac.names(),['Ideas.md']);
 assert.equal(cloud.record(published[0]),null);
 assert.equal(cloud.record(published[1]),null);
 const list=readerList(cloud);
 assert.equal(list.format,1);
 const [entry]=index(cloud).values();
 assert.deepEqual(list.files.map(f=>f.slice(0,2)),[['Ideas.md',entry.record]]);
 assert.equal(mac.state().legacyRemove.length,0);
 // A 1.6.0 computer still rewriting the list with its own copies: the next pass puts sync's back.
 cloud.put(LEGACY_INDEX,'NoteMindIndex',{files:JSON.stringify({format:1,files:[['Other.md',legacyRecordName('Other.md'),1,1]]}),written:2,app:'1.6.0'});
 await mac.sync.run();
 assert.deepEqual(readerList(cloud).files.map(f=>f[0]),['Ideas.md']);
});

test('a sync list from a newer NoteMind is refused, never read as empty',async()=>{
 const cloud=createFakeCloud();
 const mac=computer(cloud,'Mac');
 mac.add('A.md','a');
 cloud.put(SYNC_INDEX,'NoteMindIndex',{files:JSON.stringify({format:2,files:[]})});
 await assert.rejects(mac.sync.run(),/newer NoteMind/);
 assert.equal(cloud.calls.save.length,0);
});

test('the reader\'s list from the sync list: live Notepads and their pictures, a clash of names kept apart, tombstones left out',()=>{
 const entries=new Map([
  ['aaaaaaaa-1',{id:'aaaaaaaa-1',record:'nmf-'+'a'.repeat(40),name:'X.md',revision:1,bytes:1,modified:5,deleted:false,companions:[['x.assets/p.png','nmf-'+'c'.repeat(40),2]]}],
  ['bbbbbbbb-2',{id:'bbbbbbbb-2',record:'nmf-'+'b'.repeat(40),name:'x.md',revision:1,bytes:1,modified:5,deleted:false,companions:[]}],
  ['cccccccc-3',{id:'cccccccc-3',record:'nmf-'+'d'.repeat(40),name:'Gone.md',revision:2,bytes:0,modified:5,deleted:true,companions:[]}],
 ]);
 assert.deepEqual(JSON.parse(legacyIndex(entries)).files.map(f=>f[0]),['X.md','x (bbbbbbbb).md','x.assets/p.png']);
});

test('the scheduler runs one pass at a time, waits for writing to settle, retries failures sooner and a missing schema later',async()=>{
 const timers=[];const fake={setTimeout:(fn,ms)=>{const t={fn,ms};timers.push(t);return t;},clearTimeout:t=>{const at=timers.indexOf(t);if(at>=0)timers.splice(at,1);}};
 let results=[{signedIn:true,errors:['x']},{signedIn:true,errors:['s'],schema:true},{signedIn:true,errors:[]}],runs=0;
 const scheduler=createSyncScheduler({run:async()=>{runs++;return results.shift();},timers:fake,settleMs:8,intervalMs:300,retryMs:60,startMs:3});
 scheduler.start();
 assert.equal(timers.at(-1).ms,3);
 await timers.shift().fn();await new Promise(r=>setImmediate(r));
 assert.equal(timers.at(-1).ms,60,'a failure retries sooner');
 await timers.shift().fn();await new Promise(r=>setImmediate(r));
 assert.equal(timers.at(-1).ms,300,'a missing schema is not hammered');
 scheduler.changed();
 assert.equal(timers.at(-1).ms,8);
 await scheduler.stop();
 assert.equal(timers.length,0);
 assert.equal(runs,2);
});

test('record names: 1.6.0 readers accept them, and every computer names a Notepad the same',async()=>{
 const name=await recordNameFor('0f8b7c1e-0000-4000-8000-000000000000',digest);
 assert.match(name,/^nmf-[0-9a-f]{40}$/);
 assert.equal(name,await recordNameFor('0f8b7c1e-0000-4000-8000-000000000000',digest));
});
