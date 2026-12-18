// Markdown source colouring for the source view (renderer/source-highlight.js). Line by line, so an edit redraws only the lines it
// touches: `renderLines(lines, from, to, state, options)` returns the HTML of lines [from, to) and the block state after them;
// `create` and `update` keep a model of the drawn text.
// States: 'text', 'front' (front matter, only from line 0) or 'f<char><length>' (inside a fenced code block).
// Colours are classes (mh-*) that follow the rendered page's palette; nothing here changes a character's width.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.NoteMindMarkdownHighlight=api;})(typeof self!=='undefined'?self:this,()=>{
 const COLOURS=new Set(['black','gray','red','orange','amber','green','blue','purple','pink']);
 const escape=text=>text.replace(/[&<>]/g,c=>c==='&'?'&amp;':c==='<'?'&lt;':'&gt;');
 const span=(cls,text)=>text?'<span class="'+cls+'">'+escape(text)+'</span>':'';
 const wrap=(cls,html)=>html?'<span class="'+cls+'">'+html+'</span>':'';

 const FENCE=/^( {0,3})(`{3,}|~{3,})(.*)$/,ATX=/^( {0,3})(#{1,6})(?=[ \t]|$)(.*)$/,HR=/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
 const SETEXT=/^ {0,3}(=+|-+)[ \t]*$/,QUOTE=/^( {0,3}>(?:[ \t]?>)*[ \t]?)(.*)$/,LIST=/^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)(\[[ xX]\](?=[ \t]|$))?(.*)$/;
 const CALLOUT=/^(\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\])(.*)$/i,TABLE_RULE=/^[ \t]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
 // One pass over a line's inline syntax; the first alternative that matches at a position wins.
 const INLINE=new RegExp([
  /(\\[\\`*_{}\[\]()#+\-.!|~=<>^])/.source,                                   // 1 escape
  /(`+)(.+?)\2(?!`)/.source,                                                  // 2-3 code span
  /(!?\[)((?:[^\]\\]|\\.)*)(\]\()([^)\s]*(?:[ \t]+"[^"]*")?)(\))(\{[^}\n]*\})?/.source, // 4-9 link or picture, attributes
  /(\[)((?:[^\]\\]|\\.)*)(\])(\{[^}\n]*\})/.source,                           // 10-13 [text]{color=…}
  /(\[\^[^\]\s]+\]|\^\[)/.source,                                             // 14 footnote
  /(<(?:https?:\/\/[^>\s]+|[^@\s>]+@[^@\s>]+)>|https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"*_~])/.source, // 15 autolink
  /(<\/?[A-Za-z][\w-]*(?:\s[^<>]*)?\/?>|<!--.*?-->)/.source,                  // 16 HTML
  /(\*\*|__)(?=\S)(.*?\S)\17/.source,                                         // 17-18 strong
  /(~~)(?=\S)(.*?\S)~~/.source,                                               // 19-20 strikethrough
  /(==)(?=\S)(.*?\S)==/.source,                                               // 21-22 highlight
  /(\*|_)(?=[^\s*_])(.*?[^\s\\])\23(?!\23)/.source                            // 23-24 emphasis
 ].join('|'),'g');
 function inline(text,options,depth=0){
  let out='',at=0,m;const re=new RegExp(INLINE.source,'g');
  while((m=re.exec(text))){
   if(m[0]===''){re.lastIndex++;continue;}
   // `_` inside a word is not emphasis.
   if((m[17]==='__'||m[23]==='_')&&m.index>0&&/[\p{L}\p{N}]/u.test(text[m.index-1])){re.lastIndex=m.index+1;continue;}
   out+=escape(text.slice(at,m.index));at=re.lastIndex;
   if(m[1])out+=span('mh-mark',m[1]);
   else if(m[2])out+=span('mh-code',m[0]);
   else if(m[4]){const picture=m[4]==='![';out+=span('mh-mark',m[4])+span(picture?'mh-alt':'mh-link',m[5])+span('mh-mark',m[6])+span('mh-url',m[7])+span('mh-mark',m[8])+span('mh-meta',m[9]||'');}
   else if(m[10]){
    const colour=options.extensions&&/^\{\s*colou?r=([a-z]+)\s*\}$/i.exec(m[13])?.[1]?.toLowerCase();
    const body=depth<2?inline(m[11],options,depth+1):escape(m[11]);
    out+=span('mh-mark','[')+(colour&&COLOURS.has(colour)?wrap('mh-color-'+colour,body):body)+span('mh-mark',']')+span('mh-meta',m[13]);
   }
   else if(m[14])out+=span('mh-link',m[14]);
   else if(m[15])out+=span('mh-link',m[15]);
   else if(m[16])out+=span('mh-meta',m[16]);
   else{
    const [marker,body,cls]=m[17]?[m[17],m[18],'mh-strong']:m[19]?[m[19],m[20],'mh-strike']:m[21]?[m[21],m[22],options.extensions?'mh-highlight':'']:[m[23],m[24],'mh-em'];
    const inner=depth<2?inline(body,options,depth+1):escape(body);
    out+=span('mh-mark',marker)+(cls?wrap(cls,inner):inner)+span('mh-mark',marker);
   }
  }
  return out+escape(text.slice(at));
 }
 const headingClass=level=>'mh-h'+Math.min(level,3);
 // A paragraph line directly above `=`/`-` underlining is a setext heading.
 function setextLevel(lines,i,state){
  if(state!=='text'||i+1>=lines.length)return 0;
  const line=lines[i],next=SETEXT.exec(lines[i+1]);
  if(!next||!line.trim()||/^ {4}/.test(line)||ATX.test(line)||FENCE.test(line)||QUOTE.test(line)||LIST.test(line)||HR.test(line)||/^\s*\|/.test(line))return 0;
  return next[1][0]==='='?1:2;
 }
 function block(lines,i,state,options){
  const line=lines[i];
  if(state==='front'){const end=/^(---|\.\.\.)[ \t]*$/.test(line);return {html:span('mh-meta',line),state:end?'text':'front'};}
  if(state[0]==='f'){
   const char=state[1],length=Number(state.slice(2)),close=FENCE.exec(line);
   if(close&&close[2][0]===char&&close[2].length>=length&&!close[3].trim())return {html:span('mh-fence',line),state:'text'};
   return {html:span('mh-code-block',line),state};
  }
  if(i===0&&options.frontMatter!==false&&/^---[ \t]*$/.test(line)&&/^[A-Za-z_][\w-]*[ \t]*:/.test(lines[1]||''))return {html:span('mh-meta',line),state:'front'};
  const fence=FENCE.exec(line);
  if(fence&&!(fence[2][0]==='`'&&fence[3].includes('`')))return {html:span('mh-fence',fence[1]+fence[2])+span('mh-info',fence[3]),state:'f'+fence[2][0]+fence[2].length};
  const atx=ATX.exec(line);
  if(atx)return {html:wrap(headingClass(atx[2].length),escape(atx[1])+span('mh-mark',atx[2])+inline(atx[3],options)),state};
  if(i>0&&SETEXT.test(line)&&setextLevel(lines,i-1,state))return {html:wrap(headingClass(line.includes('=')?1:2),span('mh-mark',line)),state};
  const setext=setextLevel(lines,i,state);
  if(setext)return {html:wrap(headingClass(setext),inline(line,options)),state};
  if(HR.test(line))return {html:span('mh-rule',line),state};
  if(options.extensions&&/^\s*\\newpage\s*$/.test(line))return {html:span('mh-meta',line),state};
  const quote=QUOTE.exec(line);
  if(quote){const callout=CALLOUT.exec(quote[2]);return {html:span('mh-quote',quote[1])+(callout?span('mh-callout',callout[1])+inline(callout[2],options):inline(quote[2],options)),state};}
  const item=LIST.exec(line);
  if(item&&(item[3]||!item[5]))return {html:escape(item[1])+span('mh-list',item[2])+escape(item[3])+span('mh-task',item[4]||'')+inline(item[5],options),state};
  if(/^\s*\|/.test(line)){
   if(TABLE_RULE.test(line))return {html:span('mh-mark',line),state};
   return {html:line.split(/(?<!\\)(\|)/).map(part=>part==='|'?span('mh-mark',part):inline(part,options)).join(''),state};
  }
  return {html:inline(line,options),state};
 }
 // HTML for lines [from, to): one <span class="mh-l"> per line (shown as a block, so an edit lays out only its own lines), without
 // the newline. `out`, when given, receives the block state after each line at out[i + 1].
 function renderLines(lines,from,to,state='text',options={},out=null){
  let html='';
  for(let i=from;i<to;i++){
   const result=block(lines,i,state,options);state=result.state;if(out)out[i+1]=state;
   html+='<span class="mh-l">'+result.html+'</span>';
  }
  return {html,state};
 }
 // Block state before each line, and after the last one (length lines.length + 1).
 function states(lines,options={}){
  const out=new Array(lines.length+1);let state='text';out[0]=state;
  for(let i=0;i<lines.length;i++){state=block(lines,i,state,options).state;out[i+1]=state;}
  return out;
 }
 // A model of the drawn text: {text, lines, states}. `create` draws it all; `update` changes it to `text` and returns the lines to
 // replace: remove `remove` drawn lines from `at` and put `html` (one mh-l span per line) there.
 function create(text,options={}){
  const lines=text.split('\n'),all=new Array(lines.length+1);all[0]='text';
  const {html}=renderLines(lines,0,lines.length,'text',options,all);
  return {model:{text,lines,states:all},html};
 }
 // `near` (optional) is where the edit probably is in the new text, the caret: the text outside a window around it is compared as
 // whole strings (native and fast), and only the window character by character. The result is the same without it.
 // `max` (optional): when more than this many characters changed (another note, a paste over everything) it returns null and leaves
 // the model as it was, for a fresh drawing instead of a line-by-line patch of the whole text.
 function update(model,text,options={},near=null,max=Infinity){
  const old=model.text,lines=model.lines,all=model.states,limit=Math.min(old.length,text.length),grown=text.length-old.length;
  let prefix=0,suffix=0;
  if(Number.isInteger(near)){
   const low=Math.max(0,Math.min(near,text.length)-Math.max(0,grown)-256),high=Math.min(text.length,Math.max(near,0)+256);
   if(low<=limit&&high-grown>=low&&high-grown<=old.length&&text.slice(0,low)===old.slice(0,low)&&text.slice(high)===old.slice(high-grown)){prefix=low;suffix=text.length-high;}
  }
  while(prefix<limit&&old.charCodeAt(prefix)===text.charCodeAt(prefix))prefix++;
  suffix=Math.min(suffix,limit-prefix);
  while(suffix<limit-prefix&&old.charCodeAt(old.length-1-suffix)===text.charCodeAt(text.length-1-suffix))suffix++;
  if(Math.max(old.length,text.length)-prefix-suffix>max)return null;
  // The old lines holding the changed span, and one more on each side (setext headings and front matter look at their neighbours).
  let first=0,start=0;while(first<lines.length-1&&start+lines[first].length<prefix){start+=lines[first].length+1;first++;}
  let last=first,end=start+lines[first].length;const oldEnd=old.length-suffix;
  while(last<lines.length-1&&end<oldEnd){last++;end+=1+lines[last].length;}
  if(first>0){first--;start-=lines[first].length+1;}
  if(last<lines.length-1){last++;end+=1+lines[last].length;}
  const replacement=text.slice(start,end+text.length-old.length).split('\n'),removed=last-first+1,after=all[last+1];
  lines.splice(first,removed,...replacement);
  all.splice(first+1,removed,...new Array(replacement.length));
  // The replaced lines, then the lines after them while the block state they start in differs from before (a fence opened or closed).
  const edited=first+replacement.length;let state=all[first],expected=after,html='',extra=0;
  for(let i=first;i<lines.length;i++){
   if(i>=edited&&state===expected)break;
   const result=renderLines(lines,i,i+1,state,options);html+=result.html;if(i>=edited)extra++;
   const previous=all[i+1];state=all[i+1]=result.state;expected=i+1===edited?after:previous;
  }
  model.text=text;
  return {at:first,remove:removed+extra,html};
 }
 return {renderLines,states,create,update,inline:(text,options={})=>inline(text,options),escape};
});
