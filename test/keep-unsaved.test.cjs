'use strict';
// A tab whose file, recovery copy or pictures are not on disk: what the page says of it, and what closing the tab and the window ask (Quit and the restart for an update close the window).
const {test}=require('node:test'),assert=require('node:assert/strict');
const harness=require('node:fs').readFileSync(require.resolve('./closed-draft-safety.test.cjs'),'utf8').split("\ntest('failed closing draft")[0],{fixture,noop,until}=new Function('require',harness.replace('const {test}','const test=()=>{},{test:_test}')+'\nreturn{fixture,noop,until};')(require);
const FULL='The disk is full.',NOT_ALLOWED=name=>'NoteMind is not allowed to change "'+name+'".';
const HELD=name=>'Not saved: "'+name+'" cannot keep everything. The drawing "D" becomes a picture and can no longer be edited. Use Save As: a .nm keeps it all.';
const box=type=>({type,style:{},children:[],setAttribute:noop,append(...items){this.children.push(...items);},get firstChild(){return this.children[0];}});
// The fixture with a clock of its own, a bar that can be read, and .md files.
async function page({count=2,paths=true,md=true}={}){
 const h=await fixture({count,paths});let at=1000;const timers=new Map();let next=1;
 h.c.Date=Object.assign(function(...args){return new Date(...args);},{now:()=>at});h.c.setTimeout=(run,ms=0)=>{timers.set(++next,{run,at:at+ms});return next;};h.c.clearTimeout=id=>timers.delete(id);
 h.pass=async ms=>{const end=at+ms;for(;;){const due=[...timers].filter(([,timer])=>timer.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;timers.delete(due[0]);at=due[1].at;due[1].run();for(let n=0;n<40;n++)await new Promise(setImmediate);}at=end;};
 const placed=[];h.c.document.createElement=box;h.c.rich.parentElement={before:item=>placed.push(item)};h.c.NoteMindNames={name:doc=>doc.path?doc.path.split('/').pop():doc.title||'Untitled'};
 h.bar=()=>placed[0]?.style.display==='flex'?placed[0].firstChild.textContent:null;h.button=name=>placed[0].children.find(item=>item.textContent===name);
 h.asked=[];h.answer=true;h.c.confirm=text=>{h.asked.push(text);return h.answer;};
 h.window=async()=>{const promises=[];h.listeners['camera-flush']({detail:{promises,requireDurable:true}});return promises[0].then(()=>null,error=>error.message);};
 if(paths&&md)for(const tab of h.c.tabs)tab.doc.path='/fixture/'+tab.id+'.md';
 return h;
}
const written=h=>h.events.filter(event=>event.type==='clean-draft').map(event=>event.doc.id);

test('no room for a recovery copy: the file is written by autosave, Save and Save As all the same, and the page says what is missing',async()=>{
 for(const how of ['autosave','save','saveAs']){
  const h=await page();h.hooks.draft=()=>{throw Error(FULL);};h.edit(h.a,'typed');
  if(how==='autosave'){await h.notes.flush();assert.deepEqual(written(h),['A']);}
  else{assert.equal(await h.notes.saveTab(h.a,how==='saveAs'),true);assert.equal(h.events.find(event=>event.type==='save-start').doc.text,'typed');}
  assert.equal(h.a.dirty,false,how);await h.pass(9000);assert.match(h.bar(),/cannot keep a recovery copy or history[^]*disk with NoteMind's own data is full[^]*The file has everything/i,how);
  assert.equal(await h.window(),null,'nothing would be lost');h.asked.length=0;assert.equal(await h.c.closeTab(h.a),true,'and the tab closes');assert.deepEqual(h.asked,[]);assert.equal(h.c.tabs.includes(h.a),false);
 }
 const h=await page();h.hooks.draft=()=>{throw Error(FULL);};h.edit(h.a,'typed');await h.notes.flush();await h.pass(9000);assert.ok(h.bar());h.hooks.draft=null;await h.pass(60000);assert.equal(h.bar(),null,'there is room again');
});
test('too little space to hand over a new picture stops the recovery copy and the save: the bar and the window say why',async()=>{
 const why='There is not enough free disk space to copy this asset. Free some disk space and try again.',h=await page();h.hooks.draft=h.hooks.autosave=()=>{throw Error(why);};h.edit(h.a,'typed');await h.notes.flush().catch(()=>{});await h.pass(9000);
 assert.match(h.bar(),/^The latest changes are not in the file\. There is not enough free disk space[^]* only in this window\.$/);assert.match(await h.window(),/^"A\.md" does not have your latest changes\.\n[^]*not enough free disk space[^]*loses what is only in this window\.$/);
});
test('after a recovery copy that failed half way the save does not name the one before it',async()=>{
 for(const how of ['autosave','save']){
  const h=await page(),sent=[];h.a.doc.recoveryId='before';h.hooks.autosave=doc=>{sent.push(doc.recoveryId);};h.hooks.save=doc=>{sent.push(doc.recoveryId);};h.hooks.draft=()=>{throw Error(FULL);};h.edit(h.a,'typed');
  if(how==='save')await h.notes.saveTab(h.a);else await h.notes.flush();assert.deepEqual(sent,[undefined],how);
 }
});
test('a recovery copy that NoteMind refuses, not the disk, still keeps the file as it was',async()=>{
 const h=await page();h.hooks.draft=()=>{throw Error('This draft was permanently deleted.');};h.edit(h.a,'typed');await assert.rejects(h.notes.flush(),/permanently deleted/);assert.deepEqual(written(h),[]);await assert.rejects(h.notes.saveTab(h.a),/permanently deleted/);
});
test('one tab that cannot be kept does not hold up the others',async()=>{
 const h=await page();h.hooks.draft=doc=>{if(doc.id==='A')throw Error('This draft was permanently deleted.');};h.edit(h.a,'one');h.b.doc.text='two';h.b.dirty=true;await assert.rejects(h.notes.flush(),/permanently deleted/);assert.deepEqual(written(h),['B']);assert.ok(h.sessions.length);
});
test('the bar stays while the file cannot be written, says why and where the text is, and goes with the first save that works',async()=>{
 const h=await page();h.hooks.autosave=()=>{throw Error(NOT_ALLOWED('A.md'));};h.edit(h.a,'typed');await h.notes.flush();assert.equal(h.bar(),null,'not for a moment');
 await h.pass(5000);assert.equal(h.bar(),'The latest changes are not in the file. NoteMind is not allowed to change "A.md". The changes are kept in a recovered draft.');
 h.edit(h.a,'more');assert.ok(h.bar(),'typing does not take it away');h.c.activateTab(h.b);h.notes.tabShown();assert.equal(h.bar(),null);h.c.activateTab(h.a);h.notes.tabShown();assert.ok(h.bar());assert.equal(h.button('Put Back').hidden,true);assert.equal(h.button('Save As…').hidden,undefined);
 h.hooks.autosave=null;await h.pass(60000);assert.equal(h.bar(),null);assert.equal(h.a.dirty,false,'it was tried again by itself');assert.equal(await h.window(),null);
});
test('a failure that the next try mends shows no bar',async()=>{
 const h=await page();let n=0;h.hooks.autosave=()=>{if(!n++)throw Error('"A.md" is in use by another app.');};h.edit(h.a,'typed');await h.notes.flush();for(let s=0;s<20;s++){await h.pass(500);assert.equal(h.bar(),null);}assert.equal(h.a.dirty,false);
});
test('after a restart the bar is there again as soon as the file cannot be written',async()=>{
 const h=await page();h.c.window.notemind.openPath=async path=>({id:'R',path,text:'kept',assets:{},meta:{},dirty:true,revision:'r'});h.c.window.NoteMindDocument=h.c.NoteMindDocument;
 const tab=h.a;tab.editVersion=0;tab.draftEdit=0;tab.dirty=true;h.hooks.autosave=()=>{throw Error(FULL);};h.hooks.draft=()=>{throw Error(FULL);};await h.notes.flush();await h.pass(5000);
 assert.match(h.bar(),/^The latest changes are not in the file\. The disk is full\. The changes are kept in a recovered draft\.$/,'the recovery copy it came from has the same text');
});
test('closing the window names every file that is behind, why, and where its text is; closing its tab says the same',async()=>{
 const h=await page({count:3});h.hooks.autosave=doc=>{throw Error(doc.id==='A'?HELD('A.md'):doc.id==='B'?NOT_ALLOWED('B.md'):FULL);};h.hooks.draft=doc=>{if(doc.id==='C')throw Error(FULL);};
 h.edit(h.a,'one');for(const tab of [h.b,h.cTab]){tab.doc.text='typed';tab.dirty=true;}
 const said=await h.window(),[title,...lines]=said.split('\n');assert.equal(title,'3 files do not have your latest changes.');assert.equal(lines.length,4);
 assert.match(lines[0],/^• "A\.md": Not saved: "A\.md" cannot keep everything\.[^]*kept in a recovered draft\.$/);assert.match(lines[1],/^• "B\.md": NoteMind is not allowed[^]*kept in a recovered draft\.$/);assert.match(lines[2],/^• "C\.md": The disk is full\. The changes are only in this window\.$/);assert.equal(lines[3],'Closing without saving loses what is only in this window.');
 h.answer=false;for(const [tab,what] of [[h.a,/cannot keep everything[^]*They remain in recovered drafts\.$/],[h.b,/not allowed to change "B\.md"\.\n\nThey remain in recovered drafts\.$/],[h.cTab,/The disk is full\.\n\nThey are only in this window and will be lost\.$/]]){h.asked.length=0;assert.equal(await h.c.closeTab(tab),false);assert.equal(h.asked.length,1);assert.match(h.asked[0],/^Close this Notepad\? Its file does not have your latest changes\. /);assert.match(h.asked[0],what);assert.ok(h.c.tabs.includes(tab));}
 h.answer=true;assert.equal(await h.c.closeTab(h.cTab),true,'who was told can close it');assert.ok(!h.c.tabs.includes(h.cTab));
 h.hooks.autosave=doc=>{if(doc.id==='A')throw Error(HELD('A.md'));};assert.match(await h.window(),/^"A\.md" does not have your latest changes\.\n[^]*\nClosing without saving leaves the file as it is and keeps the changes in NoteMind\.$/);
});
test('more than ten files: ten with the reason, and the names of the rest',async()=>{
 const h=await page({count:1});for(let n=2;n<=13;n++)h.c.tabs.push({id:'T'+n,doc:{id:'T'+n,path:'/fixture/T'+n+'.md',text:'t',assets:{},meta:{}},dirty:true,visual:false});h.hooks.autosave=()=>{throw Error(FULL);};h.edit(h.a,'typed');
 const lines=(await h.window()).split('\n');assert.equal(lines[0],'13 files do not have your latest changes.');assert.equal(lines.filter(line=>/^• "/.test(line)).length,10);assert.equal(lines.at(-2),'• Also "T11.md", "T12.md", "T13.md".');
});
test('a Notepad without a file and without a recovery copy is only in the window: the page and the questions say so',async()=>{
 const h=await page({paths:false,count:1});h.hooks.draft=()=>{throw Error(FULL);};h.a.doc.title='List';h.edit(h.a,'typed');await assert.rejects(h.notes.flush(),/disk is full/);await h.pass(5000);assert.match(h.bar(),/^This Notepad is only in this window\. /);
 assert.match(await h.window(),/^"typed" is not saved anywhere\.\n[^]*\nClosing without saving loses what is only in this window\.$/);h.answer=false;assert.equal(await h.c.closeTab(h.a),false);assert.match(h.asked[0],/It is not saved anywhere\.[^]*will be lost\.$/);h.answer=true;assert.equal(await h.c.closeTab(h.a),true);
 const blank=await page({paths:false,count:1});blank.hooks.draft=()=>{throw Error(FULL);};blank.edit(blank.a,'');await blank.notes.flush().catch(()=>{});assert.equal(await blank.window().then(text=>text&&/not saved anywhere/.test(text)),null,'nothing was written in it');
});
test('a .nm that is read only keeps its changes in NoteMind: the bar and the questions say that, until the file takes them',async()=>{
 const h=await page({md:false});h.hooks.autosave=doc=>({...doc,revision:'new',fileReadOnly:true,recoverySaved:true});h.edit(h.a,'typed');await h.notes.flush();assert.equal(h.a.dirty,false);await h.pass(5000);
 assert.equal(h.bar(),'The latest changes are not in the file. It is read only. The changes are kept in NoteMind.');assert.match(await h.window(),/^"A\.nm" does not have your latest changes\.\n• "A\.nm": It is read only\. The changes are kept in NoteMind\.\nClosing without saving leaves the file as it is and keeps the changes in NoteMind\.$/);
 h.answer=false;assert.equal(await h.c.closeTab(h.a),false);assert.match(h.asked[0],/It is read only\.\n\nThey are kept in NoteMind\.$/);h.hooks.autosave=null;await h.pass(60000);assert.equal(h.bar(),null);assert.equal(await h.window(),null);
});
test('a picture another program deleted: the bar with Put Back for as long as it is gone, and a question at closing, typed in or not',async()=>{
 for(const edited of [false,true]){
  const h=await page();let gone=['pics/a.png','more/a.png','b%20c.png'];const calls=[],put=[];h.a.doc.assets={'pics/a.png':'QQ==','more/a.png':'Qg==','b%20c.png':'Qw=='};h.a.dirty=h.c.dirty=false;h.b.dirty=false;
  h.c.window.notemind.missingLinks=async asked=>{calls.push(asked);return asked.map(item=>item.file==='/fixture/A.md'?gone:[]);};h.c.window.notemind.save=async doc=>{put.push(doc);gone=[];return {back:doc.putBack,failed:[]};};
  if(edited){h.hooks.autosave=doc=>({...doc,revision:'new',missingLinks:gone,recoverySaved:true});h.edit(h.a,'typed');await h.notes.flush();}else h.notes.tabShown();
  await until(()=>h.bar());const all='"pics/a.png", "more/a.png", "b c.png" are no longer on disk';assert.equal(h.bar(),all+'. This tab still has them.');assert.equal(h.button('Put Back').hidden,false);
  if(edited){h.edit(h.a,'again');await h.notes.flush();assert.ok(h.bar(),'the next autosave does not take it away');}
  assert.deepEqual((await h.window()).split('\n'),['Files that "A.md" links to are no longer on disk.','• "A.md": '+all+', and this tab may have the last copy.','Closing without saving can lose what only this window has.']);
  h.answer=false;assert.equal(await h.c.closeTab(h.a),false);assert.equal(h.asked.length,1);assert.ok(h.asked[0].includes(all+', and this tab may have the last copy. Put Back,'));assert.ok(h.c.tabs.includes(h.a));
  assert.equal(await h.button('Put Back').onclick(),true);assert.deepEqual([...put[0].putBack],['pics/a.png','more/a.png','b%20c.png']);assert.deepEqual({...put[0].assets},{'pics/a.png':'QQ==','more/a.png':'Qg==','b%20c.png':'Qw=='});assert.equal(h.bar(),null);
  assert.equal(await h.window(),null);h.asked.length=0;assert.equal(await h.c.closeTab(h.a),true);assert.deepEqual(h.asked,[]);assert.ok(calls.at(-1).length===1&&calls.at(-1)[0].names.length===3);
 }
});
test('pictures that cannot be looked at hold nothing up and change nothing that is known',async()=>{
 const h=await page();h.a.dirty=h.c.dirty=false;h.a.doc.assets={'a.png':'QQ=='};h.a.missing=['a.png'];h.c.window.notemind.missingLinks=async asked=>asked.map(()=>null);h.notes.tabShown();await h.notes.lookForMissing();assert.match(h.bar(),/"a\.png" is no longer/);
 h.a.missing=null;assert.equal(await h.c.closeTab(h.a),true);assert.deepEqual(h.asked,[]);
});
test('Put Back says which file could not be put back, and the bar stays',async()=>{
 const h=await page();h.a.dirty=h.c.dirty=false;h.a.doc.assets={'a.png':'QQ=='};h.c.window.notemind.missingLinks=async asked=>asked.map(()=>['a.png']);h.c.window.notemind.save=async()=>({back:[],failed:[{name:'a.png',reason:'Its folder is read only.'}]});
 h.notes.tabShown();await until(()=>h.bar());assert.equal(await h.button('Put Back').onclick(),false);assert.equal(h.elements.status.textContent,'"a.png" could not be put back: Its folder is read only.');assert.ok(h.bar());
});

test('a file that main asks about in this closing, with Save As…, is not asked about by the page as well; every other one is',async()=>{
 const asked=[],h=await page({count:3}),ASKS={why:'readOnly',offer:'asks'},WRITTEN={why:null,offer:'written'},NONE={why:'readOnly',offer:null},offers={A:ASKS,B:NONE,C:NONE};
 h.a.doc.path='/fixture/A.nm';h.b.doc.path='/fixture/B.nm';const third=h.c.tabs[2];third.doc.path='/fixture/C.nm';h.c.window.notemind.closingOffers=async value=>{asked.push(JSON.parse(JSON.stringify(value)));return [...value.files,...value.clean].map(file=>offers[file.split('/').pop()[0]]||{why:null,offer:null});};
 h.hooks.autosave=doc=>{if(doc.id==='C')throw Error(FULL);return {...doc,revision:'r',recoverySaved:true,fileReadOnly:true};};
 for(const tab of h.c.tabs){tab.dirty=true;tab.doc.text='typed '+tab.id;tab.editVersion=(tab.editVersion||0)+1;}h.c.source.value=h.a.doc.text;h.c.dirty=true;
 const text=await h.window();assert.deepEqual(asked.at(-1),{files:['/fixture/A.nm','/fixture/B.nm'],named:['/fixture/C.nm'],clean:[],tab:false});
 assert.match(text,/^2 files do not have your latest changes\./);assert.doesNotMatch(text,/"A\.nm"/);assert.match(text,/"B\.nm"/);assert.match(text,/"C\.nm"/);
 // Written by that one more try: nothing to ask about it, and its bar goes. All of them asked about by main: the page asks nothing.
 offers.B=WRITTEN;assert.match(await h.window(),/^"C\.nm" does not have your latest changes\./);h.hooks.autosave=doc=>({...doc,revision:'r',recoverySaved:true,fileReadOnly:true});offers.B=offers.C=ASKS;h.b.dirty=true;assert.equal(await h.window(),null);
 // The same for a tab. Without an answer the page asks.
 assert.equal(await h.c.closeTab(h.a),true);assert.deepEqual(h.asked,[]);assert.equal(asked.at(-1).tab,true);
 h.answer=false;offers.B=NONE;assert.equal(await h.c.closeTab(h.b),false);assert.equal(h.asked.length,1);h.c.window.notemind.closingOffers=async()=>{throw Error('busy');};assert.match(await h.window(),/"B\.nm"/);
});

test('a .nm that another program changed: autosave says so, and one that was changed after its autosave is found at closing',async()=>{
 const h=await page({count:3});h.a.doc.path='/fixture/A.nm';h.b.doc.path='/fixture/B.nm';h.c.tabs[2].doc.path='/fixture/C.nm';for(const tab of h.c.tabs)tab.dirty=false;h.c.dirty=false;
 h.hooks.autosave=doc=>({...doc,revision:'r',recoverySaved:true,fileChanged:true});h.edit(h.a,'typed');await h.notes.flush();assert.equal(h.a.dirty,false);assert.equal(h.a.doc.fileChanged,undefined);assert.match(h.elements.status.textContent,/"A\.nm" was changed by another program; changes are kept/);
 await h.pass(9000);assert.equal(h.bar(),'The latest changes are not in the file. Another program changed it. The changes are kept in NoteMind.');
 let clean=null;const none={why:null,offer:null};h.c.window.notemind.closingOffers=async value=>{clean=[...value.clean];return [...value.files,...value.clean].map(file=>/[AB]/.test(file.split('/').pop())?{why:'changed',offer:null}:none);};
 const text=await h.window();assert.deepEqual(clean,['/fixture/B.nm','/fixture/C.nm']);assert.match(text,/^2 files do not have your latest changes\./);assert.match(text,/"A\.nm": Another program changed it\. The changes are kept in NoteMind\./);assert.match(text,/"B\.nm": Another program changed it/);assert.doesNotMatch(text,/"C\.nm"/);
 h.c.activateTab(h.b);h.notes.tabShown();await h.pass(9000);assert.match(h.bar(),/Another program changed it/,'and its bar comes');
});
