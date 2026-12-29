// NoteMind is killed during a save beside the file (the disk of its data folder is full): what it leaves in the person's folder goes when the file is
// next opened or saved, unless it is in use, something else, or all there is of what was typed.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {folder,note}=require('./helpers/files-fixes.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),nmFiles=require('../src/archive/nm-open-files.cjs'),{clearLeft}=require('../src/archive/nm-save-beside.cjs');
const left=dir=>fs.readdirSync(dir).filter(name=>name.startsWith('.notemind-save-'));
// A process that ends itself at `point` of the save.
function killed(file,point,password=null){
 const code=`const fsp=require('node:fs/promises'),beside=require(${JSON.stringify(require.resolve('../src/archive/nm-save-beside.cjs'))}),pack=require(${JSON.stringify(require.resolve('../src/archive/nm-pack.cjs'))}),{NmSessions}=require(${JSON.stringify(require.resolve('../src/archive/nm-session.cjs'))}),nmdoc=require(${JSON.stringify(require.resolve('../src/archive/nm-document.cjs'))});
const end=()=>process.kill(process.pid,'SIGKILL'),point=${JSON.stringify(point)},file=${JSON.stringify(file)};
(async()=>{if(${JSON.stringify(password)}){const seal=require(${JSON.stringify(require.resolve('../src/archive/nm-seal.cjs'))});await seal.rewrite(file,await seal.create(${JSON.stringify(password)}));}const doc=await nmdoc.read(file,{assets:'inline'});
if(point==='unpacking'){const unpack=pack.unpack;pack.unpack=async(...args)=>{await unpack(...args);end();};}
if(point==='applied')NmSessions.prototype.save=async function(doc,file,options){const session=await this.open(file,{create:true});await session.applyDocument(doc,options);end();};
if(point==='saved')NmSessions.prototype.save=(save=>async function(...args){await save.apply(this,args);end();})(NmSessions.prototype.save);
if(point==='removing'){const rm=fsp.rm;fsp.rm=async(at,...rest)=>{if(/notemind-save-[^/\\\\]*$/.test(at))end();return rm(at,...rest);};}
await beside.saveBeside({...doc,text:doc.text+'\\ntyped at last\\n'},file,{sessions:{get:()=>null}});})().catch(error=>{console.error(error);process.exit(3);});`;
 const run=spawnSync(process.execPath,['-e',code],{encoding:'utf8',windowsHide:true});assert.equal(run.signal,'SIGKILL',run.stderr);
}
function app(t,dir,answers=[]){
 const asked=[],old=process.env.NOTEMIND_DATA;process.env.NOTEMIND_DATA=path.join(dir,'data');t.after(()=>{if(old===undefined)delete process.env.NOTEMIND_DATA;else process.env.NOTEMIND_DATA=old;});
 nmFiles.configure({dialog:{showMessageBox:async(...args)=>{const options=args.at(-1);asked.push(options.message);const answer=answers.shift();assert.ok(options.buttons.includes(answer),options.message+' '+answer);return {response:options.buttons.indexOf(answer)};}},sessions:{setTimer:()=>null,clearTimer:()=>{}}});
 t.after(()=>nmFiles.sessions().closeAll().catch(()=>{}));
 return {asked,open:async file=>{const results=await nmFiles.recoverer().beforeOpen(file),{doc}=await nmFiles.sessions().openDocument(file);return {results,doc};}};
}
async function setup(t,point,password){const dir=await folder(t,'beside'),notes=path.join(dir,'notes');fs.mkdirSync(notes);const file=await note(path.join(notes,'Note.nm'));killed(file,point,password);assert.equal(left(notes).length,1,'something is left');return {dir,notes,file};}
for(const [point,text] of [['unpacking',false],['saved',true],['removing',true]])test('killed while '+point+': the folder goes when the file is opened',async t=>{
 const h=await setup(t,point),a=app(t,h.dir),{doc}=await a.open(h.file);assert.deepEqual(left(h.notes),[]);assert.deepEqual(a.asked,[]);assert.equal(/typed at last/.test(doc.text),text);
});
test('and when the file is saved',async t=>{
 const h=await setup(t,'saved');app(t,h.dir);const doc=await nmdoc.read(h.file,{assets:'inline'});await nmFiles.sessions().save({...doc,text:'another'},h.file,{pack:true});assert.deepEqual(left(h.notes),[]);assert.equal((await nmdoc.read(h.file)).text,'another');
});
test('what is only there stays, is offered when the file is opened, and comes back whole',async t=>{
 const h=await setup(t,'applied'),before=fs.readFileSync(h.file);
 const a=app(t,h.dir,['Later']);await clearLeft(h.file);assert.equal(left(h.notes).length,1);
 let {doc,results}=await a.open(h.file);assert.equal(results.at(-1).action,'later');assert.doesNotMatch(doc.text,/typed at last/);assert.equal(left(h.notes).length,1);assert.ok(fs.readFileSync(h.file).equals(before));
 await nmFiles.sessions().closeAll();await a.open(h.file);assert.equal(a.asked.length,1,'asked once in a run');await nmFiles.sessions().closeAll();
 const b=app(t,h.dir,['Recover']);({doc}=await b.open(h.file));assert.match(doc.text,/typed at last/);assert.deepEqual(left(h.notes),[]);assert.equal(Object.keys((await nmdoc.read(h.file,{assets:'inline'})).assets).length,3);
});
test('of a protected file nothing is judged before its password is given',async t=>{
 const seal=require('../src/archive/nm-seal.cjs');t.after(()=>seal.forgetAll());
 for(const point of ['applied','saved']){
  const h=await setup(t,point,'pw'),a=app(t,h.dir,['Recover']);if(point==='applied'){await clearLeft(h.file);assert.equal(left(h.notes).length,1,'locked: it stays');}
  assert.equal(await seal.unlock(h.file,'pw'),true);const {doc}=await a.open(h.file);assert.match(doc.text,/typed at last/);assert.equal(a.asked.length,point==='applied'?1:0);assert.deepEqual(left(h.notes),[]);assert.ok(await seal.sealedId(h.file));
  await nmFiles.sessions().closeAll();
 }
});
test('one in use, one of another file and one with something else in it stay',async t=>{
 const h=await setup(t,'saved'),a=app(t,h.dir),name=left(h.notes)[0],at=path.join(h.notes,name),owner=path.join(at,'.owner.json'),record=JSON.parse(fs.readFileSync(owner,'utf8'));
 const stays=async(label,change)=>{fs.writeFileSync(owner,JSON.stringify({...record,...change}));await clearLeft(h.file);assert.deepEqual(left(h.notes),[name],label);};
 await stays('in use',{...require('../src/archive/lock-owner.cjs').ownerRecord(),started:new Date().toISOString()});await stays('in use on another computer',{host:'another'});await stays('of another file',{path:path.join(h.notes,'Other.nm')});
 fs.writeFileSync(path.join(at,'mine.txt'),'the person\'s');await stays('something else in it',{});assert.equal(fs.readFileSync(path.join(at,'mine.txt'),'utf8'),'the person\'s');fs.rmSync(path.join(at,'mine.txt'));
 const own=path.join(h.notes,'.notemind-save-notours');fs.mkdirSync(own);const empty=path.join(h.notes,'.notemind-save-abc123');fs.mkdirSync(empty);
 fs.writeFileSync(owner,JSON.stringify(record));await a.open(h.file);assert.deepEqual(left(h.notes).sort(),[path.basename(empty),path.basename(own)].sort(),'only the one that is known');
});
test('one an earlier NoteMind left, without a record, goes by its working copy',async t=>{
 const h=await setup(t,'saved'),at=path.join(h.notes,left(h.notes)[0]);fs.rmSync(path.join(at,'.owner.json'));const [id]=fs.readdirSync(path.join(at,'open'));
 const state=path.join(at,'open',id,'working.json'),text=fs.readFileSync(state,'utf8');fs.writeFileSync(state,text.replace('Note.nm','Other.nm'));await clearLeft(h.file);assert.equal(left(h.notes).length,1);
 fs.writeFileSync(state,text);const a=app(t,h.dir);await a.open(h.file);assert.deepEqual(left(h.notes),[]);assert.deepEqual(a.asked,[]);
});
