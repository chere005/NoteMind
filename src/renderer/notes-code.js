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
 // The line break that ends a block draws no line of its own. A new empty line at the very end needs one more behind the caret, or the browser
 // would put what is typed next on the line above.
 function insert(code,text){
  if(!selection(code))return;
  NoteMindHistory.transaction(()=>{const s=getSelection(),range=s.getRangeAt(0),node=document.createTextNode(text);range.deleteContents();range.insertNode(node);range.selectNodeContents(code);range.setStart(node,text.length);if(text.endsWith('\n')&&!range.toString())node.data+='\n';range.setStart(node,text.length);range.collapse(true);s.removeAllRanges();s.addRange(range);rich.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));});
 }
 // A selection that starts in code and ends below the block. What is left of its last line joins the code, and the browser would put breaks there
 // that code does not have. So the selection goes first, as with typing, and then the text goes into the code. A table does not go into code.
 function startsInCode(){const s=getSelection();if(!s?.rangeCount||s.isCollapsed)return false;const r=s.getRangeAt(0),block=n=>(n.nodeType===1?n:n.parentElement)?.closest('pre > code'),code=block(r.startContainer);return !!code&&rich.contains(code)&&block(r.endContainer)!==code;}
 // Code has no place for a footnote, the address of a link, a picture or an attachment: a line that joins the code loses them.
 const LINE='p,li,h1,h2,h3,h4,h5,h6',elementAt=n=>n.nodeType===1?n:n.parentElement;
 const shown=text=>/[^\s\u200b]/.test(text),bareAddress=text=>text.replace(/^(?:mailto:|https?:\/\/)/i,''),named=a=>bareAddress(a.textContent)!==bareAddress(a.getAttribute('href'));
 const holdsMore=range=>[...range.cloneContents().querySelectorAll('a[href],img,input,[contenteditable=false]:not([data-editor-control],.notemind-callout-label)')].some(n=>n.nodeName!=='A'||named(n));
 // What is left of that last line joins the code when it is only words. A line that still holds more stays below the code as what it was, and the
 // code keeps its head. False where nothing is lost: words that take the place of the whole code stay a line of text, and a table keeps its cells.
 // With `always` the line stays below whatever it holds.
 function cutAcross(always=false){
  if(!visual||!startsInCode())return false;
  const s=getSelection(),r=s.getRangeAt(0),code=elementAt(r.startContainer).closest('pre > code'),pre=code.parentNode,last=elementAt(r.endContainer),line=last.closest(LINE);
  if(!line||!rich.contains(line)||last.closest('td,th,.notemind-footnotes'))return false;
  const kept=document.createRange(),head=document.createRange(),between=document.createRange();kept.selectNodeContents(code);kept.setEnd(r.startContainer,r.startOffset);if(!kept.toString())return false;
  kept.selectNodeContents(line);kept.setStart(r.endContainer,r.endOffset);
  if(!always&&!holdsMore(kept))return false;
  head.selectNodeContents(code);head.setStart(r.startContainer,r.startOffset);between.setStartAfter(pre);between.setEnd(r.endContainer,r.endOffset);
  // The line end that closes the code stays, and a task keeps its box.
  let end=code;while(end.lastChild)end=end.lastChild;if(end.nodeType===3&&end.data.endsWith('\n')&&head.comparePoint(end,end.length-1)>=0)head.setEnd(end,end.length-1);
  const item=last.closest('li.task-item'),box=item&&!item.contains(pre)&&item.querySelector('input'),at=box&&box.parentNode;
  between.deleteContents();head.deleteContents();if(box&&!box.isConnected)(at.isConnected?at:item).prepend(box);
  for(let n=last;n!==line&&!n.textContent&&!n.querySelector('img,input,[contenteditable=false]');){const up=n.parentNode;n.remove();n=up;}
  s.removeAllRanges();s.addRange(head);richChanged=true;return true;
 }
 // Makes way for what is put in as drawn (`html`). A picture, an attachment, a page break or a table has no place in code: it goes below the block and
 // leaves the code as it is. Over a selection that ends below the code the browser itself puts a table there, and the text above it into the code.
 function makeWay(html){
  const holder=document.createElement('template');holder.innerHTML=html;const across=startsInCode(),solid=!!holder.content.querySelector('img,hr,[contenteditable=false]'+(across?'':',table'));
  // A selection that ends in a table or in other code goes the browser's way, and then there is only a caret in the code.
  if(across&&(solid||holder.content.children.length<2)&&!cutAcross(solid)&&solid)document.execCommand('delete');
  if(!solid)return;
  const s=getSelection(),n=s.rangeCount&&s.getRangeAt(0).startContainer,pre=n&&(n.nodeType===1?n:n.parentElement).closest('pre');if(!pre||!rich.contains(pre)||!pre.contains(s.getRangeAt(0).endContainer))return;
  const line=document.createElement('p');line.append(document.createElement('br'));pre.after(line);s.collapse(line,0);
 }
 // Backspace at the start of the line below the code, and Delete at the end of the code, join the two in the same way. Such a line stays below, with
 // a word why; Backspace goes to the end of the code. Only the line itself joins, up to a break, a list or the next block, and an empty block of
 // code gives way to the line, which then keeps all it holds.
 const PARTS=LINE+',ul,ol,pre,blockquote,table,hr,div',part=n=>n?.nodeType===1&&n.matches(PARTS);
 function staysBelow(forward){
  const s=getSelection();if(!visual||!s.rangeCount||!s.isCollapsed||!rich.contains(s.anchorNode))return false;
  const {startContainer:at,startOffset:offset}=s.getRangeAt(0),between=document.createRange(),kept=document.createRange();let code,line;
  if(forward){
   code=elementAt(at).closest('pre > code');if(!code||!rich.contains(code))return false;
   between.selectNodeContents(code);between.setStart(at,offset);if(!/^\n?$/.test(between.toString()))return false;
   // In a list item words can stand beside the code, or first in the item, without a paragraph of their own.
   const pre=code.parentNode,seen=n=>{while(n&&(n.nodeType===8||n.nodeType===3&&!shown(n.data)))n=n.nextSibling;return n;},next=seen(pre.nextSibling),beside=next&&!part(next);
   line=beside?pre.parentNode:[...rich.querySelectorAll(LINE)].find(n=>code.compareDocumentPosition(n)===4&&!part(seen(n.firstChild)));if(!line)return false;
   kept.selectNodeContents(line);if(beside)kept.setStartBefore(next);between.setStartAfter(pre);between.setEnd(kept.startContainer,kept.startOffset);
  }else{
   // Most presses stand behind words of their own line. They end here: from the code to the caret it can be the whole note.
   if(at.nodeType===3&&shown(at.data.slice(0,offset)))return false;
   line=elementAt(at).closest(LINE);if(!line||!rich.contains(line))return false;
   const above=box=>[...box.querySelectorAll('pre > code')].findLast(n=>n.compareDocumentPosition(at)===4);
   code=above(line);between.selectNodeContents(line);if(code)between.setStartAfter(code.parentNode);between.setEnd(at,offset);if(shown(between.toString()))return false;
   code||=above(rich);if(!code)return false;
   kept.selectNodeContents(line);kept.setStart(at,offset);between.setStartAfter(code.parentNode);between.setEnd(at,offset);
  }
  if(/^\n?$/.test(code.textContent.replace(/\u200b/g,''))||line.closest('td,th,.notemind-footnotes,[contenteditable=false]'))return false;
  const edge=document.createRange(),end=[...line.querySelectorAll('br,'+PARTS)].find(n=>{edge.setStartBefore(n);return kept.compareBoundaryPoints(Range.START_TO_START,edge)<=0;});if(end)kept.setEndBefore(end);
  const gap=between.cloneContents();gap.querySelectorAll('[data-editor-control],.notemind-callout-label').forEach(n=>n.remove());
  if(shown(gap.textContent)||gap.querySelector('br,img,hr,table,pre,[contenteditable=false]')||!holdsMore(kept))return false;
  if(!forward){let end=code;while(end.lastChild)end=end.lastChild;s.collapse(end,end.nodeType===3?end.length-(end.data.endsWith('\n')?1:0):0);}
  NoteMindFooter.tell('Code holds plain text only, so that line stays below it.');return true;
 }
 // Deletes such a selection, for a key, a cut or a drag. False when the browser's own way is right.
 function removeAcross(){return startsInCode()&&NoteMindHistory.transaction(()=>{if(!cutAcross())return false;rich.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'deleteContent'}));return true;});}
 function insertAcross(text){NoteMindHistory.transaction(()=>{if(!cutAcross())document.execCommand('delete');const code=activeCode();if(code?.textContent)for(const br of code.querySelectorAll('br'))br.remove();if(code&&selection(code))insert(code,text);else if(text==='\n')document.execCommand('insertParagraph');else document.execCommand('insertText',false,text);});}
 // Not plain text: a table, and what the app copied with its files, as long as this window has them. From another window only pictures are more.
 const richer=e=>{const html=e.clipboardData.getData('text/html');return /<table[\s>]/i.test(html)||/data-notemind-clip=/.test(html)&&(/<img[\s>]/i.test(html)||!!window.NoteMindClipboard?.holds(e));};
 rich.addEventListener('paste',e=>{const code=activeCode(),text=e.clipboardData.getData('text/plain'),inside=code&&selection(code);if(!text||!inside&&(!startsInCode()||richer(e)))return;e.preventDefault();e.stopImmediatePropagation();const put=()=>{const code=activeCode();if(code&&selection(code))insert(code,text.replace(/\r\n?/g,'\n'));else insertAcross(text.replace(/\r\n?/g,'\n'));};if(window.NoteMindClipboard?.asCode)window.NoteMindClipboard.asCode(e,put);else put();},true);
 rich.addEventListener('beforeinput',e=>{if(e.isComposing)return;
  if(e.cancelable&&!e.defaultPrevented&&/^delete/.test(e.inputType)&&(removeAcross()||/ward$/.test(e.inputType)&&staysBelow(/Forward$/.test(e.inputType)))){e.preventDefault();return;}
  if(/^insert(?:Text|Paragraph|LineBreak)$/.test(e.inputType))cutAcross();
  const code=activeCode();if(!code||!selection(code))return;if(e.inputType==='insertText'&&e.data?.includes('\n')){e.preventDefault();insert(code,e.data);}else if(['insertParagraph','insertLineBreak'].includes(e.inputType)){e.preventDefault();insert(code,'\n');}});
 rich.addEventListener('input',schedule);rich.addEventListener('compositionstart',()=>{cutAcross();composing=true;});rich.addEventListener('compositionend',()=>{composing=false;schedule();});

 // ---------- Editing inside a code block (as Sublime Text): pairs, Cmd+D occurrences ----------
 const PAIRS={'(':')','[':']','{':'}','"':'"',"'":"'",'`':'`'},CLOSERS=new Set([')',']','}']),QUOTES=new Set(['"',"'",'`']),WORD=/[\p{L}\p{N}_]/u;
 const autoClosed=new WeakMap();
 // Replaces [start,end) of the block's text and puts the caret (or a selection) at the given offsets.
 function replaceRange(code,start,end,text,caret,caretEnd=caret){restore(code,{anchor:start,focus:end});insert(code,text);restore(code,{anchor:caret,focus:caretEnd});}
 function pairKey(e,code){
  if(e.key.length!==1)return false;const point=selection(code);if(!point)return false;
  const text=code.textContent,a=Math.min(point.anchor,point.focus),b=Math.max(point.anchor,point.focus),key=e.key,next=text[b]??'',prev=text[a-1]??'';
  // Typing a closer (or the quote) just before the same character steps over it.
  if(a===b&&(CLOSERS.has(key)||QUOTES.has(key)&&(autoClosed.get(code)||0)>0)&&next===key){e.preventDefault();restore(code,{anchor:b+1,focus:b+1});autoClosed.set(code,Math.max(0,(autoClosed.get(code)||0)-1));return true;}
  if(!PAIRS[key]||CLOSERS.has(key))return false;
  // With a selection, wrap it.
  if(a!==b){e.preventDefault();replaceRange(code,a,b,key+text.slice(a,b)+PAIRS[key],a+1,b+1);return true;}
  // Pair only where it helps: not before a word, and a quote not touching a word (don't, x').
  if(WORD.test(next)||QUOTES.has(key)&&(WORD.test(prev)||prev===key))return false;
  e.preventDefault();replaceRange(code,a,a,key+PAIRS[key],a+1);autoClosed.set(code,(autoClosed.get(code)||0)+1);return true;
 }
 // Backspace between an empty pair removes both halves.
 rich.addEventListener('keydown',e=>{if(e.key!=='Backspace'||e.defaultPrevented||e.isComposing||e.metaKey||e.ctrlKey||e.altKey)return;const code=activeCode();if(!code||!rich.contains(code)||multi&&multi.code===code)return;const p=selection(code);if(!p||p.anchor!==p.focus)return;const t=code.textContent,a=p.anchor;if(a>0&&PAIRS[t[a-1]]&&PAIRS[t[a-1]]===t[a]){e.preventDefault();replaceRange(code,a-1,a+1,'',a-1);}},true);

 // Cmd+D: the word at the caret, then each next occurrence of the selection becomes another selection; typing edits all; Esc keeps one.
 let multi=null,carets=[];
 const highlights=typeof CSS!=='undefined'&&CSS.highlights&&typeof Highlight==='function';
 function rangeAt(code,start,end){const r=document.createRange(),walker=document.createTreeWalker(code,NodeFilter.SHOW_TEXT);let node,offset=0,set=false;while((node=walker.nextNode())){const len=node.length;if(!set&&start<=offset+len){r.setStart(node,start-offset);set=true;}if(set&&end<=offset+len){r.setEnd(node,end-offset);return r;}offset+=len;}r.selectNodeContents(code);r.collapse(false);return r;}
 function drawMulti(){
  for(const c of carets)c.remove();carets=[];if(highlights)CSS.highlights.delete('nm-code-multi');
  if(!multi||!rich.contains(multi.code)){multi=null;return;}
  const others=multi.ranges.slice(0,-1);
  if(highlights)CSS.highlights.set('nm-code-multi',new Highlight(...others.filter(([s,e])=>s!==e).map(([s,e])=>rangeAt(multi.code,s,e))));
  for(const [s,e] of others)if(s===e){const r=rangeAt(multi.code,s,s),box=r.getClientRects()[0]||r.getBoundingClientRect();if(!box)continue;const c=document.createElement('div');c.className='code-multi-caret';c.style.left=box.left+'px';c.style.top=box.top+'px';c.style.height=(box.height||18)+'px';document.body.append(c);carets.push(c);}
  const [s,e]=multi.ranges.at(-1);restore(multi.code,{anchor:s,focus:e});
 }
 function clearMulti(){if(!multi)return;multi=null;drawMulti();}
 function addNextOccurrence(code){
  const p=selection(code);if(!p)return;const text=code.textContent;let a=Math.min(p.anchor,p.focus),b=Math.max(p.anchor,p.focus);
  if(!multi||multi.code!==code||!multi.needle){
   if(a===b){while(a>0&&WORD.test(text[a-1]))a--;while(b<text.length&&WORD.test(text[b]))b++;if(a===b)return;multi={code,ranges:[[a,b]],needle:text.slice(a,b)};drawMulti();return;}
   multi={code,ranges:[[a,b]],needle:text.slice(a,b)};
  }
  const needle=multi.needle,taken=new Set(multi.ranges.map(([s])=>s)),last=multi.ranges.at(-1)[1];
  let at=text.indexOf(needle,last);if(at<0)at=text.indexOf(needle);
  while(at>=0&&taken.has(at))at=text.indexOf(needle,at+1);
  if(at<0){drawMulti();return;}multi.ranges.push([at,at+needle.length]);drawMulti();
 }
 // Applies one edit to every selection; returns true when it handled the key.
 function multiKey(e){
  const code=multi.code;
  if(e.key==='Escape'){e.preventDefault();const last=multi.ranges.at(-1);multi=null;drawMulti();restore(code,{anchor:last[0],focus:last[1]});return true;}
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='d')return false;
  if(e.metaKey||e.ctrlKey||e.altKey){clearMulti();return false;}
  let kind=null,typed='';
  if(e.key.length===1){kind='type';typed=e.key;}else if(e.key==='Enter'&&!e.shiftKey){kind='type';typed='\n';}else if(e.key==='Tab'){kind='type';typed='    ';}
  else if(e.key==='Backspace'||e.key==='Delete'||e.key==='ArrowLeft'||e.key==='ArrowRight')kind=e.key;
  else{if(!['Shift','Meta','Control','Alt','CapsLock'].includes(e.key))clearMulti();return false;}
  e.preventDefault();
  const text=code.textContent;
  if(kind==='ArrowLeft'||kind==='ArrowRight'){multi.ranges=multi.ranges.map(([s,t])=>{const p=s!==t?(kind==='ArrowLeft'?s:t):Math.max(0,Math.min(text.length,s+(kind==='ArrowLeft'?-1:1)));return [p,p];});multi.needle='';drawMulti();return true;}
  const order=multi.ranges.map((r,i)=>({s:r[0],e:r[1],i})).sort((x,y)=>x.s-y.s);
  let out='',from=0,shift=0;const next=new Array(order.length);
  for(const r of order){let s=r.s,t=r.e;if(s===t&&kind==='Backspace')s=Math.max(from,s-1);if(s===t&&kind==='Delete')t=Math.min(text.length,t+1);s=Math.max(s,from);out+=text.slice(from,s);const add=kind==='type'?typed:'';out+=add;const caret=s+shift+add.length;shift+=add.length-(t-s);next[r.i]=[caret,caret];from=Math.max(from,t);}
  out+=text.slice(from);if(out===text)return true;
  replaceRange(code,0,text.length,out,0);multi.ranges=next;multi.needle='';drawMulti();return true;
 }
 document.addEventListener('mousedown',e=>{if(multi)clearMulti();},true);
 rich.addEventListener('scroll',()=>{if(multi)drawMulti();},{passive:true});window.addEventListener('resize',()=>{if(multi)drawMulti();});
 rich.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;
  const code=activeCode();if(!code||!rich.contains(code)||!selection(code)){if(e.key==='Enter'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&startsInCode()){e.preventDefault();insertAcross('\n');}return;}
  if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();const p=document.createElement('p');p.append(document.createElement('br'));code.parentElement.after(p);const r=document.createRange();r.selectNodeContents(p);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r);richChanged=true;markDirty();return;}
  if((e.metaKey||e.ctrlKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='d'){e.preventDefault();addNextOccurrence(code);return;}
  if(multi&&multi.code===code&&multiKey(e))return;
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key==='Enter'&&e.shiftKey&&runnable(code)){e.preventDefault();runBlock(code);return;}
  if(e.key==='Tab'&&!e.shiftKey){e.preventDefault();insert(code,'    ');return;}
  if(pairKey(e,code))return;
  if(e.key==='Enter'){e.preventDefault();const point=selection(code),at=Math.min(point.anchor,point.focus),text=code.textContent,before=text.slice(0,at),indent=e.shiftKey?'':(before.split('\n').at(-1).match(/^\s*/)?.[0]||'');
   // Between a bracket pair the closer goes to its own line and the caret to an indented line between (as Sublime Text).
   if(!e.shiftKey&&point.anchor===point.focus&&PAIRS[text[at-1]]===text[at]&&'([{'.includes(text[at-1])){replaceRange(code,at,at,'\n'+indent+'    '+'\n'+indent,at+1+indent.length+4);return;}
   insert(code,'\n'+indent);}
 });
 window.NoteMindCode={cutAcross,makeWay,removeAcross,named,decorate,paint,choose,info:code=>code&&rich.contains(code)?{lang:syntax.resolve(language(code)),text:code.textContent}:null,active:()=>{const code=activeCode();if(!code||!rich.contains(code))return null;const point=selection(code);if(!point||point.anchor!==point.focus)return null;return {code,lang:syntax.resolve(language(code)),text:code.textContent,offset:point.anchor};},replace:(code,start,end,text)=>replaceRange(code,start,end,text,start+text.length),multi:()=>multi&&{ranges:multi.ranges.map(r=>[...r])},runActive:()=>{const code=activeCode();return code&&rich.contains(code)&&runnable(code)?(runBlock(code),true):false;}};decorate();
})();
