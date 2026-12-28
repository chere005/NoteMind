const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const noop=()=>{},tick=()=>new Promise(setImmediate),copy=value=>structuredClone(value);
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject};}
const {until}=require('./helpers/until.cjs');
async function fixture({paths=true,count=2}={}){
 const makeTab=(id,text)=>({id,doc:{id,path:paths?'/fixture/'+id+'.nm':null,text,assets:{},meta:{},revision:'old-'+id},dirty:id==='A',visual:false});
 const a=makeTab('A','Latest A'),b=makeTab('B','Other B'),cTab=makeTab('C','Other C'),elements={status:{}},events=[],sessions=[],stored=new Map(),hooks={},listeners={};let generation=0;
 const source={value:a.doc.text,selectionStart:0,selectionEnd:0},rich={innerHTML:'',contains:()=>false};
 const api={recover:async()=>null,onIndexProgress:fn=>{hooks.indexProgress=fn},indexImages:async()=>({count:0,errors:[]}),
  async draft(doc){const snap=copy(doc);events.push({type:'draft-start',doc:snap});const override=await hooks.draft?.(snap);const kept={...(override||{...snap,id:snap.id||'assigned',created:snap.created||'created-'+(snap.id||'assigned')}),recoveryId:'generation-'+(++generation)};stored.set(kept.id,copy(kept));events.push({type:'draft-done',doc:copy(kept)});return copy(kept);},
  async autosave(doc){const snap=copy(doc);events.push({type:'autosave-start',doc:snap});const saved=await hooks.autosave?.(snap)||{...snap,revision:'new-'+snap.id};stored.set(saved.id,{...copy(saved),dirty:false});events.push({type:'clean-draft',doc:copy(saved)});return copy(saved);},
  async session(value){const snap=copy(value);sessions.push(snap);await hooks.session?.(snap);}
 };
 const c={sourceCarets:new WeakMap(),NoteMindDocument:require('../src/document/document-renderer.cjs'),tabs:[a,b,cTab].slice(0,count),activeTab:a,nextTabId:0,doc:a.doc,dirty:a.dirty,visual:false,richChanged:false,source,rich,structuredClone,AbortController,setTimeout:()=>1,clearTimeout:noop,Date,crypto:require('node:crypto'),$:id=>elements[id]||{},NoteMindNames:{name:doc=>doc.title||doc.id},confirm:()=>true,closedTabs:[],notePathKey:file=>file,updateTitle:noop,render:text=>text,currentText:()=>source.value,Event:class{},CustomEvent:class{},document:{addEventListener:noop},window:{notemind:{notes:api,dirty:noop,async save(doc){const snap=copy(doc);events.push({type:'save-start',doc:snap});return hooks.save?.(snap)||{...snap,path:'/fixture/saved.nm',revision:'manual-new'};}},addEventListener:(name,fn)=>{listeners[name]=fn;noop(name,fn);},dispatchEvent:noop},action:fn=>fn()};
 c.rememberCurrent=()=>{if(c.activeTab){c.doc.text=source.value;c.activeTab.doc=c.doc;c.activeTab.dirty=c.dirty;}};
 c.activateTab=target=>{if(c.activeTab===target)return;c.rememberCurrent();c.activeTab=target;c.doc=target.doc;c.dirty=target.dirty;source.value=target.doc.text;};
 c.window.NoteMindNoteTitle=require('../src/renderer/notes-title.js'); vm.createContext(c);vm.runInContext(fs.readFileSync('src/renderer/notes-core.js','utf8'),c);
 const renderer=fs.readFileSync('src/renderer/renderer.js','utf8');require('./helpers/editor-publication.cjs').install(c,renderer);vm.runInContext(renderer.slice(renderer.indexOf('function addTab('),renderer.indexOf('\nfunction escapeHtml')),c);
 vm.runInContext(renderer.slice(renderer.indexOf('function removeTrashedTabs('),renderer.indexOf("\nwindow.addEventListener('notemind-path-renamed'")),c);
 const notes=c.window.NoteMindNotes;await notes.startup(null);
 function edit(tab,text){if(c.activeTab===tab){source.value=text;c.dirty=true;}else tab.doc.text=text;tab.dirty=true;notes.changed(tab);}
 return {c,a,b,cTab,api,notes,hooks,events,sessions,stored,elements,source,edit,listeners};
}

test('closing a never-saved tab offers cancel, keep, save as and permanent deletion of the same owner',async()=>{
 for(const choice of ['cancel','keep','save','delete']){
  const h=await fixture({paths:false});
  h.a.doc.title='Closing fixture';
  h.api.closeDraftChoice=async title=>{assert.equal(title,'Closing fixture');return choice;};
  let purged;
  h.api.purgeDraft=async id=>{purged=id;h.stored.delete(id);};
  await h.notes.flush();
  h.a.doc.title='Closing fixture';
  assert.equal(await h.c.requestCloseTab(h.a),choice!=='cancel');
  assert.equal(h.c.tabs.includes(h.a),choice==='cancel');
  assert.equal(h.c.tabs.includes(h.b),true);
  assert.equal(purged,choice==='delete'?'A':undefined);
  assert.equal(h.stored.has('A'),choice!=='delete');
  assert.equal(h.events.some(event=>event.type==='save-start'),choice==='save');
  if(choice==='delete')assert.ok(!h.sessions.at(-1).tabs.some(tab=>tab.id==='A'));
 }
});

test('a pending permanent draft close cannot delete a concurrent Save As destination',async()=>{
 const h=await fixture({paths:false}),choice=deferred();
 let prompts=0;
 h.api.closeDraftChoice=()=>{prompts++;return choice.promise;};
 h.api.purgeDraft=async()=>assert.fail('The saved note must never reach the draft purge');
 const closing=h.c.requestCloseTab(h.a);
 assert.equal(h.c.requestCloseTab(h.a),closing);
 assert.equal(await h.notes.saveActive(true),true);
 choice.resolve('delete');
 assert.equal(await closing,false);
 assert.equal(prompts,1);
 assert.equal(h.a.doc.path,'/fixture/saved.nm');
 assert.equal(h.c.tabs.includes(h.a),true);
});

test('closing asset captures survive asynchronous preparation after tab removal and retire on success or failure',async()=>{
 for(const fail of [false,true]){
  const h=await fixture(),gate=deferred(),leases=new Set();let preparing;
  h.a.doc.assets['assets/source.png']='SOURCE';
  h.c.window.NoteMindDocumentSync={seed:value=>value,copyAssets:assets=>({...assets}),capture:value=>{const held={...value,assets:{...value.assets}};leases.add(held);return held;},releaseDocument:value=>leases.delete(value)};
  h.c.window.NoteMindPDFReferences={captureSnapshot:(_tab,value)=>value,copyCapture:noop,prepareSnapshot:async(_tab,value)=>{preparing=value;await gate.promise;return value;}};
  h.hooks.draft=()=>{assert.ok(leases.has(preparing),'source pin survives through draft dispatch');if(fail)throw Error('storage fault');};
  const closing=h.c.closeTab(h.a);await until(()=>preparing);assert.equal(h.c.tabs.includes(h.a),false);assert.ok(leases.has(preparing));assert.equal(preparing.assets['assets/source.png'],'SOURCE');gate.resolve();assert.equal(await closing,!fail);assert.equal(leases.size,0);
 }
});

test('queued replacement close releases its earlier asset capture and finally retires every pin',async()=>{
 const h=await fixture(),gate=deferred(),leases=new Set();let preparing;
 h.c.window.NoteMindDocumentSync={seed:value=>value,copyAssets:assets=>({...assets}),capture:value=>{const held={...value,assets:{...value.assets}};leases.add(held);return held;},releaseDocument:value=>leases.delete(value)};
 h.c.window.NoteMindPDFReferences={captureSnapshot:(_tab,value)=>value,copyCapture:noop,prepareSnapshot:async(_tab,value)=>{preparing=value;await gate.promise;return value;}};
 const first=h.c.closeTab(h.a);await until(()=>preparing);const originalCapture=[...leases].find(value=>value!==preparing);h.c.addTab({...h.a.doc});h.edit(h.a,'Latest reclose');const second=h.c.closeTab(h.a);assert.equal(leases.has(originalCapture),false);assert.ok(leases.has(preparing));gate.resolve();assert.equal(await first,true);assert.equal(await second,true);assert.equal(leases.size,0);assert.equal(h.stored.get('A').text,'Latest reclose');
});

test('draft, autosave, Save As and closing responses release their independent document scopes',async()=>{
 const h=await fixture(),leases=new Set();
 h.c.window.NoteMindDocumentSync={seed:value=>value,copyAssets:assets=>({...assets}),capture:value=>{const held={...value,assets:{...value.assets}};leases.add(held);return held;},releaseDocument:value=>leases.delete(value)};
 for(const operation of ['draft','autosave']){const original=h.api[operation];h.api[operation]=async(...args)=>{const value=await original(...args);leases.add(value);return value;};}
 const save=h.c.window.notemind.save;h.c.window.notemind.save=async(...args)=>{const value=await save(...args);leases.add(value);return value;};
 await h.notes.flush();assert.equal(leases.size,0);h.edit(h.a,'Manual changes');await h.notes.saveActive(true);assert.equal(leases.size,0);h.edit(h.a,'Last close');assert.equal(await h.c.closeTab(h.a),true);assert.equal(leases.size,0);
 h.edit(h.b,'Warning response');h.b.draftStamp=null;h.hooks.draft=value=>({...value,durabilityWarning:'recovery failure'});await assert.rejects(h.notes.flush(),/recovery failure/);assert.equal(leases.size,0);
});

test('failed closing draft restores latest memory without taking another Notepad focus',async()=>{
 const h=await fixture();h.hooks.draft=async doc=>{if(doc.id==='A')throw Error('Disk full');};
 const closing=h.c.closeTab(h.a);assert.equal(h.c.tabs.includes(h.a),false);assert.equal(h.c.activeTab,h.b);
 assert.equal(await closing,false);assert.equal(h.c.tabs[0],h.a);assert.equal(h.a.doc.text,'Latest A');assert.equal(h.a.dirty,true);assert.equal(h.c.activeTab,h.b);assert.equal(h.source.value,'Other B');assert.equal(h.b.doc.text,'Other B');assert.match(h.elements.status.textContent,/Disk full/);assert.equal(h.c.closedTabs.length,0);
});

test('closing latest edits waits for pending autosave and uses its new file ownership',async()=>{
 const h=await fixture(),save=deferred();h.hooks.autosave=()=>save.promise;
 const flushing=h.notes.flush();await until(()=>h.events.some(e=>e.type==='autosave-start'));
 h.edit(h.a,'Edited while saving');const closing=h.c.closeTab(h.a);await tick();
 assert.equal(h.events.filter(e=>e.type==='draft-start'&&e.doc.id==='A').length,1);assert.equal(h.c.activeTab,h.b);
 save.resolve({...h.events.find(e=>e.type==='autosave-start').doc,id:'owned-A',path:'/fixture/renamed.nm',revision:'new-owned-revision',created:'saved-created'});
 await flushing;assert.equal(await closing,true);
 const saved=h.stored.get('owned-A');assert.equal(saved.text,'Edited while saving');assert.equal(saved.path,'/fixture/renamed.nm');assert.equal(saved.revision,'new-owned-revision');assert.equal(saved.created,'saved-created');assert.equal(saved.dirty,true);
 const clean=h.events.findIndex(e=>e.type==='clean-draft'),latest=h.events.findIndex(e=>e.type==='draft-start'&&e.doc.text==='Edited while saving');assert.ok(latest>clean);
 assert.ok(h.sessions.some(s=>s.tabs.some(t=>t.id==='owned-A')));assert.equal(h.sessions.at(-1).tabs.some(t=>t.id==='owned-A'),false);assert.equal(h.c.closedTabs[0],'/fixture/renamed.nm');assert.equal(h.source.value,'Other B');assert.equal(h.b.doc.text,'Other B');
});

test('first pending draft identity survives removal from the open tabs',async()=>{
 const h=await fixture({paths:false}),draft=deferred();delete h.a.doc.id;let first=true;
 h.hooks.draft=doc=>{if(first){first=false;return draft.promise;}};
 const flushing=h.notes.flush();await until(()=>h.events.length===1);const closing=h.c.closeTab(h.a);
 draft.resolve({...h.events[0].doc,id:'assigned-first-draft',created:'first-created'});await flushing;assert.equal(await closing,true);
 assert.equal(h.a.doc.id,'assigned-first-draft');assert.equal(h.a.doc.created,'first-created');assert.equal(h.stored.get('assigned-first-draft').text,'Latest A');assert.equal(h.events.some(e=>e.type==='draft-start'&&e.doc.id==='assigned-first-draft'),true);assert.equal(h.events.some(e=>e.type==='autosave-start'),false);
});

test('close during manual Save As retains later edits and the returned identity',async()=>{
 const h=await fixture(),save=deferred();h.hooks.save=()=>save.promise;const saving=h.notes.saveActive(true);
 await until(()=>h.events.some(e=>e.type==='save-start'));h.edit(h.a,'Latest after Save As started');const closing=h.c.closeTab(h.a);
 save.resolve({...h.events.find(e=>e.type==='save-start').doc,id:'new-save-as',path:'/fixture/new-location.nm',revision:'save-as-revision',created:'save-as-created'});
 assert.equal(await saving,true);assert.equal(await closing,true);const kept=h.stored.get('new-save-as');assert.equal(kept.text,'Latest after Save As started');assert.equal(kept.revision,'save-as-revision');assert.equal(kept.path,'/fixture/new-location.nm');assert.equal(kept.created,'save-as-created');assert.equal(kept.dirty,true);assert.equal(h.c.activeTab,h.b);assert.equal(h.source.value,'Other B');
});

test('a pending save with no later edits keeps its committed text and asset rewrites',async()=>{
 const h=await fixture(),save=deferred();h.a.doc.text=h.source.value='[image](assets/original.png)';h.a.doc.assets={'assets/original.png':'IMAGE'};h.hooks.save=()=>save.promise;const saving=h.notes.saveActive(true);
 await until(()=>h.events.some(e=>e.type==='save-start'));const closing=h.c.closeTab(h.a);
 save.resolve({...h.events.find(e=>e.type==='save-start').doc,text:'[image](moved/image.png)',assets:{'moved/image.png':'IMAGE'},path:'/fixture/moved/note.md',revision:'rewritten-revision',created:'rewritten-created'});
 assert.equal(await saving,true);assert.equal(await closing,true);const kept=h.stored.get('A');assert.equal(kept.text,'[image](moved/image.png)');assert.equal(kept.assets['moved/image.png'],'IMAGE');assert.equal(kept.assets['assets/original.png'],undefined);assert.equal(kept.dirty,false);assert.equal(kept.path,'/fixture/moved/note.md');
});

test('closing a removed tab again cannot remove an unrelated tab',async()=>{
 const h=await fixture(),draft=deferred();h.hooks.draft=()=>draft.promise;const first=h.c.closeTab(h.a);await until(()=>h.events.length===1);
 assert.equal(await h.c.closeTab(h.a),false);assert.equal(h.c.tabs.length,1);assert.equal(h.c.tabs[0],h.b);
 draft.resolve({...h.events[0].doc,created:'now'});assert.equal(await first,true);assert.equal(h.c.tabs[0],h.b);
});

test('multiple late close failures restore original tab order and preserve the active note',async()=>{
 const h=await fixture({count:3}),first=deferred();h.hooks.draft=doc=>doc.id==='A'?first.promise:Promise.reject(Error('B unavailable'));
 const closeA=h.c.closeTab(h.a),closeB=h.c.closeTab(h.b);await until(()=>h.events.length===1);assert.equal(h.c.activeTab,h.cTab);
 first.reject(Error('A unavailable'));assert.equal(await closeA,false);assert.equal(await closeB,false);
 assert.equal(h.c.tabs.length,3);assert.equal(h.c.tabs[0],h.a);assert.equal(h.c.tabs[1],h.b);assert.equal(h.c.tabs[2],h.cTab);assert.equal(h.c.activeTab,h.cTab);assert.equal(h.source.value,'Other C');assert.equal(h.a.doc.text,'Latest A');assert.equal(h.b.doc.text,'Other B');
});

test('reopened same file is preserved when an older closing draft later fails',async()=>{
 const h=await fixture(),draft=deferred();h.hooks.draft=()=>draft.promise;const closing=h.c.closeTab(h.a);await until(()=>h.events.length===1);
 const reopened={id:'independent',doc:{...copy(h.a.doc),text:'Separately reopened content'},dirty:true,visual:false};h.c.tabs.push(reopened);h.c.activateTab(reopened);draft.reject(Error('Recovery unavailable'));assert.equal(await closing,false);
 assert.equal(h.c.activeTab,reopened);assert.equal(h.source.value,'Separately reopened content');assert.equal(reopened.doc.id,'A');assert.equal(reopened.doc.path,'/fixture/A.nm');assert.equal(reopened.doc.text,'Separately reopened content');assert.equal(h.a.doc.text,'Latest A');assert.equal(h.a.doc.path,null);assert.notEqual(h.a.doc.id,'A');assert.equal(h.a.dirty,true);assert.equal(h.c.tabs.length,3);
});

test('successfully closing recovery cannot be replaced by a stale simultaneous reopen',async()=>{
 const h=await fixture(),draft=deferred();h.hooks.draft=()=>draft.promise;const closing=h.c.closeTab(h.a);await until(()=>h.events.length===1);
 h.c.addTab({...copy(h.a.doc),text:'Older public file content',dirty:false});draft.resolve({...h.events[0].doc,created:'now'});assert.equal(await closing,true);h.hooks.draft=null;await h.notes.flush();
 assert.equal(h.stored.get('A').text,'Latest A');assert.equal(h.source.value,'Latest A');assert.equal(h.c.activeTab,h.a);assert.equal(h.c.closedTabs.length,0);
});

test('reopening before a queued close begins retains subsequent live edits',async()=>{
 const h=await fixture(),save=deferred();h.hooks.autosave=()=>save.promise;const flushing=h.notes.flush();await until(()=>h.events.some(e=>e.type==='autosave-start'));
 h.edit(h.a,'Captured while saving');const closing=h.c.closeTab(h.a);h.c.addTab({...copy(h.a.doc),text:'Older public body',dirty:false});assert.equal(h.c.activeTab,h.a);assert.equal(h.source.value,'Captured while saving');h.edit(h.a,'New edit after reopening');
 save.resolve({...h.events.find(e=>e.type==='autosave-start').doc,revision:'reopened-revision'});await flushing;assert.equal(await closing,true);assert.equal(h.source.value,'New edit after reopening');assert.equal(h.stored.get('A').text,'New edit after reopening');assert.equal(h.stored.get('A').revision,'reopened-revision');assert.equal(h.c.doc,h.a.doc);
});

test('reopening while close storage is pending preserves new edits after a failed write',async()=>{
 const h=await fixture(),draft=deferred();h.hooks.draft=()=>draft.promise;const closing=h.c.closeTab(h.a);await until(()=>h.events.length===1);
 h.c.addTab({...copy(h.a.doc),text:'Older public body',dirty:false});assert.equal(h.c.activeTab,h.a);h.edit(h.a,'Live reopened edit');draft.reject(Error('Write failed'));assert.equal(await closing,false);assert.equal(h.source.value,'Live reopened edit');assert.equal(h.c.tabs.filter(t=>t.doc.id==='A').length,1);
 h.hooks.draft=null;await h.notes.flush();assert.equal(h.stored.get('A').text,'Live reopened edit');assert.equal(h.c.doc,h.a.doc);
});

test('reopening, editing and closing again while storage is pending persists the second close',async()=>{
 const h=await fixture(),draft=deferred();let first=true;h.hooks.draft=()=>{if(first){first=false;return draft.promise;}};const firstClose=h.c.closeTab(h.a);await until(()=>h.events.length===1);
 h.c.addTab({...copy(h.a.doc),text:'Older public body',dirty:false});h.edit(h.a,'New writing before second close');const secondClose=h.c.closeTab(h.a);draft.resolve({...h.events[0].doc,created:'now'});
 assert.equal(await firstClose,true);assert.equal(await secondClose,true);assert.equal(h.stored.get('A').text,'New writing before second close');assert.equal(h.events.filter(e=>e.type==='draft-start'&&e.doc.id==='A').length,2);assert.equal(h.c.closedTabs.length,1);
});

test('a reclose during session persistence is also followed by the latest durable snapshot',async()=>{
 const h=await fixture(),session=deferred();let first=true;h.hooks.session=()=>{if(first){first=false;return session.promise;}};const firstClose=h.c.closeTab(h.a);await until(()=>h.sessions.length===1);
 h.c.addTab({...copy(h.a.doc),text:'Older public body',dirty:false});h.edit(h.a,'Latest while session pending');const secondClose=h.c.closeTab(h.a);session.resolve();assert.equal(await firstClose,true);assert.equal(await secondClose,true);assert.equal(h.stored.get('A').text,'Latest while session pending');assert.equal(h.c.closedTabs.length,1);
});

test('restored unsaved duplicate gets a durable draft under its new identity',async()=>{
 const h=await fixture({paths:false}),draft=deferred();h.a.draftStamp=JSON.stringify([0,null,h.a.doc.revision,false]);h.hooks.draft=()=>draft.promise;const closing=h.c.closeTab(h.a);await until(()=>h.events.length===1);
 const reopened={id:'independent',doc:{...copy(h.a.doc),text:'Other open draft'},dirty:true,visual:false};h.c.tabs.push(reopened);h.c.activateTab(reopened);draft.reject(Error('Temporary failure'));assert.equal(await closing,false);const restoredId=h.a.doc.id;assert.notEqual(restoredId,reopened.doc.id);h.hooks.draft=null;await h.notes.flush();
 assert.equal(h.stored.get(restoredId).text,'Latest A');assert.equal(h.stored.get(reopened.doc.id).text,'Other open draft');assert.equal(h.c.activeTab,reopened);
});

test('closing the final Notepad uses an empty placeholder and does not persist that placeholder',async()=>{
 const h=await fixture({count:1}),draft=deferred();h.hooks.draft=()=>draft.promise;const closing=h.c.closeTab(h.a);await until(()=>h.events.length===1);
 const placeholder=h.c.activeTab;assert.equal(placeholder.placeholder,true);assert.equal(placeholder.doc.text,'');draft.resolve({...h.events[0].doc,created:'now'});assert.equal(await closing,true);await h.notes.flush();assert.equal(h.events.filter(e=>e.type==='draft-start').length,1);assert.equal(h.sessions.at(-1).tabs.length,0);
});

test('queued closing snapshot freezes its body, assets and nested metadata',async()=>{
 const h=await fixture(),save=deferred();h.hooks.autosave=()=>save.promise;const flushing=h.notes.flush();await until(()=>h.events.some(e=>e.type==='autosave-start'));
 h.a.doc.assets['assets/one.png']='ORIGINAL';h.a.doc.meta={nested:{label:'Original'}};h.edit(h.a,'Captured body');const closing=h.c.closeTab(h.a);
 h.a.doc.text='Later mutation';h.a.doc.assets['assets/one.png']='CHANGED';h.a.doc.meta.nested.label='Changed';save.resolve({...h.events.find(e=>e.type==='autosave-start').doc,revision:'captured-revision'});await flushing;assert.equal(await closing,true);
 const kept=h.stored.get('A');assert.equal(kept.text,'Captured body');assert.equal(kept.assets['assets/one.png'],'ORIGINAL');assert.equal(kept.meta.nested.label,'Original');assert.equal(kept.revision,'captured-revision');
});

test('close recovery uses the wrapped Notes API rather than a raw IPC fallback',async()=>{
 const h=await fixture();let wrapped=0,raw=0;h.notes.api.draft=async doc=>{wrapped++;return {...doc,created:'now'};};h.c.window.notemind.notes={draft:async()=>{raw++;throw Error('Raw API bypass');}};
 assert.equal(await h.c.closeTab(h.a),true);assert.equal(wrapped,1);assert.equal(raw,0);
});

test('session persistence failure restores the closing document after its draft succeeds',async()=>{
 const h=await fixture();h.hooks.session=async()=>{throw Error('Session unavailable');};
 assert.equal(await h.c.closeTab(h.a),false);assert.equal(h.c.tabs[0],h.a);assert.equal(h.a.doc.text,'Latest A');assert.equal(h.c.activeTab,h.b);assert.equal(h.stored.get('A').text,'Latest A');assert.match(h.elements.status.textContent,/Session unavailable/);
});

test('snapshot failure leaves the tab and its unsaved memory open',async()=>{
 const h=await fixture();h.notes.snapshot=()=>{throw Error('Snapshot unavailable');};
 assert.equal(await h.c.closeTab(h.a),false);assert.equal(h.c.activeTab,h.a);assert.equal(h.c.tabs.length,2);assert.equal(h.source.value,'Latest A');assert.equal(h.events.length,0);assert.match(h.elements.status.textContent,/Snapshot unavailable/);
});

test('autosave sends its freshly written recovery generation and adopts the clean response',async()=>{
 const h=await fixture();h.hooks.autosave=async doc=>{const written=h.events.find(e=>e.type==='draft-done'&&e.doc.id==='A');assert.equal(doc.recoveryId,written.doc.recoveryId);assert.equal(h.a.doc.recoveryId,written.doc.recoveryId);return {...doc,recoveryId:'committed-generation',revision:'committed-revision'};};
 await h.notes.flush();assert.equal(h.a.doc.recoveryId,'committed-generation');
});

test('redrafting newer edits adopts the latest generation for the next save',async()=>{
 const h=await fixture(),save=deferred();h.hooks.autosave=()=>save.promise;const flushing=h.notes.flush();await until(()=>h.events.some(e=>e.type==='autosave-start'));h.edit(h.a,'Later edit');save.resolve({...h.events.find(e=>e.type==='autosave-start').doc,recoveryId:'older-clean-generation',revision:'new-revision'});await flushing;
 assert.equal(h.a.doc.recoveryId,h.stored.get('A').recoveryId);assert.notEqual(h.a.doc.recoveryId,'older-clean-generation');assert.equal(h.stored.get('A').text,'Later edit');
});

test('manual save and final closing draft retain their newly published generation',async()=>{
 const h=await fixture();await h.notes.saveActive(true);assert.equal(h.a.doc.recoveryId,h.stored.get('A').recoveryId);const before=h.a.doc.recoveryId;assert.equal(await h.c.closeTab(h.a),true);assert.equal(h.a.doc.recoveryId,h.stored.get('A').recoveryId);assert.notEqual(h.a.doc.recoveryId,before);
});

test('manual save hydration failure adopts the committed revision while preserving newer dirty memory',async()=>{
 const h=await fixture(),wait=deferred(),receipt={id:'A',path:'/fixture/committed.nm',revision:'committed-after-reset',recoveryId:'new-recovery'};h.hooks.save=()=>wait.promise;const saving=h.notes.saveActive(true),rejected=assert.rejects(saving,/new images/);await until(()=>h.events.some(event=>event.type==='save-start'));h.edit(h.a,'Newer body after Save');h.a.doc.assets['assets/later.png']='LATER';wait.reject(Object.assign(Error('The file was saved, but its new images could not be loaded.'),{committed:receipt}));await rejected;assert.equal(h.a.doc.revision,receipt.revision);assert.equal(h.a.doc.path,receipt.path);assert.equal(h.a.doc.recoveryId,receipt.recoveryId);assert.equal(h.source.value,'Newer body after Save');assert.equal(h.a.doc.assets['assets/later.png'],'LATER');assert.equal(h.a.dirty,true);assert.equal(h.c.dirty,true);h.hooks.save=async snap=>{assert.equal(snap.revision,receipt.revision);return{...snap,revision:'next-save',recoverySaved:true}};assert.equal(await h.notes.saveActive(),true);
});
test('autosave hydration failure preserves committed ownership and the native unsaved indicator',async()=>{
 const h=await fixture(),native=[];h.c.window.notemind.dirty=(...args)=>native.push(args);h.hooks.autosave=async()=>{throw Object.assign(Error('The file was saved, but its new images could not be loaded.'),{committed:{path:'/fixture/committed.nm',revision:'new-public-revision',recoveryId:'committed-recovery'}})};await h.notes.flush();assert.equal(h.a.doc.revision,'new-public-revision');assert.equal(h.a.doc.recoveryId,'committed-recovery');assert.equal(h.a.dirty,true);assert.equal(h.c.dirty,true);assert.equal(native.at(-1)[0],true);assert.match(h.elements.status.textContent,/file was saved/);
});
test('an ordinary failed autosave keeps the native unsaved indicator enabled',async()=>{
 const h=await fixture(),native=[];h.c.window.notemind.dirty=(...args)=>native.push(args);h.hooks.autosave=async()=>{throw Error('Disk full')};await h.notes.flush();assert.equal(h.a.dirty,true);assert.equal(native.at(-1)[0],true);
});

test('ink preparation during a reopened close preserves newer live text and the next reclose',async()=>{
 const h=await fixture(),gate=deferred();let preparing=false;const pdf={captureSnapshot:(_tab,snapshot)=>snapshot,copyCapture:noop,prepareSnapshot:async(_tab,snapshot)=>{preparing=true;await gate.promise;return {...snapshot,assets:{...snapshot.assets,'assets/captured-ink.json':'INK'}};}};
 const queueGate=deferred();h.hooks.session=()=>queueGate.promise;const flushing=h.notes.flush();await until(()=>h.sessions.length>0);h.c.window.NoteMindPDFReferences=pdf;const closing=h.c.closeTab(h.a);h.c.addTab({...copy(h.a.doc),text:'Stale file'});assert.equal(h.c.activeTab,h.a);queueGate.resolve();await flushing;await until(()=>preparing);h.c.activateTab(h.b);h.edit(h.a,'New text while ink encodes');gate.resolve();await closing;assert.equal(h.a.doc.text,'New text while ink encodes');assert.equal(h.source.value,'Other B');await h.notes.flush();assert.equal(h.stored.get('A').text,'New text while ink encodes');
});

// A protected Notepad has no recovered draft: what its file and its encrypted working copy did not take is in the tab only.
test('a protected tab closes once its changes are saved, and asks before it drops what could not be saved',async()=>{
 {const h=await fixture();h.a.doc.sealed=true;assert.equal(await h.c.closeTab(h.a),true);assert.equal(h.c.tabs.includes(h.a),false);assert.ok(h.events.findIndex(event=>event.type==='clean-draft'&&event.doc.id==='A')>=0);}
 for(const answer of [false,true]){
  const h=await fixture(),asked=[];h.a.doc.sealed=true;h.hooks.autosave=()=>{throw Error('The file changed outside this window. Your draft is safe. Reload it or use Save As to keep both.');};h.c.confirm=text=>{asked.push(text);return answer;};
  const closing=h.c.closeTab(h.a);assert.equal(h.c.closeTab(h.a),closing);assert.equal(await closing,answer);assert.equal(h.c.tabs.includes(h.a),!answer);
  assert.equal(asked.length,1);assert.match(asked[0],/could not be saved and will be lost/);assert.equal(h.elements.status.textContent.includes('Draft'),false);
 }
});
test('the window does not close quietly while a protected tab has changes that no file took',async()=>{
 for(const sealed of [false,true]){
  const h=await fixture(),promises=[];h.a.doc.sealed=sealed;h.c.NoteMindNames={name:doc=>doc.id};h.hooks.autosave=()=>{throw Error('"A" got a new password outside this window. Use Save to enter it.');};
  h.listeners['camera-flush']({detail:{promises,requireDurable:true}});assert.equal(promises.length,1);
  await assert.rejects(promises[0],sealed?/^Error: "A" does not have your latest changes\.\n• "A": "A" got a new password[^]* only in this window\.\nClosing without saving loses/:/"A" got a new password[^]* kept in a recovered draft\.\nClosing without saving leaves the file as it is and keeps/);
 }
});

// The file got its password elsewhere, and it was given here: from then on the library keeps no draft of the tab (NotesStore.draft says so).
test('a tab whose file turned out to be protected says that its changes are not saved, and the window does not close quietly',async()=>{
 const h=await fixture(),promises=[];h.c.NoteMindNames={name:doc=>doc.id};assert.equal(h.a.doc.sealed,undefined);
 h.hooks.draft=snap=>({...snap,sealed:true});h.hooks.autosave=()=>{throw Error('The file changed outside this window. Your draft is safe. Reload it or use Save As to keep both.');};
 h.edit(h.a,'Latest A and words typed after the password');await h.notes.flush();
 assert.equal(h.a.doc.sealed,true);assert.equal(h.a.dirty,true);
 assert.match(h.elements.status.textContent,/^Not saved · The file changed outside this window\. Reload it/);assert.doesNotMatch(h.elements.status.textContent,/Draft|draft/);
 h.listeners['camera-flush']({detail:{promises,requireDurable:true}});await assert.rejects(promises[0],/^Error: "A" does not have your latest changes\.\n[^]* only in this window\.\nClosing without saving loses/);
 // A draft that is kept in the clear (the password was never given here) says so too.
 const other=await fixture();other.a.doc.sealed=true;other.hooks.draft=snap=>({...snap,sealed:false});other.hooks.autosave=()=>{throw Error('"A" is locked.');};
 other.edit(other.a,'typed');await other.notes.flush();assert.equal(other.a.doc.sealed,false);assert.match(other.elements.status.textContent,/^Draft recovered locally · /);
});
test('no message about a protected tab says that its draft is safe: at closing the tab or the window, and after a save that was refused',async()=>{
 const refused=()=>{throw Error('The file changed outside this window. Your draft is safe. Reload it or use Save As to keep both.');};
 for(const sealed of [true,false]){
  const h=await fixture(),asked=[],promises=[];h.a.doc.sealed=sealed;h.c.NoteMindNames={name:doc=>doc.id};h.hooks.autosave=refused;h.c.window.notemind.save=async()=>refused();h.c.confirm=text=>{asked.push(text);return false;};
  await h.c.closeTab(h.a);assert.equal(asked.length,1);assert.match(asked[0],sealed?/will be lost\.\n\nThe file changed outside this window\. Reload it or use Save As to keep both\.$/:/remain in recovered drafts/);
  await h.notes.flush();assert.equal(/draft is safe/.test(h.a.saveError),!sealed);
  h.listeners['camera-flush']({detail:{promises,requireDurable:true}});
  await assert.rejects(promises[0],error=>!/draft is safe/i.test(error.message)&&/The file changed outside this window\. Reload it/.test(error.message)&&(sealed?/only in this window/:/kept in a recovered draft/).test(error.message));
  h.c.window.notemind.checkOpenFile=async()=>({action:'keep',revision:'new'});assert.equal(await h.notes.saveTab(h.a),false);
  assert.equal(h.elements.status.textContent,(sealed?'Not saved.':'Your draft is safe.')+' Use Save As to keep both versions.');
  h.c.window.notemind.checkOpenFile=async()=>{throw Error('busy');};assert.equal(await h.notes.saveTab(h.a),false);
  assert.equal(h.elements.status.textContent,sealed?'Not saved. The file could not be checked: busy':'Your draft is safe, but the file could not be checked: busy');
 }
});

test('a Save As that was cancelled does not leave "Draft saved" on a protected tab, whose text is nowhere else',async()=>{
 for(const sealed of [true,false]){
  const h=await fixture();h.a.doc.sealed=sealed;h.elements.status.textContent='before';let during;
  h.c.window.notemind.save=async()=>{during=h.elements.status.textContent;return null;};
  assert.equal(await h.notes.saveTab(h.a,true),false);assert.equal(during,sealed?'before':'Draft saved');assert.equal(h.elements.status.textContent,sealed?'Not saved':'Draft saved');assert.equal(h.a.dirty,true);
  h.c.window.notemind.save=async doc=>({...copy(doc),revision:'new',recoverySaved:true});assert.equal(await h.notes.saveTab(h.a),true);assert.equal(h.elements.status.textContent,'Saved');
  h.c.window.notemind.save=async()=>null;assert.equal(await h.notes.saveTab(h.a,true),false);assert.equal(h.elements.status.textContent,'Saved','nothing is unsaved: a cancelled Save As changes nothing');
 }
});
// Ctrl+S in a tab whose file is gone: main asks what is to happen (checkExternalFile), and the answer is carried out.
test('Save on a file that is gone does what was chosen there: Save As, keep as a draft, or close the tab',async()=>{
 for(const action of ['saveas','detach','close']){
  const h=await fixture(),saves=[];h.c.window.notemind.checkOpenFile=async()=>({action,revision:action==='saveas'?'missing-file':null});
  h.c.window.notemind.save=async(doc,saveAs)=>{saves.push([doc.text,!!saveAs]);if(!saveAs)throw Error('The file changed outside this window. Your draft is safe. Reload it or use Save As to keep both.');return {...copy(doc),path:'/fixture/new.nm',revision:'new',recoverySaved:true};};
  assert.equal(await h.notes.saveTab(h.a),action==='saveas',action);assert.doesNotMatch(h.elements.status.textContent||'',/matches this version/);
  assert.deepEqual(saves,[['Latest A',false],...(action==='saveas'?[['Latest A',true]]:[])]);
  if(action==='saveas')assert.deepEqual([h.a.doc.path,h.a.dirty,h.a.ignoredExternalRevision],['/fixture/new.nm',false,null]);
  if(action==='detach'){assert.equal(h.a.doc.path,null);assert.equal(h.a.dirty,true);assert.equal(h.stored.get(h.a.doc.id).text,'Latest A');}
  assert.equal(h.c.tabs.includes(h.a),action!=='close');
 }
});
// An unsaved Notepad has no file and so no password: the text of a protected one becomes such a draft only when the user is told and agrees.
test('a protected Notepad that was deleted in another window stays in its tab, and none of its text goes into a draft',async()=>{
 for(const sealed of [true,false]){
  const h=await fixture();h.a.doc.sealed=sealed;h.hooks.autosave=()=>{throw Error('The file changed outside this window. Your draft is safe. Reload it or use Save As to keep both.');};h.api.deletedPaths=async()=>['/fixture/A.nm'];h.c.belongsTo=(file,parent)=>file===parent;
  await h.notes.reconcileTrashed();assert.ok(h.c.tabs.includes(h.a));assert.equal(h.a.doc.text,'Latest A');assert.equal(h.a.dirty,true);
  assert.equal(h.a.doc.path,sealed?'/fixture/A.nm':null);assert.equal(h.events.some(event=>event.type==='draft-start'&&!event.doc.path),!sealed);
  h.a.dirty=false;h.c.dirty=false;if(sealed){await h.notes.reconcileTrashed();assert.equal(h.c.tabs.includes(h.a),false,'nothing unsaved: it closes as before');}
 }
});
test('Keep This Version for a protected Notepad that was deleted in another window keeps its tab, with or without unsaved changes',async()=>{
 const h=await fixture();h.api.deletedPaths=async()=>['/fixture/A.nm','/fixture/B.nm'];h.c.belongsTo=(file,parent)=>file===parent;
 for(const tab of [h.a,h.b]){tab.doc.sealed=true;tab.dirty=false;tab.ignoredExternalRevision='missing-file';}h.c.dirty=false;h.b.ignoredExternalRevision=null;
 await h.notes.reconcileTrashed();assert.ok(h.c.tabs.includes(h.a),'the person was promised this tab');assert.equal(h.a.doc.path,'/fixture/A.nm');assert.equal(h.c.tabs.includes(h.b),false,'nobody answered for this one: it closes as before');
 h.a.doc.sealed=false;await h.notes.reconcileTrashed();assert.equal(h.c.tabs.includes(h.a),false,'one without a password is in Recently Deleted as it is');
});
test('Delete puts the last changes of a protected Notepad into its file first, and asks again only when that fails',async()=>{
 const refused=()=>{throw Error('"A" is locked.');};
 for(const [sealed,fails,answer] of [[true,false,null],[true,true,false],[true,true,true],[false,true,null]]){
  const h=await fixture(),asked=[],what=[sealed,fails,answer].join();h.a.doc.sealed=sealed;h.c.NoteMindNames={name:doc=>doc.id,pathName:file=>file,isProjectNote:()=>false};h.c.belongsTo=(file,parent)=>file===parent;if(fails)h.hooks.autosave=refused;
  h.c.window.notemind.trashEntry=async file=>{h.events.push({type:'trash',file});return {missing:false};};h.c.confirm=text=>{asked.push(text);return asked.length===1||answer;};
  h.edit(h.a,'typed just now');const done=await h.notes.trash({path:'/fixture/A.nm'}),trashed=h.events.findIndex(event=>event.type==='trash');
  assert.match(asked[0],/^Move /);assert.equal(done,answer!==false,what);assert.equal(h.c.tabs.includes(h.a),answer===false,what);assert.equal(trashed>=0,answer!==false,what);
  if(answer===null)assert.equal(asked.length,1,what+': no second question');
  else{assert.equal(asked.length,2,what);assert.match(asked[1],/^The last changes to “A” could not be saved and will be lost\. Delete anyway\?\n\n"A" is locked\.$/);}
  if(answer===false){assert.equal(h.a.doc.text,'typed just now');assert.equal(h.a.dirty,true);}
  if(sealed&&!fails){const saved=h.events.findIndex(event=>event.type==='autosave-start'&&event.doc.text==='typed just now');assert.ok(saved>=0&&saved<trashed,'saved before it is deleted');}
 }
});
test('the edits of a protected tab whose file was replaced become a Notepad only after the question says that it has no password',async()=>{
 for(const sealed of [true,false]){
  const h=await fixture(),asked=[];h.b.doc.sealed=sealed;h.b.dirty=true;h.c.confirm=text=>{asked.push(text);return false;};h.c.NoteMindNames={pathName:file=>file,name:doc=>doc.id};
  h.c.window.notemind.save=async doc=>({...copy(doc),path:'/fixture/B.nm',revision:'new',recoverySaved:true});assert.equal(await h.notes.saveTab(h.a,true),true);
  assert.equal(asked.length,1);assert.equal(/separate unsaved Notepad without a password\.$/.test(asked[0]),sealed);assert.equal(h.b.doc.path,null);assert.ok(!h.b.doc.sealed);
  assert.equal(h.stored.get(h.b.doc.id).text,'Other B');
 }
});
test('a protected tab that could not finish closing does not come back as a draft beside the tab that has its file open again',async()=>{
 for(const sealed of [true,false]){
  const h=await fixture();h.a.doc.sealed=sealed;h.a.dirty=false;h.c.dirty=false;let refuse=true;h.hooks.draft=snap=>{if(refuse&&snap.id==='A')throw Error('The library is busy.');};
  const closing=h.c.closeTab(h.a,{confirmed:true});h.c.tabs.push({id:'again',doc:{...copy(h.a.doc),text:'Latest A'},dirty:false,visual:false});assert.equal(await closing,false);refuse=false;
  assert.equal(h.c.tabs.includes(h.a),!sealed);assert.equal(h.c.tabs.some(tab=>tab.doc.path===null),!sealed);assert.match(h.elements.status.textContent,/The library is busy\./);
 }
});
// A .md whose tab has something the file cannot hold (keep-check.cjs) is not written: that stays in view until it is, and closing and quitting say it.
test('a tab whose file is held back says so until it is saved, at closing and at quitting too',async()=>{
 const why='Not saved: "A.md" cannot keep everything. The drawing "D" becomes a picture and can no longer be edited. Use Save As: a .nm keeps it all.';
 const h=await fixture(),asked=[],placed=[],element=()=>({style:{},children:[],setAttribute:noop,append(...items){this.children.push(...items);},get firstChild(){return this.children[0];},before(box){placed.push(box);}});
 h.c.document.createElement=element;h.c.rich.parentElement=element();h.c.NoteMindNames={name:doc=>doc.id+'.md'};h.c.confirm=text=>{asked.push(text);return false;};h.a.doc.path='/fixture/A.md';
 h.hooks.autosave=()=>{throw Error(why);};h.edit(h.a,'typed after the drawing');await h.notes.flush();
 assert.equal(placed.length,1);const [box]=placed,shown=()=>box.style.display==='flex';assert.ok(shown());assert.ok(box.firstChild.textContent.includes(why)&&/latest changes are not in the file/.test(box.firstChild.textContent));assert.equal(box.children[1].textContent,'Save As…');
 h.elements.status.textContent='something else';h.edit(h.a,'more');assert.ok(shown(),'typing does not take it away');
 h.c.activateTab(h.b);h.notes.tabShown();assert.ok(!shown());h.c.activateTab(h.a);h.notes.tabShown();assert.ok(shown());
 await h.c.closeTab(h.a);assert.match(asked[0],/^Close this Notepad\? Its file does not have your latest changes\. Not saved: "A\.md"[^]*They remain in recovered drafts\.$/);
 const promises=[];h.listeners['camera-flush']({detail:{promises,requireDurable:true}});await assert.rejects(promises[0],/^Error: "A\.md" does not have your latest changes\.\n• "A\.md": Not saved: [^]*kept in a recovered draft\.\nClosing without saving leaves the file as it is/);assert.equal(h.stored.get('A').text,'more');
 const scan=[];h.listeners['camera-flush']({detail:{promises:scan}});await scan[0];   // reading camera pages does not wait for that file
 h.hooks.autosave=null;h.edit(h.a,'the drawing is gone');await h.notes.flush();assert.ok(!shown());const quiet=[];h.listeners['camera-flush']({detail:{promises:quiet,requireDurable:true}});await quiet[0];
});
