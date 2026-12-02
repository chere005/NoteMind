// Graphic blocks in the visual editor (```timeline and later kinds): double-click or the context menu edits one,
// Insert → Timeline… adds one. The kinds themselves live in graphic-blocks.cjs; this file owns their popups.
(() => {
 const G=NoteMindDocument.graphics,T=G.kinds.timeline,editors=Object.create(null);
 const el=(tag,props={},...children)=>{const node=document.createElement(tag);for(const[key,value]of Object.entries(props)){if(key==='class')node.className=value;else if(key in node&&key!=='list')node[key]=value;else node.setAttribute(key,value);}node.append(...children);return node;};

 // One copy of each kind's theme rules for the editor; exported SVGs carry their own.
 const style=document.createElement('style');style.id='notemind-graphic-styles';style.textContent=Object.values(G.kinds).map(kind=>kind.css('auto')).join('');document.head.append(style);

 function utf8Base64(text){const bytes=new TextEncoder().encode(text);let binary='';for(let at=0;at<bytes.length;at+=32768)binary+=String.fromCharCode(...bytes.subarray(at,at+32768));return btoa(binary);}
 const blockAt=target=>{const node=target?.closest?.('.notemind-graphic[data-graphic]');return node&&rich.contains(node)?node:null;};
 const sourceOf=node=>node.getAttribute('data-source')||'';
 const markdownOf=node=>G.markdownOf(node);
 function element(markdown){const t=document.createElement('template');t.innerHTML=NoteMindDocument.render(markdown);return t.content.querySelector('.notemind-graphic');}
 function caretAfter(node){let next=node.nextElementSibling;if(!next||!next.matches('p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote')){next=document.createElement('p');next.append(document.createElement('br'));node.after(next);}const range=document.createRange();range.setStart(next,0);range.collapse(true);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);}
 function changed(){richChanged=true;markDirty();window.NoteMindWriting?.decorate();}

 // A new block goes after the top-level block holding the caret, or replaces that block when it is an empty line.
 function insert(markdown){
  if(!visual){const v=source.value,a=source.selectionStart,b=source.selectionEnd,before=v.slice(0,a),after=v.slice(b);const lead=!before||before.endsWith('\n\n')?'':before.endsWith('\n')?'\n':'\n\n',tail=after.startsWith('\n\n')?'':after.startsWith('\n')?'\n':after?'\n\n':'\n';source.focus();source.setRangeText(lead+markdown+tail,a,b,'end');markDirty();window.NoteMindWriting?.decorate();return;}
  restoreCaret();const node=element(markdown);if(!node)return;const selection=getSelection();let top=selection.rangeCount?selection.getRangeAt(0).startContainer:null;while(top&&top.parentNode!==rich)top=top.parentNode;
  if(top&&top.nodeType===1&&top.matches('p')&&!top.textContent.replace(/[\s​ ]/g,'')&&!top.querySelector('img,input,.notemind-graphic'))top.replaceWith(node);else if(top)top.after(node);else rich.append(node);
  caretAfter(node);changed();
 }
 // Replacing a block is one change, so one Undo restores the previous graphic.
 function replace(node,markdown){if(!node.isConnected||!rich.contains(node))throw Error('The graphic is no longer in this Notepad.');const next=element(markdown);if(!next)return null;node.replaceWith(next);changed();return next;}
 function select(range){const selection=getSelection();selection.removeAllRanges();selection.addRange(range);}
 // The editor dialog takes the selection; closing it puts the caret back in the text, after the graphic when it changed.
 async function edit(node){const kind=G.kindOf(node.getAttribute('data-graphic')),editor=kind&&editors[kind.name];if(!editor)return;const tab=activeTab;const selection=getSelection(),saved=selection.rangeCount&&rich.contains(selection.anchorNode)?selection.getRangeAt(0).cloneRange():null;
  let content;try{content=await editor(sourceOf(node),{editing:true});}finally{if(content===null||content===undefined){if(tab===activeTab&&visual){rich.focus({preventScroll:true});if(saved&&rich.contains(saved.startContainer))select(saved);else if(node.isConnected)caretAfter(node);}}}
  if(content===null||content===undefined)return;if(tab!==activeTab)throw Error('The Notepad changed before the graphic was saved.');const next=replace(node,G.block(G.infoOf(node),content,node.getAttribute('data-fence')));rich.focus({preventScroll:true});caretAfter(next||node);}
 // A modal dialog resets the Markdown editor's caret, so the insertion point is kept and put back first.
 async function create(name){const editor=editors[name];if(!editor)return;const tab=activeTab;window.NoteMindNotes?.captureInsertion?.();const text=source.value,start=source.selectionStart,end=source.selectionEnd;const content=await editor(null,{editing:false});if(content===null||content===undefined){if(!visual&&tab===activeTab){source.focus();if(source.value===text)source.setSelectionRange(start,end);}return;}if(tab!==activeTab)throw Error('The Notepad changed before the graphic was inserted.');if(!visual){if(source.value===text)source.setSelectionRange(start,end);else source.setSelectionRange(source.value.length,source.value.length);}insert(G.block(name,content));}

 const fileName=node=>{const kind=G.kindOf(node.getAttribute('data-graphic'));let title='';try{title=kind.parse(sourceOf(node)).title||'';}catch{}return (title||kind.label).replace(/[\\/:*?"<>|\u0000-\u001f]/g,' ').replace(/\s+/g,' ').trim().slice(0,80)||kind.label;};
 const svgOf=node=>G.svgFile(node.getAttribute('data-graphic'),sourceOf(node),{theme:'auto'});
 async function copyText(text,html){if(html!==undefined){await window.notemind.copyTable({text,html});return;}try{await navigator.clipboard.writeText(text);}catch{await window.notemind.copyTable({text,html:'<pre>'+G.escapeHtml(text)+'</pre>'});}}
 function items(node){const kind=G.kindOf(node.getAttribute('data-graphic'));return [
  {label:'Edit '+kind.label+'…',run:()=>edit(node)},'-',
  {label:'Copy as SVG',run:()=>{const svg=svgOf(node);return copyText(svg,svg);}},
  {label:'Save as SVG…',run:()=>window.notemind.exportImage(utf8Base64(svgOf(node)),'svg',fileName(node))},
  {label:'Copy as Markdown',run:()=>copyText(markdownOf(node))}];}

 // Backspace at the start of the block after a graphic, or Delete at the end of the block before one, selects the
 // graphic instead of joining the text around it; a second Backspace or Delete removes only the graphic, as one Undo step.
 const sideOf=(range,block,atEnd)=>{const edge=document.createRange();edge.selectNodeContents(block);edge.collapse(!atEnd);const probe=document.createRange();if(atEnd){probe.setStart(range.endContainer,range.endOffset);probe.setEnd(edge.endContainer,edge.endOffset);}else{probe.setStart(edge.startContainer,edge.startOffset);probe.setEnd(range.startContainer,range.startOffset);}return !probe.toString().replace(/[\u200b\ufeff]/g,'').length&&!probe.cloneContents().querySelector?.('img,input,.notemind-graphic');};
 const topBlock=node=>{while(node&&node.parentNode!==rich)node=node.parentNode;return node;};
 const selectedGraphic=selection=>{if(!selection.rangeCount||selection.isCollapsed)return null;const range=selection.getRangeAt(0);if(range.startContainer!==rich||range.endContainer!==rich||range.endOffset!==range.startOffset+1)return null;const node=rich.childNodes[range.startOffset];return node?.nodeType===1&&node.matches('.notemind-graphic[data-graphic]')?node:null;};
 rich.addEventListener('keydown',event=>{
  if(!visual||event.defaultPrevented||event.isComposing||(event.key!=='Backspace'&&event.key!=='Delete')||event.shiftKey||event.ctrlKey||event.metaKey||event.altKey)return;
  const selection=getSelection(),chosen=selectedGraphic(selection);
  if(chosen){event.preventDefault();const run=()=>{const range=document.createRange();const after=chosen.nextElementSibling,before=chosen.previousElementSibling;chosen.remove();if(after){range.selectNodeContents(after);range.collapse(true);}else if(before){range.selectNodeContents(before);range.collapse(false);}else{const line=document.createElement('p');line.append(document.createElement('br'));rich.append(line);range.setStart(line,0);range.collapse(true);}select(range);changed();};window.NoteMindHistory?.transaction?window.NoteMindHistory.transaction(run):run();return;}
  if(!selection.rangeCount||!selection.isCollapsed)return;const range=selection.getRangeAt(0),block=topBlock(range.startContainer);if(!block||block.nodeType!==1)return;
  const back=event.key==='Backspace',neighbour=back?block.previousElementSibling:block.nextElementSibling;
  if(!neighbour?.matches?.('.notemind-graphic[data-graphic]')||!sideOf(range,block,!back))return;
  event.preventDefault();const target=document.createRange();target.selectNode(neighbour);select(target);
 },true);

 rich.addEventListener('dblclick',event=>{const node=blockAt(event.target);if(!node||!visual)return;event.preventDefault();edit(node).catch(error=>alert(error.message));});
 // Captured before the editor's own menu, which would offer text formatting here.
 rich.addEventListener('contextmenu',event=>{const node=blockAt(event.target);if(!node)return;event.preventDefault();event.stopPropagation();window.notemindMenu(items(node),event.clientX,event.clientY);},true);

 // ---- Timeline editor popup ----
 const COLOR_NAMES={'':'Default',blue:'Blue',green:'Green',orange:'Orange',red:'Red',purple:'Purple',teal:'Teal',gray:'Gray'};
 const DATE_HELP='Use YYYY, YYYY-MM or YYYY-MM-DD, optionally with HH:MM; a range is DATE .. DATE';
 function swatchColor(value){const v=String(value||'').toLowerCase();if(T.PALETTE[v])return T.PALETTE[v][matchMedia('(prefers-color-scheme: dark)').matches?1:0];if(/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v))return v;return T.PALETTE.blue[matchMedia('(prefers-color-scheme: dark)').matches?1:0];}
 function timelineEditor(content,{editing}){return new Promise(resolve=>{
  const model=content===null?T.sample(new Date()):T.parse(content);
  let rows=model.entries.map(entry=>({...entry,extra:[...(entry.extra||[])]}));
  const title=el('input',{type:'text',value:model.title,placeholder:'Optional',title:'Shown above the timeline'});
  const layout=el('select',{title:'Vertical lists entries down the page; horizontal runs them along a line'},el('option',{value:'vertical'},'Vertical'),el('option',{value:'horizontal'},'Horizontal'));layout.value=model.layout;
  const scale=el('select',{title:'Even spacing, or spacing proportional to the dates'},el('option',{value:'even'},'Even'),el('option',{value:'time'},'By date'));scale.value=model.scale;
  const today=el('input',{type:'checkbox',checked:!!model.today,title:'Draw a dashed line at today’s date'});
  const body=el('tbody'),problems=el('p',{class:'graphic-problems',role:'alert'}),preview=el('div',{class:'graphic-preview','aria-label':'Preview'});
  const ignored=T.ignored(model),kept=el('p',{class:'graphic-kept',hidden:!ignored.length,title:ignored.map(problem=>String(problem.text).trim()).join('\n')},ignored.length===1?'1 line NoteMind could not read is kept in the file as written.':ignored.length+' lines NoteMind could not read are kept in the file as written.');
  const save=el('button',{type:'button',class:'default',title:editing?'Save this timeline':'Insert this timeline'},editing?'Save':'Insert'),cancel=el('button',{type:'button',title:'Close without changes'},'Cancel');
  const add=el('button',{type:'button',class:'graphic-add',title:'Add a row dated today'},'+ Add Row');
  const dialog=el('dialog',{class:'shell-dialog graphic-dialog timeline-dialog','aria-label':editing?'Edit Timeline':'Insert Timeline'},
   el('h2',{},editing?'Edit Timeline':'Insert Timeline'),
   el('div',{class:'graphic-settings'},el('label',{class:'graphic-title'},'Title',title),el('label',{},'Layout',layout),el('label',{},'Spacing',scale),el('label',{class:'graphic-toggle'},today,'Today marker')),
   el('div',{class:'graphic-rows'},el('table',{},el('thead',{},el('tr',{},el('th',{'aria-label':'Order'}),el('th',{},'Date'),el('th',{},'Title'),el('th',{},'Note'),el('th',{},'Colour'),el('th',{'aria-label':'Row actions'}))),body)),
   el('div',{class:'graphic-row-actions'},add,problems),
   kept,
   preview,
   el('div',{class:'dialog-actions'},el('span',{class:'grow'}),cancel,save));
  const blank=row=>!String(row.date).trim()&&!String(row.title).trim()&&!String(row.note).trim()&&!row.raw?.length&&!row.extra?.length&&!row.comment;
  const current=()=>({...model,title:title.value,layout:layout.value,scale:scale.value,today:today.checked,entries:rows.filter(row=>!blank(row)).map(row=>({...row,date:String(row.date).trim()}))});
  function validate(){const bad=[];rows.forEach((row,i)=>{const input=body.children[i]?.querySelector('.graphic-date');if(!input)return;const ok=blank(row)||T.validDate(row.date);input.classList.toggle('invalid',!ok);input.setAttribute('aria-invalid',String(!ok));input.title=ok?DATE_HELP:'Not a date. '+DATE_HELP;if(!ok)bad.push(i+1);});problems.textContent=bad.length?(bad.length===1?'Row '+bad[0]:'Rows '+bad.join(', '))+': '+DATE_HELP+'.':'';save.disabled=bad.length>0;return !bad.length;}
  function refresh(){validate();try{preview.innerHTML=T.render(current(),{theme:'auto'}).svg;}catch(error){preview.textContent=error.message;}}
  function move(from,to){if(to<0||to>=rows.length||from===to)return;const[row]=rows.splice(from,1);rows.splice(to,0,row);draw();body.children[to]?.querySelector('.graphic-date')?.focus();}
  function draw(){body.replaceChildren(...rows.map((row,i)=>{
   const date=el('input',{type:'text',class:'graphic-date',value:row.date,placeholder:'YYYY-MM-DD','aria-label':'Date of row '+(i+1),spellcheck:false});
   const name=el('input',{type:'text',value:row.title,placeholder:'Title','aria-label':'Title of row '+(i+1)});
   const note=el('input',{type:'text',value:row.note,placeholder:'Optional','aria-label':'Note of row '+(i+1)});
   const color=el('select',{'aria-label':'Colour of row '+(i+1)},...Object.entries(COLOR_NAMES).map(([value,label])=>el('option',{value},label)));
   const custom=String(row.color||'').trim();if(custom&&!Object.hasOwn(COLOR_NAMES,custom.toLowerCase()))color.append(el('option',{value:custom},custom));color.value=Object.hasOwn(COLOR_NAMES,custom.toLowerCase())?custom.toLowerCase():custom;
   const swatch=el('span',{class:'graphic-swatch','aria-hidden':'true'});swatch.style.background=swatchColor(row.color);
   const handle=el('span',{class:'graphic-handle',title:'Drag to reorder','aria-hidden':'true'},'⠿');
   const up=el('button',{type:'button',title:'Move row up',disabled:i===0,'aria-label':'Move row '+(i+1)+' up'},'↑'),down=el('button',{type:'button',title:'Move row down',disabled:i===rows.length-1,'aria-label':'Move row '+(i+1)+' down'},'↓'),remove=el('button',{type:'button',class:'graphic-remove',title:'Delete row','aria-label':'Delete row '+(i+1)},'✕');
   date.oninput=()=>{row.date=date.value;refresh();};name.oninput=()=>{row.title=name.value;refresh();};note.oninput=()=>{row.note=note.value;refresh();};
   color.onchange=()=>{row.color=color.value;swatch.style.background=swatchColor(row.color);refresh();};
   up.onclick=()=>move(i,i-1);down.onclick=()=>move(i,i+1);remove.onclick=()=>{rows.splice(i,1);draw();(body.children[Math.min(i,rows.length-1)]?.querySelector('.graphic-date')||add).focus();};
   const tr=el('tr',{},el('td',{class:'graphic-order'},handle),el('td',{},date),el('td',{},name),el('td',{},note),el('td',{class:'graphic-color'},swatch,color),el('td',{class:'graphic-buttons'},up,down,remove));
   handle.onpointerdown=()=>{tr.draggable=true;};tr.ondragend=()=>{tr.draggable=false;body.querySelectorAll('.drop-target').forEach(n=>n.classList.remove('drop-target'));};
   tr.ondragstart=event=>{event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-notemind-row',String(i));};
   tr.ondragover=event=>{if(!event.dataTransfer.types.includes('application/x-notemind-row'))return;event.preventDefault();tr.classList.add('drop-target');};
   tr.ondragleave=()=>tr.classList.remove('drop-target');
   tr.ondrop=event=>{event.preventDefault();const from=Number(event.dataTransfer.getData('application/x-notemind-row'));if(Number.isInteger(from))move(from,i);};
   return tr;}));refresh();}
  const pad=n=>String(n).padStart(2,'0'),now=new Date();
  add.onclick=()=>{rows.push({date:now.getFullYear()+'-'+pad(now.getMonth()+1)+'-'+pad(now.getDate()),title:'',note:'',color:'',icon:'',extra:[]});draw();body.lastElementChild?.querySelectorAll('input')[1]?.focus();};
  for(const control of [title,layout,scale,today])control.addEventListener(control.tagName==='INPUT'&&control.type==='text'?'input':'change',refresh);
  let result=null;
  // Saving without a change leaves the block exactly as written.
  save.onclick=()=>{if(!validate())return;const next=current();result=content!==null&&T.unchanged(next,content)?null:T.serialize(next);dialog.close();};
  cancel.onclick=()=>dialog.close();
  dialog.addEventListener('cancel',()=>{result=null;});
  dialog.addEventListener('keydown',event=>{if(event.key==='Enter'&&(event.metaKey||event.ctrlKey)){event.preventDefault();save.click();}});
  dialog.onclose=()=>{dialog.remove();resolve(result);};
  document.body.append(dialog);draw();dialog.showModal();(rows.length?body.querySelector('.graphic-date'):title).focus();
 });}
 editors.timeline=timelineEditor;

 window.NoteMindGraphicBlocks={editors,edit,create,insert,replace,items,svgOf,markdownOf,timelineEditor};
})();
