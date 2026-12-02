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
  {label:'Edit '+kind.label+'…',run:()=>edit(node)},
  {label:'Display Size…',run:()=>editSize(node)},
  {label:'Reset Size',disabled:!G.widthOf(kind,sourceOf(node)),run:()=>{setWidth(node,null);}},'-',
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

 // ---- Display size: `width: N` in the block's header (graphic-blocks.cjs) ----
 // A new width rewrites only that line of the source, through the same replace() as an editor Save (dirty, autosave,
 // sync, version history and one Undo step follow).
 function setWidth(node,width){
  if(!node.isConnected||!rich.contains(node))throw Error('The graphic is no longer in this Notepad.');
  const kind=G.kindOf(node.getAttribute('data-graphic')),source=sourceOf(node),content=G.withWidth(kind,source,width);
  if(content===source)return node;
  const next=replace(node,G.block(G.infoOf(node),content,node.getAttribute('data-fence')));
  if(next&&chosen===node)choose(next);
  return next;
 }
 const svgIn=node=>node?.querySelector(':scope > svg');
 // The Display Size dialog, as for pictures.
 function editSize(node){
  const tab=activeTab,source=sourceOf(node),kind=G.kindOf(node.getAttribute('data-graphic'));
  const dialog=document.createElement('dialog');dialog.className='shell-dialog graphic-size-dialog';
  dialog.innerHTML='<h2>Display Size</h2><label>Width (px) <input type="number" min="'+G.WIDTH_MIN+'" max="'+G.WIDTH_MAX+'" step="1" required></label><div class="dialog-buttons"><button type="button" data-default title="Draw the graphic at its natural width">Use Default</button><button type="button" data-cancel>Cancel</button><button type="button" data-apply>Apply</button></div>';
  const field=dialog.querySelector('input'),zoom=Number(getComputedStyle(rich).zoom)||1,least=G.minWidthOf(kind,source);
  // Below the narrowest width this graphic lays itself out in is not offered.
  field.min=String(least);field.title='The width the graphic is laid out in, '+least+'–'+G.WIDTH_MAX+' px';
  field.value=G.widthOf(kind,source)||Math.max(least,Math.min(G.WIDTH_MAX,Math.round((node.getBoundingClientRect().width||0)/zoom)));
  const apply=width=>{
   if(tab!==activeTab||!node.isConnected||sourceOf(node)!==source){dialog.close();return;}
   try{setWidth(node,width);dialog.close();}catch(error){field.setCustomValidity(error.message);field.reportValidity();}
  };
  const save=()=>{if(field.reportValidity())apply(Number(field.value));};
  field.oninput=()=>field.setCustomValidity('');
  field.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();save();}};
  dialog.querySelector('[data-default]').onclick=()=>apply(null);
  dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();
  dialog.querySelector('[data-apply]').onclick=save;
  dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();field.select();
 }
 // Clicking a graphic selects it with the picture's selection box, on the block's frame (the graphic's own box). The
 // corner handle changes the frame's width: the graphic lays itself out again at that width, live (once per frame),
 // with its text at its normal size, and letting go writes the width. Escape while dragging puts it back.
 const box=el('div',{class:'picture-selection graphic-selection',hidden:true},el('button',{type:'button',class:'picture-resize-handle','aria-label':'Drag to resize graphic',title:'Drag to change the width the graphic is laid out in'}));
 document.body.append(box);
 const handle=box.firstChild;
 let chosen=null,owner=null,drag=null;
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>place()):null;
 function unchoose(){if(drag)finish({pointerId:drag.pointerId,preventDefault(){}},true);chosen=null;owner=null;observer?.disconnect();box.hidden=true;}
 function place(){
  if(!chosen)return;if(!chosen.isConnected||owner!==activeTab||!visual){unchoose();return;}
  const r=chosen.getBoundingClientRect();if(!r.width||!r.height){box.hidden=true;return;}
  box.hidden=false;box.style.left=r.left+'px';box.style.top=r.top+'px';box.style.width=r.width+'px';box.style.height=r.height+'px';
  // The editor scrolls: the box shows only the visible part (and its handle just outside).
  const editor=rich.closest?.('.editor-wrap')?.getBoundingClientRect()||r;
  const top=Math.max(r.top,editor.top),bottom=Math.min(r.bottom,editor.bottom),left=Math.max(r.left,editor.left),right=Math.min(r.right,editor.right);
  box.style.clipPath=`inset(${top-r.top-8}px ${r.right-right-8}px ${r.bottom-bottom-8}px ${left-r.left-8}px)`;
 }
 function choose(node){observer?.disconnect();observer?.observe(node);chosen=node;owner=activeTab;place();}
 rich.addEventListener('click',event=>{const node=visual&&blockAt(event.target);if(!node){if(chosen)unchoose();return;}choose(node);});
 document.addEventListener('pointerdown',event=>{if(chosen&&!box.contains(event.target)&&!chosen.contains(event.target))unchoose();},true);
 window.addEventListener('scroll',place,true);window.addEventListener('resize',place);
 new MutationObserver(place).observe(rich,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
 const escape=event=>{if(event.key!=='Escape'||!drag)return;event.preventDefault();event.stopPropagation();finish({pointerId:drag.pointerId,preventDefault(){}},true);};
 // The block's drawing at `width`, put in place of the one shown (the source and everything else are untouched).
 function preview(current,width){
  const kind=G.kindOf(current.node.getAttribute('data-graphic'));let svg;
  try{const t=document.createElement('template');t.innerHTML=G.renderKind(kind,G.withWidth(kind,current.source,width),{theme:'auto'}).svg;svg=t.content.firstElementChild;}catch{return;}
  if(!svg)return;const shown=svgIn(current.node);if(shown)shown.replaceWith(svg);else current.node.prepend(svg);place();
 }
 handle.onpointerdown=event=>{
  if(drag||!chosen||event.button!==0)return;
  event.preventDefault();event.stopPropagation();
  const node=chosen,svg=svgIn(node);if(!svg)return;
  const r=node.getBoundingClientRect(),zoom=Number(getComputedStyle(rich).zoom)||1;if(!(r.width>0&&r.height>0))return;
  const source=sourceOf(node),kind=G.kindOf(node.getAttribute('data-graphic'));
  // A drag starts from the frame the reader sees and stops at the narrowest width this graphic can lay itself out
  // in, and at the editor's width (wider would only be shrunk or scroll). A timeline whose narrowest layout is wider
  // than the column already scrolls at its own width; no width the drag could write would show it any better.
  const least=G.minWidthOf(kind,source),column=columnOf(node);
  if(kind?.layoutWidth&&least>column)return;
  try{handle.setPointerCapture(event.pointerId);}catch{return;}
  drag={pointerId:event.pointerId,node,svg,tab:owner,source,x:event.clientX,y:event.clientY,width:r.width/zoom,zoom,ratio:r.width/r.height,wide:node.hasAttribute('data-wide'),least,most:Math.min(G.WIDTH_MAX,Math.max(least,column)),next:null,shown:null,frame:0};
  window.addEventListener('keydown',escape,true);
 };
 function resize(event){
  if(!drag||drag.pointerId!==event.pointerId)return;
  const dx=event.clientX-drag.x,dy=(event.clientY-drag.y)*drag.ratio;
  const width=Math.round(drag.width+(Math.abs(dx)>=Math.abs(dy)?dx:dy)/drag.zoom);
  drag.next=Math.abs(width-drag.width)>1?Math.max(drag.least,Math.min(drag.most,width)):null;
  if(drag.frame)return;
  const current=drag;current.frame=requestAnimationFrame(()=>{current.frame=0;if(drag!==current)return;const want=current.next??Math.round(current.width);if(want===current.shown)return;current.shown=want;current.node.removeAttribute('data-wide');preview(current,want);});
 }
 handle.onpointermove=resize;
 function finish(event,cancel){
  if(!drag||drag.pointerId!==event.pointerId||event.type==='lostpointercapture'&&handle.hasPointerCapture?.(event.pointerId))return;
  event.preventDefault();
  const eligible=()=>drag.tab===activeTab&&drag.node.isConnected&&sourceOf(drag.node)===drag.source;
  if(!cancel&&eligible())resize(event);
  const current=drag,commit=!cancel&&eligible()&&current.next;
  drag=null;window.removeEventListener('keydown',escape,true);if(current.frame)cancelAnimationFrame(current.frame);
  if(handle.hasPointerCapture?.(current.pointerId))try{handle.releasePointerCapture(current.pointerId);}catch{}
  // The live drawing was only a preview: put the block back as it was, then write the width (that re-renders it).
  if(current.shown!==null&&current.node.isConnected){const shown=svgIn(current.node);if(shown)shown.replaceWith(current.svg);if(current.wide)current.node.setAttribute('data-wide','');}
  try{if(commit)setWidth(current.node,current.next);}catch(error){alert(error.message);}
  place();
 }
 handle.onpointerup=event=>finish(event,false);handle.onpointercancel=event=>finish(event,true);handle.onlostpointercapture=event=>finish(event,true);

 // ---- Laying a timeline out at the width it is shown ----
 // The rendered Markdown does not know the editor's width, so a graphic that lays itself out (kind.layoutWidth) is
 // drawn again here at min(its saved or natural width, the column), text at its normal size, never shrunk by CSS. When
 // even its narrowest layout is wider than the column it keeps its own width and scrolls sideways (data-wide).
 // Other kinds are still scaled by CSS. Only the drawing changes; the source, and so the saved file, do not.
 function columnOf(node){
  const parent=node.parentElement;if(!parent)return 0;
  const zoom=Number(getComputedStyle(rich).zoom)||1,style=getComputedStyle(parent),edge=name=>parseFloat(style[name]||0)||0;
  return Math.floor(parent.getBoundingClientRect().width/zoom-edge('paddingLeft')-edge('paddingRight')-edge('borderLeftWidth')-edge('borderRightWidth'));
 }
 const sizes=new Map();
 function sizesOf(kind,source){
  let found=sizes.get(source);
  if(!found){if(sizes.size>200)sizes.clear();found={want:G.renderKind(kind,source,{theme:'auto'}).width,least:G.minWidthOf(kind,source)};sizes.set(source,found);}
  return found;
 }
 const fitted=new WeakMap();
 function fit(node){
  const kind=G.kindOf(node.getAttribute('data-graphic'));if(!kind?.layoutWidth||drag?.node===node)return;
  const source=sourceOf(node),column=columnOf(node);if(!(column>0))return;
  const key=column+'\n'+source;if(fitted.get(node)===key)return;fitted.set(node,key);
  const {want,least}=sizesOf(kind,source),width=want<=column?want:least<=column?column:want;
  if(width>column)node.setAttribute('data-wide','');else node.removeAttribute('data-wide');
  const svg=svgIn(node),drawn=Number(svg?.getAttribute('viewBox')?.split(/\s+/)[2]);
  if(svg&&Math.abs(drawn-width)<1)return;
  let next;
  try{const t=document.createElement('template');t.innerHTML=G.renderKind(kind,width===want?source:G.withWidth(kind,source,width),{theme:'auto'}).svg;next=t.content.firstElementChild;}catch{return;}
  if(!next)return;if(svg)svg.replaceWith(next);else node.prepend(next);
 }
 function fitAll(){for(const node of rich.querySelectorAll('.notemind-graphic[data-graphic]'))fit(node);}
 // New blocks are laid out before they are painted (a MutationObserver runs before the next frame); a column that
 // changes width lays them out again, once per frame.
 const holdsGraphic=node=>node.nodeType===1&&(node.matches('.notemind-graphic[data-graphic]')||!!node.querySelector('.notemind-graphic[data-graphic]'));
 new MutationObserver(records=>{if(records.some(record=>[...record.addedNodes].some(holdsGraphic)))fitAll();}).observe(rich,{childList:true,subtree:true});
 let fitFrame=0;
 if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(!fitFrame)fitFrame=requestAnimationFrame(()=>{fitFrame=0;fitAll();});}).observe(rich);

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
  // The display width (graphic-blocks.cjs); empty draws the timeline at its natural width. An unread value stays as written until changed.
  const savedWidth=content===null?null:G.widthOf(T,content);
  const width=el('input',{type:'number',class:'graphic-width',min:G.WIDTH_MIN,max:G.WIDTH_MAX,step:1,value:savedWidth??'',placeholder:'Automatic',title:'Display width in pixels ('+G.WIDTH_MIN+'–'+G.WIDTH_MAX+'); empty is the natural width'}),startWidth=width.value;
  const body=el('tbody'),problems=el('p',{class:'graphic-problems',role:'alert'}),preview=el('div',{class:'graphic-preview','aria-label':'Preview'});
  const ignored=content===null?[]:G.unread(T,content),kept=el('p',{class:'graphic-kept',hidden:!ignored.length,title:ignored.map(line=>String(line).trim()).join('\n')},ignored.length===1?'1 line NoteMind could not read is kept in the file as written.':ignored.length+' lines NoteMind could not read are kept in the file as written.');
  const save=el('button',{type:'button',class:'default',title:editing?'Save this timeline':'Insert this timeline'},editing?'Save':'Insert'),cancel=el('button',{type:'button',title:'Close without changes'},'Cancel');
  const add=el('button',{type:'button',class:'graphic-add',title:'Add a row dated today'},'+ Add Row');
  const dialog=el('dialog',{class:'shell-dialog graphic-dialog timeline-dialog','aria-label':editing?'Edit Timeline':'Insert Timeline'},
   el('h2',{},editing?'Edit Timeline':'Insert Timeline'),
   el('div',{class:'graphic-settings'},el('label',{class:'graphic-title'},'Title',title),el('label',{},'Layout',layout),el('label',{},'Spacing',scale),el('label',{},'Width',width),el('label',{class:'graphic-toggle'},today,'Today marker')),
   el('div',{class:'graphic-rows'},el('table',{},el('thead',{},el('tr',{},el('th',{'aria-label':'Order'}),el('th',{},'Date'),el('th',{},'Title'),el('th',{},'Note'),el('th',{},'Colour'),el('th',{'aria-label':'Row actions'}))),body)),
   el('div',{class:'graphic-row-actions'},add,problems),
   kept,
   preview,
   el('div',{class:'dialog-actions'},el('span',{class:'grow'}),cancel,save));
  const blank=row=>!String(row.date).trim()&&!String(row.title).trim()&&!String(row.note).trim()&&!row.raw?.length&&!row.extra?.length&&!row.comment;
  function extraWith(){
   if(width.value===startWidth)return model.extra;
   const extra=[...(model.extra||[])],at=extra.findIndex(pair=>String(pair[0]).toLowerCase()==='width');
   if(width.value===''){if(at>=0)extra.splice(at,1);return extra;}
   const value=String(Math.round(Number(width.value)));if(at>=0)extra[at]=[extra[at][0],value,...extra[at].slice(2)];else extra.unshift(['width',value]);return extra;
  }
  const current=()=>({...model,title:title.value,layout:layout.value,scale:scale.value,today:today.checked,extra:extraWith(),entries:rows.filter(row=>!blank(row)).map(row=>({...row,date:String(row.date).trim()}))});
  const widthOk=()=>{if(width.value===startWidth||width.value==='')return true;const n=Number(width.value);return Number.isInteger(n)&&n>=G.WIDTH_MIN&&n<=G.WIDTH_MAX;};
  function validate(){const bad=[];const sized=widthOk();width.classList.toggle('invalid',!sized);width.setAttribute('aria-invalid',String(!sized));rows.forEach((row,i)=>{const input=body.children[i]?.querySelector('.graphic-date');if(!input)return;const ok=blank(row)||T.validDate(row.date);input.classList.toggle('invalid',!ok);input.setAttribute('aria-invalid',String(!ok));input.title=ok?DATE_HELP:'Not a date. '+DATE_HELP;if(!ok)bad.push(i+1);});problems.textContent=(bad.length?(bad.length===1?'Row '+bad[0]:'Rows '+bad.join(', '))+': '+DATE_HELP+'.':'')+(sized?'':(bad.length?' ':'')+'Width: a whole number from '+G.WIDTH_MIN+' to '+G.WIDTH_MAX+', or empty for automatic.');save.disabled=bad.length>0||!sized;return !bad.length&&sized;}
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
  for(const control of [title,layout,scale,today,width])control.addEventListener(control.tagName==='INPUT'&&control.type!=='checkbox'?'input':'change',refresh);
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

 window.NoteMindGraphicBlocks={editors,edit,create,insert,replace,items,svgOf,markdownOf,timelineEditor,setWidth,editSize,fit:fitAll,selected:()=>chosen?.isConnected&&owner===activeTab?chosen:null,select:choose,clear:unchoose};
})();
