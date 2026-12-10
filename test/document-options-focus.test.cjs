'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/renderer.js'),'utf8');
const start=source.indexOf('function documentOptions(');
const end=source.indexOf('\n',start);
test('the import and export option cards focus the primary button, not the password field',async()=>{
 for(const kind of ['import','PDF']){
  const focused=[],nodes={};
  const node=name=>nodes[name]||={name,value:'',focus(){focused.push(name)}};
  const d={className:'',querySelector:sel=>node(sel),showModal(){focused.push('showModal')},close(){},remove(){}};
  const context={document:{createElement:()=>d,body:{append(){}}}};
  vm.createContext(context);
  const documentOptions=vm.runInContext(source.slice(start,end)+'\ndocumentOptions;',context);
  documentOptions(kind);
  assert.deepEqual(focused,['showModal','[data-go]']);
  assert.match(d.innerHTML,kind==='import'?/Choose File…/:/Export…/);
 }
});
