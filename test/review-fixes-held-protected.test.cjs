// Another program holds a password protected note for a moment (a virus scanner, a backup, a sync program) just when NoteMind looks at it: it
// stays protected, its password is not asked for again, the next save works, and nothing of it is ever written in the clear.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs'),seal=require('../src/archive/nm-seal.cjs');
async function diary(t){
 const h=await library(t),file=path.join(h.notes,'Diary.nm');t.after(()=>seal.forgetAll());
 await h.note(file,'SECRETTEXT one');await h.close(file);const salt=await seal.create('password',{kdf:{logN:10,r:8,p:1}});await seal.rewrite(file,salt);await h.store.seal(file);
 const doc=await h.edit(await h.open(file),'SECRETTEXT two',{automatic:true}),{open}=fs;t.after(()=>{fs.open=open;});
 h.hold=async run=>{fs.open=async(at,...rest)=>{if(path.resolve(String(at))===file)throw Object.assign(Error('EBUSY: held'),{code:'EBUSY',syscall:'open',path:at});return open(at,...rest);};try{return await run();}finally{fs.open=open;}};
 h.clear=async()=>{const found=[];for(const item of await fs.readdir(h.root,{recursive:true,withFileTypes:true}))if(item.isFile()){const at=path.join(item.parentPath??item.path,item.name);if((await fs.readFile(at)).includes('SECRETTEXT'))found.push(at);}return found;};
 return {h,file,salt,doc};
}
test('a protected note that is held for a moment stays protected and can be saved afterwards',async t=>{
 for(const [how,look] of [['a look at its password',({file})=>seal.adopt(file)],['a save that fails',({h,doc})=>assert.rejects(h.edit(doc,'SECRETTEXT three'))]]){
  const d=await diary(t),{h,file,salt,doc}=d;assert.deepEqual(await h.clear(),[]);
  await h.hold(()=>look(d));assert.equal(seal.coverOf(file),salt,how);
  await h.edit(doc,'SECRETTEXT four');await h.close(file);
  assert.equal(await seal.sealedId(file),salt);assert.equal((await h.open(file)).text,'SECRETTEXT four');assert.deepEqual(await h.clear(),[],how);
 }
});
test('a file that is gone, or was never protected, has no password',async t=>{
 const {h,file}=await diary(t),plain=await h.note('Plain.nm','words');await h.close(plain.path);await h.close(file);
 assert.equal(await seal.sealedId(plain.path),null);await fs.rm(file);assert.equal(await seal.sealedId(file),null);
});
