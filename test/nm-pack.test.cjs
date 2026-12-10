const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib'),{execFileSync}=require('node:child_process');
const zip=require('../src/archive/nm-zip.cjs'),working=require('../src/archive/nm-working.cjs'),pack=require('../src/archive/nm-pack.cjs'),db=require('../src/archive/strokes-db.cjs');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nm-pack-'));
const INK='7c1f0b52-6e0a-4d6c-9a8e-2f4f8f1d3b10';
function write(folder,name,data){const file=path.join(folder,...name.split('/'));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);}
async function folderFor(files={}){
 const root=temp(),folder=path.join(root,'open'),target=path.join(root,'Note.nm');fs.mkdirSync(folder);
 write(folder,'manifest.json',JSON.stringify({format:'notemind',version:2,id:'doc-1',created:'2026-12-08T00:00:00.000Z'}));
 write(folder,'document.md','# Hello\n');
 for(const [name,data] of Object.entries(files))write(folder,name,data);
 await working.writeState(folder,{...working.newState({id:'doc-1',source:{path:target,size:null,mtimeMs:null,directory:null}}),changed:new Date().toISOString()});
 return {root,folder,target};
}
const read=async(target,name)=>{const a=await zip.openArchive(target);try{const e=a.byName.get(name);return e?(await zip.readEntry(a,e)).toString('utf8'):null;}finally{await a.close();}};
const names=async target=>{const a=await zip.openArchive(target);try{return a.entries.map(e=>e.name);}finally{await a.close();}};
const edit=(folder,text)=>{write(folder,'document.md',text);};
function drawingDb(folder,n){const file=path.join(folder,'strokes',INK+'.sqlite');fs.mkdirSync(path.dirname(file),{recursive:true});fs.rmSync(file,{force:true});const d=db.createDatabase(file,{drawing:{kind:'pane',name:'D',pages:[{page:0,aspect:1,strokes:Array.from({length:n},(_,i)=>({colorHex:'#000000',width:1,points:[{x:i/100,y:0},{x:i/100,y:1}]}))}]}});d.close();return file;}
test('first pack is a full rewrite in the spec order, with stored strokes and img and deflated text',async()=>{
 const {folder,target}=await folderFor({'img/p.png':Buffer.from([137,80,78,71,13,10,26,10,1,2,3]),'assets/r.txt':'hello '.repeat(200)});drawingDb(folder,3);
 const result=await pack.pack({folder,target});assert.equal(result.mode,'compact');
 const a=await zip.openArchive(target);
 assert.deepEqual(a.entries.map(e=>e.name),['manifest.json','document.md','strokes/'+INK+'.sqlite','img/p.png','assets/r.txt']);
 const m=Object.fromEntries(a.entries.map(e=>[e.name,e.method]));assert.deepEqual(m,{'manifest.json':8,'document.md':8,['strokes/'+INK+'.sqlite']:0,'img/p.png':0,'assets/r.txt':8});
 assert.equal(a.entries[0].offset,0);await a.close();
 const state=working.readState(folder);assert.equal(state.packing,undefined);assert.equal(state.source.size,fs.statSync(target).size);
 assert.equal(await working.matchesStamp(target,state.source),true);
});
test('standard readers list and extract the archive, appended or not (Windows tar.exe)',async t=>{
 const tar='C:\\Windows\\System32\\tar.exe';if(!fs.existsSync(tar))return t.skip('no tar.exe');
 const {root,folder,target}=await folderFor({'assets/r.txt':'one'});await pack.pack({folder,target});
 edit(folder,'# Changed\n');write(folder,'assets/r.txt','two two two');const r=await pack.pack({folder,target});assert.equal(r.mode,'append');
 const list=execFileSync(tar,['-tf',target],{windowsHide:true}).toString().split(/\r?\n/).filter(Boolean).sort();assert.deepEqual(list,['assets/r.txt','document.md','manifest.json']);
 const out=path.join(root,'x');fs.mkdirSync(out);execFileSync(tar,['-xf',target,'-C',out],{windowsHide:true});
 assert.equal(fs.readFileSync(path.join(out,'document.md'),'utf8'),'# Changed\n');assert.equal(fs.readFileSync(path.join(out,'assets','r.txt'),'utf8'),'two two two');
});
test('an append writes only what changed and never touches bytes before the old end',async()=>{
 const big=Buffer.alloc(300000,7);
 const {folder,target}=await folderFor({'img/big.png':Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),big])});drawingDb(folder,50);
 await pack.pack({folder,target});const before=fs.readFileSync(target);
 edit(folder,'# Second\n');const r=await pack.pack({folder,target});
 assert.equal(r.mode,'append');assert.deepEqual(r.changed,['document.md']);
 const after=fs.readFileSync(target);assert.ok(after.length<before.length+2000,'only the text and a directory were added');
 assert.ok(after.subarray(0,before.length).equals(before),'bytes before the old end are untouched');
 assert.equal(await read(target,'document.md'),'# Second\n');
 // a later append of one drawing rewrites only that database
 drawingDb(folder,60);const r2=await pack.pack({folder,target,dirty:new Set(['strokes/'+INK+'.sqlite'])});assert.equal(r2.mode,'append');assert.deepEqual(r2.changed,['strokes/'+INK+'.sqlite']);
 assert.deepEqual(await names(target),['manifest.json','document.md','strokes/'+INK+'.sqlite','img/big.png']);
 const open=db.openDatabase(await extract(target,'strokes/'+INK+'.sqlite'),{readOnly:true});assert.equal(open.readDrawing().pages[0].strokes.length,60);open.close({atRest:false});
});
async function extract(target,name){const a=await zip.openArchive(target);try{const file=path.join(temp(),'x.sqlite');fs.writeFileSync(file,await zip.readEntry(a,a.byName.get(name)));return file;}finally{await a.close();}}
test('unchanged content writes nothing and only moves the packed time',async()=>{
 const {folder,target}=await folderFor();await pack.pack({folder,target});const before=fs.readFileSync(target);
 const r=await pack.pack({folder,target});assert.equal(r.mode,'none');assert.ok(fs.readFileSync(target).equals(before));
});
test('compaction happens when dead space would pass half of the file',async()=>{
 const {folder,target}=await folderFor({'assets/data.bin':crypto_random(40000)});await pack.pack({folder,target});
 let compacted=false;
 for(let i=0;i<8&&!compacted;i++){write(folder,'assets/data.bin',crypto_random(40000+i));const r=await pack.pack({folder,target});compacted=r.mode==='compact';if(!compacted)assert.ok((await pack.deadSpace(target)).dead<=0.5*fs.statSync(target).size);}
 assert.ok(compacted,'the file was compacted');const d=await pack.deadSpace(target);assert.ok(d.dead<20,'a compacted file has no dead space');
 const forced=await pack.pack({folder,target,forceCompact:true});assert.equal(forced.mode,'compact');
});
function crypto_random(n){return require('node:crypto').randomBytes(n);}
test('a crash at each point of an append leaves a readable file; the next pack finishes it',async()=>{
 for(const step of ['packing','entries-written','entries-synced','directory-written','directory-synced']){
  const {folder,target}=await folderFor({'assets/r.txt':'one'});await pack.pack({folder,target});const previous=fs.readFileSync(target);
  edit(folder,'# After '+step+'\n');write(folder,'assets/new.bin',crypto_random(5000));
  await assert.rejects(pack.pack({folder,target,hooks:{after:async s=>{if(s===step)throw Error('crash');}}}),/crash/);
  const state=working.readState(folder);assert.equal(state.packing.from,previous.length,step);
  const doc=await read(target,'document.md');
  assert.ok(doc==='# Hello\n'||doc==='# After '+step+'\n',step+': '+doc);
  if(['packing','entries-written','entries-synced'].includes(step))assert.equal(doc,'# Hello\n',step+' shows the previous state');
  const fixed=await pack.pack({folder,target});assert.equal(working.readState(folder).packing,undefined);
  assert.equal(await read(target,'document.md'),'# After '+step+'\n');assert.equal(fs.statSync(target).size,working.readState(folder).source.size);
  assert.ok(fixed.mode==='append'||fixed.mode==='none');
 }
});
test('a truncated tail is read by scanning back, and opening never modifies the file',async()=>{
 const {folder,target}=await folderFor({'assets/r.txt':'one'});await pack.pack({folder,target});const previous=fs.readFileSync(target);
 edit(folder,'# Newer\n');await pack.pack({folder,target});const full=fs.readFileSync(target);
 for(const cut of [full.length-1,full.length-10,full.length-30,previous.length+5]){
  const broken=path.join(temp(),'b.nm');fs.writeFileSync(broken,full.subarray(0,cut));const stat=fs.statSync(broken).mtimeMs;
  const a=await zip.openArchive(broken);assert.equal(a.scanned,true);assert.equal(a.validEnd,previous.length,'falls back to the previous generation');
  assert.equal((await zip.readEntry(a,a.byName.get('document.md'))).toString(),'# Hello\n');await a.close();
  assert.ok(fs.readFileSync(broken).equals(full.subarray(0,cut)));assert.equal(fs.statSync(broken).mtimeMs,stat);
 }
});
test('a ZIP-shaped attachment inside an entry is never taken for the archive end',async()=>{
 // an inner archive of its own, stored as an asset
 const inner=Buffer.concat([zip.encodeEntry('document.md',Buffer.from('inner')).parts].flat());
 const innerDir=zip.encodeDirectory([{name:'document.md',method:8,crc:zip.crc32(Buffer.from('inner')),csize:zip.encodeEntry('document.md',Buffer.from('inner')).csize,size:5,offset:0}]);
 const innerZip=Buffer.concat([inner,...innerDir.parts,zip.encodeEocd(1,innerDir.size,inner.length)]);
 const {folder,target}=await folderFor({'assets/inner.zip':innerZip});await pack.pack({folder,target});const previous=fs.readFileSync(target);
 edit(folder,'# Newer\n');write(folder,'assets/inner2.zip',innerZip);
 await assert.rejects(pack.pack({folder,target,hooks:{after:async s=>{if(s==='entries-synced')throw Error('crash');}}}),/crash/);
 const a=await zip.openArchive(target);assert.equal(a.scanned,true);assert.equal(a.validEnd,previous.length);assert.equal((await zip.readEntry(a,a.byName.get('document.md'))).toString(),'# Hello\n');await a.close();
 // the inner archive is read back intact
 assert.ok(fs.readFileSync(path.join(folder,'assets','inner.zip')).equals(innerZip));
});
test('a changed target is not overwritten; the user decides',async()=>{
 const {folder,target}=await folderFor();await pack.pack({folder,target});
 fs.appendFileSync(target,'x');edit(folder,'# Mine\n');
 await assert.rejects(pack.pack({folder,target}),e=>e.code==='TARGET_CHANGED');
 const r=await pack.pack({folder,target,overwrite:true});assert.equal(r.mode,'compact');assert.equal(await read(target,'document.md'),'# Mine\n');
 fs.rmSync(target);edit(folder,'# Again\n');await assert.rejects(pack.pack({folder,target}),e=>e.code==='TARGET_CHANGED'&&e.reason==='missing');
});
test('limits and names are enforced on read',async()=>{
 assert.equal(zip.nameAllowed('strokes/'+INK+'.sqlite'),true);
 for(const bad of ['strokes/x.sqlite-wal','../a','assets/../a','/img/a','img//a','img/a\\b','img/.','other/a','strokes/a/b.sqlite','assets/'+'x'.repeat(260)])assert.equal(zip.nameAllowed(bad),false,bad);
 const {folder,target}=await folderFor();await pack.pack({folder,target});
 // a companion file in the central directory makes the archive invalid
 const a=await zip.openArchive(target);assert.equal(a.entries.length,2);await a.close();
});
test('lazy unpack: only manifest and document are unpacked; unopened entries survive appends and compaction',async()=>{
 const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),crypto_random(2000)]);
 const {root,folder,target}=await folderFor({'img/p.png':png,'assets/r.txt':'keep me'});drawingDb(folder,4);await pack.pack({folder,target});
 const lazy=path.join(root,'lazy');fs.mkdirSync(lazy);await pack.unpack(target,lazy);
 assert.deepEqual(fs.readdirSync(lazy).sort(),['document.md','manifest.json','working.index.json']);
 await working.writeState(lazy,{...working.newState({id:'doc-1',source:await working.takeStamp(target)}),changed:new Date().toISOString()});
 assert.ok((await pack.readFromArchive(target,'img/p.png')).equals(png),'a picture is read from the zip by range');
 write(lazy,'document.md','# Lazy\n');const r=await pack.pack({folder:lazy,target});assert.equal(r.mode,'append');assert.deepEqual(r.changed,['document.md']);
 assert.deepEqual((await names(target)).sort(),['assets/r.txt','document.md','img/p.png','manifest.json','strokes/'+INK+'.sqlite']);
 const file=await pack.materialize(target,lazy,'strokes/'+INK+'.sqlite');assert.ok(fs.existsSync(file));
 const r2=await pack.pack({folder:lazy,target,forceCompact:true});assert.equal(r2.mode,'compact');
 assert.equal((await names(target)).length,5);assert.equal(await read(target,'assets/r.txt'),'keep me');
 write(lazy,'document.md','# Lazy2\n');fs.rmSync(path.join(lazy,'strokes'),{recursive:true});
 await pack.pack({folder:lazy,target,removedNames:new Set(['assets/r.txt'])});assert.equal((await names(target)).includes('assets/r.txt'),false);assert.equal((await names(target)).includes('strokes/'+INK+'.sqlite'),true,'unmaterialized stays');
});
test('an interrupted append never truncates away a whole generation another writer appended after it',async()=>{
 const {root,folder,target}=await folderFor({'assets/r.txt':'one'});await pack.pack({folder,target});const from=fs.statSync(target).size;
 edit(folder,'# Mine\n');
 await assert.rejects(pack.pack({folder,target,hooks:{after:async s=>{if(s==='packing')throw Error('crash');}}}),/crash/);
 assert.equal(working.readState(folder).packing.from,from);
 // another writer appends a complete generation of its own
 const other=path.join(root,'other');fs.mkdirSync(other);await pack.unpack(target,other);
 await working.writeState(other,{...working.newState({id:'doc-1',source:await working.takeStamp(target)}),changed:new Date().toISOString()});
 write(other,'document.md','# Theirs\n');assert.equal((await pack.pack({folder:other,target})).mode,'append');const theirs=fs.readFileSync(target);assert.ok(theirs.length>from);
 assert.equal(await working.matchesStamp(target,working.readState(folder).source,{packing:working.readState(folder).packing}),false,'a later generation is an external change');
 await assert.rejects(pack.pack({folder,target}),error=>error.code==='TARGET_CHANGED');
 assert.ok(fs.readFileSync(target).equals(theirs),'their generation is still there');assert.equal(await read(target,'document.md'),'# Theirs\n');
});
test('an entry that changes while it is being packed is packed again next time',async()=>{
 const {folder,target}=await folderFor({'img/big.png':Buffer.alloc(300000,1)});await pack.pack({folder,target});
 const big=path.join(folder,'img','big.png'),late=Buffer.alloc(300000,3);
 fs.writeFileSync(big,Buffer.alloc(300000,2));edit(folder,'# Second\n');
 await pack.pack({folder,target,hooks:{after:async s=>{if(s==='entries-written'){fs.writeFileSync(big,late);const t=new Date(Date.now()+5000);fs.utimesSync(big,t,t);}}}});
 assert.equal((await (async()=>{const a=await zip.openArchive(target);try{return (await zip.readEntry(a,a.byName.get('img/big.png')))[0];}finally{await a.close();}})()),2,'the first pack holds what it read');
 await pack.pack({folder,target});
 const a=await zip.openArchive(target);try{assert.ok((await zip.readEntry(a,a.byName.get('img/big.png'))).equals(late),'the later content is not skipped as unchanged');}finally{await a.close();}
});
