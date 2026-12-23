(() => {
 function fenceState(lines,open=null){const protectedLines=lines.map(line=>{const before=!!open;const match=line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);if(match){if(!open&&!(match[1][0]==='`'&&match[2].includes('`')))open=match[1];else if(open&&match[1][0]===open[0]&&match[1].length>=open.length&&!match[2].trim())open=null;}return before||!!open;});return {open,protectedLines};}
 const insideFence=(text,at)=>!!fenceState(text.slice(0,at).split('\n')).open;
 // Whether each line from a on starts inside a code block, asked for line by line in order: the text before a is walked once, when first asked.
 const fenceAt=(text,a)=>{let open;return line=>{if(open===undefined)open=fenceState(text.slice(0,a).split('\n')).open;const before=!!open;open=fenceState([line],open).open;return before;};};

 const selectionElement=()=>{const node=getSelection()?.anchorNode;return node?.nodeType===1?node:node?.parentElement;};
 function ensureEnd(){const last=rich.lastElementChild;if(!last||!(last.matches('table,.graphics-pane,.attachment-card,img[data-asset],.notemind-graphic,.notemind-footnotes')||last.querySelector('.graphics-pane,.attachment-card,img[data-asset]')))return;const line=document.createElement('p');line.dataset.editorTail='';line.append(document.createElement('br'));rich.append(line);}
 new MutationObserver(ensureEnd).observe(rich,{childList:true});
 rich.parentElement.addEventListener('pointerdown',event=>{const wrap=rich.parentElement;if(!visual||event.button!==0||event.target!==wrap&&event.target!==rich)return;const last=rich.lastElementChild,rect=wrap.getBoundingClientRect();if(!last||event.clientY<(event.target===rich?last.getBoundingClientRect().bottom:last.getBoundingClientRect().top)||event.clientX>=rect.right-16)return;event.preventDefault();rich.focus({preventScroll:true});
  // Below a final heading, quote or code block the writer means a new Body line, not more of that style.
  let target=last;if(last.matches('h1,h2,h3,h4,h5,h6,blockquote,pre')){target=document.createElement('p');target.append(document.createElement('br'));last.after(target);richChanged=true;markDirty();}
  const range=document.createRange();range.selectNodeContents(target);range.collapse(target!==last);getSelection().removeAllRanges();getSelection().addRange(range);});
 // ---------- what a selection covers ----------
 // Its parts in order: text with the selected stretch of it, and what else stands in a line (a picture, a break, a fixed part).
 const FIXED='[contenteditable=false],img,br,hr,input,textarea,svg',BLOCK='p,h1,h2,h3,h4,h5,h6,li,ul,ol,td,th,tr,tbody,table,blockquote,pre,div,section';
 const written=n=>/\S/.test(n.data),blockOf=n=>{const el=(n.nodeType===1?n:n.parentElement).closest(BLOCK);return el&&rich.contains(el)?el:rich;};
 // Only what lies between the ends of the range is looked at, so it takes no longer in a long note.
 function parts(range){
  const {startContainer:start,startOffset,endContainer:end,endOffset}=range,way=n=>{const on=new Map();if(rich.contains(n))for(;n!==rich;n=n.parentNode)on.set(n.parentNode,n);return on;},down=way(start),up=way(end),found=[];
  (function look(root){
   const stop=root===end?root.childNodes[endOffset]:up.get(root)?.nextSibling;
   for(let n=root===start?root.childNodes[startOffset]:down.get(root)||root.firstChild;n&&n!==stop;n=n.nextSibling){
    if(n.nodeType===3){const from=n===start?startOffset:0,to=n===end?endOffset:n.length;if(to>from)found.push({n,from,to});}
    else if(n.nodeType===1&&!n.matches('[data-editor-control],.notemind-callout-label')){if(n.matches(FIXED))found.push({n});else look(n);}
   }
  })(rich);
  return found;
 }
 // The selection without the blocks it only touches: a triple click ends at the start of the next one, which is not meant.
 function tight(range){
  if(!range||range.collapsed||!rich.contains(range.commonAncestorContainer))return range;
  const real=parts(range).filter(p=>p.to?/\S/.test(p.n.data.slice(p.from,p.to)):p.n.nodeName!=='BR'),made=range.cloneRange(),first=real[0],last=real.at(-1);if(!first)return range;
  if(first.to)made.setStart(first.n,first.from);else made.setStartBefore(first.n);
  if(last.to)made.setEnd(last.n,last.to);else made.setEndAfter(last.n);
  return made;
 }
 const choose=range=>{const s=getSelection();s.removeAllRanges();s.addRange(range);},caretAt=(node,offset)=>{const r=document.createRange();r.setStart(node,offset);r.collapse(true);choose(r);},caretAfter=n=>caretAt(n.parentNode,[...n.parentNode.childNodes].indexOf(n)+1);
 const placeholder=()=>document.createElement('br'),bare=line=>![...line.querySelectorAll(FIXED)].some(n=>n.nodeName!=='BR'&&!n.matches('[data-editor-control],.notemind-callout-label'))&&!parts((r=>(r.selectNodeContents(line),r))(document.createRange())).some(p=>p.to&&written(p.n));

 // Something that stands inside a line (a footnote, a citation, a link) goes into the line the caret is in, and the caret goes right behind it.
 // The browser's own insert put a fixed part at the end of a paragraph on a line of its own and left the caret inside it.
 function insertInline(html){
  if(!html)return;let range=tight(getSelection().getRangeAt(0));
  if(!range.collapsed){if(blockOf(range.startContainer)===blockOf(range.endContainer))range.deleteContents();else{choose(range);if(!window.NoteMindCode?.cutAcross())document.execCommand('delete');range=getSelection().getRangeAt(0);}}
  const element=()=>range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement,line=()=>{const p=document.createElement('p');p.append(placeholder());return p;};
  // Not inside a fixed part or code, which would hold it as plain characters.
  let locked;while((locked=element().closest('[contenteditable=false],code,pre'))&&rich.contains(locked)&&locked!==rich){
   if(locked.matches('pre')||locked.parentElement===rich){const p=line();(locked.closest('pre')||locked).after(p);range.setStart(p,0);}else range.setStartAfter(locked);
   range.collapse(true);
  }
  if(element()===rich||element().matches('blockquote,div')&&element().querySelector(':scope > :is('+BLOCK+')')){const p=line();range.insertNode(p);range.setStart(p,0);range.collapse(true);}
  // Coloured text cannot follow a footnote directly in the saved note (§4.17), so the number goes to the end of the word before.
  const place=(node,offset)=>{range.setStart(node,offset);range.collapse(true);},text=range.startContainer,tint=element().closest('.nm-color');
  if(text.nodeType===3&&html.includes('notemind-footnote-ref')&&(tint?/^\S/.test(text.data.slice(range.startOffset)):range.startOffset===text.length&&text.nextSibling?.matches?.('.nm-color'))){
   const before=text.data.slice(0,range.startOffset),word=before.trimEnd();if(word!==before)place(text,word.length);else if(tint)place(text,before.length+/^\S*/.exec(text.data.slice(before.length))[0].length);
  }
  // At the edge of bold text, a link or the like it goes beside that, not into it. A link cannot hold another link, nor a colour a footnote:
  // inside one of those, that ends before it and goes on after it.
  for(let box=element();rich.contains(box)&&box.matches(INLINE);box=element()){
   const side=(from,to)=>{const part=document.createRange();part.setStart(...from);part.setEnd(...to);return part;},shows=part=>{const f=part.cloneContents();return /\S/.test(f.textContent)||!!f.querySelector(FIXED);},at=[range.startContainer,range.startOffset],rest=side(at,[box,box.childNodes.length]);
   if(shows(rest)){if(!shows(side([box,0],at))){place(box.parentNode,[...box.parentNode.childNodes].indexOf(box));continue;}if(!box.matches('a,.nm-color'))break;const more=box.cloneNode(false);more.append(rest.extractContents());box.after(more);}
   range.setStartAfter(box);range.collapse(true);if(!shows(side([box,0],[box,box.childNodes.length])))box.remove();
  }
  const holder=document.createElement('template');holder.innerHTML=html;
  if(element().closest('mark'))for(const mark of holder.content.querySelectorAll('mark'))mark.replaceWith(...mark.childNodes);
  const box=blockOf(range.startContainer),last=holder.content.lastChild,empty=box!==rich&&bare(box)&&[...box.querySelectorAll('br')].filter(n=>blockOf(n)===box).at(-1);
  range.insertNode(holder.content);if(empty)empty.remove();const rest=last.nextSibling;if(rest?.nodeType===3&&!rest.length)rest.remove();caretAfter(last);
 }
 // Behind the list of footnotes at the end of the page the browser inserts nothing, without a word: a line of its own takes what comes.
 function lineBelowNotes(){
  const {rangeCount}=getSelection(),range=rangeCount?getSelection().getRangeAt(0):null;if(!range?.collapsed||range.startContainer!==rich)return;
  const seen=[...rich.childNodes].map((n,at)=>[n,at]).filter(([n])=>n.nodeType===1),before=seen.findLast(([,at])=>at<range.startOffset);
  if(before!==seen.at(-1)||!before?.[0].matches('section[contenteditable=false]'))return;
  const line=document.createElement('p');line.append(placeholder());rich.append(line);caretAt(line,0);
 }
 // Where the first or the last of several lines joins the line at the caret, the browser drops a fixed part of it (a footnote number, an
 // attachment, a missing picture) and the words after it. A sign stands for each fixed part until the lines are in.
 function insertBlocks(html){
  const holder=document.createElement('template');if(html.includes('contenteditable="false"'))holder.innerHTML=html;
  const fixed=[...holder.content.querySelectorAll('[contenteditable=false]')].filter(n=>!n.parentElement?.closest('[contenteditable=false]')&&n.closest('p,h1,h2,h3,h4,h5,h6,li,td,th'));
  if(!fixed.length)return document.execCommand('insertHTML',false,html);
  NoteMindHistory.transaction(()=>{
   fixed.forEach((n,at)=>n.replaceWith('\uFDD0'+at+'\uFDD1'));document.execCommand('insertHTML',false,holder.innerHTML);
   const walk=document.createTreeWalker(rich,4),texts=[];while(walk.nextNode())if(walk.currentNode.data.includes('\uFDD0'))texts.push(walk.currentNode);
   let last=null;
   for(let text of texts)for(let found;(found=/\uFDD0(\d+)\uFDD1/.exec(text.data))&&fixed[found[1]];){
    const before=text,sign=text.splitText(found.index),part=fixed[found[1]];text=sign.splitText(found[0].length);
    // Lines that end in a fixed part leave the caret in its sign.
    if(getSelection().anchorNode===sign)last=part;sign.replaceWith(part);for(const n of [before,text])if(!n.length)n.remove();
   }
   if(last)caretAfter(last);richChanged=true;
  });
 }
 // `options` go to the renderer: `footnoteLabels` names the footnotes whose definitions stand elsewhere in the note.
 function insertMarkdown(text,capturedRange=null,inline=false,options={}){if(visual){rich.focus();if(capturedRange&&rich.contains(capturedRange.startContainer)){const selection=getSelection();selection.removeAllRanges();selection.addRange(capturedRange.cloneRange());}else restoreCaret();if(inline)return NoteMindHistory.transaction(()=>{insertInline(render(text,{...options,inline:true}));richChanged=true;markDirty();decorate();});NoteMindHistory.transaction(()=>{const html=render(text,{...options,omitInlineFootnotes:true});window.NoteMindCode?.makeWay(html);lineBelowNotes();insertBlocks(html);richChanged=true;});}else source.setRangeText(text,source.selectionStart,source.selectionEnd,'end');markDirty();decorate();}
 function insertText(text){if(visual){restoreCaret();window.NoteMindCode?.cutAcross();document.execCommand('insertText',false,text);richChanged=true;}else source.setRangeText(text,source.selectionStart,source.selectionEnd,'end');markDirty();decorate();}

 // Return in a heading or quote starts a new line in the same style; Return on an empty line there leaves it for a Body paragraph.
 const controlNode=n=>n?.nodeType===1&&n.hasAttribute('data-editor-control');
 // A picture, drawing or rule counts as something written, although it has no text.
 const holds=n=>!!n&&n.nodeType!==3&&(n.nodeName==='IMG'||!!n.querySelector?.('img,hr,input,.notemind-graphic,.missing-image'));
 function leafBefore(node,offset){let n=node.nodeType===3?(offset>0?node:null):node.childNodes[offset-1],at=node;
  for(;;){while(!n){if(at===rich)return null;n=at.previousSibling;at=at.parentNode;}
   if(n.nodeType===3&&!n.length){at=n.parentNode;n=n.previousSibling;}else if(n.nodeType===1&&n.lastChild&&n.nodeName!=='BR'){at=n;n=n.lastChild;}else return n;}}
 function styledLineBreak(){
  const selection=getSelection();if(!visual||!selection.rangeCount)return false;const range=selection.getRangeAt(0),block=selectionElement()?.closest('h1,h2,h3,h4,h5,h6,blockquote');
  if(!block||!rich.contains(block)||selectionElement().closest('li,td,th,pre')&&block.contains(selectionElement().closest('li,td,th,pre')))return false;
  // Return over a selection deletes it first, as typing does; what is left of the last line joins the first.
  if(!range.collapsed)return NoteMindHistory.transaction(()=>{document.execCommand('delete');return getSelection().isCollapsed&&styledLineBreak();});
  const text=r=>{const f=r.cloneContents();f.querySelectorAll('[data-editor-control],.notemind-callout-label').forEach(n=>n.remove());return f.textContent.replace(/[\u200b\u00a0\s]/g,'')||(holds(f)?'picture':'');};
  const after=document.createRange();after.selectNodeContents(block);after.setStart(range.startContainer,range.startOffset);
  const before=document.createRange();before.selectNodeContents(block);before.setEnd(range.startContainer,range.startOffset);
  const atEnd=!text(after),empty=atEnd&&!text(before),previous=leafBefore(range.startContainer,range.startOffset),blankLine=atEnd&&previous?.nodeName==='BR'&&block.contains(previous);
  if(!empty&&!blankLine){
   // Behind a drawing, or a picture and the button after it, the browser would break the line of the next block instead.
   const box=range.startContainer;let to=box.nodeType===1?range.startOffset:0;while(controlNode(box.childNodes[to-1]))to--;const drawn=box.childNodes[to-1],line=box.nodeType===1&&box.closest('p'),rest=line&&block.contains(line)&&document.createRange();
   if(rest){rest.selectNodeContents(line);rest.setStart(range.startContainer,range.startOffset);}
   if((atEnd||rest&&!text(rest))&&holds(drawn)){
    // A break already behind it holds the new line open; one more would show as another empty line.
    if(![...box.childNodes].slice(to).some(n=>n.nodeName==='BR'))drawn.after(document.createElement('br'));
    drawn.after(document.createElement('br'));selection.collapse(box,to+1);richChanged=true;markDirty();return true;
   }
   document.execCommand('insertLineBreak');richChanged=true;markDirty();return true;
  }
  const p=document.createElement('p');p.append(document.createElement('br'));
  if(empty){if(block.matches('blockquote')&&block.parentElement?.closest('blockquote')){block.after(p);block.remove();}else{block.replaceWith(p);}}
  else{previous.remove();for(const n of [...block.childNodes])if(!controlNode(n)&&after.intersectsNode(n)&&!n.textContent.trim()&&!holds(n)&&n!==previous)n.remove();while(block.lastChild&&block.lastChild.nodeName==='BR')block.lastChild.remove();block.after(p);}
  const r=document.createRange();r.setStart(p,0);r.collapse(true);selection.removeAllRanges();selection.addRange(r);richChanged=true;markDirty();decorate();return true;
 }

 // A line break at the edge of bold text, or anywhere in inline code or a highlight, would be saved inside the marks and read back as loose
 // signs. It moves out; the marks close before it and, when text follows, open again after it. Bold at the very end of a heading goes on in its
 // next line.
 const INLINE='b,strong,i,em,u,ins,s,del,strike,mark,code,a,span,font,sub,sup';
 function freeBreak(){
  const s=getSelection();if(!s.rangeCount)return;const keep=[s.anchorNode,s.anchorOffset],br=leafBefore(...keep);if(br?.nodeName!=='BR'||br.closest('pre'))return;
  const says=(box,from,to)=>{const r=document.createRange();r.selectNodeContents(box);if(from)r.setStartAfter(from);if(to)r.setEndBefore(to);return parts(r).some(p=>p.to?written(p.n):p.n.nodeName!=='BR');};let moved=false;
  for(let box=br.parentElement;box!==rich&&box.matches(INLINE);box=br.parentElement){
   const before=says(box,null,br),after=says(box,br);if(!box.matches('code,mark,.nm-color')&&(before&&after||!says(blockOf(box),br)&&blockOf(box).matches('h1,h2,h3,h4,h5,h6')))return moved&&settle();
   const r=document.createRange();r.setStartAfter(br);r.setEnd(box,box.childNodes.length);const rest=r.extractContents();
   if(after){const next=box.cloneNode(false);next.append(rest);box.after(br,next);}else box.after(br,rest);
   if(!before)box.remove();moved=true;
  }
  if(moved)settle();
  function settle(){if(keep[0].nodeType===3&&rich.contains(keep[0]))caretAt(...keep);else caretAfter(br);}
 }
 rich.addEventListener('input',e=>{
  if(!visual||e.isComposing)return;if(e.inputType==='insertLineBreak')freeBreak();
  // Return behind a highlight takes an empty highlight along, which would be saved as loose == signs.
  else if(e.inputType==='insertParagraph'){const mark=selectionElement()?.closest('mark'),br=mark?.querySelector('br');if(br&&bare(mark)){mark.replaceWith(br);caretAt(br.parentNode,[...br.parentNode.childNodes].indexOf(br));}}
 },true);

 // ---------- Highlight and Inline Code ----------
 // Both are saved inside one line, so each stretch of selected text gets its own: never around a block, a line break, a picture or the text of
 // another list item. When all the selected text has it already, it is taken off that text; otherwise all of it gets it. With `keep` it is
 // never taken off.
 function toggleMark(tag,keep=false){
  const live=getSelection();if(!live.rangeCount||live.isCollapsed)return;const range=tight(live.getRangeAt(0)),code=tag==='code';
  const own=n=>{const el=n.parentElement.closest(tag);return el&&rich.contains(el)?el:null;},unit=n=>own(n)||!code&&n.parentElement.closest('code')||n;
  // Footnote numbers may stand in a highlight. Code that holds == cannot: the first == would end the highlight.
  const fits=n=>n.nodeType===3?!n.parentElement.closest('pre')&&!(!code&&n.parentElement.closest('code')?.textContent.includes('==')):!code&&n.matches('sup[data-notemind-footnote]');
  const picked=parts(range).map(p=>({...p,fits:fits(p.n)})),text=picked.filter(p=>p.fits&&p.to&&/\S/.test(p.n.data.slice(p.from,p.to)));if(!text.length)return;
  const off=text.every(p=>own(p.n));if(off&&keep)return;let last;
  NoteMindHistory.transaction(()=>{
   for(const p of picked)if(p.to&&p.fits){if(p.to<p.n.length)p.n.splitText(p.to);if(p.from)p.n=p.n.splitText(p.from);}
   const first=text[0].n;last=text.at(-1).n;
   if(off){for(const p of picked)if(p.fits&&own(p.n))takeOut(p.n,own(p.n));}
   else{
    const runs=[];let run=null,place=null;
    for(const {n,fits} of picked){if(!fits){run=null;continue;}const here=code?unit(n).parentNode:blockOf(n);if(!run||here!==place)runs.push(run=[]);place=here;run.push(n);}
    for(const nodes of runs){while(nodes.length&&nodes[0].nodeType===3&&!written(nodes[0]))nodes.shift();while(nodes.length&&nodes.at(-1).nodeType===3&&!written(nodes.at(-1)))nodes.pop();if(nodes.some(n=>n.nodeType===3&&written(n)))mark(nodes);}
   }
   live.setBaseAndExtent(first,0,last,last.length);richChanged=true;markDirty();
  });
  // The edges of a node as high as it still is the edge, so that splitting leaves no empty marks behind.
  function edge(n,side,stop){while(!n[side]&&n.parentNode!==stop)n=n.parentNode;return n;}
  function takeOut(n,box){
   const cut=(from,to)=>{const r=document.createRange();r.setStart(...from);r.setEnd(...to);const kept=r.extractContents();if(!/\S/.test(kept.textContent)&&!kept.querySelector?.(FIXED))return kept;const copy=box.cloneNode(false);copy.append(kept);return copy;};
   const start=edge(n,'previousSibling',box),end=edge(n,'nextSibling',box),index=x=>[...x.parentNode.childNodes].indexOf(x);
   if(end!==box.lastChild||end.parentNode!==box)box.after(cut([end.parentNode,index(end)+1],[box,box.childNodes.length]));
   if(start!==box.firstChild||start.parentNode!==box)box.before(cut([box,0],[start.parentNode,index(start)]));
   box.replaceWith(...box.childNodes);
  }
  function mark(nodes){
   // Spaces at its ends stay outside, as they are saved.
   const head=nodes[0],tail=nodes.at(-1);
   if(tail.nodeType===3&&unit(tail)===tail&&/\s$/.test(tail.data))tail.splitText(tail.data.trimEnd().length);
   if(head.nodeType===3&&unit(head)===head&&/^\s/.test(head.data)){const rest=head.splitText(head.length-head.data.trimStart().length);nodes[0]=rest;if(tail===head)nodes[nodes.length-1]=rest;if(last===head)last=rest;}
   const from=unit(nodes[0]),to=unit(nodes.at(-1));
   // A highlight inside one link or colour stays in it; bold and italic are split around it.
   let stop=code?from.parentNode:blockOf(from);const wrap=!code&&from.parentElement.closest('a,.nm-color');if(wrap&&wrap.contains(to)&&wrap!==to&&rich.contains(wrap))stop=wrap;
   const r=document.createRange();r.setStartBefore(edge(from,'previousSibling',stop));r.setEndAfter(edge(to,'nextSibling',stop));
   const made=document.createElement(tag);made.append(r.extractContents());for(const inner of made.querySelectorAll(tag))inner.replaceWith(...inner.childNodes);r.insertNode(made);
   for(const [side,add] of [['previousSibling','prepend'],['nextSibling','append']]){let other=made[side];while(other&&other.nodeType===3&&!other.length){other.remove();other=made[side];}if(other?.nodeType===1&&other.matches(tag)){made[add](...other.childNodes);other.remove();}}
  }
 }

 // Indent applies to lists, quotes and code; Body text and headings have no indent in Markdown.
 const listLine=/^\s*(?:[-*+]|\d+[.)])\s/,quoteLine=/^\s*>/;
 function indentKind(){if(!visual){const v=source.value,a=v.lastIndexOf('\n',source.selectionStart-1)+1,b=v.indexOf('\n',source.selectionEnd),fenced=fenceAt(v,a);return v.slice(a,b<0?v.length:b).split('\n').some(line=>listLine.test(line)||quoteLine.test(line)||fenced(line))?'source':null;}
  const el=selectionElement();if(!el||!rich.contains(el))return null;return el.closest('li')?'list':el.closest('pre')?'code':el.closest('blockquote')?'quote':null;}
 function indentSource(deeper){const v=source.value,a=v.lastIndexOf('\n',source.selectionStart-1)+1,endIndex=v.indexOf('\n',source.selectionEnd),b=endIndex<0?v.length:endIndex,fence=fenceAt(v,a);
  const lines=v.slice(a,b).split('\n').map(line=>{const fenced=fence(line);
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
  labels();richChanged=true;markDirty();decorate();}
 // Every item the selection touches moves one level, with its own sub-items; what is selected stays selected.
 function indentItems(deeper){
  const live=getSelection(),range=live.getRangeAt(0),all=new Set(range.collapsed?[selectionElement().closest('li')]:parts(tight(range)).map(p=>(p.n.nodeType===1?p.n:p.n.parentElement).closest('li'))),items=[...all].filter(li=>li&&rich.contains(li)&&![...all].some(other=>other&&other!==li&&other.contains(li)));
  const keep=[live.anchorNode,live.anchorOffset,live.focusNode,live.focusOffset],stuck=new Set();let moved=false;
  if(deeper)for(const li of items){
   // The first item of a list has nothing to go under, and neither have the selected ones that follow it.
   const above=li.previousElementSibling;if(!above||stuck.has(above)){stuck.add(li);continue;}
   let list=above.querySelector(':scope > ul,:scope > ol');if(!list){list=document.createElement(li.parentElement.tagName);above.append(list);}list.append(li);moved=true;
  }
  // From the last one up, so that each lands above the one after it.
  else for(const li of items.reverse())if(NoteMindInputRules.outdent(li))moved=true;
  if(moved&&rich.contains(keep[0])&&rich.contains(keep[2]))live.setBaseAndExtent(...keep);
  return moved;
 }
 function place(root,from,to){const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),point=n=>{let left=n;for(let t=walk.currentNode=root,x=walk.nextNode();x;x=walk.nextNode()){if(left<=x.length)return[x,left];left-=x.length;}return[root,root.childNodes.length];};const r=document.createRange();r.setStart(...point(from));r.setEnd(...point(to));getSelection().removeAllRanges();getSelection().addRange(r);}
 function sourceLines(fn){const a=source.selectionStart,b=source.selectionEnd,v=source.value,start=v.lastIndexOf('\n',a-1)+1,endIndex=v.indexOf('\n',b),end=endIndex<0?v.length:endIndex;source.setRangeText(v.slice(start,end).split('\n').map(fn).join('\n'),start,end,'select');markDirty();}
 function format(command){
  if(!visual){if(command==='highlight'){const a=source.selectionStart,b=source.selectionEnd;source.setRangeText('=='+(source.value.slice(a,b)||'highlight')+'==',a,b,'select');markDirty();}else if(command==='checklist')sourceLines(line=>/^\s*[-*+] \[[ x]\] /i.test(line)?line.replace(/\[[ x]\]/i,m=>m==='[ ]'?'[x]':'[ ]'):line.replace(/^(\s*)(?:[-*+] |\d+\. )?/,'$1- [ ] '));else if(command==='numbered')sourceLines((line,i)=>line.replace(/^(\s*)(?:[-*+] |\d+\. )?/,'$1'+(i+1)+'. '));else if(command==='indent'||command==='outdent')indentSource(command==='indent');return;}
  // A keyboard command in the editor uses the live selection; the remembered caret can be stale after a block moved.
  const live=getSelection();if(document.activeElement!==rich||!live.rangeCount||!rich.contains(live.anchorNode))restoreCaret();
  if(command==='highlight'){toggleMark('mark');decorate();return;}
  if(command==='checklist'){let li=selectionElement()?.closest('li');if(!li){document.execCommand('insertUnorderedList');li=selectionElement()?.closest('li');}if(li){const old=li.querySelector(':scope > input[type=checkbox]');if(old){old.remove();li.classList.remove('task-item');}else{const input=document.createElement('input');input.type='checkbox';input.contentEditable='false';input.setAttribute('aria-label','Complete task');li.prepend(input,document.createTextNode(' '));li.classList.add('task-item');}}}
  else if(command==='numbered')document.execCommand('insertOrderedList');
  else if((command==='indent'||command==='outdent')&&!selectionElement()?.closest('li')){indentBlock(command==='indent');return;}
  else if(command==='indent'||command==='outdent'){if(!indentItems(command==='indent'))return;}
  richChanged=true;markDirty();decorate();
 }
 function addTable(){window.NoteMindTables.add();}
 function tableAction(command,target){window.NoteMindTables.action(command,target);}
 function collapseAll(value){doc.meta ||= {};doc.meta.collapsed=value?[...rich.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(h=>h.dataset.headingKey):[];markDirty();decorate();}
 function decorate(){
  window.NoteMindCode?.decorate();window.NoteMindTables?.decorate();window.NoteMindStyles?.update();
  if(!visual)return;ensureEnd();labels();const collapsed=new Set(doc.meta?.collapsed||[]);for(const el of rich.children)el.classList.remove('heading-folded');
  window.headingSeen=new Map();let folds=[];rich.querySelectorAll(':scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > h5,:scope > h6').forEach((h,i)=>{h.querySelectorAll('[data-editor-control=fold]').forEach(b=>b.remove());
   // Between a footnote number that ends the heading and the fold arrow there is no place to type without a line end.
   if(h.lastChild?.nodeType===1&&h.lastChild.matches('[contenteditable=false]'))h.append(placeholder());
   const seen=(window.headingSeen||=new Map());h.dataset.headingKey=h.textContent+'#'+(seen.get(h.textContent)||0);seen.set(h.textContent,(seen.get(h.textContent)||0)+1);h.dataset.legacyKey=i+':'+h.textContent;});
  for(const el of rich.children){const level=/^H[1-6]$/.test(el.tagName)?Number(el.tagName[1]):0;if(level)folds=folds.filter(f=>f<level);if(folds.length)el.classList.add('heading-folded');if(level){const key=el.dataset.headingKey,legacy=el.dataset.legacyKey,closed=collapsed.has(key)||collapsed.has(legacy),b=document.createElement('button');b.type='button';b.className='heading-toggle';b.dataset.editorControl='fold';b.contentEditable='false';b.setAttribute('aria-label',(closed?'Expand ':'Collapse ')+el.textContent);b.title=(closed?'Expand':'Collapse')+' this heading and its contents';b.setAttribute('aria-expanded',String(!closed));b.textContent=closed?'▸':'▾';b.onmousedown=e=>e.preventDefault();b.onclick=e=>{e.preventDefault();doc.meta ||= {};const values=new Set(doc.meta.collapsed||[]);if(closed){values.delete(key);values.delete(legacy);}else values.add(key);doc.meta.collapsed=[...values];markDirty();decorate();};el.append(b);if(closed)folds.push(level);}}
 }
 // The label of a callout shows its kind and is never text: nothing can be typed into it, it stands first in its callout and nowhere else, and
 // an empty callout has a line to type on. A callout deleted together with the text before it leaves a frame without lines, which goes too; `all`
 // says that everything was selected, and then the callout the note started with does not stay behind either. `left` is the callout or code
 // block at the end of a selection that began above it: when nothing is left in it, it goes as well.
 const LABELS={NOTE:'Note',TIP:'Tip',IMPORTANT:'Important',WARNING:'Warning',CAUTION:'Caution'};
 const LINES='p,h1,h2,h3,h4,h5,h6,li,pre,td,th,'+FIXED;
 function labels(all=false,left=null){
  if(left&&rich.contains(left)&&bare(left)){if(left.contains(getSelection().anchorNode)){const p=document.createElement('p');p.append(placeholder());left.replaceWith(p);caretAt(p,0);}else left.remove();}
  for(const label of rich.querySelectorAll('.notemind-callout-label'))if(label.closest('[data-callout]')?.querySelector('.notemind-callout-label')!==label)label.remove();
  for(const box of rich.querySelectorAll('blockquote[data-callout]')){
   if(!box.querySelector(LINES)&&!/\S/.test(box.textContent)&&!box.contains(getSelection().anchorNode)){box.remove();continue;}
   let label=box.querySelector('.notemind-callout-label'),line=box.firstElementChild;while(line?.matches('[data-editor-control]'))line=line.nextElementSibling;
   if(!label||label.closest('blockquote')!==box||label.parentElement!==line){
    if(label&&label.closest('blockquote')!==box||!label){label=document.createElement('span');label.className='notemind-callout-label';label.setAttribute('aria-hidden','true');}
    if(line?.nodeName!=='P'){line=document.createElement('p');box.prepend(line);}
    line.prepend(label);
   }
   if(label.textContent!==LABELS[box.dataset.callout]&&LABELS[box.dataset.callout])label.textContent=LABELS[box.dataset.callout];
   if(label.contentEditable!=='false')label.contentEditable='false';
   if(!line.nextElementSibling&&!line.querySelector('br')&&bare(line))line.append(placeholder());
  }
  if(all&&bare(rich)){const p=document.createElement('p');p.append(placeholder());rich.replaceChildren(p);caretAt(p,0);}
 }
 // Return in a checklist item: the rest of the line goes into a new item with a box of its own; an empty item leaves the list, unless `stay`.
 function splitTask(li,stay=false){
  if(!li?.matches('.task-item'))return false;
  if(!stay&&!li.textContent.trim()&&![...li.querySelectorAll(FIXED)].some(n=>!/^(BR|INPUT)$/.test(n.nodeName))){const p=document.createElement('p');p.innerHTML='<br>';const list=li.parentElement;list.after(p);li.remove();if(!list.children.length)list.remove();const r=document.createRange();r.selectNodeContents(p);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r);}else{const range=getSelection().getRangeAt(0);range.deleteContents();const tail=document.createRange();tail.selectNodeContents(li);tail.setStart(range.startContainer,range.startOffset);const next=document.createElement('li');next.className='task-item';next.innerHTML='<input type="checkbox" aria-label="Complete task" contenteditable="false"> ';next.append(tail.extractContents());
   // The sub-items go along with the rest of the line. When nothing is left of the line itself, it still needs a place to type above them.
   const own=next.childNodes[2];if(own?.nodeName==='P')own.replaceWith(...own.childNodes);const kids=[...next.childNodes].slice(2),sub=kids.findIndex(n=>/^(UL|OL)$/.test(n.nodeName)),line=sub<0?kids:kids.slice(0,sub);if(!line.some(n=>n.textContent.trim()||n.nodeType===1&&(n.matches(FIXED)||n.querySelector(FIXED)))){line.forEach(n=>n.remove());next.childNodes[1].after(placeholder());}li.after(next);const r=document.createRange();r.setStart(next,2);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r);}
  richChanged=true;markDirty();return true;
 }
 // Return over a selection that reaches from one list item into another line deletes it first, as typing does, and then splits the line that is left.
 function returnAcross(){
  const range=getSelection().getRangeAt(0),item=n=>(n.nodeType===1?n:n.parentElement).closest('li');if(range.collapsed||item(range.startContainer)===item(range.endContainer))return false;
  return NoteMindHistory.transaction(()=>{document.execCommand('delete');if(!getSelection().isCollapsed)return false;if(!styledLineBreak()&&!splitTask(selectionElement()?.closest('li'),true))document.execCommand('insertParagraph');return true;});
 }
 rich.addEventListener('change',e=>{if(e.target.matches('input[type=checkbox]')){if(e.target.checked)e.target.setAttribute('checked','');else e.target.removeAttribute('checked');richChanged=true;markDirty();}});
 rich.addEventListener('keydown',e=>{if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;if(e.key==='Tab'){const el=selectionElement();if(el?.closest('li')){e.preventDefault();format(e.shiftKey?'outdent':'indent');}
   // Tables and code keep their own Tab. Elsewhere Tab stays in the note: a quote nests or lifts; Body text and headings have no Markdown indent, so nothing changes.
   else if(visual&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&document.activeElement===rich&&el&&rich.contains(el)&&!el.closest('td,th,pre')){e.preventDefault();if(el.closest('blockquote'))indentBlock(!e.shiftKey);}}
  if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&styledLineBreak()){e.preventDefault();return;}
  if(e.key==='Enter'&&!e.shiftKey){const li=selectionElement()?.closest('li');if(li?.matches('.task-item')){e.preventDefault();if(!returnAcross())splitTask(li);}}
 });
 source.addEventListener('keydown',e=>{if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;if(e.key!=='Tab'&&insideFence(source.value,source.selectionStart))return;if(e.key==='Tab'){e.preventDefault();format(e.shiftKey?'outdent':'indent');}if(e.key==='Enter'&&!e.shiftKey){const at=source.selectionStart;if(at!==source.selectionEnd)return;const from=source.value.lastIndexOf('\n',at-1)+1,line=source.value.slice(from,at),match=line.match(/^(\s*)([-*+] |\d+\. )(\[[ xX]\] )?(.*)$/);if(!match)return;e.preventDefault();if(!match[4].trim())source.setRangeText('',from,at,'end');else{const bullet=/\d/.test(match[2])?(parseInt(match[2])+1)+'. ':match[2];source.setRangeText('\n'+match[1]+bullet+(match[3]?'[ ] ':''),at,at,'end');}markDirty();}});
 window.addEventListener('notemind-command',e=>{if(e.detail==='writingTools')$('writingTools').click();});
 const more=document.createElement('button');more.id='writingTools';$('toolbar').insertBefore(more,$('toolbar').querySelector('.grow'));
 for(const [label,command]of [['☑','checklist'],['Highlight','highlight']]){const b=document.createElement('button');b.textContent=label;b.title=command==='checklist'?'Checklist':'Highlight';b.dataset.writing=command;b.onclick=()=>format(command);$('toolbar').insertBefore(b,more);}
 window.NoteMindWriting={format,insertMarkdown,insertText,parts,tight,toggleMark,labels,indentKind,tableAction,addTable,decorate,collapseAll,insideFence,fenceState};
})();
