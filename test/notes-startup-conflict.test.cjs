'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync(require.resolve('../src/renderer/notes-core.js'),'utf8');
const start=source.indexOf('async function restore(old){');
const end=source.indexOf('\n function dialog(',start);

function fixture(openPath){
 const entry={id:'saved-note',path:'/notes/Shared.nm',text:'old recovered text',assets:{},dirty:true,visual:false};
 const tabs=[],status={textContent:''};
 const context={
  activeTab:null,
  addTab(next){const tab={doc:next,dirty:!!next.dirty,visual:true};tabs.push(tab);context.activeTab=tab;},
  activateTab(tab){context.activeTab=tab;},
  api:{recover:async()=>({tabs:[entry],active:entry.id})},
  decorate(){},
  ensureActiveTab(){},
  $:()=>status,
  ready:false,
  rememberCurrent(){},
  schedule(){},
  tabs,
  window:{
   NoteMindDocumentSync:{releaseDocument(){}},
   NoteMindHistory:{initialize(){}},
   dispatchEvent(){},
   notemind:{openPath}
  },
  Event
 };
 vm.createContext(context);
 return{entry,tabs,restore:vm.runInContext('('+source.slice(start,end).trim()+')',context),context};
}

test('startup checks the saved file even when restoring a dirty recovery draft',async()=>{
 const opened=[];
 const f=fixture(async file=>{
  opened.push(file);
  return{id:f.entry.id,path:file,text:'new shared version',assets:{},revision:'new',dirty:false};
 });
 await f.restore();
 assert.deepEqual(opened,['/notes/Shared.nm']);
 assert.equal(f.context.activeTab.doc.text,'new shared version');
 assert.equal(f.context.activeTab.dirty,false);
});

test('startup keeps a dirty recovery draft when the file check chooses the draft',async()=>{
 const f=fixture(async()=>({...f.entry,externalRevisionKept:'new'}));
 await f.restore();
 assert.equal(f.context.activeTab.doc.text,'old recovered text');
 assert.equal(f.context.activeTab.dirty,true);
});
