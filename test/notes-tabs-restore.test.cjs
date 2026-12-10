const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture(){const events=new Map(),frames=[],assignments=[],timers=new Set();let scroll=0;const wrap={addEventListener(type,run,options){let list=events.get(type);if(!list)events.set(type,list=[]);list.push({run,options})}};Object.defineProperty(wrap,'scrollTop',{get:()=>scroll,set:value=>{scroll=value;assignments.push(value)}});const tab={id:'a',scroll:{v:1,block:2,offset:7},blocks:[0,100,300].map(offsetTop=>({offsetTop,offsetHeight:80}))},other={id:'b',scroll:{v:1,block:1,offset:3},blocks:[0,90,250].map(offsetTop=>({offsetTop,offsetHeight:70}))},rich={parentElement:wrap,children:tab.blocks},tabsRow={addEventListener(){}};const context={rich,activeTab:tab,visual:true,tabs:[tab,other],Date,$:()=>tabsRow,requestAnimationFrame:fn=>frames.push(fn),setTimeout:fn=>{const timer={fn};timers.add(timer);return timer},clearTimeout:timer=>timers.delete(timer)};context.window=context;context.activateTab=next=>{if(context.activeTab===next)return;context.activeTab=next;rich.children=next.blocks;wrap.scrollTop=0};vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/notes-tabs.js'),'utf8'),context);return{context,tab,other,wrap,rich,assignments,frames,events,apply:()=>context.NoteMindScroll.apply(tab),frame(){for(const run of frames.splice(0))run()},intent(type,trusted=true){for(const entry of events.get(type)||[])entry.run({isTrusted:trusted})}};}
test('initial restore is synchronous and a newer immediate programmatic scroll wins over delayed correction',()=>{const f=fixture();f.apply();assert.equal(f.wrap.scrollTop,307);f.wrap.scrollTop=0;f.frame();f.frame();assert.equal(f.wrap.scrollTop,0);});
for(const type of ['wheel','keydown','pointerdown'])test('trusted early '+type+' intent cancels stale late-layout correction',()=>{const f=fixture();f.apply();f.intent(type);f.tab.blocks[2].offsetTop=450;f.frame();f.frame();assert.equal(f.wrap.scrollTop,307);assert.equal(f.events.get(type)[0].options.capture,true);});
test('ordinary late layout still corrects the same captured anchor when scroll and intent have not changed',()=>{const f=fixture();f.apply();f.tab.blocks[2].offsetTop=450;f.frame();f.frame();assert.equal(f.wrap.scrollTop,457);});
test('synthetic input cannot cancel a real restoration unless it changes the scroll position',()=>{const f=fixture();f.apply();f.intent('wheel',false);f.tab.blocks[2].offsetTop=450;f.frame();f.frame();assert.equal(f.wrap.scrollTop,457);});
test('old animation frames cannot restore an earlier incarnation after switching away and back',()=>{const f=fixture();f.apply();f.context.activateTab(f.other);f.tab.scroll={v:1,block:1,offset:10};f.context.activateTab(f.tab);assert.equal(f.wrap.scrollTop,110);f.assignments.length=0;f.frame();f.frame();assert.deepEqual(f.assignments,[110]);});
test('mutating the captured saved anchor invalidates a pending correction',()=>{const f=fixture();f.apply();f.tab.scroll.offset=20;f.tab.blocks[2].offsetTop=450;f.frame();f.frame();assert.equal(f.wrap.scrollTop,307);});
test('clicking the already active tab does not restore an older debounced scroll location',()=>{const f=fixture();f.wrap.scrollTop=150;f.context.activateTab(f.tab);assert.equal(f.wrap.scrollTop,150);assert.equal(f.frames.length,0);});
test('switching to a saved tab waits for its external-file check before changing the active tab',async()=>{const f=fixture();f.tab.doc={path:'/notes/current.nm',revision:'old'};f.other.doc={path:'/notes/other.nm',revision:'new'};let answer;f.context.notemind={checkOpenFile:(_file,revision)=>{assert.equal(revision,'new');return new Promise(resolve=>answer=resolve);}};const pending=f.context.activateTab(f.other);assert.equal(f.context.activeTab,f.tab);await Promise.resolve();answer({action:'same',revision:'new'});await pending;assert.equal(f.context.activeTab,f.other);});
test('a reload choice refreshes the tab before it becomes active',async()=>{const f=fixture();f.tab.doc={path:'/notes/current.nm',revision:'old'};f.other.doc={path:'/notes/other.nm',revision:'old'};let reloaded=0;f.context.notemind={checkOpenFile:async()=>({action:'reload',revision:'new'})};f.context.NoteMindNotes={reloadFromDisk:async(tab,file)=>{assert.equal(tab,f.other);assert.equal(file,'/notes/other.nm');tab.doc.revision='new';reloaded++;return true;}};await f.context.activateTab(f.other);assert.equal(reloaded,1);assert.equal(f.other.doc.revision,'new');assert.equal(f.context.activeTab,f.other);});
test('keeping the current file version records the external revision and a failed check leaves the active tab alone',async()=>{const f=fixture();f.tab.doc={path:'/notes/current.nm',revision:'old'};f.other.doc={path:'/notes/other.nm',revision:'old'};f.context.notemind={checkOpenFile:async()=>({action:'keep',revision:'new'})};await f.context.activateTab(f.other);assert.equal(f.other.ignoredExternalRevision,'new');assert.equal(f.context.activeTab,f.other);f.context.notemind.checkOpenFile=async()=>{throw Error('offline')};await f.context.activateTab(f.tab);assert.equal(f.context.activeTab,f.other);});
test('a missing-file Save As choice activates the tab then runs Save As; a kept missing file is remembered',async()=>{const f=fixture();f.tab.doc={path:'/notes/current.nm',revision:'old'};f.other.doc={path:'/notes/gone.nm',revision:'old'};const calls=[];f.context.notemind={checkOpenFile:async(_f,_r,ignored)=>{calls.push(ignored);return{action:'saveas',revision:'missing-file'}}};f.context.NoteMindNotes={saveTab:async(tab,saveAs)=>{assert.equal(tab,f.other);assert.equal(saveAs,true);assert.equal(f.context.activeTab,f.other);tab.doc.path='/notes/new.nm';return true;}};await f.context.activateTab(f.other);assert.equal(f.context.activeTab,f.other);assert.equal(f.other.ignoredExternalRevision,null);f.context.notemind.checkOpenFile=async()=>({action:'keep',revision:'missing-file'});f.context.NoteMindNotes={saveTab:async()=>false};await f.context.activateTab(f.tab);f.other.doc.path='/notes/gone.nm';await f.context.activateTab(f.other);assert.equal(f.other.ignoredExternalRevision,'missing-file');});
test('deleted-notepad choices: restored continues, detach turns the tab into a draft, close removes it and stays put',async()=>{for(const action of['restored','detach','close']){const f=fixture();f.tab.doc={path:'/notes/current.nm',revision:'old'};f.other.doc={path:'/notes/gone.nm',revision:'old'};f.other.ignoredExternalRevision='x';const calls=[];f.context.notemind={checkOpenFile:async()=>({action,revision:null})};f.context.NoteMindNotes={detachDeletedTab:async(tab,options)=>{calls.push(options?.close?'close':'detach');}};await f.context.activateTab(f.other);assert.equal(f.context.activeTab,action==='close'?f.tab:f.other);assert.equal(calls.join(),action==='restored'?'':action==='close'?'close':'detach');if(action==='restored')assert.equal(f.other.ignoredExternalRevision,null);}});
test('markdown line anchors use the same synchronous and current-intent ownership',()=>{const f=fixture();f.context.visual=false;f.tab.scroll={v:0,line:10};f.apply();assert.equal(f.wrap.scrollTop,230);f.wrap.scrollTop=23;f.frame();f.frame();assert.equal(f.wrap.scrollTop,23);});
test('invalid saved anchors are ignored rather than producing nonfinite scroll assignments',()=>{const f=fixture();for(const place of [{v:1,block:-1,offset:0},{v:1,block:1,offset:Infinity},{v:0,line:NaN}]){f.tab.scroll=place;f.apply();}assert.equal(f.assignments.length,0);assert.equal(f.frames.length,0);});

test('Back preserves an earlier visit when external checking fails or a tab switch supersedes it',async()=>{
 const f=fixture(),{context,tab,other}=f;
 tab.doc={id:'first',path:'/notes/first.nm',revision:'original'};
 const third={id:'c',blocks:other.blocks};
 context.tabs.push(third);
 context.NoteMindNotes={ready:true};
 const history=context.NoteMindNotepadHistory;
 context.activateTab(other);
 context.notemind={checkOpenFile:async()=>{throw Error('temporarily unavailable');}};
 assert.equal(await history.back(),false);
 assert.equal(context.activeTab,other);
 assert.equal(history.canGoBack(),true);

 let answer;
 context.notemind.checkOpenFile=()=>new Promise(resolve=>answer=resolve);
 const pending=history.back();
 await Promise.resolve();
 assert.equal(history.canGoBack(),false);
 context.activateTab(third);
 answer({action:'same',revision:'original'});
 assert.equal(await pending,false);
 assert.equal(context.activeTab,third);
 assert.equal(await history.back(),true);
 assert.equal(context.activeTab,other);
 context.notemind.checkOpenFile=async()=>({action:'same',revision:'original'});
 assert.equal(await history.back(),true);
 assert.equal(context.activeTab,tab);
 assert.equal(history.canGoBack(),false);
});

test('Back releases a reopened document whose asset load finishes after a newer switch',async()=>{
 const f=fixture(),{context,tab,other}=f;
 tab.doc={id:'first',path:'/notes/first.nm'};
 const third={id:'c',blocks:other.blocks};
 context.tabs.push(third);
 let startLoad,finishLoad,opened=0;
 const loading=new Promise(resolve=>startLoad=resolve);
 const released=[],loaded={id:'first',path:'/notes/renamed.nm'};
 context.NoteMindNotes={ready:true,api:{resolve:async id=>{
  assert.equal(id,'first');
  return {__notemindAssetTokens:{transfer:'pending'}};
 }}};
 context.NoteMindDocumentSync={
  hydrate:()=>new Promise(resolve=>{finishLoad=resolve;startLoad();}),
  releaseDocument:doc=>released.push(doc),
 };
 context.addTab=()=>{opened++;};
 const history=context.NoteMindNotepadHistory;
 context.activateTab(other);
 context.tabs.shift();
 const pending=history.back();
 await loading;
 context.activateTab(third);
 finishLoad(loaded);
 assert.equal(await pending,false);
 assert.equal(opened,0);
 assert.deepEqual(released,[loaded]);
 assert.equal(context.activeTab,third);
 assert.equal(history.canGoBack(),true);
});

test('Forward keeps its visit after a failed file check and a new visit replaces that future',async()=>{
 const f=fixture(),{context,tab,other}=f;
 other.doc={id:'second',path:'/notes/second.nm',revision:'original'};
 const third={id:'c',blocks:other.blocks};
 context.tabs.push(third);
 context.NoteMindNotes={ready:true};
 const history=context.NoteMindNotepadHistory;
 context.activateTab(other);
 assert.equal(history.canGoForward(),false);
 assert.equal(await history.back(),true);
 assert.equal(context.activeTab,tab);
 assert.equal(history.canGoForward(),true);
 context.activateTab(tab);
 assert.equal(history.canGoForward(),true);

 context.notemind={checkOpenFile:async()=>{throw Error('temporarily unavailable');}};
 assert.equal(await history.forward(),false);
 assert.equal(context.activeTab,tab);
 assert.equal(history.canGoForward(),true);
 assert.equal(history.canGoBack(),false);

 let answer;
 context.notemind.checkOpenFile=()=>new Promise(resolve=>answer=resolve);
 const pending=history.forward();
 await Promise.resolve();
 assert.equal(history.canGoForward(),false);
 context.activateTab(third);
 answer({action:'same',revision:'original'});
 assert.equal(await pending,false);
 assert.equal(context.activeTab,third);
 assert.equal(history.canGoForward(),false);

 assert.equal(await history.back(),true);
 assert.equal(context.activeTab,tab);
 assert.equal(await history.forward(),true);
 assert.equal(context.activeTab,third);
 assert.equal(history.canGoForward(),false);
 assert.equal(history.canGoBack(),true);
});
