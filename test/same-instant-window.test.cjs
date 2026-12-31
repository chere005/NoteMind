'use strict';
// A picture that cannot be read just now, as the window sees it: notes-core.js with the real notes-ipc.cjs and NotesStore behind it. The words are kept,
// and the window says that, and what is not in the draft, once; it never says that the words are lost. What was deleted, with its folder too, is no error.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),Module=require('node:module'),{EventEmitter}=require('node:events'),{randomUUID}=require('node:crypto');
const nmdoc=require('../src/archive/nm-document.cjs'),zip=require('../src/archive/nm-zip.cjs'),lazyAssets=require('../src/archive/lazy-assets.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');
const read=name=>fs.readFileSync(path.join(__dirname,'..','src','renderer',name),'utf8'),renderer=read('renderer.js'),PICTURE=Buffer.from('a picture').toString('base64'),LOST=/only in this window|will be lost|not saved anywhere|loses what/;
const own=name=>{const start=renderer.indexOf('\nfunction '+name+'('),line=renderer.indexOf('\n',start+1),end=renderer[line-1]==='}'?line:renderer.indexOf('\n}',start)+2;assert.ok(start>=0&&end>start,name);return renderer.slice(start,end);};
const element=()=>({style:{},hidden:false,textContent:'',children:[],get firstChild(){return this.children[0];},setAttribute(){},append(...nodes){this.children.push(...nodes);},before(){}});
async function setup(t){
 const boxes=[],answers={page:true,box:'Cancel'};   // what the questions of main and of the page are answered with
 const root=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-window-'))),handlers=new Map(),load=Module._load,store=new NotesStore(path.join(root,'library'),path.join(root,'recovery'));
 Module._load=function(request,...rest){return request==='electron'?{app:Object.assign(new EventEmitter(),{getPath:name=>path.join(root,name)}),ipcMain:{handle:(name,run)=>handlers.set(name,run),on(){}},dialog:{showMessageBox:async(...args)=>{boxes.push(args.at(-1));return {response:args.at(-1).buttons.indexOf(answers.box)};}},BrowserWindow:{getAllWindows:()=>[],fromWebContents:()=>null}}:load.call(this,request,...rest);};
 let ipc;try{delete require.cache[require.resolve('../src/main/notes-ipc.cjs')];ipc=require('../src/main/notes-ipc.cjs')({store,getWin:()=>null,documentIO:{}});}finally{Module._load=load;}
 const timers=new Set(),elements={status:element(),source:{value:''},toolbar:{}},no=()=>{},asked=[],deleted=[],listeners={};let clock=0;
 const c={tabs:[],activeTab:null,closedTabs:[],doc:null,dirty:false,visual:true,source:elements.source,rich:{parentElement:{before:box=>{c.bar=box;}}},structuredClone,console,crypto:{randomUUID},queueMicrotask,
  Date:class extends Date{static now(){return Date.now()+clock;}},Event:class{constructor(type){this.type=type;}},CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail;}},
  setTimeout:(run,ms)=>{const timer=setTimeout(run,ms);timers.add(timer);return timer;},clearTimeout,confirm:text=>{asked.push(text);return answers.page;},
  $:id=>elements[id]||{},updateTitle:no,refreshEditor:no,redraw:no,currentText:()=>c.source.value,rememberCurrent(){if(c.activeTab){c.activeTab.doc.text=c.source.value;c.activeTab.dirty=c.dirty;}},render:text=>text,action:run=>run(),
  NoteMindDocument:{mime:()=>''},document:{createElement:element,hasFocus:()=>false}};
 c.activateTab=tab=>{c.rememberCurrent();c.activeTab=tab;c.doc=tab.doc;c.dirty=tab.dirty;c.source.value=tab.doc.text;};
 c.addTab=(doc,{placeholder=false}={})=>{const tab={doc:{id:randomUUID(),meta:{},...doc},dirty:false,visual:true,...(placeholder?{placeholder}:{})};c.tabs.push(tab);c.activateTab(tab);return tab;};
 // What crosses to the window is a copy, and of an error only its message.
 const drafts=[];const draft=async doc=>{drafts.push(doc.id);try{return structuredClone(await handlers.get('notes-draft')({},structuredClone(doc)));}catch(error){throw Error(error.message);}};
 c.window={notemind:{platform:process.platform,trashEntry:async()=>({}),notes:{onIndexProgress:no,draft,session:async()=>{},deletedPaths:async()=>deleted,deleteDraft:id=>store.deleteDraft(id),goAhead:(...args)=>handlers.get('notes-go-ahead')({},...args),closeDraftChoice:async()=>'keep',autosave:async()=>{throw Error('The disk is full.');}},dirty:no},navigator:{platform:''},addEventListener:(name,run)=>{listeners[name]=run;},dispatchEvent:no,
  NoteMindNoteTitle:require('../src/renderer/notes-title.js'),NoteMindNotepadHistory:{forget:no}};
 t.after(async()=>{for(const timer of timers)clearTimeout(timer);c.setTimeout=()=>0;await ipc.dispose?.().catch(()=>{});await fsp.rm(root,{recursive:true,force:true});});
 vm.createContext(c);
 vm.runInContext(read('note-names.js')+';var NoteMindNames=window.NoteMindNames;'+['notePathKey','belongsTo','removeTrashedTabs','closeTab','requestCloseTab'].map(own).join(''),c);vm.runInContext(read('notes-core.js'),c);
 // A note in a folder of its own, and what the window has of its picture.
 const note=async (folder,picture=PICTURE)=>{
  const file=path.join(root,folder,'Note.nm');await fsp.mkdir(path.dirname(file),{recursive:true});await nmdoc.write({id:randomUUID(),text:'![P](assets/a.png)\n',meta:{},assets:{'assets/a.png':picture}},file,{workRoot:path.join(root,'seed')});
  const archive=await zip.openArchive(file);try{return {file,dir:path.dirname(file),asset:await lazyAssets.describe({file,archive,name:'assets/a.png',entryName:[...archive.byName.keys()].find(name=>name.endsWith('.png'))})};}finally{await archive.close();}
 };
 const open=(n,text,more={})=>{const tab=c.addTab({path:null,text:text+'\n\n![P](assets/a.png)\n',assets:{'assets/a.png':n.asset},...more});tab.dirty=c.dirty=true;return tab;};
 const type=(tab,text)=>{c.activateTab(tab);c.source.value=tab.doc.text=text+'\n\n![P](assets/a.png)\n';tab.dirty=c.dirty=true;tab.editVersion=(tab.editVersion||0)+1;};
 const kept=async tab=>{const doc=await store.loadDraft(tab.doc.id);return [doc.text.split('\n')[0],Object.keys(doc.assets).length];};
 return {root,c,store,N:c.window.NoteMindNotes,note,open,type,kept,drafts,asked,deleted,boxes,answers,status:elements.status,quit:()=>{const promises=[];listeners['camera-flush']({detail:{promises,requireDurable:true}});return Promise.all(promises);},later:ms=>{clock+=ms;},bar:()=>c.bar&&c.bar.style.display!=='none'?c.bar.children[0].textContent:null};
}
// Nobody can open the file until `end`.
function locked(t,file){const {open}=fsp;fsp.open=async function(at,...rest){if(at===file)throw Object.assign(Error("EBUSY: resource busy or locked, open '"+file+"'"),{code:'EBUSY',syscall:'open',path:file});return open.call(this,at,...rest);};const end=()=>{fsp.open=open;};t.after(end);return end;}
const missingDrive=()=>{if(process.platform!=='win32')return path.join(process.platform==='darwin'?'/Volumes':'/mnt','nm-'+randomUUID(),'Note.nm');return [...'QRWYZ'].find(letter=>{try{fs.statSync(letter+':\\');return false;}catch{return true;}})+':\\Note.nm';};

test('Keep as Draft of a note whose folder was deleted or renamed keeps it as a draft like any other',async t=>{
 for(const what of ['deleted','renamed'])await t.test(what,async t=>{
  const h=await setup(t),n=await h.note('Trip'),tab=h.open(n,'typed',{path:n.file,revision:'1'});
  if(what==='deleted')await fsp.rm(n.dir,{recursive:true});else await fsp.rename(n.dir,path.join(h.root,'Other'));
  assert.equal(await h.N.detachDeletedTab(tab),true);assert.equal(tab.doc.path,null);assert.deepEqual(await h.kept(tab),['typed',0]);
  for(const text of ['more','and more']){h.type(tab,text);await h.N.flush();assert.deepEqual(await h.kept(tab),[text,0]);}
  h.later(60000);await h.N.flush();assert.equal(h.N.unsaved(tab),null);assert.equal(h.bar(),null);assert.equal(tab.saveError,null);
 });
});
test('one deleted note that cannot be kept as a draft does not hold up the others',async t=>{
 const h=await setup(t),n=await h.note('Trip'),tabs=['one','two','three'].map(text=>h.open(n,text,{path:path.join(n.dir,text+'.nm'),revision:'1'}));h.deleted.push(n.dir);await fsp.rm(n.dir,{recursive:true});
 const {draft}=h.store;t.mock.method(h.store,'draft',async function(doc){if(doc.text.startsWith('one'))throw Error('The disk is full.');return draft.call(this,doc);});
 await assert.rejects(h.N.reconcileTrashed(),/The disk is full/);
 assert.deepEqual(tabs.map(tab=>tab.doc.path),[null,null,null]);for(const [at,text] of [[1,'two'],[2,'three']])assert.deepEqual(await h.kept(tabs[at]),[text,0]);
 assert.match(tabs[0].saveError,/disk is full/);assert.match(h.N.closeQuestion(tabs[0]).text,/only in this window and will be lost/);assert.doesNotMatch(h.N.closeQuestion(tabs[1]).text,LOST);
});
for(const [what,why] of [['locked','"Note.nm" cannot be opened: another program is using it, or access is denied.'],['on a drive that is away','"Note.nm" is on a drive that is not connected.']])test('a picture whose file is '+what+': the words are kept, and the window says so, once',async t=>{
 const h=await setup(t),n=await h.note('Trip'),said='The words are kept. "a.png" could not be read just now and is not in the recovered draft. '+why;let end=null;if(what==='locked')end=locked(t,n.file);else n.asset={...n.asset,file:missingDrive()};
 const tab=h.open(n,'one');await h.N.flush();const {id,recoveryId}=tab.doc;assert.ok(recoveryId,'the window does not know its draft');assert.deepEqual(await h.kept(tab),['one',0]);
 // Not in the first seconds, then the same words however often it is written.
 assert.equal(h.bar(),null);h.later(5000);const seen=new Set();
 for(const text of ['two','three','four','five']){h.type(tab,text);await h.N.flush();assert.deepEqual(await h.kept(tab),[text,0]);seen.add(h.bar());assert.equal(tab.saveError??null,null);assert.doesNotMatch(h.status.textContent,/a\.png|Not saved/);}
 assert.deepEqual([...seen],[said]);assert.equal(tab.doc.id,id);const index=await h.store.readIndex();assert.equal(Object.keys(index.records).length,1);assert.equal(index.records[id].versions?.length||0,0);
 // Closing the tab and quitting say what is true.
 const question=h.N.closeQuestion(tab);assert.match(question.text,/Its changes remain in recovered drafts\./);assert.ok(question.text.includes(said.slice(20)));assert.doesNotMatch(question.text,LOST);assert.deepEqual([question.agreed,question.told],[false,true]);
 await assert.rejects(h.quit(),error=>error.message.split('\n')[0]==='Something in "'+h.c.window.NoteMindNames.name(tab.doc)+'" could not be read.'&&error.message.includes(said)&&/keeps the words in NoteMind, but not what could not be read\.$/.test(error.message)&&!LOST.test(error.message));
 // It is tried again without anything being typed, until the draft has everything.
 if(end){end();await h.N.flush();assert.deepEqual(await h.kept(tab),['five',1]);assert.equal(h.N.unsaved(tab),null);assert.equal(h.bar(),null);await h.quit();const count=h.drafts.length;await h.N.flush();assert.equal(h.drafts.length,count,'written again for nothing');}
});
// By the button of the tab (Keep Draft), and as the tab of a preview closes when another one takes its place.
for(const [way,close] of [['Keep Draft',(h,tab)=>h.c.requestCloseTab(tab)],['a tab that closes by itself',(h,tab)=>h.c.closeTab(tab,{confirmed:true})]])for(const known of way==='Keep Draft'?[true,false]:[false])test('a tab closes without a picture after one question ('+way+(known?'':', nobody knew before')+')',async t=>{
 const h=await setup(t),n=await h.note('Trip'),tab=h.open(n,'one');locked(t,n.file);if(known)await h.N.flush();
 for(const answer of [false,true]){
  h.answers.page=answer;h.asked.length=0;assert.equal(await close(h,tab),answer);assert.equal(h.c.tabs.includes(tab),!answer);assert.equal(h.asked.length,1);
  assert.match(h.asked[0],/"a\.png" could not be read just now and is not in the recovered draft/);assert.doesNotMatch(h.asked[0],LOST);assert.deepEqual(await h.kept(tab),['one',0]);assert.doesNotMatch(h.status.textContent,/Could not/);
 }
});
test('a draft is deleted without a picture after one question, with Cancel as its default',async t=>{
 const h=await setup(t),n=await h.note('Trip'),tab=h.open(n,'one');locked(t,n.file);
 assert.equal(await h.N.trash({id:tab.doc.id,title:'one'},false),false);assert.ok(h.c.tabs.includes(tab));assert.deepEqual(await h.kept(tab),['one',0]);
 const [box]=h.boxes;assert.deepEqual([box.message,box.buttons,box.defaultId,box.cancelId],['Delete anyway?',['Delete Anyway','Cancel'],1,1]);assert.match(box.detail,/^The words of “[^”]*” are in the recovered draft\. "a\.png" could not be read just now and is not in it\. "Note\.nm" cannot be opened/);
 h.answers.box='Delete Anyway';assert.equal(await h.N.trash({id:tab.doc.id,title:'one'},false),true);assert.ok(!h.c.tabs.includes(tab));assert.equal(h.boxes.length,2);assert.equal((await h.store.deleted()).length,1);
});
test('a draft without a picture is still said to be that when the next one cannot be written',async t=>{
 const h=await setup(t),n=await h.note('Trip'),tab=h.open(n,'one');locked(t,n.file);await h.N.flush();
 const full=t.mock.method(h.store,'draft',async()=>{throw Error('The disk is full.');});await h.N.flush();assert.ok(full.mock.callCount()>0);assert.ok(tab.draftError);h.later(5000);await h.N.flush();
 assert.match(h.bar(),/^The words are kept\. "a\.png" could not be read just now/);const question=h.N.closeQuestion(tab);assert.match(question.text,/"a\.png" could not be read just now/);assert.doesNotMatch(question.text,LOST);assert.equal(question.told,true);
 await assert.rejects(h.quit(),/^Error: Something in "[^"]*" could not be read\./);assert.equal(await h.N.trash({id:tab.doc.id,title:'one'},false),false);assert.equal(h.boxes.length,1);
});
test('a tab that is opened again while it closes is not asked about',async t=>{
 const h=await setup(t),n=await h.note('Trip'),tab=h.open(n,'one');locked(t,n.file);
 const {draft}=h.store;t.mock.method(h.store,'draft',async function(doc){if(h.N.reopenClosing({id:tab.doc.id})&&!h.c.tabs.includes(tab))h.c.tabs.push(tab);return draft.call(this,doc);});
 await h.c.closeTab(tab,{confirmed:true});assert.ok(h.c.tabs.includes(tab));assert.deepEqual(h.asked,[]);assert.deepEqual(await h.kept(tab),['one',0]);assert.deepEqual(h.N.unsaved(tab).unread.names,['a.png']);
});
// Save As… of the question at closing: what is typed meanwhile, with a picture nobody can read, is not in the file. Known by then, or only when the tab closes.
for(const known of [true,false])test('a tab that is saved as a Markdown file while it closes asks about its picture and closes'+(known?'':', also when nobody knew before'),async t=>{
 const h=await setup(t),n=await h.note('Trip'),other=await h.note('Other',Buffer.from('another picture').toString('base64')),tab=h.open(n,'one'),file=path.join(h.root,'Saved.md');await fsp.writeFile(file,'one\n');locked(t,other.file);h.c.window.notemind.notes.closeDraftChoice=async()=>'save';
 const more=()=>{h.type(tab,'two');tab.doc.assets={...tab.doc.assets,'assets/b.png':other.asset};};
 h.c.window.notemind.save=async doc=>{if(known)more();return {...doc,path:file,revision:'1',recoverySaved:true};};
 const {saveTab}=h.N;h.N.saveTab=async(...args)=>{const saved=await saveTab(...args);if(!known)more();return saved;};
 let timer;const ended=await Promise.race([h.c.requestCloseTab(tab),new Promise(resolve=>{timer=setTimeout(resolve,8000,'waits for itself');})]);clearTimeout(timer);
 assert.equal(ended,true,h.status.textContent);assert.ok(!h.c.tabs.includes(tab));assert.equal(h.asked.length,1);assert.match(h.asked[0],/"b\.png" could not be read just now/);assert.equal((await h.kept(tab))[0],'two');
});
test('the title of the box is the first line of what the window says, for every sentence it has',()=>{
 const main=fs.readFileSync(path.join(__dirname,'../src/main/main.cjs'),'utf8'),pattern=vm.runInNewContext(/= (\/\^\(\(.*\/)\.exec\(reason\)/.exec(main)[1]);
 for(const title of ['Something in "one" could not be read.','Pictures or files in 2 Notepads could not be read.','"one" is not saved anywhere.','2 Notepads are not saved.'])assert.equal(pattern.exec(title+'\n• more\nClosing without saving loses it.')?.[1],title);
});
test('words that could not be kept at all are still said to be only in the window',async t=>{
 const h=await setup(t),n=await h.note('Trip'),tab=h.open(n,'one');locked(t,n.file);await h.N.flush();
 t.mock.method(h.store,'draft',async()=>{throw Error('The disk is full.');});h.type(tab,'two');await assert.rejects(h.N.flush(),/disk is full/);h.later(5000);
 assert.match(h.N.closeQuestion(tab).text,/only in this window and will be lost/);assert.equal(h.N.unsaved(tab).unread,null);assert.equal(h.N.closeQuestion(tab).agreed,true);
});
