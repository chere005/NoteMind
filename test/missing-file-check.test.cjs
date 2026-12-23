'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const {createRequire}=require('node:module');
const mainPath=require.resolve('../src/main/main.cjs');
const source=require('node:fs').readFileSync(mainPath,'utf8');

async function fixture(t,responses,deleted=[]){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-missing-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const restored=[],prompts=[],context={path,keyPath:require('../src/main/path-key.cjs').keyPath,notesStore:{deleted:async()=>deleted,restoreDeleted:async id=>{restored.push(id);}},settleDocumentWrites:async()=>{},require:createRequire(mainPath),
  dialog:{showMessageBox:async(...args)=>{prompts.push(args.at(-1));return{response:responses.shift()??1};}}};
 vm.createContext(context);
 const start=source.indexOf('const MISSING_FILE_REVISION'),end=source.indexOf('async function openPath(');
 vm.runInContext(source.slice(start,end)+';this.check=checkExternalFile;',context);
 return{root,restored,prompts,context,check:context.check};
}

test('a vanished file offers Save As and Keep This Draft, never a reload',async t=>{
 const f=await fixture(t,[0]),file=path.join(f.root,'gone.md');
 require('../src/main/file-revision-cache.cjs').shared.clear();
 const result=await f.check(file,'abc',null,null);
 assert.equal(result.action,'saveas');
 assert.equal(f.prompts[0].buttons.join('|'),'Save As…|Keep This Draft');
 assert.equal(f.prompts.length,1);
});

test('a vanished file with a password offers Save As and does not speak of a draft, since there is none',async t=>{
 const seal=require('../src/archive/nm-seal.cjs'),f=await fixture(t,[1,1,1]),file=path.join(f.root,'gone.nm');t.after(()=>seal.forgetAll());
 seal.cover(file,await seal.create('pw'));   // open here with its password
 for(const locked of [false,true]){
  // After the eight hours no key is left, and only the store knows that the tab was protected.
  if(locked){seal.forgetAll();f.context.notesStore.keptSealed=doc=>doc.sealed&&doc.path===file;}
  require('../src/main/file-revision-cache.cjs').shared.clear();assert.equal((await f.check(file,'abc',null,null)).action,'keep');
  const {detail,buttons}=f.prompts.at(-1);assert.equal(buttons.join('|'),'Save As…|Keep This Version');assert.doesNotMatch(detail,/draft is safe|unsaved draft/);assert.match(detail,/your text is only in this tab\. Use Save As/);
 }
 f.context.notesStore.keptSealed=()=>false;await f.check(file,'abc',null,null);assert.match(f.prompts.at(-1).detail,/^Your draft is safe\./);
});

test('a file with a password that sits in Recently Deleted offers to keep the text in its tab, never as a draft',async t=>{
 const seal=require('../src/archive/nm-seal.cjs'),file=path.join(os.tmpdir(),'notemind-deleted-note','gone.nm');t.after(()=>seal.forgetAll());seal.cover(file,await seal.create('pw'));
 for(const [response,action]of[[0,'restored'],[1,'keep'],[2,'close']]){
  const f=await fixture(t,[response,0],[{id:'del1',kind:'file',path:file}]);require('../src/main/file-revision-cache.cjs').shared.clear();
  const result=await f.check(file,'abc',null,null);assert.equal(result.action,action);assert.equal(f.prompts[0].buttons.join('|'),'Restore|Keep This Version|Close Tab');assert.doesNotMatch(f.prompts[0].detail,/draft/);
  if(action==='keep'){const again=await f.check(file,'abc',result.revision,null);assert.deepEqual([again.action,again.ignored],['keep',true]);assert.equal(f.prompts.length,1,'asked once');}
 }
});

test('keeping a missing file draft is remembered and never prompts again',async t=>{
 const f=await fixture(t,[1,1,1]),file=path.join(f.root,'gone.md');
 require('../src/main/file-revision-cache.cjs').shared.clear();
 const first=await f.check(file,'abc',null,null);
 assert.equal(first.action,'keep');assert.ok(first.revision);
 for(let i=0;i<3;i++){const again=await f.check(file,'abc',first.revision,null);assert.equal(again.action,'keep');assert.equal(again.ignored,true);}
 assert.equal(f.prompts.length,1);
});

test('when the file reappears with different content the normal changed prompt returns',async t=>{
 const f=await fixture(t,[1,1]),file=path.join(f.root,'back.md');
 require('../src/main/file-revision-cache.cjs').shared.clear();
 const first=await f.check(file,'abc',null,null);
 await fs.writeFile(file,'new text');
 const next=await f.check(file,'abc',first.revision,null);
 assert.equal(next.action,'keep');assert.notEqual(next.ignored,true);
 assert.equal(f.prompts.length,2);
 assert.equal(f.prompts[1].message,'This file changed outside NoteMind.');
});

test('a file that sits in Recently Deleted offers Restore, Keep as Draft or Close Tab and never loops',async t=>{
 const file=path.join(os.tmpdir(),'notemind-deleted-note','gone.md');
 for(const [response,action]of[[0,'restored'],[1,'detach'],[2,'close']]){
  const f=await fixture(t,[response],[{id:'del1',kind:'file',path:file}]);
  require('../src/main/file-revision-cache.cjs').shared.clear();
  const result=await f.check(file,'abc',null,null);
  assert.equal(result.action,action);
  assert.equal(f.prompts.length,1);
  assert.equal(f.prompts[0].message,'This Notepad is in Recently Deleted.');
  assert.equal(f.prompts[0].buttons.join('|'),'Restore|Keep as Draft|Close Tab');
  assert.equal(f.restored.join(),response===0?'del1':'');
 }
});

test('a file inside a deleted folder is recognised as deleted',async t=>{
 const dir=path.join(os.tmpdir(),'notemind-deleted-folder'),f=await fixture(t,[1],[{id:'d2',kind:'file',path:dir}]);
 require('../src/main/file-revision-cache.cjs').shared.clear();
 assert.equal((await f.check(path.join(dir,'inner','a.md'),'abc',null,null)).action,'detach');
});
