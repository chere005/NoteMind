'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync(require.resolve('../src/renderer/notes-core.js'),'utf8');
const start=source.indexOf('async function saveActive(');
const end=source.indexOf('\n function decorate(',start);

function fixture(choice,extra={}){
 const tab={doc:{id:'saved-note',path:'/notes/Shared.nm',text:'local edit',assets:{},revision:'old'},dirty:true,editVersion:1,visual:false};
 const status={textContent:''},events=[];
 const context={
  activeTab:tab,
  adoptCommitted(){},
  api:{},
  clearTimeout(){},
  crypto,
  decorate(){},
  dirty:true,
  ensureActiveTab(){},
  ready:true,
  reloadFromDisk:async(current,file)=>events.push({kind:'reload',current,file}),
  serial:fn=>fn(),
  session:async()=>{},
  startupRun:null,
  tab,
  tabs:[tab,...(extra.others||[])],
  CustomEvent:class{},closingDrafts:new Map(),setClosingSaved(){},refreshEditor(){},adoptDraft(){},draftCurrent:async()=>({}),captureDurable:value=>({...value.doc,dirty:value.dirty,visual:value.visual}),
  confirm:extra.confirm||(()=>true),
  notePathKey:value=>value,
  removeTrashedTabs(list){events.push({kind:'removed',list});context.tabs=context.tabs.filter(t=>!list.includes(t));},
  timer:null,
  updateTitle(){},
  NoteMindNames:{pathName:file=>String(file).split('/').pop(),name:doc=>doc.title||'',isProjectNote:()=>false},
  withDurable:(_tab,snapshot,run)=>run(snapshot),
  persist:async()=>{},
  window:{
   NoteMindDocumentSync:null,
   dispatchEvent(){},
   notemind:{
    save:async(snap,saveAs)=>{if(extra.saved){events.push({kind:'save',saveAs,others:snap.otherOpenPaths});return extra.saved;}throw Error("Error invoking remote method 'document-call': Error: The file changed outside this window. Your draft is safe.");},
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

test('Save As over a file open in another tab succeeds and closes the clean other tab',async()=>{
 const other={doc:{id:'o',path:'/notes/Target.nm',text:'x',assets:{}},dirty:false};
 const f=fixture(null,{others:[other],saved:{id:'saved-note',path:'/notes/Target.nm',revision:'new',recoverySaved:true,saveWarnings:[]}});
 f.tab.editVersion=1;
 assert.equal(await f.save(true),true);
 assert.deepEqual(f.events.map(e=>e.kind),['save','removed']);
 assert.equal(f.events[1].list[0],other);
});

test('Save As over a file whose other tab has edits asks first and keeps them if declined',async()=>{
 const other={doc:{id:'o',path:'/notes/Target.nm',text:'x',assets:{},revision:'r'},dirty:true};
 let asked=0;
 const f=fixture(null,{others:[other],confirm:()=>{asked++;return false},saved:{id:'saved-note',path:'/notes/Target.nm',revision:'new',recoverySaved:true,saveWarnings:[]}});
 assert.equal(await f.save(true),true);
 assert.equal(asked,1);
 assert.equal(other.doc.path,null);
 assert.ok(other.doc.id&&other.doc.id!=='o');   // a note of its own: the id now belongs to the file that replaced it
 assert.equal(other.dirty,true);
 assert.deepEqual(f.events.map(e=>e.kind),['save']);
});
