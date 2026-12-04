(() => {
 const selectionElement=()=>{const node=getSelection()?.anchorNode;return node?.nodeType===1?node:node?.parentElement;};
 function wrapSource(open,close){
  const a=source.selectionStart,b=source.selectionEnd,text=source.value.slice(a,b)||'text';
  source.focus();source.setRangeText(open+text+close,a,b,'select');source.setSelectionRange(a+open.length,a+open.length+text.length);markDirty();
 }
 function codeSpan(){
  restoreCaret();const selection=getSelection();if(!selection.rangeCount)return;
  const range=selection.getRangeAt(0),inside=selectionElement()?.closest('code');
  if(inside&&!inside.closest('pre')){NoteMindHistory.transaction(()=>{const kids=[...inside.childNodes];inside.replaceWith(...kids);});richChanged=true;markDirty();return;}
  if(range.collapsed)return;
  NoteMindHistory.transaction(()=>{const code=document.createElement('code');code.append(range.extractContents());range.insertNode(code);range.selectNodeContents(code);selection.removeAllRanges();selection.addRange(range);});
  richChanged=true;markDirty();
 }
 const webLink=value=>/^https?:\/\//i.test(value||'');
 const anchorOf=node=>(node?.nodeType===1?node:node?.parentElement)?.closest('a[href]');
 const editableAnchor=anchor=>anchor&&rich.contains(anchor)&&webLink(anchor.getAttribute('href'))?anchor:null;
 const markdownLabel=text=>text.replace(/[\\\[\]*_~`<>^=]/g,'\\$&');

 // Inspect the active Markdown line with the same inline parser that renders it. The rule's consumed span
 // distinguishes an actual link from image links, escaped brackets, and examples inside backticks.
 function sourceLink({text,start,end}){
  if(start===null||end===null)return null;
  const offset=text.lastIndexOf('\n',start-1)+1,nextLine=text.indexOf('\n',start);
  if(nextLine>=0&&end>nextLine||window.NoteMindWriting.insideFence(text,offset))return null;
  const line=text.slice(offset,nextLine<0?undefined:nextLine);
  const md=NoteMindDocument.md,parser=Object.create(md),matches=[];
  parser.inline=Object.create(md.inline);
  parser.inline.ruler={getRules:chain=>md.inline.ruler.getRules(chain).map(rule=>(state,silent)=>{
   const from=state.pos,count=state.tokens.length,ok=rule(state,silent);
   if(!ok||silent||state.pos<=from||!['[','<'].includes(line[from]))return ok;
   const href=state.tokens.slice(count).find(token=>token.type==='link_open')?.attrGet('href');
   if(!webLink(href)||start<offset+from||end>offset+state.pos)return ok;
   if(line[from]==='<'){
    matches.push({href,start:offset+from,end:offset+state.pos,label:line.slice(from+1,state.pos-1),title:''});
   }else if(line[from]==='['){
    const bracket=md.helpers.parseLinkLabel(state,from,true);
    if(bracket<0||line[bracket+1]!=='(')return ok;
    const to=state.pos-1,begin=bracket+2+(line.slice(bracket+2).match(/^\s*/)?.[0].length||0);
    const destination=md.helpers.parseLinkDestination(line,begin,to);
    if(destination.ok)matches.push({href,start:offset+from,end:offset+state.pos,label:line.slice(from+1,bracket),title:line.slice(destination.pos,to)});
   }
   return ok;
  })};
  parser.parseInline(line,{});
  return matches[0]||null;
 }

 function linkTarget(event){
  const captured=window.NoteMindNotes.captureInsertion(),range=captured.range;
  if(!visual)return {...captured,visual,link:sourceLink(captured)};
  const clicked=editableAnchor(anchorOf(event?.target)),first=editableAnchor(anchorOf(range?.startContainer));
  const anchor=clicked||((!event||event.target===rich)&&first&&first.contains(range.endContainer)?first:null);
  return {...captured,visual,link:anchor?{anchor,href:anchor.getAttribute('href')}:null};
 }

 function validateTarget(target){
  if(target.tab!==activeTab||target.visual!==visual||currentText()!==target.text||
     target.link?.anchor&&!rich.contains(target.link.anchor))throw Error('The selected passage changed. Open the link options again.');
 }

 function applyLink(target,href,label){
  const notes=window.NoteMindNotes,existing=target.link;
  if(!visual){
   const selected=target.text.slice(target.start,target.end);
   const labelText=existing?.label??(selected||markdownLabel(label));
   const point=existing?{...target,start:existing.start,end:existing.end}:target;
   source.focus({preventScroll:true});
   const replacement=href?'['+labelText+'](<'+href+'>'+(existing?.title||'')+')':labelText.replace(/^(https?):\/\//i,'$1\\://');
   notes.insertTextFor(point,replacement);
   return;
  }
  const anchor=existing?.anchor,range=target.range?.cloneRange();
  rich.focus({preventScroll:true});
  const selection=getSelection();
  if(range&&rich.contains(range.startContainer)){
   selection.removeAllRanges();selection.addRange(range);
  }else restoreCaret();
  NoteMindHistory.transaction(()=>{
   if(anchor){
    if(href)anchor.setAttribute('href',href);
    else{
     const parent=anchor.parentNode,children=[...anchor.childNodes],at=[...parent.childNodes].indexOf(anchor);
     const point=(node,offset)=>node===anchor?[parent,at+offset]:[node,offset];
     const inside=range&&anchor.contains(range.startContainer)&&anchor.contains(range.endContainer);
     const start=inside?point(range.startContainer,range.startOffset):[parent,at+children.length];
     const end=inside?point(range.endContainer,range.endOffset):start;
     anchor.replaceWith(...children);
     selection.setBaseAndExtent(...start,...end);
    }
   }else if(!selection.isCollapsed){
    document.execCommand('createLink',false,href);
   }else{
    const link=document.createElement('a');link.href=href;link.textContent=label;
    const caret=selection.getRangeAt(0);caret.insertNode(link);caret.setStartAfter(link);caret.collapse(true);
    selection.removeAllRanges();selection.addRange(caret);
   }
   richChanged=true;markDirty();
  });
 }

 function linkDialog(target=linkTarget()){
  const existing=target.link;
  const selected=target.visual?target.range&&!target.range.collapsed:target.start!==target.end;
  const body=document.createElement('div');body.className='reference-form';
  const field=(label,attribute,type)=>{
   const wrap=document.createElement('label'),input=document.createElement('input');
   wrap.className='reference-field';wrap.append(label,input);input.type=type;input.setAttribute(attribute,'');body.append(wrap);return input;
  };
  const url=field('Web address','data-link-url','url');url.placeholder='https://example.com';url.value=existing?.href||'';
  const labelInput=existing||selected?null:field('Link text (optional)','data-link-text','text');
  const d=window.NoteMindNotes.dialog(existing?'Edit Link':'Add Link',body,[{label:existing?'Save Link':'Add Link',run:()=>{
   const href=window.NoteMindReferences.webAddress(url.value);
   validateTarget(target);
   d.close();
   applyLink(target,href,labelInput?.value.trim()||url.value.trim());
  }}]);
  url.focus();url.select();
 }

 function linkItems(event){
  const target=linkTarget(event);
  const item={label:target.link?'Edit Link…':'Link…',icon:'link',run:()=>linkDialog(target)};
  return target.link?[item,{label:'Remove Link',run:()=>{validateTarget(target);applyLink(target,null,'');}}]:[item];
 }
 const block=style=>()=>window.NoteMindStyles.apply(style);
 const commands={
  fmtBold:()=>formatText('bold'),
  fmtItalic:()=>formatText('italic'),
  fmtUnderline:()=>visual?formatText('underline'):wrapSource('<u>','</u>'),
  fmtStrike:()=>visual?formatText('strikeThrough'):wrapSource('~~','~~'),
  fmtCode:()=>visual?codeSpan():wrapSource('`','`'),
  fmtHighlight:()=>window.NoteMindWriting.format('highlight'),fmtLink:()=>linkDialog(),
  fmtBody:block('p'),fmtQuote:block('blockquote'),fmtCodeBlock:block('pre'),fmtList:block('ul'),
  fmtIndent:()=>window.NoteMindWriting.format('indent'),
  fmtOutdent:()=>window.NoteMindWriting.format('outdent')
 };
 for(let n=1;n<=6;n++)commands['fmtHeading'+n]=block('h'+n);
 window.addEventListener('notemind-command',e=>{const run=commands[e.detail];if(run)run();});
 const toolbar=$('toolbar'),after=toolbar.querySelector('[data-command=italic]');
 let anchor=after;
 for(const [id,label,title,html] of [['fmtUnderline','U','Underline','<u>U</u>'],['fmtStrike','S','Strikethrough','<s>S</s>'],['fmtCode','</>','Inline code','<code>&lt;/&gt;</code>']]){
  const button=document.createElement('button');button.innerHTML=html;button.title=title;button.dataset.format=id;button.onclick=()=>commands[id]();
  anchor.after(button);anchor=button;
 }
 window.NoteMindFormat={commands,linkItems};
})();
