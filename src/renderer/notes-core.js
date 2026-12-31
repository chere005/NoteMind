(() => {
 const api=window.NoteMindDocumentSync?.api(window.notemind.notes)||window.notemind.notes;
 let ready=false,timer=null,queue=Promise.resolve(),indexTimers=new Map(),indexStates=new WeakMap(),manualIndexes=new WeakMap(),closingDrafts=new Map(),closedDrafts=new WeakMap(),startupRun=null,importTargetDepth=0,sessionHeld=false,recoverWait=500,unavailableTimer=null,unavailableNotice=null,unavailableShown=false,faultTimer=null,faultWait=1500,barTimer=null;
 const {automaticTitleInfo,resolveAutomaticTitleInfo}=window.NoteMindNoteTitle;
 const automaticTitle=text=>automaticTitleInfo(text).title,titleJobs=new WeakMap();
 function cancelTitle(tab){titleJobs.get(tab)?.controller.abort();titleJobs.delete(tab);}
 function updateAutomaticTitle(tab,titleOverride,capturedText){cancelTitle(tab);if(tab.doc.path||tab.doc.manualTitle)return;if(typeof titleOverride==='string'){tab.doc.title=titleOverride;return;}const text=typeof capturedText==='string'?capturedText:tab===activeTab?currentText():tab.doc.text,proof=automaticTitleInfo(text);tab.doc.title=proof.title;if(!proof.deferred)return;const controller=new AbortController(),state={controller,document:tab.doc,revision:tab.editVersion||0,text};titleJobs.set(tab,state);const valid=()=>titleJobs.get(tab)===state&&tabs.includes(tab)&&tab.doc===state.document&&(tab.editVersion||0)===state.revision&&!tab.doc.path&&!tab.doc.manualTitle;state.promise=resolveAutomaticTitleInfo(text,{signal:controller.signal,check(){if(!valid())throw Object.assign(Error('Title calculation cancelled.'),{name:'AbortError'});}}).then(result=>{if(valid()){tab.doc.title=result.title;updateTitle();}}).catch(error=>{if(error.name!=='AbortError'&&valid()){tab.saveError=error.message;if(tab===activeTab)$('status').textContent=error.message;}}).finally(()=>{if(titleJobs.get(tab)===state)titleJobs.delete(tab);});}

 const serial=fn=>{const next=queue.then(fn);queue=next.then(()=>{},()=>{});return next;};
 function adoptDraft(tab,saved,{release=true}={}){try{for(const key of ['id','created','recoveryId','sealed'])if(Object.hasOwn(saved,key))tab.doc[key]=saved[key];}finally{if(release)window.NoteMindDocumentSync?.releaseDocument?.(saved);}}
 function adoptCommitted(tab,error){const receipt=error?.committed;if(!receipt)return false;for(const key of ['id','path','revision','created','recoveryId'])if(Object.hasOwn(receipt,key))tab.doc[key]=receipt[key];tab.dirty=true;if(tab===activeTab)dirty=true;tab.draftStamp=null;tab.saveError=error.message;updateTitle();return true}
 // A protected Notepad has no draft: nothing about it says that one is safe, in the footer or in the question at closing.
 const noDraft=(tab,error)=>tab.doc.sealed?error.message.replace(' Your draft is safe.',''):error.message;
 function snapshot(tab){if(tab===activeTab)rememberCurrent();return {...tab.doc,assets:window.NoteMindDocumentSync?.copyAssets(tab.doc.assets)||{...tab.doc.assets},meta:structuredClone(tab.doc.meta||{}),dirty:tab.dirty,visual:tab.visual};}
 async function reloadFromDisk(tab,file,{}={}){
  if(!tab||!tabs.includes(tab)||!tab.doc.path||notePathKey(tab.doc.path)!==notePathKey(file))return false;
  const document=tab.doc,edit=tab.editVersion||0;
  await serial(async()=>{if(tabs.includes(tab)&&tab.doc===document)await persistDraft(tab,{requireDurable:true});});
  if(!tabs.includes(tab)||tab.doc!==document||(tab.editVersion||0)!==edit)return false;
  // The version that is kept of what is in the tab is without what cannot be read, and would not be written with it.
  const unread=unreadOf(tab),before=tab.dirty?snapshot(tab):null;
  if(unread&&!await goAhead('reload',[tab],'kept in Version History'))return false;
  if(unread)for(const name of await unreadable(tab,unread))delete before.assets[name];
  if(!tabs.includes(tab)||tab.doc!==document||(tab.editVersion||0)!==edit)return false;
  if(before)await api.snapshot(before,'Before reloading newer file');
  let next,clean;
  try{
   next=await window.notemind.openFreshPath(file);
   if(next?.__notemindAssetTokens?.transfer||next?.__notemindAssetTokens?.lazy)next=await window.NoteMindDocumentSync.hydrate(next);
   const fresh=window.NoteMindDocumentSync?.seed(next)||next;delete fresh.externalRevisionChecked;delete fresh.externalRevisionReloaded;delete fresh.externalCheckHandled;
   if(!fresh||fresh.workspace||fresh.preview||typeof fresh.text!=='string'||!fresh.assets)throw Error('The newer file could not be loaded.');
   if(!tabs.includes(tab)||tab.doc!==document||(tab.editVersion||0)!==edit)return false;
   clean=assertDraftDurable(await api.draft({...fresh,dirty:false,visual:tab.visual}));
   // What was typed while the draft was written stays in the tab; its own draft is written again.
   if(!tabs.includes(tab)||tab.doc!==document||(tab.editVersion||0)!==edit){tab.draftStamp=null;return false;}
   tab.doc={...fresh,id:fresh.id||document.id,recoveryId:clean.recoveryId};tab.dirty=false;tab.editVersion=edit+1;tab.placeholder=false;tab.saveError=null;tab.missing=null;inFile(tab);tab.draftStamp=JSON.stringify([tab.editVersion,tab.doc.path,tab.doc.revision,tab.visual]);tab.ignoredExternalRevision=null;
   tab.hadImageAssets=Object.keys(tab.doc.assets||{}).some(name=>NoteMindDocument.mime(name)||/\.pdf$/i.test(name));
   window.NoteMindHistory?.reset?.(tab);
   if(tab===activeTab){doc=tab.doc;dirty=false;redraw();}
   updateTitle();$('status').textContent='Reloaded newer file from disk';
   return true;
  }finally{window.NoteMindDocumentSync?.releaseDocument?.(clean);window.NoteMindDocumentSync?.releaseDocument?.(next);}
 }
 function captureDurable(tab,value=snapshot(tab)){return window.NoteMindPDFReferences?.captureSnapshot(tab,value)||value;}
 async function prepareDurable(tab,value){const prepared=await (window.NoteMindPDFReferences?.prepareSnapshot(tab,value)||value);if(!prepared.path&&!prepared.manualTitle){const proof=automaticTitleInfo(prepared.text);prepared.title=(proof.deferred?await resolveAutomaticTitleInfo(prepared.text):proof).title;}return prepared;}
 function pinDurable(value){const held=window.NoteMindDocumentSync?.capture(value)||value;try{window.NoteMindPDFReferences?.copyCapture(value,held);return held;}catch(error){window.NoteMindDocumentSync?.releaseDocument?.(held);throw error;}}
 function setClosingSaved(job,value){const held=pinDurable(value),previous=job.saved;job.saved=held;window.NoteMindDocumentSync?.releaseDocument?.(previous);}
 async function withDurable(tab,value,consume){const held=pinDurable(value);try{return await consume(await prepareDurable(tab,held));}finally{window.NoteMindDocumentSync?.releaseDocument?.(held);}}
 const draftCurrent=tab=>withDurable(tab,captureDurable(tab),value=>api.draft(value));
 function captureInsertion(){ensureActiveTab();const tab=activeTab;rememberCurrent();window.NoteMindHistory?.initialize(tab);let range=null;if(visual)try{const selected=getSelection();range=selected?.rangeCount&&rich.contains(selected.anchorNode)?selected.getRangeAt(0).cloneRange():carets.get(tab.id)?.cloneRange();}catch{}return {tab,text:tab.doc.text,start:visual?null:sourceToBody(source.selectionStart),end:visual?null:sourceToBody(source.selectionEnd),range};}
 function createImportTarget(value){if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.then==='function'||value.__notemindAssetTokens?.transfer||value.preview||value.workspace||value.path!=null||value.id!=null||value.recoveryId!=null||value.revision!=null||typeof value.text!=='string'||!value.assets||typeof value.assets!=='object'||Array.isArray(value.assets))throw Error('PDF import requires a new in-memory Notepad.');importTargetDepth++;try{addTab(value);return captureInsertion();}finally{importTargetDepth--;}}
 const editable=tab=>{if(tab?.unavailable)throw Error('This Notepad could not be opened yet. '+tab.unavailable.message);return true;};
 function insertionTab(target){const tab=target?.tab;if(!tab||!tabs.includes(tab))throw Error('The original Notepad is no longer open.');editable(tab);if(tab.doc.path&&!/\.(nm|wm|md|markdown)$/i.test(tab.doc.path))throw Error('Save the original Notepad as a .nm or .md file before inserting graphics or attachments.');return tab;}
 function insertionState(target){const tab=target?.tab;if(!tab||!tabs.includes(tab))throw Error('The original Notepad is no longer open.');return {tab,document:tab.doc,revision:tab.editVersion||0,text:tab===activeTab?currentText():tab.doc.text,assets:tab.doc.assets,meta:tab.doc.meta,visual:tab===activeTab?visual:tab.visual};}
 function restoreInsertion(target){const same=currentText()===target.text;if(visual){let range;if(same&&target.range&&rich.contains(target.range.startContainer))range=target.range.cloneRange();else{range=document.createRange();range.selectNodeContents(rich);range.collapse(false);}const reference=range.collapsed?(range.startContainer.nodeType===1?range.startContainer.closest?.('.notemind-footnote-ref'):range.startContainer.parentElement?.closest?.('.notemind-footnote-ref')):null;if(reference&&rich.contains(reference)){range.setStartAfter(reference);range.collapse(true);}carets.set(target.tab.id,range.cloneRange());return range;}const start=same&&target.start!==null?bodyToSource(target.start):source.value.length,end=same&&target.end!==null?bodyToSource(target.end):start;source.setSelectionRange(start,end);return null;}
 function insertTextFor(target,text,{focus=true}={}){const tab=target?.tab;if(!tab||!tabs.includes(tab))throw Error('The original Notepad is no longer open.');editable(tab);if(tab===activeTab){const range=restoreInsertion(target),inserted=insertText(text,{focus,range});target.text=currentText();target.start=target.end=!visual?sourceToBody(source.selectionEnd):null;if(visual)target.range=inserted?.range?.cloneRange()||carets.get(tab.id)?.cloneRange()||null;else target.range=null;}
  else{const same=tab.doc.text===target.text,start=same&&target.start!==null?target.start:tab.doc.text.length,end=same&&target.end!==null?target.end:start;tab.doc.text=tab.doc.text.slice(0,start)+text+tab.doc.text.slice(end);tab.dirty=true;changed(tab);updateTitle();target.text=tab.doc.text;target.start=target.end=start+text.length;target.range=null;}return true;
 }

 function createPageImport(target,{createPageImport:create}={}){
  if(typeof create!=='function')throw Error('PDF import accounting is unavailable.');const tab=target?.tab;if(!tab||!tabs.includes(tab))throw Error('The original Notepad is no longer open.');
  const root=()=>tab===activeTab&&visual?rich:null;let titleProof=null,pendingTitle=null;const titles=new WeakMap();
  return create({target,document,acceptState:after=>{if(pendingTitle)titleProof={...pendingTitle,state:after};pendingTitle=null;},projectDocument:async(value,change,{signal}={})=>{let title=value.title,proof;if(!value.path&&!value.manualTitle){const before=change.before,prior=titleProof?.state,reuse=titleProof?.found&&prior&&prior.document===before.document&&prior.revision===before.revision&&prior.epoch===before.epoch&&prior.text===before.text&&change.start>=titleProof.end&&(change.start>titleProof.end||change.text.startsWith('\n'));proof=reuse?titleProof:automaticTitleInfo(value.text);if(proof.deferred)proof=await resolveAutomaticTitleInfo(value.text,{signal});title=proof.title;}const result={...value,title,dirty:true,visual:tab===activeTab?visual:tab.visual};if(proof)titles.set(result,proof);return result;},serialize:html=>NoteMindDocument.toMarkdown(html),root,range:()=>target.range,readStamp:()=>({document:tab.doc,revision:tab.editVersion||0,path:tab.doc.path,id:tab.doc.id,title:tab.doc.title,created:tab.doc.created,documentRevision:tab.doc.revision,manualTitle:tab.doc.manualTitle,dirty:tab.dirty,assets:tab.doc.assets,meta:tab.doc.meta,active:tab===activeTab,visual:tab===activeTab?visual:tab.visual,text:tab===activeTab&&!visual?source.value:tab.doc.text}),readState:({forceVisual=false}={})=>{const value=insertionState(target);if(forceVisual&&root())value.text=NoteMindDocument.toMarkdown(rich.innerHTML);return value;},publish:(plan,mutate)=>{
   if(!tabs.includes(tab))throw Error('The original Notepad is no longer open.');const history=window.NoteMindHistory,ownership=history?.captureImport?.(tab,plan.before);if(!ownership)history?.initialize(tab);
   for(const node of plan.pageNodes)for(const image of node.querySelectorAll?.('img[data-asset]')||[]){const name=image.getAttribute('data-asset'),holder=document.createElement('div');holder.innerHTML=NoteMindDocument.render('![Image]('+name+')',plan.document.assets,plan.meta,window.NoteMindImagePreviews?.url,window.NoteMindImagePreviews?.size);const rendered=holder.querySelector('img[data-asset]');if(rendered)image.replaceWith(rendered.closest('.graphics-pane')||rendered);}

   for(const[name,data]of Object.entries(plan.add))Object.defineProperty(tab.doc.assets,name,{value:data,enumerable:true,writable:true,configurable:true});window.NoteMindDocumentSync?.copyHints(plan.add,tab.doc.assets);tab.doc.meta=plan.meta;tab.doc.text=plan.document.text;
   if(tab===activeTab){if(visual){if(!mutate())rich.innerHTML=render(plan.document.text);richChanged=false;}else sourceReplaced(plan.start,plan.end,plan.text.length);dirty=true;}
   tab.dirty=true;changed(tab,{history:!ownership,titleOverride:plan.document.title,scheduleSave:false});pendingTitle=titles.get(plan.document)||null;if(ownership)history.recordImport(tab,ownership,{assetsChanged:Object.keys(plan.add).length>0,metadataChange:plan.metadataChange});updateTitle();target.text=tab.doc.text;target.start=target.end=plan.cursor;target.range=null;if(root()&&plan.mutation?.afterPage?.parentNode===rich){const range=document.createRange();range.setStartAfter(plan.mutation.afterPage);range.collapse(true);target.range=range;carets.set(tab.id,range.cloneRange());}
  }});
 }

 // Files and their details go into a note before the text that names them. `attachments` and `graphics` are lists of {name,…}.
 // A file whose name the note has already gets a free one: the names that changed are returned, for the text.
 function addFiles(tab,files={}){
  const sync=window.NoteMindDocumentSync,{assets,attachments,graphics,names}=window.NoteMindAssetName.place(tab.doc,files,(name,next,moved)=>{const chunks=sync?.assetChunks?.(files.assets,name);if(chunks)sync.hint(moved,next,moved[next],chunks);});
  window.NoteMindAssetAdmission?.admit(tab.doc.assets,{add:assets,chunks:(owned,name)=>window.NoteMindDocumentSync?.assetChunks(owned,name)});window.NoteMindHistory?.initialize(tab);for(const[name,data]of Object.entries(assets))Object.defineProperty(tab.doc.assets,name,{value:data,enumerable:true,writable:true,configurable:true});window.NoteMindDocumentSync?.copyHints(assets,tab.doc.assets);tab.doc.meta ||= {};
  for(const item of attachments){tab.doc.meta.attachments ||= {};Object.defineProperty(tab.doc.meta.attachments,item.name,{value:item.info,enumerable:true,writable:true,configurable:true});}
  for(const item of graphics){if(item.pane){tab.doc.meta.graphicsPanes ||= {};Object.defineProperty(tab.doc.meta.graphicsPanes,item.name,{value:item.pane,enumerable:true,writable:true,configurable:true});}const width=item.width&&NoteMindDocument.imageWidth(item.width);if(width)tab.doc.meta.imageWidths={...tab.doc.meta.imageWidths,[item.name]:width};}
  return names;
 }
 const renamed=(text,names)=>names.size?window.NoteMindReferenceRewrite(NoteMindDocument.md,text,Object.fromEntries(names)):text;
 // For a caller that writes the text itself, as a paste into table cells does: `markdown` is returned with the names the files have now.
 const addFilesFor=(target,files)=>renamed(files.markdown||'',addFiles(insertionTab(target),files));
 function insertMarkdownFor(target,text,{assets={},attachment=null,attachments=[],graphic=null,graphics=[],inkOnly=false,docked=undefined,displayWidth=undefined,inline=false,footnoteLabels}={}){const tab=Object.keys(assets).length||attachment||attachments.length||graphic||graphics.length?insertionTab(target):target?.tab;if(!tab||!tabs.includes(tab))throw Error('The original Notepad is no longer open.');editable(tab);const names=addFiles(tab,{assets,attachments:attachment?[attachment,...attachments]:attachments,graphics});text=renamed(text,names);if(graphic)graphic=names.get(graphic)??graphic;if(graphic){tab.doc.meta.graphicsPanes ||= {};Object.defineProperty(tab.doc.meta.graphicsPanes,graphic,{value:{version:1,...(inkOnly?{inkOnly:true}:{}),...(typeof docked==='boolean'?{docked}:{})},enumerable:true,writable:true,configurable:true});}
  if(graphic&&displayWidth!==undefined){const width=NoteMindDocument.imageWidth(displayWidth);if(width)tab.doc.meta.imageWidths={...tab.doc.meta.imageWidths,[graphic]:width};}
  if(tab===activeTab){const insertionRange=restoreInsertion(target);window.NoteMindWriting.insertMarkdown(text,visual?insertionRange:null,inline,footnoteLabels?.length?{footnoteLabels}:{});target.text=currentText();target.start=target.end=!visual?sourceToBody(source.selectionEnd):null;try{target.range=getSelection()?.rangeCount?getSelection().getRangeAt(0).cloneRange():null;}catch{}}
  else{const same=tab.doc.text===target.text,start=same&&target.start!==null?target.start:tab.doc.text.length,end=same&&target.end!==null?target.end:start;tab.doc.text=tab.doc.text.slice(0,start)+text+tab.doc.text.slice(end);tab.dirty=true;changed(tab);updateTitle();target.text=tab.doc.text;target.start=target.end=start+text.length;target.range=null;}
  return true;
 }
 function insertAssetFor(target,name,data,sheet=null,sidecar=null,sidecarChunks=null,imageChunks=null,inkOnly=false,docked=undefined,displayWidth=undefined){const tab=insertionTab(target);if(tab===activeTab){restoreInsertion(target);const inserted=inkOnly||typeof docked==='boolean'||displayWidth!==undefined?insertAsset(name,data,sheet,sidecar,sidecarChunks,imageChunks,inkOnly,docked,displayWidth):imageChunks?insertAsset(name,data,sheet,sidecar,sidecarChunks,imageChunks):sidecarChunks?insertAsset(name,data,sheet,sidecar,sidecarChunks):insertAsset(name,data,sheet,sidecar);if(inserted){target.text=currentText();target.start=target.end=!visual?sourceToBody(source.selectionEnd):null;try{target.range=getSelection()?.rangeCount?getSelection().getRangeAt(0).cloneRange():null;}catch{}}return inserted;}const assets={[name]:data};if(imageChunks)window.NoteMindDocumentSync?.hint(assets,name,data,imageChunks);if(sidecar){assets[name+'.json']=sidecar;window.NoteMindDocumentSync?.hint(assets,name+'.json',sidecar,sidecarChunks)}else if(sheet)assets[name+'.json']=NoteMindGraphics.encodeBase64(sheet);return insertMarkdownFor(target,'\n\n!['+(sheet||sidecar?'Drawing':'Image')+']('+name+')\n\n',{assets,graphic:name,inkOnly,docked,displayWidth});}
 // The list of open tabs is not written while the saved one is being restored or could not be read: it would forget tabs in it. A list
 // that could not be read is asked for again here, and its tabs stay in front of the ones open now until they are restored.
 async function session(){
  const held=sessionHeld;if(held===true)return;
  if(held&&!held.tabs)try{held.tabs=(await window.notemind.notes.recover({compact:true}))?.tabs||[];}catch{return;}
  if(held!==sessionHeld)return;
  const pending=[...closingDrafts.values()].filter(job=>!job.persisted).map(job=>job.tab),kept=[...new Set([...tabs,...pending])],waiting=held?held.tabs.filter(entry=>!kept.some(t=>t.doc.id===entry.id)).map(({recoveryPending,...entry})=>entry):[];
  await api.session({tabs:[...waiting,...kept.filter(t=>!t.placeholder).map(t=>({id:t.doc.id,path:t.doc.path,visual:t.visual,scroll:t===activeTab?window.NoteMindScroll?.anchor():t.scroll}))],active:activeTab?.doc.id});
 }
 const assertDraftDurable=value=>{if(value?.durabilityWarning||value?.durabilityConfirmed===false){window.NoteMindDocumentSync?.releaseDocument?.(value);throw Error(value.durabilityWarning||'The latest recovery draft disk durability could not be confirmed.');}return value;};
 async function persist(tab,saveFile=true,{requireDurable=false}={}){
  if(tab.placeholder||tab.unavailable)return null;   // an unavailable tab holds no more than its recovery copy, perhaps less
  let retryRecovery=false,undrafted=null;const edit=tab.editVersion||0;return withDurable(tab,captureDurable(tab),async snap=>{
  const stamp=JSON.stringify([edit,snap.path,snap.revision,snap.visual]);let kept=snap;
  // Without a recovery copy (NoteMind's own disk is full) the file is written all the same: it may be on another disk.
  if(tab.draftStamp!==stamp)try{kept=assertDraftDurable(await api.draft(snap));drafted(tab,edit,kept);tab.draftStamp=tab.unread?null:stamp;}catch(error){notDrafted(tab,error);if(!diskError(error))throw error;undrafted=error;}
  adoptDraft(tab,kept,{release:kept!==snap});if(!tabs.includes(tab))return;
  if(edit===(tab.editVersion||0))tab.doc.title=kept.title;
  if(saveFile&&(tab.dirty||tab.fault?.working)&&snap.path){try{
   const saved=await api.autosave({...snap,id:kept.id,recoveryId:undrafted?undefined:kept.recoveryId,otherOpenPaths:tabs.filter(t=>t!==tab&&t.doc.path).map(t=>t.doc.path)});try{retryRecovery=!!requireDurable&&(saved.recoverySaved===false||saved.saveWarnings?.some(warning=>/^Recovery:/.test(warning)));
   inFile(tab,saved);for(const key of ['id','path','revision','created','recoveryId'])if(Object.hasOwn(saved,key))tab.doc[key]=saved[key];
   if(edit===(tab.editVersion||0)){const rewritten=saved.text!==snap.text;Object.assign(tab.doc,saved);tab.dirty=false;const closing=closingDrafts.get(tab);if(closing&&closing.editVersion===edit)setClosingSaved(closing,saved);if(tab===activeTab){dirty=false;if(rewritten)redraw();else refreshEditor({contentChanged:false});}}
   else if(!closingDrafts.has(tab))try{const latest=tab.editVersion||0;const next=assertDraftDurable(await draftCurrent(tab));adoptDraft(tab,next);drafted(tab,latest,next);}catch(error){notDrafted(tab,error);if(!diskError(error))throw error;}
   if(edit===(tab.editVersion||0)&&saved.recoverySaved){tab.draftStamp=JSON.stringify([edit,saved.path,saved.revision,snap.visual]);tab.draftEdit=edit;}
   const missing=!!saved.fileMissing,readOnly=!!saved.fileReadOnly,changed=!!saved.fileChanged;for(const key of ['fileMissing','fileReadOnly','fileChanged','missingLinks'])delete tab.doc[key];tab.saveError=saved.saveWarnings?.join('; ')||null;if(tab===activeTab)$('status').textContent=tab.saveError?'Saved · '+tab.saveError:missing?'"'+NoteMindNames.name(tab.doc)+'" is missing on disk; changes kept. Use Save As.':changed?'"'+NoteMindNames.name(tab.doc)+'" was changed by another program; changes are kept but are not in the file. Use Save As.':readOnly?'"'+NoteMindNames.name(tab.doc)+'" is read only; changes are kept but are not in the file. Use Save As.':'Autosaved';
   }finally{window.NoteMindDocumentSync?.releaseDocument?.(saved);}
  }catch(error){const committed=adoptCommitted(tab,error);if(!committed)fault(tab,error);retryRecovery ||=!!requireDurable&&committed;tab.saveError=committed?error.message:noDraft(tab,error);if(tab===activeTab)$('status').textContent=committed?error.message:tab.doc.sealed||undrafted?'Not saved · '+tab.saveError:'Draft recovered locally · '+error.message;}}
  else if(tab===activeTab&&tab.dirty&&!tab.doc.sealed)$('status').textContent=undrafted?'Not saved · '+undrafted.message:unreadOf(tab)?'The words are in the draft':'Draft saved';
  if(retryRecovery&&tabs.includes(tab)){const latestEdit=tab.editVersion||0;await withDurable(tab,captureDurable(tab),async latest=>{let saved;try{saved=assertDraftDurable(await api.draft(latest));}catch(error){notDrafted(tab,error);if(!diskError(error))throw error;undrafted=error;return;}adoptDraft(tab,saved);drafted(tab,latestEdit,saved);tab.draftStamp=!tab.unread&&latestEdit===(tab.editVersion||0)?JSON.stringify([latestEdit,latest.path,latest.revision,latest.visual]):null;});}
  return undrafted;}).finally(()=>{watchFaults();if(tab===activeTab)showHeldBack();});
 }
 // Resolves to the error when only the recovery copy could not be written; it matters unless the file has everything, or an earlier copy does.
 const undraftedOf=(tab,error)=>error&&(tab.doc.path?tab.dirty:!blank(tab))&&!hasDraft(tab)?error:null;
 async function persistDraft(tab,options){const error=undraftedOf(tab,await persist(tab,false,options));if(error)throw error;}
 // The list of open tabs on a full disk: the notes themselves are in their files or drafts, so it stops nothing.
 async function rememberTabs(){try{await session();}catch(error){if(!diskError(error))throw error;$('status').textContent='The list of open Notepads could not be kept: '+error.message;}}
 function reopenClosing(next){for(const job of closingDrafts.values()){const tab=job.tab;if(next.id&&next.id===tab.doc.id||next.path&&tab.doc.path&&notePathKey(next.path)===notePathKey(tab.doc.path)){job.reopened=true;return tab;}}return null;}
 const closeStamp=tab=>JSON.stringify([tab.editVersion||0,tab.visual,tab.doc.id,tab.doc.path,tab.doc.revision,tab.doc.recoveryId]);
 function closeDraft(tab,captured,onFailure,{agreed=false,told=false}={}){
  cancelImageIndex(tab);cancelTitle(tab);
  closedDrafts.delete(tab);
  if(tab.placeholder||tab.unavailable)return Promise.resolve(null);captureDurable(tab,captured);const kept=pinDurable({...captured,assets:window.NoteMindDocumentSync?.copyAssets(captured.assets)||{...captured.assets},meta:structuredClone(captured.meta||{})}),existing=closingDrafts.get(tab);window.NoteMindPDFReferences?.copyCapture(captured,kept);
  if(existing){const previous=existing.captured,previousSaved=existing.saved;Object.assign(existing,{captured:kept,editVersion:tab.editVersion||0,onFailure,agreed,told,reopened:false,saved:null,persisted:false,generation:existing.generation+1});window.NoteMindDocumentSync?.releaseDocument?.(previous);window.NoteMindDocumentSync?.releaseDocument?.(previousSaved);return existing.promise;}
  const job={tab,captured:kept,editVersion:tab.editVersion||0,onFailure,agreed,told,generation:0,persisted:false,promise:null};closingDrafts.set(tab,job);
  job.promise=serial(async()=>{try{
   if(startupRun&&!ready)await startupRun;
   for(;;){const generation=job.generation,reopened=job.reopened&&tabs.includes(tab),latest=reopened?captureDurable(tab):{...(job.saved||job.captured),dirty:tab.dirty};if(!reopened)window.NoteMindPDFReferences?.copyCapture(job.saved||job.captured,latest);for(const key of ['id','path','revision','created','recoveryId'])if(Object.hasOwn(tab.doc,key))latest[key]=tab.doc[key];
    const held=pinDurable(latest);try{const preparedEdit=tab.editVersion||0,prepared=await prepareDurable(tab,held);if(generation!==job.generation)continue;if(!reopened||preparedEdit===(tab.editVersion||0)){tab.doc={...prepared};if(reopened&&tab===activeTab)doc=tab.doc;}let saved=null;
    // No recovery copy can be written: the tab closes when nothing depends on one, or when the person was told what is lost.
    try{saved=assertDraftDurable(await api.draft(prepared));adoptDraft(tab,saved);drafted(tab,preparedEdit,saved);}catch(error){if(!diskError(error)||!job.agreed&&undraftedOf(tab,error))throw error;}
    // The tab comes back, and is asked about (renderer.js closeTab); not one that was opened again meanwhile.
    if(!job.told&&!job.agreed&&!(job.reopened&&tabs.includes(tab))&&unreadOf(tab))throw Object.assign(Error(notKept(tab.unread)),{unread:true});
    if(generation!==job.generation)continue;job.persisted=true;
    await rememberTabs();if(generation===job.generation){if(!tabs.includes(tab)){closedDrafts.set(tab,{document:tab.doc,stamp:closeStamp(tab)});if(tab.doc.path&&/[.](nm|wm)$/i.test(tab.doc.path))void Promise.resolve(window.notemind.documentClosed?.(tab.doc.path)).catch(error=>{$('status').textContent='Could not finish saving '+NoteMindNames.name(tab.doc)+': '+error.message;});}return saved;}job.persisted=false;}finally{window.NoteMindDocumentSync?.releaseDocument?.(held);}
   }
  }catch(error){tab.saveError=error.message;job.onFailure?.(error);throw error;}finally{closingDrafts.delete(tab);window.NoteMindDocumentSync?.releaseDocument?.(job.captured);window.NoteMindDocumentSync?.releaseDocument?.(job.saved);}});
  return job.promise;
 }
 function schedule(delay=700){if(!ready)return;clearTimeout(timer);timer=setTimeout(()=>{timer=null;void flush().catch(error=>$('status').textContent='Could not save draft: '+error.message);},delay);}
 function flushRevision(){const revision=[ready,...tabs.flatMap(tab=>[tab,tab.doc,tab.editVersion||0,tab.visual,tab.dirty])];for(const job of closingDrafts.values())revision.push(job.tab,job.generation,job.editVersion,job.persisted);return revision;}

 async function flush({requireDurable=false}={}){if(startupRun&&!ready)await startupRun;ensureActiveTab();return serial(async()=>{
  let failed=null;   // one tab that cannot be kept does not hold up the others
  for(const tab of [...tabs])try{const error=undraftedOf(tab,await persist(tab,true,{requireDurable}));failed||=error;}catch(error){failed||=error;}
  await rememberTabs();updateTitle();window.notemind.dirty(tabs.some(tab=>tab.dirty),!activeTab.placeholder);if(failed)throw failed;
 });}
 // A protected Notepad's changes are kept in its file and its encrypted working copy, never as a draft. Whether they are there by now.
 async function saveSealed(tab){for(let n=0;n<3&&tabs.includes(tab)&&tab.dirty;n++){await flushTarget({tab});if(tab.saveError)break;}return !tab.dirty;}
 async function flushAll(options){
  let failed=null;try{await flush(options);}catch(error){failed=error;}
  const sealed=tabs.filter(tab=>tab.dirty&&tab.doc.sealed&&tab.doc.path&&!tab.unavailable&&!tab.placeholder);
  for(const tab of sealed)if(!await saveSealed(tab).catch(error=>{tab.saveError=error.message;return false;}))fault(tab,Error(tab.saveError||'It could not be saved.'));
  if(!options?.requireDurable){const lost=sealed.find(tab=>tab.dirty);if(lost)throw Error('The last changes to "'+NoteMindNames.name(lost.doc)+'" are in no file. '+(lost.saveError||''));if(failed)throw failed;return;}   // a scan of camera pages only wants the drafts
  await lookForMissing();
  const question=unsavedQuestion(await toName(tabs));if(question)throw Object.assign(Error(question),{asks:true});
  if(failed)throw failed;
 }
 async function flushTarget(target,{requireDurable=false}={}){
  const tab=target?.tab;if(!tab)throw Error('The original Notepad is no longer open.');if(startupRun&&!ready)await startupRun;let joining=closingDrafts.get(tab);
  for(;;){
   // A close can be queued behind this request. Join its promise only outside
   // the serial callback, otherwise neither owner can reach durable storage.
   if(joining)await joining.promise;
   const next=await serial(async()=>{
    const closing=closingDrafts.get(tab);if(closing)return closing;
    if(!tabs.includes(tab)){const kept=closedDrafts.get(tab);if(kept&&kept.document===tab.doc&&kept.stamp===closeStamp(tab))return null;throw Object.assign(Error('The original Notepad is no longer open.'),{name:'AbortError'});}
    const failed=undraftedOf(tab,await persist(tab,true,{requireDurable}));if(closingDrafts.has(tab))return closingDrafts.get(tab);
    await rememberTabs();if(failed)throw failed;if(closingDrafts.has(tab))return closingDrafts.get(tab);updateTitle();window.notemind.dirty(tabs.some(value=>value.dirty),!!activeTab&&!activeTab.placeholder);return null;
   });
   if(!next)return;joining=next;
  }
 }
 function indexInputs(tab){return [...Object.entries(tab.doc.assets||{}).filter(([name])=>NoteMindDocument.mime(name)&&!name.endsWith('.preview.png')),...Object.entries(tab.doc.meta?.attachments||{}).filter(([,info])=>info?.text).map(([name,info])=>[name,info.text])];}
 const sameIndexInputs=(a,b)=>a.length===b.length&&a.every(([name,data],i)=>name===b[i][0]&&data===b[i][1]);
 function cancelImageIndex(tab){clearTimeout(indexTimers.get(tab));indexTimers.delete(tab);indexStates.get(tab)?.controller?.abort();indexStates.delete(tab);manualIndexes.get(tab)?.controller.abort();manualIndexes.delete(tab);}
 function invalidateImageIndex(tab){const automatic=indexStates.get(tab),manual=manualIndexes.get(tab);if(!automatic?.running&&!manual?.inputs)return;const inputs=indexInputs(tab);if(automatic?.running&&(automatic.id!==tab.doc.id||!sameIndexInputs(automatic.inputs,inputs))){automatic.controller.abort();indexStates.delete(tab);}if(manual?.inputs&&(manual.id!==tab.doc.id||!sameIndexInputs(manual.inputs,inputs))){manual.controller.abort();manualIndexes.delete(tab);}}
 function scheduleImageIndex(tab,{inputsUnchanged=false}={}){if(!inputsUnchanged)invalidateImageIndex(tab);clearTimeout(indexTimers.get(tab));indexTimers.set(tab,setTimeout(()=>{indexTimers.delete(tab);if(!ready||!tabs.includes(tab)||!tab.doc.id||!tab.hadImageAssets)return;const inputs=indexInputs(tab),manual=manualIndexes.get(tab);if(manual&&!manual.controller.signal.aborted&&(!manual.inputs||manual.id===tab.doc.id&&sameIndexInputs(manual.inputs,inputs)))return;const previous=indexStates.get(tab);if(previous&&previous.id===tab.doc.id&&(previous.running||previous.success)&&previous.inputs.length===inputs.length&&inputs.every(([name,data],i)=>name===previous.inputs[i][0]&&data===previous.inputs[i][1]))return;previous?.controller.abort();const controller=new AbortController(),state={id:tab.doc.id,inputs,controller,running:true,success:false};indexStates.set(tab,state);void api.indexImages(tab.doc,{background:true,signal:controller.signal}).then(result=>{if(indexStates.get(tab)!==state||controller.signal.aborted)return;state.success=!result.errors.length;if(tab===activeTab)$('status').textContent=result.errors.length?'Image search: '+result.errors.join('; '):'Image search updated';}).catch(error=>{if(indexStates.get(tab)===state&&!controller.signal.aborted&&tab===activeTab&&!/capacity is busy|Archive work is busy|images are busy|waiting for memory/i.test(error.message||''))$('status').textContent='Image search: '+error.message;}).finally(()=>{state.running=false;});},3500));}
 function changed(tab,{history=true,titleOverride,scheduleSave=true,textOnly=false}={}){sourceCaret(tab);if(tab===activeTab)window.NoteMindFooter?.update();closedDrafts.delete(tab);textOnly=!!textOnly&&!!window.NoteMindHistory?.isTextInput?.(tab);if(!textOnly)tab.hadImageAssets ||= Object.keys(tab.doc.assets||{}).some(n=>NoteMindDocument.mime(n)||/\.pdf$/i.test(n));tab.placeholder=false;let capturedText;if(history)window.NoteMindHistory?.record(tab,false,{onCapture:text=>{capturedText=text;}});tab.saveError=null;tab.editVersion=(tab.editVersion||0)+1;if(history)window.NoteMindHistory?.confirmRevision?.(tab);updateAutomaticTitle(tab,titleOverride,capturedText);if(scheduleSave)schedule();scheduleImageIndex(tab,{inputsUnchanged:textOnly});}
 async function saveActive(saveAs=false){if(startupRun&&!ready)await startupRun;ensureActiveTab();return saveTab(activeTab,saveAs);}
 function resolveReplacedTabs(tab,file){const kept=[],others=tabs.filter(t=>t!==tab&&t.doc.path&&notePathKey(t.doc.path)===notePathKey(file));if(!others.length)return kept;const closing=[];for(const other of others){if(!other.dirty||confirm('Another tab has unsaved edits to “'+NoteMindNames.pathName(file)+'”, which you just replaced. Discard those edits and close that tab? Cancel keeps them as a separate unsaved Notepad'+(other.doc.sealed?' without a password':'')+'.'))closing.push(other);else{other.doc={...other.doc,id:crypto.randomUUID(),path:null,revision:undefined,sealed:false};delete other.doc.recoveryId;other.dirty=true;other.draftStamp=null;other.editVersion=(other.editVersion||0)+1;if(other===activeTab)doc=other.doc;kept.push(other);}}if(closing.length)removeTrashedTabs(closing);return kept;}
 async function saveTab(tab,saveAs=false,into=null){if(!tabs.includes(tab))return false;
  if(tab.unavailable&&!await reopenUnavailable(tab)){if(!tabs.includes(tab))return false;if(!saveAs||tab.unavailable?.unread)editable(tab);}   // Save As keeps the text that is shown
  clearTimeout(timer);try{return await serial(async()=>{
  await persist(tab,false);const edit=tab.editVersion||0;return withDurable(tab,captureDurable(tab),async snap=>{
  let saved;try{saved=await (window.NoteMindDocumentSync?.save||window.notemind.save)({...snap,...(tab.draftError&&!hasDraft(tab)?{recoveryId:undefined}:{}),...(into?{saveInto:into}:{}),otherOpenPaths:tabs.filter(t=>t!==tab&&t.doc.path).map(t=>t.doc.path)},saveAs)}catch(error){if(!adoptCommitted(tab,error)&&(heldBack(error)||!saveAs&&tab.dirty&&tab.doc.path)){fault(tab,error);watchFaults();if(tab===activeTab)showHeldBack();}throw error}if(!saved){if(tab===activeTab&&tab.dirty&&tab.doc.sealed)$('status').textContent='Not saved';return false;}try{
  inFile(tab,saved);for(const key of ['id','path','revision','created','recoveryId'])if(Object.hasOwn(saved,key))tab.doc[key]=saved[key];
  // The page stays as it is, with the caret in it, unless saving changed the text or the kind of file.
  if(edit===(tab.editVersion||0)){const changed=saved.text!==snap.text||saved.path!==snap.path||!!tab.unavailable;Object.assign(tab.doc,saved);tab.dirty=false;const closing=closingDrafts.get(tab);if(closing&&closing.editVersion===edit)setClosingSaved(closing,saved);if(tab===activeTab){dirty=false;doc=tab.doc;if(changed)redraw();else refreshEditor({contentChanged:false});}}
  delete tab.doc.missingLinks;if(tab.unavailable&&!saved.unloadedAssets){tab.unavailable=null;delete tab.doc.unloadedAssets;showUnavailable();}
  if(!snap.path)window.NoteMindLibrary?.forgetDraft?.(snap.id);
  if(saveAs)for(const other of resolveReplacedTabs(tab,saved.path))await persistDraft(other).catch(error=>{other.saveError=error.message;});   // a Notepad of its own from now on, and the library has it at once
  tab.placeholder=false;if(edit!==(tab.editVersion||0)||!saved.recoverySaved)try{const latest=tab.editVersion||0,next=await draftCurrent(tab);adoptDraft(tab,next);drafted(tab,latest,next);}catch(error){notDrafted(tab,error);if(!diskError(error))throw error;}else{tab.draftStamp=JSON.stringify([edit,saved.path,saved.revision,snap.visual]);tab.draftEdit=edit;}
  await rememberTabs();watchFaults();
  if(tab.unavailable)await reopenUnavailable(tab);   // saved over its own file, where its pictures still are: they are shown again
  if(tab===activeTab)showHeldBack();updateTitle();window.dispatchEvent(new CustomEvent('notemind-keep-file',{detail:saved.path}));tab.saveError=saved.saveWarnings?.join('; ')||null;$('status').textContent=tab.saveError?'Saved · '+tab.saveError:'Saved';return true;
  }finally{window.NoteMindDocumentSync?.releaseDocument?.(saved);}
  });
 });}catch(error){
  if(saveAs||!tabs.includes(tab)||!tab.doc.path||!/file changed outside this window/i.test(error?.message||''))throw error;
  let change;
  try{
   change=await window.notemind.checkOpenFile(tab.doc.path,tab.doc.revision,tab.ignoredExternalRevision);
   if(change.action==='reload')await reloadFromDisk(tab,tab.doc.path);
   else if(change.action==='keep'){tab.ignoredExternalRevision=change.revision;if(tab===activeTab)$('status').textContent=(tab.doc.sealed?'Not saved.':'Your draft is safe.')+' Use Save As to keep both versions.';}
   else if(change.action==='detach'||change.action==='close')await serial(()=>detachDeletedTab(tab,{close:change.action==='close'}));
   else if(change.action!=='saveas'&&tab===activeTab)$('status').textContent='The file now matches this version. Save again to write it.';
  }catch(checkError){if(tab===activeTab)$('status').textContent=(tab.doc.sealed?'Not saved. The':'Your draft is safe, but the')+' file could not be checked: '+checkError.message;}
  // The file is gone and the user chose Save As there.
  if(change?.action!=='saveas'||!tabs.includes(tab))return false;
  tab.ignoredExternalRevision=change.revision;const saved=await saveTab(tab,true);if(saved)tab.ignoredExternalRevision=null;return saved;
 }}
 function redraw(){const draw=()=>{refreshEditor();decorate();};if(window.NoteMindHistory?.keepCaret)window.NoteMindHistory.keepCaret(draw);else draw();}
 function decorate(){window.NoteMindWriting?.decorate();window.NoteMindFind?.refresh();}
 function changedView(){window.NoteMindFooter?.update();decorate();window.NoteMindHistory?.initialize(activeTab);if(!importTargetDepth)schedule(400);}
 function ensureActiveTab(){if(activeTab&&tabs.includes(activeTab))return;const chosen=tabs.find(tab=>tab?.doc&&typeof tab.doc.text==='string');if(chosen){activeTab=null;activateTab(chosen);}else{tabs=[];activeTab=null;addTab({path:null,text:'',assets:{}});}}
 function startup(old){if(startupRun)return startupRun;startupRun=restore(old);return startupRun;}
 // ----- a Notepad whose file or recovery copy cannot be read right now -----
 const passing=error=>/in use by another app|not allowed to change|(?:is|are) busy|changed while|could not be read or written|\b(?:EBUSY|EPERM|EACCES)\b/i.test(error?.message||'');
 const asksPassword=error=>/password protected| is locked\.$/.test(error?.message||'');
 const reason=({id,path},error)=>String(error.message).replace('"'+id+'.wm"',path?'The recovery copy of "'+NoteMindNames.pathName(path)+'"':'The recovery copy of an unsaved Notepad');
 // A recovery copy of a clean Notepad has no pictures and may be older than its file, so it never stands in for the file as an ordinary
 // tab: the tab stays, read only, and opens by itself when the file can be read. Unsaved changes are whole in their copy and stay editable.
 function withoutFile(entry,draft,error){
  const next=draft||{id:entry.id,path:entry.path||null,text:'',assets:{}};
  if(draft?.dirty&&!draft.unloadedAssets?.length)draft.externalCheckHandled=true;else next.unavailable={message:reason(entry,error),unread:!draft,sealed:!!entry.sealed||asksPassword(error)};
  return next;
 }
 function showUnavailable(){
  const held=activeTab?.unavailable,on=!!held;if(!on&&!unavailableShown)return;
  if(!unavailableNotice){
   const box=unavailableNotice=document.createElement('div'),text=document.createElement('span'),buttons=[['Try Again','Try to open the file again',async tab=>{if(!await reopenUnavailable(tab)&&tab.unavailable)$('status').textContent=tab.unavailable.message;}],['Save As…','Save the text shown here as a new file',tab=>saveTab(tab,true)]].map(([label,title,run])=>{const button=document.createElement('button');button.type='button';button.textContent=label;button.title=title;button.onclick=()=>action(()=>run(activeTab),{asked:true});return button;});
   box.id='unavailableNotice';box.setAttribute('role','status');Object.assign(box.style,{display:'flex',alignItems:'center',gap:'8px',padding:'8px 12px',background:'var(--wm-chrome)',color:'var(--wm-text)',borderBottom:'1px solid var(--wm-rule)',font:'13px/1.4 system-ui,-apple-system,sans-serif'});text.style.flex='1';
   box.append(text,...buttons);rich.parentElement.before(box);
  }
  if(on){unavailableNotice.firstChild.textContent=held.sealed?held.message:'This Notepad could not be opened. '+held.message+(held.unread?'':' Its last text is shown here, read only.')+' It opens by itself when it can be read.';unavailableNotice.children[1].textContent=held.sealed?'Open…':'Try Again';unavailableNotice.lastChild.hidden=held.unread;}
  if(on===unavailableShown)return;unavailableShown=on;unavailableNotice.style.display=on?'flex':'none';
  for(const element of [rich,source,$('toolbar')])element.inert=on;
  source.readOnly=on;rich.contentEditable=on?'false':'true';
 }
 // ----- what of a tab is not in its file -----
 // The one place that decides and words it: the bar over the page, closing a tab, the window, Quit and the restart for an update all ask `unsaved`.
 // tab.fault {reason, since, held, working}: the file could not be written. `held`: it cannot hold what is in the tab (keep-check.cjs); `working`: a .nm
 // whose text got as far as NoteMind's working copy. tab.draftError {reason, since}: no recovery copy or history could be written; tab.draftEdit: the edit
 // that has a recovery copy. tab.unread {names, why, since}: that copy has the words, and not these pictures, whose files cannot be read just now (`names`
 // is empty when they are in the note's own file); it is written again until it has them. tab.missing: what the text links to, the tab holds, and another program deleted.
 const heldBack=error=>/Not saved: "[^]* cannot keep everything\.[^]*/.exec(error?.message||'')?.[0]||null;
 const diskError=error=>/disk is (?:full|read only)|no space left|not enough free disk space|not allowed to change|in use by another app|could not be read or written|\b(?:ENOSPC|EDQUOT|EROFS|EACCES|EPERM|EBUSY|EIO|ENXIO|ENODEV)\b/i.test(error?.message||'');
 const plainReason=text=>String(text).replace(/^Not saved: (?!"[^]* cannot keep everything)/,'').replace(/ (?:Your draft is safe|Your changes are kept in NoteMind but are not in the file)\./g,'').replace(' Use Save As to save them as another file.','');
 const blank=tab=>!tab.doc.text?.trim()&&!Object.keys(tab.doc.assets||{}).length;
 const hasDraft=tab=>!tab.doc.sealed&&tab.draftEdit===(tab.editVersion||0);
 // A recovery copy that failed half way may already have a number of its own: the save is then sent without one, or main would take the copy for a newer one.
 function drafted(tab,edit,saved=null){tab.draftEdit=edit;tab.draftError=null;tab.unread=saved?.notRead?{...saved.notRead,since:tab.unread?.since||Date.now()}:null;}
 const unreadOf=tab=>tab.unread?.names.length&&(!tab.draftError||hasDraft(tab))&&!tab.placeholder&&!tab.unavailable&&(tab.doc.path?tab.dirty:!blank(tab))?tab.unread:null;
 const notKept=({names,why})=>linkNames(names)+' could not be read just now and '+(names.length>1?'are':'is')+' not in the recovered draft. '+why;
 // What is in these tabs goes away from here: asked once, with Cancel as the default (notes-ipc.cjs). `where` their words stay.
 const goAhead=(action,among,where)=>api.goAhead(action,capped(among.map(tab=>{const {names,why}=unreadOf(tab);return 'The words of “'+NoteMindNames.name(tab.doc)+'” are '+where+'. '+linkNames(names)+' could not be read just now and '+(names.length>1?'are':'is')+' not in it. '+why;}),andMore).join('\n\n'));
 // The assets of a tab that go by the names in tab.unread, and really cannot be read: another folder can have a file of the same name.
 async function unreadable(tab,{names}){
  const found=[];for(const name of Object.keys(tab.doc.assets||{}))if(names.includes(name.split('/').pop()))try{await window.NoteMindDocumentSync.withAssetBytes(tab.doc.assets,name,{},()=>null);}catch{found.push(name);}
  return found;
 }
 // For a Notepad that is in no tab.
 const wholeDraft=saved=>{if(saved?.notRead?.names.length)throw Error(notKept(saved.notRead));return saved;};
 function notDrafted(tab,error){tab.draftError={reason:error.message.replace(/^The disk is (full|read only)\.$/,"The disk with NoteMind's own data is $1."),since:tab.draftError?.since||Date.now()};}
 function fault(tab,error){const held=heldBack(error);tab.heldBack=held;tab.fault={reason:held||plainReason(noDraft(tab,error)),since:tab.fault?.since||Date.now(),held:!!held,working:!!tab.fault?.working&&!tab.dirty};}
 // The file has the text of the tab, or for a .nm that cannot be written its working copy has.
 function inFile(tab,saved=null){
  const since=tab.fault?.since||Date.now(),kept=saved?.saveWarnings?.map(text=>/^(?:History|Recovery): ([^]*)/.exec(text)?.[1]).find(Boolean);tab.fault=tab.heldBack=tab.unread=null;if(!saved)return;
  tab.draftError=kept?{reason:kept,since:tab.draftError?.since||Date.now()}:null;tab.missing=saved.missingLinks?.length?[...saved.missingLinks]:null;
  const why=saved.fileMissing?'missing':saved.fileChanged?'changed':saved.fileReadOnly?'readOnly':null;if(why)stuck(tab,why,since);
 }
 // Its working copy has the text, and the file does not get it (nm-session.cjs behind).
 function stuck(tab,why,since=tab.fault?.since||Date.now()){tab.fault={reason:{missing:'It is missing on disk.',changed:'Another program changed it.',readOnly:'It is read only.'}[why],since,held:false,working:true};}
 // {path, why, kept: 'draft' | 'working' | null, missing, unread} of a tab that closing would leave behind its file, else null.
 function unsaved(tab){
  if(!tab?.doc||tab.placeholder||tab.unavailable)return null;
  const missing=tab.missing?.length?tab.missing:null,unread=unreadOf(tab);let why=null,kept=null;
  if(tab.doc.path&&tab.fault&&(tab.dirty||tab.fault.working)){why=tab.fault.reason;kept=!tab.dirty?'working':hasDraft(tab)||!tab.doc.sealed&&!tab.draftError?'draft':null;}
  else if(!tab.doc.path&&tab.draftError&&!hasDraft(tab)&&!blank(tab))why=tab.draftError.reason;
  return why||missing||unread?{tab,path:tab.doc.path,why,kept,missing,unread}:null;
 }
 const capped=(lines,more)=>lines.length>10?[...lines.slice(0,10),more(lines.length-10)]:lines;
 const andMore=n=>'and '+n+' more';
 // Files by name, by the whole link where two have the same name.
 function linkNames(links){
  const plain=links.map(link=>{try{return decodeURIComponent(link);}catch{return link;}}),short=plain.map(link=>link.split('/').pop());
  return capped(short.map((name,at)=>'"'+(short.indexOf(name)===short.lastIndexOf(name)?name:plain[at])+'"'),andMore).join(', ');
 }
 const gone=links=>linkNames(links)+(links.length>1?' are':' is')+' no longer on disk';
 const whereKept=item=>item.kept==='draft'?'The changes are kept in a recovered draft.':item.kept==='working'?'The changes are kept in NoteMind.':'The changes are only in this window.';
 // What closing the window, quitting and restarting for an update ask: the first line is the title of the box (main.cjs sheetSaveFailed).
 function unsavedQuestion(items){
  if(!items.length)return null;
  const quoted=item=>'"'+NoteMindNames.name(item.tab.doc)+'"',behind=items.filter(item=>item.why),files=behind.filter(item=>item.path),holding=items.filter(item=>item.missing),short=items.filter(item=>item.unread),lost=behind.some(item=>!item.kept);
  const title=files.length&&files.length===behind.length?files.length>1?files.length+' files do not have your latest changes.':quoted(files[0])+' does not have your latest changes.'
   :behind.length?behind.length>1?behind.length+' Notepads are not saved.':quoted(behind[0])+' is not saved anywhere.'
   :!holding.length?short.length>1?'Pictures or files in '+short.length+' Notepads could not be read.':'Something in '+quoted(short[0])+' could not be read.'
   :holding.length>1?'Files that '+holding.length+' Markdown files link to are no longer on disk.':(holding[0].missing.length>1?'Files':'A file')+' that '+quoted(holding[0])+' links to '+(holding[0].missing.length>1?'are':'is')+' no longer on disk.';
  const lines=items.map(item=>'• '+quoted(item)+': '+[item.why&&item.why+' '+(item.path?whereKept(item):'It is only in this window.'),item.unread&&(item.why?'':'The words are kept. ')+notKept(item.unread),item.missing&&gone(item.missing)+', and this tab may have the last copy.'].filter(Boolean).join(' '));
  return title+'\n'+capped(lines,()=>'• Also '+items.slice(10).map(quoted).join(', ')+'.').join('\n')+'\nClosing without saving '+(lost?'loses what is only in this window.':holding.length?'can lose what only this window has.':short.length?'keeps the words in NoteMind, but not what could not be read.':'leaves '+(files.length>1?'the files':'the file')+' as '+(files.length>1?'they are':'it is')+' and keeps the changes in NoteMind.');
 }
 // What is unsaved of `among`, without the files that main asks about in this closing, with Save As… (nm-recovery.cjs): one question for each file.
 // A .nm that seems to be saved may be behind too: its file was changed, deleted or locked after the last autosave.
 async function toName(among,{tab:closing=false}={}){
  const behind=among.map(unsaved).filter(item=>item?.why&&item.path),working=behind.filter(item=>item.kept==='working'&&!item.missing).map(item=>item.tab),named=behind.map(item=>item.tab).filter(tab=>!working.includes(tab));
  const clean=closing?[]:among.filter(tab=>/[.](?:nm|wm)$/i.test(tab.doc?.path||'')&&!tab.dirty&&!tab.placeholder&&!tab.unavailable&&!behind.some(item=>item.tab===tab)),asked=[],paths=list=>list.map(tab=>tab.doc.path);
  if((behind.length||clean.length)&&typeof window.notemind.closingOffers==='function'){
   const answers=await window.notemind.closingOffers({files:paths(working),named:paths(named),clean:paths(clean),tab:closing}).catch(()=>[]);
   for(const [at,tab] of [...working,...clean].entries()){
    const {why,offer}=answers[at]||{};if(tab.dirty)continue;
    if(offer==='written')inFile(tab);else{if(why)stuck(tab,why);if(offer==='asks')asked.push(tab);}
   }
   if(working.length||answers.some(answer=>answer.why)){watchFaults();showHeldBack();}
  }
  return among.map(tab=>asked.includes(tab)&&!tab.dirty?null:unsaved(tab)).filter(Boolean);
 }
 // What closing a tab asks: null when nothing is, else {text, agreed, told}. `agreed`: the person was told that what is typed is kept nowhere; `told`: that
 // the draft is without what could not be read.
 function closeQuestion(tab){
  const item=unsaved(tab);if(!item)return tab.dirty?{text:'Close this Notepad? Its changes remain in recovered drafts.',agreed:false}:null;
  const parts=[item.why?item.path?'Its file does not have your latest changes. '+item.why:'It is not saved anywhere. '+item.why:tab.dirty?'Its changes remain in recovered drafts.':'',
   item.why&&(item.kept==='draft'?'They remain in recovered drafts.':item.kept==='working'?'They are kept in NoteMind.':(item.path?'They are':'It is')+' only in this window and will be lost.'),
   item.unread&&notKept(item.unread),
   item.missing&&gone(item.missing)+', and this tab may have the last copy. Put Back, above the page, writes '+(item.missing.length>1?'them to their':'it to its')+' place.'].filter(Boolean);
  return {text:'Close this Notepad? '+parts.join('\n\n'),agreed:!!item.why&&!item.kept,told:!!item.unread};
 }
 // What failed for a moment is tried again by itself; the bar comes when the first tries did not help.
 const FAULT_GRACE=4000;
 function watchFaults(){
  if(!tabs.some(tab=>tab.fault&&!tab.fault.held&&(tab.dirty||tab.fault.working)||!tab.placeholder&&!tab.unavailable&&(tab.draftError&&!hasDraft(tab)&&(tab.doc.path||!blank(tab))||tab.unread&&(tab.doc.path?tab.dirty:!blank(tab))))){clearTimeout(faultTimer);faultTimer=null;faultWait=1500;return;}
  faultTimer||=setTimeout(()=>{faultTimer=null;faultWait=Math.min(60000,faultWait*2);void flush().catch(()=>watchFaults());},faultWait);   // each tab says what is wrong with it
 }
 function barText(tab){
  const item=unsaved(tab),since=tab?.fault?.since||tab?.draftError?.since||tab?.unread?.since||0;if(!item&&(!tab?.draftError||tab.placeholder||tab.unavailable||!tab.doc.path))return null;
  if((item?.why||item?.unread||!item)&&!tab.fault?.held){const left=since+FAULT_GRACE-Date.now();if(left>0&&!item?.missing){clearTimeout(barTimer);barTimer=setTimeout(showHeldBack,left+50);return null;}}
  if(!item)return 'NoteMind cannot keep '+(tab.dirty&&!hasDraft(tab)?'a recovery copy':'a recovery copy or history')+' of this Notepad. '+tab.draftError.reason+(tab.doc.path&&!tab.dirty?' The file has everything.':'');
  return [item.why&&(item.path?'The latest changes are not in the file. '+item.why+' '+whereKept(item):'This Notepad is only in this window. '+item.why),item.unread&&(item.why?'':'The words are kept. ')+notKept(item.unread),item.missing&&gone(item.missing)+'. This tab still has '+(item.missing.length>1?'them.':'it.')].filter(Boolean).join(' ');
 }
 let heldBackNotice=null;
 function showHeldBack(){
  const text=barText(activeTab);if(!text){if(heldBackNotice)heldBackNotice.style.display='none';return;}
  if(!heldBackNotice){
   const box=heldBackNotice=document.createElement('div'),label=document.createElement('span'),buttons=[['Save As…','Save everything in this tab as a new file',()=>saveTab(activeTab,true)],['Put Back','Write the missing files to their place again',()=>putBack(activeTab)]].map(([name,title,run])=>{const button=document.createElement('button');button.type='button';button.textContent=name;button.title=title;button.onclick=()=>action(run,{asked:true});return button;});
   box.id='heldBackNotice';box.setAttribute('role','status');Object.assign(box.style,{alignItems:'center',gap:'8px',padding:'8px 12px',background:'var(--wm-chrome)',color:'var(--wm-text)',borderBottom:'1px solid var(--wm-rule)',font:'13px/1.4 system-ui,-apple-system,sans-serif'});label.style.flex='1';
   box.append(label,...buttons);rich.parentElement.before(box);
  }
  heldBackNotice.firstChild.textContent=text;heldBackNotice.children[2].hidden=!activeTab.missing?.length;heldBackNotice.style.display='flex';
 }
 // A .md whose pictures or files the tab holds: another program can delete them, and then the tab has the last copy.
 const linksFiles=tab=>!!tab?.doc?.path&&/\.(md|markdown)$/i.test(tab.doc.path)&&!tab.unavailable&&!tab.placeholder&&Object.keys(tab.doc.assets||{}).length>0;
 async function lookForMissing(among=tabs){
  const asked=among.filter(linksFiles);if(!asked.length||typeof window.notemind.missingLinks!=='function')return;
  const found=await window.notemind.missingLinks(asked.map(tab=>({file:tab.doc.path,text:tab===activeTab?currentText():tab.doc.text,names:Object.keys(tab.doc.assets)}))).catch(()=>null);
  asked.forEach((tab,at)=>{if(Array.isArray(found?.[at]))tab.missing=found[at].length?found[at]:null;});   // null: it could not be looked at, so what was known stays
  if(asked.includes(activeTab))showHeldBack();
 }
 window.addEventListener('focus',()=>{if(ready)void lookForMissing([activeTab]);});
 async function putBack(tab){
  const names=(tab.missing||[]).filter(name=>Object.hasOwn(tab.doc.assets||{},name));if(!names.length)return false;
  return serial(async()=>{
   const sync=window.NoteMindDocumentSync,assets=sync?.copyAssets(tab.doc.assets,names)||Object.fromEntries(names.map(name=>[name,tab.doc.assets[name]]));
   const {failed=[]}=await (sync?.save||window.notemind.save)({id:tab.doc.id,path:tab.doc.path,text:'',meta:{},assets,putBack:names},false)||{};
   await lookForMissing([tab]);$('status').textContent=failed.length?linkNames(failed.map(item=>item.name))+' could not be put back: '+failed[0].reason:tab.missing?.length?gone(tab.missing):names.length>1?'Put back '+names.length+' files':'Put back '+linkNames(names);
   return !failed.length;
  });
 }
 // Called by activateTab after every switch.
 function tabShown(){showUnavailable();showHeldBack();void lookForMissing([activeTab]);if(ready&&activeTab.unavailable)void reopenUnavailable(activeTab);}
 // Opens the file of an unavailable tab in place. True when the tab is an ordinary one again.
 function reopenUnavailable(tab){
  const held=tab.unavailable;if(!held||!tabs.includes(tab))return Promise.resolve(!held);
  return held.trying ||= (async()=>{const sync=window.NoteMindDocumentSync;let next;try{
   next=tab.doc.path?await window.notemind.openPath(tab.doc.path):await api.openDraft(tab.doc.id);
   if(next?.__notemindAssetTokens?.transfer||next?.__notemindAssetTokens?.lazy)next=await sync.hydrate(next);
   if(!next||next.preview||next.workspace||typeof next.text!=='string'||!next.assets)throw Error('It could not be read.');
   if(tab.unavailable!==held||!tabs.includes(tab))return false;
   if(tab.dirty)await api.snapshot(snapshot(tab),'Before opening the file again');
   const fresh=sync?.seed(next)||next,kept=fresh.externalRevisionKept||null;for(const key of ['externalRevisionKept','externalRevisionChecked','externalRevisionReloaded','externalCheckHandled'])delete fresh[key];
   tab.doc={...fresh,id:fresh.id||tab.doc.id};tab.unavailable=null;tab.dirty=!!fresh.dirty;tab.editVersion=(tab.editVersion||0)+1;tab.saveError=null;tab.draftStamp=null;tab.ignoredExternalRevision=kept;
   tab.hadImageAssets=Object.keys(tab.doc.assets||{}).some(name=>NoteMindDocument.mime(name)||/\.pdf$/i.test(name));
   window.NoteMindHistory?.reset?.(tab);
   if(tab===activeTab){doc=tab.doc;dirty=tab.dirty;showUnavailable();refreshEditor();decorate();window.NoteMindHistory?.initialize(tab);window.NoteMindScroll?.apply(tab);$('status').textContent='Opened '+NoteMindNames.name(tab.doc);}
   updateTitle();schedule();return true;
  }catch(error){if(tab.unavailable===held){held.message=reason(tab.doc,error);held.sealed||=asksPassword(error);if(tab===activeTab)showUnavailable();}return false;}
  finally{held.trying=null;sync?.releaseDocument?.(next);}})();
 }
 // A protected file is only tried when the person shows its tab or asks: that may ask for its password.
 function watchUnavailable(wait=2000){clearTimeout(unavailableTimer);const waiting=()=>tabs.filter(tab=>tab.unavailable&&!tab.unavailable.sealed);if(!waiting().length)return;unavailableTimer=setTimeout(async()=>{for(const tab of waiting())await reopenUnavailable(tab);watchUnavailable(Math.min(60000,wait*2));},wait);}
 window.addEventListener('focus',()=>{if(ready&&activeTab?.unavailable&&!activeTab.unavailable.sealed)void reopenUnavailable(activeTab);});
 window.addEventListener('notemind-command',event=>{if(!activeTab?.unavailable||event.detail==='saveAs'||window.NoteMindProtect?.allowed(event.detail))return;event.preventDefault();event.stopImmediatePropagation();$('status').textContent='This Notepad could not be opened yet. '+activeTab.unavailable.message;},true);

 const notShown=list=>'Not shown now: '+capped(list.map(item=>item.name),andMore).join(', ')+'. '+(list.length>1?'They are kept and come back':'It is kept and comes back')+' at the next start. '+[...new Set(list.map(item=>item.why))].join(' ');
 async function restore(old){
  const initial=[...tabs],errors=[],unopened=[],kept=[],until=Date.now()+5000,working=ready&&activeTab&&!activeTab.placeholder?activeTab:null;let unread=false;sessionHeld=true;
  // What failed for a moment (a busy library, a virus scan, a backup) is asked again for a few seconds in all.
  const patiently=async run=>{for(let wait=250;;wait*=2)try{return await run();}catch(error){if(!passing(error)||Date.now()+wait>until)throw error;await new Promise(resolve=>setTimeout(resolve,wait));}};
  try{const recovered=await api.recover();if(recovered?.tabs?.length){for(const entry of recovered.tabs){
    let next=entry,draft=entry;try{if(!entry||typeof entry!=='object')throw Error('Invalid recovered Notepad.');
     if(tabs.some(tab=>!tab.placeholder&&tab.doc.id===entry.id))continue;   // open already: the list was read late
     if(entry.sealed)next=withoutFile(entry,draft=null,Error('This Notepad is password protected.'));   // its password is asked when the person shows it, not by starting the app
     else{
      if(entry.recoveryError)try{draft=null;draft=next=await patiently(()=>api.openDraft(entry.id));}catch(error){if(!entry.path){if(!passing(error))throw error;unopened.push(reason(entry,error));next=withoutFile(entry,null,error);}}
      if(entry.path)try{next=await patiently(()=>window.notemind.openPath(entry.path));}catch(error){const why=reason(entry,error),name='"'+NoteMindNames.pathName(entry.path)+'"';unopened.push(why.includes(name)?why:name+': '+why);next=withoutFile(entry,draft,error);}
     }
     if(!next||typeof next!=='object'||!next.preview&&!next.workspace&&(typeof next.text!=='string'||!next.assets||typeof next.assets!=='object'))throw Error('Invalid recovered Notepad.');
     const previous=[...tabs],selected=activeTab;try{await addTab(next);}catch(error){tabs=previous;activeTab=null;if(selected)activateTab(selected);throw error;}
     if(next.preview||next.workspace)continue;
     const tab=tabs.find(tab=>!previous.includes(tab));   // the active one may be another: its own could not be shown yet
     if(tab){tab.visual=entry.visual!==false;tab.scroll=entry.scroll;tab.dirty=!!next.dirty;tab.editVersion=0;if(tab.dirty)tab.draftEdit=0;}
    }catch(error){
     // Its file or recovery copy is there: the list keeps it (notes-store.cjs notRestored) and the next start shows it.
     const loaded=next&&next!==entry?next:entry,there=typeof entry?.id==='string'&&(entry.path||(entry.recoveryError?!/no longer there|ENOENT|deleted/i.test(error.message):typeof loaded.text==='string'));
     if(there)kept.push({name:entry.path?'"'+NoteMindNames.pathName(entry.path)+'"':loaded.title?'"'+loaded.title+'"':'an unsaved Notepad',why:entry.path?error.message:reason(entry,error)});else errors.push(error.message);
    }finally{for(const owned of new Set([next,draft,entry]))if(owned)window.NoteMindDocumentSync?.releaseDocument?.(owned);}
   }
    rememberCurrent();if(tabs.length>1)tabs=tabs.filter(tab=>!initial.includes(tab)||tab.dirty||tab.doc.path||tab.doc.text.trim()||Object.keys(tab.doc.assets||{}).length);
    // Its file was checked when it was opened just now. Checked again, it would be shown only later, and the first tab would have taken its place by then.
    ensureActiveTab();const chosen=working||tabs.find(t=>t.doc.id===recovered.active)||activeTab;activeTab=null;chosen.externalCheckHandled=true;activateTab(chosen);$('status').textContent=errors.length||unopened.length||kept.length?[kept.length&&notShown(kept),errors.length&&'Some Notepads could not be restored: '+errors.join('; '),unopened.length&&'Some Notepads could not be opened: '+unopened.join('; ')].filter(Boolean).join(' · '):'Restored '+tabs.length+' Notepad'+(tabs.length===1?'':'s');
   }else if(old?.paths?.length){for(const file of old.paths)try{await addTab(await window.notemind.openPath(file));}catch(error){errors.push(error.message);}const chosen=tabs.find(t=>t.doc.path===old.active);if(chosen)activateTab(chosen);}
  }catch(error){$('status').textContent='Draft recovery failed: '+error.message;unread=passing(error);}
  // The saved list of tabs is there but cannot be read right now: it stays as it is and is read again, never in the middle of writing.
  if(unread){const again=()=>setTimeout(()=>{if(activeTab&&!activeTab.placeholder&&document.hasFocus())return again();void restore(old);},recoverWait);recoverWait=Math.min(30000,recoverWait*2);again();}
  sessionHeld=unread?{}:false;
  ensureActiveTab();ready=true;if(tabs.some(tab=>tab?.unavailable)){watchUnavailable();if(activeTab.unavailable&&!activeTab.unavailable.sealed)void reopenUnavailable(activeTab);}decorate();window.NoteMindHistory?.initialize(activeTab);schedule();window.dispatchEvent(new Event('notes-ready'));
 }
 function dialog(title,body,buttons=[]){const d=document.createElement('dialog');d.className='shell-dialog notes-dialog';const h=document.createElement('h2');h.textContent=title;d.append(h);if(typeof body==='string'){const div=document.createElement('div');div.className='notes-body';div.innerHTML=body;d.append(div)}else d.append(body);const status=document.createElement('p');status.className='notes-message';status.setAttribute('role','status');d.append(status);const actions=document.createElement('div');actions.className='dialog-actions';for(const item of [...buttons,{label:'Close',run:()=>d.close()}]){const b=document.createElement('button');b.textContent=item.label;b.title=item.title||(item.label==='Close'?'Close '+title:item.label);b.type='button';b.onclick=async()=>{b.disabled=true;try{await item.run(d);}catch(error){status.textContent=error.message;}finally{b.disabled=false;}};actions.append(b);}d.append(actions);d.addEventListener('close',()=>d.remove());document.body.append(d);d.showModal();return d;}
 function command(id){return document.dispatchEvent(new CustomEvent('notemind-command',{detail:id,bubbles:true,cancelable:true}));}
 async function openRecord(record){const found=tabs.find(t=>t.doc.id===record.id);if(found){activateTab(found);return;}await addTab(await api.resolve(record.id));}
 // A Notepad deleted in one window must not leave a looping tab in another: clean tabs close, edited ones become plain drafts with a new identity.
 // Not one with a password, whose draft would have none: it stays as it is, and Save As gives it a file with the same password. So does a clean one
 // for which the person chose Keep This Version.
 async function detachDeletedTab(tab,{close=false}={}){
  if(!tabs.includes(tab))return false;
  if(close){removeTrashedTabs([tab]);await session();return true;}
  clearTimeout(timer);
  tab.doc={...tab.doc,id:crypto.randomUUID(),path:null,revision:null};delete tab.doc.recoveryId;
  tab.ignoredExternalRevision=null;tab.saveError=null;tab.missing=null;inFile(tab);tab.dirty=true;tab.editVersion=(tab.editVersion||0)+1;
  if(tab===activeTab){doc=tab.doc;dirty=true;}
  let failed=null;try{await persistDraft(tab);}catch(error){failed=error;tab.saveError=error.message;}
  await rememberTabs();updateTitle();showHeldBack();if(failed)throw failed;return true;
 }
 async function reconcileTrashed(){
  const gone=await api.deletedPaths();if(!gone?.length)return false;
  const affected=tabs.filter(t=>t.doc.path&&gone.some(file=>belongsTo(t.doc.path,file)));
  if(!affected.length)return false;
  return serial(async()=>{
   let failed=null;   // one tab that cannot be kept does not hold up the others
   for(const tab of affected)if(!tab.doc.sealed||!tab.dirty&&!tab.ignoredExternalRevision)try{await detachDeletedTab(tab,{close:!tab.dirty});}catch(error){failed||=error;}
   if(failed)throw failed;return true;
  });
 }
 api.onChanged?.(()=>{reconcileTrashed().catch(()=>{});});
 const pendingTrash=new Set();
 async function trash(target,ask=true){
  const key=target.path||target.id;if(!key||pendingTrash.has(key)||NoteMindNames.isProjectNote(target.path))return false;
  const name=target.path?(target.name||NoteMindNames.pathName(target.path)):(target.title||'Untitled');
  if(ask&&!confirm((target.path?'Move “'+name+'” to Trash?':'Delete draft “'+name+'”?')+' You can restore it from Recently Deleted.'))return false;
  pendingTrash.add(key);clearTimeout(timer);
  const affects=t=>target.path?t.doc.path&&belongsTo(t.doc.path,target.path):t.doc.id===target.id;
  try{
   // A protected Notepad has no draft that a restore could bring its last changes back from: they go into the file first.
   const lost=[];for(const tab of tabs.filter(t=>affects(t)&&t.dirty&&t.doc.sealed&&!t.unavailable&&!t.placeholder))if(!await saveSealed(tab).catch(()=>false)&&tabs.includes(tab))lost.push(tab);
   if(lost.length&&!confirm('The last changes to '+lost.map(tab=>'“'+NoteMindNames.name(tab.doc)+'”').join(', ')+' could not be saved and will be lost. Delete anyway?'+(lost[0].saveError?'\n\n'+lost[0].saveError:'')))return false;
   return await serial(async()=>{
   const affected=tabs.filter(affects);
   for(const tab of affected)await persistDraft(tab);
   const short=affected.filter(unreadOf);if(short.length&&!await goAhead('delete',short,'in the recovered draft'))return false;
   let already=false;if(target.path)already=(await window.notemind.trashEntry(target.path))?.missing===true;else{await api.deleteDraft(target.id);window.NoteMindLibrary?.forgetDraft?.(target.id);}
   removeTrashedTabs(affected);await session();
   window.dispatchEvent(new Event('notes-files-changed'));await window.NoteMindLibrary?.refresh();
   $('status').textContent=already?'':target.path?'Moved to Trash':'Draft moved to Recently Deleted';if(already)window.dispatchEvent(new CustomEvent('notemind-file-missing',{detail:target.path}));return true;
  });}finally{pendingTrash.delete(key);schedule();}
 }
 // The tabs of a container project's deleted items close, whether Delete… came from a sidebar row or from a tab. `held` is what the project's
 // deleteItem returned (note ids, file refs); a project file opened from the sidebar is shown from <working folder>/files/<id>/open/<name>.
 function closeProjectItems(file,held){
  const notes=new Set((held?.notes||[]).map(id=>String(id).toLowerCase())),files=(held?.files||[]).map(ref=>String(ref).split('/')[0].toLowerCase()),project=notePathKey(file);
  const shownFile=path=>{const parts=notePathKey(path).split('/');return parts.length>4&&parts.at(-2)==='open'&&parts.at(-4)==='files'&&files.includes(parts.at(-3).toLowerCase());};
  const hit=tab=>{const path=tab.doc.path;if(!path)return false;const note=NoteMindNames.isProjectNote(path);return note?notePathKey(note.file)===project&&notes.has(note.id):files.length>0&&shownFile(path);};
  if(!tabs.some(hit))return Promise.resolve([]);
  return serial(async()=>{
   const affected=tabs.filter(hit);if(!affected.length)return [];
   for(const tab of affected){cancelImageIndex(tab);cancelTitle(tab);closedDrafts.delete(tab);}clearTimeout(timer);
   removeTrashedTabs(affected);await session();
   window.dispatchEvent(new Event('notes-files-changed'));
   return affected;
  }).finally(schedule);
 }
 // Delete on a project note's tab is the project's own Delete…, which closes the tab only when the item was deleted.
 async function deleteProjectNote(tab){
  const entries=await window.NoteMindProjectTree?.noteActions(tab.doc.path)||[],entry=entries.find(item=>item.label==='Delete…');
  if(!entry)return false;
  const name=NoteMindNames.name(tab.doc),deleted=await entry.run();
  if(!deleted)return false;
  return serial(async()=>{$('status').textContent='Deleted “'+name+'” from the project.';return true;});
 }
 async function permanentlyDeleteDraft(tab){
  clearTimeout(timer);
  try{return await serial(async()=>{
   if(!tabs.includes(tab))return false;
   if(tab.doc.path)throw Error('This Notepad has been saved and cannot be deleted as a draft.');
   const id=tab.doc.id,affected=tabs.filter(other=>!other.doc.path&&other.doc.id===id);
   for(const owner of affected){cancelImageIndex(owner);cancelTitle(owner);closedDrafts.delete(owner);}
   await api.purgeDraft(id);window.NoteMindLibrary?.forgetDraft?.(id);
   removeTrashedTabs(affected);
   window.dispatchEvent(new Event('notes-files-changed'));
   $('status').textContent='Draft permanently deleted';
   await session();return true;
  });}finally{schedule();}
 }
 async function renameDraft(record){await flush();const tab=tabs.find(t=>t.doc.id===record.id&&!t.unavailable),draft=tab?snapshot(tab):await api.openDraft(record.id);try{const name=await window.notemindPrompt('Notepad name',draft.title||'Untitled');if(!name?.trim())return;draft.title=name.trim();draft.manualTitle=true;if(tab){Object.assign(tab.doc,draft);changed(tab);updateTitle();await flush();}else{const saved=await api.draft(draft);window.NoteMindDocumentSync?.releaseDocument?.(saved);wholeDraft(saved);}await window.NoteMindLibrary.refresh();}finally{window.NoteMindDocumentSync?.releaseDocument?.(draft);}}
 async function duplicateDraft(record){await flush();const tab=tabs.find(t=>t.doc.id===record.id&&!t.unavailable),draft=tab?snapshot(tab):await api.openDraft(record.id);try{addTab({...draft,id:crypto.randomUUID(),path:null,revision:undefined,created:undefined,title:(draft.title||'Untitled')+' copy',manualTitle:true,dirty:true});await flush();}finally{window.NoteMindDocumentSync?.releaseDocument?.(draft);}}
 async function saveDraft(record,folder=null){await openRecord(record);if(!folder)return saveActive(true);const tab=activeTab;return await saveTab(tab,true,folder)?tab.doc.path:null;}
 async function indexCurrent(){ensureActiveTab();const tab=activeTab;cancelImageIndex(tab);const controller=new AbortController(),state={controller,inputs:null,id:tab.doc.id,running:true};manualIndexes.set(tab,state);const cancelled=()=>({count:0,errors:[],cancelled:true});try{await flush();if(!tabs.includes(tab)||controller.signal.aborted)return cancelled();state.id=tab.doc.id;state.inputs=indexInputs(tab);if(tab===activeTab)$('status').textContent='Reading images for search…';const result=await api.indexImages(tab.doc,{signal:controller.signal});if(controller.signal.aborted||manualIndexes.get(tab)!==state)return cancelled();indexStates.set(tab,{...state,running:false,success:!result.errors.length});if(tab===activeTab)$('status').textContent=result.errors.length?'Indexed '+result.count+' images · '+result.errors.join('; '):'Image and handwriting search is up to date';return result;}catch(error){if(controller.signal.aborted&&error.name==='AbortError')return cancelled();throw error;}finally{if(manualIndexes.get(tab)===state)manualIndexes.delete(tab);}}
 window.addEventListener('camera-flush',e=>e.detail.promises.push(flushAll({requireDurable:e.detail.requireDurable===true}).catch(error=>{throw error?.asks?error:Error('Your notes could not be saved.\n'+(error?.message||error));})));   // the first line is the title of the box when the window closes (main.cjs)
 window.addEventListener('notemind-command',e=>{if(e.detail==='quickNote'){$('new').click();rich.focus();}if(e.detail==='indexImages')action(indexCurrent);if(e.detail==='deleteNote'){const focused=window.NoteMindSidebar?.focusedDelete();if(focused)action(focused,{asked:true});else if(!activeTab.placeholder)action(()=>NoteMindNames.isProjectNote(doc.path)?deleteProjectNote(activeTab):trash({path:doc.path,id:doc.id,title:doc.title}),{asked:true});}});
 api.onIndexProgress(value=>{const tab=activeTab;if(!tab||value.id!==tab.doc.id)return;const pending=[manualIndexes.get(tab),indexStates.get(tab)].filter(state=>state?.running&&state.inputs&&!state.controller.signal.aborted&&state.id===tab.doc.id);if(pending.length){const inputs=indexInputs(tab);if(pending.some(state=>sameIndexInputs(state.inputs,inputs)))$('status').textContent='Indexing image text…';}});
 window.NoteMindNotes={tabShown,unsaved,wholeDraft,toName,closeQuestion,linksFiles,lookForMissing,serializeProjectConversion:serial,detachDeletedTab,closeProjectItems,reconcileTrashed,session,api,closeDraft,reopenClosing,changed,changedView,schedule,flush,flushTarget,saveSealed,flushRevision,saveActive,saveTab,startup,dialog,command,openRecord,trash,permanentlyDeleteDraft,renameDraft,duplicateDraft,saveDraft,indexCurrent,snapshot,reloadFromDisk,captureInsertion,createImportTarget,insertionState,createPageImport,captureDurable,prepareDurable,insertTextFor,insertMarkdownFor,addFilesFor,insertAssetFor,automaticTitle,get ready(){return ready;}};
})();
