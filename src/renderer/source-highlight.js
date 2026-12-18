'use strict';
// Markdown colouring in the source view: a layer under the textarea draws the same text in the rendered page's palette colours
// (shared/markdown-highlight.js) while the textarea keeps the caret, selection and input with its own text transparent.
// Speed on long notes: an edit redraws only the lines it touches (each line is its own block, in groups of CHUNK lines, so only
// its group is laid out again);
// a note over EAGER characters is drawn in idle time while the plain textarea shows, and the colours appear when it is done.
// Code and plain text files, and text over MAX_CHARS, keep the plain textarea.
(()=>{
 const H=window.NoteMindMarkdownHighlight,wrap=source.parentElement,EAGER=100_000,MAX_CHARS=3_000_000,REDRAW_ALL=200_000,CHUNK=64;
 const PLAIN=/\.(py|c|h|cc|cpp|cxx|hpp|hh|rs|txt)$/i;
 const idle=window.requestIdleCallback?(run=>requestIdleCallback(run,{timeout:1000})):(run=>setTimeout(()=>run({timeRemaining:()=>8}),16));
 const cancelIdle=window.cancelIdleCallback||clearTimeout;
 const layer=document.createElement('pre');
 layer.id='sourceHighlight';layer.className='source-highlight';layer.setAttribute('aria-hidden','true');layer.hidden=true;
 source.before(layer);
 const proto=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value');
 const read=()=>proto.get.call(source);
 let model=null,nodes=[],options={},active=false,job=null,cost=0;

 const wanted=()=>!source.hidden&&!PLAIN.test(doc?.path||'');
 const optionsNow=()=>({extensions:!globalThis.NoteMindMode?.markdown?.()});
 function nodesOf(html){const holder=document.createElement('template');holder.innerHTML=html;return [...holder.content.children];}
 function show(on){
  if(layer.hidden===!on)return;
  layer.hidden=!on;layer.style.zoom=source.style.zoom;source.classList.toggle('highlighted',on);wrap.classList.toggle('source-highlighted',on);
  if(on)scroll();
 }
 function stop(){if(job){cancelIdle(job.handle);job=null;}}
 function clear(){stop();show(false);layer.textContent='';model=null;nodes=[];}
 // Lines are grouped in blocks of about CHUNK, so an edit lays out its own group and steps over the others.
 const chunk=html=>'<div class="mh-chunk">'+html+'</div>';
 function draw(lines,from,to,states){let html='';for(let i=from;i<to;i+=CHUNK)html+=chunk(H.renderLines(lines,i,Math.min(to,i+CHUNK),states[i],options,states).html);return html;}
 function full(text){
  clear();
  if(text.length<=EAGER){
   const lines=text.split('\n'),states=new Array(lines.length+1);states[0]='text';
   layer.innerHTML=draw(lines,0,lines.length,states);model={text,lines,states};nodes=[...layer.querySelectorAll('.mh-l')];show(true);return;
  }
  const lines=text.split('\n'),states=new Array(lines.length+1),current={text,lines,states,at:0,handle:0};states[0]='text';
  const step=deadline=>{
   if(job!==current)return;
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
 function patch(text){
  const {at,remove,html}=H.update(model,text,options,source.selectionEnd),fresh=nodesOf(html);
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
  if(text===null||text.length>MAX_CHARS){if(active){active=false;clear();}return;}
  const next=optionsNow();
  if(!active||next.extensions!==options.extensions){active=true;options=next;full(text);}
  else if(job){if(text!==job.text)full(text);}
  else if(text!==model.text){if(Math.abs(text.length-model.text.length)>REDRAW_ALL)full(text);else patch(text);}
 }
 function scroll(){if(!layer.hidden&&(layer.scrollTop!==source.scrollTop||layer.scrollLeft!==source.scrollLeft)){layer.scrollTop=source.scrollTop;layer.scrollLeft=source.scrollLeft;}}

 // Every way the text changes: typing, undo and execCommand (input), assignments and setRangeText from the app.
 Object.defineProperty(source,'value',{configurable:true,enumerable:true,get:read,set(value){proto.set.call(this,value);sync();}});
 const setRangeText=source.setRangeText;
 source.setRangeText=function(...args){const result=setRangeText.apply(this,args);sync();return result;};
 source.addEventListener('input',sync);
 source.addEventListener('scroll',scroll,{passive:true});
 new MutationObserver(()=>{layer.style.zoom=source.style.zoom;sync();}).observe(source,{attributes:true,attributeFilter:['hidden','style']});
 window.addEventListener('notemind-document',sync);
 window.NoteMindSourceHighlight={sync,layer,get shown(){return !layer.hidden;},get pending(){return !!job;},get cost(){return cost;},get lines(){return model?model.lines.length:0;}};
})();
