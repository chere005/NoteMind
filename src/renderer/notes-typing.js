(() => {
 // Typing shortcuts and ways out of blocks in the rich editor. The DOM work is in notes-input-rules.js; this connects it to keys,
 // clicks, the selection and history (each conversion is its own history step, so one undo gives back the typed characters).
 const rules=NoteMindInputRules,markdown=()=>!!window.NoteMindMode?.markdown?.();
 const caret=()=>{const s=getSelection();if(!visual||!s?.rangeCount||!s.isCollapsed)return null;const r=s.getRangeAt(0);return rich.contains(r.startContainer)?{node:r.startContainer,offset:r.startOffset}:null;};
 function put(point){if(!point)return;const r=document.createRange();r.setStart(point.node,point.offset);r.collapse(true);const s=getSelection();s.removeAllRanges();s.addRange(r);}
 function apply(run){NoteMindHistory.transaction(()=>{const point=run();if(point){put(point);richChanged=true;markDirty();window.NoteMindCode?.decorate?.();}});return true;}
 let presses=0,pressKey='',pressBlock=null,quiet=0,composing=false,hold=null;
 // Text that a command puts in (Replace All) is meant literally: no shortcut reads it.
 function literally(run){quiet++;try{return run();}finally{quiet--;}}
 // A blank note has no line yet. It gets one before the first character goes in, and Return makes paragraphs, so that the shortcuts, which
 // look for the line they are in, work from the first key on. Text that arrives bare by another way gets its line before it is saved.
 document.execCommand('defaultParagraphSeparator',false,'p');
 const isBlank=()=>{for(const n of rich.childNodes)if(n.nodeName!=='BR'&&(n.nodeType!==3||/[^ \t\r\n]/.test(n.data)))return false;return true;};
 function firstLine(){if(!visual||!isBlank())return;const p=rules.newParagraph(document);rich.replaceChildren(p);put({node:p,offset:0});}
 function ownLine(){const c=!composing&&caret();if(c&&rules.looseLine(rich,c))put(c);}
 // What is typed or pasted before the checkbox of an item goes behind it, and Return over a selection that starts there keeps the box.
 // Beside a table, outside its cells, and beside a drawing it goes into a line of its own.
 function pastBox(){const c=caret(),point=c&&rules.behindBox(rich,c);if(point)put(point);}
 function ownLineBeside(sides=''){const c=caret(),point=c&&(rules.besideTable(rich,c)||rules.besideDrawing(rich,c,sides));if(point)put(point);return point;}
 function keepBox(){
  const s=getSelection(),r=visual&&s.rangeCount&&!s.isCollapsed&&rich.contains(s.anchorNode)?s.getRangeAt(0):null,point=r&&rules.behindBox(rich,{node:r.startContainer,offset:r.startOffset});
  if(point&&r.comparePoint(point.node,point.offset)===0)s.setBaseAndExtent(point.node,point.offset,r.endContainer,r.endOffset);
 }
 rich.addEventListener('paste',()=>{pastBox();ownLineBeside();},true);
 // What is folded is not seen. Delete at the end of its heading, or Backspace at the start of the next one, would take all of it or draw visible
 // text into it, so the section opens first and nothing goes. Sections folded inside it open too when they stand between the two.
 function unfold(c,back){
  let block=c.node;while(block!==rich&&block.parentNode!==rich)block=block.parentNode;
  const folded=n=>!!n?.classList?.contains('heading-folded'),toggle=n=>n.querySelector?.('.heading-toggle[aria-expanded=false]'),beside=block!==rich&&block[back?'previousElementSibling':'nextElementSibling'];
  if(!folded(beside)||folded(block)||(c.node.nodeType===1?c.node:c.node.parentElement).closest('td,th'))return false;
  const rest=document.createRange();rest.selectNodeContents(block);if(back)rest.setEnd(c.node,c.offset);else rest.setStart(c.node,c.offset);
  const left=rest.cloneContents();left.querySelectorAll('[data-editor-control]').forEach(n=>n.remove());
  if(/[^\s\u200b]/.test(left.textContent)||left.querySelector((back?'br,':'')+'img,[contenteditable=false]'))return false;
  let opened=false;
  while(folded(beside)||folded(block)){let heading=back?beside:block;while(heading&&(folded(heading)||!toggle(heading)))heading=heading.previousElementSibling;if(!heading)break;toggle(heading).click();opened=true;}
  if(!opened)return false;NoteMindFooter.tell('The collapsed section is open now. Nothing was deleted.');return true;
 }
 rich.addEventListener('beforeinput',e=>{
  if(/^insert/.test(e.inputType)){firstLine();if(!e.isComposing){pastBox();ownLineBeside(/Paragraph|Break/.test(e.inputType)?'behind':'');}}
  const way=/^delete\w*(Backward|Forward)$/.exec(e.inputType)?.[1],c=way&&!e.isComposing&&e.cancelable&&!e.defaultPrevented&&caret();if(!c)return;
  if(unfold(c,way==='Backward')){e.preventDefault();return;}
  // Beside a drawing it is for the line there, not for a letter of the line next to it.
  const beside=rules.besideDrawing(rich,c,way==='Forward'?'behind':'before');if(beside){put(beside);Object.assign(c,beside);}
  rules.keepHidden(rich,c,way==='Backward');
  const below=way==='Forward'&&rules.deleteForward(rich,c);
  if(below?.caret){e.preventDefault();apply(()=>below.caret);}
 },true);
 rich.addEventListener('compositionstart',()=>{composing=true;firstLine();pastBox();ownLineBeside();},true);
 rich.addEventListener('compositionend',()=>{composing=false;ownLine();releaseCaret();plainSpace();});
 // The browser keeps a space typed right behind a footnote, code or bold text unbreakable, also once a word follows it, and it makes the one
 // behind a checkbox so.
 function plainSpace(){const c=caret(),n=c?.node,before=n?.previousSibling;if(n?.nodeType===3&&/^\u00a0[^\s]/.test(n.data)&&(before?.nodeName==='INPUT'||c.offset===2&&/\S$/.test(before?.textContent||''))){n.replaceData(0,1,' ');put(c);}}
 rich.addEventListener('input',e=>{composing=e.isComposing;ownLine();releaseCaret();if(e.inputType==='insertText'&&!composing)plainSpace();},true);
 // The control that holds the caret behind text a shortcut just formatted goes when the caret has moved on or has text to stand in.
 const before=c=>c.node.nodeType===1?c.node.childNodes[c.offset-1]:c.offset===0&&c.node.previousSibling;
 function releaseCaret(){if(!hold||composing)return;const c=caret();if(!c||before(c)!==hold){hold.remove();hold=null;}}
 rich.addEventListener('keyup',releaseCaret);
 // A note may start with a callout, and its label is locked. The browser finds no way past that: Select All took no edit afterwards, and
 // Ctrl+Home (Command-Up) did not move. So the note starts behind the label. Null for any other note.
 function top(){
  let n=rich.firstElementChild;for(;n&&!n.matches('.notemind-callout-label');n=n.firstElementChild)for(let b=n.previousSibling;b;b=b.previousSibling)if(b.nodeType===3&&/\S/.test(b.data))return null;
  return n&&{node:n.parentNode,offset:[...n.parentNode.childNodes].indexOf(n)+1};
 }
 const mac=window.notemind?.platform==='darwin',chosen=()=>{const s=getSelection(),r=visual&&s?.rangeCount&&!s.isCollapsed?s.getRangeAt(0):null,point=r&&rich.contains(r.commonAncestorContainer)&&top();return point&&r.comparePoint(point.node,point.offset)===0?{s,r,point}:null;};
 function pastLabel(){
  const {s,r,point}=chosen()||{};if(!r||r.startContainer===point.node&&r.startOffset===point.offset)return;
  const back=s.focusNode===r.startContainer&&s.focusOffset===r.startOffset,start=[point.node,point.offset],end=[r.endContainer,r.endOffset];s.setBaseAndExtent(...back?[...end,...start]:[...start,...end]);
 }
 // Select All was used on such a note.
 const whole=()=>{const r=chosen()?.r;return !!r&&r.endContainer===rich&&r.endOffset===rich.childNodes.length;};
 rich.addEventListener('keydown',e=>{
  pastLabel();if(e.defaultPrevented||e.isComposing||e.altKey)return;
  const every=e.keyCode===65&&!e.shiftKey&&(mac?e.metaKey&&!e.ctrlKey:e.ctrlKey&&!e.metaKey),start=e.key==='Home'&&(e.ctrlKey||e.metaKey)||mac&&e.key==='ArrowUp'&&e.metaKey;if(!every&&!start)return;
  const s=getSelection(),point=visual&&s?.rangeCount&&rich.contains(s.focusNode)&&top();if(!point)return;
  e.preventDefault();if(every){window.NoteMindPicture.selectAll();pastLabel();return;}
  if(e.shiftKey)s.extend(point.node,point.offset);else put(point);rich.parentElement.scrollTop=0;
 },true);
 document.addEventListener('selectionchange',()=>{
  releaseCaret();pastLabel();
  // A callout's label is not text: a click on it goes to the line below it.
  const c=caret(),label=c&&(c.node.nodeType===1?c.node:c.node.parentElement).closest('.notemind-callout-label');
  if(label)put({node:label.parentNode,offset:[...label.parentNode.childNodes].indexOf(label)+1});
 });
 rich.addEventListener('input',e=>{
  if(!visual||quiet||e.isComposing||e.inputType!=='insertText')return;
  const c=caret();if(!c)return;
  const done=rules.blockRule(rich,c)||null;
  if(done){apply(()=>done);return;}
  const inline=rules.inlineRule(rich,c,{markdown:markdown()});if(inline){
   hold=rich.querySelector('[data-editor-control=caret]');
   // Right before the sub-items of an item or the fold arrow of a heading there is no place to type without a line end.
   if(hold.nextSibling?.nodeType===1&&hold.nextSibling.matches('ul,ol,[data-editor-control]'))hold.after(document.createElement('br'));
   apply(()=>inline);
  }
 });
 rich.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.ctrlKey||e.metaKey||e.altKey||!visual)return;
  if(e.key==='Enter'){pastBox();keepBox();}
  let c=caret();if(!c)return;
  // A click beside a drawing in a list can leave the caret in the drawing itself, where no key does anything. A character needs its place there before
  // the browser looks for one: between the name of a callout and a drawing it finds none.
  const drawing=c.node.nodeType===1&&c.node.closest('.graphics-pane');
  if(drawing&&rich.contains(drawing)){c={node:drawing.parentNode,offset:[...drawing.parentNode.childNodes].indexOf(drawing)+1};put(c);}
  if(e.key.length===1)ownLineBeside();
  if(e.key==='Enter'&&!e.shiftKey){
   const point=rules.besideTable(rich,c)||rules.codeEnter(rich,c)||rules.enterRule(rich,c)||rules.enterOnEmptyItem(rich,c);
   if(point){e.preventDefault();e.stopImmediatePropagation();apply(()=>point);return;}
   const item=rules.besideDrawing(rich,c,'items');if(item){hold=item.node;put(item);}
   // Between that control and the line end above the sub-items of an item the browser would only break the line. Behind a character it starts a new
   // item, and the character goes with the input that follows.
   else if(hold&&before(c)===hold&&hold.nextSibling?.nodeName==='BR'&&hold.parentNode.matches('li:not(.task-item)')){const text=document.createTextNode('\u200b');hold.replaceWith(text);hold=text;put({node:text,offset:1});}
   return;
  }
  if(e.key==='Backspace'&&!e.shiftKey){
   // Behind freshly formatted text there is only the control that holds the caret: Backspace is for the text.
   if(hold&&before(c)===hold){const made=hold.previousSibling;hold.remove();hold=null;if(made)put({node:made,offset:made.childNodes.length});return;}
   if(unfold(c,true)){e.preventDefault();e.stopImmediatePropagation();return;}
   const point=rules.backspaceAtStart(rich,c);
   if(point){e.preventDefault();e.stopImmediatePropagation();apply(()=>point);}
   return;
  }
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   if(e.shiftKey)return;
   const pre=c.node.nodeType===3?c.node.parentElement?.closest('pre'):c.node.closest?.('pre');
   if(pre!==pressBlock||pressKey!==e.key)presses=0;
   // Let the picture handler measure the last visual line and open its temporary Body line on the first press.
   if(pre&&e.key==='ArrowDown'&&window.NoteMindImageGaps?.beforeImage?.(pre)){presses=0;return;}
   const result=rules.codeArrow(rich,c,e.key,presses+1);
   if(!result){presses=0;return;}
   e.preventDefault();
   if(result.wait){presses++;pressBlock=pre;pressKey=e.key;return;}
   presses=0;apply(()=>result.caret);
  }
 },true);
 // A click in the empty space under the last block puts the caret after it.
 rich.parentElement.addEventListener('pointerdown',event=>{
  if(!visual||event.button!==0||event.target!==rich.parentElement&&event.target!==rich)return;
  const last=rich.lastElementChild;if(!last||last.nodeName==='P'||event.clientY<last.getBoundingClientRect().bottom)return;
  event.preventDefault();event.stopImmediatePropagation();rich.focus({preventScroll:true});
  NoteMindHistory.transaction(()=>{const point=rules.afterLastBlock(rich);put(point);richChanged=true;markDirty();});
 },true);
 window.NoteMindTyping={caret,literally,whole};
})();
