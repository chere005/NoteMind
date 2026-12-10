const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const working=require('../src/archive/nm-working.cjs'),pack=require('../src/archive/nm-pack.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),zip=require('../src/archive/nm-zip.cjs');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nm-work-'));
test('a live foreign owner blocks; a dead one is taken over',()=>{
 const folder=temp();fs.writeFileSync(path.join(folder,working.LOCK_NAME),JSON.stringify({pid:555,host:os.hostname(),token:'t',started:'x'}));
 assert.equal(working.acquireLock(folder,{pid:1,alive:()=>true}).acquired,false);
 const taken=working.acquireLock(folder,{pid:1,alive:()=>false});assert.equal(taken.acquired,true);
 working.releaseLock(folder,{token:'someone-else'});assert.ok(working.readLock(folder),'a foreign token does not release');
 working.releaseLock(folder,taken.record);assert.equal(working.readLock(folder),null);
});
test('rename retries a bounded number of times on Windows sharing errors, then gives up',async()=>{
 let calls=0;const stat=async()=>null,io={stat,rename:async()=>{calls++;if(calls<3)throw Object.assign(Error('busy'),{code:'EPERM'});}};
 await working.renameWithRetry('a','b',{io,attempts:5,platform:'win32'});assert.equal(calls,3);
 calls=0;const stuck={stat,rename:async()=>{calls++;throw Object.assign(Error('busy'),{code:'EBUSY'});}};
 await assert.rejects(working.renameWithRetry('a','b',{io:stuck,attempts:4,platform:'win32'}),/busy/);assert.equal(calls,5,'attempts+1 tries, then it gives up');
 const hard={stat,rename:async()=>{calls++;throw Object.assign(Error('nope'),{code:'ENOENT'});}};calls=0;await assert.rejects(working.renameWithRetry('a','b',{io:hard,attempts:4,platform:'win32'}),/nope/);assert.equal(calls,1);
});
test('a crashed save is found by scan, classified, and either packed or discarded',async()=>{
 const dir=temp(),file=path.join(dir,'N.nm'),root=path.join(dir,'open');
 await nmdoc.write({id:'w1',text:'one\n',assets:{},meta:{}},file,{workRoot:root});
 // simulate a session that unpacked, changed the text, and crashed before packing
 const make=async(id)=>{const {folder}=working.allocateFolder(root,id,file);await pack.unpack(file,folder);await working.writeState(folder,{...working.newState({id,source:await working.takeStamp(file)}),changed:new Date(Date.now()+1000).toISOString()});fs.writeFileSync(path.join(folder,'document.md'),'two\n');return folder;};
 const folder=await make('w1');
 let found=await nmdoc.scan(root);assert.equal(found.length,1);assert.equal(found[0].status,'newer');
 const live=working.acquireLock(folder);assert.deepEqual(await nmdoc.scan(root,{alive:()=>true}),[],'a folder held by this process is not offered');working.releaseLock(folder,live.record);
 await nmdoc.settle(found[0],'pack');assert.equal((await nmdoc.read(file,{assets:'inline'})).text,'two\n');assert.equal(fs.existsSync(folder),false);
 // the file changed behind the working copy: both
 const f2=await make('w1');fs.appendFileSync(file,'x');
 found=await nmdoc.scan(root);assert.equal(found[0].status,'both');
 await nmdoc.settle(found[0],'discard');assert.equal(fs.existsSync(f2),false);
 // the file is gone: orphan
 await nmdoc.write({id:'w1',text:'three\n',assets:{},meta:{}},file,{workRoot:root});const f3=await make('w1');fs.rmSync(file);
 found=await nmdoc.scan(root);assert.equal(found[0].status,'orphan');
 // an interrupted append (packing marker) is still 'newer' and completes
 await nmdoc.write({id:'w2',text:'four\n',assets:{},meta:{}},file,{workRoot:root});const f4=await make('w2');
 await assert.rejects(pack.pack({folder:f4,target:file,hooks:{after:async s=>{if(s==='entries-written')throw Error('crash');}}}),/crash/);
 fs.rmSync(f3,{recursive:true,force:true});
 found=await nmdoc.scan(root);assert.equal(found[0].status,'newer');await nmdoc.settle(found[0],'pack');assert.equal((await nmdoc.read(file,{assets:'inline'})).text,'two\n');
});
test('opening or scanning never modifies a file that is only viewed',async()=>{
 const dir=temp(),file=path.join(dir,'N.nm'),root=path.join(dir,'open');await nmdoc.write({id:'v1',text:'x\n',assets:{},meta:{}},file,{workRoot:root});
 const before=fs.readFileSync(file),mtime=fs.statSync(file).mtimeMs;await nmdoc.read(file,{assets:'inline'});await nmdoc.scan(root);
 assert.ok(fs.readFileSync(file).equals(before));assert.equal(fs.statSync(file).mtimeMs,mtime);
});
