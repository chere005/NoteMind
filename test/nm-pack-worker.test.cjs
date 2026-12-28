const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomBytes}=require('node:crypto');
const zip=require('../src/archive/nm-zip.cjs'),working=require('../src/archive/nm-working.cjs'),pack=require('../src/archive/nm-pack.cjs'),host=require('../src/archive/nm-pack-host.cjs'),{timed}=require('./helpers/timed.cjs');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nm-packw-'));
function write(folder,name,data){const file=path.join(folder,...name.split('/'));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);}
async function folderFor(files={}){
 const root=temp(),folder=path.join(root,'open'),target=path.join(root,'Note.nm');fs.mkdirSync(folder);
 write(folder,'manifest.json',JSON.stringify({format:'notemind',version:2,id:'doc-1',created:'2026-12-08T00:00:00.000Z'}));write(folder,'document.md','# Hello\n');
 for(const [name,data] of Object.entries(files))write(folder,name,data);
 await working.writeState(folder,{...working.newState({id:'doc-1',source:{path:target,size:null,mtimeMs:null,directory:null}}),changed:new Date().toISOString()});
 return {root,folder,target};
}
const read=async(target,name)=>{const a=await zip.openArchive(target);try{const e=a.byName.get(name);return e?(await zip.readEntry(a,e)).toString('utf8'):null;}finally{await a.close();}};
test('a pack in the worker produces the same bytes as the in-process pack, first pack and append',async()=>{
 const files={'img/p.png':Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),randomBytes(40000)]),'assets/r.txt':'hello '.repeat(500)};
 const a=await folderFor(files),b=await folderFor(files);
 const ra=await pack.pack({folder:a.folder,target:a.target}),rb=await host.packInWorker({folder:b.folder,target:b.target});
 assert.equal(rb.mode,ra.mode);assert.deepEqual(rb.changed,ra.changed);assert.ok(fs.readFileSync(a.target).equals(fs.readFileSync(b.target)));
 for(const x of [a,b]){write(x.folder,'document.md','# Second\n');write(x.folder,'assets/new.bin','new bytes');}
 const pa=await pack.pack({folder:a.folder,target:a.target}),pb=await host.packInWorker({folder:b.folder,target:b.target});
 assert.equal(pa.mode,'append');assert.equal(pb.mode,'append');assert.ok(fs.readFileSync(a.target).equals(fs.readFileSync(b.target)));
 const state=working.readState(b.folder);assert.equal(state.packing,undefined);assert.equal(state.source.size,fs.statSync(b.target).size);
});
test('a crash at each point of a worker append leaves a readable file and the next pack finishes it',async()=>{
 for(const step of ['packing','entries-written','entries-synced','directory-written','directory-synced']){
  const {folder,target}=await folderFor({'assets/r.txt':'one'});await host.packInWorker({folder,target});const previous=fs.readFileSync(target);
  write(folder,'document.md','# After '+step+'\n');write(folder,'assets/new.bin',randomBytes(5000));
  await assert.rejects(host.packInWorker({folder,target,hooks:{after:async s=>{if(s===step)throw Error('crash '+step);}}}),new RegExp('crash '+step));
  assert.equal(working.readState(folder).packing.from,previous.length,step);
  const doc=await read(target,'document.md');assert.ok(doc==='# Hello\n'||doc==='# After '+step+'\n');
  if(['packing','entries-written','entries-synced'].includes(step))assert.equal(doc,'# Hello\n');
  await host.packInWorker({folder,target});assert.equal(working.readState(folder).packing,undefined);assert.equal(await read(target,'document.md'),'# After '+step+'\n');
 }
});
test('a target changed behind the working copy is refused as a PackConflict from the worker',async()=>{
 const {folder,target}=await folderFor({'assets/r.txt':'one'});await host.packInWorker({folder,target});
 fs.appendFileSync(target,'junk');write(folder,'document.md','# Mine\n');
 await assert.rejects(host.packInWorker({folder,target}),error=>error instanceof pack.PackConflict&&error.code==='TARGET_CHANGED');
});
test('the event loop of the caller stays responsive during a pack of a 50 MB note',async t=>{
 const longestGap=async()=>{
  const {folder,target}=await folderFor({'img/big.png':Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),randomBytes(25*1024*1024)]),'assets/blob.bin':randomBytes(25*1024*1024)});
  let last=Date.now(),max=0;const timer=setInterval(()=>{const now=Date.now();max=Math.max(max,now-last);last=now;},10);
  try{const result=await host.packInWorker({folder,target});assert.equal(result.mode,'compact');}finally{clearInterval(timer);}
  assert.ok(fs.statSync(target).size>50*1024*1024);return max;
 };
 const {skip}=await timed(t.name,longestGap,max=>assert.ok(max<100,'the longest gap was '+max+' ms'));if(skip)t.skip(skip);
});
