// replace-file.cjs on drives and systems that refuse things: Windows, where a file that somebody has open cannot be replaced, moved or removed.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const replacing=require('../src/archive/replace-file.cjs');
const refusal=code=>Object.assign(Error(code+': operation not permitted'),{code});
function setup(t,{over={},platform='win32'}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nm-replace-')),dir=path.join(root,'Notes'),file=path.join(dir,'Note.md'),temp=path.join(dir,'.Note.md.tmp');fs.mkdirSync(dir);fs.writeFileSync(file,'one');fs.writeFileSync(temp,'ours');
 const told=[],before={...replacing.seams};replacing.useFolder(path.join(root,'replaced'));replacing.setOnKept(item=>told.push(item));Object.assign(replacing.seams,{platform,native:null,fs:Object.assign(Object.create(fs),over)});
 t.after(()=>{for(const record of [...replacing.held.values()]){clearTimeout(record.timer);replacing.held.delete(record.id);}Object.assign(replacing.seams,before);replacing.useFolder(null);replacing.setOnKept(null);fs.rmSync(root,{recursive:true,force:true});});
 const settle=()=>{for(const record of [...replacing.held.values()])replacing.settle(record,{wait:false});};
 return {root,dir,file,temp,told,settle,left:()=>fs.existsSync(path.join(root,'replaced'))?fs.readdirSync(path.join(root,'replaced')):[],names:()=>fs.readdirSync(dir).sort()};
}
test('a file that is held for a moment is tried again, and checked again before every try',async t=>{
 let refused=0,checks=0;const h=setup(t,{over:{renameSync(from,to){if(to.endsWith('Note.md')&&refused++<3)throw refusal(['EPERM','EBUSY','EACCES'][refused-1]);return fs.renameSync(from,to);}}});
 await replacing.replaceFile(h.temp,h.file,{verify:()=>{checks++;assert.equal(fs.readFileSync(h.file,'utf8'),'one');}});
 assert.equal(checks,4);assert.equal(fs.readFileSync(h.file,'utf8'),'ours');assert.deepEqual(h.names(),['Note.md']);h.settle();assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);
});
test('a version that arrives while a held file is waited for is not replaced',async t=>{
 let first=true;const h=setup(t,{over:{renameSync(from,to){if(to.endsWith('Note.md')&&first){first=false;fs.writeFileSync(to,'theirs');throw refusal('EBUSY');}return fs.renameSync(from,to);}}});
 await assert.rejects(replacing.replaceFile(h.temp,h.file),{code:'FILE_CHANGED'});
 assert.equal(fs.readFileSync(h.file,'utf8'),'theirs');assert.equal(fs.readFileSync(h.temp,'utf8'),'ours');assert.deepEqual(h.left(),[]);
});
test('a file that stays held is given up, whole, and nothing is left over',async t=>{
 for(const platform of ['win32','darwin'])await t.test(platform,async t=>{
  let tries=0;const h=setup(t,{platform,over:{renameSync(){tries++;throw refusal('EPERM');}}});
  await assert.rejects(replacing.replaceFile(h.temp,h.file,{attempts:3}),{code:'EPERM'});assert.equal(tries,platform==='win32'?4:1);
  assert.equal(fs.readFileSync(h.file,'utf8'),'one');assert.deepEqual(h.left(),[]);
 });
});
test('without second names, or without a place for a record, the file is replaced all the same',async t=>{
 for(const over of [{linkSync(){throw refusal('EPERM');}},{mkdirSync(){throw refusal('ENOSPC');},writeFileSync(){throw refusal('ENOSPC');}}])await t.test(Object.keys(over)[0],async t=>{
  const h=setup(t,{over});let tries=0;await replacing.replaceFile(h.temp,h.file,{verify:()=>{tries++;}});
  assert.equal(tries,1);assert.equal(fs.readFileSync(h.file,'utf8'),'ours');h.settle();assert.deepEqual(h.names(),['Note.md']);assert.deepEqual(h.left(),[]);
 });
});
test('written to in the last instant, and held open there: it cannot go back, so it is kept beside the file',async t=>{
 const h=setup(t,{over:{renameSync(from,to){if(from.includes('replaced')&&to.endsWith('Note.md'))throw refusal('EBUSY');if(from.endsWith('.tmp'))fs.writeFileSync(to,'their words');return fs.renameSync(from,to);}}});
 await replacing.replaceFile(h.temp,h.file);h.settle();
 const copy=path.join(h.dir,'Note (from another program).md');assert.deepEqual(h.told,[{file:h.file,copy}]);assert.equal(fs.readFileSync(copy,'utf8'),'their words');assert.equal(fs.readFileSync(h.file,'utf8'),'ours');
});
for(const kind of ['swap','link'])test('ours, opened by another program in the instant it was in place, is looked at again too ('+kind+')',async t=>{
 const h=setup(t,{platform:'darwin'}),swap=(a,b)=>{const c=a+'.c';fs.renameSync(a,c);fs.renameSync(b,a);fs.renameSync(c,b);return null;};let fd=null,did=false;
 replacing.seams.native=kind==='swap'?{swap,exclusive:null}:null;
 // Theirs is written into the old file at the last moment, so it goes back; ours is open in the other program by then.
 replacing.seams.step=name=>{if(did)return;if(name==='compared')fs.writeFileSync(h.file,'their words');if(name==='replaced'){did=true;fd=fs.openSync(h.file,'r+');}};
 const {own}=await replacing.replaceFile(h.temp,h.file,{verify:()=>{}});replacing.seams.step=null;
 try{fs.ftruncateSync(fd,0);fs.writeSync(fd,'written into ours');}finally{fs.closeSync(fd);}
 if(kind==='link'&&process.platform==='win32'){
  // Open there, ours cannot make room again: it stays in place, where the next look sees what was written into it, and theirs is kept beside.
  assert.equal(fs.readFileSync(h.file,'utf8'),'written into ours');assert.ok(!replacing.landed(own,replacing.look(h.file)));h.settle();
  const copy=path.join(h.dir,'Note (from another program).md');assert.deepEqual(h.told,[{file:h.file,copy}]);assert.equal(fs.readFileSync(copy,'utf8'),'their words');assert.deepEqual(h.names(),['Note (from another program).md','Note.md']);assert.deepEqual(h.left(),[]);return;
 }
 assert.ok(replacing.same(own,replacing.look(h.file)));assert.ok(!h.names().some(name=>name.endsWith('.tmp')));h.settle();
 assert.notEqual(fs.readFileSync(h.file,'utf8'),'written into ours');assert.ok(h.names().some(name=>fs.readFileSync(path.join(h.dir,name),'utf8')==='written into ours'),h.names().join());assert.deepEqual(h.left(),[]);
});
test('the file that was taken out is never left where the caller cleans up',async t=>{
 // The looks after the swap fail, and so does the move into NoteMind's own folder.
 let after=false;const h=setup(t,{platform:'darwin',over:{lstatSync(...args){if(after){after=false;throw refusal('EIO');}return fs.lstatSync(...args);},renameSync(from,to){if(to.includes('replaced'))throw refusal('EXDEV');return fs.renameSync(from,to);}}});
 const swap=(a,b)=>{const c=a+'.c';fs.renameSync(a,c);fs.renameSync(b,a);fs.renameSync(c,b);return null;};replacing.seams.native={swap,exclusive:null};
 replacing.seams.step=name=>{if(name==='compared')fs.writeFileSync(h.file,'their words');if(name==='replaced')after=true;};
 await assert.rejects(replacing.replaceFile(h.temp,h.file),{code:'FILE_CHANGED'});replacing.seams.step=null;fs.rmSync(h.temp,{force:true});h.settle();
 assert.ok(h.names().some(name=>fs.readFileSync(path.join(h.dir,name),'utf8')==='their words'),h.names().join());assert.deepEqual(h.left(),[]);
});
test('a name that is taken is never used for the copy, and one that cannot be made is told with its place',async t=>{
 const late=async h=>{await replacing.replaceFile(h.temp,h.file);const [record]=replacing.held.values();fs.writeFileSync(record.hold,'their words');h.settle();return record;};
 await t.test('taken',async t=>{const h=setup(t);fs.writeFileSync(path.join(h.dir,'Note (from another program).md'),'mine');await late(h);assert.deepEqual(h.told,[{file:h.file,copy:path.join(h.dir,'Note (from another program 2).md')}]);assert.equal(fs.readFileSync(path.join(h.dir,'Note (from another program).md'),'utf8'),'mine');});
 await t.test('refused',async t=>{
  let refuse=false;const h=setup(t,{over:{linkSync(from,to){if(refuse)throw refusal('EPERM');return fs.linkSync(from,to);},renameSync(from,to){if(refuse)throw refusal('EPERM');return fs.renameSync(from,to);},copyFileSync(){throw refusal('ENOSPC');}}});
  await replacing.replaceFile(h.temp,h.file);refuse=true;const [record]=replacing.held.values();fs.writeFileSync(record.hold,'their words');h.settle();
  assert.equal(h.told.length,1);assert.equal(h.told[0].copy,record.hold);assert.ok(h.told[0].error);assert.equal(fs.readFileSync(record.hold,'utf8'),'their words');
  refuse=false;replacing.settleLeft({running:()=>false});assert.equal(h.left().length,2,'this process is still running');
 });
});
test('a time that Windows corrects late, over the same content, is no other version',async t=>{
 const h=setup(t),sha256=require('node:crypto').createHash('sha256').update('one').digest('hex');await replacing.replaceFile(h.temp,h.file,{known:{sha256}});
 const [record]=replacing.held.values();fs.utimesSync(record.hold,new Date(),new Date(Date.now()+5000));h.settle();assert.deepEqual(h.told,[]);assert.deepEqual(h.left(),[]);
});
test('an old file that a scanner holds is removed later',async t=>{
 let busy=true;const h=setup(t,{over:{unlinkSync(file){if(busy&&file.includes('replaced')&&file.endsWith('.md'))throw refusal('EBUSY');return fs.unlinkSync(file);}}});
 await replacing.replaceFile(h.temp,h.file);const [record]=replacing.held.values();replacing.settle(record);assert.equal(h.left().length,2);assert.equal(replacing.held.size,1);
 busy=false;replacing.settle(record);assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);
});
test('a free name is taken only while it is free',async t=>{
 for(const native of [null,undefined])await t.test(native===null?'links':'the system\'s own call',async t=>{
  const h=setup(t);replacing.seams.native=native;const to=path.join(h.dir,'New.md');
  replacing.moveNew(h.temp,to);assert.equal(fs.readFileSync(to,'utf8'),'ours');assert.equal(fs.existsSync(h.temp),false);
  assert.throws(()=>replacing.moveNew(to,h.file),{code:'EEXIST'});assert.equal(fs.readFileSync(h.file,'utf8'),'one');
  fs.mkdirSync(path.join(h.dir,'folder'));replacing.moveNew(path.join(h.dir,'folder'),path.join(h.dir,'folder 2'));assert.ok(fs.statSync(path.join(h.dir,'folder 2')).isDirectory());
  assert.throws(()=>replacing.moveNew(path.join(h.dir,'folder 2'),to),{code:'EEXIST'});
 });
});
test('a file is removed only while it is the one that was checked',async t=>{
 const h=setup(t),seen=replacing.look(h.file);replacing.seams.step=()=>{fs.writeFileSync(h.temp,'theirs');fs.renameSync(h.temp,h.file);};
 assert.equal(replacing.removeOwned(h.file,seen),false);assert.equal(fs.readFileSync(h.file,'utf8'),'theirs');
 replacing.seams.step=null;assert.equal(replacing.removeOwned(h.file,replacing.look(h.file)),true);assert.deepEqual(h.names(),[]);
});
test('a link to a file is replaced as before, and the file it leads to stays',async t=>{
 const h=setup(t,{platform:process.platform}),real=path.join(h.dir,'Real.md');replacing.seams.native=undefined;fs.renameSync(h.file,real);
 try{fs.symlinkSync(real,h.file);}catch(error){if(process.platform!=='win32'||error.code!=='EPERM')throw error;return t.skip('this user may not make links');}
 await replacing.replaceFile(h.temp,h.file);assert.equal(fs.readFileSync(h.file,'utf8'),'ours');assert.equal(fs.readFileSync(real,'utf8'),'one');h.settle();assert.deepEqual(h.left(),[]);
});
test('what a kill left beside the file is settled without any record of it',async t=>{
 // No room for the record, and NoteMind's folder is on another drive.
 const h=setup(t,{over:{mkdirSync(){throw refusal('ENOSPC');},writeFileSync(){throw refusal('ENOSPC');}}}),old=name=>h.names().filter(item=>item.endsWith('.old')&&item.includes(name)),late=time=>{const {lstatSync}=fs;t.mock.method(fs,'lstatSync',(...args)=>{const stat=lstatSync(...args);if(stat&&!args[1]?.bigint)stat.ctimeMs-=time;return stat;});};
 const long='N'.repeat(236)+'.md';for(const name of ['Note.md','Other.md',long]){fs.writeFileSync(path.join(h.dir,name),'one');fs.writeFileSync(h.temp,'ours');await replacing.replaceFile(h.temp,path.join(h.dir,name));}
 assert.equal(old('').length,3);for(const record of [...replacing.held.values()]){clearTimeout(record.timer);replacing.held.delete(record.id);if(!record.file.endsWith('Note.md'))fs.writeFileSync(record.hold,'their late words');}
 replacing.settleBeside(h.dir);assert.equal(old('').length,3,'another NoteMind may still be looking');
 late(61000);replacing.settleBeside(h.dir);t.mock.restoreAll();
 assert.deepEqual(old(''),[]);assert.deepEqual(h.told.map(item=>path.basename(item.file)).sort(),[long,'Other.md'].sort());
 for(const {copy} of h.told)assert.equal(fs.readFileSync(copy,'utf8'),'their late words');assert.equal(fs.readFileSync(h.file,'utf8'),'ours');
});
test('a file that is locked, so that not even the check can read it, is waited for like one that cannot be replaced',async t=>{
 for(const platform of ['win32','darwin'])await t.test(platform,async t=>{
  let checks=0,busy=3;const h=setup(t,{platform}),verify=async()=>{checks++;if(busy-->0)throw refusal('EBUSY');};
  if(platform==='win32'){await replacing.replaceFile(h.temp,h.file,{verify});assert.equal(checks,4);assert.equal(fs.readFileSync(h.file,'utf8'),'ours');fs.writeFileSync(h.temp,'ours');}
  checks=0;busy=Infinity;const now=fs.readFileSync(h.file);await assert.rejects(replacing.replaceFile(h.temp,h.file,{verify,attempts:3}),{code:'EBUSY'});assert.equal(checks,platform==='win32'?4:1);assert.ok(fs.readFileSync(h.file).equals(now));
  h.settle();assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);
 });
});
test('a second name that cannot be removed after a refusal is removed later, and is no other version',async t=>{
 for(const near of [true,false])await t.test(near?'in our folder':'beside the file, without a record',async t=>{
  let busy=true;const h=setup(t,{over:{renameSync(from,to){if(busy&&to.endsWith('Note.md'))throw refusal('EPERM');return fs.renameSync(from,to);},unlinkSync(file){if(busy&&/replaced.*\.md$|\.old$/.test(file))throw refusal('EBUSY');return fs.unlinkSync(file);},
   ...(near?{}:{mkdirSync(){throw refusal('ENOSPC');},writeFileSync(){throw refusal('ENOSPC');}})}}),waiting=()=>[...h.left().filter(name=>name.endsWith('.md')),...h.names().filter(name=>name.endsWith('.old'))];
  await assert.rejects(replacing.replaceFile(h.temp,h.file,{attempts:1}),{code:'EPERM'});assert.equal(waiting().length,2);assert.equal(replacing.held.size,2);
  fs.writeFileSync(h.file,'written in place later');busy=false;
  if(near)h.settle();
  else{for(const record of [...replacing.held.values()]){clearTimeout(record.timer);replacing.held.delete(record.id);}const {lstatSync}=fs;t.mock.method(fs,'lstatSync',(...args)=>{const stat=lstatSync(...args);if(stat&&!args[1]?.bigint)stat.ctimeMs-=61000;return stat;});replacing.settleBeside(h.dir);t.mock.restoreAll();}
  assert.deepEqual(waiting(),[]);assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);assert.equal(fs.readFileSync(h.file,'utf8'),'written in place later');
 });
});
test('a file that cannot be removed after all has its name again',async t=>{
 const h=setup(t,{over:{unlinkSync(file){if(file.endsWith('.tmp'))throw refusal('EBUSY');return fs.unlinkSync(file);},linkSync(){throw refusal('EPERM');}}});fs.rmSync(h.temp);
 assert.throws(()=>replacing.removeOwned(h.file,replacing.look(h.file)),{code:'EBUSY'});assert.deepEqual(h.names(),['Note.md']);assert.equal(fs.readFileSync(h.file,'utf8'),'one');assert.deepEqual(h.told,[]);
});
