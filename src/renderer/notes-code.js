(() => {
 const syntax=NoteMindDocument.syntax,stamps=new WeakMap();
 const language=code=>(code.className.match(/(?:^|\s)language-(\S+)/)||[])[1]||'';
 function selection(code){const s=getSelection();if(!s?.rangeCount||!code.contains(s.anchorNode)||!code.contains(s.focusNode))return null;const offset=(node,at)=>{const r=document.createRange();r.selectNodeContents(code);r.setEnd(node,at);return r.toString().length;};return {anchor:offset(s.anchorNode,s.anchorOffset),focus:offset(s.focusNode,s.focusOffset)};}
 function restore(code,point){if(!point)return;const at=offset=>{const walker=document.createTreeWalker(code,NodeFilter.SHOW_TEXT);let node,last;while((node=walker.nextNode())){last=node;if(offset<=node.length)return [node,offset];offset-=node.length;}return last?[last,last.length]:[code,0];};getSelection().setBaseAndExtent(...at(point.anchor),...at(point.focus));}
 function paint(code){
  const text=code.textContent,lang=language(code),stamp=stamps.get(code);if(stamp?.text===text&&stamp.lang===lang)return;
  const point=selection(code),html=syntax.highlight(text,lang);if(code.innerHTML!==html)code.innerHTML=html;stamps.set(code,{text,lang});restore(code,point);window.NoteMindFind?.refresh();
 }
 function choose(code,id){
  if(!rich.contains(code))return;
  NoteMindHistory.transaction(()=>{code.className=id?'language-'+id:'';richChanged=true;markDirty();});paint(code);decorateBlock(code);
 }
 function decorateBlock(code){
  const pre=code.parentElement;if(pre?.tagName!=='PRE')return;
  pre.classList.add('code-block');code.spellcheck=false;
  let button=pre.querySelector(':scope > [data-code-language]');
  if(!button){button=document.createElement('button');button.type='button';button.className='code-language';button.dataset.codeLanguage='';button.dataset.editorControl='code-language';button.contentEditable='false';button.onmousedown=e=>e.preventDefault();button.onclick=()=>{const current=syntax.resolve(language(code)),r=button.getBoundingClientRect();window.notemindMenu([{label:'Plain Text',checked:!current,run:()=>choose(code,'')},'-',...syntax.languages.map(item=>({label:item.label,checked:current===item.id,run:()=>choose(code,item.id)}))],r.left,r.bottom,{trigger:button,label:'Code language'});};pre.append(button);}
  button.textContent=syntax.label(language(code))+' ▾';button.setAttribute('aria-label','Code language: '+syntax.label(language(code)));button.title='Choose the language for syntax highlighting';
  runButton(pre,code);wireOutput(pre);
 }
 // Run: Python, C, C++ and Rust blocks run in place; the output shows under the code and is never saved (data-editor-control).
 const RUNNABLE=new Set(['python','c','cpp','rust']);let runningBlock=null;
 const runnable=code=>RUNNABLE.has(syntax.resolve(language(code)));
 function runButton(pre,code){
  let run=pre.querySelector(':scope > [data-code-run]');
  if(!runnable(code)){run?.remove();return;}
  if(!run){run=document.createElement('button');run.type='button';run.className='code-run';run.dataset.codeRun='';run.dataset.editorControl='code-run';run.contentEditable='false';run.onmousedown=e=>e.preventDefault();run.onclick=()=>runningBlock?.code===code?window.notemind.stopCode():runBlock(code);pre.append(run);}
  const busy=runningBlock?.code===code;run.textContent=busy?'■ Stop':'▶ Run';run.title=busy?'Stop this code':'Run this code block (F5 with the caret in it)';run.setAttribute('aria-label',run.title);run.disabled=!!runningBlock&&!busy;
 }
 function outputOf(pre){
  let out=pre.querySelector(':scope > [data-code-output]');
  if(!out){out=document.createElement('div');out.className='code-output';out.dataset.codeOutput='';out.dataset.editorControl='code-output';out.contentEditable='false';
   const head=document.createElement('div');head.className='code-output-head';const label=document.createElement('span');label.className='code-output-label';const close=document.createElement('button');close.type='button';close.className='code-output-close';close.textContent='×';close.title='Remove the output';close.setAttribute('aria-label','Remove the output');head.append(label,close);
   const text=document.createElement('pre');text.className='code-output-text';out.append(head,text);pre.append(out);}
  wireOutput(pre);
  return {out,label:out.querySelector('.code-output-label'),text:out.querySelector('.code-output-text')};
 }
 // The output is part of the note (§4.18): removing it is an edit.
 function wireOutput(pre){const out=pre.querySelector(':scope > [data-code-output]'),close=out?.querySelector('.code-output-close');if(!close||close.onclick)return;close.onmousedown=e=>e.preventDefault();close.onclick=()=>{if(runningBlock?.pre===pre||!rich.contains(out))return;NoteMindHistory.transaction(()=>{out.remove();richChanged=true;markDirty();});};}
 function refreshRunButtons(){for(const code of rich.querySelectorAll('pre > code'))if(code.parentElement.classList.contains('code-block'))runButton(code.parentElement,code);}
 async function runBlock(code){
  if(runningBlock||!rich.contains(code)||!runnable(code))return false;
  const pre=code.parentElement,lang=syntax.resolve(language(code)),view=outputOf(pre);
  runningBlock={code,pre,view};refreshRunButtons();view.out.dataset.state='running';view.label.textContent='Running…';view.text.textContent='';
  try{const result=await window.notemind.runCodeBlock(lang,code.textContent,activeTab?.doc?.path||null);view.text.textContent=result.output.replace(/\s+$/,'');view.label.textContent=result.code===0?'Output':result.code===null?'Could not run':'Exit '+result.code;view.out.dataset.state=result.code===0?'ok':result.code===null?'error':'failed';if(Number.isInteger(result.code))view.out.dataset.exit=String(result.code);else delete view.out.dataset.exit;if(rich.contains(view.out)&&!globalThis.NoteMindMode?.markdown?.()){richChanged=true;markDirty();}}
  catch(error){view.label.textContent='Could not run';view.text.textContent=error.message;view.out.dataset.state='error';delete view.out.dataset.exit;}
  finally{runningBlock=null;refreshRunButtons();}
  return true;
 }
 window.notemind.onCodeBlockOutput?.(text=>{if(!runningBlock)return;const t=runningBlock.view.text;t.textContent=(t.textContent+text).slice(-200000);});
 function decorate(){for(const code of rich.querySelectorAll('pre > code'))decorateBlock(code);}
 const activeCode=()=>{const s=getSelection(),node=s?.anchorNode,el=node?.nodeType===1?node:node?.parentElement;return el?.closest('pre > code');};
 let frame=0,composing=false;const pending=new Set();
 function schedule(){const code=activeCode();if(code&&rich.contains(code))pending.add(code);if(frame||composing||!pending.size)return;frame=requestAnimationFrame(()=>{frame=0;if(composing)return;for(const code of pending)if(visual&&rich.contains(code)){paint(code);decorateBlock(code);}pending.clear();});}
 function insert(code,text){
  if(!selection(code))return;
  NoteMindHistory.transaction(()=>{const s=getSelection(),range=s.getRangeAt(0),node=document.createTextNode(text);range.deleteContents();range.insertNode(node);range.setStart(node,text.length);range.collapse(true);s.removeAllRanges();s.addRange(range);rich.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));});
 }
 rich.addEventListener('paste',e=>{const code=activeCode(),text=e.clipboardData.getData('text/plain');if(!code||!selection(code)||!text)return;e.preventDefault();e.stopImmediatePropagation();insert(code,text.replace(/\r\n?/g,'\n'));},true);
 rich.addEventListener('beforeinput',e=>{if(e.isComposing)return;const code=activeCode();if(!code||!selection(code))return;if(e.inputType==='insertText'&&e.data?.includes('\n')){e.preventDefault();insert(code,e.data);}else if(['insertParagraph','insertLineBreak'].includes(e.inputType)){e.preventDefault();insert(code,'\n');}});
 rich.addEventListener('input',schedule);rich.addEventListener('compositionstart',()=>{composing=true;});rich.addEventListener('compositionend',()=>{composing=false;schedule();});
 rich.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;const code=activeCode();if(!code||!rich.contains(code)||!selection(code))return;
  if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();const p=document.createElement('p');p.append(document.createElement('br'));code.parentElement.after(p);const r=document.createRange();r.selectNodeContents(p);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r);richChanged=true;markDirty();return;}
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key==='Tab'&&!e.shiftKey){e.preventDefault();insert(code,'    ');}
  if(e.key==='Enter'){e.preventDefault();const point=selection(code),before=code.textContent.slice(0,point?.anchor||0),indent=e.shiftKey?'':(before.split('\n').at(-1).match(/^\s*/)?.[0]||'');insert(code,'\n'+indent);}
 });
 window.NoteMindCode={decorate,paint,choose,runActive:()=>{const code=activeCode();return code&&rich.contains(code)&&runnable(code)?(runBlock(code),true):false;}};decorate();
})();
