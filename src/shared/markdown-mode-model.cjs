'use strict';
// Markdown mode (docs/NM-FORMAT-v2.md §8.1): the file is the whole document and nothing the person did not change is rewritten.
// The rich editor regenerates Markdown from its DOM, which would normalise everything, so in this mode the rendered page is
// tracked block by block: every top-level element carries data-md-block, the index of the source block it came from. Saving
// walks the page; a block whose regenerated Markdown equals the regeneration of its pristine rendering is untouched and its
// original source bytes are kept, as are the gaps between blocks (blank lines, link and footnote definitions, whatever markdown-it
// does not turn into a block), the byte order mark, front matter and line endings. Only blocks the person edited are rewritten.
const metadata=require('../archive/markdown-metadata.cjs');
const BOM='\ufeff';
const isMarkdownPath=file=>/\.(md|markdown)$/i.test(String(file||''));
const eolOf=text=>{const crlf=(text.match(/\r\n/g)||[]).length,lf=(text.match(/\n/g)||[]).length-crlf;return crlf>lf?'\r\n':'\n';};
const norm=text=>String(text).replace(/\r\n?/g,'\n');
const toEol=(text,eol)=>String(text).replace(/\r\n?|\n/g,eol);
// The textarea view: no byte order mark, LF only.
const viewOf=text=>norm(text.startsWith(BOM)?text.slice(1):text);
// New text for an edited view: the unchanged head and tail keep their original bytes, only the changed middle is taken from the view.
function fromView(original,view){
 const head=original.startsWith(BOM)?BOM:'',body=original.slice(head.length),old=norm(body);
 if(view===old)return original;
 const eol=eolOf(body),max=Math.min(old.length,view.length);let a=0;
 while(a<max&&old[a]===view[a])a++;
 let b=0;while(b<max-a&&old[old.length-1-b]===view[view.length-1-b])b++;
 // Offsets in the LF-only form map back to the original bytes (a CRLF is one character there).
 const positions=[0];for(let i=0;i<body.length;){i+=body[i]==='\r'&&body[i+1]==='\n'?2:1;positions.push(i);}
 return head+body.slice(0,positions[a])+toEol(view.slice(a,view.length-b),eol)+body.slice(positions[old.length-b]);
}
function layout(text){
 const bom=text.startsWith(BOM)?BOM.length:0,bare=text.slice(bom),block=metadata.frontMatterBlock(bare);
 let front=null,bodyStart=bom;
 if(block){const raw=bare.slice(0,block.end);front={start:bom,end:bom+raw.length-(/\r?\n$/.exec(raw)?.[0].length||0)};bodyStart=bom+block.end;}
 return {bom,front,bodyStart};
}
const LEADING_BLANK=/^[ \t]*(?:\r?\n)*/;
module.exports=({md,td,write})=>{
 const escape=md.utils.escapeHtml;
 // Markdown mode has no text colour (§8.1): a colour span in a pasted fragment is written as its plain text.
 const toMd=input=>{td.markdownMode=true;try{return write(input).replace(/^\n+|\s+$/g,'');}finally{td.markdownMode=false;}};
 const wrapped=el=>{const box=el.ownerDocument.createElement('div');box.appendChild(el.cloneNode(true));return box;};
 function render(text,{assets={},imageUrl,imageSize}={}){
  const {front,bodyStart}=layout(text),body=text.slice(bodyStart),env={assets,meta:{},imageUrl,imageSize,markdownMode:true,keepDefinitions:true,notemindFootnotes:[]};
  const tokens=md.parse(body,env),starts=[0],ends=[];
  for(const m of body.matchAll(/\r\n|\r|\n/g)){ends.push(m.index);starts.push(m.index+m[0].length);}
  ends.push(body.length);
  const blocks=[];let html='';
  if(front)html+='<pre class="md-front-matter" data-md-front="" spellcheck="false">'+escape(norm(text.slice(front.start,front.end)))+'</pre>\n';
  for(let i=0;i<tokens.length;){
   const t=tokens[i];let j=i;
   if(t.level===0&&t.nesting===1)while(j<tokens.length&&!(tokens[j].level===0&&tokens[j].nesting===-1))j++;
   let out=md.renderer.render(tokens.slice(i,j+1),md.options,env);
   if(t.level===0&&t.map&&t.nesting>=0){
    const index=blocks.length,a=t.map[0],own=Math.min(Math.max(a,t.map[1]-1),ends.length-1);
    // markdown-it counts the blank lines after a list (or a quote ending in one) as part of it; they belong to the gap behind it.
    let last=own;while(last>a&&!body.slice(starts[last],ends[last]).trim())last--;
    if(t.type==='fence'||t.type==='code_block')last=own;
    if(/^\s*<[a-z]/i.test(out))out=out.replace(/^(\s*<[a-z][a-z0-9]*)/i,(_,open)=>open+' data-md-block="'+index+'"');else out='<div data-md-block="'+index+'">'+out+'</div>';
    blocks.push({start:bodyStart+starts[a],end:bodyStart+Math.max(starts[a],ends[last]),html:out});
   }
   html+=out;i=j+1;
  }
  return {html,model:{text,front,blocks,base:[]}};
 }
 // The blocks and definitions a piece of source holds: other than its parts hold when two of them run together.
 const holds=source=>{const env={markdownMode:true,notemindFootnotes:[]};return {blocks:md.parse(source,env).filter(t=>t.level===0&&t.nesting>=0&&!t.type.startsWith('footnote_')).length,names:[...Object.keys(env.references||{}),...Object.keys(env.footnotes?.refs||{})]};};
 const together=(...parts)=>{const whole=holds(parts.join('')),each=parts.map(holds);return whole.blocks!==each.reduce((sum,part)=>sum+part.blocks,0)||whole.names.length!==new Set(each.flatMap(part=>part.names)).size;};
 // The page's blocks; the editor puts a table into a box that scrolls.
 const blocksOf=root=>Array.from(root.children).map(el=>/\bnotepad-table-scroll\b/.test(el.className)&&el.querySelector('table[data-md-block]')||el);
 // The Markdown text of the page: untouched blocks and gaps are the original bytes.
 function serialize(root,model){
  const {text,front,blocks}=model,eol=eolOf(text),bom=text.startsWith(BOM)?BOM:'';
  const regions=[];if(front)regions.push({key:'front',start:front.start,end:front.end});
  blocks.forEach((b,index)=>regions.push({key:index,start:b.start,end:b.end}));
  regions.sort((x,y)=>x.start-y.start);
  const byKey=new Map(regions.map(r=>[r.key,r])),order=new Map(regions.map((r,i)=>[r,i])),gap=new Map();
  let previous=bom.length;for(const r of regions){gap.set(r,text.slice(previous,r.start));previous=Math.max(previous,r.end);}
  const tail=text.slice(previous),regionOf=el=>{const raw=el.hasAttribute('data-md-front')?'front':el.getAttribute('data-md-block');return raw===null?null:byKey.get(raw==='front'?raw:Number(raw))||null;};
  const present=new Set();for(const el of blocksOf(root)){const r=regionOf(el);if(r)present.add(r);}
  let out=bom,separate=false,cursor=0,last=null;const placed=new Set();
  const blank=()=>{if(out.length>bom.length)out+=(/\n$/.test(out)?'':eol)+(/\n\r?\n$/.test(out)?'':eol);};
  // Gaps of deleted blocks keep what is not blank (link and footnote definitions).
  const flushAbsent=upTo=>{for(;cursor<upTo;cursor++){const g=gap.get(regions[cursor]);if(present.has(regions[cursor]))continue;if(last)last.loose=true;if(g.trim()){blank();out+=g.trim();separate=true;last=null;}}};
  // Blocks that were not neighbours before, or one of which was edited, may run together: a blank line keeps them apart, and for two
  // lists another marker on the edited one (indented code after a list becomes fenced). `last` is the block written last, `loose`
  // when it was edited or something after it is gone, and `behind` the text before it.
  const remark=(el,text)=>{
   if(el.nodeName==='PRE')return [toEol(toMd(wrapped(el)),eol)];if(!/^[UO]L$/.test(el.nodeName))return [];const own=/^\s*\d*([-+*.)])/.exec(text)?.[1];
   return (el.nodeName==='UL'?['-','+','*']:['.',')']).filter(sign=>sign!==own).map(sign=>{const box=wrapped(el);box.firstChild.setAttribute('data-nm-other',sign);return toEol(toMd(box),eol);});
  };
  function put(before,piece,el,edited){
   if(last&&piece&&(edited||last.loose)&&together(last.text,out.slice(last.end)+before,piece)){
    const between=out.slice(last.end)+before;
    if(between.trim()||!/\n[ \t]*\r?\n/.test(between)){blank();before=before.replace(LEADING_BLANK,'');if(before.trim())before=before.trimEnd()+eol+eol;}
    const gap=out.slice(last.end)+before;
    if(together(last.text,gap,piece)){
     const mine=(edited||el.nodeName==='PRE')&&remark(el,piece).find(choice=>!together(last.text,gap,choice)),theirs=!mine&&last.edited&&remark(last.el,last.text).find(choice=>!together(choice,gap,piece)&&!(last.behind&&together(last.behind,last.gap,choice)));
     // A code block that ran to the end of the file without a closing fence gets one before anything follows it.
     const fence=/^ {0,3}(`{3,}|~{3,})/.exec(last.text)?.[1];
     if(mine)piece=mine;else if(theirs)out=out.slice(0,last.end-last.text.length)+theirs+out.slice(last.end);else if(fence)out=out.slice(0,last.end)+eol+fence+out.slice(last.end);
    }
   }
   out+=before;
   if(piece){const gap=last&&out.slice(last.end);out+=piece;last={text:piece,end:out.length,el,edited,loose:edited,behind:last?.text,gap};}else if(last)last.loose=true;
  }
  for(const el of blocksOf(root)){
   const region=regionOf(el);
   if(!region||placed.has(region)){const fresh=toEol(toMd(wrapped(el)),eol);if(fresh){blank();put('',fresh,el,true);separate=true;}continue;}
   placed.add(region);flushAbsent(order.get(region));cursor=order.get(region)+1;
   let g=gap.get(region);
   if(separate){blank();g=g.replace(LEADING_BLANK,'');separate=false;}
   if(region.key==='front'){
    out+=g;
    const now=norm(el.textContent).replace(/\n$/,''),was=norm(text.slice(region.start,region.end));
    out+=now===was?text.slice(region.start,region.end):toEol(now,eol);continue;
   }
   const block=blocks[region.key],current=toMd(wrapped(el));
   if(model.base[region.key]===undefined){const box=el.ownerDocument.createElement('div');box.innerHTML=block.html;model.base[region.key]=toMd(box);}
   const edited=current!==model.base[region.key];put(g,edited?toEol(current,eol):text.slice(block.start,block.end),el,edited);
  }
  flushAbsent(regions.length);
  if(separate&&tail){const rest=tail.replace(LEADING_BLANK,'');if(rest)blank();out+=rest;if(!/\n$/.test(out))out+=eol;}else out+=tail;
  return out;
 }
 // The editor decorates the page after it is drawn (code language buttons, fold buttons). Taking each block's baseline from the
 // decorated page, before anything is typed, keeps decoration from ever counting as an edit.
 function baseline(root,model){
  const seen=new Set();
  for(const el of blocksOf(root)){const raw=el.getAttribute('data-md-block');if(raw===null||seen.has(raw))continue;seen.add(raw);const index=Number(raw);if(model.blocks[index]&&model.base[index]===undefined)model.base[index]=toMd(wrapped(el));}
 }
 return {render,serialize,baseline,layout,viewOf,fromView,eolOf,isMarkdownPath,norm,BOM};
};
Object.assign(module.exports,{layout,viewOf,fromView,eolOf,isMarkdownPath,norm,BOM});
