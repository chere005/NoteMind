(() => {
 // Where each Notepad was scrolled to: the block (or line) at the top of the page and how far into it, so the same words
 // are on top when the tab comes forward again or the app reopens.
 const wrap=rich.parentElement,line=23;
 function anchor(){
  if(!activeTab)return null;
  if(visual){const blocks=[...rich.children],found=blocks.findIndex(el=>el.offsetTop+el.offsetHeight>wrap.scrollTop),at=Math.max(found,0);return {v:1,block:at,offset:Math.round(wrap.scrollTop-(blocks[at]?.offsetTop||0))};}
  return {v:0,line:Math.round(wrap.scrollTop/line)};
 }
 let restoreEpoch=0,userIntent=0;
 for(const type of ['wheel','keydown','pointerdown'])wrap.addEventListener(type,event=>{if(event.isTrusted)userIntent++;},{capture:true,passive:type==='wheel'});
 const savedPlace=value=>{if(!value||value.v!==(visual?1:0))return null;if(value.v){if(!Number.isSafeInteger(value.block)||value.block<0||!Number.isFinite(value.offset??0))return null;return{v:1,block:value.block,offset:value.offset??0};}if(!Number.isSafeInteger(value.line)||value.line<0)return null;return{v:0,line:value.line};};
 const samePlace=(a,b)=>a&&b&&a.v===b.v&&(a.v?a.block===b.block&&a.offset===b.offset:a.line===b.line);
 const position=place=>place.v?(rich.children[place.block]?.offsetTop||0)+place.offset:place.line*line;
 function apply(tab){
  const epoch=++restoreEpoch,place=savedPlace(tab?.scroll);if(!place)return;
  wrap.scrollTop=position(place);const applied=wrap.scrollTop,intent=userIntent;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{if(activeTab!==tab||restoreEpoch!==epoch||userIntent!==intent||wrap.scrollTop!==applied||!samePlace(place,savedPlace(tab.scroll)))return;wrap.scrollTop=position(place);}));
 }
 const original=window.activateTab,visits=[];
 let activationIntent=0,goingBack=false;
 const matches=(entry,tab)=>entry&&tab&&(entry.tabId===tab.id||entry.noteId&&entry.noteId===tab.doc?.id);
 const visitedTab=entry=>tabs.find(tab=>matches(entry,tab));
 const update=()=>window.dispatchEvent?.(new Event('notemind-navigation-history'));
 const discard=entry=>{const index=visits.indexOf(entry);if(index!==-1)visits.splice(index,1);};
 function refreshVisits(){
  for(let index=visits.length-1;index>=0;index--){
   const entry=visits[index],tab=visitedTab(entry);
   if(tab){entry.noteId=tab.doc?.id;entry.saved=!!tab.doc?.path;}
   else if(!entry.saved)visits.splice(index,1);
  }
  update();
 }
 function rememberVisit(tab){
  if(!window.NoteMindNotes?.ready||!tab||tab.placeholder)return;
  const entry={tabId:tab.id,noteId:tab.doc?.id,saved:!!tab.doc?.path,scroll:tab.scroll,visual:tab.visual};
  if(matches(visits.at(-1),tab))visits.pop();
  visits.push(entry);
  if(visits.length>100)visits.shift();
 }
 const available=entry=>!matches(entry,activeTab)&&(entry.saved&&entry.noteId||!!visitedTab(entry));
 const canGoBack=()=>!goingBack&&tabs.includes(activeTab)&&visits.some(available);
 function forget(removed){
  for(let index=visits.length-1;index>=0;index--)if(removed.some(tab=>matches(visits[index],tab)))visits.splice(index,1);
  update();
 }

 const commit=(tab,fromHistory)=>{
  const previous=activeTab;
  if(previous===tab)return true;
  if(previous)previous.scroll=anchor();
  if(!fromHistory)rememberVisit(previous);
  original(tab);
  apply(tab);
  update();
  return true;
 };
 window.activateTab=function(tab,{fromHistory=false}={}){
  const intent=++activationIntent;
  const checked=tab?.externalCheckHandled===true||tab?.externalRevisionChecked===tab?.doc?.revision;
  if(checked){delete tab.externalCheckHandled;delete tab.externalRevisionChecked;}
  if(!checked&&tab!==activeTab&&tab?.doc?.path&&typeof window.notemind?.checkOpenFile==='function'){
   return Promise.resolve().then(()=>window.notemind.checkOpenFile(tab.doc.path,tab.doc.revision,tab.ignoredExternalRevision)).then(async result=>{
    if(intent!==activationIntent||!tabs.includes(tab))return false;
    if(result.action==='reload'){
     if(!await window.NoteMindNotes?.reloadFromDisk?.(tab,tab.doc.path))return false;
    }else if(result.action==='keep')tab.ignoredExternalRevision=result.revision;
    else if(result.revision===tab.doc.revision)tab.ignoredExternalRevision=null;
    if(intent!==activationIntent||!tabs.includes(tab))return false;
    return commit(tab,fromHistory);
   }).catch(error=>{
    if(intent===activationIntent)$('status').textContent='Could not check this file before switching: '+error.message;
    return false;
   });
  }
  return commit(tab,fromHistory);
 };

 async function back(){
  if(!canGoBack())return false;
  goingBack=true;
  const intent=++activationIntent,origin=activeTab;
  const isCurrent=()=>intent===activationIntent&&activeTab===origin;
  update();
  try{
   while(isCurrent()){
    const entry=visits.at(-1);
    if(!entry)return false;
    if(!available(entry)){visits.pop();continue;}
    const tab=visitedTab(entry);
    if(tab){
     if(!await window.activateTab(tab,{fromHistory:true}))return false;
     discard(entry);
     return true;
    }
    const sync=window.NoteMindDocumentSync;
    let next;
    try{
     next=await window.NoteMindNotes.api.resolve(entry.noteId);
     if(next?.__notemindAssetTokens?.transfer)next=await sync.hydrate(next);
    }catch(error){
     if(!isCurrent())return false;
     discard(entry);
     $('status').textContent='Could not reopen the previous Notepad: '+error.message;
     continue;
    }
    if(!isCurrent()||!visits.includes(entry)){sync?.releaseDocument?.(next);return false;}
    if(!next?.path||next.id!==entry.noteId){sync?.releaseDocument?.(next);discard(entry);continue;}
    if(!await addTab(next,{historyView:{...entry,isCurrent}}))return false;
    discard(entry);
    return true;
   }
   return false;
  }catch(error){
   if(activeTab===origin)$('status').textContent='Could not return to the previous Notepad: '+error.message;
   return false;
  }finally{goingBack=false;update();}
 }
 window.addEventListener?.('notemind-document',refreshVisits);
 window.NoteMindNotepadHistory={canGoBack,back,forget};
 let pending;
 wrap.addEventListener('scroll',()=>{clearTimeout(pending);pending=setTimeout(()=>{if(!activeTab)return;activeTab.scroll=anchor();window.NoteMindNotes?.session?.();},500);});

 // The wheel over the tab row walks the tabs.
 let last=0;
 $('documentTabs').addEventListener('wheel',event=>{
  if(tabs.length<2||Math.abs(event.deltaY)<Math.abs(event.deltaX))return;
  event.preventDefault();if(Date.now()-last<140)return;last=Date.now();
  activateTab(tabs[(tabs.indexOf(activeTab)+(event.deltaY>0?1:tabs.length-1))%tabs.length]);
 },{passive:false});
 window.NoteMindScroll={anchor,apply};
})();
