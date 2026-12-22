(() => {
 // Shared values owned by an open document are protected; only history-exclusive bytes consume this budget.
 const MAX_BYTES=192*1024*1024,MAX_STATES=100,records=new Set(),byTab=new WeakMap(),info=new WeakMap(),resources=new Map(),entries=new Map(),metaPool=new Map();
 let restoring=false,batching=0,composing=false,inputHint=null,keyHint=null,nativeHint=null,retainedBytes=0,totalBytes=0,assetScans=0,metadataScans=0,metadataClones=0;let typing=null,shownId;const GROUP_MS=1000;const importOwners=new WeakMap(),retainedAssetValues=new Set();let retainedAssetSnapshot=Object.freeze([]),retentionQueued=false;
 const protectedValue=resource=>resource.current>0;
 function charged(resource){return resource.history>0&&!protectedValue(resource);}
 function resource(key,bytes){let value=resources.get(key);if(!value){value={key,bytes,current:0,history:0};resources.set(key,value);}return value;}
 function count(value,kind,delta){const before=charged(value),used=value.current+value.history>0;value[kind]+=delta;const after=charged(value),now=value.current+value.history>0;if(before!==after)retainedBytes+=after?value.bytes:-value.bytes;if(used!==now)totalBytes+=now?value.bytes:-value.bytes;if(!used&&now)resources.set(value.key,value);if(!now)resources.delete(value.key);}
 function blockCount(block,kind,delta){const ownedBefore=block.current+block.history>0,before=block[kind]>0;block[kind]+=delta;if(block.assetSet&&ownedBefore!==(block.current+block.history>0)){if(block.current+block.history>0)retainedAssetValues.add(block.value);else retainedAssetValues.delete(block.value);retainedAssetSnapshot=Object.freeze([...retainedAssetValues]);if(!retentionQueued&&window.NoteMindDocumentSync?.refreshRetained){retentionQueued=true;(typeof queueMicrotask==='function'?queueMicrotask:fn=>setTimeout(fn,0))(()=>{retentionQueued=false;window.NoteMindDocumentSync?.refreshRetained?.();});}}if(before!==(block[kind]>0)){for(const value of block.resources)count(value,kind,block[kind]>0?1:-1);for(const child of block.children||[])blockCount(child,kind,block[kind]>0?1:-1);}if(!block.current&&!block.history&&block.signature!==undefined&&metaPool.get(block.signature)===block)metaPool.delete(block.signature);}
 function assetsBlock(assets,last){
  assetScans++;const keys=Object.keys(assets||{});if(last&&keys.length===Object.keys(last.value).length&&keys.every(name=>assets[name]===last.value[name]))return last;
  const value=Object.freeze(window.NoteMindDocumentSync?.copyAssets?.(assets)||{...assets}),seen=new Set(),block={value,current:0,history:0,resources:[],assetSet:true};block.resources=[resource(block,64+keys.length*32)];for(const name of keys){const data=value[name],isRef=window.NoteMindDocumentSync?.isRef?.(data)||window.NoteMindAssetReferences?.is?.(data),facts=isRef?(window.NoteMindDocumentSync?.info?.(value,name)||window.NoteMindAssetReferences?.describe?.(data)):null,key=isRef?window.NoteMindDocumentSync?.assetIdentity?.(value,name)||window.NoteMindAssetReferences?.identity?.(data)||data:typeof data==='string'&&data.length>=1024*1024&&window.NoteMindDocumentSync?.assetIdentity?window.NoteMindDocumentSync.assetIdentity(value,name):data,bytes=facts?facts.bytes:typeof data==='string'?data.length*2:0;for(const [item,size]of [[name,name.length*2],[key,bytes]])if(size&&!seen.has(item)){seen.add(item);block.resources.push(resource(item,size))}}return block;
 }
 function metadataBlock(meta,last){metadataScans++;const signature=JSON.stringify(meta||{});if(last?.signature===signature||last?.base&&signature===JSON.stringify(last.value))return last;let block=metaPool.get(signature);if(!block){metadataClones++;block={value:structuredClone(meta||{}),signature,current:0,history:0,resources:[]};block.resources=[resource(block,64+signature.length*4)];metaPool.set(signature,block);}return block;}
 const textKey=(text,previous)=>text.length>=1024*1024?(previous&&previous.text===text?info.get(previous).textKey||previous.text:{}):text;
 function capture(tab,textOnly=false){
  const last=tab.textHistory?.last,previous=last&&info.get(last),assets=tab.doc.assets||{},meta=tab.doc.meta||{},view=!textOnly&&window.NoteMindPDFReferences?.historyView(tab),assetBlock=textOnly&&previous?.assetSource.deref()===assets?previous.assets:assetsBlock(view?.assets||assets,previous?.assets),metaBlock=textOnly&&previous?.metaSource.deref()===meta?previous.meta:metadataBlock(view?.meta||meta,previous?.meta),next={text:tab===activeTab?currentText():tab.doc.text,assets:assetBlock.value,meta:metaBlock.value};
  info.set(next,{textKey:textKey(next.text,last),assets:assetBlock,meta:metaBlock,assetSource:new WeakRef(assets),metaSource:new WeakRef(meta)});return next;
 }
 function hold(state,kind,delta){const value=info.get(state);blockCount(value.assets,kind,delta);blockCount(value.meta,kind,delta);count(resource(state,128),kind,delta);count(resource(value.textKey??state.text,state.text.length*2),kind,delta);}
 function last(record,next){const previous=record.history.last,a=previous&&info.get(previous),b=info.get(next);if(!a||a.assets!==b.assets)blockCount(b.assets,'current',1);if(!a||a.meta!==b.meta)blockCount(b.meta,'current',1);count(resource(next,128),'current',1);if(!previous||previous.text!==next.text)count(resource(b.textKey??next.text,next.text.length*2),'current',1);if(a){if(a.assets!==b.assets)blockCount(a.assets,'current',-1);if(a.meta!==b.meta)blockCount(a.meta,'current',-1);count(resource(previous,128),'current',-1);if(previous.text!==next.text)count(resource(a.textKey??previous.text,previous.text.length*2),'current',-1);}record.history.last=next;}

 function remove(record,list,state){const array=record.history[list],at=array.indexOf(state);if(at<0)return;array.splice(at,1);entries.delete(state);hold(state,'history',-1);}
 function clear(record,list){for(const state of [...record.history[list]])remove(record,list,state);}
 function push(record,list,state){record.history[list].push(state);entries.set(state,{record,list});hold(state,'history',1);while(record.history[list].length>MAX_STATES)remove(record,list,record.history[list][0]);}
 function trim(){for(const [state,entry]of entries){if(retainedBytes<=MAX_BYTES)break;remove(entry.record,entry.list,state);}}
 function prune(){const open=new Set(typeof tabs==='undefined'?[]:tabs);for(const record of records){const tab=record.owner.deref();if(tab&&open.has(tab))continue;clear(record,'past');clear(record,'future');if(record.history.last)hold(record.history.last,'current',-1);if(tab){delete tab.textHistory;byTab.delete(tab);}records.delete(record);}trim();}
 function initialize(tab){if(!tab||byTab.has(tab))return;prune();const history={past:[],future:[],last:null},record={owner:new WeakRef(tab),history,revision:tab.editVersion||0};tab.textHistory=history;byTab.set(tab,record);records.add(record);last(record,capture(tab));}
 function reset(tab){initialize(tab);const entry=byTab.get(tab);if(!entry)return;clear(entry,'past');clear(entry,'future');last(entry,capture(tab));entry.revision=tab.editVersion||0;trim();}
 // What one keystroke inserted: a pure insertion of whitespace the view had not yet shown plus `data`, ignoring trailing newlines the first edit
 // may normalise. Returns the run and the range of equivalent end offsets (a run of equal characters), or null for any other change.
 function insertedAt(before,after,data){before=before.replace(/\n+$/,'');after=after.replace(/\n+$/,'');const size=after.length-before.length;if(size<data.length)return null;let p=0;while(p<before.length&&before[p]===after[p])p++;let q=0;while(q<before.length&&before[before.length-1-q]===after[after.length-1-q])q++;const lo=before.length-q,hi=p,run=after.slice(hi,hi+size);if(lo>hi||!run.endsWith(data)||/\S/.test(run.slice(0,-data.length)))return null;return{run,end:run===data?[lo+size,hi+size]:[hi+size,hi+size]};}
 const isTextInput=tab=>!batching&&inputHint?.tab===tab&&inputHint.event.eventPhase===2&&(inputHint.event.currentTarget===source||inputHint.event.currentTarget===rich);
 function record(tab,force=false,{onCapture}={}){
  initialize(tab);if(!tab||batching)return;const textOnly=!force&&isTextInput(tab),hint=textOnly?inputHint:null,data=hint?.collapsed&&hint.event.inputType==='insertText'&&typeof hint.event.data==='string'&&[...hint.event.data].length===1?hint.event.data:null;if(inputHint?.tab===tab)inputHint=null;
  const item=byTab.get(tab),history=item.history,next=capture(tab,textOnly),previous=history.last,a=info.get(previous),b=info.get(next),differs=previous.text!==next.text||a.assets!==b.assets||a.meta!==b.meta;if(typeof onCapture==='function')onCapture(next.text);
  if(!differs){if(data!==null)typing=null;a.assetSource=b.assetSource;a.metaSource=b.metaSource;item.revision=tab.editVersion||0;return;}
  // Plain typing of one character at a time folds into the step it continues: same tab and place, under a second apart, no whitespace.
  const typed=data!==null&&!restoring&&tab===activeTab&&a.assets===b.assets&&a.meta===b.meta,at=typed?insertedAt(previous.text,next.text,data):null,now=Date.now(),group=typing;typing=null;
  if(at&&group&&group.item===item&&group.tab===tab&&group.state===previous&&now-group.time<GROUP_MS&&!/\s/.test(data)&&at.run===data&&at.end[0]-data.length<=group.end[1]&&group.end[0]<=at.end[1]-data.length){last(item,next);typing={...group,state:next,time:now,end:[Math.max(at.end[0],group.end[0]+data.length),Math.min(at.end[1],group.end[1]+data.length)]};item.revision=tab.editVersion||0;trim();return;}
  if(!restoring){push(item,'past',previous);clear(item,'future');}last(item,next);item.revision=tab.editVersion||0;
  // A keystroke the view also reshaped around (a held-back space) still starts a group, ending where the change ends.
  const end=at?at.end:typed&&!/\s/.test(data)?[changeEnd(previous.text.replace(/\n+$/,''),next.text.replace(/\n+$/,''))].flatMap(e=>[e,e]):null;if(end)typing={item,tab,state:next,time:now,end};trim();
 }
 function confirmRevision(tab){if(batching)return;const record=byTab.get(tab);if(record)record.revision=tab.editVersion||0;}
 function captureImport(tab,before){if(before&&(before.document!==tab.doc||before.revision!==(tab.editVersion||0)||before.assets!==tab.doc.assets||before.meta!==tab.doc.meta))throw Object.assign(Error('The Notepad changed before its imported page.'),{code:'PDF_IMPORT_RETRY'});initialize(tab);let entry=byTab.get(tab),previous=entry.history.last,prior=info.get(previous);if(entry.revision!==(tab.editVersion||0)||prior.assetSource.deref()!==tab.doc.assets||prior.metaSource.deref()!==tab.doc.meta){record(tab,true);entry=byTab.get(tab);previous=entry.history.last;prior=info.get(previous);}const token={};importOwners.set(token,{tab,record:entry,previous,prior,document:tab.doc,revision:tab.editVersion||0,assets:tab.doc.assets,meta:tab.doc.meta});return token;}
 function appendedMetadata(owner,change,current){
  const prior=owner.meta;if(!change||change.previous!==prior?.graphicsPanes||change.next!==current?.graphicsPanes||Object.hasOwn(change.previous||{},change.name)||change.next?.[change.name]!==change.value||change.value?.version!==1||Object.keys(change.value).length!==1)return null;
  const keys=Object.keys(prior||{}),nextKeys=Object.keys(current||{});if(nextKeys.length!==keys.length+(Object.hasOwn(prior||{},'graphicsPanes')?0:1)||keys.some(name=>name!=='graphicsPanes'&&current[name]!==prior[name]))return null;
  const oldGraphics=change.previous||{},graphicsKeys=Object.keys(oldGraphics),nextGraphics=change.next;if(Object.keys(nextGraphics).length!==graphicsKeys.length+1||graphicsKeys.some(name=>nextGraphics[name]!==oldGraphics[name]))return null;
  const previous=owner.prior.meta,base=previous.base||previous,baseGraphics=base.value.graphicsPanes||{},graphics={...(previous.value.graphicsPanes||{}),[change.name]:Object.freeze({version:1})},value={...previous.value,graphicsPanes:graphics},block={value,current:0,history:0,base,children:[base],resources:[]};block.resources=[resource(value,64+Object.keys(value).length*16),resource(graphics,64+Object.keys(graphics).length*16)];
  for(const[name,item]of Object.entries(graphics))if(!Object.hasOwn(baseGraphics,name)||baseGraphics[name]!==item){block.resources.push(resource(name,name.length*2),resource(item,64+JSON.stringify(item).length*2));}return block;
 }
 function recordImport(tab,token,{assetsChanged=false,metadataChange}={}){
  const owner=importOwners.get(token);importOwners.delete(token);const current=byTab.get(tab);if(!owner||owner.tab!==tab||owner.document!==tab.doc||current!==owner.record||current.history.last!==owner.previous||(tab.editVersion||0)!==owner.revision+1){record(tab,true);confirmRevision(tab);return false;}
  const assetBlock=!assetsChanged&&tab.doc.assets===owner.assets?owner.prior.assets:assetsBlock(tab.doc.assets,owner.prior.assets),metaBlock=tab.doc.meta===owner.meta?owner.prior.meta:appendedMetadata(owner,metadataChange,tab.doc.meta)||metadataBlock(tab.doc.meta,owner.prior.meta),next={text:tab===activeTab?currentText():tab.doc.text,assets:assetBlock.value,meta:metaBlock.value};info.set(next,{textKey:textKey(next.text,owner.previous),assets:assetBlock,meta:metaBlock,assetSource:new WeakRef(tab.doc.assets),metaSource:new WeakRef(tab.doc.meta)});
  const differs=owner.previous.text!==next.text||owner.prior.assets!==assetBlock||owner.prior.meta!==metaBlock;if(differs){if(!restoring){push(current,'past',owner.previous);clear(current,'future');}last(current,next);}else{owner.prior.assetSource=new WeakRef(tab.doc.assets);owner.prior.metaSource=new WeakRef(tab.doc.meta);}current.revision=tab.editVersion||0;trim();return true;
 }

 // After Undo or Redo the caret goes to the end of the changed run (as most editors do), found by comparing the view's text before and after.
 // Rich text is flattened with block starts, line breaks and atoms (pictures, cards) as characters so structural changes count too.
 const BLOCK=/^(P|H[1-6]|LI|UL|OL|PRE|BLOCKQUOTE|TABLE|THEAD|TBODY|TR|TD|TH|DIV|FIGURE|DETAILS|SUMMARY)$/,ATOM=/^(BR|IMG|INPUT|HR|svg|CANVAS|VIDEO|IFRAME|BUTTON)$/;
 function flatten(root){if(!root||root.nodeType!==1||typeof document.createRange!=='function')return null;let text='';const marks=[],walk=node=>{for(const child of node.childNodes){if(child.nodeType===3){marks.push({at:text.length,node:child});text+=child.nodeValue;}else if(child.nodeType===1&&!child.hasAttribute('data-editor-control')){if(ATOM.test(child.nodeName)||child.getAttribute('contenteditable')==='false'){marks.push({at:text.length,atom:child});text+=child.nodeName==='BR'?'\n':'\ufffc';}else{if(BLOCK.test(child.nodeName)){marks.push({at:text.length,block:child});text+='\n';}walk(child);}}}};walk(root);return{text,marks};}
 function caretText(view){try{return view?flatten(rich)?.text??null:typeof source.setSelectionRange==='function'?source.value:null;}catch{return null;}}
 function scrollPositions(view){const list=[];for(let n=view?rich:source;n&&n.nodeType===1;n=n.parentElement)list.push([n,n.scrollTop,n.scrollLeft]);return list;}
 function changeEnd(before,after){const limit=Math.min(before.length,after.length);let p=0;while(p<limit&&before[p]===after[p])p++;let q=0;while(q<limit-p&&before[before.length-1-q]===after[after.length-1-q])q++;return after.length-q;}
 function pointAt(flat,k){for(const m of flat.marks)if(m.node&&m.at<=k&&k<=m.at+m.node.nodeValue.length)return[m.node,k-m.at];const r=document.createRange();for(const m of flat.marks){if(m.at===k-1&&m.block)return[m.block,0];if(m.at===k-1&&m.atom){r.setStartAfter(m.atom);return[r.startContainer,r.startOffset];}if(m.at===k&&m.atom){r.setStartBefore(m.atom);return[r.startContainer,r.startOffset];}if(m.at===k&&m.block)return[m.block,0];}return[rich,rich.childNodes.length];}
 function reveal(range){const box=[...range.getClientRects()].find(r=>r.height)||(range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement)?.getBoundingClientRect();if(!box)return;for(let n=rich;n&&n.nodeType===1;n=n.parentElement){if(n.scrollHeight<=n.clientHeight+1||!/auto|scroll/.test(getComputedStyle(n).overflowY))continue;const view=n.getBoundingClientRect();if(box.top<view.top)n.scrollTop-=view.top-box.top+24;else if(box.bottom>view.bottom)n.scrollTop+=box.bottom-view.bottom+24;return;}}
 function placeAtChange(view,before,scrolled){if(before===null)return;try{
  if(!view){const at=changeEnd(before,source.value);if(document.activeElement!==source)return;source.setSelectionRange(at,at);return;}
  const flat=flatten(rich),focused=document.activeElement;if(!flat||focused!==rich&&!rich.contains(focused)&&focused!==document.body)return;
  if(focused!==rich&&!rich.contains(focused))rich.focus({preventScroll:true});for(const [n,top,left]of scrolled){n.scrollTop=top;n.scrollLeft=left;}
  const range=document.createRange();range.setStart(...pointAt(flat,changeEnd(before,flat.text)));range.collapse(true);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);reveal(range);
 }catch{}}
 // Draws the page again and puts the caret or selection back where it was. In text that came back different (a newer file, a renamed
 // picture) a place before or after the difference stays at its text.
 function placeOf(flat,node,offset){
  const own=flat.marks.find(m=>m.node===node);if(own)return own.at+offset;
  const point=document.createRange();point.setStart(node,offset);
  for(const m of flat.marks){const n=m.node||m.atom||m.block;if(point.comparePoint(n,0)>=0&&!n.contains(node))return m.at;}
  return flat.text.length;
 }
 function keepCaret(draw){
  const view=typeof visual!=='undefined'&&!!visual,focused=document.activeElement;let before=null,places=null;
  try{
   if(!view){if(!source.hidden)places=[source.selectionStart,source.selectionEnd,source.selectionDirection];before=source.value;}
   else{const s=getSelection(),flat=s.rangeCount&&rich.contains(s.anchorNode)&&rich.contains(s.focusNode)&&(focused===rich||rich.contains(focused)||focused===document.body)?flatten(rich):null;
    if(flat){before=flat.text;places=[placeOf(flat,s.anchorNode,s.anchorOffset),placeOf(flat,s.focusNode,s.focusOffset)];}}
  }catch{places=null;}
  const result=draw();if(!places)return result;
  try{
   const flat=view?flatten(rich):{text:source.value},now=flat.text,limit=Math.min(before.length,now.length);let head=0,tail=0;
   while(head<limit&&before[head]===now[head])head++;while(tail<limit-head&&before[before.length-1-tail]===now[now.length-1-tail])tail++;
   const moved=at=>at<=head?at:at>=before.length-tail?now.length-(before.length-at):Math.min(at,now.length-tail);
   if(!view)source.setSelectionRange(moved(places[0]),moved(places[1]),places[2]);
   else getSelection().setBaseAndExtent(...pointAt(flat,moved(places[0])),...pointAt(flat,moved(places[1])));
  }catch{}
  return result;
 }
 function step(redo=false){
  const tab=activeTab;record(tab);typing=null;const item=byTab.get(tab),history=item.history,from=redo?'future':'past',to=redo?'past':'future',next=history[from].at(-1);if(!next)return;const view=typeof visual!=='undefined'&&!!visual,before=caretText(view),scrolled=scrollPositions(view);
  // Move ownership before trimming, so the current state and the most recent redo remain available.
  push(item,to,history.last);hold(next,'current',1);remove(item,from,next);hold(next,'current',-1);
  const restored={text:next.text,assets:window.NoteMindDocumentSync?.copyAssets?.(next.assets)||{...next.assets},meta:structuredClone(next.meta)};Object.assign(doc,window.NoteMindPDFReferences?.preserveHistory(tab,restored)||restored);refreshEditor();restoring=true;try{markDirty();}finally{restoring=false;}window.NoteMindWriting.decorate();window.NoteMindFind.refresh();placeAtChange(view,before,scrolled);trim();
 }
 function command(redo){if(composing)return;const focused=document.activeElement;if(focused===source||focused===rich||rich.contains(focused)||focused===document.body)step(redo);else document.execCommand(redo?'redo':'undo');}
 window.addEventListener('notemind-command',event=>{if(event.detail==='undoText')command(false);if(event.detail==='redoText')command(true);});
 document.addEventListener('compositionstart',()=>{composing=true;keyHint=nativeHint=null;});document.addEventListener('compositionend',()=>{composing=false;keyHint=nativeHint=null;});
 // Native beforeinput/input pairs survive browser microtask checkpoints. execCommand input alone is never a typing hint.
 document.addEventListener('beforeinput',event=>{const physical=keyHint;keyHint=null;if(event.target!==source&&event.target!==rich&&!rich.contains(event.target)||!event.isTrusted)return;const type=event.inputType||'',key=physical?.event.key,userKey=physical?.tab===activeTab&&!physical.event.defaultPrevented&&((key?.length===1&&type==='insertText'&&event.data===key)||(key==='Enter'&&/^insert(?:Paragraph|LineBreak)$/.test(type))||(['Backspace','Delete'].includes(key)&&/^delete(?:Content|Word|SoftLine)(?:Backward|Forward)$/.test(type)));if(!userKey&&!(composing&&type==='insertCompositionText'))return;const hint=nativeHint={tab:activeTab,event,collapsed:event.target===source?source.selectionStart===source.selectionEnd:typeof getSelection==='function'&&!!getSelection()?.isCollapsed};setTimeout(()=>{if(nativeHint===hint)nativeHint=null;},0);},true);
 document.addEventListener('input',event=>{const native=nativeHint;nativeHint=null;if(!native||native.tab!==activeTab||native.event.defaultPrevented||native.event.target!==event.target||native.event.inputType!==event.inputType||native.event.data!==event.data||!event.isTrusted)return;const hint=inputHint={tab:activeTab,event,collapsed:native.collapsed};setTimeout(()=>{if(inputHint===hint)inputHint=null;},0);},true);
 document.addEventListener('keydown',event=>{const focused=document.activeElement,editable=focused===rich||focused===source||rich.contains(focused);if(editable&&event.isTrusted&&!event.defaultPrevented&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!composing&&!event.isComposing&&event.keyCode!==229&&(event.key.length===1||['Enter','Backspace','Delete'].includes(event.key))){const hint=keyHint={tab:activeTab,event};setTimeout(()=>{if(keyHint===hint)keyHint=null;},0);}if(composing||event.isComposing||event.keyCode===229||event.defaultPrevented||!(event.ctrlKey||event.metaKey))return;if(focused!==rich&&focused!==source&&!rich.contains(focused))return;const key=event.key.toLowerCase();if(key==='z'||key==='y'){event.preventDefault();step(key==='y'||event.shiftKey);}});
 function transaction(run){const target=activeTab;initialize(target);batching++;try{return run();}finally{batching--;if(!batching)record(target,true);}}
 window.addEventListener('notemind-document',event=>{const id=event?.detail?.activeId;if(id!==shownId){shownId=id;typing=null;}prune();});const strip=document.getElementById?.('documentTabs');if(strip&&typeof MutationObserver==='function')new MutationObserver(prune).observe(strip,{childList:true});
 function ownedChanged(tab){initialize(tab);const entry=byTab.get(tab);if(entry){last(entry,capture(tab));entry.revision=tab.editVersion||0;}trim();}
 window.NoteMindHistory={keepCaret,retainedAssetSets:()=>retainedAssetSnapshot,isTextInput,initialize,reset,ownedChanged,record,confirmRevision,captureImport,recordImport,step,transaction,prune,stats:()=>({retainedBytes,protectedBytes:totalBytes-retainedBytes,totalBytes,states:entries.size,tabs:records.size,assetScans,metadataScans,metadataClones,maxBytes:MAX_BYTES})};
 window.NoteMindDocumentSync?.setHistoryAssetProvider?.(()=>retainedAssetSnapshot);
})();
