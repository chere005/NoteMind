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
  heldBack:()=>null,showHeldBack(){},fault(){},inFile(){},watchFaults(){},drafted(){},notDrafted(){},diskError:()=>false,persistDraft:async()=>{},rememberTabs:async()=>{},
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

// Reading a tab's file again, with the text that arrives while each step waits.
function reloading(steps={}){
 const reload=source.slice(source.indexOf('async function reloadFromDisk('),source.indexOf('function captureDurable('));
 const tab={doc:{id:'n',path:'/notes/Shared.nm',text:'old',assets:{},revision:'old',sealed:true},dirty:false,editVersion:1,draftStamp:'as drafted'};
 const type=()=>{tab.doc.text='typed meanwhile';tab.dirty=true;tab.editVersion++;};
 const saved=[],status={textContent:''},context={tab,tabs:[tab],activeTab:null,notePathKey:value=>value,serial:fn=>fn(),persistDraft:async()=>{},unreadOf:()=>null,inFile(){},snapshot:()=>({}),assertDraftDurable:value=>value,updateTitle(){},structuredClone,$:()=>status,
  api:{draft:async()=>{if(steps.draft)type();return {recoveryId:'r'};}},NoteMindDocument:{mime:()=>null},
  window:{dispatchEvent(){},NoteMindDocumentSync:null,notemind:{openFreshPath:async()=>{if(steps.read)type();return {id:'n',path:'/notes/Shared.nm',text:'old',assets:{},revision:'new'};}}},CustomEvent:class{},Event:class{}};
 vm.createContext(context);
 context.window.NoteMindNotes={reloadFromDisk:vm.runInContext(reload+'\nreloadFromDisk;',context),flush:async()=>{},session:async()=>{},saveTab:async current=>{saved.push({text:current.doc.text,sealed:current.doc.sealed,revision:current.doc.revision});if(steps.refused)throw Error('no');current.dirty=false;}};
 return {tab,saved,status,context,type};
}
test('text typed while a newer file is read, or its draft is written, stays in the tab',async()=>{
 for(const step of ['read','draft']){
  const f=reloading({[step]:true});
  assert.equal(await f.context.window.NoteMindNotes.reloadFromDisk(f.tab,f.tab.doc.path),false);
  assert.equal(f.tab.doc.text,'typed meanwhile');assert.equal(f.tab.dirty,true);
  if(step==='draft')assert.equal(f.tab.draftStamp,null,'its own draft is written again');
 }
 const f=reloading();assert.equal(await f.context.window.NoteMindNotes.reloadFromDisk(f.tab,f.tab.doc.path),true);assert.equal(f.tab.doc.revision,'new');
});

// The password command of renderer/protect.js; `result` is what the main process answers.
function managing(result,steps){
 const f=reloading(steps),text=fs.readFileSync(require.resolve('../src/renderer/protect.js'),'utf8'),cut=(from,to)=>text.slice(text.indexOf(from),text.indexOf(to));
 f.context.window.notemind.protection={manage:async()=>{if(steps?.window)f.type();return result;}};
 return {...f,run:vm.runInContext(cut('const notes=',' // Everything open from the file')+cut('async function manage(','async function note(')+'\nmanage;',f.context)};
}
test('text typed while a file is read again after its password was removed is saved into the plain file',async()=>{
 for(const step of ['window','read','draft']){
  const f=managing({action:'remove',revision:'told'},{[step]:true});await f.run('/notes/Shared.nm');
  assert.deepEqual(f.saved,[{text:'typed meanwhile',sealed:false,revision:'told'}],step);assert.equal(f.status.textContent,'Password removed');
 }
 const f=managing({action:'remove',revision:'told'},{read:true,refused:true});await f.run('/notes/Shared.nm');
 assert.equal(f.tab.doc.text,'typed meanwhile');assert.equal(f.status.textContent,'Password removed. The open changes are not saved yet.');
});
test('after a failed password change the open Notepad takes the revision and nothing is read again',async()=>{
 const f=managing({action:null,revision:'told'});let read=0;f.context.window.notemind.openFreshPath=async()=>{read++;};await f.run('/notes/Shared.nm');
 assert.equal(f.tab.doc.revision,'told');assert.equal(f.tab.doc.sealed,true);assert.deepEqual([read,f.saved.length,f.status.textContent],[0,0,'']);
});
