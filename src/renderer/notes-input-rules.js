// Markdown typing shortcuts and ways out of blocks for the rich editor, as plain DOM transformations so they can be tested without a
// browser. A caret is {node, offset}; each function returns the new caret (or null when nothing applied) and never touches the
// selection, history or dirty state: notes-typing.js does that around them.
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.NoteMindInputRules=factory();})(typeof self!=='undefined'?self:this,function(){
 const ZWSP='​',BLOCKS='P,LI,H1,H2,H3,H4,H5,H6,BLOCKQUOTE,PRE,TD,TH,UL,OL,TABLE,DIV';
 const plain=text=>text.replace(/[ ]/g,' ').split(ZWSP).join('');
 // A callout's label ("Note") is drawn, not written, so it counts as a control: it is never text before the caret.
 const isLabel=node=>node.nodeType===1&&node.classList.contains('notemind-callout-label');
 const isControl=node=>node.nodeType===1&&(node.hasAttribute('data-editor-control')||isLabel(node));
 const within=(root,node)=>!!node&&(node===root||root.contains(node));
 const elementOf=node=>node&&node.nodeType===1?node:node&&node.parentNode;
 const closest=(root,node,names)=>{for(let n=elementOf(node);n&&n!==root;n=n.parentNode)if(n.nodeType===1&&names.split(',').includes(n.nodeName))return n;return null;};
 const newParagraph=doc=>{const p=doc.createElement('p');p.appendChild(doc.createElement('br'));return p;};
 const startOf=node=>({node,offset:0});
 // Text of `block` before the caret, ignoring editor controls and, for a list item, its nested lists.
 function textBefore(block,caret){
  let out='',done=false;
  const visit=node=>{
   if(done)return;
   if(node===caret.node&&node.nodeType===3){out+=node.data.slice(0,caret.offset);done=true;return;}
   if(node.nodeType===3){out+=node.data;return;}
   if(node.nodeType!==1||isControl(node)||(node!==block&&block.nodeName==='LI'&&/^(UL|OL)$/.test(node.nodeName)))return;
   const kids=node.childNodes;
   for(let i=0;i<kids.length&&!done;i++){
    if(node===caret.node&&i===caret.offset){done=true;return;}
    visit(kids[i]);
   }
   if(node===caret.node&&caret.offset>=kids.length)done=true;
  };
  visit(block);return out;
 }
 const hasContentAfterMarker=(block,length)=>{void block;void length;return true;};
 // Remove the first `length` characters of visible text from a block (the typed marker).
 function stripLeading(block,length){
  const walker=[];const collect=node=>{if(node.nodeType===3)walker.push(node);else if(node.nodeType===1&&!isControl(node)&&!(block.nodeName==='LI'&&node!==block&&/^(UL|OL)$/.test(node.nodeName)))for(const child of Array.from(node.childNodes))collect(child);};
  collect(block);let left=length;
  for(const text of walker){if(left<=0)break;const take=Math.min(left,text.data.length);text.data=text.data.slice(take);left-=take;if(!text.data.length&&text.parentNode)text.parentNode.removeChild(text);}
 }
 function moveContent(from,to){while(from.firstChild){if(from.nodeName==='LI'&&/^(UL|OL)$/.test(from.firstChild.nodeName)&&from!==to)break;to.appendChild(from.firstChild);}}
 const fill=el=>{if(!Array.from(el.childNodes).some(n=>!isControl(n)&&!(n.nodeType===3&&!n.data)))el.appendChild(el.ownerDocument.createElement('br'));};
 const caretStart=el=>{const first=Array.from(el.childNodes).find(n=>!isControl(n)&&n.nodeName!=='INPUT'&&!(n.nodeType===3&&/^[  ]$/.test(n.data)&&el.classList&&el.classList.contains('task-item')));return first?(first.nodeType===3?{node:first,offset:el.classList&&el.classList.contains('task-item')&&/^[ \u00a0]/.test(first.data)?1:0}:{node:el,offset:Array.from(el.childNodes).indexOf(first)}):{node:el,offset:el.childNodes.length};};
 function taskItem(doc,li,checked){
  const input=doc.createElement('input');input.setAttribute('type','checkbox');input.setAttribute('aria-label','Complete task');input.setAttribute('contenteditable','false');if(checked)input.setAttribute('checked','');
  li.insertBefore(doc.createTextNode(' '),li.firstChild);li.insertBefore(input,li.firstChild);li.classList.add('task-item');
 }
 const BLOCK_RULES=[
  [/^(?:[-*+]) $/,'ul'],[/^(\d{1,9})[.)] $/,'ol'],[/^(?:[-*+] )?\[([ xX])\] $/,'task'],[/^(#{1,6}) $/,'h'],[/^> $/,'quote'],[/^```$/,'fence']
 ];
 // Code holds only characters, so a line becomes a code block only when nothing but the typed marker is in it: no text, picture or attachment.
 function onlyMarker(block,marker){
  let text='',object=false;
  const visit=node=>{
   if(node.nodeType===3)text+=node.data;
   if(node.nodeType!==1||isControl(node))return;
   if(/^(IMG|INPUT|CANVAS|SVG)$/i.test(node.nodeName)||node.getAttribute('contenteditable')==='false')object=true;
   for(const child of Array.from(node.childNodes))visit(child);
  };
  visit(block);return !object&&plain(text).trim()===marker.trim();
 }
 // A marker typed at the start of a plain paragraph (or a task marker at the start of a list item) becomes its block.
 function blockRule(rootEl,caret){
  const node=caret&&caret.node;if(!within(rootEl,node)||closest(rootEl,node,'PRE,TD,TH,H1,H2,H3,H4,H5,H6')||closest(rootEl,node,'CODE'))return null;
  const block=closest(rootEl,node,'P,LI');if(!block||(block.nodeName==='LI'&&block.classList.contains('task-item')))return null;
  if(block.nodeName==='P'&&block.parentNode&&block.parentNode.nodeName==='LI')return null;
  const typed=plain(textBefore(block,caret).replace(/ /g,' '));
  for(const [pattern,kind] of BLOCK_RULES){
   const match=pattern.exec(typed);if(!match)continue;
   if(block.nodeName==='LI'&&kind!=='task')continue;
   if(block.nodeName==='LI'&&!/^\[/.test(typed))continue;
   if(kind==='fence'&&!onlyMarker(block,typed))continue;
   const doc=block.ownerDocument;
   stripLeading(block,textBefore(block,caret).length);
   // The first line of a callout holds its label, which stays behind in a paragraph of its own.
   const label=Array.from(block.childNodes).find(isLabel);if(label){const line=doc.createElement('p');line.appendChild(label);block.parentNode.insertBefore(line,block);}
   if(block.nodeName==='LI'){taskItem(doc,block,/[xX]/.test(match[1]));return {node:block,offset:block.childNodes.length>2?2:block.childNodes.length};}
   let made;
   if(kind==='ul'||kind==='ol'||kind==='task'){
    const list=doc.createElement(kind==='ol'?'ol':'ul'),li=doc.createElement('li');
    if(kind==='ol'&&Number(match[1])!==1)list.setAttribute('start',String(Number(match[1])));
    moveContent(block,li);list.appendChild(li);block.parentNode.replaceChild(list,block);
    if(kind==='task'){fill(li);taskItem(doc,li,/[xX]/.test(match[1]));return {node:li,offset:2};}
    fill(li);return caretStart(li);
   }
   if(kind==='h'){made=doc.createElement('h'+match[1].length);moveContent(block,made);fill(made);block.parentNode.replaceChild(made,block);return caretStart(made);}
   if(kind==='quote'){made=doc.createElement('blockquote');const p=doc.createElement('p');moveContent(block,p);fill(p);made.appendChild(p);block.parentNode.replaceChild(made,block);return caretStart(p);}
   if(kind==='fence')return fence(block,'');
  }
  return null;
 }
 // ``` (and a language) in a plain paragraph becomes a code block; the language stays as the fence's info string.
 function fence(block,info){
  const doc=block.ownerDocument,pre=doc.createElement('pre'),code=doc.createElement('code');
  if(info)code.setAttribute('class','language-'+info);code.appendChild(doc.createElement('br'));pre.appendChild(code);block.parentNode.replaceChild(pre,block);
  return {node:code,offset:0};
 }
 // Enter after ```lang makes a code block; Enter after --- / *** / ___ makes a rule and a new paragraph below it.
 function enterRule(rootEl,caret){
  const node=caret&&caret.node;if(!within(rootEl,node))return null;
  const block=closest(rootEl,node,'P');if(!block||closest(rootEl,node,'PRE,TD,TH,LI,BLOCKQUOTE,H1,H2,H3,H4,H5,H6'))return null;
  const before=plain(textBefore(block,caret)),whole=plain(Array.from(block.childNodes).filter(n=>!isControl(n)).map(n=>n.textContent).join(''));
  if(before!==whole||!onlyMarker(block,whole))return null;
  const code=/^```([^\s`]*)\s*$/.exec(whole);if(code)return fence(block,code[1]);
  if(/^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(whole)){const doc=block.ownerDocument,hr=doc.createElement('hr'),p=newParagraph(doc);block.parentNode.replaceChild(hr,block);hr.parentNode.insertBefore(p,hr.nextSibling);return startOf(p);}
  return null;
 }
 const INLINE=[
  [/`([^`]+)`$/,'code',1],
  [/(?:^|[^*\\])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/,'strong',2],
  [/(?:^|[^\w_\\])__([^_\s](?:[^_]*[^_\s])?)__$/,'strong',2],
  [/(?:^|[^*\\])\*([^*\s](?:[^*]*[^*\s])?)\*$/,'em',1],
  [/(?:^|[^\w_\\])_([^_\s](?:[^_]*[^_\s])?)_$/,'em',1],
  [/~~([^~\s](?:[^~]*[^~\s])?)~~$/,'del',2],
  // Not inside code written without spaces: the == of a==b or f(x)=="y" opens nothing.
  [/(?:^|[^\w=\\)\]}"'])==([^=\s](?:[^=]*[^=\s])?)==$/,'mark',2]
 ];
 // The closing marker was just typed: wrap what it closes. `markdown` is Markdown mode, where only standard constructs apply.
 function inlineRule(rootEl,caret,{markdown=false}={}){
  const node=caret&&caret.node;if(!node||node.nodeType!==3||!within(rootEl,node)||closest(rootEl,node,'CODE,PRE'))return null;
  const upto=node.data.slice(0,caret.offset);
  for(const [pattern,tag,width] of INLINE){
   if(markdown&&tag==='mark')continue;
   const match=pattern.exec(upto);if(!match)continue;
   const inner=match[1],start=upto.length-inner.length-2*width;
   if(start<0||inner.trim()!==inner)continue;
   if(tag==='em'&&/^\*\*|\*\*$/.test(upto.slice(start,start+2)+'')&&width===1&&upto[start+1]==='*')continue;
   const doc=node.ownerDocument,element=doc.createElement(tag),text=doc.createTextNode(inner),rest=node.data.slice(caret.offset);
   element.appendChild(text);
   const head=node.data.slice(0,start),parent=node.parentNode;
   node.data=head;
   // The browser would go on typing inside the element, so the caret stands after a control that is never saved. notes-typing.js
   // takes it away once the caret has moved on.
   const hold=doc.createElement('span');hold.setAttribute('data-editor-control','caret');hold.setAttribute('contenteditable','false');hold.appendChild(doc.createTextNode(ZWSP));
   parent.insertBefore(element,node.nextSibling);parent.insertBefore(hold,element.nextSibling);
   if(!head.length)parent.removeChild(node);
   if(rest){const after=doc.createTextNode(rest);parent.insertBefore(after,hold.nextSibling);return {node:after,offset:0};}
   return {node:parent,offset:Array.from(parent.childNodes).indexOf(hold)+1};
  }
  return null;
 }
 // ---------- lists, quotes and headings: ways back to a plain paragraph ----------
 const itemEmpty=li=>Array.from(li.childNodes).every(n=>isControl(n)||n.nodeName==='INPUT'||(n.nodeType===3&&!plain(n.data).trim())||n.nodeName==='BR');
 function outdent(li){
  const list=li.parentNode,outer=list&&list.parentNode;if(!outer||outer.nodeName!=='LI')return null;
  const after=[];for(let n=li.nextSibling;n;n=n.nextSibling)if(n.nodeName==='LI')after.push(n);
  if(after.length){let sub=Array.from(li.childNodes).find(n=>/^(UL|OL)$/.test(n.nodeName));if(!sub){sub=li.ownerDocument.createElement(list.nodeName.toLowerCase());li.appendChild(sub);}for(const item of after)sub.appendChild(item);}
  outer.parentNode.insertBefore(li,outer.nextSibling);if(!list.children.length)list.parentNode.removeChild(list);
  return caretStart(li);
 }
 // A list item becomes a plain paragraph, splitting the list around it.
 function itemToParagraph(li){
  const list=li.parentNode,doc=li.ownerDocument,p=doc.createElement('p');
  for(const input of Array.from(li.querySelectorAll(':scope > input[type=checkbox]')))input.parentNode.removeChild(input);
  li.classList.remove('task-item');
  const first=li.firstChild;if(first&&first.nodeType===3&&first.data.startsWith(' '))first.data=first.data.slice(1);
  // Everything from the first nested list on: a list drawn from saved text has line breaks around it.
  const kids=Array.from(li.childNodes),sub=kids.findIndex(n=>/^(UL|OL)$/.test(n.nodeName)),nested=sub<0?[]:kids.slice(sub).map(n=>li.removeChild(n));
  moveContent(li,p);fill(p);
  const after=[];for(let n=li.nextSibling;n;n=n.nextSibling)after.push(n);
  let tail=null;if(after.length||nested.length){tail=doc.createElement(list.nodeName.toLowerCase());for(const item of after)tail.appendChild(item);if(nested.length){const holder=doc.createElement('li');for(const n of nested)holder.appendChild(n);tail.insertBefore(holder,tail.firstChild);}}
  list.removeChild(li);
  const before=list.children.length>0;
  list.parentNode.insertBefore(p,before?list.nextSibling:list);
  if(tail)list.parentNode.insertBefore(tail,p.nextSibling);
  if(!before)list.parentNode.removeChild(list);
  return caretStart(p);
 }
 function enterOnEmptyItem(rootEl,caret){
  const li=closest(rootEl,caret&&caret.node,'LI');if(!li||!itemEmpty(li)||Array.from(li.childNodes).some(n=>/^(UL|OL)$/.test(n.nodeName)))return null;
  return outdent(li)||itemToParagraph(li);
 }
 // No text stands before the caret in `block`, and nothing else that Backspace is for: the line break Return made below a picture or drawing, and in
 // a callout a picture right before the caret.
 function atStart(block,caret){
  if(plain(textBefore(block,caret)).trim())return false;
  const {node,offset}=caret,kids=Array.from(node.childNodes),before=n=>node.contains(n)?n!==node&&kids.findIndex(k=>k.contains(n))<offset:(node.compareDocumentPosition(n)&10)===2;
  const written=Array.from(block.querySelectorAll('img,.missing-image,br')).filter(before),last=written[written.length-1];if(!last)return true;
  if(last.nodeName==='BR')return written.every(n=>n.nodeName==='BR');
  return last.nodeName!=='IMG'||!!last.closest('.graphics-pane')||!Array.from(block.childNodes).some(isLabel);
 }
 // Backspace with the caret at the very start of a list item, quote or heading.
 function backspaceAtStart(rootEl,caret){
  const node=caret&&caret.node;if(!within(rootEl,node)||closest(rootEl,node,'PRE,TD,TH'))return null;
  const doc=rootEl.ownerDocument;
  const li=closest(rootEl,node,'LI');
  if(li){const lead=plain(textBefore(li,caret));if(lead.trim())return null;if(li.classList.contains('task-item')&&!Array.from(li.childNodes).some(n=>n.nodeName==='INPUT'))return null;return outdent(li)||itemToParagraph(li);}
  const heading=closest(rootEl,node,'H1,H2,H3,H4,H5,H6');
  if(heading){if(!atStart(heading,caret))return null;const p=doc.createElement('p');moveContent(heading,p);for(const c of Array.from(p.querySelectorAll('[data-editor-control]')))c.parentNode.removeChild(c);fill(p);heading.parentNode.replaceChild(p,heading);return caretStart(p);}
  const quote=closest(rootEl,node,'BLOCKQUOTE');
  if(quote){
   const first=Array.from(quote.childNodes).find(n=>!isControl(n)&&!(n.nodeType===3&&!n.data.trim()));
   const inner=closest(quote,node,'P');
   if(inner&&first===inner){if(!atStart(inner,caret))return null;const label=Array.from(inner.childNodes).find(isLabel);if(label)return leaveCallout(quote,inner,label);quote.parentNode.insertBefore(inner,quote);if(!Array.from(quote.childNodes).some(n=>!isControl(n)&&!(n.nodeType===3&&!n.data.trim())))quote.parentNode.removeChild(quote);return caretStart(inner);}
   if(!quote.querySelector('p,h1,h2,h3,h4,h5,h6,ul,ol,pre,blockquote')){if(!atStart(quote,caret))return null;const p=doc.createElement('p');moveContent(quote,p);fill(p);quote.parentNode.replaceChild(p,quote);return caretStart(p);}
  }
  return null;
 }
 // The first line leaves its callout; what is left keeps the label. An empty first line just goes, or takes the callout off a list or table.
 function leaveCallout(quote,line,label){
  const doc=quote.ownerDocument,next=Array.from(quote.childNodes).find(n=>n!==line&&n.nodeType===1&&!isControl(n)),empty=itemEmpty(line);
  line.removeChild(label);
  if(next&&next.nodeName==='P'){next.insertBefore(label,next.firstChild);if(empty){quote.removeChild(line);return caretStart(next);}}
  else if(next&&empty){quote.removeChild(line);while(quote.firstChild)quote.parentNode.insertBefore(quote.firstChild,quote);quote.parentNode.removeChild(quote);return caretStart(next.querySelector('p,li,h1,h2,h3,h4,h5,h6,td')||next);}
  else if(next){const own=doc.createElement('p');own.appendChild(label);quote.insertBefore(own,quote.firstChild);}
  fill(line);quote.parentNode.insertBefore(line,quote);if(!next)quote.parentNode.removeChild(quote);
  return caretStart(line);
 }
 // ---------- before the checkbox of an item ----------
 // Home, or the arrow from the line above, can put the caret before the box. Text there would make the box plain signs in the saved note.
 // Returns the place behind the box, or null when the caret stands anywhere else.
 function behindBox(rootEl,caret){
  const node=caret&&caret.node,blank=n=>n.nodeType===8||n.nodeType===3&&!/[^ \t\r\n]/.test(n.data)||isControl(n);if(!within(rootEl,node)||node.nodeType===3&&!blank(node))return null;
  let at=node.nodeType===1?node.childNodes[caret.offset]:node;const line=closest(rootEl,node,'P,LI,H1,H2,H3,H4,H5,H6,PRE,TD,TH');
  // Between blocks the caret counts as before the box only at the start of the note.
  if(!line)for(let n=at;n&&n!==rootEl;n=n.parentNode)for(let before=n.previousSibling;before;before=before.previousSibling)if(!blank(before))return null;
  while(at&&(blank(at)||at.nodeName!=='INPUT'&&at.nodeType===1&&(!line||at.nodeName==='P')&&at.firstChild))at=blank(at)?at.nextSibling:at.firstChild;
  if(!at||at.nodeName!=='INPUT')return null;
  const li=closest(rootEl,at,'LI');if(!li||!li.classList.contains('task-item')||line&&plain(textBefore(li,caret)).trim())return null;
  const next=at.nextSibling;return next&&next.nodeType===3?{node:next,offset:/^[ \u00a0]/.test(next.data)?1:0}:{node:at.parentNode,offset:Array.from(at.parentNode.childNodes).indexOf(at)+1};
 }
 // ---------- Delete before a checklist item ----------
 // The checklist item whose text Delete would pull up: the caret is at the end of its line and the item is what follows.
 function itemBelow(rootEl,caret){
  const node=caret&&caret.node,blank=text=>!/[^ \t\r\n]/.test(text);if(!within(rootEl,node)||closest(rootEl,node,'TD,TH'))return null;
  if(node.nodeType===3&&!blank(node.data.slice(caret.offset)))return null;
  const after=n=>{for(;n&&n!==rootEl;n=n.parentNode)if(n.nextSibling)return n.nextSibling;return null;};
  let at=node.nodeType===1&&node.childNodes[caret.offset]||after(node),breaks=0;
  while(at){
   if(at.nodeType===3&&!blank(at.data))return null;
   if(at.nodeType===1&&!isControl(at)){
    if(at.nodeName==='INPUT'){const li=closest(rootEl,at,'LI');return li&&li.classList.contains('task-item')&&!li.contains(node)?{li,input:at}:null;}
    if(at.nodeName==='BR'&&++breaks>1||/^(IMG|HR|TABLE)$/.test(at.nodeName)||at.getAttribute('contenteditable')==='false')return null;
    if(at.firstChild){at=at.firstChild;continue;}
   }
   at=after(at);
  }
  return null;
 }
 // The browser joins the lines itself, but it would leave the checkbox in the middle of the text. So the box goes first; an empty line
 // above the item goes instead of the box, and then the caret is returned.
 function deleteForward(rootEl,caret){
  const below=itemBelow(rootEl,caret);if(!below)return null;
  const line=closest(rootEl,caret.node,'P,H1,H2,H3,H4,H5,H6');
  if(line&&line.parentNode===rootEl&&itemEmpty(line)){rootEl.removeChild(line);return {caret:caretStart(below.li)};}
  const space=below.input.nextSibling;below.input.parentNode.removeChild(below.input);below.li.classList.remove('task-item');
  if(space&&space.nodeType===3&&/^[ \u00a0]/.test(space.data))space.data=space.data.slice(1);
  // The browser joins nothing to a drawing: it would take the first letter of the item too.
  let last=caret.node.nodeType===1?caret.node.childNodes[caret.offset-1]:caret.node;while(last&&last.nodeType===3&&!plain(last.data).trim())last=last.previousSibling;
  return {caret:last&&last.nodeType===1&&last.classList.contains('graphics-pane')?caret:null};
 }
 // ---------- hidden lines between two blocks ----------
 // Definitions and comments of the note stand in the page as comments. Joining two blocks takes everything between them, so when the caret
 // stands where Backspace (`back`) or Delete would join, they go behind the later block first.
 function keepHidden(rootEl,caret,back){
  const node=caret&&caret.node,seen=text=>/[^ \t\r\n\u200b]/.test(text);if(!within(rootEl,node)||closest(rootEl,node,'TD,TH'))return;
  if(node.nodeType===3&&seen(back?node.data.slice(0,caret.offset):node.data.slice(caret.offset)))return;
  const own=closest(rootEl,node,'P,LI,H1,H2,H3,H4,H5,H6,PRE'),next=n=>{for(;n&&n!==rootEl;n=n.parentNode){const beside=back?n.previousSibling:n.nextSibling;if(beside)return beside;}return null;},passed=[];
  let at=node.nodeType===1&&node.childNodes[back?caret.offset-1:caret.offset]||next(node);
  while(at){
   if(at.nodeType===8){if(at.nodeValue.startsWith('notemind-source:'))passed.push(at);}
   else if(at.nodeType===3){if(seen(at.data))break;}
   else if(at.nodeType===1&&!isControl(at)){
    if(/^(IMG|HR|INPUT|TABLE)$/.test(at.nodeName)||at.getAttribute('contenteditable')==='false'||at.nodeName==='BR'&&!(own&&own.contains(at)))break;
    const inside=back?at.lastChild:at.firstChild;if(inside){at=inside;continue;}
   }
   at=next(at);
  }
  let later=back?node.nodeType===1&&node.childNodes[caret.offset]||node:at;if(!at||!passed.length||later===rootEl)return;
  while(!passed.every(comment=>later.parentNode.contains(comment))||/^(UL|OL)$/.test(later.parentNode.nodeName))later=later.parentNode;
  const place=later.nextSibling;for(const comment of back?passed.reverse():passed)later.parentNode.insertBefore(comment,place);
 }
 // ---------- text that stands directly in the page ----------
 // Pasted or dropped into a blank note, text has no paragraph around it; it gets one, so that every rule and command finds its line.
 function looseLine(rootEl,caret){
  let node=caret&&caret.node;if(!within(rootEl,node)||node===rootEl)return null;while(node.parentNode!==rootEl)node=node.parentNode;
  const inline=n=>!!n&&(n.nodeType===3||n.nodeType===1&&/^(A|B|STRONG|I|EM|U|S|DEL|CODE|MARK|SPAN|SUP|SUB|BR)$/.test(n.nodeName)&&(isControl(n)||n.nodeName==='SUP'||n.getAttribute('contenteditable')!=='false'));
  if(!inline(node)||node.nodeType===3&&!/[^ \t\r\n]/.test(node.data))return null;
  while(inline(node.previousSibling))node=node.previousSibling;
  const p=rootEl.ownerDocument.createElement('p');rootEl.insertBefore(p,node);while(inline(p.nextSibling))p.appendChild(p.nextSibling);
  return caret;
 }
 // ---------- beside a table ----------
 // The arrow keys and a click beside a table can leave the caret in the box around it, outside every cell. What is typed there would stand bare in
 // that box, and Return left a line break in the file. It gets a paragraph of its own on that side of the table: the caret in it, or null anywhere else.
 function besideTable(rootEl,caret){
  const node=caret&&caret.node;if(!within(rootEl,node)||node===rootEl||node.nodeType!==1||closest(rootEl,node,'TD,TH'))return null;
  const table=node.nodeName==='TABLE'?node:node.nodeName==='DIV'?Array.from(node.childNodes).find(n=>n.nodeName==='TABLE'):closest(rootEl,node,'TABLE');
  if(!table||node.nodeName!=='DIV'&&!/^(TABLE|THEAD|TBODY|TFOOT|TR)$/.test(node.nodeName))return null;
  const box=table.parentNode.nodeName==='DIV'&&table.parentNode!==rootEl?table.parentNode:table,first=table.querySelector('td,th'),next=node.childNodes[caret.offset];
  const p=newParagraph(rootEl.ownerDocument);box.parentNode.insertBefore(p,next&&(next===table||next===first||first&&next.contains(first))?box:box.nextSibling);return startOf(p);
 }
 // ---------- beside a drawing ----------
 // A drawing fills its line, so the browser has no caret position beside one that stands in a quote, an item or a line of text: what is typed there
 // went into the block below or above, before the checkbox of the next task or out of the quote. The line gets a place for it on that side: the caret
 // there, or null when text or a line end is there already. `side` asks for one side only, 'before' or 'behind'. 'items' is for Return above the
 // sub-items of an item, which starts a new item only behind a character: the place is one.
 function besideDrawing(rootEl,caret,side=''){
  let node=caret&&caret.node,offset=caret&&caret.offset;if(!within(rootEl,node))return null;
  const drawn=n=>!!n&&n.nodeType===1&&n.classList.contains('graphics-pane'),block=n=>n.nodeType===1&&BLOCKS.split(',').includes(n.nodeName),doc=rootEl.ownerDocument;
  for(let n=elementOf(node);n&&n!==rootEl;n=n.parentNode)if(drawn(n)){node=n.parentNode;offset=Array.from(node.childNodes).indexOf(n)+1;}
  if(node===rootEl||!block(node))return null;
  const next=(n,way)=>{while(n&&(n.nodeType===3&&!plain(n.data).trim()||n.nodeType===1&&n.hasAttribute('data-editor-control')))n=n[way];return n;};
  const before=next(node.childNodes[offset-1],'previousSibling'),after=next(node.childNodes[offset],'nextSibling'),items=side==='items';
  const behind=side!=='before'&&drawn(before)&&(items?!!after&&/^(UL|OL)$/.test(after.nodeName):!after||drawn(after)||block(after)),ahead=(!side||side==='before')&&drawn(after)&&(!before||before.nodeName==='INPUT'||isLabel(before));
  if(!behind&&!ahead)return null;
  const place=items?doc.createTextNode(ZWSP):doc.createElement('br');node.insertBefore(place,behind?before.nextSibling:after);
  return items?{node:place,offset:1}:{node,offset:Array.from(node.childNodes).indexOf(place)};
 }
 // ---------- ways out of a code block ----------
 const codeOf=pre=>pre.querySelector('code')||pre;
 function offsetIn(code,caret){
  let total=0,found=false;
  const visit=node=>{
   if(found)return;
   if(node===caret.node&&node.nodeType===3){total+=caret.offset;found=true;return;}
   if(node.nodeType===3){total+=node.data.length;return;}
   if(node.nodeType===1&&isControl(node))return;
   if(node.nodeName==='BR'){total+=node===caret.node?0:0;return;}
   const kids=node.childNodes;
   for(let i=0;i<kids.length&&!found;i++){if(node===caret.node&&i===caret.offset){found=true;return;}visit(kids[i]);}
   if(node===caret.node&&caret.offset>=kids.length)found=true;
  };
  visit(code);return found?total:code.textContent.length;
 }
 const elementSibling=(el,dir)=>{for(let n=dir>0?el.nextSibling:el.previousSibling;n;n=dir>0?n.nextSibling:n.previousSibling)if(n.nodeType===1&&!isControl(n))return n;return null;};
 // Where the caret goes after a block: the paragraph that follows, or a new empty one.
 function paragraphAfter(block){
  const next=elementSibling(block,1);
  if(next&&next.nodeName==='P')return startOf(next);
  const p=newParagraph(block.ownerDocument);block.parentNode.insertBefore(p,block.nextSibling);return startOf(p);
 }
 function paragraphBefore(block){
  const prev=elementSibling(block,-1);
  if(prev&&prev.nodeName==='P')return {node:prev,offset:prev.childNodes.length};
  const p=newParagraph(block.ownerDocument);block.parentNode.insertBefore(p,block);return startOf(p);
 }
 // ArrowDown/ArrowUp in a code block. `presses` counts the consecutive presses on its last (first) line, this one included.
 // Returns {caret} when the caret leaves the block, {wait:true} when one more press is needed, or null for the browser's own move.
 function codeArrow(rootEl,caret,key,presses){
  const pre=closest(rootEl,caret&&caret.node,'PRE');if(!pre||(key!=='ArrowDown'&&key!=='ArrowUp'))return null;
  const code=codeOf(pre),text=code.textContent,at=offsetIn(code,caret);
  if(key==='ArrowDown'){
   const tail=text.slice(at).replace(/\n$/,'');if(tail.includes('\n'))return null;
   const last=!elementSibling(pre,1)||(elementSibling(pre,1).nodeName==='P'&&elementSibling(pre,1).hasAttribute('data-editor-tail'));
   if(presses>=2||(!tail.length&&last))return {caret:paragraphAfter(pre)};
   return {wait:true};
  }
  const head=text.slice(0,at);if(head.includes('\n'))return null;
  if(elementSibling(pre,-1))return null;
  if(presses>=2||at===0)return {caret:paragraphBefore(pre)};
  return {wait:true};
 }
 // Enter at the end of a code block that already ends in two empty lines leaves the block and drops those lines. The line break that ends the
 // block may stand behind the caret.
 function codeEnter(rootEl,caret){
  const pre=closest(rootEl,caret&&caret.node,'PRE');if(!pre)return null;
  const code=codeOf(pre),text=code.textContent,at=offsetIn(code,caret),before=text.slice(0,at);
  if(!/^\n?$/.test(text.slice(at))||!/\n\n$/.test(before))return null;
  code.textContent=before.replace(/\n\n$/,'');if(!code.textContent.length)code.appendChild(code.ownerDocument.createElement('br'));
  return paragraphAfter(pre);
 }
 // A click in the empty space below the last block: the paragraph after it, created when the block is not a paragraph.
 function afterLastBlock(rootEl){
  const last=rootEl.lastElementChild;if(!last)return null;
  if(last.nodeName==='P')return {node:last,offset:last.childNodes.length&&last.lastChild.nodeName==='BR'?0:last.childNodes.length};
  const p=newParagraph(rootEl.ownerDocument);rootEl.appendChild(p);return startOf(p);
 }
 return {besideTable,besideDrawing,blockRule,enterRule,inlineRule,enterOnEmptyItem,backspaceAtStart,behindBox,itemBelow,deleteForward,keepHidden,looseLine,newParagraph,outdent,itemToParagraph,codeArrow,codeEnter,afterLastBlock,paragraphAfter,textBefore,offsetIn,ZWSP};
});
