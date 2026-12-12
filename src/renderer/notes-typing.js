(() => {
 // Typing shortcuts and ways out of blocks in the rich editor. The DOM work is in notes-input-rules.js; this connects it to keys,
 // clicks, the selection and history (each conversion is its own history step, so one undo gives back the typed characters).
 const rules=NoteMindInputRules,markdown=()=>!!window.NoteMindMode?.markdown?.();
 const caret=()=>{const s=getSelection();if(!visual||!s?.rangeCount||!s.isCollapsed)return null;const r=s.getRangeAt(0);return rich.contains(r.startContainer)?{node:r.startContainer,offset:r.startOffset}:null;};
 function put(point){if(!point)return;const r=document.createRange();r.setStart(point.node,point.offset);r.collapse(true);const s=getSelection();s.removeAllRanges();s.addRange(r);}
 function apply(run){NoteMindHistory.transaction(()=>{const point=run();if(point){put(point);richChanged=true;markDirty();window.NoteMindCode?.decorate?.();}});return true;}
 let presses=0,pressKey='',pressBlock=null;
 rich.addEventListener('input',e=>{
  if(!visual||e.isComposing||e.inputType!=='insertText'&&e.inputType!=='insertCompositionText')return;if(e.inputType==='insertCompositionText')return;
  const c=caret();if(!c)return;
  const done=rules.blockRule(rich,c)||null;
  if(done){apply(()=>done);return;}
  const inline=rules.inlineRule(rich,c,{markdown:markdown()});if(inline)apply(()=>inline);
 });
 rich.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.ctrlKey||e.metaKey||e.altKey||!visual)return;
  const c=caret();if(!c)return;
  if(e.key==='Enter'&&!e.shiftKey){
   const point=rules.codeEnter(rich,c)||rules.enterRule(rich,c)||rules.enterOnEmptyItem(rich,c);
   if(point){e.preventDefault();e.stopImmediatePropagation();apply(()=>point);}
   return;
  }
  if(e.key==='Backspace'&&!e.shiftKey){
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
 window.NoteMindTyping={caret};
})();
