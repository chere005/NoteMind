(() => {
 const types={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp','image/bmp':'bmp','image/avif':'avif','image/svg+xml':'svg'};
 const openable=/\.(nm|wm|nmpr|wmpr|md|markdown|txt|py|c|h|cc|cpp|cxx|hpp|hh|rs|docx|pdf)$/i;
 let serial=0,internal=false;
 const readBase64=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
 const say=message=>{$('status').textContent=message;};
 // Markdown that no reader of a page sees (definitions, comments) travels in the page's comments and in these attributes. Only the app's
 // own page may carry it, so a page from elsewhere loses them before it is read.
 const HIDDEN=/^data-(?:nm-|md-|(?:footnote-source|info)$)/;
 function dropComments(root){const walk=root.ownerDocument.createTreeWalker(root,128),comments=[];while(walk.nextNode())comments.push(walk.currentNode);for(const comment of comments)comment.remove();return root;}
 function foreign(root){
  dropComments(root);
  for(const node of root.querySelectorAll('*'))for(const {name} of [...node.attributes])if(HIDDEN.test(name))node.removeAttribute(name);
  return root;
 }
 // Many pages show code in a <pre> without a <code>. It gets one, or its lines would run together. Lines that are blocks of
 // their own stay as they are, and a table cell cannot hold a code block.
 function codeLines(root){
  for(const pre of Array.from(root.querySelectorAll('pre')))if(!pre.closest('td,th')&&!pre.querySelector('code,table,pre,div,p,ul,ol')&&/\S/.test(pre.textContent)){
   for(const br of Array.from(pre.querySelectorAll('br')))br.replaceWith('\n');
   const code=root.ownerDocument.createElement('code');code.append(...pre.childNodes);pre.append(code);
  }
  return root;
 }
 // An HTML-only clipboard (no plain text beside it) becomes Markdown; pictures, scripts and styles are left out.
 // Google Docs puts a whole page into a <b> of normal weight, which is no bold.
 function markdownFromHtml(html){const parsed=new DOMParser().parseFromString(html,'text/html');parsed.querySelectorAll('b[style*="font-weight:normal"]').forEach(n=>n.replaceWith(...n.childNodes));parsed.querySelectorAll('script,style,img,iframe,object,link,meta').forEach(n=>n.remove());parsed.querySelectorAll('[data-image-source]').forEach(n=>n.removeAttribute('data-image-source'));return NoteMindDocument.toMarkdown(foreign(codeLines(parsed.body))).trim();}
 // Pictures from one Notepad's paste or drop go in one at a time, in order; a paste that arrives while an earlier one is still
 // reading continues at the earlier one's insertion point instead of capturing the same stale caret.
 const flights=new Map(),handled=new WeakSet();
 async function insertImages(files,target=window.NoteMindNotes.captureInsertion()){
  for(const file of files){
   const stem=(file.name||'pasted-image').replace(/\.[^.]+$/,'').replace(/[^a-zA-Z0-9._-]/g,'-')||'pasted-image';
   const blob=window.NoteMindPasteImage&&file.size>=window.NoteMindPasteImage.KEEP_BELOW?await window.NoteMindPasteImage.prepare(file):file,extension=types[blob.type]||types[file.type];
   if(!window.NoteMindNotes.insertAssetFor(target,'assets/'+Date.now()+'-'+(serial++)+'-'+stem+'.'+extension,await readBase64(blob)))return;
  }
 }
 function queueImages(files){
  const captured=window.NoteMindNotes.captureInsertion(),tab=captured.tab,busy=flights.get(tab),flight=busy||{target:captured,tail:null,count:0};
  flights.set(tab,flight);flight.count++;
  const run=busy?flight.tail.then(()=>insertImages(files,flight.target)):insertImages(files,flight.target);
  flight.tail=run.catch(()=>{});
  return run.finally(()=>{if(--flight.count===0&&flights.get(tab)===flight)flights.delete(tab);});
 }

 // Copying a selection that holds pictures keeps them: the clipboard names a record of the selection's Markdown and assets,
 // and pasting copies those assets into the target Notepad under fresh names.
 const clipType='application/x-notemind-clip',clips=new Map();
 const hasPicture=()=>!!window.NoteMindPicture?.selected?.();
 function clipRange(){
  const picture=window.NoteMindPicture?.selected?.();
  if(picture){const range=document.createRange();range.selectNode(picture.closest('.graphics-pane')||picture);return range;}
  const selection=getSelection();
  if(!selection.rangeCount||selection.isCollapsed)return null;
  const range=selection.getRangeAt(0);
  return rich.contains(range.commonAncestorContainer)?range:null;
 }
 function copyPictures(event){
  if(event.defaultPrevented||!visual||rich.contentEditable!=='true')return false;
  const range=clipRange();if(!range)return false;
  const holder=document.createElement('div');holder.appendChild(range.cloneContents());
  const images=[...holder.querySelectorAll('img[data-asset]')].filter(image=>!image.closest('.attachment-card'));
  if(!images.length)return false;
  const names=[...new Set(images.map(image=>image.getAttribute('data-asset')))].filter(name=>Object.hasOwn(doc.assets,name));
  if(!names.length)return false;
  const sidecars=names.map(name=>name+'.json').filter(name=>Object.hasOwn(doc.assets,name)),all=[...names,...sidecars];
  const panes={},widths={};
  for(const name of names){const pane=doc.meta?.graphicsPanes?.[name],width=doc.meta?.imageWidths?.[name];if(pane)panes[name]={...pane};if(width)widths[name]=width;}
  holder.querySelectorAll('[data-editor-control],button').forEach(node=>node.remove());
  const markdown=NoteMindDocument.toMarkdown(holder.innerHTML).trim(),token=crypto.randomUUID();
  clips.set(token,{markdown,assets:window.NoteMindDocumentSync?.copyAssets?window.NoteMindDocumentSync.copyAssets(doc.assets,all):Object.fromEntries(all.map(name=>[name,doc.assets[name]])),names,panes,widths});
  while(clips.size>8)clips.delete(clips.keys().next().value);
  // What goes to other programs holds what is seen; the hidden lines stay with the record.
  const seen=dropComments(holder.cloneNode(true)),plain=NoteMindDocument.toMarkdown(seen.innerHTML).trim().replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/\n{3,}/g,'\n\n').trim();
  event.clipboardData.setData('text/plain',plain);
  event.clipboardData.setData('text/html','<div data-notemind-clip="'+token+'">'+seen.innerHTML+'</div>');
  event.clipboardData.setData(clipType,token);
  event.preventDefault();
  return true;
 }
 // A picture that was cut leaves its note's file when that note is saved: the clip takes its own copy, for a paste after the note is closed.
 async function ownCut(clip){
  const sync=window.NoteMindDocumentSync;
  for(const [name,data] of Object.entries(clip.assets))if(sync?.isRef?.(data))
   clip.assets[name]=await sync.withAssetBytes(clip.assets,name,{},bytes=>NoteMindGraphics.bytesBase64(bytes));
 }
 function insertClip(clip,target=window.NoteMindNotes.captureInsertion()){
  const sync=window.NoteMindDocumentSync,assets={},graphics=[];let markdown=clip.markdown;
  for(const name of clip.names){
   const extension=/\.[^./]+$/.exec(name)?.[0]||'',stem=name.replace(/^.*\//,'').replace(/\.[^.]+$/,'').replace(/^\d+-\d+-/,'').replace(/[^a-zA-Z0-9._-]/g,'-')||'image';
   const next='assets/'+Date.now()+'-'+(serial++)+'-'+stem+extension;
   for(const suffix of ['','.json'])if(Object.hasOwn(clip.assets,name+suffix)){
    const data=assets[next+suffix]=clip.assets[name+suffix],chunks=sync?.assetChunks?.(clip.assets,name+suffix);
    if(chunks)sync.hint(assets,next+suffix,data,chunks);
   }
   for(const form of new Set([name,NoteMindDocument.md.normalizeLink(name)]))markdown=markdown.split('('+form+')').join('('+next+')');
   if(clip.panes[name]||clip.widths[name])graphics.push({name:next,pane:clip.panes[name],width:clip.widths[name]});
  }
  const alone=!/\S/.test(markdown.replace(/!\[[^\]]*\]\([^)]*\)/g,''));
  return window.NoteMindNotes.insertMarkdownFor(target,alone?'\n\n'+markdown+'\n\n':markdown,{assets,graphics,inline:!alone&&!/\n/.test(markdown)});
 }
 rich.addEventListener('copy',event=>{copyPictures(event);});
 rich.addEventListener('cut',event=>{if(!copyPictures(event))return;void ownCut([...clips.values()].at(-1)).catch(()=>{});window.NoteMindImageGaps?.removeSelection?.();});
 const insertHtml=html=>{const markdown=markdownFromHtml(html);if(markdown)window.NoteMindWriting.insertMarkdown(markdown);return !!markdown;};
 const clipOf=data=>clips.get(/data-notemind-clip="([\w-]+)"/.exec(data.getData('text/html'))?.[1]||data.getData(clipType));
 // True when the clipboard was handled here; plain text and single tables stay with the editor's own paste.
 function paste(event){
  const data=event.clipboardData,text=data.getData('text/plain'),html=data.getData('text/html'),images=[...data.files].filter(file=>types[file.type]);
  if(handled.has(event))return true;
  const clip=clipOf(data);
  if(clip){handled.add(event);try{insertClip(clip);}catch(error){say(error.message);}return true;}
  if(!text&&images.length){handled.add(event);queueImages(images).catch(error=>say(error.message));return true;}
  if(!text&&html)return insertHtml(html);
  return false;
 }
 function caretAt(event){const range=document.caretRangeFromPoint?.(event.clientX,event.clientY);if(range&&rich.contains(range.startContainer)){const selection=getSelection();selection.removeAllRanges();selection.addRange(range);}}
 // Files dropped on the page: pictures go in, notes and documents open. Text dragged inside the editor moves as usual.
 function drop(event){
  const files=[...event.dataTransfer.files];
  if(files.length){
   event.preventDefault();if(event.currentTarget===rich)caretAt(event);
   const images=files.filter(file=>types[file.type]);
   if(images.length)queueImages(images).catch(error=>say(error.message));
   for(const file of files.filter(file=>!types[file.type])){const path=window.notemind.pathForFile?.(file);if(path&&openable.test(path))window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:path}));}
   return;
  }
  if(internal){internal=false;return;}
  event.preventDefault();
  const text=event.dataTransfer.getData('text/plain'),html=event.dataTransfer.getData('text/html');
  if(event.currentTarget===rich)caretAt(event);
  if(text){if(visual)document.execCommand('insertText',false,text);else source.setRangeText(text,source.selectionStart,source.selectionEnd,'end');richChanged=visual||richChanged;markDirty();}
  else if(html)insertHtml(html);
 }
 const native=action=>{(visual?rich:source).focus();return window.notemind.editNative(action).catch(error=>say(error.message));};
 const selectAll=()=>visual&&rich.contentEditable==='true'?window.NoteMindPicture.selectAll():native('selectAll');
 window.addEventListener('notemind-command',event=>{
  if(event.detail!=='selectAll')return;
  if(document.activeElement===rich&&rich.contentEditable==='true')selectAll();
  else window.notemind.editNative('selectAll').catch(error=>say(error.message));
 });
 const hasSelection=()=>visual?!getSelection().isCollapsed||hasPicture():source.selectionStart!==source.selectionEnd;
 // The word under the pointer, when the spell checker does not know it.
 function misspelled(event,spelling){
  if(!visual||!window.notemind.spell||event.target.closest('[spellcheck=false]'))return null;
  const selection=getSelection();
  if(spelling?.word && selection.rangeCount && selection.toString()===spelling.word && rich.contains(selection.anchorNode)){
   return {word:spelling.word,range:selection.getRangeAt(0).cloneRange()};
  }
  const range=document.caretRangeFromPoint?.(event.clientX,event.clientY);if(!range||range.startContainer.nodeType!==3||!rich.contains(range.startContainer))return null;
  const text=range.startContainer.data,letter=/[\p{L}'’]/u;let start=range.startOffset,end=start;
  while(start>0&&letter.test(text[start-1]))start--;while(end<text.length&&letter.test(text[end]))end++;
  const word=text.slice(start,end);
  if(!word||(word!==spelling?.word&&!window.notemind.spell.misspelled(word)))return null;
  range.setEnd(range.startContainer,end);range.setStart(range.startContainer,start);
  return {range,word};
 }
 function items(event,spelling){
  const list=[],hit=misspelled(event,spelling);
  if(hit){
   const suggestions=spelling?.word===hit.word && spelling.suggestions?.length
    ? spelling.suggestions : window.notemind.spell.suggest(hit.word);
   for(const suggestion of suggestions.slice(0,5))list.push({label:suggestion,run:()=>{
    const {range,word}=hit;
    if(!rich.contains(range.startContainer)||range.toString()!==word)return;
    rich.focus();
    const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    document.execCommand('insertText',false,suggestion);richChanged=true;markDirty();
   }});
   if(!suggestions.length)list.push({label:'No suggestions',disabled:true});
   list.push({label:'Add to Dictionary',run:()=>window.notemind.addToDictionary(hit.word)},'-');
  }
  const selected=hasSelection();
  list.push({label:'Cut',disabled:!selected,run:()=>native('cut')},{label:'Copy',disabled:!selected,run:()=>native('copy')},
   {label:'Copy as Markdown',title:selected?'Copy the selection as Markdown':'Copy the whole Notepad as Markdown',run:copyMarkdown},
   {label:'Paste',run:()=>native('paste')},{label:'Select All',run:selectAll},'-');
  return list;
 }
 // Copy as Markdown: the selection, or the whole Notepad when nothing is selected. The rendered page uses the same Markdown the
 // Notepad saves; the source view copies its text as it is.
 function markdownToCopy(){
  if(!visual){const {selectionStart:start,selectionEnd:end,value}=source;return start!==end?value.slice(start,end):value;}
  const range=clipRange();
  if(!range)return currentText();
  // The selection keeps the blocks and styles around it (a list item stays a list item, a word in a heading or in bold keeps them).
  let content=range.cloneContents();
  for(let node=range.commonAncestorContainer;node&&node!==rich;node=node.parentNode){
   if(node.nodeType!==1)continue;
   const shell=node.cloneNode(false);shell.append(content);content=shell;
   // A numbered list starts at the first item copied, so item 3 stays 3.
   if(node.tagName==='OL'){
    const items=[...node.children].filter(item=>item.tagName==='LI'),first=items.findIndex(item=>range.intersectsNode(item));
    if(first>0)shell.setAttribute('start',String((parseInt(node.getAttribute('start'),10)||1)+first));
   }
  }
  const holder=document.createElement('div');holder.append(content);
  holder.querySelectorAll('[data-editor-control],button').forEach(node=>node.remove());
  return NoteMindDocument.toMarkdown(holder.innerHTML).trim();
 }
 const escapeHtml=text=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
 async function copyMarkdown(){
  const text=markdownToCopy();
  try{await navigator.clipboard.writeText(text);}
  catch{await window.notemind.copyTable({text,html:'<pre>'+escapeHtml(text)+'</pre>'});}
  say('Copied as Markdown');
 }
 for(const element of [rich,source]){
  element.addEventListener('dragover',event=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault();});
  element.addEventListener('drop',drop);
 }
 rich.addEventListener('dragstart',()=>{internal=true;});document.addEventListener('dragend',()=>{internal=false;});
 source.addEventListener('paste',event=>{if(paste(event))event.preventDefault();});
 let pendingMenu;
 function cancelMenu(){
  if(!pendingMenu)return;
  clearTimeout(pendingMenu.timer);
  pendingMenu=null;
 }
 for(const type of ['pointerdown','keydown'])window.addEventListener(type,cancelMenu,true);
 window.addEventListener('blur',cancelMenu);
 function finishMenu(spelling){
  if(!pendingMenu)return;
  const {event,tab}=pendingMenu;
  // A delayed native reply can belong to an earlier click in the same tab.
  if(spelling&&(Math.abs(spelling.x-event.clientX)>1||Math.abs(spelling.y-event.clientY)>1))return;
  cancelMenu();
  if(tab===activeTab&&visual&&event.target.isConnected)showEditorMenu(event,spelling);
 }
 window.notemind.onEditorSpelling?.(finishMenu);
 function editorMenu(event){
  cancelMenu();
  if(event.target.closest('img[data-asset]'))return;
  if(event.isTrusted && event.currentTarget===rich && event.target.isContentEditable && window.notemind.onEditorSpelling){
   // Let the native context-menu event reach main. Keep a fallback for hosts without a reply.
   const {target,currentTarget,clientX,clientY}=event;
   pendingMenu={tab:activeTab,event:{target,currentTarget,clientX,clientY},timer:setTimeout(finishMenu,250)};
   return;
  }
  event.preventDefault();
  showEditorMenu(event);
 }
 function showEditorMenu(event,spelling){
  const cell=event.target.closest('td,th'),footnote=event.target.closest('sup[data-notemind-footnote]');
  const entries=[...items(event,spelling),...window.NoteMindFormat.linkItems(event)];
  if(event.currentTarget===rich&&window.NoteMindColour?.hasSelection())entries.push('-',...window.NoteMindColour.menuItem());
  if(event.currentTarget===rich){
   const picture=window.NoteMindPicture,selection=picture.cleanupSelection(event.target);
   if(selection.length>1)entries.unshift({label:'Adjust Paper Cleanup…',run:()=>picture.adjustCleanup(selection)},'-');
  }
  if(footnote)entries.push('-',{label:'Edit Footnote…',run:()=>window.NoteMindReferences?.editFootnote(footnote)});
  if(cell)entries.push('-',...window.NoteMindTables.items(cell));
  window.notemindMenu(entries,event.clientX,event.clientY);
 }
 rich.addEventListener('contextmenu',editorMenu);
 source.addEventListener('contextmenu',editorMenu);
 window.NoteMindClipboard={held:()=>[...clips.values()].map(clip=>clip.assets),paste,holds:event=>!!clipOf(event.clipboardData),insertHtml,drop,items,foreign,markdownFromHtml,markdownToCopy,copyMarkdown};
})();
