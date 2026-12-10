'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {createFileRevisionCache}=require('../src/main/file-revision-cache.cjs');

async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-file-revision-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 return {root,file:path.join(root,'note.nm')};
}

test('a cached open revision checks an unchanged file with a stat only',async t=>{
 const f=await fixture(t),bytes=Buffer.from('current note');await fs.writeFile(f.file,bytes);
 let reads=0;const cache=createFileRevisionCache({revision:async()=>{reads++;throw Error('unexpected hash');}});
 const stamp=require('../src/main/file-stamp.cjs').readFileStamp;
 cache.remember(f.file,createHash('sha256').update(bytes).digest('hex'),await stamp(f.file));
 const current=await cache.current(f.file,createHash('sha256').update(bytes).digest('hex'));
 assert.equal(current.changed,false);assert.equal(reads,0);
});

test('a changed file is hashed, while a metadata-only touch refreshes the stamp without prompting',async t=>{
 const f=await fixture(t),first=Buffer.from('first'),second=Buffer.from('second');await fs.writeFile(f.file,first);
 const cache=createFileRevisionCache(),stamp=require('../src/main/file-stamp.cjs').readFileStamp;
 cache.remember(f.file,createHash('sha256').update(first).digest('hex'),await stamp(f.file));
 await fs.writeFile(f.file,second);
 const changed=await cache.current(f.file,createHash('sha256').update(first).digest('hex'));
 assert.equal(changed.changed,true);assert.equal(changed.revision,createHash('sha256').update(second).digest('hex'));
 await fs.utimes(f.file,new Date(),new Date(Date.now()+2000));
 const touched=await cache.current(f.file,changed.revision);
 assert.equal(touched.changed,false);assert.equal(touched.revision,changed.revision);
});

test('a removed file is reported as changed without a read',async t=>{
 const f=await fixture(t),cache=createFileRevisionCache();
 const current=await cache.current(f.file,'old-revision');
 assert.deepEqual(current,{revision:null,stamp:null,changed:true});
});

test('the stable revision carries the same stat stamp that was hashed',async t=>{
 const f=await fixture(t),bytes=Buffer.from('same generation');await fs.writeFile(f.file,bytes);
 const {sourceFileRevision}=require('../src/main/source-file-revision.cjs');
 const result=await sourceFileRevision(f.file,{includeStat:true});
 assert.equal(result.sha256,createHash('sha256').update(bytes).digest('hex'));
 assert.deepEqual(result.stamp,await require('../src/main/file-stamp.cjs').readFileStamp(f.file));
});
