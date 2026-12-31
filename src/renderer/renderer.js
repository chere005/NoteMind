const $ = id => document.getElementById(id);

let doc = { path: null, text: '', assets: {} }, dirty = false, visual = true, richChanged = false;

const rich = $('rich'), source = $('source'), sourceCarets=new WeakMap();
NoteMindImagePreviews.mount(rich, () => doc.assets);

let tabs = [], activeTab = null, nextTabId = 0, draggedTab=null;
window.NoteMindDocumentSync?.setCurrentAssetProvider?.(()=>[...tabs.map(tab=>tab.doc.assets),...(window.NoteMindClipboard?.held?.()||[]),...(window.NoteMindPDFReferences?.held?.()||[])]);   // a copied picture can still be pasted when its own tab is closed, and Undo brings a PDF back with its marks

const closedTabs=[];
function notePathKey(file){const windows=window.notemind?.platform==='win32'||/Win/i.test(window.navigator?.platform||'');const value=windows?String(file).replace(/\\/g,'/'):String(file);return windows?value.replace(/\/$/,'').toLowerCase():value.replace(/\/$/,'');}
let readingDialog=null;const carets=new Map();
// The remembered caret can be older than the last click, so it only stands in when the editor has no selection of its own.
function restoreCaret(){if(!visual)return;const live=getSelection();if(document.activeElement===rich&&live.rangeCount&&rich.contains(live.anchorNode))return;rich.focus();let range=carets.get(activeTab?.id);if(!range||!rich.contains(range.startContainer)){range=document.createRange();range.selectNodeContents(rich);range.collapse(false);}const selection=getSelection();selection.removeAllRanges();selection.addRange(range);}

document.addEventListener('selectionchange',()=>{const sel=getSelection();if(activeTab&&sel.rangeCount&&rich.contains(sel.anchorNode))carets.set(activeTab.id,sel.getRangeAt(0).cloneRange())});
function insertText(text,{focus=true,range:capturedRange=null}={}){let insertedRange=null;if(visual){let selection,range=capturedRange?.cloneRange();if(!range){if(focus){restoreCaret();selection=getSelection();range=selection.getRangeAt(0);}else{range=carets.get(activeTab?.id)?.cloneRange();if(!range||!rich.contains(range.startContainer)){range=document.createRange();range.selectNodeContents(rich);range.collapse(false);}}}else if(focus){rich.focus();selection=getSelection();}const node=range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement,locked=node.closest?.('[contenteditable=false]');if(locked&&rich.contains(locked)){range.setStartAfter(locked.closest('p')||locked);range.collapse(true);}range.deleteContents();if(range.startContainer===rich){const p=document.createElement('p');range.insertNode(p);range.selectNodeContents(p);}const fragment=document.createDocumentFragment();text.split('\n').forEach((line,i)=>{if(i)fragment.append(document.createElement('br'));fragment.append(document.createTextNode(line));});const last=fragment.lastChild;range.insertNode(fragment);if(last){range.setStartAfter(last);range.collapse(true);if(focus){selection||=getSelection();selection.removeAllRanges();selection.addRange(range);}carets.set(activeTab.id,range.cloneRange());insertedRange=range.cloneRange();}richChanged=true;}else{if(focus)source.focus();source.setRangeText(text,source.selectionStart,source.selectionEnd,'end');}markDirty();return{range:insertedRange};}

async function readImage(data,onInsert,insertion=window.NoteMindNotes?.captureInsertion(),onClose){
 if(readingDialog){onClose?.();return;}
 const target=insertion?.tab||activeTab,id=crypto.randomUUID(),d=document.createElement('dialog');d.className='ocr-dialog';readingDialog=d;
 d.innerHTML='<div class="ocr-heading"><h2>Read Text</h2><select aria-label="Reading language"><option value="auto">English and Japanese</option><option value="en">English</option></select></div><div class="ocr-review"><div class="ocr-picture"><img alt="Image being read"><svg></svg></div><textarea aria-label="Recognized text" placeholder="Reading…" spellcheck="true"></textarea></div><div class="ocr-status" role="status">Reading text…</div><div class="ocr-actions"><label><input type="checkbox" checked> Show text positions</label><span class="grow"></span><button data-act="again" title="Read the image again using the selected language">Read Again</button><button data-act="cancel" title="Close without inserting recognized text">Cancel</button><button data-act="new" title="Create a Notepad from the recognized text" disabled>New Notepad</button><button data-act="insert" title="Insert the recognized text into the current Notepad" class="primary" disabled>Insert Text</button></div>';
 const img=d.querySelector('img'),area=d.querySelector('textarea'),status=d.querySelector('.ocr-status'),insert=d.querySelector('[data-act=insert]'),newNote=d.querySelector('[data-act=new]'),again=d.querySelector('[data-act=again]'),language=d.querySelector('select'),svg=d.querySelector('svg');img.src='data:image/png;base64,'+data;
 language.value=localStorage.getItem('notemind.ocrLanguage')||'auto';d.querySelector('input').onchange=e=>svg.hidden=!e.target.checked;
 let readingId=null,readRun=0;
 const stopProgress=window.notemind.onDocumentProgress(value=>{if(value.id===readingId)status.textContent=value.phase+'…'});
 let closed=false;
 const read=async()=>{if(closed)return;const run=++readRun;if(readingId)void window.notemind.ocrCancel(readingId).catch(()=>{});const requestId=readingId=id+'-'+run;again.disabled=true;insert.disabled=true;newNote.disabled=true;area.value='';status.textContent='Reading text…';svg.replaceChildren();localStorage.setItem('notemind.ocrLanguage',language.value);try{const result=await window.notemind.ocrRead({id:requestId,data,language:language.value});if(closed||run!==readRun)return;area.value=result.text;status.textContent=result.lines.length?result.lines.length+' text regions · '+Math.round(result.lines.reduce((s,l)=>s+l.confidence,0)/result.lines.length*100)+'% average confidence · Review and correct before inserting.':'No text found. Try a closer, sharper image or another language.';svg.setAttribute('viewBox','0 0 1000 1000');svg.setAttribute('preserveAspectRatio','none');for(const line of result.lines){const rect=document.createElementNS('http://www.w3.org/2000/svg','rect');for(const k of ['x','y','width','height'])rect.setAttribute(k,String(line[k]*1000));rect.setAttribute('class',line.confidence<.8?'uncertain':'');const title=document.createElementNS('http://www.w3.org/2000/svg','title');title.textContent=line.text+' ('+Math.round(line.confidence*100)+'%)';rect.append(title);svg.append(rect);}insert.disabled=newNote.disabled=!area.value.trim();}catch(error){if(!closed&&run===readRun)status.textContent=error.message;}finally{if(!closed&&run===readRun)again.disabled=false;}};
 area.oninput=()=>{insert.disabled=newNote.disabled=!area.value.trim();};again.onclick=read;language.onchange=read;
 d.querySelector('[data-act=cancel]').onclick=()=>d.close();insert.onclick=()=>{if(!area.value.trim())return;if(!tabs.includes(target)){status.textContent='The original Notepad is no longer open. Use New Notepad to keep this text.';return;}const text=area.value;d.close();if(insertion&&window.NoteMindNotes?.insertTextFor)window.NoteMindNotes.insertTextFor(insertion,text);else{activateTab(target);restoreCaret();insertText(text);}onInsert?.();};newNote.onclick=()=>{if(!area.value.trim())return;const text=area.value;d.close();addTab({path:null,text,assets:{},meta:{},imported:true});markDirty();onInsert?.();};
 d.onclose=()=>{closed=true;readRun++;if(readingId)void window.notemind.ocrCancel(readingId).catch(()=>{});stopProgress();img.removeAttribute('src');area.value='';data='';readingDialog=null;d.remove();onClose?.();};document.body.append(d);d.showModal();await read();
}
// Styles, sizes and links go to the status line only; everything else an import did not take in is listed, as that line is soon gone.
const importStyles=/^(?:Pictures have their own size|Unrecognised (?:paragraph|run|table) style|Links and outline: )/;
function reportImport(next){
 const warnings=[...next.warnings||[],...(/\.docx$/i.test(next.sourcePath||'')&&Object.keys(next.assets||{}).length?['Pictures have their own size, not the one they had in Word']:[])],left=warnings.filter(text=>!importStyles.test(text));$('status').textContent=warnings.length?'Imported without everything · '+warnings.join('; '):'Imported';
 if(left.length)window.NoteMindNotes.dialog('Not everything was imported','<ul>'+left.map(text=>'<li>'+escapeHtml(text)+'</li>').join('')+'</ul><p class="notes-muted">The original file is unchanged.</p>');
}
window.addEventListener('notemind-imported',e=>action(async()=>{await addTab({...e.detail,imported:true});markDirty();reportImport(e.detail);}));
window.addEventListener('notemind-import-left',e=>reportImport(e.detail));
window.addEventListener('notemind-insert-text',e=>{try{if(e.detail&&typeof e.detail==='object'&&e.detail.insertion)window.NoteMindNotes.insertTextFor(e.detail.insertion,e.detail.text);else insertText(typeof e.detail==='string'?e.detail:e.detail.text);}catch(error){e.preventDefault();alert(error.message);}});
window.addEventListener('notemind-read-image',e=>{e.detail.claimed=true;action(()=>readImage(e.detail.data,e.detail.onInsert,e.detail.insertion,e.detail.onClose));});
function imagePng(image){const canvas=document.createElement('canvas');try{canvas.width=image.naturalWidth||image.width;canvas.height=image.naturalHeight||image.height;canvas.getContext('2d').drawImage(image,0,0);return canvas.toDataURL('image/png').split(',')[1];}finally{canvas.width=0;canvas.height=0;}}
async function readDocumentImage(img){const insertion=window.NoteMindNotes?.captureInsertion(),data=await NoteMindImagePreviews.withImage(img,imagePng);return readImage(data,undefined,insertion);}
async function copyDocumentImage(img){const data=await NoteMindImagePreviews.withImage(img,imagePng);return window.notemind.copyPng(data);}
async function readImageFile(){const insertion=window.NoteMindNotes?.captureInsertion(),asset=await window.notemind.image();if(!asset)return;const image=new Image();let data;try{image.src='data:'+NoteMindDocument.mime(asset.name)+';base64,'+asset.data;await image.decode();data=imagePng(image);}finally{image.removeAttribute('src');}await readImage(data,undefined,insertion);}
function documentOptions(kind){return new Promise(resolve=>{const d=document.createElement('dialog');d.className='shell-dialog';const importMode=kind==='import';d.innerHTML='<h2>'+(importMode?'Import Word or PDF':'Export '+kind)+'</h2><label>'+(importMode?'PDF content':'Paper size')+' <select>'+(importMode?'<option value="both">Page images and editable text</option><option value="text">Editable text only</option><option value="images">Page images only</option>':'<option value="A4">A4</option><option value="Letter">Letter</option>')+'</select></label>'+(kind==='PDF'?'<label><input type=checkbox data-clean> Remove image backgrounds</label>':'')+(importMode?'<label class="pdf-password">PDF password, if needed <input type="password" autocomplete="off"></label>':'')+'<div class="dialog-actions"><button data-cancel title="Cancel this import or export">Cancel</button><button data-go title="Choose a file and continue">'+(importMode?'Choose File…':'Export…')+'</button></div>';const properties=importMode?null:globalThis.NoteMindPdf?.propertiesNote(kind+' document');if(properties)d.querySelector('.dialog-actions').before(properties);let value=null;d.querySelector('[data-cancel]').onclick=()=>d.close();d.querySelector('[data-go]').onclick=()=>{value=importMode?{mode:d.querySelector('select').value,password:d.querySelector('input').value||undefined}:{pageSize:d.querySelector('select').value,clean:!!d.querySelector('[data-clean]')?.checked};d.close();};d.onclose=()=>{resolve(value);d.remove()};document.body.append(d);d.showModal();d.querySelector('[data-go]').focus();});}
window.addEventListener('notemind-command',e=>action(async()=>{if(e.detail==='readImage')await readImageFile();if(e.detail==='importDocument'){const mode=await documentOptions('import');if(!mode)return;$('status').textContent='Importing…';const stop=window.notemind.onDocumentProgress(p=>$('status').textContent=p.phase);try{const next=await window.notemind.importDocument(mode);if(next?.pdfImport){const plan=next.pdfImport;const createTarget=()=>NoteMindNotes.createImportTarget({path:null,title:plan.title,manualTitle:true,text:'',assets:{},meta:{},imported:true});window.dispatchEvent(new CustomEvent('notemind-preview',{detail:{path:plan.path,name:plan.title,kind:'pdf',key:'pdf-import:'+plan.id,importRequest:{...plan,createTarget}}}));$('status').textContent='';}else if(next){await addTab(next);markDirty();reportImport(next);}else $('status').textContent='Ready';}finally{stop();}}if(e.detail==='exportWord'){const ready=window.NoteMindPdf?.prepare()??true;if(ready!==true&&!await ready)return;const snapshot=window.NoteMindDocumentSync?.capture({...doc,text:currentText()})||structuredClone({...doc,text:currentText()}),format=e.detail==='exportWord'?'docx':'pdf';try{const options=await documentOptions(format==='docx'?'Word':'PDF');if(!options)return;$('status').textContent='Exporting…';const file=await (window.NoteMindDocumentSync?window.NoteMindDocumentSync.call('exportDocument',snapshot,format,options):window.notemind.exportDocument(snapshot,format,options));$('status').textContent=file?'Exported '+file:'Ready';}finally{window.NoteMindDocumentSync?.releaseDocument?.(snapshot);}}},{asked:true}));

function markDirty() { pinTab(activeTab); const textOnly=!!window.NoteMindHistory?.isTextInput?.(activeTab);dirty = true; activeTab.dirty = true; window.NoteMindNotes?.changed(activeTab,{textOnly}); updateTitle({assetsUnchanged:textOnly}); }

let rememberedTabs='',tabSignature='',documentSignature='';
function rememberTabs(){try{const next=JSON.stringify({paths:tabs.filter(t=>t.doc.path).map(t=>t.doc.path),active:doc.path});if(next!==rememberedTabs){localStorage.setItem('notemind.tabs',next);rememberedTabs=next;}}catch{}}

function noteLabel(file){return file.split(/[\\/]/).pop().replace(/\.(nm|wm)$/i,'');}
function updateTitle({assetsUnchanged=false}={}) { window.NoteMindDocumentSync?.retainMany([...tabs.map(tab=>tab.doc.assets),...(window.NoteMindClipboard?.held?.()||[])],{unchanged:assetsUnchanged}); NoteMindImagePreviews.retainMany(tabs.map(tab => tab.doc.assets),{unchanged:assetsUnchanged}); rememberTabs(); const title = NoteMindNames.name(doc); $('title').textContent = title + (dirty ? ' •' : ''); document.title = NoteMindNames.windowTitle(doc,dirty); window.notemind.dirty(tabs.some(tab => tab.dirty),!activeTab.placeholder);globalThis.applyMode?.(); const openFiles=JSON.stringify(tabs.filter(tab=>tab.doc.path&&!tab.placeholder).map(tab=>[tab.doc.path,!!tab.dirty]));if(openFiles!==updateTitle.openFiles){updateTitle.openFiles=openFiles;window.notemind.sync?.openFiles?.(JSON.parse(openFiles))?.catch?.(()=>{});} drawTabs(); const detail={path:doc.path,title,dirty,activeId:activeTab.id,noteId:activeTab.doc.id,drafts:tabs.filter(t=>!t.doc.path&&!t.placeholder).map(t=>({id:t.id,noteId:t.doc.id,title:t.doc.title||'Untitled',dirty:t.dirty}))},next=JSON.stringify(detail);if(next!==documentSignature){documentSignature=next;window.dispatchEvent(new CustomEvent('notemind-document',{detail}));} }

function drawTabs() { const next=JSON.stringify([activeTab?.id,tabs.map(t=>[t.id,t.doc.path,t.doc.title,t.dirty,!!t.preview,NoteMindNames.tooltip(t.doc),NoteMindNames.name(t.doc),!!t.doc.sealed])]);if(next===tabSignature)return;tabSignature=next;const container = $('documentTabs'),left=container.scrollLeft||0;container.replaceChildren(); for (const tab of tabs) { const wrap = document.createElement('div'); wrap.className = 'document-tab tab' + (tab === activeTab ? ' selected open' : '') + (tab.preview ? ' preview' : ''); const button = document.createElement('button'); button.setAttribute('role','tab');button.tabIndex=tab===activeTab?0:-1; button.setAttribute('aria-selected',String(tab === activeTab)); button.title = NoteMindNames.tooltip(tab.doc); button.className='name'; if(tab.doc.sealed&&window.NoteMindLock){const label=document.createElement('span');label.className='tab-label';label.textContent=NoteMindNames.name(tab.doc) + (tab.dirty ? ' •' : '');button.classList.add('has-lock');button.append(label,window.NoteMindLock.badge(11));} else button.textContent = NoteMindNames.name(tab.doc) + (tab.dirty ? ' •' : '');button.onclick = () => {activateTab(tab);(visual?rich:source).focus({preventScroll:true});};button.ondblclick=()=>pinTab(tab);wrap.onauxclick=e=>{if(e.button===1){e.preventDefault();requestCloseTab(tab)}}; const close = document.createElement('button'); close.className = 'close-tab close';close.tabIndex=tab===activeTab?0:-1; close.title = 'Close '+NoteMindNames.name(tab.doc)+(tab===activeTab?' ('+(/Mac/i.test(window.navigator?.userAgent||'')?'Cmd':'Ctrl')+'+W)':''); close.setAttribute('aria-label',`Close ${NoteMindNames.name(tab.doc)}${tab.dirty?' (unsaved changes)':''}`); close.innerHTML = '<svg class="wm-icon" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>';  close.onclick = () => requestCloseTab(tab); wrap.draggable=true;wrap.ondragstart=()=>{draggedTab=tab};wrap.ondragover=e=>e.preventDefault();wrap.ondrop=e=>{e.preventDefault();if(!draggedTab||draggedTab===tab)return;tabs.splice(tabs.indexOf(draggedTab),1);tabs.splice(tabs.indexOf(tab),0,draggedTab);draggedTab=null;updateTitle();};button.oncontextmenu=e=>{e.preventDefault();window.notemindMenu([{label:'Close Tab',run:()=>requestCloseTab(tab)},{label:'Close Other Tabs',run:async()=>{for(const t of [...tabs])if(t!==tab&&!await requestCloseTab(t))break;}},{label:'Move Left',run:()=>moveTab(tab,-1)},{label:'Move Right',run:()=>moveTab(tab,1)},...(NoteMindNames.isProjectNote(tab.doc.path)?(()=>{const own=window.NoteMindProjectTree?.noteActions(tab.doc.path)||[];return own.length?['-',...own]:[];})():tab.doc.path&&window.NoteMindSidebar?['-',...window.NoteMindSidebar.entryActions({path:tab.doc.path,name:tab.doc.path.split(/[\\/]/).pop(),type:'file'},false).filter(i=>i==='-'||i.label!=='Open')]:[])],e.clientX,e.clientY);};wrap.append(button,close); container.append(wrap); }container.scrollLeft=left;revealActiveTab();window.requestAnimationFrame?.(revealActiveTab); }
function revealActiveTab(){const container=$('documentTabs'),selected=container.querySelector?.('.selected');if(!selected?.getBoundingClientRect)return;const item=selected.getBoundingClientRect(),view=container.getBoundingClientRect();if(item.left<view.left)container.scrollLeft-=view.left-item.left;else if(item.right>view.right)container.scrollLeft+=item.right-view.right;}

function rememberCurrent() { if (!activeTab) return; doc.text = currentText(); sourceCaret(); if(!visual)rememberSourceCaret(); activeTab.doc = doc; activeTab.dirty = dirty; activeTab.visual = visual; }

function activateTab(tab) { if (activeTab === tab) return; rememberCurrent(); activeTab = tab; doc = tab.doc; dirty = tab.dirty; visual = tab.visual; refreshEditor(); $('toolbar').hidden = false; $('visual').classList.toggle('selected', visual); $('markdown').classList.toggle('selected', !visual); $('modeLabel').textContent = visual ? 'Visual editor' : 'Markdown editor'; $('status').textContent = 'Ready'; if (visual) visualAccess();(visual?rich:source).focus({preventScroll:true});updateTitle(); window.NoteMindNotes?.changedView(); window.NoteMindNotes?.tabShown?.(); window.NoteMindProtect?.activated?.(); window.NoteMindWaiting?.shown(); }

function addTab(next,options) { if(next?.__notemindAssetTokens?.transfer||next?.__notemindAssetTokens?.lazy)return window.NoteMindDocumentSync.hydrate(next).then(loaded=>addTab(loaded,options));try{return addTabOwned(next,options);}finally{window.NoteMindDocumentSync?.releaseDocument?.(next);}}
function addTabOwned(next,{placeholder=false,historyView}={}) {
 const show=tab=>historyView&&!historyView.isCurrent()?false:activateTab(tab,{navigation:historyView?.navigation});
 const externalRevisionKept=next?.externalRevisionKept;
 const externalRevisionChecked=next?.externalRevisionChecked,externalRevisionReloaded=next?.externalRevisionReloaded;
 const externalCheckHandled=next?.externalCheckHandled;
 const ignoredExternalRevision=externalRevisionKept||null;
 const unavailable=next?.unavailable;   // its file could not be opened (notes-core.js, restore)
 if(unavailable)delete next.unavailable;
 if(next&&Object.hasOwn(next,'externalRevisionKept'))delete next.externalRevisionKept;
 if(next&&Object.hasOwn(next,'externalRevisionChecked'))delete next.externalRevisionChecked;
 if(next&&Object.hasOwn(next,'externalRevisionReloaded'))delete next.externalRevisionReloaded;
 if(next&&Object.hasOwn(next,'externalCheckHandled'))delete next.externalCheckHandled;
 next=window.NoteMindDocumentSync?.seed(next)||next;next.id ||= crypto.randomUUID();next.meta ||= {};
 if(next.preview){window.dispatchEvent(new CustomEvent('notemind-preview',{detail:next.preview}));return;}
 if(next.workspace){window.notemind.workspaceWindow(next.workspace).catch(error=>window.NoteMindErrors.report(error));return;}
 const closing=window.NoteMindNotes?.reopenClosing?.(next);
 if(closing){
  if(!tabs.includes(closing))tabs.push(closing);
  if(externalRevisionKept)closing.ignoredExternalRevision=externalRevisionKept;
  if(!externalRevisionKept&&next.path&&next.revision&&next.revision!==closing.doc.revision&&!next.dirty){
   return window.NoteMindNotes.reloadFromDisk(closing,next.path).then(()=>show(closing)).catch(error=>{$('status').textContent=error.message;return false;});
  }
  return show(closing);
 }
 if(next.path){
  const found=tabs.find(tab=>tab.doc.path&&(notePathKey(tab.doc.path)===notePathKey(next.path)||next.id&&tab.doc.id===next.id));
  if(found){
   if(externalRevisionKept)found.ignoredExternalRevision=externalRevisionKept;
   if(externalRevisionReloaded&&notePathKey(found.doc.path)===notePathKey(next.path)){
    return window.NoteMindNotes.reloadFromDisk(found,next.path).then(ok=>{
     if(!ok)return false;
     found.externalRevisionChecked=found.doc.revision;
     return show(found);
    }).catch(error=>{$('status').textContent=error.message;return false;});
   }
   if(notePathKey(found.doc.path)!==notePathKey(next.path)){
    rememberCurrent();if(found.dirty)found.doc.path=next.path;else Object.assign(found.doc,next);
    if(found===activeTab){doc=found.doc;refreshEditor();}updateTitle();window.NoteMindNotes?.schedule();
   }
   if(found===activeTab)window.NoteMindNotes?.tabShown?.();   // opened again while it could not be read
   return show(found);
  }
 }
 if(next.path&&tabs.length===1&&activeTab&&!activeTab.dirty&&!doc.path&&!currentText().trim()&&!Object.keys(doc.assets||{}).length){tabs=[];activeTab=null;}
 const tab={id:++nextTabId,doc:next,placeholder,dirty:!!next.imported||!!next.dirty,
  hadImageAssets:Object.keys(next.assets||{}).some(name=>NoteMindDocument.mime(name)||/\.pdf$/i.test(name)),
  visual:historyView?.visual??next.visual??!/\.(py|c|h|cc|cpp|cxx|hpp|hh|rs)$/i.test(next.path||''),ignoredExternalRevision,externalRevisionChecked,externalCheckHandled,...(unavailable?{unavailable}:{})};
 if(historyView?.scroll)tab.scroll=historyView.scroll;
 tabs.push(tab);return show(tab);
}

function requestCloseTab(tab) {
 if(!tabs.includes(tab))return Promise.resolve(false);
 if(tab.closeChoice)return tab.closeChoice;
 const notes=window.NoteMindNotes;
 if(tab.doc.path||tab.placeholder||!notes?.api?.closeDraftChoice)return closeTab(tab);
 const choose=async()=>{
  const choice=await notes.api.closeDraftChoice(tab.doc.title||'Untitled');
  if(!tabs.includes(tab)||choice==='cancel')return false;
  if(choice==='delete')return notes.permanentlyDeleteDraft(tab);
  if(choice==='save'&&!await notes.saveTab(tab,true))return false;
  // Keep Draft does not say what the draft is without: that is asked then.
  // closeChoice is this very choice: closing would wait for it, and it for closing.
  if(choice==='keep'||choice==='save'){delete tab.closeChoice;return closeTab(tab,{confirmed:!notes.unsaved?.(tab)?.unread});}
  return false;
 };
 const pending=choose().catch(error=>{$('status').textContent=error.message;return false;}).finally(()=>{if(tab.closeChoice===pending)delete tab.closeChoice;});
 tab.closeChoice=pending;return pending;
}

function closeTab(tab,{confirmed=false,looked=false,offered=false}={}) {
 if(!tabs.includes(tab))return Promise.resolve(false);
 // Another program may have deleted what a .md links to while the tab still has it: looked at now, also when nothing was typed.
 // And main offers Save As… for a read-only .nm once its tab is closed: that is the one question then.
 const working=window.NoteMindNotes?.unsaved?.(tab)?.kept==='working';
 if(!confirmed&&!looked&&(working||window.NoteMindNotes?.linksFiles?.(tab))){
  if(tab.closeChoice)return tab.closeChoice;
  const pending=(working?window.NoteMindNotes.toName([tab],{tab:true}):window.NoteMindNotes.lookForMissing([tab])).then(left=>{delete tab.closeChoice;return closeTab(tab,{looked:true,offered:working&&!left.length});});
  tab.closeChoice=pending;return pending;
 }
 // A protected Notepad has no draft that would keep its changes: they are saved first.
 if(!confirmed&&tab.dirty&&tab.doc.sealed&&tab.doc.path&&!tab.unavailable&&window.NoteMindNotes?.saveSealed){
  if(tab.closeChoice)return tab.closeChoice;
  const pending=window.NoteMindNotes.saveSealed(tab).catch(error=>{tab.saveError=error.message;return false;}).then(saved=>{
   delete tab.closeChoice;if(!tabs.includes(tab)||!saved&&!confirm('Close this Notepad? Its last changes could not be saved and will be lost.\n\n'+(tab.saveError||'')))return false;
   return closeTab(tab,{confirmed:true});
  });
  tab.closeChoice=pending;return pending;
 }
 const index=tabs.indexOf(tab),before=tabs[index-1],after=tabs[index+1];
 const notes=window.NoteMindNotes,question=confirmed||offered&&!tab.dirty?null:notes?.closeQuestion?notes.closeQuestion(tab):tab.dirty?{text:'Close this Notepad? Its changes remain in recovered drafts.'}:null;
 if(question&&!confirm(question.text))return Promise.resolve(false);
 let captured;
 try{captured=notes?.snapshot?notes.snapshot(tab):{...tab.doc,assets:window.NoteMindDocumentSync?.copyAssets(tab.doc.assets)||{...tab.doc.assets},meta:structuredClone(tab.doc.meta||{}),dirty:tab.dirty,visual:tab.visual};}
 catch(error){tab.saveError=error.message;$('status').textContent='Could not close Notepad: '+error.message;return Promise.resolve(false);}
 const restore=error=>{
  if(!tabs.includes(tab)){
   const duplicate=tabs.some(other=>other.doc.id===tab.doc.id||other.doc.path&&tab.doc.path&&notePathKey(other.doc.path)===notePathKey(tab.doc.path));
   if(duplicate&&tab.doc.sealed)return void($('status').textContent='Could not finish closing Notepad: '+error.message);   // its text went into the file before it closed, and a draft would have no password
   if(duplicate){tab.doc={...tab.doc,id:crypto.randomUUID(),path:null,revision:undefined,created:undefined};delete tab.doc.pendingCommit;tab.dirty=true;}
   const next=tabs.indexOf(after),previous=tabs.indexOf(before),at=next>=0?next:previous>=0?previous+1:Math.min(index,tabs.length);tabs.splice(at,0,tab);
  }
  if(!activeTab||!tabs.includes(activeTab)){activeTab=null;activateTab(tab);}else updateTitle();
  tab.draftStamp=null;if(!error.unread){tab.saveError=error.message;$('status').textContent='Could not save closed Notepad: '+error.message;}notes?.schedule();
 };
 const attempt={};tab.closeAttempt=attempt;let saving;try{saving=notes?.closeDraft?notes.closeDraft(tab,captured,restore,{agreed:!!question?.agreed,told:!!question?.told}):Promise.resolve((notes?.api||window.notemind.notes).draft(captured)).catch(error=>{restore(error);throw error;});}
 catch(error){restore(error);return Promise.resolve(false);}
 const wasActive=tab===activeTab;tabs.splice(index,1);if(wasActive){activeTab=null;if(!tabs.length)addTab({path:null,text:'',assets:{}},{placeholder:true});else activateTab(tabs[Math.min(index,tabs.length-1)]);}else updateTitle();notes?.schedule();
 return saving.then(()=>{if(tab.closeAttempt===attempt&&tab.doc.path&&!tabs.includes(tab))closedTabs.push(tab.doc.path);return true;},
  error=>{if(!error?.unread||!tabs.includes(tab))return false;delete tab.closeChoice;return closeTab(tab);});   // only now it turned out what the draft is without: that is the question
}

function escapeHtml(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

function assetUrl(name) { const data = doc.assets[name]; if (!data) return ''; const ext = name.split('.').pop().toLowerCase(); const mime = ({ svg:'image/svg+xml', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', bmp:'image/bmp', avif:'image/avif' })[ext]; return mime ? `data:${mime};base64,${data}` : ''; }

// Markdown mode (docs/NM-FORMAT-v2.md §8.1): a standalone .md/.markdown is standard Markdown only and is saved without rewriting what was not edited.
const markdownDoc=(value=doc)=>!!value?.path&&NoteMindDocument.markdownMode.isMarkdownPath(value.path);
const MARKDOWN_BLOCKED=new Set(['fmtHighlight','fmtUnderline','newDrawing','attachFiles','attachments','scanPages','insertNoteLink','exportDrawing','paneToggle','cleanAssets','inputOff','cameraRefresh','penSettings','writingTools']);
window.NoteMindMode={markdown:()=>markdownDoc(),of:markdownDoc};
window.addEventListener('notemind-command',e=>{const id=String(e.detail);if(markdownDoc()&&(MARKDOWN_BLOCKED.has(id)||/^(pen|cameraAspect|fmtColour):/.test(id))){e.preventDefault();e.stopImmediatePropagation();$('status').textContent='Not available in a Markdown file. Use Convert to NoteMind Note for this.';}},true);
function applyMode(){const on=!!globalThis.NoteMindMode?.markdown?.();if(on===applyMode.applied)return;applyMode.applied=on;document.body?.classList?.toggle('markdown-mode',on);window.notemind.documentMode?.(on);}
function render(text,options={}) { NoteMindImagePreviews.retainMany(tabs.map(tab => tab.doc.assets));return NoteMindDocument.render(text,doc.assets,doc.meta,NoteMindImagePreviews.url,NoteMindImagePreviews.size,globalThis.NoteMindMode?.markdown?.()?{...options,markdownMode:true}:options); }
function renderRich(){if(!globalThis.NoteMindMode?.markdown?.()){rich.__mdModel=null;return render(doc.text);}NoteMindImagePreviews.retainMany(tabs.map(tab => tab.doc.assets));const result=NoteMindDocument.markdownMode.render(doc.text,{assets:doc.assets,imageUrl:NoteMindImagePreviews.url,imageSize:NoteMindImagePreviews.size});rich.__mdModel=result.model;return result.html;}
function visualAccess(){rich.contentEditable=activeTab?.unavailable?'false':'true';$('toolbar').querySelectorAll('button').forEach(b=>b.disabled=false);return true;}
function currentText(){return !visual?sourceBody():richChanged?(globalThis.NoteMindMode?.markdown?.()&&rich.__mdModel?NoteMindDocument.markdownMode.serialize(rich,rich.__mdModel):NoteMindDocument.toMarkdown(rich.innerHTML)):doc.text;}
// The Markdown source view shows the whole file text, front matter and {…} attributes included (docs/NM-FORMAT-v2.md §4). doc.text stays the
// body and doc.meta every value: reading the view parses it back, the Markdown winning, and the meta changes with the text.
const SOURCE_KEYS=['tags','pinned','collapsed','quickReference','frontMatter','imageWidths','graphicsPanes','attachments'];let sourceShown=null;
const sourceIdentity=()=>doc.path&&/\.md$/i.test(doc.path)&&!globalThis.NoteMindMode?.markdown?.()?doc.id:undefined;
function sourceSignature(meta,key){const value=meta?.[key];if(key!=='attachments')return JSON.stringify(value??null);const out={};for(const [name,info] of Object.entries(value||{}))out[name]=[info?.title,info?.reference];return JSON.stringify(out);}
const sourceSignatures=meta=>Object.fromEntries(SOURCE_KEYS.map(key=>[key,sourceSignature(meta,key)]));
function showSource(text=doc.text,{caret=null}={}){if(globalThis.NoteMindMode?.markdown?.()){const view=NoteMindDocument.markdownMode.viewOf(text);source.value=view;sourceShown={doc,value:view,text,signatures:{}};if(caret)source.setSelectionRange(caret[0],caret[1]);return;}const codec=NoteMindDocument.metadata,options={id:sourceIdentity()};source.value=codec.sourceText(text,doc.meta,options);sourceShown={doc,value:source.value,text,signatures:sourceSignatures(doc.meta)};if(caret)source.setSelectionRange(codec.sourceOffset(text,doc.meta,options,caret[0]),codec.sourceOffset(text,doc.meta,options,caret[1]));}
function sourceSelectionBody(){if(globalThis.NoteMindMode?.markdown?.())return [source.selectionStart,source.selectionEnd];const codec=NoteMindDocument.metadata;return [codec.bodyOffset(source.value,source.selectionStart),codec.bodyOffset(source.value,source.selectionEnd)];}
function sourceBody(){
 const shown=sourceShown;if(!shown||shown.doc!==doc){showSource();return doc.text;}
 if(globalThis.NoteMindMode?.markdown?.()){if(source.value===shown.value)return shown.text;const next=NoteMindDocument.markdownMode.fromView(shown.text,source.value);sourceShown={doc,value:source.value,text:next,signatures:{}};return next;}
 // Values changed elsewhere (Tags, folding, a resize, PDF ink) since the view was drawn win over the view's older copy.
 const external=SOURCE_KEYS.filter(key=>sourceSignature(doc.meta,key)!==shown.signatures[key]);
 if(source.value===shown.value){if(external.length)showSource(shown.text,{caret:sourceSelectionBody()});return shown.text;}
 const next=NoteMindDocument.metadata.fromSource(source.value,doc.meta,{assetNames:Object.keys(doc.assets||{})});
 for(const key of external){if(Object.hasOwn(doc.meta||{},key))next.meta[key]=doc.meta[key];else delete next.meta[key];}
 if(!NoteMindDocument.metadata.sameMeta(next.meta,doc.meta))doc.meta=next.meta;
 if(external.length)showSource(next.text,{caret:sourceSelectionBody()});else sourceShown={doc,value:source.value,text:next.text,signatures:sourceSignatures(doc.meta)};
 return next.text;
}
// Caret offsets between the source view and the body (insertions remember body offsets).
function sourceToBody(offset){return visual||globalThis.NoteMindMode?.markdown?.()?offset:NoteMindDocument.metadata.bodyOffset(source.value,offset);}
function bodyToSource(offset){if(visual||globalThis.NoteMindMode?.markdown?.())return offset;const text=currentText();return NoteMindDocument.metadata.sourceOffset(text,doc.meta,{id:sourceIdentity()},offset);}
// The body was replaced at [start,end) by `length` characters (doc.text and doc.meta already updated): redraw, caret kept.
function sourceReplaced(start,end,length){const shift=k=>k<=start?k:k>=end?k+length-(end-start):start+length,[a,b]=sourceSelectionBody();showSource(doc.text,{caret:[shift(a),shift(b)]});}
function sourceCaret(tab=activeTab){const caret=sourceCarets.get(tab),owner=tab===activeTab?doc:tab?.doc;if(caret&&caret.document.deref()===owner&&caret.text===owner.text)return caret;sourceCarets.delete(tab);return null;}
function rememberSourceCaret(){if(activeTab)sourceCarets.set(activeTab,{document:new WeakRef(doc),text:doc.text,start:source.selectionStart,end:source.selectionEnd,direction:source.selectionDirection});}
function refreshEditor({contentChanged=true}={}){
 // The inactive view is disposable; currentText() and doc.text own the text.
 const caret=sourceCaret(),sourceWasHidden=source.hidden;let html=null;
 // A page that cannot be drawn is shown as Markdown. The one of the note before it never stays: it would be saved as this note's text.
 if(visual&&contentChanged)try{html=typeof renderRich==="function"?renderRich():render(doc.text);}catch(error){
  console.error('This Notepad could not be drawn: '+(error?.stack||error));visual=false;if(activeTab)activeTab.visual=false;
  setTimeout(()=>{$('status').textContent='This Notepad is shown as Markdown because its visual view could not be drawn.';});
 }
 if(rich.hidden!==!visual)rich.hidden=!visual;if(source.hidden!==visual)source.hidden=visual;
 if(visual){if(source.textLength!==0)source.value='';if(contentChanged){rich.innerHTML=html;const model=rich.__mdModel;if(model)(window.requestIdleCallback||setTimeout)(()=>{if(rich.__mdModel===model&&!richChanged)NoteMindDocument.markdownMode.baseline(rich,model);});}}
 else{if(rich.firstChild)rich.innerHTML='';if(contentChanged){showSource();if(sourceWasHidden&&caret)source.setSelectionRange(caret.start,caret.end,caret.direction);}}
 richChanged=false;if(contentChanged)window.NoteMindFooter?.update();
}
function switchMode(toVisual) { if (visual === toVisual) return; doc.text = currentText(); sourceCaret(); if(!visual)rememberSourceCaret(); visual = toVisual; refreshEditor(); $('toolbar').hidden = false; $('visual').classList.toggle('selected', visual); $('markdown').classList.toggle('selected', !visual); $('modeLabel').textContent = visual ? 'Visual editor' : 'Markdown editor'; if (visual) visualAccess(); else $('status').textContent = 'Ready'; activeTab.visual=visual; window.NoteMindNotes?.changedView();(visual?rich:source).focus({preventScroll:true}); }

async function save(saveAs=false){if(window.NoteMindNotes)return window.NoteMindNotes.saveActive(saveAs);doc.text=currentText();const tab=activeTab,savedText=doc.text,snapshot={...doc,assets:window.NoteMindDocumentSync?.copyAssets(doc.assets)||{...doc.assets},otherOpenPaths:tabs.filter(t=>t!==tab&&t.doc.path).map(t=>t.doc.path)};const result=await (window.NoteMindDocumentSync?.save||window.notemind.save)(snapshot,saveAs);if(!result)return false;const saved=typeof result==='string'?{...snapshot,path:result}:result;const changed=tab===activeTab?currentText()!==savedText:tab.doc.text!==savedText;tab.doc.path=saved.path;tab.doc.id=saved.id;if(!changed){Object.assign(tab.doc,saved);tab.dirty=false;if(tab===activeTab){dirty=false;refreshEditor();}}else tab.dirty=true;updateTitle();$('status').textContent=changed?'Saved earlier changes':'Saved';return true;}
// Failures nobody can act on (a busy or stale library, a file that is gone) go to the status line; the rest still stop and say what went wrong.
const quietFailure=/library is busy|no longer in the library|no longer there|no such file|ENOENT/i;
async function action(fn,{asked=false}={}) { try { await fn(); } catch (e) { const message=e.message || String(e); window.NoteMindErrors.report(e,{asked:asked&&!quietFailure.test(message)}); } }
window.notemind?.notes?.onStatus?.(text=>{if(typeof text==='string')$('status').textContent=text;});

window.addEventListener('notemind-document-request',()=>{documentSignature='';updateTitle();});
window.addEventListener('notemind-select-tab',e=>{const tab=tabs.find(t=>t.id===e.detail);if(tab)activateTab(tab)});
$('new').onclick = () => addTab({ path: null, text: '', assets: {} });

$('open').onclick = () => action(async () => { const next = await window.notemind.open(); if (next) await addTab(next); });

$('save').onclick = () => action(() => save(),{asked:true}); $('saveAs').onclick = () => action(() => save(true),{asked:true});

$('visual').onclick = () => switchMode(true); $('markdown').onclick = () => switchMode(false);

rich.oninput = () => { richChanged = true; markDirty(); }; source.oninput = markDirty;

rich.addEventListener('paste', event => { if(window.NoteMindTables?.paste(event)){event.preventDefault();return;} if(window.NoteMindClipboard?.paste(event)){event.preventDefault();return;} event.preventDefault(); document.execCommand('insertText', false, event.clipboardData.getData('text/plain')); richChanged=true;markDirty(); });

// Drops are handled by notes-clipboard.js.

function formatText(command){
 if(visual){if(window.NoteMindTables?.formatSelection(command))return;restoreCaret();if(command==='heading')document.execCommand('formatBlock',false,'h1');else document.execCommand(command);richChanged=true;markDirty();return;}
 const start=source.selectionStart,end=source.selectionEnd,value=source.value,selected=value.slice(start,end);
 source.focus();
 if(command==='bold'||command==='italic'){const marker=command==='bold'?'**':'*',text=selected||'text';source.setRangeText(marker+text+marker,start,end,'select');source.setSelectionRange(start+marker.length,start+marker.length+text.length);}
 else {const from=value.lastIndexOf('\n',start-1)+1,next=value.indexOf('\n',end),to=next<0?value.length:next,lines=value.slice(from,to).split('\n'),prefix=command==='heading'?'# ':'- ';source.setRangeText(lines.map(line=>prefix+line).join('\n'),from,to,'select');}
 markDirty();
}
$('toolbar').addEventListener('mousedown',event=>{if(event.target.closest('button'))event.preventDefault();});
document.querySelectorAll('[data-command]').forEach(button=>button.onclick=()=>formatText(button.dataset.command));
// The text style picker is installed by notes-styles.js.

let graphicsEditRun=0,graphicsEditAbort=null;
window.NoteMindReadGraphics=async function(img,signal){
 const sync=window.NoteMindDocumentSync,tab=activeTab,name=img.dataset.asset,expectedData=tab.doc.assets[name],sidecar=tab.doc.assets[name+'.json'],expectedIdentity=sync?.assetIdentity?.(tab.doc.assets,name);
 if(!rich.contains(img)||!Object.hasOwn(tab.doc.assets,name))throw Error('The original picture is no longer open.');
 let captured;
 try{
  captured=sync?.capture({...tab.doc,assets:sync.copyAssets(tab.doc.assets)})||{assets:{...tab.doc.assets}};
  let url=typeof expectedData==='string'?assetUrl(name):'';
  const sheet=!sidecar?null:sync?.isRef?.(sidecar)?await sync.withAssetBytes(captured.assets,name+'.json',{signal},bytes=>NoteMindGraphics.decodeAsync(bytes,{owned:true,signal})):await NoteMindGraphics.decodeBase64Async(sidecar,{signal});
  if(!url&&!sheet&&sync?.isRef?.(expectedData))url=await sync.withAssetBytes(captured.assets,name,{signal},bytes=>{const type=sync.info(captured.assets,name).mime;if(!/^image\//.test(type))throw Error('The original picture is unavailable.');const chunks=[];for(let offset=0;offset<bytes.length;offset+=24576)chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset,offset+24576))));return 'data:'+type+';base64,'+chunks.join('');});
  if(signal?.aborted||!tabs.includes(tab))return null;
  if((expectedIdentity!==undefined?(!Object.hasOwn(tab.doc.assets,name)||sync.assetIdentity(tab.doc.assets,name)!==expectedIdentity):tab.doc.assets[name]!==expectedData)||tab.doc.assets[name+'.json']!==sidecar)throw Error('The original image changed while the drawing was loading. Open it again to edit the current image.');
  return {url,sheet,target:{tabId:tab.id,assetName:name,inkOnly:tab.doc.meta?.graphicsPanes?.[name]?.inkOnly===true,docked:tab.doc.meta?.graphicsPanes?.[name]?.docked,...(expectedIdentity!==undefined?{expectedIdentity}:{expectedData})}};
 }finally{sync?.releaseDocument?.(captured);}
};
async function editGraphics(img) {
 const run=++graphicsEditRun;graphicsEditAbort?.abort();const controller=new AbortController();graphicsEditAbort=controller;
 try{const detail=await window.NoteMindReadGraphics(img,controller.signal);if(!detail||controller.signal.aborted||run!==graphicsEditRun)return false;
  detail.private=!!activeTab.doc.sealed;window.dispatchEvent(new CustomEvent('tablet-edit-image',{detail}));if($('pane').hidden)$('paneToggle').click();return true;
 }catch(error){if(controller.signal.aborted)return false;throw error;}finally{if(graphicsEditAbort===controller)graphicsEditAbort=null;}
}
function insertAsset(name, data, sheet=null, sidecar=null,sidecarChunks=null,imageChunks=null,inkOnly=false,docked=undefined,displayWidth=undefined) {
 if(doc.path&&!/\.(nm|wm|md)$/i.test(doc.path)){alert('Save as a .nm or .md Notepad before adding graphics.');return false;}
 if(visual&&rich.contentEditable!=='true')return false;
 let assets={[name]:data};if(imageChunks)window.NoteMindDocumentSync?.hint(assets,name,data,imageChunks);if(sidecar){assets[name+'.json']=sidecar;window.NoteMindDocumentSync?.hint(assets,name+'.json',sidecar,sidecarChunks)}else if(sheet)assets[name+'.json']=NoteMindGraphics.encodeBase64(sheet);
 // A picture the note has already is shown once more, as it is; any other goes in under a name that is free.
 const again=!sheet&&!sidecar&&Object.hasOwn(doc.assets||{},name)&&doc.assets[name]===data;
 if(!again){const sync=window.NoteMindDocumentSync,put=window.NoteMindAssetName.place(doc,{assets},(from,to,moved)=>{const chunks=sync?.assetChunks?.(assets,from);if(chunks)sync.hint(moved,to,moved[to],chunks);});assets=put.assets;name=put.names.get(name)??name;}
 window.NoteMindAssetAdmission?.admit(doc.assets,{add:assets,chunks:(owned,key)=>window.NoteMindDocumentSync?.assetChunks(owned,key)});if(visual){restoreCaret();if(!getSelection()?.rangeCount)throw Error('Choose an insertion point in the Notepad.');}window.NoteMindHistory?.initialize(activeTab);for(const[key,value]of Object.entries(assets))Object.defineProperty(doc.assets,key,{value,enumerable:true,writable:true,configurable:true});window.NoteMindDocumentSync?.copyHints(assets,doc.assets);doc.meta ||= {};doc.meta.graphicsPanes ||= {};Object.defineProperty(doc.meta.graphicsPanes,name,{value:{version:1,...(again?doc.meta.graphicsPanes[name]:{}),...(inkOnly?{inkOnly:true}:{}),...(typeof docked==='boolean'?{docked}:{})},enumerable:true,writable:true,configurable:true});
 if(displayWidth!==undefined){const width=NoteMindDocument.imageWidth(displayWidth);if(width)doc.meta.imageWidths={...doc.meta.imageWidths,[name]:width};}
 const text='\n\n!['+(sheet||sidecar?'Drawing':'Image')+']('+name+')\n\n';
 if(visual){
	restoreCaret();
	const selection=getSelection(),range=selection.getRangeAt(0);
	const node=range.endContainer.nodeType===1?range.endContainer:range.endContainer.parentElement;
	const tail=node===rich&&range.endOffset>0?rich.childNodes[range.endOffset-1]:null;
	const block=node.closest?.('p,h1,h2,h3,h4,h5,h6,blockquote,pre,ul,ol')||
		(tail?.nodeType===1&&tail.hasAttribute('data-editor-tail')?tail:null);
	// Replace the empty insertion line instead of leaving it between successive pictures.
	const empty=block?.matches('p')&&!block.textContent.trim()&&
		[...block.childNodes].every(child=>child.nodeType===3||child.nodeName==='BR');
	if(block&&rich.contains(block)){
		range.setStartAfter(block);
		range.collapse(true);
		if(empty)block.remove();
	}else range.collapse(false);
	const fragment=range.createContextualFragment(render(text)+'<p data-editor-tail><br></p>');
	const last=fragment.lastChild;
	range.insertNode(fragment);
	range.selectNodeContents(last);
	range.collapse(true);
	selection.removeAllRanges();
	selection.addRange(range);
	carets.set(activeTab.id,range.cloneRange());
	richChanged=true;
	window.NoteMindPicture?.clear?.();
 }
 else source.setRangeText(text,source.selectionStart,source.selectionEnd,'end');
 markDirty();return true;
}

$('insertImage').onclick = () => action(async () => { const target=window.NoteMindNotes?.captureInsertion();const image = await(window.NoteMindDocumentSync?.image?window.NoteMindDocumentSync.image():window.notemind.image()); if(image){const chunks=image.assets&&window.NoteMindDocumentSync?.assetChunks(image.assets,image.name);if(target)window.NoteMindNotes.insertAssetFor(target,image.name,image.data,null,null,null,chunks);else insertAsset(image.name,image.data,null,null,null,chunks);} });

$('run').onclick = () => action(async () => { const target = activeTab; if (!/\.(py|c|cc|cpp|cxx|rs)$/i.test(target.doc.path||'') && window.NoteMindCode?.runActive?.()) return; if (!target.doc.path || !/\.(py|c|cc|cpp|cxx|rs)$/i.test(target.doc.path)) { alert('Save this document as a .py, .c, .cpp or .rs file before running it.'); return; } if (target.dirty && !await save()) return; if (target.dirty) { alert('The document changed while it was being saved. Save it again before running.'); return; } $('output').hidden = false; $('outputText').textContent = 'Running…'; const result = await window.notemind.runCode(target.doc.path); $('outputText').textContent = `${result.output}\n[Exit: ${result.code ?? 'could not start'}]`; },{asked:true});

$('closeOutput').onclick = () => $('output').hidden = true; $('paneToggle').onclick = () => { $('pane').hidden = !$('pane').hidden; window.dispatchEvent(new CustomEvent('tablet-visibility', { detail: !$('pane').hidden })); };

window.addEventListener('tablet-insert', e => {try{const {insertion,name,data,sheet,sidecar,sidecarChunks,inkOnly,docked,displayWidth}=e.detail,flat=markdownDoc(insertion?.tab?.doc||doc),args=flat?[name,data]:[name,data,sheet,sidecar,sidecarChunks];
 // A Markdown file holds the picture only; the strokes stay on the drawing sheet, which says so.
 if(flat){if(sheet||sidecar)setTimeout(()=>window.NoteMindFooter?.tell('Added as a picture. Its strokes stay on the drawing sheet.'));}else if(inkOnly===true||typeof docked==='boolean'||displayWidth!==undefined)args.push(null,inkOnly===true,docked,displayWidth);const ok=insertion?window.NoteMindNotes.insertAssetFor(insertion,...args):insertAsset(...args);if(ok===false)e.preventDefault();}catch(error){e.preventDefault();alert(error.message);}});

// A file that is gone is not an error to click through: its row leaves the lists and the status line says so.
async function forgetMissingFile(file){
 if(typeof file!=='string'||!file)return false;
 const gone=await window.notemind.notes.forgetMissing(file).catch(()=>false);
 if(!gone)return false;
 $('status').textContent='"'+NoteMindNames.pathName(file)+'" is no longer there. It was removed from the list.';
 window.dispatchEvent(new CustomEvent('notemind-file-missing',{detail:file}));
 return true;
}
async function openPathRequest(file) { try { const found = tabs.find(tab => tab.doc.path && notePathKey(tab.doc.path) === notePathKey(file)); if (found) activateTab(found); else { const next = await window.notemind.openPath(file); if (next?.workspace) await window.notemind.workspaceWindow(next.workspace); else { await addTab(next); window.notemind.remember?.(String(file)).catch(() => {}); offerConversion(next); } } } catch (error) { if (await forgetMissingFile(file)) return; throw error; } }
window.addEventListener('notemind-open-path', e => { pinTab(tabs.find(tab => tab.doc.path && notePathKey(tab.doc.path) === notePathKey(e.detail))); return action(() => openPathRequest(e.detail)); });
// A sidebar click shows at once, before the file is read: the clicked row is marked open and the title names the note. Returns
// a function that settles it (opened: the tab switch redraws the tree; failed: the rows and title are put back), or null.
function showOpening(path, record) {
 const rows = [...document.querySelectorAll('#sidebarTree .tree-row')], key = path ? notePathKey(path) : null;
 const target = rows.filter(row => key ? row.dataset.path && notePathKey(row.dataset.path) === key : record?.id && row.dataset.noteId === record.id);
 if (!target.length) return null;
 const wasOpen = rows.filter(row => row.classList.contains('open'));
 for (const row of wasOpen) if (!target.includes(row)) row.classList.remove('open');
 for (const row of target) row.classList.add('open', 'opening');
 const name = path ? NoteMindNames.pathName(path) : record?.title;
 if (name) $('title').textContent = name;
 return opened => {
  for (const row of target) { row.classList.remove('opening'); if (!opened && !wasOpen.includes(row)) row.classList.remove('open'); }
  if (!opened) { for (const row of wasOpen) if (row.isConnected) row.classList.add('open'); updateTitle(); }
 };
}
// A preview tab: what a sidebar click opens. The next sidebar click reuses it; it stays (becomes an ordinary tab) once the note is
// edited, its row is clicked again, or its tab is double-clicked. Opening by any other way gives an ordinary tab.
function pinTab(tab) { if (tab?.preview) { tab.preview = false; tabSignature = ''; drawTabs(); } }
window.addEventListener('notemind-open-preview', e => action(async () => {
 const {path = null, record = null} = e.detail || {};
 const same = tab => path ? tab.doc.path && notePathKey(tab.doc.path) === notePathKey(path) : tab.doc.id === record?.id;
 const found = tabs.find(same);
 if (found) { pinTab(found); activateTab(found); return; }
 const before = new Set(tabs), old = tabs.find(tab => tab.preview);
 // The click is painted in the next frame (nothing below blocks the page), the note's text when it has been read.
 const settle = showOpening(path, record);
 try { if (path) await openPathRequest(path); else await window.NoteMindNotes.openRecord(record); }
 finally { settle?.(tabs.some(tab => same(tab) && tab === activeTab)); }
 const opened = tabs.find(tab => !before.has(tab) && same(tab));
 if (!opened) return;
 opened.preview = true; tabSignature = ''; drawTabs();
 if (old && old !== opened && tabs.includes(old) && old.preview && (!old.dirty || !old.doc.path)) await closeTab(old, {confirmed: true});
}));

const startupOpenRequests=[];
const openRequestedFile=file=>window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:file}));
window.notemind.onOpenRequest?.(file=>window.NoteMindNotes?.ready?openRequestedFile(file):startupOpenRequests.push(file));
window.addEventListener('notes-ready',()=>{for(const file of startupOpenRequests.splice(0))openRequestedFile(file);});

window.addEventListener('notemind-new-in-folder', e => addTab({ path: null, text: '', assets: {}, initialFolder: e.detail.folder }));

function belongsTo(file, folder) { const norm = notePathKey; const a = norm(file), b = norm(folder); return a === b || a.startsWith(b + '/'); }

function removeTrashedTabs(affected) {
 window.NoteMindNotepadHistory?.forget(affected);
 const index=tabs.indexOf(activeTab),wasActive=affected.includes(activeTab);
 tabs=tabs.filter(tab=>!affected.includes(tab));
 for(let i=closedTabs.length-1;i>=0;i--)if(affected.some(tab=>tab.doc.path&&belongsTo(closedTabs[i],tab.doc.path)))closedTabs.splice(i,1);
 if(wasActive){activeTab=null;if(!tabs.length)addTab({path:null,text:'',assets:{}},{placeholder:true});else activateTab(tabs[Math.min(index,tabs.length-1)]);}else updateTitle();
}

window.addEventListener('notemind-path-renamed', e => { const { from, to } = e.detail; for (const tab of tabs) if (tab.doc.path && belongsTo(tab.doc.path, from)) tab.doc.path = to + tab.doc.path.slice(from.length); closedTabs.forEach((file, i) => { if (belongsTo(file, from)) closedTabs[i] = to + file.slice(from.length); }); updateTitle(); });

window.notemind.onMenu?.(id => { if (!document.dispatchEvent(new CustomEvent('notemind-command',{detail:id,bubbles:true,cancelable:true}))) return; const button = $(id); if (button && !button.disabled) button.click(); });

const startupTabs=(()=>{try{return JSON.parse(localStorage.getItem('notemind.tabs')||'null')}catch{return null}})();

addTab(doc);

window.addEventListener('DOMContentLoaded',()=>window.NoteMindNotes.startup(startupTabs));



window.addEventListener('notemind-command',e=>{const id=e.detail;if(id==='closeTab')requestCloseTab(activeTab);if(id==='pythonSetup')window.NoteMindCodeEnvironments?.open();});

document.addEventListener('keydown',e=>{if(e.defaultPrevented||e.isComposing||e.keyCode===229||!(e.ctrlKey||e.metaKey))return;if(e.key==='Tab'){e.preventDefault();activateTab(tabs[(tabs.indexOf(activeTab)+(e.shiftKey?tabs.length-1:1))%tabs.length]);}if(e.shiftKey&&e.key.toLowerCase()==='t'&&closedTabs.length){e.preventDefault();window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:closedTabs.pop()}));}});



function moveTab(tab,by){const i=tabs.indexOf(tab),j=i+by;if(j>=0&&j<tabs.length){[tabs[i],tabs[j]]=[tabs[j],tabs[i]];updateTitle();}}

rich.addEventListener('contextmenu',event=>{
 const img=event.target.closest('img[data-asset]');
 if(!img)return;
 event.preventDefault();
 const x=event.clientX,y=event.clientY;
 const picture=window.NoteMindPicture,selection=picture.cleanupSelection?.(img);
 if(selection?.length>1){
  window.notemindMenu([{label:'Adjust Paper Cleanup…',run:()=>picture.adjustCleanup(selection)}],x,y,
   {label:`Actions for ${selection.length} selected pictures`});
  return;
 }
 if(globalThis.NoteMindMode?.markdown?.()){window.notemindMenu([{label:'Read Text',run:()=>readDocumentImage(img)},{label:'Copy Image',run:()=>copyDocumentImage(img)}],x,y);return;}
 const items=[
  {label:'Resize, Rotate or Crop…',run:()=>picture.edit(img)},
  {label:'Display Size…',run:()=>picture.editSize(img)},
  {label:'Edit with Tablet',run:()=>editGraphics(img)}
 ];
 if(picture.canCleanInPlace(img))items.push(
  {label:'Clean Up Paper in Place',run:()=>picture.cleanInPlace(img)},
  {label:'Adjust Paper Cleanup…',run:()=>picture.adjustCleanup(img)}
 );
 items.push(
  {label:'Clean up paper for Tablet…',run:()=>window.notemindMenu(window.NoteMindTabletPaper.colours.map(choice=>({
   label:choice.label+' paper',run:()=>picture.cleanForTablet(img,choice.value)
  })),x,y)},
  {label:'Read Text',run:()=>readDocumentImage(img)},
  {label:'Copy Image',run:()=>copyDocumentImage(img)}
 );
 window.notemindMenu(items,x,y);
});

window.NoteMindReplaceGraphics=(target,detail)=>window.dispatchEvent(new CustomEvent('tablet-replace',{cancelable:true,detail:{...detail,target}}));
// Save (or Save to Original) while a linked drawing has focus is taken by the drawing pane, which updates the Notepad and flushes it here. A flush of an
// open .nm writes only its working copy (docs/NM-FORMAT-v2.md 7.3), so a flush that follows an explicit Save writes the file, as
// Save does everywhere else.
let explicitSaveAt=0;
window.addEventListener('notemind-command',e=>{if(e.detail==='save')explicitSaveAt=Date.now();},true);
window.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&e.key?.toLowerCase()==='s')explicitSaveAt=Date.now();},true);
document.addEventListener('click',e=>{if(e.target?.closest?.('[data-bar=pane-save-original]'))explicitSaveAt=Date.now();},true);   // the pane menu's Save to Original
window.NoteMindFlushGraphics=async target=>{
 const tab=tabs.find(item=>item.id===target.tabId);
 if(!tab)throw Error('The original Notepad is no longer open.');
 await window.NoteMindNotes.flushTarget({tab},{requireDurable:true});
 if(tab.doc.path&&tab.dirty&&tab.saveError)throw Error(tab.saveError);
 if(Date.now()-explicitSaveAt<15000&&tab.doc.path&&/\.(nm|wm)$/i.test(tab.doc.path)){explicitSaveAt=0;await window.NoteMindNotes.saveTab(tab);}
};

window.addEventListener('tablet-replace',e=>{const {target,data,name}=e.detail;const tab=tabs.find(t=>t.id===target.tabId);rememberCurrent();const normalized=NoteMindDocument.md.normalizeLink(target.assetName),used=tab&&NoteMindDocument.md.parse(tab.doc.text,{}).some(token=>(token.children||[]).some(child=>child.type==='image'&&child.attrGet('src')===normalized));if(!tab||!Object.hasOwn(tab.doc.assets,target.assetName)||!used||(target.expectedIdentity!==undefined?window.NoteMindDocumentSync?.assetIdentity?.(tab.doc.assets,target.assetName)!==target.expectedIdentity:target.expectedData!==undefined&&tab.doc.assets[target.assetName]!==target.expectedData)){e.preventDefault();alert('The original image has changed or is no longer open. Insert as a new image instead.');return;}const oldName=target.assetName,next={...tab.doc,text:NoteMindReferenceRewrite(NoteMindDocument.md,tab.doc.text,{[oldName]:name}),assets:window.NoteMindDocumentSync?.copyAssets(tab.doc.assets)||{...tab.doc.assets},meta:{...tab.doc.meta,graphicsPanes:{...tab.doc.meta?.graphicsPanes}}};Object.defineProperty(next.assets,name,{value:data,enumerable:true,writable:true,configurable:true});if(e.detail.sidecar){next.assets[name+'.json']=e.detail.sidecar;window.NoteMindDocumentSync?.hint(next.assets,name+'.json',e.detail.sidecar,e.detail.sidecarChunks)}else if(e.detail.sheet)next.assets[name+'.json']=NoteMindGraphics.encodeBase64(e.detail.sheet);const width=next.meta.imageWidths?.[oldName]&&NoteMindDocument.imageWidth(next.meta.imageWidths[oldName]);if(width){next.meta.imageWidths={...next.meta.imageWidths,[name]:width};delete next.meta.imageWidths[oldName];}delete next.meta.graphicsPanes[oldName];Object.defineProperty(next.meta.graphicsPanes,name,{value:{version:1,...(target.inkOnly?{inkOnly:true}:{}),...(typeof target.docked==='boolean'?{docked:target.docked}:{})},enumerable:true,writable:true,configurable:true});let kept,nextIdentity;try{kept=window.NoteMindPruneReplacedAssets?.(NoteMindDocument.md,next,oldName)||next;window.NoteMindDocumentSync?.copyHints(next.assets,kept.assets);window.NoteMindAssetAdmission?.admit(kept.assets,{chunks:(owned,key)=>window.NoteMindDocumentSync?.assetChunks(owned,key)});if(target.expectedIdentity!==undefined)nextIdentity=window.NoteMindDocumentSync.assetIdentity(kept.assets,name);}catch(error){e.preventDefault();alert(error.message);return;}window.NoteMindHistory?.initialize(tab);Object.assign(tab.doc,{text:next.text,assets:kept.assets,meta:kept.meta});target.assetName=name;if(target.expectedIdentity!==undefined){target.expectedIdentity=nextIdentity;delete target.expectedData;}else target.expectedData=data;tab.dirty=true;if(tab===activeTab){dirty=true;refreshEditor();}updateTitle();window.NoteMindNotes?.changed(tab);});



window.addEventListener('notemind-keep-drawing',e=>{try{const target=e.detail.insertion,owner=target?.tab?.doc||doc;if(owner.path&&!/\.(nm|wm)$/i.test(owner.path))throw Error('Save as a .nm Notepad before keeping a drawing.');const name='assets/drawing-'+Date.now()+'.svg';if(target)window.NoteMindNotes.insertAssetFor(target,name,e.detail.svg,e.detail.sheet,e.detail.sidecar,e.detail.sidecarChunks);else{insertAsset(name,e.detail.svg,e.detail.sheet,e.detail.sidecar,e.detail.sidecarChunks);markDirty();}}catch(error){e.preventDefault();alert(error.message)}});

window.notemind.onPythonOutput(text=>{if($('outputText').textContent==='Running…')$('outputText').textContent='';$('outputText').textContent=($('outputText').textContent+text).slice(-1000000);$('output').scrollTop=$('output').scrollHeight;});$('stopPython').onclick=()=>window.notemind.stopPython();

window.addEventListener('notemind-command',e=>{if(e.detail==='moveTabLeft')moveTab(activeTab,-1);if(e.detail==='moveTabRight')moveTab(activeTab,1);if(e.detail==='cleanAssets'){const text=currentText(),kept=window.NoteMindPruneReplacedAssets(NoteMindDocument.md,{...doc,text},Object.keys(doc.assets)),unused=kept.removed;if(!unused.length){$('status').textContent='No unused images.';return;}if(confirm('Remove '+unused.length+' unused image files from this Notepad? Save to keep the change.')){for(const name of unused)delete doc.assets[name];doc.meta=kept.meta;markDirty();}}});

$('documentTabs').onwheel=e=>{e.currentTarget.scrollLeft+=e.deltaY};


rich.addEventListener('click',e=>{const b=e.target.closest('[data-edit-graphics]');if(!b)return;e.preventDefault();const img=b.parentElement.querySelector('img[data-asset]');if(img)action(()=>editGraphics(img));});
// New drawing: a blank drawing block at the caret, opened at once in the Drawing pane.
window.addEventListener('notemind-command',e=>{if(e.detail!=='newDrawing')return;action(async()=>{
 const name='assets/drawing-'+Date.now()+'.svg',data=btoa('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"></svg>'),sheet={name:'Drawing',aspect:1.5,strokes:[]};
 const target=window.NoteMindNotes?.captureInsertion?.(),inserted=target?window.NoteMindNotes.insertAssetFor(target,name,data,sheet):insertAsset(name,data,sheet);if(!inserted)return;
 await new Promise(r=>requestAnimationFrame(()=>r()));const img=[...rich.querySelectorAll('img[data-asset]')].find(n=>n.dataset.asset===name);if(img)await editGraphics(img);
});});

// Convert to NoteMind note (docs/NM-FORMAT-v2.md §8.1 rule 6): the .md and its folder stay as they are; the new .nm opens.
async function convertToNote(tab=activeTab){
 if(!markdownDoc(tab.doc))return false;
 if(tab.dirty&&!await window.NoteMindNotes.saveTab(tab,false))return false;
 const file=await window.notemind.convertMarkdownToNote(tab.doc.path);if(!file)return false;
 window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:file}));return true;
}
window.addEventListener('notemind-command',e=>{if(e.detail==='convertToNote')action(()=>convertToNote());});
// An older NoteMind's <name>.assets/notemind.json beside a .md: offered once per file, never read as metadata.
function offerConversion(next){
 const file=next?.path;if(!file||!markdownDoc(next))return;
 let offered;try{offered=new Set(JSON.parse(localStorage.getItem('notemind.convertOffered')||'[]'));}catch{offered=new Set();}
 const key=notePathKey(file);if(offered.has(key))return;
 window.notemind.markdownCompanion?.(file).then(found=>{if(!found)return;offered.add(key);try{localStorage.setItem('notemind.convertOffered',JSON.stringify([...offered].slice(-500)));}catch{}
  if(confirm('This Markdown file has drawings or settings saved by an older NoteMind. They are not shown or edited in a Markdown file.\n\nConvert it to a NoteMind note? The Markdown file and its folder stay as they are.')){const tab=tabs.find(t=>t.doc.path&&notePathKey(t.doc.path)===key);if(tab)action(()=>convertToNote(tab));}}).catch(()=>{});
}
