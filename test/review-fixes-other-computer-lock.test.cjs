// Two computers save the same file in a shared folder. The other one's lock is judged by its age alone: its process number says nothing here.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),raw=require('node:fs'),os=require('node:os'),path=require('node:path');
const {folder}=require('./helpers/files-fixes.cjs'),{withFileLock}=require('../src/main/guarded-write.cjs'),{ownerRunning}=require('../src/archive/lock-owner.cjs');
const MINUTE=60*1000,elsewhere=os.hostname()+'-other';
// A number no program has here, and one that is in use here.
const unused=()=>{for(let pid=999996;;pid-=4)try{process.kill(pid,0);}catch(error){if(error.code==='ESRCH')return pid;}};
const numbers=[['not in use here',unused],['in use here',()=>process.ppid]];
async function locked(t,pid,age=0){
 const file=path.join(await folder(t,'shared'),'Note.md'),lock=file+'.notemind-lock';await fs.writeFile(lock,JSON.stringify({pid,host:elsewhere,born:'1',token:'theirs'}));
 if(age){const at=new Date(Date.now()-age);await fs.utimes(lock,at,at);}
 return {file,lock,theirs:()=>raw.existsSync(lock)&&JSON.parse(raw.readFileSync(lock,'utf8')).token==='theirs'};
}
async function waits(h){
 let entered=false;const pending=withFileLock(h.file,async()=>{entered=true;});await new Promise(resolve=>setTimeout(resolve,250));
 assert.equal(entered,false);assert.equal(h.theirs(),true,'the other lock is still there');
 await fs.unlink(h.lock);await pending;assert.equal(entered,true);assert.equal(raw.existsSync(h.lock),false);
}
for(const [label,pid] of numbers){
 test('a save waits for the lock of another computer (process number '+label+')',async t=>{await waits(await locked(t,pid()));});
 test('a lock another computer left minutes ago does not stop a save (process number '+label+')',async t=>{
  const h=await locked(t,pid(),3*MINUTE);let entered=false;await withFileLock(h.file,async()=>{entered=true;assert.equal(h.theirs(),false);});
  assert.equal(entered,true);assert.equal(raw.existsSync(h.lock),false);
 });
}
test('a shared drive whose clock is wrong does not make a new lock old, or an old one new',async t=>{
 for(const off of [-10*MINUTE,10*MINUTE]){
  const fresh=await locked(t,unused()),old=await locked(t,unused(),3*MINUTE),mocks=['stat','lstat'].map(method=>{const real=fs[method];return t.mock.method(fs,method,async(...args)=>{const stat=await real.apply(fs,args);return Object.create(stat,{mtimeMs:{value:typeof stat.mtimeMs==='bigint'?stat.mtimeMs+BigInt(off):stat.mtimeMs+off}});});});
  await waits(fresh);let entered=false;await withFileLock(old.file,async()=>{entered=true;});assert.equal(entered,true);
  for(const mock of mocks)mock.mock.restore();
 }
});
test('a lock whose age is not known counts',()=>{assert.equal(ownerRunning({pid:unused(),host:elsewhere}),true);assert.equal(ownerRunning({pid:unused(),host:os.hostname()}),false,'this computer knows its own');});
