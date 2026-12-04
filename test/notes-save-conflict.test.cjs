'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync(require.resolve('../src/notes-core.js'),'utf8');
const start=source.indexOf('async function saveActive(');
const end=source.indexOf('\n function decorate(',start);

function fixture(choice){
 const tab={doc:{id:'saved-note',path:'/notes/Shared.nm',text:'local edit',assets:{},revision:'old'},dirty:true,editVersion:1,visual:false};
 const status={textContent:''},events=[];
 const context={
  activeTab:tab,
  adoptCommitted(){},
  api:{},
  captureDurable:value=>({...value.doc,dirty:value.dirty,visual:value.visual}),
  clearTimeout(){},
  decorate(){},
  dirty:true,
  ensureActiveTab(){},
  ready:true,
  reloadFromDisk:async(current,file)=>events.push({kind:'reload',current,file}),
  serial:fn=>fn(),
  session:async()=>{},
  startupRun:null,
  tab,
  tabs:[tab],
  timer:null,
  updateTitle(){},
  withDurable:(_tab,snapshot,run)=>run(snapshot),
  persist:async()=>{},
  window:{
   NoteMindDocumentSync:null,
   dispatchEvent(){},
   notemind:{
    save:async()=>{throw Error("Error invoking remote method 'document-call': Error: The file changed outside this window. Your draft is safe.");},
    checkOpenFile:async(file,revision,ignored)=>{
     events.push({kind:'check',file,revision,ignored});
     return choice;
    }
   }
  },
  $:()=>status
 };
 vm.createContext(context);
 const save=vm.runInContext(source.slice(start,end)+'\nsaveActive;',context);
 return{tab,status,events,save};
}

test('a save race offers the same reload path instead of exposing the IPC error',async()=>{
 const f=fixture({action:'reload',revision:'new'});
 assert.equal(await f.save(),false);
 assert.deepEqual(f.events.map(event=>event.kind),['check','reload']);
 assert.equal(f.status.textContent,'');
});

test('keeping a save-conflicted draft leaves it safe and points to Save As',async()=>{
 const f=fixture({action:'keep',revision:'new'});
 assert.equal(await f.save(),false);
 assert.equal(f.tab.ignoredExternalRevision,'new');
 assert.match(f.status.textContent,/Your draft is safe.*Save As/);
 assert.deepEqual(f.events.map(event=>event.kind),['check']);
});
