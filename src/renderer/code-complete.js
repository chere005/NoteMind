'use strict';
// Code completion in code blocks (rendered view) and code files (source view). Typing a name, or ".", "->" or "::",
// asks the language's engine (main process: clangd, rust-analyzer, Python/jedi); Ctrl+Space asks at once. The list
// merges the engine's answer with the language's keywords and the words already in the code. ↑↓ choose, Enter or Tab
// accepts, Esc closes; clicking an entry accepts it.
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
 function score(item,word){
  if(!word)return 0;const f=item.filter||item.label;if(f.startsWith(word))return f===word?3:0;const lf=f.toLowerCase(),lw=word.toLowerCase();if(lf.startsWith(lw))return 1;
  let i=0;for(const ch of lf){if(ch===lw[i])i++;if(i===lw.length)return 2;}return -1;
 }
 function local(ctx,place){
  if(place.member)return [];
  const words=new Set(KEYWORDS[ctx.lang]),out=[];for(const k of words)out.push({label:k,insert:k,kind:'keyword',detail:'',filter:k,local:true});
  const text=ctx.text.slice(0,place.start)+' '+ctx.text.slice(ctx.offset);for(const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]{2,}/g))if(!words.has(m[0])){words.add(m[0]);out.push({label:m[0],insert:m[0],kind:'word',detail:'',filter:m[0],local:true});}
  return out;
 }
 function ranked(items,word){
  const seen=new Set(),out=[];
  items.forEach((item,i)=>{const s=score(item,word);if(s<0||s===3&&item.local)return;const key=item.insert+'\u0000'+item.label;if(seen.has(key)||item.local&&seen.has(item.insert))return;seen.add(key);seen.add(item.insert);out.push({item,s,i});});
  return out.sort((a,b)=>a.s-b.s||(a.item.local?1:0)-(b.item.local?1:0)||a.i-b.i).slice(0,80).map(x=>x.item);
 }

 function hide(){clearTimeout(timer);seq++;state=null;if(box){box.remove();box=null;}}
 function show(ctx,place,items){
  const list=ranked(items,place.word);if(!list.length){hide();return;}
  if(list.length===1&&list[0].insert===place.word){hide();return;}
  const keep=state&&state.start===place.start?state.list[state.index]:null;
  state={...state,ctx,start:place.start,word:place.word,list,index:Math.max(0,keep?list.indexOf(keep):0)};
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
 function accept(){
  if(!state)return false;const item=state.list[state.index],ctx=context();if(!item||!ctx){hide();return false;}
  const place=at(ctx);hide();ctx.replace(place.start,ctx.offset,item.insert);return true;
 }

 async function ask(force=false){
  const ctx=context();if(!ctx){hide();return;}
  const place=at(ctx);
  if(!force&&(place.digit||!place.member&&!place.word)){hide();return;}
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
  if(e.key==='ArrowDown'&&!e.shiftKey&&!e.metaKey&&!e.altKey){stop();select(state.index+1);}
  else if(e.key==='ArrowUp'&&!e.shiftKey&&!e.metaKey&&!e.altKey){stop();select(state.index-1);}
  else if(e.key==='PageDown'){stop();select(Math.min(state.list.length-1,state.index+8));}
  else if(e.key==='PageUp'){stop();select(Math.max(0,state.index-8));}
  else if((e.key==='Enter'||e.key==='Tab')&&!e.shiftKey&&!e.metaKey&&!e.ctrlKey&&!e.altKey){stop();accept();}
  else if(e.key==='Escape'){stop();hide();}
  else if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)||e.metaKey||e.ctrlKey||e.altKey)hide();
 },true);
 document.addEventListener('mousedown',e=>{if(box&&!box.contains(e.target))hide();},true);
 document.addEventListener('scroll',e=>{if(box&&!box.contains(e.target))hide();},true);window.addEventListener('blur',hide);window.addEventListener('resize',hide);
 window.NoteMindCodeComplete={ask,hide,state:()=>state&&{word:state.word,index:state.index,labels:state.list.map(i=>i.label)},accept};
})();
