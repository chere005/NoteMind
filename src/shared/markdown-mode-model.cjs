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
 // The Markdown of a block. While its page is the same to the letter so is the Markdown: a key converts the block typed in, not all of
 // them. A tick is not part of the HTML, so a block with a checkbox is converted each time.
 const converted=new WeakMap();
 const mdOf=el=>{
  if(el.nodeName==='INPUT'||el.querySelector('input'))return toMd(wrapped(el));
  const html=el.outerHTML,known=converted.get(el);if(known?.html===html)return known.text;
  const text=toMd(wrapped(el));converted.set(el,{html,text});return text;
 };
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
 // The blocks (each with the line it starts on) and definitions a piece of source holds: other than its parts hold when two of them run together.
 const holds=(source,line=0)=>{const env={markdownMode:true,notemindFootnotes:[]};return {blocks:md.parse(source,env).filter(t=>t.level===0&&t.nesting>=0&&!t.type.startsWith('footnote_')).map(t=>t.type+t.tag+(line+t.map[0])),names:[...Object.keys(env.references||{}),...Object.keys(env.footnotes?.refs||{})]};};
 const together=(...parts)=>{let line=0;const whole=holds(parts.join('')),each=parts.map(part=>{const held=holds(part,line);line+=norm(part).split('\n').length-1;return held;});return whole.blocks.join()!==each.flatMap(part=>part.blocks).join()||whole.names.length!==new Set(each.flatMap(part=>part.names)).size;};
 // The page's blocks. The editor puts a table into a box that scrolls; what was typed or joined beside the table in that box is a block of its own.
 const blocksOf=root=>Array.from(root.children).flatMap(el=>{
  const nodes=/\bnotepad-table-scroll\b/.test(el.className)?Array.from(el.childNodes):[],at=nodes.findIndex(n=>n.nodeName==='TABLE'&&n.hasAttribute('data-md-block'));if(at<0)return [el];
  const beside=part=>{if(!part.some(n=>n.nodeType===3?/[^\s\u200b]/.test(n.data):n.nodeType===1&&n.nodeName!=='BR'&&!n.hasAttribute('data-editor-control')))return [];const box=el.ownerDocument.createElement('div');for(const n of part)box.appendChild(n.cloneNode(true));return [box];};
  return [...beside(nodes.slice(0,at)),nodes[at],...beside(nodes.slice(at+1))];
 });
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
  let out=bom,separate=false,cursor=0,last=null,top=false;const placed=new Set();
  const blank=()=>{if(out.length>bom.length)out+=(/\n$/.test(out)?'':eol)+(/\n\r?\n$/.test(out)?'':eol);};
  // Gaps of deleted blocks keep what is not blank (link and footnote definitions).
  const flushAbsent=upTo=>{for(;cursor<upTo;cursor++){const g=gap.get(regions[cursor]);if(present.has(regions[cursor]))continue;if(last)last.loose=true;if(g.trim()){blank();out+=g.trim();separate=true;last=null;}}};
  // Blocks that were not neighbours before, or one of which was edited, may run together: a blank line keeps them apart, and for two
  // lists another marker on the edited one (indented code after a list becomes fenced); when neither was edited, the second one keeps its
  // bytes except for the markers, unless it is so far indented that it would become part of the first. `last` is the block written last, `loose` when it was edited or something after it is gone, `at` its
  // place in the file, and `behind` the text before it. The gap a moved block brings along may hold no line break at all.
  const remark=(el,text,edited)=>{
   if(el.nodeName==='PRE')return [toEol(toMd(wrapped(el)),eol)];if(!/^[UO]L$/.test(el.nodeName))return [];const own=/^\s*\d*([-+*.)])/.exec(text)?.[1];
   const signs=(el.nodeName==='UL'?['-','+','*']:['.',')']).filter(sign=>sign!==own),written=sign=>{const box=wrapped(el);if(sign)box.firstChild.setAttribute('data-nm-other',sign);return toEol(toMd(box),eol);};
   if(edited)return signs.map(written);
   const starts=md.parse(norm(text),{markdownMode:true}).filter(t=>t.type==='list_item_open'&&t.level===1).map(t=>t.map[0]);
   const signed=sign=>text.split('\n').map((line,i)=>starts.includes(i)?line.replace(/^(\s*\d*)[-+*.)]/,(all,start)=>start+sign):line).join('\n');
   return [...signs.map(signed).filter(choice=>holds(choice).blocks.join()===holds(text).blocks.join()),written(),...signs.map(written)];
  };
  function put(before,piece,el,edited,at){
   if(last&&piece&&(edited||last.loose||at!==last.at+1)&&(!/^[ \t]*\r?\n/.test(out.slice(last.end)+before)||together(last.text,out.slice(last.end)+before,piece))){
    const between=out.slice(last.end)+before;
    if(between.trim()||!/\n[ \t]*\r?\n/.test(between)){blank();before=before.replace(LEADING_BLANK,'');if(before.trim())before=before.trimEnd()+eol+eol;}
    const gap=out.slice(last.end)+before;
    if(together(last.text,gap,piece)){
     const own=()=>remark(el,piece,edited).find(choice=>!together(last.text,gap,choice)),mine=(edited||el.nodeName==='PRE')&&own(),theirs=!mine&&last.edited&&remark(last.el,last.text,true).find(choice=>!together(choice,gap,piece)&&!(last.behind&&together(last.behind,last.gap,choice)));
     // A code block that ran to the end of the file without a closing fence gets one before anything follows it; blank lines at its
     // end are code, so the fence needs its own.
     const fence=/^ {0,3}(`{3,}|~{3,})/.exec(last.text)?.[1];
     if(mine){piece=mine;edited=true;}else if(theirs)out=out.slice(0,last.end-last.text.length)+theirs+out.slice(last.end);else if(fence){out=out.slice(0,last.end)+eol+fence+out.slice(last.end);if(!/^[ \t]*\r?\n[ \t]*\r?\n/.test(gap))blank();}else{const other=own();if(other){piece=other;edited=true;}}
    }
   }
   out+=before;
   // Nothing but `before` stands behind the last block in most cases. Cutting it out of the text would copy all of the text for each block.
   if(piece){const gap=last&&(out.length-before.length===last.end?before:out.slice(last.end));out+=piece;last={text:piece,end:out.length,el,edited,loose:edited,at,behind:last?.text,gap};}else if(last)last.loose=true;
  }
  for(const el of blocksOf(root)){
   const region=regionOf(el);
   if(!region||placed.has(region)){const fresh=toEol(mdOf(el),eol);if(fresh){blank();put('',fresh,el,true);separate=true;}continue;}
   placed.add(region);flushAbsent(order.get(region));cursor=order.get(region)+1;
   let g=gap.get(region);
   if(out===bom&&order.get(region))top=true;
   if(separate||top&&out===bom){blank();g=g.replace(LEADING_BLANK,'');separate=false;}
   if(region.key==='front'){
    out+=g;
    // Return in it makes a <br>, which is a new line of the front matter too. A heading joined to it brings its fold button along.
    const lines=el.cloneNode(true);for(const n of Array.from(lines.querySelectorAll('[data-editor-control]')))n.parentNode.removeChild(n);for(const br of Array.from(lines.querySelectorAll('br')))br.parentNode.replaceChild(el.ownerDocument.createTextNode('\n'),br);
    const now=norm(lines.textContent).replace(/\n$/,''),was=norm(text.slice(region.start,region.end));
    out+=now===was?text.slice(region.start,region.end):toEol(now,eol);continue;
   }
   const block=blocks[region.key],current=mdOf(el);
   if(model.base[region.key]===undefined){const box=el.ownerDocument.createElement('div');box.innerHTML=block.html;model.base[region.key]=toMd(box);}
   const edited=current!==model.base[region.key];put(g,edited?toEol(current,eol):text.slice(block.start,block.end),el,edited,order.get(region));
  }
  flushAbsent(regions.length);
  // Definitions at the end of the file need a blank line when another block now stands before them.
  if(last&&tail.trim()&&last.at!==regions.length-1&&together(last.text,tail))separate=true;
  if(separate&&tail){const rest=tail.replace(LEADING_BLANK,'');if(rest)blank();out+=rest;if(!/\n$/.test(out))out+=eol;}else out+=tail;
  // Between two rules, `name: words` or nothing at the top of the file would be read as front matter: once what stood above is gone, or typed in a file without any.
  if((top||!front)&&layout(out).front)out=bom+eol+out.slice(bom.length);
  return out;
 }
 // The editor decorates the page after it is drawn (code language buttons, fold buttons). Taking each block's baseline from the
 // decorated page, before anything is typed, keeps decoration from ever counting as an edit.
 function baseline(root,model){
  const seen=new Set();
  for(const el of blocksOf(root)){const raw=el.getAttribute('data-md-block');if(raw===null||seen.has(raw))continue;seen.add(raw);const index=Number(raw);if(model.blocks[index]&&model.base[index]===undefined)model.base[index]=mdOf(el);}
 }
 return {render,serialize,baseline,layout,viewOf,fromView,eolOf,isMarkdownPath,norm,BOM};
};
Object.assign(module.exports,{layout,viewOf,fromView,eolOf,isMarkdownPath,norm,BOM});
