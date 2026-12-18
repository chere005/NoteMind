'use strict';
// Markdown colouring in the source view: a layer under the textarea draws the same text in the rendered page's palette colours
// (shared/markdown-highlight.js) while the textarea keeps the caret, selection and input with its own text transparent.
// Speed: an edit redraws only the lines it touches (each line is its own block, in groups of CHUNK lines, so only its group is
// laid out again). Anything else (another tab shown, a change of more than PATCH_MAX characters) draws a fresh layer: at once when
// the text is at most SYNC characters, otherwise in idle time while the plain textarea shows, laid out a group at a time behind
// it, and the colours appear when it is done. Switching tabs therefore costs what the plain textarea costs. A layer that is no
// longer shown is skipped by layout (content-visibility) and removed in idle time.
// Code and plain text files, and text over MAX_CHARS, keep the plain textarea.
(()=>{
 const H=window.NoteMindMarkdownHighlight,wrap=source.parentElement,SYNC=8_000,PATCH_MAX=20_000,MAX_CHARS=3_000_000,CHUNK=64;
 const PLAIN=/\.(py|c|h|cc|cpp|cxx|hpp|hh|rs|txt)$/i;
 const idle=window.requestIdleCallback?(run=>requestIdleCallback(run,{timeout:1000})):(run=>setTimeout(()=>run({timeRemaining:()=>8}),16));
 const cancelIdle=window.cancelIdleCallback||clearTimeout;
 // States of a layer: 'mh-off' (not shown, contents skipped by layout), 'mh-drawing' (laid out but not painted) or neither (shown).
 const makeLayer=()=>{const element=document.createElement('pre');element.id='sourceHighlight';element.className='source-highlight mh-off';element.setAttribute('aria-hidden','true');element.style.zoom=source.style.zoom;return element;};
 let layer=makeLayer();layer.hidden=true;source.before(layer);
 const proto=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value');
 const read=()=>proto.get.call(source);
 let model=null,nodes=[],options={},active=false,job=null,cost=0,drawnFor=null,enabled=true;

 const wanted=()=>enabled&&!source.hidden&&!PLAIN.test(doc?.path||'');
 const optionsNow=()=>({extensions:!globalThis.NoteMindMode?.markdown?.()});
 function nodesOf(html){const holder=document.createElement('template');holder.innerHTML=html;return [...holder.content.children];}
 // The layer and the textarea share one grid cell while the source view shows; the rendered page has none.
 const placed=()=>wrap.classList.toggle('source-highlighted',!source.hidden&&!layer.hidden);
 function show(on){
  layer.classList.toggle('mh-off',!on);layer.classList.remove('mh-drawing');
  source.classList.toggle('highlighted',on);placed();
  if(on)scroll();
 }
 function stop(){if(job){cancelIdle(job.handle);job=null;}}
 // A fresh, empty layer takes the old one's place; the old one leaves layout at once and the document in idle time.
 function fresh(){
  const old=layer;layer=makeLayer();old.after(layer);old.removeAttribute('id');old.classList.add('mh-off');
  if(old.hidden||!old.firstChild)old.remove();else idle(()=>old.remove());
  model=null;nodes=[];
 }
 function clear(){stop();show(false);if(layer.firstChild)fresh();layer.hidden=true;placed();model=null;nodes=[];}
 // Lines are grouped in blocks of about CHUNK, so an edit lays out its own group and steps over the others.
 const chunk=html=>'<div class="mh-chunk">'+html+'</div>';
 function draw(lines,from,to,states){let html='';for(let i=from;i<to;i+=CHUNK)html+=chunk(H.renderLines(lines,i,Math.min(to,i+CHUNK),states[i],options,states).html);return html;}
 function full(text){
  stop();
  const lines=text.split('\n'),states=new Array(lines.length+1);states[0]='text';
  if(text.length<=SYNC){
   fresh();layer.innerHTML=draw(lines,0,lines.length,states);model={text,lines,states};nodes=[...layer.querySelectorAll('.mh-l')];show(true);return;
  }
  show(false);
  const current={text,lines,states,at:-1,handle:0};
  const step=deadline=>{
   if(job!==current)return;
   if(current.at<0){fresh();layer.classList.replace('mh-off','mh-drawing');placed();current.at=0;}
   // Groups are added to a layer that is laid out but not painted, so each idle step lays out only what it added.
   do{const to=Math.min(lines.length,current.at+CHUNK*8);layer.insertAdjacentHTML('beforeend',draw(lines,current.at,to,states));current.at=to;}
   while(current.at<lines.length&&deadline.timeRemaining()>3);
   if(current.at<lines.length){current.handle=idle(step);return;}
   job=null;model={text,lines,states};nodes=[...layer.querySelectorAll('.mh-l')];show(true);
  };
  job=current;current.handle=idle(step);
 }
 function split(group){
  if(!group||group.childElementCount<=CHUNK*2)return;
  const lines=[...group.children];let after=group;
  for(let i=CHUNK;i<lines.length;i+=CHUNK){const next=document.createElement('div');next.className='mh-chunk';next.append(...lines.slice(i,i+CHUNK));after.after(next);after=next;}
 }
 function patch({at,remove,html}){
  const fresh=nodesOf(html);
  const before=at>0?nodes[at-1]:null,after=nodes[at+remove]||null;
  for(const node of nodes.splice(at,remove,...fresh)){const group=node.parentNode;node.remove();if(group&&!group.firstChild)group.remove();}
  if(after)after.before(...fresh);else if(before)before.after(...fresh);else{const group=document.createElement('div');group.className='mh-chunk';group.append(...fresh);layer.prepend(group);}
  if(fresh.length)split(fresh[0].parentNode);
 }
 function sync(){
  const started=performance.now();
  // Colouring never stops the textarea: a failure drops the layer and leaves the plain text.
  try{update();}catch(error){active=false;try{clear();}catch{}console.error('Markdown colouring stopped:',error);}finally{cost=performance.now()-started;}
 }
 function update(){
  const text=wanted()?read():null;
  if(text===null||text.length>MAX_CHARS){if(active){active=false;clear();}else placed();return;}
  const next=optionsNow(),tab=typeof activeTab==='undefined'?null:activeTab;
  layer.hidden=false;
  if(!active||tab!==drawnFor||next.extensions!==options.extensions){active=true;options=next;drawnFor=tab;full(text);}
  else if(job){if(text!==job.text)full(text);}
  else if(text!==model.text){const change=H.update(model,text,options,source.selectionEnd,PATCH_MAX);if(change)patch(change);else full(text);}
 }
 function scroll(){if(!layer.classList.contains('mh-off')&&(layer.scrollTop!==source.scrollTop||layer.scrollLeft!==source.scrollLeft)){layer.scrollTop=source.scrollTop;layer.scrollLeft=source.scrollLeft;}}

 // Every way the text changes: typing, undo and execCommand (input), assignments and setRangeText from the app.
 Object.defineProperty(source,'value',{configurable:true,enumerable:true,get:read,set(value){proto.set.call(this,value);sync();}});
 const setRangeText=source.setRangeText;
 source.setRangeText=function(...args){const result=setRangeText.apply(this,args);sync();return result;};
 source.addEventListener('input',sync);
 source.addEventListener('scroll',scroll,{passive:true});
 new MutationObserver(()=>{layer.style.zoom=source.style.zoom;sync();}).observe(source,{attributes:true,attributeFilter:['hidden','style']});
 window.addEventListener('notemind-document',sync);
 window.NoteMindSourceHighlight={sync,get layer(){return layer;},get shown(){return source.classList.contains('highlighted');},get pending(){return !!job;},get cost(){return cost;},get lines(){return model?model.lines.length:0;},
  // Off: the plain textarea, as for a code file (used to time the colouring against it).
  get enabled(){return enabled;},set enabled(value){enabled=!!value;sync();}};
})();
