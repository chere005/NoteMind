'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const {createRequire}=require('node:module');
const mainPath=require.resolve('../src/main.cjs');
const source=require('node:fs').readFileSync(mainPath,'utf8');

async function fixture(t,responses){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-missing-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const prompts=[],context={path,settleDocumentWrites:async()=>{},require:createRequire(mainPath),
  dialog:{showMessageBox:async(...args)=>{prompts.push(args.at(-1));return{response:responses.shift()??1};}}};
 vm.createContext(context);
 const start=source.indexOf('const MISSING_FILE_REVISION'),end=source.indexOf('async function openPath(');
 vm.runInContext(source.slice(start,end)+';this.check=checkExternalFile;',context);
 return{root,prompts,check:context.check};
}

test('a vanished file offers Save As and Keep This Draft, never a reload',async t=>{
 const f=await fixture(t,[0]),file=path.join(f.root,'gone.md');
 require('../src/file-revision-cache.cjs').shared.clear();
 const result=await f.check(file,'abc',null,null);
 assert.equal(result.action,'saveas');
 assert.equal(f.prompts[0].buttons.join('|'),'Save As…|Keep This Draft');
 assert.equal(f.prompts.length,1);
});

test('keeping a missing file draft is remembered and never prompts again',async t=>{
 const f=await fixture(t,[1,1,1]),file=path.join(f.root,'gone.md');
 require('../src/file-revision-cache.cjs').shared.clear();
 const first=await f.check(file,'abc',null,null);
 assert.equal(first.action,'keep');assert.ok(first.revision);
 for(let i=0;i<3;i++){const again=await f.check(file,'abc',first.revision,null);assert.equal(again.action,'keep');assert.equal(again.ignored,true);}
 assert.equal(f.prompts.length,1);
});

test('when the file reappears with different content the normal changed prompt returns',async t=>{
 const f=await fixture(t,[1,1]),file=path.join(f.root,'back.md');
 require('../src/file-revision-cache.cjs').shared.clear();
 const first=await f.check(file,'abc',null,null);
 await fs.writeFile(file,'new text');
 const next=await f.check(file,'abc',first.revision,null);
 assert.equal(next.action,'keep');assert.notEqual(next.ignored,true);
 assert.equal(f.prompts.length,2);
 assert.equal(f.prompts[1].message,'This file changed outside NoteMind.');
});
