// A read-only .nm that is written as a whole (it has a password, or it is made smaller) is not replaced: that would also take its mark away.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {folder,note}=require('./helpers/files-fixes.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),nmFiles=require('../src/archive/nm-open-files.cjs'),working=require('../src/archive/nm-working.cjs'),seal=require('../src/archive/nm-seal.cjs');
const root=typeof process.getuid==='function'&&process.getuid()===0&&{skip:'root may write everywhere'};
async function setup(t,{password=false,answers=[]}={}){
 const dir=await folder(t,'read-only'),file=await note(path.join(dir,'Locked.nm')),asked=[],old=process.env.NOTEMIND_DATA;process.env.NOTEMIND_DATA=path.join(dir,'data');
 t.after(async()=>{await nmFiles.sessions().closeAll().catch(()=>{});seal.forgetAll();if(old===undefined)delete process.env.NOTEMIND_DATA;else process.env.NOTEMIND_DATA=old;});
 nmFiles.configure({dialog:{showMessageBox:async(...args)=>{const options=args.at(-1);asked.push(options);const at=options.buttons.indexOf(answers.shift());assert.ok(at>=0,options.message);return {response:at};},showSaveDialog:async()=>({filePath:path.join(dir,'Elsewhere.nm')})},sessions:{setTimer:()=>null,clearTimer:()=>{}}});
 if(password)await seal.rewrite(file,await seal.create('pw'));
 fs.chmodSync(file,0o444);t.after(()=>{try{fs.chmodSync(file,0o644);}catch{}});const bytes=fs.readFileSync(file);
 return {dir,file,asked,untouched:()=>{assert.ok(fs.readFileSync(file).equals(bytes),'not written');if(process.platform!=='win32')assert.equal(fs.statSync(file).mode&0o777,0o444);assert.deepEqual(fs.readdirSync(dir).filter(name=>/\.tmp$/.test(name)),[]);}};
}
test('typing in a read-only protected note is named as not in the file, and is kept when NoteMind quits',root,async t=>{
 const h=await setup(t,{password:true,answers:['Save As…']}),{session,doc}=await nmFiles.sessions().openDocument(h.file),typed={...doc,text:doc.text+'\ntyped words\n'};
 await assert.rejects(nmFiles.sessions().save(typed,h.file,{pack:true}),error=>error.code==='FILE_READ_ONLY'&&/"Locked\.nm" is read only\..*Save As/.test(error.message));h.untouched();
 assert.equal(await session.fileReadOnly(),true);assert.match((await session.document()).text,/typed words/);
 const {kept}=await nmFiles.sessions().closeAll();h.untouched();await nmFiles.offerKept(kept);assert.equal(h.asked.length,1);assert.match(h.asked[0].detail,/read only/);h.untouched();
 const made=await nmdoc.read(path.join(h.dir,'Elsewhere.nm'),{assets:'inline'});assert.match(made.text,/typed words/);assert.equal(Object.keys(made.assets).length,3);
});
test('a read-only note is not made smaller either',root,async t=>{
 const h=await setup(t);await assert.rejects(nmdoc.compact(h.file,{workRoot:path.join(h.dir,'work')}),error=>error.code==='FILE_READ_ONLY');h.untouched();
 const {session,doc}=await nmFiles.sessions().openDocument(h.file);await nmFiles.sessions().save({...doc,text:'short',assets:{},meta:{}},h.file,{replaceAll:true});await assert.rejects(session.pack({reason:'save',interactive:false}),error=>error.code==='FILE_READ_ONLY');h.untouched();
});
for(const password of [false,true])test('its password is not '+(password?'taken off':'set'),root,async t=>{
 const h=await setup(t,{password});await assert.rejects(seal.rewrite(h.file,password?null:await seal.create('pw')),/is read only, so its password was not changed/);h.untouched();
 assert.equal(!!await seal.sealedId(h.file),password);
});
for(const password of [false,true])test('the password window is not opened for it: '+(password?'change':'set'),root,async t=>{
 const h=await setup(t,{password}),protect=require('../src/main/protect.cjs').createProtect({ask:async()=>assert.fail('asked'),nmFiles,userData:()=>path.join(h.dir,'data')});
 await assert.rejects(protect.manage(h.file),{message:'The password of "Locked" was not '+(password?'changed':'set')+' because the file is read only.'});h.untouched();
});
