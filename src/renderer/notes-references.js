(() => {
 const N=window.NoteMindNotes;
 const escapeLiteral=text=>{let value=String(text).replace(/\\/g,'\\\\');for(const character of ['*','_','=','[',']','~',String.fromCharCode(96)])value=value.split(character).join('\\'+character);return value;};
 const escapeFootnote=text=>String(text).replace(/\\/g,'\\\\').replace(/\]/g,'\\]');
 function webAddress(value){
  let url;
  try{url=new URL(value.trim());}catch{throw Error('Enter a valid web link.');}
  if(!['https:','http:'].includes(url.protocol))throw Error('Use an HTTPS or HTTP web address.');
  return url.href;
 }
 const encode=text=>encodeURIComponent(String(text));
 const decode=value=>{try{return decodeURIComponent(value||'');}catch{return value||'';}};
 function refreshFootnotes(){if(!visual)return;const refs=[...rich.querySelectorAll('sup[data-notemind-footnote]')];let section=rich.querySelector('.notemind-footnotes');if(!refs.length){section?.remove();return;}if(!section){section=document.createElement('section');section.className='notemind-footnotes';section.setAttribute('role','doc-endnotes');section.setAttribute('aria-label','Footnotes');section.setAttribute('contenteditable','false');rich.append(section);}const heading=document.createElement('h2');heading.textContent='Footnotes';const list=document.createElement('ol');refs.forEach((reference,index)=>{const number=index+1,id=String(number),content=decode(reference.getAttribute('data-notemind-footnote'));reference.id='notemind-footnote-ref-'+id;reference.setAttribute('data-notemind-footnote-index',id);let link=reference.querySelector('a');if(!link){link=document.createElement('a');reference.append(link);}link.href='#notemind-footnote-'+id;link.setAttribute('role','doc-noteref');link.setAttribute('aria-label','Footnote '+id);link.textContent=id;const item=document.createElement('li');item.id='notemind-footnote-'+id;item.setAttribute('data-notemind-footnote-index',id);item.setAttribute('role','doc-endnote');item.innerHTML=NoteMindDocument.md.renderInline(content,{notemindFootnoteDepth:true,notemindFootnotes:[]});const back=document.createElement('a');back.className='notemind-footnote-backref';back.href='#notemind-footnote-ref-'+id;back.setAttribute('role','doc-backlink');back.setAttribute('aria-label','Back to footnote reference');back.textContent='↩';item.append(' ',back);list.append(item);});section.replaceChildren(heading,list);}
 function insert(target,text,{inline=true}={}){if(!target?.tab)throw Error('The original Notepad is no longer open.');const result=N.insertMarkdownFor(target,text,{inline});if(target.tab===activeTab){refreshFootnotes();if(visual){richChanged=true;doc.text=NoteMindDocument.toMarkdown(rich.innerHTML);target.text=doc.text;}}return result;}
 function afterSelection(target){const point={...target,start:target.end,end:target.end,range:target.range?.cloneRange()||null};if(point.range){point.range=window.NoteMindWriting?.tight(point.range)||point.range;point.range.collapse(false);}return point;}
 function field(label,control,hint=''){const wrap=document.createElement('label');wrap.className='reference-field';const name=document.createElement('span');name.textContent=label;wrap.append(name,control);if(hint){const small=document.createElement('small');small.textContent=hint;wrap.append(small);}return wrap;}
 function textArea(label,placeholder,rows=3,hint=''){const area=document.createElement('textarea');area.rows=rows;area.placeholder=placeholder;area.setAttribute('aria-label',label);return{area,wrap:field(label,area,hint)};}
 function input(label,placeholder,type='text',hint=''){const control=document.createElement('input');control.type=type;control.placeholder=placeholder;control.setAttribute('aria-label',label);return{control,wrap:field(label,control,hint)};}
 function footnoteDialog(target,{title='Insert Footnote',initial='',annotation=false}={}){const body=document.createElement('div');body.className='reference-form';const note=textArea(annotation?'Annotation':'Footnote text',annotation?'Why is this passage important?':'Add a note that appears at the end of the Notepad.',4,annotation?'The selected passage stays highlighted in place. The note appears in the footnotes below.':'This note is numbered and linked to its place in the text.');note.area.value=initial;body.append(note.wrap);const d=N.dialog(title,body,[{label:annotation?'Add Annotation':'Insert Footnote',run:()=>{const content=note.area.value.trim();if(!content)throw Error('Enter the note text first.');d.close();insert(target,'^['+(annotation?'Annotation: ':'')+escapeFootnote(content)+']');}}]);note.area.focus();return d;}
 function footnote(){const target=N.captureInsertion();footnoteDialog(afterSelection(target));}
 function citation(){const target=N.captureInsertion(),body=document.createElement('div');body.className='reference-form';const cite=textArea('In-text citation','(Smith, 2024)',2,'Enter the citation as it should appear in your text.');const url=input('Source link (optional)','https://doi.org/…','url');const full=textArea('Full source (optional)','Smith, J. (2024). Title. Publisher or URL.',3,'When provided, the full source is added as a numbered footnote.');body.append(cite.wrap,url.wrap,full.wrap);const d=N.dialog('Insert Citation',body,[{label:'Insert Citation',run:()=>{const label=cite.area.value.trim();if(!label)throw Error('Enter the in-text citation first.');const address=url.control.value.trim();let linked=escapeLiteral(label);if(address)linked='['+linked+'](<'+webAddress(address)+'>)';const source=full.area.value.trim();d.close();insert(target,linked+(source?' ^['+escapeFootnote(source)+']':''));}}]);cite.area.focus();return d;}
 function selectedText(target){if(target?.range){const fragment=target.range.cloneContents(),container=document.createElement('div');container.append(fragment);return NoteMindDocument.toMarkdown(container.innerHTML).trim();}if(Number.isInteger(target?.start)&&Number.isInteger(target?.end))return String(target.text||'').slice(target.start,target.end).trim();return '';}
 function hasTextSelection(){if(!visual){const start=source.selectionStart,end=source.selectionEnd;return end>start&&!/[\r\n]/.test(source.value.slice(start,end));}const selection=getSelection();if(!selection?.rangeCount||selection.isCollapsed||!rich.contains(selection.anchorNode)||!rich.contains(selection.focusNode))return false;const fragment=document.createElement('div');fragment.append(selection.getRangeAt(0).cloneContents());const selected=NoteMindDocument.toMarkdown(fragment.innerHTML).trim();return !!selected&&!/[\r\n]/.test(selected);}
 function annotationSelection(target,selected){const point={...target};let append=false;if(!visual&&Number.isInteger(point.start)&&Number.isInteger(point.end)&&point.start>=2&&point.end+2<=String(point.text||'').length&&point.text.slice(point.start-2,point.start)==='=='&&point.text.slice(point.end,point.end+2)==='=='){selected=point.text.slice(point.start-2,point.end+2);point.start-=2;point.end+=2;}else if(visual&&point.range){const range=point.range.cloneRange(),node=range.startContainer.nodeType===1?range.startContainer.childNodes[range.startOffset]||range.startContainer:range.startContainer,mark=(node.nodeType===1?node:node.parentElement)?.closest?.('mark');if(mark&&mark.contains(range.startContainer)&&mark.contains(range.endContainer)&&range.toString()===mark.textContent){range.setStartAfter(mark);range.collapse(true);point.range=range;selected=NoteMindDocument.toMarkdown(mark.outerHTML).trim();append=true;}}return{target:point,selected,append};}
 function annotate(){const captured=N.captureInsertion();if(visual&&captured.range)captured.range=window.NoteMindWriting?.tight(captured.range)||captured.range;const selected=selectedText(captured);if(!selected)throw Error('Select the passage to annotate first.');if(/[\r\n]/.test(selected))throw Error('Select one passage at a time.');const {target,selected:passage,append}=annotationSelection(captured,selected),body=document.createElement('div');body.className='reference-form';const note=textArea('Annotation','Why is this passage important?',4,'The passage will be highlighted inline and its note will appear at the end.');body.append(note.wrap);const d=N.dialog('Annotate Selection',body,[{label:'Add Annotation',run:()=>{const content=note.area.value.trim();if(!content)throw Error('Enter the annotation first.');const highlighted=passage.includes('==')?passage:'=='+passage+'==',W=window.NoteMindWriting;d.close();
  // In the page the passage is highlighted where it is, so a link or bold text in it stays whole, and only the note is put in.
  if(visual&&!append&&W&&target.tab===activeTab&&target.range&&rich.contains(target.range.commonAncestorContainer)&&currentText()===target.text){NoteMindHistory.transaction(()=>{rich.focus({preventScroll:true});const live=getSelection();live.removeAllRanges();live.addRange(target.range);W.toggleMark('mark',true);const range=live.getRangeAt(0).cloneRange();range.collapse(false);insert({...target,text:currentText(),range},' ^[Annotation: '+escapeFootnote(content)+']');});return;}
  insert(target,append?' ^[Annotation: '+escapeFootnote(content)+']':highlighted+' ^[Annotation: '+escapeFootnote(content)+']');}}]);note.area.focus();return d;}
 function editFootnote(reference){if(!reference||!rich.contains(reference))return;const area=textArea('Footnote text','Add a note that appears at the end of the Notepad.',4);area.area.value=decode(reference.getAttribute('data-notemind-footnote'));const body=document.createElement('div');body.className='reference-form';body.append(area.wrap);const d=N.dialog('Edit Footnote',body,[{label:'Save Footnote',run:()=>{const content=area.area.value.trim();if(!content)throw Error('Footnote text cannot be empty.');reference.setAttribute('data-notemind-footnote',encode(content));refreshFootnotes();richChanged=true;markDirty();window.NoteMindWriting?.decorate();d.close();}}]);area.area.focus();return d;}
 function callout(kind){const allowed=new Set(['NOTE','TIP','IMPORTANT','WARNING','CAUTION']);kind=String(kind).toUpperCase();if(!allowed.has(kind))throw Error('Choose a supported callout type.');if(visual)return calloutInPage(kind);const target=N.captureInsertion(),selected=selectedText(target),quoted=selected?selected.split('\n').map(line=>line?'> '+line:'>').join('\n'):'> ';return insert(target,'\n\n> [!'+kind+']\n'+quoted+'\n\n',{inline:false});}
 // In the page a callout is made from the blocks themselves, so they keep their formatting and nothing is typed into the text. With a
 // selection the selected blocks become the callout; without one an empty callout opens below the block the caret is in.
 function calloutInPage(kind){
  const W=window.NoteMindWriting,range=N.captureInsertion().range,ELIGIBLE='p,h1,h2,h3,h4,h5,h6,ul,ol,pre,blockquote,table,.notepad-table-scroll';
  const make=()=>{const box=document.createElement('blockquote');name(box);return box;},name=box=>{box.className='note-callout note-callout-'+kind.toLowerCase();box.dataset.callout=kind;};
  const top=n=>{while(n&&n.parentNode!==rich)n=n.parentNode;return n;},region=(from,to)=>{if(from.dataset.mdBlock!==undefined)to.dataset.mdBlock=from.dataset.mdBlock;};
  NoteMindHistory.transaction(()=>{
   if(range&&rich.contains(range.startContainer))NoteMindInputRules.looseLine(rich,{node:range.startContainer,offset:0});
   const chosen=W.tight(range),picked=chosen&&!chosen.collapsed?W.parts(chosen):[],tops=[...new Set(picked.map(p=>top(p.n)))],keep=chosen&&[chosen.startContainer,chosen.startOffset,chosen.endContainer,chosen.endOffset];
   const choose=(...ends)=>{rich.focus({preventScroll:true});getSelection().setBaseAndExtent(...ends);};let made=[];
   if(tops.length===1&&tops[0].matches?.('blockquote')){made=tops;name(tops[0]);}
   else if(tops.length&&!(tops.length===1&&tops[0].matches?.('table,.notepad-table-scroll'))){
    // Only the selected items of a list go in; the items before and after them stay lists of their own.
    const covered=li=>picked.some(p=>li.contains(p.n));
    for(const list of new Set([tops[0],tops.at(-1)]))if(list.matches?.('ul,ol')){
     const items=[...list.children].filter(n=>n.nodeName==='LI'),from=items.findIndex(covered),to=items.findLastIndex(covered),first=Number(list.getAttribute('start')||1),part=(some,at)=>{const other=list.cloneNode(false);if(list.nodeName==='OL'){if(at===1)other.removeAttribute('start');else other.setAttribute('start',at);}other.append(...some);return other;};
     if(to<items.length-1){const rest=part(items.slice(to+1),first+to+1);rest.removeAttribute('data-md-block');list.after(rest);}
     if(from>0){list.before(part(items.slice(0,from),first));list.removeAttribute('start');list.removeAttribute('data-md-block');}
    }
    // A drawing, a page break or the front matter between the blocks stays where it is and ends the callout.
    let box=null;for(let n=tops[0],end=tops.at(-1).nextSibling;n&&n!==end;){const next=n.nextSibling;
     if(n.nodeType===1&&n.matches(ELIGIBLE)&&!n.matches('[data-md-front]')){if(!box){box=make();region(n,box);n.before(box);made.push(box);}box.append(n);}
     else if(n.nodeType===1&&!n.matches('[data-editor-control]'))box=null;
     n=next;}
    for(const fold of made.flatMap(box=>[...box.querySelectorAll('[data-editor-control=fold]')]))fold.remove();
   }
   if(made.length){W.labels();choose(...keep);}
   else{
    const box=make(),line=document.createElement('p');line.append(document.createElement('br'));box.append(line);
    const at=range&&rich.contains(range.endContainer)?range.endContainer===rich?rich.childNodes[range.endOffset]:top(range.endContainer):null,foot=rich.querySelector(':scope > .notemind-footnotes');
    if(at&&range.endContainer===rich)at.before(box);
    else if(at?.nodeName==='P'&&!at.matches('[data-md-front]')&&!at.textContent.replace(/[\s\u200b]/g,'')&&!at.querySelector('img,sup,input,[contenteditable=false]')){region(at,box);at.replaceWith(box);}
    else if(at)at.after(box);
    else if(foot)foot.before(box);
    else rich.append(box);
    W.labels();choose(line,1,line,1);
   }
   richChanged=true;markDirty();W.decorate();
  });
 }
 window.NoteMindReferences={citation,footnote,annotate,hasTextSelection,editFootnote,callout,refreshFootnotes,webAddress};
})();
