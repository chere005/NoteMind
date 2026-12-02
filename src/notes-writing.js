(() => {
 const N=window.NoteMindNotes;
 function fenceState(lines){let open=null;const protectedLines=lines.map(line=>{const before=!!open,match=line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);if(match){if(!open&&!(match[1][0]==='`'&&match[2].includes('`')))open=match[1];else if(open&&match[1][0]===open[0]&&match[1].length>=open.length&&!match[2].trim())open=null;}return before||!!open;});return {open,protectedLines};}
 const insideFence=(text,at)=>!!fenceState(text.slice(0,at).split('\n')).open;

 const selectionElement=()=>{const node=getSelection()?.anchorNode;return node?.nodeType===1?node:node?.parentElement;};
 function ensureEnd(){const last=rich.lastElementChild;if(!last||!(last.matches('table,.graphics-pane,.attachment-card,img[data-asset],.notemind-graphic')||last.querySelector('.graphics-pane,.attachment-card,img[data-asset]')))return;const line=document.createElement('p');line.dataset.editorTail='';line.append(document.createElement('br'));rich.append(line);}
 new MutationObserver(ensureEnd).observe(rich,{childList:true});
 rich.parentElement.addEventListener('pointerdown',event=>{const wrap=rich.parentElement;if(!visual||event.button!==0||event.target!==wrap&&event.target!==rich)return;const last=rich.lastElementChild,rect=wrap.getBoundingClientRect();if(!last||event.clientY<(event.target===rich?last.getBoundingClientRect().bottom:last.getBoundingClientRect().top)||event.clientX>=rect.right-16)return;event.preventDefault();rich.focus({preventScroll:true});
  // Below a final heading, quote or code block the writer means a new Body line, not more of that style.
  let target=last;if(last.matches('h1,h2,h3,h4,h5,h6,blockquote,pre')){target=document.createElement('p');target.append(document.createElement('br'));last.after(target);richChanged=true;markDirty();}
  const range=document.createRange();range.selectNodeContents(target);range.collapse(target!==last);getSelection().removeAllRanges();getSelection().addRange(range);});
 function insertMarkdown(text){if(visual){restoreCaret();document.execCommand('insertHTML',false,render(text));richChanged=true;}else source.setRangeText(text,source.selectionStart,source.selectionEnd,'end');markDirty();decorate();}
 function insertText(text){if(visual){restoreCaret();document.execCommand('insertText',false,text);richChanged=true;}else source.setRangeText(text,source.selectionStart,source.selectionEnd,'end');markDirty();decorate();}

 // Return in a heading or quote starts a new line in the same style; Return on an empty line there leaves it for a Body paragraph.
 const controlNode=n=>n?.nodeType===1&&n.hasAttribute('data-editor-control');
 function leafBefore(node,offset){let n=node.nodeType===3?(offset>0?node:null):node.childNodes[offset-1];let at=node;while(!n){if(at===rich)return null;n=at.previousSibling;at=at.parentNode;}
  for(;;){if(n.nodeType===3&&!n.nodeValue.length){n=n.previousSibling||n.parentNode;continue;}if(n.nodeType===1&&n.lastChild&&n.nodeName!=='BR')n=n.lastChild;else return n;}}
 function styledLineBreak(){
  const selection=getSelection();if(!visual||!selection.rangeCount)return false;const range=selection.getRangeAt(0),block=selectionElement()?.closest('h1,h2,h3,h4,h5,h6,blockquote');
  if(!block||!rich.contains(block)||selectionElement().closest('li,td,th,pre')&&block.contains(selectionElement().closest('li,td,th,pre')))return false;
  if(!range.collapsed)range.deleteContents();
  const text=r=>{const f=r.cloneContents();f.querySelectorAll('[data-editor-control]').forEach(n=>n.remove());return f.textContent.replace(/[\u200b\u00a0\s]/g,'');};
  const after=document.createRange();after.selectNodeContents(block);after.setStart(range.startContainer,range.startOffset);
  const before=document.createRange();before.selectNodeContents(block);before.setEnd(range.startContainer,range.startOffset);
  const atEnd=!text(after),empty=atEnd&&!text(before),previous=leafBefore(range.startContainer,range.startOffset),blankLine=atEnd&&previous?.nodeName==='BR'&&block.contains(previous);
  if(!empty&&!blankLine){document.execCommand('insertLineBreak');richChanged=true;markDirty();return true;}
  const p=document.createElement('p');p.append(document.createElement('br'));
  if(empty){if(block.matches('blockquote')&&block.parentElement?.closest('blockquote')){block.after(p);block.remove();}else{block.replaceWith(p);}}
  else{previous.remove();for(const n of [...block.childNodes])if(!controlNode(n)&&after.intersectsNode(n)&&!n.textContent.trim()&&n!==previous)n.remove();while(block.lastChild&&block.lastChild.nodeName==='BR')block.lastChild.remove();block.after(p);}
  const r=document.createRange();r.setStart(p,0);r.collapse(true);selection.removeAllRanges();selection.addRange(r);richChanged=true;markDirty();decorate();return true;
 }

 // Indent applies to lists, quotes and code; Body text and headings have no indent in Markdown.
 const listLine=/^\s*(?:[-*+]|\d+[.)])\s/,quoteLine=/^\s*>/;
 function indentKind(){if(!visual){const v=source.value,a=v.lastIndexOf('\n',source.selectionStart-1)+1,b=v.indexOf('\n',source.selectionEnd),lines=v.slice(a,b<0?v.length:b).split('\n');let at=a;return lines.some(line=>{const fenced=insideFence(v,at);at+=line.length+1;return fenced||listLine.test(line)||quoteLine.test(line);})?'source':null;}
  const el=selectionElement();if(!el||!rich.contains(el))return null;return el.closest('li')?'list':el.closest('pre')?'code':el.closest('blockquote')?'quote':null;}
 function indentSource(deeper){const v=source.value,a=v.lastIndexOf('\n',source.selectionStart-1)+1,endIndex=v.indexOf('\n',source.selectionEnd),b=endIndex<0?v.length:endIndex;let at=a;
  const lines=v.slice(a,b).split('\n').map(line=>{const fenced=insideFence(v,at);at+=line.length+1;
   if(quoteLine.test(line)&&!fenced)return deeper?line.replace(/^(\s*)(>+)\s?/,(m,lead,q)=>lead+q+'> '):line.replace(/^(\s*)>(>*)\s?/,(m,lead,q)=>q?lead+q+' ':lead);
   if(fenced||listLine.test(line))return deeper?'    '+line:line.replace(/^(?: {1,4}|\t)/,'');
   return line;});
  const text=lines.join('\n');if(text===v.slice(a,b))return;source.setRangeText(text,a,b,'select');markDirty();}
 function indentBlock(deeper){const el=selectionElement(),pre=el?.closest('pre'),quote=el?.closest('blockquote');
  if(pre){const code=pre.querySelector('code')||pre,sel=getSelection(),r=sel.getRangeAt(0),pre0=document.createRange();pre0.selectNodeContents(code);pre0.setEnd(r.startContainer,r.startOffset);const start=pre0.toString().length,len=r.toString().length,text=code.textContent,a=text.lastIndexOf('\n',start-1)+1,bi=text.indexOf('\n',start+len),b=bi<0?text.length:bi;
   const lines=text.slice(a,b).split('\n'),changed=lines.map(line=>deeper?'    '+line:line.replace(/^(?: {1,4}|\t)/,''));const out=text.slice(0,a)+changed.join('\n')+text.slice(b);if(out===text)return;
   code.textContent=out;window.NoteMindCode?.decorate?.();const shift=changed[0].length-lines[0].length,total=changed.join('\n').length-lines.join('\n').length;place(code,Math.max(a,start+shift),Math.max(a,start+len+total));richChanged=true;markDirty();return;}
  if(!quote)return;const kept=getSelection().rangeCount?getSelection().getRangeAt(0):null,keep=kept&&[kept.startContainer,kept.startOffset,kept.endContainer,kept.endOffset];
  if(deeper){const outer=document.createElement('blockquote');quote.before(outer);outer.append(quote);}
  else if(quote.parentElement?.closest('blockquote')&&quote.parentElement.matches('blockquote')&&quote.parentElement.children.length===1)quote.parentElement.replaceWith(quote);
  else if(quote.parentElement?.closest('blockquote')){quote.replaceWith(...quote.childNodes);}
  else{const blocks=[...quote.childNodes].some(n=>n.nodeType===1&&/^(P|H[1-6]|UL|OL|PRE|BLOCKQUOTE|TABLE|DIV)$/.test(n.nodeName));if(blocks)quote.replaceWith(...quote.childNodes);else{const p=document.createElement('p');p.append(...quote.childNodes);if(!p.childNodes.length)p.append(document.createElement('br'));quote.replaceWith(p);}}
  if(keep&&rich.contains(keep[0])&&rich.contains(keep[2])){const r=document.createRange();try{r.setStart(keep[0],keep[1]);r.setEnd(keep[2],keep[3]);getSelection().removeAllRanges();getSelection().addRange(r);}catch{}}
  richChanged=true;markDirty();decorate();}
 function place(root,from,to){const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),point=n=>{let left=n;for(let t=walk.currentNode=root,x=walk.nextNode();x;x=walk.nextNode()){if(left<=x.length)return[x,left];left-=x.length;}return[root,root.childNodes.length];};const r=document.createRange();r.setStart(...point(from));r.setEnd(...point(to));getSelection().removeAllRanges();getSelection().addRange(r);}
 function sourceLines(fn){const a=source.selectionStart,b=source.selectionEnd,v=source.value,start=v.lastIndexOf('\n',a-1)+1,endIndex=v.indexOf('\n',b),end=endIndex<0?v.length:endIndex;source.setRangeText(v.slice(start,end).split('\n').map(fn).join('\n'),start,end,'select');markDirty();}
 function format(command){
  if(!visual){if(command==='highlight'){const a=source.selectionStart,b=source.selectionEnd;source.setRangeText('=='+(source.value.slice(a,b)||'highlight')+'==',a,b,'select');markDirty();}else if(command==='checklist')sourceLines(line=>/^\s*[-*+] \[[ x]\] /i.test(line)?line.replace(/\[[ x]\]/i,m=>m==='[ ]'?'[x]':'[ ]'):line.replace(/^(\s*)(?:[-*+] |\d+\. )?/,'$1- [ ] '));else if(command==='numbered')sourceLines((line,i)=>line.replace(/^(\s*)(?:[-*+] |\d+\. )?/,'$1'+(i+1)+'. '));else if(command==='indent'||command==='outdent')indentSource(command==='indent');return;}
  restoreCaret();
  if(command==='highlight'){const range=getSelection().getRangeAt(0);if(range.collapsed)return;const fragment=range.extractContents(),mark=document.createElement('mark');mark.append(fragment);range.insertNode(mark);range.selectNodeContents(mark);getSelection().removeAllRanges();getSelection().addRange(range);}
  else if(command==='checklist'){let li=selectionElement()?.closest('li');if(!li){document.execCommand('insertUnorderedList');li=selectionElement()?.closest('li');}if(li){const old=li.querySelector(':scope > input[type=checkbox]');if(old){old.remove();li.classList.remove('task-item');}else{const input=document.createElement('input');input.type='checkbox';input.contentEditable='false';input.setAttribute('aria-label','Complete task');li.prepend(input,document.createTextNode(' '));li.classList.add('task-item');}}}
  else if(command==='numbered')document.execCommand('insertOrderedList');
  else if((command==='indent'||command==='outdent')&&!selectionElement()?.closest('li')){indentBlock(command==='indent');return;}
  else if(command==='indent'||command==='outdent'){const li=selectionElement()?.closest('li');if(!li)return;if(command==='indent'){const previous=li.previousElementSibling;if(!previous)return;let list=previous.querySelector(':scope > ul,:scope > ol');if(!list){list=document.createElement(li.parentElement.tagName);previous.append(list);}list.append(li);}else{const list=li.parentElement,parent=list.parentElement.closest('li');if(!parent)return;parent.after(li);if(!list.children.length)list.remove();}const range=document.createRange();range.selectNodeContents(li);range.collapse(false);getSelection().removeAllRanges();getSelection().addRange(range);}
  richChanged=true;markDirty();decorate();
 }
 function addTable(){window.NoteMindTables.add();}
 function tableAction(command,target){window.NoteMindTables.action(command,target);}
 function tableItems(target){return window.NoteMindTables.items(target);}
 const items=()=>[{label:'Text Style',submenu:window.NoteMindStyles?.items()||[]},{label:'Bold',run:()=>formatText('bold')},{label:'Italic',run:()=>formatText('italic')},{label:'Underline',run:()=>window.NoteMindFormat.commands.fmtUnderline()},{label:'Strikethrough',run:()=>window.NoteMindFormat.commands.fmtStrike()},{label:'Inline Code',run:()=>window.NoteMindFormat.commands.fmtCode()},{label:'Highlight',run:()=>format('highlight')},'-',{label:'Checklist',run:()=>format('checklist')},{label:'Bulleted List',run:()=>formatText('insertUnorderedList')},{label:'Numbered List',run:()=>format('numbered')},{label:'Indent List',run:()=>format('indent')},{label:'Outdent List',run:()=>format('outdent')},'-',{label:'Insert Image…',run:()=>$('insertImage').click()},{label:'Insert Table',run:addTable},{label:'Table',disabled:!selectionElement()?.closest('td,th'),submenu:tableItems()},'-',{label:'Collapse Headings',run:()=>collapseAll(true)},{label:'Expand Headings',run:()=>collapseAll(false)},{label:'Find in Notepad…',run:()=>N.command('findNote')}];
 function showTools(x,y){window.notemindMenu(items(),x,y);}
 function collapseAll(value){doc.meta ||= {};doc.meta.collapsed=value?[...rich.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(h=>h.dataset.headingKey):[];markDirty();decorate();}
 function decorate(){
  window.NoteMindCode?.decorate();window.NoteMindTables?.decorate();window.NoteMindStyles?.update();
  if(!visual)return;ensureEnd();const collapsed=new Set(doc.meta?.collapsed||[]);for(const el of rich.children)el.classList.remove('heading-folded');
  window.headingSeen=new Map();let folds=[];rich.querySelectorAll(':scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > h5,:scope > h6').forEach((h,i)=>{h.querySelectorAll('[data-editor-control]').forEach(b=>b.remove());const seen=(window.headingSeen||=new Map());h.dataset.headingKey=h.textContent+'#'+(seen.get(h.textContent)||0);seen.set(h.textContent,(seen.get(h.textContent)||0)+1);h.dataset.legacyKey=i+':'+h.textContent;});
  for(const el of rich.children){const level=/^H[1-6]$/.test(el.tagName)?Number(el.tagName[1]):0;if(level)folds=folds.filter(f=>f<level);if(folds.length)el.classList.add('heading-folded');if(level){const key=el.dataset.headingKey,legacy=el.dataset.legacyKey,closed=collapsed.has(key)||collapsed.has(legacy),b=document.createElement('button');b.type='button';b.className='heading-toggle';b.dataset.editorControl='fold';b.contentEditable='false';b.setAttribute('aria-label',(closed?'Expand ':'Collapse ')+el.textContent);b.title=(closed?'Expand':'Collapse')+' this heading and its contents';b.setAttribute('aria-expanded',String(!closed));b.textContent=closed?'▸':'▾';b.onmousedown=e=>e.preventDefault();b.onclick=e=>{e.preventDefault();doc.meta ||= {};const values=new Set(doc.meta.collapsed||[]);if(closed){values.delete(key);values.delete(legacy);}else values.add(key);doc.meta.collapsed=[...values];markDirty();decorate();};el.append(b);if(closed)folds.push(level);}}
 }
 rich.addEventListener('change',e=>{if(e.target.matches('input[type=checkbox]')){if(e.target.checked)e.target.setAttribute('checked','');else e.target.removeAttribute('checked');richChanged=true;markDirty();}});
 rich.addEventListener('keydown',e=>{if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;if(e.key==='Tab'){if(selectionElement()?.closest('li')){e.preventDefault();format(e.shiftKey?'outdent':'indent');}}
  if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&styledLineBreak()){e.preventDefault();return;}
  if(e.key==='Enter'&&!e.shiftKey){const li=selectionElement()?.closest('li.task-item');if(li){e.preventDefault();if(!li.textContent.trim()){const p=document.createElement('p');p.innerHTML='<br>';const list=li.parentElement;list.after(p);li.remove();if(!list.children.length)list.remove();const r=document.createRange();r.selectNodeContents(p);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r);}else{const range=getSelection().getRangeAt(0);range.deleteContents();const tail=document.createRange();tail.selectNodeContents(li);tail.setStart(range.startContainer,range.startOffset);const next=document.createElement('li');next.className='task-item';next.innerHTML='<input type="checkbox" aria-label="Complete task" contenteditable="false"> ';next.append(tail.extractContents());if(next.childNodes.length===2)next.append(document.createElement('br'));li.after(next);const r=document.createRange();r.setStart(next,2);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r);}richChanged=true;markDirty();}}
 });
 source.addEventListener('keydown',e=>{if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;if(e.key!=='Tab'&&insideFence(source.value,source.selectionStart))return;if(e.key==='Tab'){e.preventDefault();format(e.shiftKey?'outdent':'indent');}if(e.key==='Enter'&&!e.shiftKey){const at=source.selectionStart;if(at!==source.selectionEnd)return;const from=source.value.lastIndexOf('\n',at-1)+1,line=source.value.slice(from,at),match=line.match(/^(\s*)([-*+] |\d+\. )(\[[ xX]\] )?(.*)$/);if(!match)return;e.preventDefault();if(!match[4].trim())source.setRangeText('',from,at,'end');else{const bullet=/\d/.test(match[2])?(parseInt(match[2])+1)+'. ':match[2];source.setRangeText('\n'+match[1]+bullet+(match[3]?'[ ] ':''),at,at,'end');}markDirty();}});
 rich.addEventListener('contextmenu',e=>{if(e.target.closest('img[data-asset]'))return;e.preventDefault();const target=e.target.closest('td,th');window.notemindMenu([...(window.NoteMindClipboard?.items(e)||[]),...(target?tableItems(target):items())],e.clientX,e.clientY);});
 window.addEventListener('notemind-command',e=>{if(e.detail==='writingTools'){const button=$('writingTools'),rect=button.getBoundingClientRect();window.notemindMenu(window.NoteMindMenus?.formatItems()||items(),rect.left,rect.bottom,{trigger:button,label:'Formatting options'});} });
 const more=document.createElement('button');more.id='writingTools';more.textContent='More ▾';more.title='Writing tools';more.onclick=()=>{const r=more.getBoundingClientRect();showTools(r.left,r.bottom);};$('toolbar').insertBefore(more,$('toolbar').querySelector('.grow'));
 for(const [label,command]of [['☑','checklist'],['Highlight','highlight']]){const b=document.createElement('button');b.textContent=label;b.title=command==='checklist'?'Checklist':'Highlight';b.dataset.writing=command;b.onclick=()=>format(command);$('toolbar').insertBefore(b,more);}
 window.NoteMindWriting={format,insertMarkdown,insertText,indentKind,tableAction,addTable,decorate,collapseAll,items,insideFence,fenceState};
})();
