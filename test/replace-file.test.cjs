// replace-file.cjs on drives and systems that refuse things: Windows, where a file that somebody has open cannot be replaced, moved or removed.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const replacing=require('../src/archive/replace-file.cjs');
const WAITS=/\.[0-9a-f]{8}-[0-9a-z]+-[0-9a-z]+\.tmp$/;   // an old file that is looked at once more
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
 let busy=true;const h=setup(t,{over:{unlinkSync(file){if(busy&&WAITS.test(file))throw refusal('EBUSY');return fs.unlinkSync(file);}}});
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
 const h=setup(t),seen=replacing.look(h.file);replacing.seams.step=name=>{if(name==='compared'){fs.writeFileSync(h.temp,'theirs');fs.renameSync(h.temp,h.file);}};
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
 const h=setup(t,{over:{mkdirSync(){throw refusal('ENOSPC');},writeFileSync(){throw refusal('ENOSPC');}}}),old=name=>h.names().filter(item=>WAITS.test(item)&&item.includes(name)),late=time=>{const {lstatSync}=fs;t.mock.method(fs,'lstatSync',(...args)=>{const stat=lstatSync(...args);if(stat&&!args[1]?.bigint)stat.ctimeMs-=time;return stat;});};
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
  let busy=true;const h=setup(t,{over:{renameSync(from,to){if(busy&&to.endsWith('Note.md'))throw refusal('EPERM');return fs.renameSync(from,to);},unlinkSync(file){if(busy&&WAITS.test(file))throw refusal('EBUSY');return fs.unlinkSync(file);},
   ...(near?{}:{mkdirSync(){throw refusal('ENOSPC');},writeFileSync(){throw refusal('ENOSPC');}})}}),waiting=()=>[...h.left(),...h.names()].filter(name=>WAITS.test(name));
  await assert.rejects(replacing.replaceFile(h.temp,h.file,{attempts:1}),{code:'EPERM'});assert.equal(waiting().length,2);assert.equal(replacing.held.size,2);
  fs.writeFileSync(h.file,'written in place later');busy=false;
  if(near)h.settle();
  else{for(const record of [...replacing.held.values()]){clearTimeout(record.timer);replacing.held.delete(record.id);}const {lstatSync}=fs;t.mock.method(fs,'lstatSync',(...args)=>{const stat=lstatSync(...args);if(stat&&!args[1]?.bigint)stat.ctimeMs-=61000;return stat;});replacing.settleBeside(h.dir);t.mock.restoreAll();}
  assert.deepEqual(waiting(),[]);assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);assert.equal(fs.readFileSync(h.file,'utf8'),'written in place later');
 });
});
// ---------- a drive without second names: held while it is compared and replaced ----------
// `hold` stands in for the system's; what it opened must be closed again, whatever happens.
function heldSetup(t,{over={},take=()=>true}={}){
 const events=[];let open=0;const h=setup(t,{over:{linkSync(){throw refusal('ENOTSUP');},renameSync(from,to){if(to.endsWith('Note.md'))events.push('rename');return fs.renameSync(from,to);},...over}});replacing.stiff.clear();
 replacing.seams.hold=file=>{assert.equal(file,h.file);assert.equal(open,0,'held twice');const how=take(h);if(how!==true)return how;open++;events.push('hold');return ()=>{assert.equal(open,1,'closed twice');open--;events.push('close');};};
 replacing.seams.step=name=>{events.push(name);};
 t.after(()=>{replacing.stiff.clear();assert.equal(open,0,'left open');});
 return Object.assign(h,{events,open:()=>open,read:()=>fs.readFileSync(h.file,'utf8')});
}
const theirWords=h=>{fs.writeFileSync(h.file+'.other','their words');fs.renameSync(h.file+'.other',h.file);};
test('without second names the file is held from the last comparison to the rename',async t=>{
 const h=heldSetup(t);await replacing.replaceFile(h.temp,h.file,{verify:()=>{h.events.push('verify');}});
 assert.deepEqual(h.events,['verify','checked','hold','compared','rename','close','replaced','done']);assert.equal(h.read(),'ours');assert.deepEqual(h.names(),['Note.md']);assert.deepEqual(h.left(),[]);
});
test('what was written before the file could be held is seen by the comparison under the hold',async t=>{
 for(const way of ['written into','replaced'])await t.test(way,async t=>{
  let first=true;const h=heldSetup(t,{take(h){if(first){first=false;if(way==='replaced')theirWords(h);else fs.writeFileSync(h.file,'their words');}return true;}});
  await assert.rejects(replacing.replaceFile(h.temp,h.file),{code:'FILE_CHANGED'});assert.ok(!h.events.includes('rename'));assert.equal(h.read(),'their words');assert.equal(h.open(),0);assert.deepEqual(h.left(),[]);
 });
});
test('the hold is closed whatever goes wrong under it',async t=>{
 let failing=false;const fail=code=>{if(failing){failing=false;throw refusal(code);}};
 for(const [name,over,step] of [['the comparison',{lstatSync(...args){fail('EIO');return fs.lstatSync(...args);}},null],['the rename',{renameSync(from,to){if(to.endsWith('Note.md'))fail('ENOSPC');return fs.renameSync(from,to);}},null],['anything between',{},()=>{fail('EIO');}]])await t.test(name,async t=>{
  const h=heldSetup(t,{over,take(){failing=true;return true;}});if(step)replacing.seams.step=at=>{if(at==='compared')step();};
  await assert.rejects(replacing.replaceFile(h.temp,h.file),{code:name==='the rename'?'ENOSPC':'EIO'});assert.equal(h.open(),0);assert.equal(h.read(),'one');assert.deepEqual(h.left(),[]);
 });
});
test('while another program has the file open to write it is waited for, and compared again after that',async t=>{
 let refused=0,checks=0;const h=heldSetup(t,{take:()=>refused++<3?'EBUSY':true});
 await replacing.replaceFile(h.temp,h.file,{verify:()=>{checks++;}});assert.equal(refused,5);assert.equal(checks,2);assert.equal(h.events.filter(name=>name==='rename').length,1);assert.ok(h.events.includes('hold'));assert.equal(h.read(),'ours');
});
test('what that program writes meanwhile is not replaced',async t=>{
 let refused=0;const h=heldSetup(t,{take(h){if(refused++===2)fs.writeFileSync(h.file,'their words');return refused<4?'EBUSY':true;}});
 await assert.rejects(replacing.replaceFile(h.temp,h.file),{code:'FILE_CHANGED'});assert.equal(h.read(),'their words');assert.ok(!h.events.includes('rename'));
});
test('one that never closes it does not keep the file from being saved, and is waited for once, 200 ms at most, for as long as it has it open',async t=>{
 let tries=0,checks=0,busy=true;const h=heldSetup(t,{take:()=>{tries++;return busy?'EBUSY':true;}}),save=async text=>{fs.writeFileSync(h.temp,text);tries=0;const at=Date.now();await replacing.replaceFile(h.temp,h.file,{verify:()=>{checks++;}});assert.equal(h.read(),text);return Date.now()-at;};
 const first=await save('ours');assert.ok(first>=180&&first<700,first+' ms');assert.equal(checks,2);assert.ok(tries>4);assert.deepEqual(h.left(),[]);
 for(const text of ['two','three']){const again=await save(text);assert.ok(tries<=2&&again<150,again+' ms');}
 busy=false;await save('four');busy=true;await save('five');assert.ok(tries>4,'not waited for any more');
});
test('a drive that refuses the rename because of the hold gets it without, compared again, and is not held any more after the second time',async t=>{
 const h=heldSetup(t,{over:{renameSync(from,to){if(to.endsWith('Note.md')&&h.open())throw refusal('EPERM');return fs.renameSync(from,to);}}});
 for(let n=1;n<=4;n++){
  h.events.length=0;fs.writeFileSync(h.temp,'ours '+n);await replacing.replaceFile(h.temp,h.file);assert.equal(h.read(),'ours '+n);assert.equal(h.events.filter(name=>name==='hold').length,n<=2?1:0);
 }
 replacing.stiff.clear();fs.writeFileSync(h.temp,'ours');let did=false;const {hold}=replacing.seams;replacing.seams.hold=file=>{const close=hold(file);return ()=>{close();if(!did){did=true;theirWords(h);}};};
 await assert.rejects(replacing.replaceFile(h.temp,h.file),{code:'FILE_CHANGED'});assert.equal(h.read(),'their words');
});
test('refused without the hold too, it is tried again without it, for as long as before',async t=>{
 let refused=0;const h=heldSetup(t,{over:{renameSync(from,to){if(to.endsWith('Note.md')&&refused++<4)throw refusal('EBUSY');return fs.renameSync(from,to);}}});
 await replacing.replaceFile(h.temp,h.file);assert.equal(h.read(),'ours');assert.equal(h.events.filter(name=>name==='hold').length,1);assert.deepEqual(h.left(),[]);
});
test('where nothing can be held the file is replaced as before',async t=>{
 for(const [name,take] of [['no such call',null],['another error',()=>null],['the call itself fails',()=>{throw Error('koffi');}]])await t.test(name,async t=>{
  const h=heldSetup(t,take?{take}:{});if(!take)replacing.seams.hold=null;await replacing.replaceFile(h.temp,h.file);assert.equal(h.read(),'ours');assert.deepEqual(h.left(),[]);
 });
});
test('a file that has a second name is not held',async t=>{
 const h=heldSetup(t,{over:{linkSync:fs.linkSync}});await replacing.replaceFile(h.temp,h.file);assert.ok(!h.events.includes('hold'));h.settle();assert.equal(h.read(),'ours');
});
test('Windows: held, the file can be read and not written, nor held by another NoteMind; a program that is writing is waited for',{skip:process.platform!=='win32'},async t=>{
 const h=setup(t,{over:{linkSync(){throw refusal('ENOTSUP');}}});replacing.stiff.clear();t.after(()=>replacing.stiff.clear());let met=null;
 // NTFS refuses our own rename under the hold: it is done directly after.
 replacing.seams.step=name=>{if(name==='compared'){assert.equal(fs.readFileSync(h.file,'utf8'),'one');met=[];const again=replacing.windowsHold(h.file);if(typeof again==='function')again();met.push(again);for(const act of [()=>fs.appendFileSync(h.file,'x'),()=>fs.closeSync(fs.openSync(h.file,'r+'))])try{act();met.push('done');}catch(error){met.push(error.code);}}};
 await replacing.replaceFile(h.temp,h.file);assert.deepEqual(met,['EBUSY','EBUSY','EBUSY']);assert.equal(fs.readFileSync(h.file,'utf8'),'ours');fs.appendFileSync(h.file,'!');assert.equal(fs.readFileSync(h.file,'utf8'),'ours!');
 fs.writeFileSync(h.temp,'ours again');replacing.stiff.clear();replacing.seams.step=null;const fd=fs.openSync(h.file,'r+');setTimeout(()=>{fs.writeSync(fd,'their words',0);fs.closeSync(fd);},60);
 await assert.rejects(replacing.replaceFile(h.temp,h.file),{code:'FILE_CHANGED'});assert.equal(fs.readFileSync(h.file,'utf8'),'their words');assert.deepEqual(h.left(),[]);
});
