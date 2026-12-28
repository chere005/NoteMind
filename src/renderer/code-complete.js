'use strict';
// Code completion in code blocks (rendered view) and code files (source view). Typing a name, or ".", "->" or "::",
// asks the language's engine (main process: clangd, rust-analyzer, Python/jedi); Ctrl+Space asks at once. The list
// merges the engine's answer with the language's keywords and the words already in the code. ↑↓ choose, Enter or Tab
// accepts, Esc closes; clicking an entry accepts it. A name typed in full comes first, and Enter then is a new line. The list
// does not open by itself in a comment or a Python docstring, where Enter must never swap a word. Resting the pointer on a name in a code block shows its documentation;
// inside a call's parentheses the signature shows above the line with the current parameter in bold.
(()=>{
 const KEYWORDS={
  python:'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case print len range enumerate zip list dict set tuple str int float bool open isinstance super self'.split(' '),
  c:'auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while bool true false NULL size_t printf scanf malloc free calloc realloc memcpy memset strlen strcmp strcpy fprintf stderr stdout main include define'.split(' '),
  cpp:'alignas alignof auto bool break case catch char class const constexpr consteval const_cast continue decltype default delete do double dynamic_cast else enum explicit export extern false float for friend if inline int long mutable namespace new noexcept nullptr operator override private protected public return short signed sizeof static static_assert static_cast struct switch template this throw true try typedef typename union unsigned using virtual void volatile while std cout cin endl string vector map unordered_map size_t include define main'.split(' '),
  rust:'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while Some None Ok Err Option Result Vec String Box println print format vec assert eq main'.split(' '),
 };
 const LETTER={function:'ƒ',method:'m',constructor:'c',field:'f',variable:'v',class:'C',interface:'I',module:'M',property:'p',value:'v',enum:'E',keyword:'k',snippet:'s',member:'m',constant:'K',struct:'S',type:'T',text:'·',word:'·',file:'F',operator:'o',unit:'u',event:'e'};
 const SOURCE_LANG=[[/\.py$/i,'python'],[/\.c$|\.h$/i,'c'],[/\.(cc|cpp|cxx|hpp|hh)$/i,'cpp'],[/\.rs$/i,'rust']];
 const IDENT=/[A-Za-z_][A-Za-z0-9_]*$/;
 let box=null,state=null,timer=0,seq=0,applying=false;

 // Where the caret is: {kind:'block'|'source', lang, text, offset, rect, replace(start,end,text)} or null.
 function context(){
  if(document.activeElement===source&&source.selectionStart===source.selectionEnd){
   const path=activeTab?.doc?.path||'',found=SOURCE_LANG.find(([re])=>re.test(path));if(!found||globalThis.NoteMindMode?.markdown?.())return null;
   return {kind:'source',lang:found[1],text:source.value,offset:source.selectionStart,rect:()=>textareaCaret(source),
    replace:(start,end,text)=>{applying=true;try{source.setRangeText(text,start,end,'end');source.dispatchEvent(new Event('input',{bubbles:true}));}finally{applying=false;}}};
  }
  const block=window.NoteMindCode?.active?.();if(!block||!block.lang||!KEYWORDS[block.lang]||window.NoteMindCode.multi())return null;
  return {kind:'block',lang:block.lang,text:block.text,offset:block.offset,rect:()=>{const s=getSelection();if(!s.rangeCount)return null;const r=s.getRangeAt(0).cloneRange();r.collapse(true);return r.getClientRects()[0]||r.getBoundingClientRect();},
   replace:(start,end,text)=>{applying=true;try{window.NoteMindCode.replace(block.code,start,end,text);}finally{applying=false;}}};
 }
 // The caret's box in a textarea, measured on a hidden copy with the same text and style.
 function textareaCaret(area){
  const style=getComputedStyle(area),mirror=document.createElement('div');
  for(const p of ['boxSizing','width','paddingTop','paddingRight','paddingBottom','paddingLeft','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','fontFamily','fontSize','fontWeight','fontStyle','letterSpacing','lineHeight','tabSize','textIndent','wordSpacing','whiteSpace','overflowWrap','wordBreak'])mirror.style[p]=style[p];
  Object.assign(mirror.style,{position:'fixed',visibility:'hidden',top:'0',left:'-9999px',whiteSpace:style.whiteSpace==='nowrap'?'pre':'pre-wrap',overflow:'hidden'});
  mirror.textContent=area.value.slice(0,area.selectionStart);const mark=document.createElement('span');mark.textContent='​';mirror.append(mark);document.body.append(mirror);
  const a=area.getBoundingClientRect(),m=mark.getBoundingClientRect(),mb=mirror.getBoundingClientRect();mirror.remove();
  const left=a.left+(m.left-mb.left)-area.scrollLeft,top=a.top+(m.top-mb.top)-area.scrollTop;return {left,top,bottom:top+m.height,height:m.height};
 }

 function at(ctx){const before=ctx.text.slice(0,ctx.offset),word=(before.match(IDENT)||[''])[0],start=ctx.offset-word.length,lead=before.slice(0,start);
  return {word,start,member:/(\.|->|::)$/.test(lead)&&!/\d\.$/.test(lead),digit:/[0-9]$/.test(lead)};}
 // Whether the caret is in a comment or a triple-quoted string. Strings are matched so that a # or // inside one is no comment.
 const PROSE={python:/("""|''')[^]*?(?:\1|$)|"(?:\\[^]|[^"\\\n])*"?|'(?:\\[^]|[^'\\\n])*'?|#.*/g,other:/\/\/.*|\/\*[^]*?(?:\*\/|$)|"(?:\\[^]|[^"\\])*"?|'(?:\\.|[^'\\\n])'/g};
 function inProse(ctx){
  const before=ctx.text.slice(0,ctx.offset);let last=null;for(const m of before.matchAll(PROSE[ctx.lang]||PROSE.other))last=m;
  if(!last||last.index+last[0].length!==before.length)return false;const t=last[0];
  return /^(#|\/\/)/.test(t)||t.startsWith('/*')&&!(t.length>3&&t.endsWith('*/'))||/^("""|''')/.test(t)&&!(t.length>5&&t.endsWith(t.slice(0,3)));
 }
 function score(item,word){
  if((item.filter||item.label).startsWith('__')&&!word.startsWith('_'))return -1;
  if(!word)return 0;const f=item.filter||item.label;if(f.startsWith(word))return f===word?0:1;const lf=f.toLowerCase(),lw=word.toLowerCase();if(lf.startsWith(lw))return 2;
  let i=0;for(const ch of lf){if(ch===lw[i])i++;if(i===lw.length)return 3;}return -1;
 }
 function local(ctx,place){
  if(place.member)return [];
  const words=new Set(KEYWORDS[ctx.lang]),out=[];for(const k of words)out.push({label:k,insert:k,kind:'keyword',detail:'',filter:k,local:true});
  const text=ctx.text.slice(0,place.start)+' '+ctx.text.slice(ctx.offset);for(const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]{2,}/g))if(!words.has(m[0])){words.add(m[0]);out.push({label:m[0],insert:m[0],kind:'word',detail:'',filter:m[0],local:true});}
  return out;
 }
 function ranked(items,word){
  const seen=new Set(),out=[];
  items.forEach((item,i)=>{const s=score(item,word);if(s<0)return;const key=item.insert+'\u0000'+item.label;if(seen.has(key)||item.local&&seen.has(item.insert))return;seen.add(key);seen.add(item.insert);out.push({item,s,i});});
  return out.sort((a,b)=>a.s-b.s||(a.item.local?1:0)-(b.item.local?1:0)||a.i-b.i).slice(0,80).map(x=>x.item);
 }

 function hide(){clearTimeout(timer);seq++;state=null;if(box){box.remove();box=null;}}
 function show(ctx,place,items){
  const list=ranked(items,place.word);if(!list.length){hide();return;}
  if(list.length===1&&list[0].insert===place.word){hide();return;}
  const same=state&&state.start===place.start,moved=!!same&&!!state.moved,keep=same&&(moved||list[0].insert!==place.word)?state.list[state.index]:null;
  state={...state,moved,ctx,start:place.start,word:place.word,list,index:Math.max(0,keep?list.indexOf(keep):0)};
  if(!box){box=document.createElement('div');box.className='code-complete';box.setAttribute('role','listbox');box.addEventListener('mousedown',e=>{e.preventDefault();const row=e.target.closest('[data-index]');if(row){state.index=Number(row.dataset.index);accept();}});document.body.append(box);}
  box.replaceChildren(...list.map((item,i)=>{const row=document.createElement('div');row.className='code-complete-item';row.dataset.index=i;row.setAttribute('role','option');row.dataset.kind=item.kind;
   const kind=document.createElement('span');kind.className='code-complete-kind';kind.textContent=LETTER[item.kind]||'·';kind.title=item.kind;
   const label=document.createElement('span');label.className='code-complete-label';const n=place.word&&item.label.toLowerCase().startsWith(place.word.toLowerCase())?place.word.length:0;if(n){const b=document.createElement('b');b.textContent=item.label.slice(0,n);label.append(b,item.label.slice(n));}else label.textContent=item.label;
   row.append(kind,label);if(item.detail){const d=document.createElement('span');d.className='code-complete-detail';d.textContent=item.detail;row.append(d);}return row;}));
  select(state.index);place.rect=ctx.rect();
  const r=place.rect;if(!r){hide();return;}
  const h=Math.min(box.scrollHeight,260),below=r.bottom+4+h<innerHeight-8;
  box.style.left=Math.max(8,Math.min(r.left-28,innerWidth-box.offsetWidth-8))+'px';box.style.top=(below?r.bottom+4:Math.max(8,r.top-4-h))+'px';
 }
 function select(i){if(!state||!box)return;state.index=(i+state.list.length)%state.list.length;for(const row of box.children)row.toggleAttribute('aria-selected',Number(row.dataset.index)===state.index);box.children[state.index]?.scrollIntoView({block:'nearest'});}
 function move(i){select(i);if(state)state.moved=true;}
 function accept(){
  if(!state)return false;const item=state.list[state.index],ctx=context();if(!item||!ctx){hide();return false;}
  const place=at(ctx);hide();ctx.replace(place.start,ctx.offset,item.insert);return true;
 }

 async function ask(force=false){
  const ctx=context();if(!ctx){hide();return;}
  const place=at(ctx);
  if(!force&&(place.digit||!place.member&&!place.word||inProse(ctx))){hide();return;}
  // Same word start as the open list: narrow it at once, then refresh from the engine.
  if(state&&state.start===place.start&&state.ctx.lang===ctx.lang&&state.items)show(ctx,place,state.items);
  const id=++seq;clearTimeout(timer);
  timer=setTimeout(async()=>{
   let engine=[];try{engine=await window.notemind.codeComplete(ctx.lang,ctx.text,ctx.offset)||[];}catch{}
   if(id!==seq)return;const now=context();if(!now||now.text!==ctx.text||now.offset!==ctx.offset)return;
   const items=[...engine,...local(ctx,place)];state={...(state||{}),items};show(ctx,place,items);if(state)state.items=items;
  },force?0:70);
 }

 const onInput=e=>{if(applying)return;if(e.inputType&&!/^insert|^delete/.test(e.inputType)&&e.type==='input'){hide();return;}ask();};
 rich.addEventListener('input',onInput);source.addEventListener('input',onInput);
 document.addEventListener('keydown',e=>{
  if(e.isComposing)return;
  if(e.ctrlKey&&!e.metaKey&&(e.key===' '||e.code==='Space')&&context()){e.preventDefault();e.stopImmediatePropagation();ask(true);return;}
  if(!state||!box)return;
  const stop=()=>{e.preventDefault();e.stopImmediatePropagation();};
  if(e.key==='ArrowDown'&&!e.shiftKey&&!e.metaKey&&!e.altKey){stop();move(state.index+1);}
  else if(e.key==='ArrowUp'&&!e.shiftKey&&!e.metaKey&&!e.altKey){stop();move(state.index-1);}
  else if(e.key==='PageDown'){stop();move(Math.min(state.list.length-1,state.index+8));}
  else if(e.key==='PageUp'){stop();move(Math.max(0,state.index-8));}
  else if(e.key==='Enter'&&!e.shiftKey&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&state.list[state.index]?.insert===state.word)hide();
  else if((e.key==='Enter'||e.key==='Tab')&&!e.shiftKey&&!e.metaKey&&!e.ctrlKey&&!e.altKey){stop();accept();}
  else if(e.key==='Escape'){stop();hide();}
  else if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)||e.metaKey||e.ctrlKey||e.altKey)hide();
 },true);
 document.addEventListener('mousedown',e=>{if(box&&!box.contains(e.target))hide();},true);
 document.addEventListener('scroll',e=>{if(box&&!box.contains(e.target))hide();},true);window.addEventListener('blur',hide);window.addEventListener('resize',hide);

 // ---------- Documentation: a small Markdown subset (fenced code, `code`, **bold**, headings), built as DOM ----------
 function inline(parent,text){for(const part of text.split(/(`[^`]+`|\*\*[^*]+\*\*)/)){if(!part)continue;if(/^`[^`]+`$/.test(part)){const c=document.createElement('code');c.textContent=part.slice(1,-1);parent.append(c);}else if(/^\*\*[^*]+\*\*$/.test(part)){const b=document.createElement('b');b.textContent=part.slice(2,-2);parent.append(b);}else parent.append(part.replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$|[.,;:])/g,'$1$2').replace(/\\([\\`*_{}\[\]()#+\-.!])/g,'$1'));}}
 function docNodes(markdown){
  const out=[],lines=String(markdown||'').replace(/\r/g,'').split('\n');let para=[];
  const flush=()=>{const text=para.join(' ').trim();para=[];if(!text)return;const p=document.createElement('p');inline(p,text);out.push(p);};
  for(let i=0;i<lines.length;i++){const line=lines[i];
   const fence=line.match(/^\s*(```|~~~)/);if(fence){flush();const body=[];for(i++;i<lines.length&&!lines[i].trim().startsWith(fence[1]);i++)body.push(lines[i]);const pre=document.createElement('pre');pre.textContent=body.join('\n');if(pre.textContent.trim())out.push(pre);continue;}
   if(/^\s*(-{3,}|_{3,}|\*{3,})\s*$/.test(line)){flush();out.push(document.createElement('hr'));continue;}
   const heading=line.match(/^\s*#{1,6}\s+(.*)$/);if(heading){flush();const h=document.createElement('p');h.className='code-doc-heading';inline(h,heading[1]);out.push(h);continue;}
   if(!line.trim()){flush();continue;}
   if(/^\s*([-*]|\d+\.)\s+/.test(line)){flush();const p=document.createElement('p');p.className='code-doc-item';inline(p,line.trim());out.push(p);continue;}
   para.push(line.trim());}
  flush();return out;
 }
 function place(el,rect,above){const h=el.offsetHeight,w=el.offsetWidth;let top=above?rect.top-h-6:rect.bottom+6;if(above&&top<8)top=rect.bottom+6;else if(!above&&top+h>innerHeight-8)top=Math.max(8,rect.top-h-6);el.style.top=top+'px';el.style.left=Math.max(8,Math.min(rect.left,innerWidth-w-8))+'px';}

 // ---------- Hover documentation (code blocks) ----------
 let hoverBox=null,hoverKey='',hoverTimer=0,hoverSeq=0;
 function hideHover(){clearTimeout(hoverTimer);hoverSeq++;hoverKey='';hoverBox?.remove();hoverBox=null;}
 function pointOffset(code,x,y){
  let node,off;if(document.caretPositionFromPoint){const p=document.caretPositionFromPoint(x,y);node=p?.offsetNode;off=p?.offset;}else{const r=document.caretRangeFromPoint?.(x,y);node=r?.startContainer;off=r?.startOffset;}
  if(!node||!code.contains(node))return -1;const r=document.createRange();r.selectNodeContents(code);r.setEnd(node,off);return r.toString().length;
 }
 rich.addEventListener('mousemove',e=>{
  if(e.buttons||box)return;const code=e.target.closest?.('pre > code');if(hoverBox?.contains(e.target))return;
  const info=code&&window.NoteMindCode?.info?.(code);if(!info||!KEYWORDS[info.lang]){if(hoverKey)hideHover();return;}
  const at=pointOffset(code,e.clientX,e.clientY);if(at<0){if(hoverKey)hideHover();return;}
  let a=at,b=at;while(a>0&&/[A-Za-z0-9_]/.test(info.text[a-1]))a--;while(b<info.text.length&&/[A-Za-z0-9_]/.test(info.text[b]))b++;
  if(a===b||!/[A-Za-z_]/.test(info.text[a])){if(hoverKey)hideHover();return;}
  const word=document.createRange(),walk=(n)=>{const w=document.createTreeWalker(code,NodeFilter.SHOW_TEXT);let x,o=n;while((x=w.nextNode())){if(o<=x.length)return[x,o];o-=x.length;}return[code,0];};
  word.setStart(...walk(a));word.setEnd(...walk(b));const rect=word.getBoundingClientRect();if(e.clientX<rect.left-2||e.clientX>rect.right+2||e.clientY<rect.top-2||e.clientY>rect.bottom+2){if(hoverKey)hideHover();return;}
  const key=info.lang+':'+a+':'+b+':'+info.text.length;if(key===hoverKey)return;hideHover();hoverKey=key;const id=++hoverSeq;
  hoverTimer=setTimeout(async()=>{let doc=null;try{doc=await window.notemind.codeHover(info.lang,info.text,a+1);}catch{}if(id!==hoverSeq||!doc)return;
   hoverBox=document.createElement('div');hoverBox.className='code-doc code-hover';hoverBox.setAttribute('role','tooltip');hoverBox.append(...docNodes(doc));document.body.append(hoverBox);place(hoverBox,word.getBoundingClientRect(),false);
   hoverBox.addEventListener('mouseleave',ev=>{if(!rich.contains(ev.relatedTarget))hideHover();});},450);
 });
 rich.addEventListener('mouseleave',e=>{if(!hoverBox?.contains(e.relatedTarget))hideHover();});
 document.addEventListener('keydown',()=>hideHover(),true);document.addEventListener('mousedown',e=>{if(!hoverBox?.contains(e.target))hideHover();},true);
 document.addEventListener('scroll',e=>{if(!hoverBox?.contains(e.target))hideHover();},true);

 // ---------- Signature help (code blocks and code files) ----------
 let sigBox=null,sigTimer=0,sigSeq=0,sigOpen=false;
 function hideSignature(){clearTimeout(sigTimer);sigSeq++;sigOpen=false;sigBox?.remove();sigBox=null;}
 function askSignature(delay=90){
  const ctx=context();if(!ctx){hideSignature();return;}const id=++sigSeq;clearTimeout(sigTimer);
  sigTimer=setTimeout(async()=>{let sig=null;try{sig=await window.notemind.codeSignature(ctx.lang,ctx.text,ctx.offset);}catch{}
   if(id!==sigSeq)return;const now=context();if(!now||now.text!==ctx.text||now.offset!==ctx.offset)return;if(!sig){hideSignature();return;}
   sigOpen=true;if(!sigBox){sigBox=document.createElement('div');sigBox.className='code-doc code-signature';sigBox.setAttribute('role','status');document.body.append(sigBox);}
   const head=document.createElement('pre');head.className='code-signature-label';const r=sig.params[Math.min(sig.active,sig.params.length-1)];
   if(r&&sig.active<sig.params.length+1){head.append(sig.label.slice(0,r[0]));const b=document.createElement('b');b.textContent=sig.label.slice(r[0],r[1]);head.append(b,sig.label.slice(r[1]));}else head.textContent=sig.label;
   const doc=sig.doc?docNodes(sig.doc.split(/\n\s*\n/)[0]):[];sigBox.replaceChildren(head,...doc);const rect=ctx.rect();if(!rect){hideSignature();return;}place(sigBox,rect,true);
  },delay);
 }
 const onSigInput=e=>{if(applying&&!sigOpen)return;const data=e.data||'';if(/[(,]/.test(data))askSignature(0);else if(sigOpen)askSignature();};
 rich.addEventListener('input',onSigInput);source.addEventListener('input',onSigInput);
 document.addEventListener('selectionchange',()=>{if(sigOpen)askSignature(120);});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&sigOpen&&!box){e.preventDefault();hideSignature();}if(e.key===' '&&e.ctrlKey&&e.shiftKey&&context()){e.preventDefault();e.stopImmediatePropagation();askSignature(0);}},true);
 window.addEventListener('blur',()=>{hideSignature();hideHover();});
 window.NoteMindCodeComplete={signature:()=>sigBox&&{label:sigBox.querySelector('.code-signature-label').textContent,active:sigBox.querySelector('.code-signature-label b')?.textContent||null},hover:()=>hoverBox?.textContent||null,askSignature,ask,hide,state:()=>state&&{word:state.word,index:state.index,labels:state.list.map(i=>i.label)},accept};
})();
