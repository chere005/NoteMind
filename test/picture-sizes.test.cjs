'use strict';
// picture-sizes.cjs: the timed save is asynchronous and one at a time; flush() writes synchronously (quit).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createPictureSizes}=require('../src/main/picture-sizes.cjs');
const facts={mime:'image/jpeg',width:800,height:600};
test('save writes the kept sizes asynchronously, overlapping saves run once more, and no part file stays',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nm-sizes-save-')),file=path.join(dir,'sub','sizes.json');
 try{
  const store=createPictureSizes(file);store.set(1,100,'a.jpg',facts);
  const first=store.save();assert.equal(fs.existsSync(file),false,'the write is not synchronous');
  store.set(2,200,'b.jpg',facts);const second=store.save();await Promise.all([first,second]);
  const data=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(data.sizes.length,2);
  assert.deepEqual(fs.readdirSync(path.dirname(file)),['sizes.json']);
  assert.deepEqual(createPictureSizes(file).get(2,200,'b.jpg'),{mime:'image/jpeg',binaryGraphics:false,width:800,height:600});
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('flush writes synchronously',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nm-sizes-flush-')),file=path.join(dir,'sizes.json');
 try{const store=createPictureSizes(file);store.set(3,300,'c.jpg',facts);store.flush();assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).sizes.length,1);}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
});
