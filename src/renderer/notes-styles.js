(() => {
  const styles=[['p','Body'],['h1','Heading 1'],['h2','Heading 2'],['h3','Heading 3'],['h4','Heading 4'],['h5','Heading 5'],['h6','Heading 6'],['blockquote','Quote'],['pre','Code Block'],['ul','Bulleted List'],['ol','Numbered List'],['task','Checklist']];
  const button=$('heading');
  button.title='Text style';button.setAttribute('aria-label','Text style');button.setAttribute('aria-haspopup','menu');
  const element=()=>{const selection=getSelection(),n=selection?.anchorNode;return n===rich?(rich.childNodes[selection.anchorOffset]?.nodeType===1?rich.childNodes[selection.anchorOffset]:rich.childNodes[selection.anchorOffset]?.parentElement)||rich.lastElementChild:n?.nodeType===1?n:n?.parentElement;};
  const inTable=()=>{if(!visual)return false;if(element()?.closest('td,th'))return true;const selection=getSelection();return !!(selection?.rangeCount&&!selection.isCollapsed&&[...rich.querySelectorAll('table')].some(table=>selection.getRangeAt(0).intersectsNode(table)));};
  function sourceScope() {
    const value=source.value,a=source.selectionStart,b=source.selectionEnd,start=value.lastIndexOf('\n',a-1)+1,endAt=value.indexOf('\n',b>a&&value[b-1]==='\n'?b-1:b),end=endAt<0?value.length:endAt;
    let offset=0,open=null;
    for(const line of value.split('\n')) {
      const match=line.match(/^ {0,3}(`{3,}|~{3,})/);
      if(match){if(!open)open={start:offset,marker:match[1],body:offset+line.length+1};else if(match[1][0]===open.marker[0]&&match[1].length>=open.marker.length){if(a>=open.start&&a<=offset+line.length)return {start:open.start,end:offset+line.length,code:true,text:value.slice(open.body,Math.max(open.body,offset-1))};open=null;}}
      offset+=line.length+1;
    }
    if(open&&a>=open.start)return {start:open.start,end:value.length,code:true,text:value.slice(open.body)};
    return {start,end,code:false,text:value.slice(start,end)};
  }
  function lineStyle(line){if(/^\s*[-*+] \[[ xX]\] /.test(line))return 'task';if(/^\s*[-*+] /.test(line))return 'ul';if(/^\s*\d+[.)] /.test(line))return 'ol';const h=line.match(/^ {0,3}(#{1,6})\s/);if(h)return 'h'+h[1].length;if(/^\s*>/.test(line))return 'blockquote';return 'p';}
  function current() {
    if(!visual){const scope=sourceScope();if(scope.code)return 'pre';const values=new Set(scope.text.split('\n').filter(Boolean).map(lineStyle));return values.size>1?'mixed':[...values][0]||'p';}
    const el=element();if(!el||!rich.contains(el))return 'p';
    const list=el.closest('li')||el.querySelector('li');if(list)return list.classList.contains('task-item')?'task':list.parentElement.tagName.toLowerCase();
    return el.closest('h1,h2,h3,h4,h5,h6,blockquote,pre')?.tagName.toLowerCase()||'p';
  }
  function update(){const key=current(),label=styles.find(([id])=>id===key)?.[1]||'Mixed Styles';button.innerHTML='<span class="bar-label-text">'+label+'</span><span class="menu-chevron" aria-hidden="true"><svg class="wm-icon" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5.25 6.5 2.75 3 2.75-3"/></svg></span>';button.dataset.style=key;}
  function clean(line){return line.replace(/^ {0,3}(?:#{1,6}\s+|>\s?)/,'').replace(/^(\s*)(?:[-*+] |\d+[.)] )(?:\[[ xX]\] )?/,'$1');}
  function applySource(style) {
    const scope=sourceScope();if(style==='pre'&&scope.code){update();return;}const lines=scope.code?scope.text.split('\n'):scope.text.split('\n').map(clean);let text;
    if(style==='pre'){const longest=Math.max(2,...(lines.join('\n').match(/`+/g)||[]).map(m=>m.length)),fence='`'.repeat(longest+1);text=fence+'\n'+lines.join('\n')+'\n'+fence;}
    else text=lines.map((line,i)=>style==='p'?line:/^h[1-6]$/.test(style)?'#'.repeat(Number(style[1]))+' '+line:style==='blockquote'?'> '+line:style==='ul'?'- '+line:style==='ol'?(i+1)+'. '+line:'- ['+(!scope.code&&/^\s*[-*+] \[[xX]\] /.test(scope.text.split('\n')[i])?'x':' ')+'] '+line).join('\n');
    source.focus();source.setRangeText(text,scope.start,scope.end,'select');markDirty();update();
  }
  // ---------- the lines of the page ----------
  // A style belongs to a line: a paragraph or heading, one of the lines Return makes inside it (they end in <br>), a list item, a line of
  // code. The browser's own commands put a heading for one such line inside the old block, where the two sizes multiply, hit the wrong line
  // in quotes and code, and repeat text whose bold or italic crosses a line. So the page is changed here, one line at a time.
  const LINE='h1,h2,h3,h4,h5,h6,p',BLOCK=LINE+',ul,ol,li,blockquote,pre,table,hr,div,section',ATOM='br,hr,img,input,table,[contenteditable=false]';
  const is=(n,names)=>n?.nodeType===1&&n.matches(names),near=(n,names)=>{const el=(n.nodeType===1?n:n.parentElement)?.closest(names);return el&&el!==rich&&rich.contains(el)?el:null;};
  const fixed=el=>!!el.closest('[contenteditable=false]'),control=n=>is(n,'[data-editor-control]:not([data-editor-control=image-gap])'),checkbox=n=>is(n,'input[type=checkbox]'),make=tag=>document.createElement(tag);
  const space=n=>n.nodeType===3&&!/[^ \t\r\n]/.test(n.nodeValue),beyond=(n,side)=>{do n=n[side];while(n&&(space(n)||n.nodeType===8));return n;},gap=n=>space(n)&&!near(n,LINE+',pre')&&['previousSibling','nextSibling'].every(side=>{const x=beyond(n,side);return !x||is(x,BLOCK);});
  // Text, breaks, pictures and fixed parts, in order. The break that holds open an unused line beside a picture (image-gap) counts as that line's own.
  function leaves(root,found=[]){
    if(root.nodeType===3?root.length&&!gap(root):is(root,ATOM)&&!control(root))found.push(root);
    else if(root.nodeType===1&&!control(root)&&!is(root,ATOM))for(const n of root.childNodes)leaves(n,found);
    return found;
  }
  const shown=n=>!space(n)&&!checkbox(n),shows=n=>leaves(n).some(shown);
  const breaks=line=>leaves(line).filter(n=>n.nodeName==='BR'),follows=(a,b)=>!!(a.compareDocumentPosition(b)&4);
  function count(line){const all=breaks(line);return Math.max(1,all.length+(leaves(line).some(n=>shown(n)&&(!all.length||follows(all.at(-1),n)))?1:0));}

  // An end of the selection, held by the text or part it touches, so that it survives the moves below.
  function grip(node,offset){
    if(node.nodeType===3)return {at:node,offset};
    const kids=[...node.childNodes],next=kids.slice(offset).find(n=>!control(n)),after=next&&(is(next,'table')?[next]:leaves(next))[0];
    const last=kids.slice(0,offset).flatMap(n=>is(n,'table')?[n]:leaves(n)).at(-1);
    // Before a break is the end of the line it closes, and right above the sub-items is the end of the item's own line.
    const own=kids.slice(0,offset).filter(shows).at(-1);
    if(after&&!(after.nodeName==='BR'&&last&&last.nodeName!=='BR')&&!(is(next,'ul,ol')&&own&&!is(own,BLOCK)))return after.nodeType===3?{at:after,offset:0}:{at:after,before:true};
    return !last?{at:node,offset:0}:last.nodeType===3?{at:last,offset:last.length}:{at:last,before:false};
  }
  const grips=()=>{const s=getSelection();return s.rangeCount&&rich.contains(s.anchorNode)&&rich.contains(s.focusNode)?[grip(s.anchorNode,s.anchorOffset),grip(s.focusNode,s.focusOffset)]:null;};
  const point=({at,offset,before})=>!rich.contains(at)?null:before===undefined?[at,Math.min(offset,at.nodeType===3?at.length:at.childNodes.length)]:[at.parentNode,[...at.parentNode.childNodes].indexOf(at)+(before?0:1)];
  function select(ends){const [a,b]=ends.map(point);if(a||b)getSelection().setBaseAndExtent(...(a||b),...(b||a));}

  // Splits `box` after `child`; the second half is a copy of the box with everything that followed.
  function split(box,child){const next=box.cloneNode(false),range=document.createRange();range.setStartAfter(child);range.setEnd(box,box.childNodes.length);next.append(range.extractContents());next.removeAttribute('start');box.after(next);return next;}
  // The break that ended a line is the edge of its block now; an empty line keeps its break.
  function trim(line){const all=leaves(line).filter(shown);if(all.length>1&&all.at(-1).nodeName==='BR'&&all.at(-2).nodeName!=='BR')all.at(-1).remove();for(const n of line.querySelectorAll('b,strong,i,em,u,s,del,mark,code,span,a'))if(!n.firstChild&&!fixed(n))n.remove();}
  // Gives the lines from..to of a paragraph or heading a block of their own.
  function isolate(line,from,to){
    const all=breaks(line),last=count(line)-1,rest=[];to=Math.min(to,last);from=Math.min(from,to);let own=line;
    if(to<last)rest.push(split(line,all[to]));
    if(from>0){own=split(line,all[from-1]);rest.unshift(line);}
    for(const part of [own,...rest]){trim(part);if(own!==part&&is(part,LINE)&&part.nodeName!=='P'&&!leaves(part).some(n=>shown(n)&&n.nodeName!=='BR'))retag(part,'p');}
    return {own,rest};
  }
  const region=(from,to)=>{if(from.dataset.mdBlock!==undefined&&to.dataset.mdBlock===undefined)to.dataset.mdBlock=from.dataset.mdBlock;};
  function retag(el,tag){if(el.nodeName===tag.toUpperCase())return el;const made=make(tag);region(el,made);made.append(...el.childNodes);el.replaceWith(made);return made;}
  // Takes a block out of `box`, between what stood before it and what stood after it.
  function out(el,box=el.parentElement){
    const rest=split(box,el),label=is(box,'.note-callout')&&(box.querySelector('.notemind-callout-label')||rest.querySelector('.notemind-callout-label'))?.cloneNode(true);box.after(el);if(is(box,LINE))trim(box);
    if(!shows(rest))rest.remove();if(!shows(box)){region(box,el);box.remove();}
    if(label){el.querySelector('.notemind-callout-label')?.remove();for(const part of [box,rest])if(part.isConnected&&!part.querySelector('.notemind-callout-label'))(part.querySelector(LINE)||part).prepend(label.cloneNode(true));}
    return rest;
  }
  // Neighbouring lists of one kind are one list, as they are in the saved note. Hidden lines between them only end up below when both were `made` now.
  function join(list,made){for(const side of ['nextElementSibling','previousElementSibling']){const other=list[side];if(!other||other.nodeName!==list.nodeName||!is(list,'ul,ol'))continue;const [a,b]=side==='nextElementSibling'?[list,other]:[other,list];let n=a.nextSibling;while(n!==b&&(gap(n)||n.nodeType===8&&made?.has(other)))n=n.nextSibling;if(n!==b)continue;a.append(...b.childNodes);b.remove();list=a;}return list;}
  // Takes a line out of its list items and, when the whole selection is in one quote, out of that quote.
  function free(el,quote){
    let after=[];const flush=()=>{el.after(...after);for(const list of after.reverse())if(is(list,'ul,ol')&&list.isConnected){const next=list.nextElementSibling;if(next?.nodeName===list.nodeName){list.append(...next.childNodes);next.remove();}}after=[];};
    for(let box=el.parentElement;box!==rich;box=el.parentElement){
      if(is(box,'blockquote')&&quote){quote=false;flush();}else if(!is(box,'li,ul,ol'))break;
      const rest=out(el,box);if(is(box,'li')&&rest.isConnected){for(const n of [...rest.childNodes])if(!gap(n)&&!checkbox(n)&&!is(n,BLOCK))paragraph(n);after.push(...[...rest.childNodes].filter(n=>is(n,BLOCK)));rest.remove();}
    }
    flush();el.querySelectorAll('input[type=checkbox]').forEach(n=>n.remove());return el;
  }
  // The paragraph or heading a leaf is in; text that stands directly in a list item, a quote or the page gets a paragraph.
  function paragraph(leaf){
    const line=near(leaf,LINE);if(line)return line;
    let node=leaf;const box=near(leaf.parentElement,BLOCK)||rich,inline=n=>n&&!is(n,BLOCK)&&!checkbox(n);while(node.parentNode!==box)node=node.parentNode;
    while(inline(node.previousSibling))node=node.previousSibling;const made=make('p');made.dataset.loose='';node.before(made);while(inline(made.nextSibling))made.append(made.nextSibling);return made;
  }
  // A code block as a paragraph with a break after each line, and back. Selection ends inside it move along.
  function uncode(pre,ends){
    const code=pre.querySelector(':scope > code')||pre,p=make('p'),texts=[];region(pre,p);p.dataset.code=code.className;
    for(const line of code.textContent.replace(/\n$/,'').split('\n')){if(texts.length)p.append(make('br'));const text=document.createTextNode(line);texts.push(text);p.append(text);}
    for(const end of ends)if(pre.contains(end.at)){const r=document.createRange();r.selectNodeContents(code);if(code.contains(end.at))r.setEnd(...point(end));let left=r.toString().length;const text=texts.find(t=>left<=t.length||(left-=t.length+1,false))||texts.at(-1);delete end.before;Object.assign(end,{at:text,offset:Math.min(left,text.length)});}
    if(!shows(p))p.append(make('br'));pre.replaceWith(p);return p;
  }
  function plain(el){
    if(is(el,'pre'))return (el.querySelector(':scope > code')||el).textContent.replace(/\n$/,'');
    el.querySelectorAll('[data-editor-control=caret]').forEach(n=>n.remove());el.querySelectorAll('input[type=checkbox]').forEach(n=>{if(n.nextSibling?.nodeType===3)n.nextSibling.nodeValue=n.nextSibling.nodeValue.trimStart();n.remove();});el.querySelectorAll('.notemind-callout-label').forEach(n=>n.remove());el.querySelectorAll('sup[data-notemind-footnote]').forEach(n=>n.replaceWith('^['+decodeURIComponent(n.dataset.notemindFootnote)+']'));
    return el.innerText.replace(/\u00a0/g,' ').replace(/\n$/,'');
  }
  function codeBlock(text,name=''){const pre=make('pre'),code=make('code');if(name)code.className=name;code.textContent=text||'\n';pre.append(code);return pre;}
  const linesOf=p=>{let text='';for(const n of leaves(p))text+=n.nodeName==='BR'?'\n':n.nodeValue;return text;};

  // What the selection really covers: a block it only touches at the edge is not part of it.
  function covered(ends){
    const range=document.createRange(),[a,b]=ends.map(point);range.setStart(...a);range.collapse(true);
    if(range.comparePoint(...b)<0)range.setStart(...b);else range.setEnd(...b);
    if(!range.collapsed){
      const part=document.createRange(),found=[...rich.childNodes].filter(n=>range.intersectsNode(n)).flatMap(n=>leaves(n)).filter(n=>{if(!shown(n))return false;if(n.nodeType===3)part.selectNodeContents(n);else part.selectNode(n);return range.compareBoundaryPoints(Range.START_TO_END,part)>0&&range.compareBoundaryPoints(Range.END_TO_START,part)<0;});
      if(found.length)return found;
    }
    // A caret: the leaf it touches, or the nearest line when it stands between blocks or in an empty one.
    let at=ends[0].at;if(at.nodeType===3&&gap(at))at=[at.nextElementSibling,at.previousElementSibling].find(Boolean)||at.parentElement;
    if(at.nodeType===1&&!is(at,ATOM)){const first=leaves(at).find(shown);if(first)at=first;else{const line=at===rich?rich.appendChild(make('p')):at,end=line.appendChild(make('br'));at=end;}}
    return [at];
  }
  const editable=n=>!near(n,'[data-md-front]')&&!is(n,BLOCK)&&!(n.nodeType===1&&n.parentElement===rich&&n.matches('[contenteditable=false]'));

  function setTask(li,on){
    const boxes=[...li.querySelectorAll(':scope > input[type=checkbox],:scope > p:first-child > input[type=checkbox]')],done=boxes.some(n=>n.checked);boxes.forEach(n=>n.remove());li.classList.toggle('task-item',on);if(!li.className)li.removeAttribute('class');
    if(on){const check=make('input');check.type='checkbox';check.checked=done;if(done)check.setAttribute('checked','');check.contentEditable='false';check.setAttribute('aria-label','Complete task');li.prepend(check,document.createTextNode(' '));}
  }
  function setList(style,picked,lines){
    const tag=style==='ol'?'ol':'ul',made=new Set(),items=new Set(picked.map(n=>near(n,'li')).filter(Boolean));
    for(const {own} of lines(picked.filter(n=>!near(n,'li')))){
      const each=[];for(let left=own;left;){const cut=isolate(left,0,0);each.push(cut.own);left=cut.rest[0];}
      const list=make(tag),wanted=each.filter(line=>each.length===1||leaves(line).some(n=>shown(n)&&n.nodeName!=='BR'));region(own,list);each[0].before(list);
      for(const line of each)if(wanted.includes(line)){const li=make('li');li.append(...line.childNodes);list.append(li);items.add(li);line.remove();}else line.remove();
      made.add(list);made.add(join(list,made));
    }
    for(const li of items){
      if(li.parentElement.nodeName!==tag.toUpperCase()){out(li);const list=make(tag);region(li,list);li.removeAttribute('data-md-block');li.before(list);list.append(li);join(list);}
      setTask(li,style==='task');
    }
  }
  // Neighbouring blocks that hold the picked lines; a drawing, a rule or a table between them ends a run. A hidden line does not: nothing
  // of it is seen, and it stands below the new block afterwards.
  function runs(picked,page){
    const box=!page&&picked.every(n=>n.parentNode===picked[0].parentNode)?picked[0].parentNode:rich,tops=new Set(picked.map(n=>{while(n.parentNode!==box)n=n.parentNode;return n;})),all=[];let run=null;
    for(let n=box.firstChild;n;n=n.nextSibling){if(gap(n)||n.nodeType===8)continue;if(tops.has(n)&&is(n,LINE+',ul,ol,blockquote,pre')&&!is(n,'[data-md-front]')){if(!run)all.push(run=[]);run.push(n);}else run=null;}
    return all;
  }
  // Does the line of this leaf, up to the next break or the end of its block, hold a picture, a drawing or another fixed part?
  const FIXED='img,[contenteditable=false]:not(sup,input,.notemind-callout-label,[data-editor-control])';
  function pictured(leaf){
    if(near(leaf,'pre'))return false;
    for(const side of ['previousSibling','nextSibling'])for(let n=leaf;;){
      while(n&&!n[side]){n=n.parentNode;if(n===rich||is(n,BLOCK))n=null;}
      n=n&&n[side];if(!n||is(n,BLOCK+',br'))break;if(is(n,FIXED)||n.nodeType===1&&n.querySelector(FIXED))return true;
    }
    return false;
  }
  function setBlocks(style,ends){
    const heading=/^h[1-6]$/.test(style),list=['ul','ol','task'].includes(style);
    let picked=covered(ends).filter(editable);if(!picked.length)return;
    // Code has no place for a picture: a line that holds one beside the text would lose it, so it stays what it is as well.
    if(style==='pre'&&picked.some(n=>is(n,'img')||is(n,'[contenteditable=false]:not(sup,.notemind-callout-label)')||pictured(n)))return;
    // List items keep their list when the selection holds other text too.
    const mixed=picked.some(n=>near(n,'li'))&&picked.some(n=>!near(n,'li')),whole=mixed&&(style==='blockquote'||style==='pre');
    if(!whole){const code=new Set(picked.map(n=>near(n,'pre')).filter(Boolean));for(const pre of code)uncode(pre,ends);if(code.size)picked=covered(ends).filter(editable);}
    const beside=mixed&&!list&&!whole?picked.filter(n=>near(n,'li')):[];if(mixed&&!list)picked=picked.filter(n=>!near(n,'li')&&!(whole&&near(n,'pre')));
    const quotes=new Set(picked.map(n=>near(n,'blockquote'))),quoted=!quotes.has(null)&&beside.every(n=>quotes.has(near(n,'blockquote'))),leave=quoted&&quotes.size===1&&!list&&style!=='blockquote';
    // Each touched line, in a block of its own; the rest of a code block stays code.
    const lines=leafs=>{
      const blocks=new Map();for(const leaf of leafs){const line=paragraph(leaf),at=breaks(line).filter(n=>n!==leaf&&follows(n,leaf)).length+(leaf===ends[0].at&&ends[0].before===false&&leaf.nodeName==='BR'?1:0),seen=blocks.get(line);if(seen){seen[0]=Math.min(seen[0],at);seen[1]=Math.max(seen[1],at);}else blocks.set(line,[at,at]);}
      return [...blocks].filter(([line])=>line.nodeName!==style.toUpperCase()||leave||line.dataset.code!==undefined||near(line,'li')).map(([line,[from,to]])=>{const code=line.dataset.code,cut=code===undefined||heading?isolate(line,from,to):{own:line,rest:[]};for(const part of cut.rest)if(code!==undefined){const pre=codeBlock(linesOf(part),code);region(part,pre);part.replaceWith(pre);}return cut;});
    };
    if(list)setList(style,picked,lines);
    else if(style==='p'||heading){
      for(const {own} of lines(picked))retag(free(own,leave),style);
      if(leave)for(const leaf of beside){let el=near(leaf,'ul,ol');while(is(el?.parentElement,'li,ul,ol'))el=el.parentElement;if(is(el?.parentElement,'blockquote'))out(el);}
    }
    else if(style==='blockquote'&&quoted)for(const {own} of lines(picked.filter(n=>near(n,'h1,h2,h3,h4,h5,h6,li'))))retag(free(own,false),'p');
    else{
      const own=lines(picked).map(cut=>free(cut.own,leave)),caret=point(ends[0]),collapsed=ends[0].at===ends[1].at&&ends[0].offset===ends[1].offset&&ends[0].before===ends[1].before;
      if(style==='blockquote'&&own.length===1&&!whole)retag(own[0],'blockquote');
      else for(const run of runs(whole?covered(ends):own,whole)){
        const [first]=run;let made;
        if(style==='blockquote'){made=make('blockquote');first.before(made);region(first,made);made.append(...run.flatMap(n=>is(n,'blockquote')?[...n.childNodes]:[is(n,LINE)?retag(n,'p'):n]));}
        else{
          const linked=run.some(n=>[...n.querySelectorAll('a[href]')].some(a=>!fixed(a)&&NoteMindCode.named(a))),mark='\ue000',held=collapsed&&caret&&first.contains(caret[0])&&caret[0].nodeType===3;if(held)caret[0].insertData(caret[1],mark);
          const text=run.map(plain).join('\n'),at=held?text.indexOf(mark):-1;made=codeBlock(text.replace(mark,''));region(first,made);first.replaceWith(made);run.slice(1).forEach(n=>n.remove());if(linked)NoteMindFooter.tell('Code holds plain text only, so the address of a link was left out.');
          const body=made.firstChild.firstChild||made.firstChild,size=body.nodeType===3?body.length:0;if(at>=0)ends=[{at:body,offset:at},{at:body,offset:at}];else if(!rich.contains(ends[0].at)||run.length>1||!collapsed)ends=[{at:body,offset:0},{at:body,offset:size}];
        }
      }
    }
    // A paragraph made only to work on text in a list item goes again.
    for(const p of rich.querySelectorAll('p[data-loose]')){if(is(p.parentElement,'li')&&!(is(p.nextElementSibling,LINE)||is(p.previousElementSibling,LINE)))p.replaceWith(...p.childNodes);else p.removeAttribute('data-loose');}
    rich.querySelectorAll('[data-code]').forEach(n=>n.removeAttribute('data-code'));
    return ends;
  }

  // ---------- text always has the size of the line it is in ----------
  // When an edit joins two lines, types over a selection or drops text, the browser writes the old size, weight and colour onto the
  // text it moved. A note has no such styles (saving drops them), and they would outlast every later change of heading.
  const LOOK='span,font,b,strong,i,em,u,ins,s,del,strike,code,mark,a,sub,sup,br,p,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,pre'.split(',').map(tag=>tag+'[style]').join(',')+',font[color],font[size],font[face]';
  function clearLook(){for(const el of rich.querySelectorAll(LOOK))if(!fixed(el))for(const name of ['style','color','size','face'])el.removeAttribute(name);}
  // A block the browser put inside a heading or paragraph (an inserted table, a pasted list) moves out, between the lines around it, and
  // text it pulled into a code block beside the code goes into the code. Both are how the note is saved.
  const NESTED=':is(h1,h2,h3,h4,h5,h6,p) :is(h1,h2,h3,h4,h5,h6,p,ul,ol,blockquote,pre,table,hr)';
  function liftBlocks(){
    const next=()=>[...rich.querySelectorAll(NESTED)].find(el=>!fixed(el.parentElement)),beside=code=>[...code.parentElement.childNodes].filter(n=>n!==code&&!control(n)&&shows(n)&&!is(n,'img')&&!n.querySelector?.('img'));
    const pulled=[...rich.querySelectorAll('pre > code:first-of-type')].filter(code=>!fixed(code)&&beside(code).length);let inner=next();if(!inner&&!pulled.length)return;
    const ends=grips();
    for(;inner;inner=next()){if(!/^H\d/.test(inner.nodeName))inner.querySelectorAll('[data-editor-control=fold]').forEach(n=>n.remove());out(inner,inner.parentElement.closest(LINE));}
    for(const code of pulled)for(const n of beside(code)){const text=is(n,'code')?[...n.childNodes]:[n];if(follows(n,code))code.prepend(...text);else code.append(...text);if(is(n,'code'))n.remove();}
    if(!ends)return;
    // A caret right after an inserted table or page break gets a line there; the browser would type into the next paragraph.
    if(ends.every(end=>end.before===false&&is(end.at,'table,hr')&&rich.contains(end.at))){const at=ends[0].at;let line=at.nextElementSibling;if(!is(line,'p')||shows(line)&&leaves(line).some(n=>shown(n)&&n.nodeName!=='BR')){line=make('p');line.append(make('br'));at.after(line);}const end={at:leaves(line)[0],before:true};select([end,end]);return;}
    select(ends);
  }
  // Typing over a selection that ended in a heading leaves that heading with nothing but its fold arrow.
  function clearEmpty(){const at=getSelection()?.anchorNode;for(const h of rich.querySelectorAll('h1,h2,h3,h4,h5,h6'))if(!fixed(h)&&!h.contains(at)&&!leaves(h).length)h.remove();}
  // Code is saved as plain characters, so bold and the like cannot be kept in it and are not shown there either.
  function plainCode(){const marks=[...rich.querySelectorAll('pre :is(b,strong,i,em,u,ins,s,del,strike,mark,font)')].filter(n=>!fixed(n));if(!marks.length)return;const ends=grips();for(const n of marks)n.replaceWith(...n.childNodes);if(ends)select(ends);}
  // A selection from the first letter of a code block to a place below it takes the block's <code> along. What is left in the frame is saved
  // as plain text, so it stands in a paragraph; an empty frame goes. The front matter of a .md file never has a <code> and stays as it is.
  function clearCode(){
    const frames=[...rich.querySelectorAll('pre:not([data-md-front])')].filter(pre=>!fixed(pre)&&!pre.querySelector(':scope > code'));if(!frames.length)return;const ends=grips();
    for(const pre of frames){pre.querySelectorAll('[data-editor-control]').forEach(n=>n.remove());if(!shows(pre)&&!pre.contains(getSelection().anchorNode)){pre.remove();continue;}const p=retag(pre,'p');if(!leaves(p).length)p.append(make('br'));}
    if(ends)select(ends);
  }
  function tidy(over=false,all=false,left=null){clearLook();liftBlocks();clearCode();plainCode();if(over)clearEmpty();window.NoteMindWriting?.labels(all,left);}

  // `chosen` is the selection a menu was opened on; without one the style goes to the live selection.
  function apply(style,chosen=null){return NoteMindHistory.transaction(()=>applyStyle(style,chosen));}
  function applyStyle(style,chosen) {
    if(!styles.some(([id])=>id===style))return;
    if(!visual){applySource(style);return;}
    restoreCaret();const live=getSelection();if(chosen&&rich.contains(chosen.startContainer)&&rich.contains(chosen.endContainer)){live.removeAllRanges();live.addRange(chosen);}
    if(inTable())return;
    const existing=element()?.closest('pre');if(style==='pre'&&existing?.contains(live.anchorNode)&&existing.contains(live.focusNode)){NoteMindCode.decorate();update();return;}
    rich.querySelectorAll('[data-editor-control=fold]').forEach(n=>n.remove());
    // Behind text a typing shortcut just formatted, the caret stays there, so that what follows is typed without that format.
    const at=live.anchorNode,behind=live.isCollapsed&&(at.nodeType===1?at.childNodes[live.anchorOffset-1]:!live.anchorOffset&&at.previousSibling),held=is(behind,'[data-editor-control=caret]')&&behind;
    const ends=setBlocks(style,grips());if(held&&rich.contains(held))live.collapse(held.parentNode,[...held.parentNode.childNodes].indexOf(held)+1);else if(ends)select(ends);
    rich.querySelectorAll('ul,ol').forEach(list=>{if(!list.querySelector('li'))list.remove();});
    tidy();richChanged=true;markDirty();NoteMindWriting.decorate();update();
  }
  function items(range=null){const key=current(),disabled=inTable();return styles.filter(([id])=>!['ul','ol','task'].includes(id)).map(([id,label])=>({label,checked:key===id,disabled,labelStyle:/^h[1-6]$/.test(id)?{fontWeight:600,fontSize:[0,19,17,15,14,13,12][Number(id[1])],color:'var(--pal-heading-'+Math.min(3,Number(id[1]))+')'}:id==='pre'?{fontFamily:'Consolas, monospace'}:id==='blockquote'?{fontStyle:'italic',color:'color-mix(in srgb,var(--pal-heading-1) 70%,currentColor)'}:undefined,run:()=>apply(id,range)}));}
  button.onclick=()=>{const selection=getSelection(),range=visual&&selection?.rangeCount&&rich.contains(selection.anchorNode)?selection.getRangeAt(0).cloneRange():null,r=button.getBoundingClientRect();window.notemindMenu(items(range),r.left,r.bottom,{trigger:button,label:'Text style'});};
  // Plain typing changes no elements and needs no look at the page.
  let changed=false,over=false,all=false,left=null;const note=records=>{changed||=records.some(r=>r.type==='attributes'||[...r.addedNodes,...r.removedNodes].some(n=>!control(n)));},watch=new MutationObserver(note);
  watch.observe(rich,{childList:true,subtree:true,attributes:true,attributeFilter:['style','color','size','face']});
  for(const type of ['keydown','beforeinput','cut'])rich.addEventListener(type,()=>{over=!getSelection().isCollapsed;all=over&&!!window.NoteMindTyping?.whole();left=over?reached():null;},true);
  // The callout or code block a selection ends in when it starts above it.
  function reached(){const r=getSelection().getRangeAt(0);let box=null;for(let n=r.endContainer;n&&n!==rich;n=n.parentNode)if(is(n,'blockquote[data-callout],pre')&&!n.contains(r.startContainer))box=n;return box;}
  // First in line, so the other input listeners (saving, undo steps, the footer) see the tidied note.
  const settle=event=>{if(!visual||event.isComposing)return;note(watch.takeRecords());if(changed)tidy(over,all,left);changed=over=all=false;left=null;watch.takeRecords();};rich.addEventListener('input',settle,true);rich.addEventListener('compositionend',settle);
  document.addEventListener('selectionchange',update);source.addEventListener('select',update);source.addEventListener('keyup',update);source.addEventListener('click',update);rich.addEventListener('input',update);source.addEventListener('input',update);
  window.NoteMindStyles={apply,items,update};update();
})();
