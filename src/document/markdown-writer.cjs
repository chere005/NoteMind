'use strict';
// The page back to Markdown that reads the same (docs/NM-FORMAT-v2.md §3). Turndown writes one element at a time and never sees what
// ends up beside it, but in Markdown the neighbours decide: `**Note:**text` is not bold, `a\_b` inside a web address is part of it.
// So `prepare` first gives the page a shape Markdown has a spelling for, the rules leave a mark wherever the right spelling depends
// on the neighbours, and `finish` settles every mark on the finished text with the reader's own rules. Every spelling used is plain
// CommonMark, so older versions and other applications read it too.
const BLOCK=/^(?:ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BODY|CENTER|DD|DIR|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|MENU|NAV|OL|P|PRE|SECTION|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL)$/;
const KIND={STRONG:'strong',B:'strong',EM:'em',I:'em',DEL:'s',S:'s',STRIKE:'s',U:'u',INS:'u',MARK:'mark',CODE:'code'};
const ZWSP='\u200b',SOURCE='<!--notemind-source:',SOURCE_TAG=/<!--notemind-source:([\w!~*'().%]*)-->/g;
const encodeSource=text=>encodeURIComponent(text).replace(/-/g,'%2D');
const decodeSource=text=>{try{return decodeURIComponent(text);}catch{return '';}};
// Source that draws nothing (link and footnote definitions) travels in the page as a comment where it stood.
const sourceComment=text=>SOURCE+encodeSource(text)+'-->\n';
const isBlock=n=>n.nodeType===1&&BLOCK.test(n.nodeName);
const isControl=n=>n.nodeType===1&&(n.hasAttribute('data-editor-control')||n.className==='notemind-callout-label');
const blankText=n=>n.nodeType===3&&!/[^ \t\r\n]/.test(n.nodeValue)||n.nodeType===8||isControl(n);
const step=(n,way)=>{do n=n[way];while(n&&blankText(n));return n;};
const remove=n=>n.parentNode.removeChild(n);
const unwrap=el=>{while(el.firstChild)el.parentNode.insertBefore(el.firstChild,el);remove(el);};

module.exports=({md,td,colourName})=>{
 const markId='\x91'+Math.random().toString(36).slice(2,5),mark=kind=>markId+kind+'\x91',strip=text=>text.replace(anyMark,'');
 const markOf=kinds=>markId+'(['+kinds+'])\x91',anyMark=new RegExp(markId+'.\x91','g');
 // b: a bracket that a literal ! or ^ must not touch · l: syntax only at the start of a line · e, f: == in text, in an address
 // r: a line break · n: a colon after a footnote number would start its text · h: a highlight's own == · o, c: an emphasis run opening, closing · u, v: around a bare web address
 const kindOf=el=>el.nodeType===1?KIND[el.nodeName]||(colourName(el)?'colour':null):null;
 const entityLike=/&(?=(?:#x[a-f0-9]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});)/gi;
 const escapeEntities=text=>text.replace(entityLike,(all,at)=>{const code=/^&[^;]+;/.exec(text.slice(at))[0];return md.utils.unescapeAll(code)===code?all:'\\&';});
 // What means something only at the start of a line gets a mark there; the rest is escaped wherever it stands.
 const startsBlock=/^(\s*)(?=(?:#{1,6}|\+)(?:\s|$)|[-=]|[|:][-|: ]*-[-|: ]*$)/,startsList=/^(\s*\d{1,9})(?=[.)](?:\s|$))/;
 const escapeWords=text=>escapeEntities(text.replace(/[\\*`_[\]<>~]/g,'\\$&')).replace(startsBlock,(_,lead)=>lead+mark('l')).replace(startsList,(_,number)=>number+mark('l'))
  .replace(/=(?==)/g,'='+mark('e')).replace(/([a-z0-9](?:https?|ftp))(?=:\/\/)/gi,'$1\\');// `xhttps://` is no address, also when the x becomes a reference.
 // The reader takes a bare address exactly as it stands, backslashes included, so the address itself is not escaped. It looks for one
 // twice: for a scheme after anything but a letter, and for whatever linkify finds.
 function addresses(text){
  if(!/\/\/|@/.test(text))return [];
  const found=[];for(const {index} of text.matchAll(/(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\//gi)){const link=md.linkify.matchAtStart(text.slice(index));if(link)found.push({index,url:link.url.replace(/\*+$/,'')});}
  for(const link of md.linkify.match(text)||[])if(/^(?:[a-z]+:|\/\/)|^[a-z0-9][\w.+-]*@[a-z0-9.-]+$/i.test(link.raw))found.push({index:link.index,url:text.slice(link.index,link.lastIndex)});
  return found.filter(({url})=>md.validateLink(md.normalizeLink(url))).sort((x,y)=>x.index-y.index||y.url.length-x.url.length);
 }
 function escapeText(text){
  let out='',at=0;
  for(const {index,url} of addresses(text)){if(index<at)continue;out+=(index>at?escapeWords(text.slice(at,index)):'')+bare(url);at=index+url.length;}
  // The rest continues a line: it is escaped as such, not as the start of one.
  return out+(at?escapeWords('x'+text.slice(at)).slice(1):escapeWords(text));
 }
 const bare=url=>mark('u')+url+mark('v'),bareAddress=new RegExp(mark('u')+'([\\s\\S]*?)'+mark('v'),'g');
 // ---- destinations, titles and labels ----
 const equals=text=>text.replace(/=(?==)/g,'='+mark('f'));
 const balanced=(text,open,close)=>{let depth=0;for(let i=0;i<text.length;i++){const c=text[i];if(c==='\\'){if(++i>=text.length)return false;}else if(c===open)depth++;else if(c===close&&--depth<0)return false;}return !depth;};
 function destination(url){
  let out=escapeEntities(String(url)).replace(/[<>]/g,'\\$&');if(!balanced(out,'(',')'))out=out.replace(/[()]/g,'\\$&');
  return equals(!out||/[\s\x00-\x1f\x7f]/.test(out)?'<'+out.replace(/\s*\n\s*/g,' ')+'>':out);
 }
 const titlePart=title=>title?' "'+equals(escapeEntities(title.replace(/(\n+\s*)+/g,'\n').replace(/[\\"]/g,'\\$&')))+'"':'';
 // A picture's description is kept as it was written; typed text with loose brackets is escaped.
 const label=alt=>{const text=alt.replace(/\s*\n\s*/g,' ');return balanced(text,'[',']')?text:text.replace(/[\\[\]]/g,'\\$&');};
 const picture=(alt,url,title)=>'!['+label(alt)+']('+destination(url)+titlePart(title||'')+')';

 // ---- the page, before Turndown reads it ----
 // Formatting that lies over several blocks, or over a line break its Markdown cannot cross, moves inward: one element for each line.
 const stops=(kind,n)=>n.nodeType===1&&(n.nodeName==='BR'&&/^(?:mark|code|colour)$/.test(kind)||n.nodeName==='PRE'||n.nodeName==='HR'||n.nodeName==='SECTION'||n.hasAttribute('data-graphic')||
  kind==='mark'&&(n.nodeName==='CODE'&&n.textContent.includes('==')||n.hasAttribute('data-notemind-footnote')&&decodeSource(n.getAttribute('data-notemind-footnote')).includes('==')));
 const crosses=(kind,n)=>n.nodeType===1&&(isBlock(n)||stops(kind,n)||Array.from(n.childNodes).some(child=>crosses(kind,child)));
 function cover(kind,shell,nodes){
  const out=[];let run=null;
  for(const n of nodes){
   if(stops(kind,n)){run=null;out.push(n);continue;}
   if(crosses(kind,n)){run=null;const inner=cover(kind,shell,Array.from(n.childNodes));for(const child of inner)n.appendChild(child);out.push(n);continue;}
   if(!run&&blankText(n)){out.push(n);continue;}
   if(!run){run=shell.cloneNode(false);out.push(run);}
   run.appendChild(n);
  }
  return out;
 }
 const empty=el=>!el.textContent&&!el.querySelector('img,br,input,hr');
 // White space at the end of a block draws nothing.
 const trimEnd=n=>{while(n.lastChild)n=n.lastChild;if(n.nodeType===3)n.nodeValue=n.nodeValue.replace(/[ \t]+$/,'');};
 // Two neighbours with the same formatting are one: `*a**b*` would read as something else.
 function merge(el){
  for(let next;(next=el.nextSibling)&&kindOf(next)===kindOf(el)&&kindOf(el)!=='colour';){
   const seam=el.lastChild;while(next.firstChild)el.appendChild(next.firstChild);remove(next);if(seam&&kindOf(seam))merge(seam);
  }
 }
 function formats(root){
  // The typing shortcuts leave an invisible character after the element for the caret; it is not part of the text.
  for(const el of Array.from(root.querySelectorAll('*'))){
   const after=kindOf(el)&&el.nextSibling;if(after?.nodeType!==3||after.nodeValue[0]!==ZWSP)continue;
   if(after.nodeValue.length>1)after.nodeValue=after.nodeValue.slice(1);else{remove(after);if(!beside(el,'nextSibling'))trimEnd(el);}
  }
  for(const el of Array.from(root.querySelectorAll('*'))){
   const kind=kindOf(el);if(!kind||!el.parentNode||kind==='code'&&el.parentNode.nodeName==='PRE')continue;
   if(!(kind==='code'&&el.closest('pre'))&&Array.from(el.childNodes).some(n=>crosses(kind,n))){for(const n of cover(kind,el,Array.from(el.childNodes)))el.parentNode.insertBefore(n,el);remove(el);}
  }
  const live=[];
  for(const el of Array.from(root.querySelectorAll('*'))){
   const kind=el.parentNode&&kindOf(el);if(!kind||kind==='code'&&el.closest('pre'))continue;
   if(empty(el)){remove(el);continue;}
   if(kind!=='colour'){let up=el.parentNode;while(up&&!isBlock(up)&&kindOf(up)!==kind)up=up.parentNode;if(up&&kindOf(up)===kind&&!isBlock(up)){unwrap(el);continue;}}
   live.push(el);
  }
  for(const el of live.reverse()){
   if(!el.parentNode)continue;merge(el);
   for(const [edge,way] of [['lastChild','nextSibling'],['firstChild','previousSibling']])while(el[edge]?.nodeName==='BR'){
    let at=el;while(kindOf(at.parentNode)&&!at[way])at=at.parentNode;at.parentNode.insertBefore(el[edge],edge==='lastChild'?at.nextSibling:at);
   }
   if(empty(el)){remove(el);continue;}
   // Bold that holds only italic reads back as italic that holds only bold: always that order, so the next one beside it can join.
   const only=el.firstChild;if(kindOf(el)==='strong'&&only===el.lastChild&&kindOf(only)==='em'){el.parentNode.insertBefore(only,el);while(only.firstChild)el.appendChild(only.firstChild);only.appendChild(el);merge(only);}
  }
  root.normalize();
 }
 // What stands beside `n` on its own line: a node, or null at the edge of the block.
 const beside=(n,way)=>{for(;;){const next=step(n,way);if(next)return isBlock(next)?null:next;n=n.parentNode;if(!n||isBlock(n))return null;}};
 // A trailing line break only holds the caret in an empty line; the last one of a block draws nothing.
 function lineBreaks(root){
  // An empty line is white space in the file, as in every version; one written as <br> stays one.
  for(const p of Array.from(root.querySelectorAll('p')))if(!holds(p)){
   const written=p.hasAttribute('data-written-break'),breaks=Array.from(p.querySelectorAll('br'));
   if(written)for(const br of breaks)br.setAttribute('data-nm-line','');else if(breaks.length===1&&!p.closest('li,td,th'))breaks[0].setAttribute('data-nm-line','blank');
  }
  for(const br of Array.from(root.querySelectorAll('br')).reverse())if(!br.hasAttribute('data-nm-line')&&!br.closest('pre')&&!beside(br,'nextSibling')){const before=beside(br,'previousSibling');remove(br);if(before)trimEnd(before);}
 }
 const holds=n=>/[^\s\u200b]/.test(n.textContent)||/^(?:IMG|INPUT|HR|PRE|TABLE|[UO]L)$/.test(n.nodeName)||!!n.querySelector('img,input,hr,pre,li');
 const lineBreak=doc=>{const br=doc.createElement('br');br.setAttribute('data-nm-line','');return br;};
 function lists(root){
  const all=Array.from(root.querySelectorAll('ul,ol')).filter(list=>!list.closest('section'));
  for(const list of all.reverse()){
   const items=Array.from(list.childNodes).filter(li=>li.nodeName==='LI');
   for(const li of items){
    // The item's first line, and whether anything stands on it. An empty one keeps its line break as <br>: a checkbox needs the
    // space after it, and `-` alone under a line of text is a heading underline. A typed space alone draws nothing either.
    const first=step({nextSibling:li.firstChild},'nextSibling'),host=first?.nodeName==='P'&&!first.hasAttribute('data-nm-source')?first:li,line=[];
    for(let n=host.firstChild;n&&!isBlock(n);n=n.nextSibling)line.push(n);
    const box=line.find(n=>n.nodeName==='INPUT'),broken=line.some(n=>n.nodeName==='BR'||n.nodeType===1&&n.querySelector('br')),bare=line.every(n=>n===box||blankText(n)||(n.nodeType===3?!/[^\s\u200b]/.test(n.nodeValue):n.nodeName!=='A'&&!holds(n)));
    if(!bare)continue;
    for(const n of line)if(n!==box&&!isControl(n))remove(n);
    const filled=Array.from(li.childNodes).some(n=>isBlock(n)&&holds(n));
    if(box)host.insertBefore(lineBreak(root.ownerDocument),box.nextSibling);
    else if(broken&&filled)li.insertBefore(lineBreak(root.ownerDocument),li.firstChild);
    else if(li===items[0]&&!filled&&list.parentNode.nodeName==='LI')li.insertBefore(lineBreak(root.ownerDocument),li.firstChild);
   }
   const inline=li=>Array.from(li.childNodes).filter(n=>!isBlock(n)&&!blankText(n));
   // An item with several blocks has blank lines, and one blank line makes every item of its list a paragraph.
   const loose=items.some(li=>{
    const blocks=Array.from(li.childNodes).filter(isBlock),last=blocks.at(-1);
    return blocks.some(n=>!/^[UO]L$/.test(n.nodeName)||n!==last)||last&&(!!step(last,'nextSibling')||last.nodeName==='OL'&&!/^1?$/.test(last.getAttribute('start')||'')&&inline(li).length>0);
   });
   if(loose)for(const li of items){
    let p=null;for(const n of Array.from(li.childNodes)){if(isBlock(n)){p=null;continue;}if(!p){if(blankText(n))continue;p=root.ownerDocument.createElement('p');li.insertBefore(p,n);}p.appendChild(n);}
   }
  }
 }
 // A list right after one of its own kind is a new list only under another marker.
 function neighbours(root){
  for(const list of root.querySelectorAll('ul,ol')){
   let before=step(list,'previousSibling');while(before&&isBlock(before)&&!holds(before))before=step(before,'previousSibling');
   if(before?.nodeName===list.nodeName&&!before.hasAttribute('data-nm-other'))list.setAttribute('data-nm-other',list.nodeName==='UL'?'+':')');
  }
 }
 const holder=(doc,source)=>{const p=doc.createElement('p');p.setAttribute('data-nm-source',source);p.textContent='x';return p;};
 function definitions(root){
  const comments=[],walk=n=>{for(let c=n.firstChild;c;c=c.nextSibling)if(c.nodeType===8)comments.push(c);else if(c.nodeType===1)walk(c);};walk(root);
  for(const c of comments){SOURCE_TAG.lastIndex=0;const found=SOURCE_TAG.exec('<!--'+c.nodeValue+'-->');if(found)c.parentNode.replaceChild(holder(root.ownerDocument,found[1]),c);}
 }
 // A footnote still referred to keeps its text, also when an edit took away the place its definition stood in.
 function footnotes(root){
  for(const section of root.querySelectorAll('section[data-generated-footnotes]')){
   const have=Array.from(root.querySelectorAll('[data-nm-source]')).map(n=>'\n'+decodeSource(n.getAttribute('data-nm-source'))).join('');
   for(const li of section.querySelectorAll('li[data-footnote-source]')){
    const name=li.getAttribute('data-footnote-label');
    if(have.includes('\n[^'+name+']:')||!Array.from(root.querySelectorAll('sup[data-footnote-label]')).some(sup=>sup.getAttribute('data-footnote-label')===name&&!section.contains(sup)))continue;
    section.parentNode.insertBefore(holder(root.ownerDocument,encodeSource(li.getAttribute('data-footnote-source'))),section);
   }
  }
 }
 // The caret's own place after a typing shortcut is not part of the page: what stands on both sides of it are neighbours.
 function prepare(root){for(const n of Array.from(root.querySelectorAll('[data-editor-control="caret"]')))remove(n);footnotes(root);formats(root);lists(root);lineBreaks(root);neighbours(root);}
 // Turndown adds one block after another to the text so far and copies all of it every time. A long page is written in parts, and every mark is
 // settled within its part, so what is copied stays short and holds no marks.
 function parts(root){
  const nodes=Array.from(root.childNodes),size=Math.max(24,Math.ceil(Math.sqrt(nodes.length)));let part=null,count=0;if(nodes.length<=size)return;
  // Each part starts with a block, so text that runs on is never cut.
  for(const n of nodes.reverse()){
   if(!part){part=root.ownerDocument.createElement('div');part.setAttribute('data-nm-part','');root.insertBefore(part,n.nextSibling);count=0;}
   part.insertBefore(n,part.firstChild);if(++count>=size&&isBlock(n))part=null;
  }
 }
 const root={filter:()=>false,replacement:content=>content},part={filter:()=>false,replacement:content=>finish(content)},forNode=td.rules.forNode.bind(td.rules);
 td.rules.forNode=n=>{
  if(n.nodeType===1&&n.hasAttribute('data-nm-root')){prepare(n);parts(n);return root;}
  if(n.nodeType===1&&n.hasAttribute('data-nm-part'))return part;
  // An empty list item or code block is still there.
  if(n.isBlank&&(n.nodeName==='LI'||n.nodeName==='PRE'||n.querySelector('li,pre')))n.isBlank=false;
  return forNode(n);
 };

 // ---- the finished text ----
 const brackets=new RegExp('(\\\\*)([!^]?)'+mark('b'),'g'),lineStart=new RegExp('^((?:[ \\t>]|(?:[-*+]|\\d{1,9}[.)]|\\[[ xX]\\])(?=[ \\t]))*\\d{0,9})'+mark('l')+'(?=(?:#{1,6}|[+.)])(?:[ \\t]|$)|[|:][-|: ]*$|[-=])','gm'),otherStarts=new RegExp(mark('l'),'g'),breakSpace=new RegExp('[ \\t]*'+mark('r'),'g'),noteColon=new RegExp(mark('n')+'(:?)','g');
 // An address that cannot stand bare: in <…>, or as a link when that form does not take it.
 // Looking for the end of a link's text, the reader still takes an address whole, with an escaped bracket after it; not one in code.
 const linkText=text=>/\\[[\]]/.test(text)?text.replace(/\\[^]|(`+)(?!`)[^]*?(?<!`)\1(?!`)|([a-z]):\/\//gi,(all,ticks,letter)=>letter?letter+'\\://':all):text;
 const asText=url=>escapeWords(url).replace(/(\\*)&(?=[#a-z])/gi,(all,slashes)=>slashes.length%2?all:slashes+'\\&');
 const spelled=url=>mark('b')+'['+linkText(asText(url))+']('+destination(md.normalizeLink((/^[^:/]+@/.test(url)?'mailto:':'')+url))+')';
 const linked=url=>mark('b')+strip(spelled(url)).replace(/=(?==)/g,'=\\');
 const autolink=/^(?:[a-z][a-z0-9+.-]{1,31}:[^<>\x00-\x20]*|[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)$/i;
 // Whether the reader would take a highlight out of this line of text, whatever wrote the signs.
 const wouldHighlight=line=>{for(let at=line.indexOf('==');at>=0;at=line.indexOf('==',at+1)){const end=line.indexOf('==',at+2);if(end>=at+3)return true;}return false;};
 function finishEquals(text){
  const signs=new RegExp(markOf('eh')),dropped=new RegExp(markOf('efh'),'g'),fallback=new RegExp(markOf('ef'),'g'),own=mark('h');
  return text.split('\n').map(line=>{
   if(td.markdownMode||!signs.test(line)||!wouldHighlight(strip(line)))return line.replace(dropped,'');
   // A sign right before a highlight would open it too early; the signs that close the highlight before it do not.
   return line.replace(fallback,'\\').replace(bareAddress,(all,url)=>url.includes('==')?linked(url):all)
    .split(own).map((part,i,parts)=>i<parts.length-1&&/(?:^|[^\\])(?:\\\\)*=$/.test(part)&&!(i&&part.indexOf('==',2)===part.length-2)?part.slice(0,-1)+'\\=':part).join('');
  }).join('\n');
 }
 // Beside an emphasis run that needs a letter written as a reference, an address stands in <…>: the reference would break it.
 const run='(?:\\*{1,2}|~~)',closedBefore=new RegExp(mark('c')+run+'(?:'+mark('o')+run+')*$'),openedAfter=new RegExp('^(?:'+mark('c')+run+')*'+mark('o'));
 function finishAddresses(text){
  // The line as it will stand and its links, read once for all its addresses; `from` is where this one stands in it.
  let line=0,end=-1,shown='',links=null,seen=0,from=0;
  return text.replace(bareAddress,(all,url,at,whole)=>{
   if(at>end){line=seen=whole.lastIndexOf('\n',at)+1;end=whole.indexOf('\n',at);if(end<0)end=whole.length;shown=strip(whole.slice(line,end));links=null;from=0;}
   from+=strip(whole.slice(seen,at)).length;seen=at+all.length;
   const start=from,stop=from+=url.length;let same=false;
   if(!(/[!^\]]$/.test(url)&&shown[stop]==='[')&&!openedAfter.test(whole.slice(at+all.length,at+all.length+200))&&!closedBefore.test(whole.slice(Math.max(line,at-200),at))){
    if(url.includes('://'))same=!/[a-z0-9+.-]/i.test(shown.slice(start?start-1:0,start))&&md.linkify.matchAtStart(shown.slice(start))?.url.replace(/\*+$/,'')===url;
    else same=!/[*`~]|(?:^|[^a-z0-9])_|_(?:[^a-z0-9]|$)/i.test(url)&&(links??=new Map((md.linkify.match(shown)||[]).map(link=>[link.index,link.lastIndex]))).get(start)===stop;
   }
   return same?url:autolink.test(url)?'<'+url+'>':linked(url);
  });
 }
 // Emphasis opens and closes only beside the right characters (CommonMark's flanking rules). Where the text beside a run breaks them, the
 // letter next to it is written as a character reference: `**Note:**&#116;ext` is bold "Note:" and then "text". No reference stands for a
 // control character (it would read back as U+FFFD): that one stays as it is, and the marks beside it are text.
 const emphasis=new RegExp(markOf('oc')+'(\\*\\*|\\*|~~)','g'),utils=md.utils;
 const charClass=code=>utils.isWhiteSpace(code)?'space':utils.isMdAsciiPunct(code)||utils.isPunctChar(String.fromCodePoint(code))?'sign':'word';
 function finishEmphasis(text){
  const items=[];let source='',from=0;
  for(const found of text.matchAll(emphasis)){source+=text.slice(from,found.index);items.push({at:source.length,open:found[1]==='o',size:found[2].length,sign:found[2][0]});source+=found[2];from=found.index+found[0].length;}
  if(!items.length)return text;source+=text.slice(from);
  const stack=[];for(const item of items){if(item.open)stack.push(item);else{const pair=stack.pop();if(pair){pair.pair=item;item.pair=pair;}}}
  let out='',done=0;
  for(let i=0;i<items.length;){
   // One stretch of lines that no emphasis crosses.
   let depth=0,j=i;do{depth+=items[j].open?1:-1;j++;}while(j<items.length&&(depth>0||!source.slice(items[j-1].at,items[j].at).includes('\n')));
   const start=source.lastIndexOf('\n',items[i].at)+1,next=source.indexOf('\n',items[j-1].at),end=next<0?source.length:next;
   out+=source.slice(done,start)+stretch(source,start,end,items.slice(i,j));done=end;i=j;
  }
  return out+source.slice(done);
 }
 function stretch(source,start,end,items){
  const first=spell(source,start,end,items);if(first.plain)return first.text;
  // The reader's own answer: the same runs, opening and closing in the same order, and no sign left over as text (an address may hold one).
  const reads=(text,items)=>{
   const want=items.map(item=>(item.sign==='~'?'s':item.size===2?'strong':'em')+(item.open?'_open':'_close')).join(),tokens=[],have=[];md.inline.parse(text,md,{notemindFootnotes:[],markdownMode:td.markdownMode},tokens);let address=false;
   for(const t of tokens){if(/^(?:strong|em|s)_/.test(t.type))have.push(t.type);else if(t.info==='auto')address=t.nesting>0;else if(t.type==='text'&&!address&&/[*_]|~~/.test(t.content.replace(/\S*(?:@|\/\/)\S*/g,'')))return false;}
   return have.join()===want;
  };
  if(reads(first.text,items))return first.text;
  // Runs that meet can pair up wrongly; `_` for one of them tells them apart.
  const met=new Set();items.forEach((item,i)=>{const next=items[i+1];if(next?.at===item.at+item.size)for(const one of [item,next])met.add(one).add(one.pair);});
  const vary=(start,end,items)=>{
   const opened=items.filter(item=>item.open&&item.pair&&item.sign!=='~').sort((a,b)=>met.has(b)-met.has(a)),count=Math.min(opened.length,6);
   for(let bits=0;bits<1<<count;bits++){
    for(let k=0;k<count;k++)opened[k].sign=opened[k].pair.sign=bits>>k&1?'_':'*';
    const {text}=spell(source,start,end,items);if(reads(text,items))return text;
   }
   for(const item of opened)item.sign=item.pair.sign='*';
  };
  // Those that stand apart are settled one after the other, each with the text around it.
  const groups=[];let depth=0,last;for(const item of items){if(!depth&&last?.at+last?.size!==item.at)groups.push([]);groups.at(-1).push(item);depth+=item.open?1:-1;last=item;}
  if(groups.length>1){
   groups.forEach((group,i)=>{const before=groups[i-1]?.at(-1);vary(before?before.at+before.size:start,groups[i+1]?.[0].at??end,group);});
   const {text}=spell(source,start,end,items);if(reads(text,items))return text;
  }
  return vary(start,end,items)??first.text;
 }
 function spell(source,start,end,items){
  const runs=[];for(const item of items){const last=runs.at(-1);if(last&&last.end===item.at&&last.sign===item.sign){last.end+=item.size;last.opens||=item.open;last.closes||=!item.open;last.count++;}else runs.push({at:item.at,end:item.at+item.size,sign:item.sign,opens:item.open,closes:!item.open,count:1});}
  const written=new Map(),codeBefore=at=>{const low=source.charCodeAt(at-1);return low>=0xdc00&&low<=0xdfff&&at>1?source.codePointAt(at-2):low;};
  const width=code=>code>0xffff?2:1,refer=(at,code)=>{if(code===10||at<start||at>=end||written.has(at)||!utils.isValidEntityCode(code))return false;written.set(at,code);return true;};
  let plain=runs.every(run=>run.count===1);
  for(let changed=true;changed;){
   changed=false;
   for(const run of runs){
    const lastCode=run.at>start?codeBefore(run.at):32,nextCode=run.end<end?source.codePointAt(run.end):32,lastAt=run.at-width(lastCode);
    const last=written.has(lastAt)?'sign':charClass(lastCode),next=written.has(run.end)?'sign':charClass(nextCode);
    const left=next!=='space'&&(next!=='sign'||last!=='word'),right=last!=='space'&&(last!=='sign'||next!=='word');
    const opens=left&&(run.sign!=='_'||!right||last==='sign'),closes=right&&(run.sign!=='_'||!left||next==='sign');
    if(run.opens&&!opens)changed=refer(...(last==='word'&&(next==='sign'||run.sign==='_')?[lastAt,lastCode]:[run.end,nextCode]))||changed;
    if(run.closes&&!closes)changed=refer(...(next==='word'&&(last==='sign'||run.sign==='_')?[run.end,nextCode]:[lastAt,lastCode]))||changed;
    // A run that could as well do the other may pair with another one.
    if(run.opens&&right||run.closes&&left)plain=plain&&items.length<=2;
   }
  }
  let text='',at=start;const edits=[...Array.from(written,([from,code])=>({at:from,size:width(code),to:'&#'+code+';'})),...items.map(item=>({at:item.at,size:item.size,to:item.sign.repeat(item.size)}))].sort((a,b)=>a.at-b.at);
  for(const edit of edits){text+=source.slice(at,edit.at)+edit.to;at=edit.at+edit.size;}
  return {text:text+source.slice(at,end),plain};
 }
 function finish(text){
  if(!text.includes(markId))return text;
  text=finishAddresses(finishEquals(text.replace(breakSpace,'').replace(noteColon,(_,colon)=>colon&&'\\:')));
  return finishEmphasis(text.replace(brackets,(_,slashes,before)=>slashes+(before&&slashes.length%2===0?'\\':'')+before).replace(lineStart,'$1\\').replace(otherStarts,''));
 }
 // A page (HTML or an element) as Markdown.
 function write(input){
  let page;
  if(typeof input==='string'){if(!input)return '';page='<article data-nm-root="">'+input.replace(SOURCE_TAG,(_,source)=>'<p data-nm-source="'+source+'">x</p>')+'</article>';}
  else{page=input.ownerDocument.createElement('div');const root=input.ownerDocument.createElement('article');root.setAttribute('data-nm-root','');for(const child of Array.from(input.cloneNode(true).childNodes))root.appendChild(child);root.normalize();definitions(root);page.appendChild(root);}
  return finish(td.turndown(page));
 }

 // ---- rules that leave marks ----
 td.escape=escapeText;
 const delimited=sign=>content=>content.trim()?mark('o')+sign+content+mark('c')+sign:content;
 td.addRule('strong',{filter:['strong','b'],replacement:delimited('**')});
 td.addRule('emphasis',{filter:['em','i'],replacement:delimited('*')});
 td.addRule('strike',{filter:['del','s','strike'],replacement:delimited('~~')});
 const lastAddress=new RegExp(mark('u')+'([^\\x91]*=)'+mark('v')+'$'),lastSign=new RegExp('(?:'+mark('e')+')?=([^=]*)$');
 const closeSign=content=>{const text=content.replace(lastAddress,(_,url)=>spelled(url));return /=$/.test(strip(text))?text.replace(lastSign,'&#61;$1'):text;};
 // Markdown mode has no highlight: only its text is written. A sign at the end would join the closing ones.
 td.addRule('highlight',{filter:'mark',replacement:content=>td.markdownMode||!content.trim()?content:mark('h')+'=='+closeSign(content)+'=='});
 // Code holds text only; formatting inside it has no Markdown.
 td.addRule('code',{filter:n=>n.nodeName==='CODE'&&n.parentNode.nodeName!=='PRE',replacement:(_,n)=>{
  let text=n.textContent.replace(/\r?\n|\r/g,' ');if(n.flankingWhitespace.leading||n.flankingWhitespace.trailing)text=text.trim();if(!text)return '';
  let ticks='`';while((text.match(/`+/g)||[]).includes(ticks))ticks+='`';const space=/^`|^ .*?[^ ].* $|`$/.test(text)?' ':'';return ticks+space+text+space+ticks;}});
 td.addRule('lineBreak',{filter:'br',replacement:(_,n)=>{const before=beside(n,'previousSibling');return n.getAttribute('data-nm-line')==='blank'?'  \n':n.hasAttribute('data-nm-line')||!before||before.nodeName==='INPUT'?'<br>':mark('r')+(before.nodeName==='BR'?'<br>':'  \n');}});
 td.addRule('heading',{filter:['h1','h2','h3','h4','h5','h6'],replacement:(content,n)=>'\n\n'+'#'.repeat(Number(n.nodeName[1]))+' '+content.replace(leadingBreak,'').replace(closingSigns,'$1\\$2')+'\n\n'});
 // `# Order #`: signs after a space at the end of a heading are not shown.
 const leadingBreak=new RegExp('^'+mark('r')),closingSigns=new RegExp('(^|[ \\t])(?:'+mark('l')+')?(#+)$');
 td.addRule('listItem',{filter:'li',replacement:(content,n)=>{
  const list=n.parentNode,sign=list.nodeType===1&&list.getAttribute('data-nm-other'),more=!!n.nextSibling;let prefix=(sign||'-')+'   ';
  if(list.nodeName==='OL'){const start=list.getAttribute('start'),index=Array.prototype.indexOf.call(list.children,n);prefix=(start?Number(start)+index:index+1)+(sign||'.')+'  ';}
  const text=content.replace(/^\n+/,'').replace(/\n+$/,'')+(more&&/\n$/.test(content)?'\n':'');
  return (text.trim()?prefix+text.replace(/\n/g,'\n'+' '.repeat(prefix.length)):prefix.trimEnd())+(more?'\n':'');}});
 td.addRule('definitions',{filter:n=>n.nodeName==='P'&&n.hasAttribute('data-nm-source'),replacement:(_,n)=>'\n\n'+decodeSource(n.getAttribute('data-nm-source'))+'\n\n'});
 // An address that stood bare or in <…> goes back that way while its text still is the address.
 td.addRule('link',{filter:n=>n.nodeName==='A'&&n.hasAttribute('href')&&!n.hasAttribute('data-attachment'),replacement:(content,n)=>{
  const href=n.getAttribute('href'),form=n.getAttribute('data-bare-link'),text=n.textContent,address=/^mailto:/i.test(href)&&!/^mailto:/i.test(text)?'mailto:'+text:text;
  if(form&&!n.getAttribute('title')&&!n.firstElementChild&&md.normalizeLinkText(href)===address){
   const written=!/[\s<>\x00-\x1f]/.test(text)&&md.normalizeLink(address)===href?text:/^mailto:/i.test(address)&&address!==text?null:href;
   if(written&&!/[\s<>]/.test(written))return form==='linkify'?bare(written):'<'+written+'>';
  }
  return mark('b')+'['+linkText(content.replace(bareAddress,(_,url)=>asText(url)).replace(/^\^/,'\\^'))+']('+destination(href)+titlePart(n.getAttribute('title')||'')+')';}});
 // Coloured text ends at its own bracket and a table cell at its own bar: an address that holds one is written as a link there.
 const bracketed=content=>content.replace(bareAddress,(all,url)=>/[[\]^`\\]/.test(url)?spelled(url):all),cell=content=>content.replace(bareAddress,(all,url)=>url.includes('|')?spelled(url):all);
 return {write,mark,bracketed,cell,label,destination,titlePart,picture,sourceComment};
};
