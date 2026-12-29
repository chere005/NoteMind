(() => {
 const types={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp','image/bmp':'bmp','image/avif':'avif','image/svg+xml':'svg'};
 const openable=/\.(nm|wm|nmpr|wmpr|md|markdown|txt|py|c|h|cc|cpp|cxx|hpp|hh|rs|docx|pdf)$/i;
 let serial=0,internal=false;
 const readBase64=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
 const say=message=>{$('status').textContent=message;};
 // Markdown that no reader of a page sees (definitions, comments) travels in the page's comments and in these attributes. Only the app's
 // own page may carry it, so a page from elsewhere loses them before it is read.
 const HIDDEN=/^data-(?:nm-|md-|(?:footnote-source|info)$)/;
 function dropComments(root){const walk=root.ownerDocument.createTreeWalker(root,128),comments=[];while(walk.nextNode())comments.push(walk.currentNode);for(const comment of comments)comment.remove();return root;}
 function foreign(root){
  dropComments(root);
  for(const node of root.querySelectorAll('*'))for(const {name} of [...node.attributes])if(HIDDEN.test(name))node.removeAttribute(name);
  return root;
 }
 // Many pages show code in a <pre> without a <code>. It gets one, or its lines would run together. Lines that are blocks of
 // their own stay as they are, and a table cell cannot hold a code block.
 function codeLines(root){
  for(const pre of Array.from(root.querySelectorAll('pre')))if(!pre.closest('td,th')&&!pre.querySelector('code,table,pre,div,p,ul,ol')&&/\S/.test(pre.textContent)){
   for(const br of Array.from(pre.querySelectorAll('br')))br.replaceWith('\n');
   const code=root.ownerDocument.createElement('code');code.append(...pre.childNodes);pre.append(code);
  }
  return root;
 }
 // An HTML-only clipboard (no plain text beside it) becomes Markdown; pictures, scripts and styles are left out.
 // Google Docs puts a whole page into a <b> of normal weight, which is no bold.
 function markdownFromHtml(html){const parsed=new DOMParser().parseFromString(html,'text/html');parsed.querySelectorAll('b[style*="font-weight:normal"]').forEach(n=>n.replaceWith(...n.childNodes));parsed.querySelectorAll('script,style,img,iframe,object,link,meta').forEach(n=>n.remove());parsed.querySelectorAll('[data-image-source]').forEach(n=>n.removeAttribute('data-image-source'));return NoteMindDocument.toMarkdown(foreign(codeLines(parsed.body))).trim();}
 // Plain text says nothing of raised and lowered characters, so 10 to the 5th would come in as 105. Where the HTML beside it raises or lowers
 // some, the same characters of the text are written so. The lines of the HTML are looked up in the text one after the other, as a list or
 // a table adds signs of its own there; a line that is not found stays as it is.
 function raisedText(text,html){
  if(!text||!/<su[bp][\s>]|vertical-align:\s*su(?:b|per)/i.test(html))return text;
  const page=new DOMParser().parseFromString(html,'text/html').body,walk=page.ownerDocument.createTreeWalker(page,5),lines=[],bare=value=>value.replace(/[\s\u200b\ufeff]/g,'');let block=null;
  const height=node=>{const at=node.nodeName==='SUP'?'super':node.nodeName==='SUB'?'sub':node.style?.verticalAlign;return at==='super'||at==='sub'?at:'';};
  while(walk.nextNode()){
   const node=walk.currentNode;if(node.nodeType===1){if(node.nodeName==='BR')block=null;continue;}
   const letters=bare(node.data),parent=node.parentElement;if(!letters||parent.closest('script,style'))continue;
   const own=parent.closest('p,div,li,td,th,h1,h2,h3,h4,h5,h6,pre,blockquote,dt,dd,caption,body');if(own!==block){lines.push({text:'',raised:[]});block=own;}
   const line=lines.at(-1),from=line.text.length;line.text+=letters;
   let box=parent;while(box!==page&&!height(box))box=box.parentElement;
   if(box===page||box.querySelector('a,img')||box.closest('a,[data-notemind-footnote],[data-footnote-label]'))continue;
   const last=line.raised.at(-1);if(last?.box===box)last.to=line.text.length;else line.raised.push({box,from,to:line.text.length});
  }
  const places=[];let letters='';for(let i=0;i<text.length;i++)if(bare(text[i])){letters+=text[i];places.push(i);}
  let out='',copied=0,cursor=0,missed=0;
  for(const line of lines){
   const near=letters.slice(cursor,cursor+16+line.text.length).indexOf(line.text),at=near>=0?cursor+near:line.text.length>=12&&missed<100?letters.indexOf(line.text,cursor):-1;
   if(at<0){missed++;continue;}cursor=at+line.text.length;
   for(const {box,from,to} of line.raised){const first=places[at+from],end=places[at+to-1]+1;out+=text.slice(copied,first)+NoteMindDocument.raised(text.slice(first,end),height(box)==='super');copied=end;}
  }
  return out+text.slice(copied);
 }
 // Pictures from one Notepad's paste or drop go in one at a time, in order; a paste that arrives while an earlier one is still
 // reading continues at the earlier one's insertion point instead of capturing the same stale caret.
 const flights=new Map(),handled=new WeakSet();
 async function insertImages(files,target=window.NoteMindNotes.captureInsertion()){
  for(const file of files){
   const stem=(file.name||'pasted-image').replace(/\.[^.]+$/,'').replace(/[^a-zA-Z0-9._-]/g,'-')||'pasted-image';
   const blob=window.NoteMindPasteImage&&file.size>=window.NoteMindPasteImage.KEEP_BELOW?await window.NoteMindPasteImage.prepare(file):file,extension=types[blob.type]||types[file.type];
   if(!window.NoteMindNotes.insertAssetFor(target,'assets/'+Date.now()+'-'+(serial++)+'-'+stem+'.'+extension,await readBase64(blob)))return;
  }
 }
 function queueImages(files){
  const captured=window.NoteMindNotes.captureInsertion(),tab=captured.tab,busy=flights.get(tab),flight=busy||{target:captured,tail:null,count:0};
  flights.set(tab,flight);flight.count++;
  const run=busy?flight.tail.then(()=>insertImages(files,flight.target)):insertImages(files,flight.target);
  flight.tail=run.catch(()=>{});
  return run.finally(()=>{if(--flight.count===0&&flights.get(tab)===flight)flights.delete(tab);});
 }

 // Copying a selection that holds pictures, attachments or footnotes keeps them: the clipboard names a record of the selection's
 // Markdown and assets, and pasting copies those assets into the target Notepad under fresh names.
 const clipType='application/x-notemind-clip',countType='application/x-notemind-clip-files',clips=new Map();
 const hasPicture=()=>!!window.NoteMindPicture?.selected?.();
 function clipRange(){
  const picture=window.NoteMindPicture?.selected?.();
  if(picture){const range=document.createRange();range.selectNode(picture.closest('.graphics-pane')||picture);return range;}
  const selection=getSelection();
  if(!selection.rangeCount||selection.isCollapsed)return null;
  const range=selection.getRangeAt(0);
  return rich.contains(range.commonAncestorContainer)?range:null;
 }
 // Where Markdown names the file `name`, in a link or in a definition: the address ends at the bracket or, before a title, at a space.
 const literal=text=>text.replace(/[\\^$.*+?()[\]{}|]/g,'\\$&');
 const address=name=>{const link=NoteMindDocument.md.normalizeLink(name);return new RegExp('(\\(|\\]:[ \\t]*)<?(?:'+[...new Set([name,link,link.replace(/[()]/g,'\\$&')])].map(literal).join('|')+')>?(?=[)\\s]|$)','g');};
 // The footnote marks [^label] of a text; what stands in code is none.
 const eachMark=(text,run)=>text.replace(/(`+)(?!`)[^]*?[^`]\1(?!`)|\[\^([^\]\s]+)\]/g,(all,ticks,label)=>ticks?all:run(label)??all);
 const decoded=value=>{try{return decodeURIComponent(value||'');}catch{return value||'';}};
 // The Markdown of `holder` and its footnotes. A mark [^label] says nothing without its definition, which stands elsewhere in the note, and
 // another note may use the same label. So the definitions go along, and until it is pasted each mark has a name of its own. `standard`
 // is the Markdown for a Markdown file, which has no underline, highlight or colour and knows no footnote in the text itself, ^[…].
 function written(holder,token){
  const part=holder.cloneNode(true),marks=[...part.querySelectorAll('sup[data-footnote-label]')],inline=[...part.querySelectorAll('sup[data-notemind-footnote]')],notes=new Map(),HIDDEN='notemind-source:';
  const defined=new Map(marks.length||inline.length?[...rich.querySelectorAll('li[data-footnote-source]')].map(item=>[item.getAttribute('data-footnote-label'),item.getAttribute('data-footnote-source')]):[]);
  const name=label=>{
   if(!notes.has(label)){if(!defined.has(label))return null;const source=defined.get(label),note={name:token+'-'+notes.size,label,source};notes.set(label,note);note.body=named(source.slice(source.indexOf(']:')+2));}
   return notes.get(label).name;
  },named=text=>eachMark(text,label=>{const own=name(label);return own&&'[^'+own+']';});
  for(const mark of marks){const own=name(mark.getAttribute('data-footnote-label'));if(own)mark.setAttribute('data-footnote-label',own);}
  for(const mark of inline)mark.setAttribute('data-notemind-footnote',encodeURIComponent(named(decoded(mark.getAttribute('data-notemind-footnote')))));
  // A definition that lies in this part itself comes from the record too, or it would go in twice.
  if(defined.size){
   const walk=part.ownerDocument.createTreeWalker(part,128),comments=[];while(walk.nextNode())if(walk.currentNode.data.startsWith(HIDDEN))comments.push(walk.currentNode);
   for(const comment of comments){
    let lines='\n'+decoded(comment.data.slice(HIDDEN.length))+'\n';
    for(const [label,source] of defined)if(lines.includes('\n'+source+'\n')){name(label);lines=lines.replace('\n'+source+'\n','\n');}
    if(lines.trim())comment.data=HIDDEN+encodeURIComponent(lines.slice(1,-1)).replace(/-/g,'%2D');else comment.remove();
   }
  }
  const write=()=>NoteMindDocument.toMarkdown(part.innerHTML).trim(),markdown=write(),beyond=[...part.querySelectorAll('mark,u,ins,.nm-color')];let standard=markdown;
  const own=inline.map((mark,index)=>({name:token+'-t'+index,inline:true,body:' '+decoded(mark.getAttribute('data-notemind-footnote')).replace(/\s*\n\s*/g,' ')}));
  if(own.length||beyond.length){
   for(const node of beyond)node.replaceWith(...node.childNodes);
   inline.forEach((mark,index)=>{mark.removeAttribute('data-notemind-footnote');mark.setAttribute('data-footnote-label',own[index].name);});
   standard=write();
  }
  return {markdown,standard,flat:beyond.length>0,notes:[...notes.values(),...own]};
 }
 const ownAssets=list=>[...new Set(list)].filter(name=>Object.hasOwn(doc.assets,name));
 // A PDF, or a picture attached as a link with details of its own, is a file with its details; any other picture is only a picture.
 const isFile=name=>!NoteMindDocument.mime(name)||Object.keys(doc.meta?.attachments?.[name]||{}).length>0;
 // Makes the record of a part of this note and gives its token: `names` are its pictures, `files` its attached files.
 function record({markdown,standard,flat=false,notes=[],edges=['','']},names,files){
  const token=crypto.randomUUID(),clip={markdown,standard,flat,notes,edges,names,panes:{},widths:{},note:doc.id,ready:null,late:[],retry:null};
  // What was written on a PDF a moment ago is not in the note yet: it is taken now and joins the record when it is ready.
  const fill=value=>{
   const attachments=Object.fromEntries(files.map(name=>[name,{...value.meta?.attachments?.[name]}])),details=Object.values(attachments),has=list=>list.filter(name=>Object.hasOwn(value.assets,name));
   const all=[...names,...has(names.map(name=>name+'.json')),...files,...has([...details.map(info=>info.thumbnail),...details.flatMap(info=>Object.values(info.reference?.pages||{}).map(page=>page?.asset))])];
   clip.attachments=attachments;clip.assets=window.NoteMindDocumentSync?.copyAssets?window.NoteMindDocumentSync.copyAssets(value.assets,all):Object.fromEntries(all.map(name=>[name,value.assets[name]]));
  };
  fill(doc);
  for(const name of names){const pane=doc.meta?.graphicsPanes?.[name],width=doc.meta?.imageWidths?.[name];if(pane)clip.panes[name]={...pane};if(width)clip.widths[name]=width;}
  const references=window.NoteMindPDFReferences,sync=window.NoteMindDocumentSync;
  if(files.some(name=>/\.pdf$/i.test(name))&&references?.hasPending?.(activeTab)){
   // Each PDF by itself, so that one whose marks fail is known by name and leaves the others alone. `take` can be called again.
   const tab=activeTab,waiting=files.filter(name=>/\.pdf$/i.test(name)).map(name=>[name,{...doc,assets:sync?.copyAssets?.(doc.assets,[name])||{...doc.assets},meta:structuredClone(doc.meta||{})}]);
   const take=async([name,snapshot])=>{
    try{
     const value=await references.prepareSnapshot(tab,snapshot),info=value.meta?.attachments?.[name];if(!info)return null;
     clip.attachments[name]={...info};
     for(const page of Object.values(info.reference?.pages||{}))if(page&&Object.hasOwn(value.assets,page.asset))Object.defineProperty(clip.assets,page.asset,{value:value.assets[page.asset],enumerable:true,writable:true,configurable:true});
     sync?.copyHints?.(value.assets,clip.assets);return null;
    }catch{return [name,snapshot];}
   };
   const all=list=>clip.ready=Promise.all(list.map(take)).then(left=>{left=left.filter(Boolean);clip.late=left.map(([name])=>name);clip.retry=left.length?()=>all(left):null;clip.ready=null;});
    void all(waiting);
  }
  clips.set(token,clip);while(clips.size>8)clips.delete(clips.keys().next().value);
  return token;
 }
 // The record of `holder`, a copy of a part of the page. The visible text of a page says nothing of a picture, of an attachment's file or
 // of what a footnote says; a part with none of them needs no record and gets none.
 function keep(holder){
  const images=[...holder.querySelectorAll('img[data-asset]')].filter(image=>!image.closest('.attachment-card')),cards=[...holder.querySelectorAll('.attachment-card[data-attachment]')];
  const links=ownAssets([...holder.querySelectorAll('a[href]:not([data-attachment])')].map(link=>NoteMindDocument.resolveAssetName(link.getAttribute('href'),doc.assets)));
  const names=ownAssets([...images.map(image=>image.getAttribute('data-asset')),...links.filter(name=>!isFile(name))]),files=ownAssets([...cards.map(card=>card.getAttribute('data-attachment')),...links.filter(isFile)]).filter(name=>!names.includes(name));
  if(!names.length&&!files.length&&!holder.querySelector('sup[data-notemind-footnote],sup[data-footnote-label]'))return null;
  holder.querySelectorAll('[data-editor-control],button').forEach(node=>node.remove());
  const {markdown,standard,flat,notes}=written(holder,crypto.randomUUID()),inNotes=notes.map(note=>note.body).join('\n');
  // A footnote can name a file as well.
  if(inNotes.includes('('))for(const name of Object.keys(doc.assets))if(!names.includes(name)&&!files.includes(name)&&address(name).test(inNotes))(isFile(name)?files:names).push(name);
  // Spaces at the ends of a piece of a line belong to it.
  const edge=(node,space)=>node?.nodeType===3&&space.test(node.data)?' ':'';
  return record({markdown,standard,flat,notes,edges:[edge(holder.firstChild,/^[ \u00a0]/),edge(holder.lastChild,/[ \u00a0]$/)]},names,files);
 }
 const countOf=token=>{const clip=clips.get(token);return clip?clip.names.length+Object.keys(clip.attachments).length+clip.notes.length:0;};
 const marker=token=>'<div data-notemind-clip="'+token+'" data-notemind-files="'+countOf(token)+'">';
 // The Markdown view: its text goes to other programs as it is; the files it names go with the record, as from the page.
 function copySource(event){
  if(event.defaultPrevented||visual)return false;
  const {selectionStart:start,selectionEnd:end,value}=source;if(start===end)return false;
  const text=value.slice(start,end),codec=window.NoteMindMode?.markdown?.()?null:NoteMindDocument.metadata,found=[];
  currentText();   // what was typed in this view counts too
  // The page keeps the properties of pictures and links apart from the text; those at the top of the note stay text here.
  let body=codec?codec.fromSource(text,doc.meta||{},{assetNames:Object.keys(doc.assets)}).text:text;const front=/^---[ \t]*\r?\n[^]*?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[0];if(front&&!body.startsWith('---'))body=front+body;
  const read=tokens=>{for(const token of tokens||[]){if(token.type==='image')found.push(token.attrGet('src'));else if(token.type==='link_open')found.push(token.attrGet('href'));read(token.children);}};
  read(NoteMindDocument.md.parse(body,{notemindFootnotes:[]}));
  const own=ownAssets(found.map(name=>NoteMindDocument.resolveAssetName(name,doc.assets))),files=own.filter(isFile);if(!own.length)return false;
  const token=record({markdown:body,standard:body},own.filter(name=>!files.includes(name)),files);
  event.clipboardData.setData('text/plain',text);event.clipboardData.setData(clipType,token);event.clipboardData.setData(countType,String(countOf(token)));
  event.preventDefault();return true;
 }
 // `content`, taken out of `node` with `range`, in a copy of that node. A numbered list starts at the first item copied, so item 3 stays 3.
 function within(node,content,range){
  const shell=node.cloneNode(false);shell.append(content);
  if(node.tagName==='OL'){
   const items=[...node.children].filter(item=>item.tagName==='LI'),first=items.findIndex(item=>range.intersectsNode(item));
   if(first>0)shell.setAttribute('start',String((parseInt(node.getAttribute('start'),10)||1)+first));
  }
  return shell;
 }
 function copyPictures(event){
  if(event.defaultPrevented||!visual||rich.contentEditable!=='true')return false;
  const range=clipRange();if(!range)return false;
  // Items of a list and cells of a table are nothing without it.
  let part=range.cloneContents();for(let node=range.commonAncestorContainer;/^(?:[UO]L|TABLE|TBODY|THEAD|TR)$/.test(node.nodeName);node=node.parentNode)part=within(node,part,range);
  const holder=document.createElement('div');holder.appendChild(part);
  const token=keep(holder);if(!token)return false;
  // What goes to other programs holds what is seen; the hidden lines stay with the record. Without a picture that is the text the
  // browser itself would copy.
  // An attached file is its title there: nothing outside this note can follow a link to it.
  const seen=dropComments(holder.cloneNode(true)),plain=[...holder.querySelectorAll('img[data-asset]')].some(image=>!image.closest('.attachment-card'))?NoteMindDocument.toMarkdown(titles(seen.cloneNode(true)).innerHTML).trim().replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/\n{3,}/g,'\n\n').trim():getSelection().toString();
  event.clipboardData.setData('text/plain',plain);
  event.clipboardData.setData('text/html',marker(token)+seen.innerHTML+'</div>');
  event.clipboardData.setData(clipType,token);event.clipboardData.setData(countType,String(countOf(token)));
  event.preventDefault();
  return true;
 }
 // A picture that was cut leaves its note's file when that note is saved: the clip takes its own copy, for a paste after the note is closed.
 async function ownCut(clip){
  await clip.ready;const sync=window.NoteMindDocumentSync;
  for(const [name,data] of Object.entries(clip.assets))if(sync?.isRef?.(data))
   clip.assets[name]=await sync.withAssetBytes(clip.assets,name,{},bytes=>NoteMindGraphics.bytesBase64(bytes));
 }
 // The footnotes of `clip` that `markdown` names, for the note `into`: with their labels there, and the definitions that note does not have yet.
 function footnotes(clip,markdown,into){
  const marks=[],definitions=[],used=[],find=text=>{for(const note of clip.notes)if(!used.includes(note)&&text.includes('[^'+note.name+']')){used.push(note);find(note.body);}};find(markdown);
  if(!clip.notes.length)return {markdown,marks,definitions};
  const here=(into===doc?currentText():into.text||'').replace(/\r\n?/g,'\n'),same=!!into.id&&into.id===clip.note,labels=new Map();
  // The list on the page can still hold a footnote whose mark is gone; its label is not free, as saving takes the text from that list.
  const taken=new Set([...Array.from(here.matchAll(/\[\^([^\]\s]+)\]/g),match=>match[1]),...(into===doc&&visual?Array.from(rich.querySelectorAll('li[data-footnote-source]'),item=>item.getAttribute('data-footnote-label')):[])]);
  const has=note=>same?here.includes('[^'+note.label+']:'):('\n'+here+'\n').includes('\n'+note.source+'\n');
  // One that was cut along with the text around it goes back in, as other marks may need it.
  for(const note of same?clip.notes:[])if(!note.inline&&!has(note))find('[^'+note.name+']');
  let next=1;
  for(const note of used){
   let label=note.label;
   if(note.inline||!has(note)){if(note.inline||taken.has(label)&&!same){while(taken.has(String(next)))next++;label=String(next);}taken.add(label);definitions.push(note);}
   labels.set(note.name,label);marks.push(label);
  }
  const relabel=text=>{for(const [name,label] of labels)text=text.split('[^'+name+']').join('[^'+label+']');return text;};
  return {markdown:relabel(markdown),marks,definitions:definitions.map(note=>relabel('[^'+note.name+']:'+note.body))};
 }
 // What a record adds to the note `into`: its files under fresh names, and its Markdown and footnotes with those names. With `table` only
 // its first table.
 function fresh(clip,into=doc,table=false){
  const sync=window.NoteMindDocumentSync,assets={},graphics=[],attachments=[];
  // A Markdown file holds the pictures and files, and nothing the app knows about them (`terms` has said so).
  const plain=!!window.NoteMindMode?.of(into),same=!!into.id&&into.id===clip.note;
  let whole=plain?clip.standard:clip.markdown;if(table)whole=/^\|.*(?:\n\|.*)*/m.exec(whole)?.[0]||whole;
  const {markdown,marks,definitions}=footnotes(clip,whole,into),texts=[markdown,...definitions];
  const named=name=>{const extension=/\.[^./]+$/.exec(name)?.[0]||'',stem=name.replace(/^.*\//,'').replace(/\.[^.]+$/,'').replace(/^\d+-\d+-/,'').replace(/[^a-zA-Z0-9._-]/g,'-')||'image';return 'assets/'+Date.now()+'-'+(serial++)+'-'+stem+extension;};
  const carry=(name,next)=>{const data=assets[next]=clip.assets[name],chunks=sync?.assetChunks?.(clip.assets,name);if(chunks)sync.hint(assets,next,data,chunks);};
  // Gives the file its new name where the texts name it, or null when none does.
  const point=name=>{const next=named(name),place=address(name);let found=false;for(const index of texts.keys())texts[index]=texts[index].replace(place,(_,lead)=>{found=true;return lead+next;});return found?next:null;};
  for(const name of clip.names){
   const next=point(name);if(!next)continue;
   for(const suffix of plain?['']:['','.json'])if(Object.hasOwn(clip.assets,name+suffix))carry(name+suffix,next+suffix);
   let pane=clip.panes[name];
   // Strokes this version could not read are in the file of the note they were copied from: only that note can name them.
   if(pane?.ink&&!same&&!Object.hasOwn(clip.assets,name+'.json')){pane={...pane};delete pane.ink;}
   if(!plain&&(pane||clip.widths[name]))graphics.push({name:next,pane,width:clip.widths[name]});
  }
  // An attachment keeps its file in the note it was copied in. Any other note gets a copy of the file, of its preview and of what was
  // written on its pages; from then on each note has its own.
  for(const [name,{reference,inkId,...info}] of Object.entries(clip.attachments)){
   if(same&&Object.hasOwn(into.assets,name))continue;
   const next=point(name),preview=info.thumbnail,pages={};if(!next)continue;carry(name,next);if(plain)continue;delete info.thumbnail;
   if(preview&&Object.hasOwn(clip.assets,preview)){info.thumbnail=named(preview);carry(preview,info.thumbnail);}
   for(const [number,page] of Object.entries(reference?.pages||{}))if(page&&Object.hasOwn(clip.assets,page.asset)){const asset='assets/pdf-ink-'+crypto.randomUUID()+'.json';carry(page.asset,asset);pages[number]={asset,revision:page.revision};}
   if(same&&!reference?.pages){if(inkId)info.inkId=inkId;if(reference?.id)info.reference={...reference};}
   if(Object.keys(pages).length)info.reference={version:1,id:crypto.randomUUID(),sourceHash:reference.sourceHash,pages};
   attachments.push({name:next,info});
  }
  return {markdown:texts[0],marks,definitions:texts.slice(1),assets,graphics,attachments};
 }
 // After a part with footnotes went into the note: the definitions it lacks go to its end, and the page is drawn again, as the numbers and
 // the list of footnotes belong to all of it. Footnotes of the text itself only need their own list made again.
 function settle({marks,definitions}){
  if(visual&&!marks.length){window.NoteMindReferences?.refreshFootnotes();return;}
  const text=visual?currentText():source.value,start=text.trimEnd().length,line=text.includes('\r\n')?'\r\n':'\n';
  // Saving finds the definition of a mark in the old list as well, when the mark came back to its note.
  definitions=definitions.filter(definition=>!('\n'+text.replace(/\r\n?/g,'\n')+'\n').includes('\n'+definition+'\n'));
  const added=definitions.length?('\n\n'+definitions.join('\n\n')+(/\n$/.test(text)?'\n':'')).replace(/\n/g,line):text.slice(start);
  if(!visual){if(definitions.length){source.setRangeText(added,start,text.length,'preserve');markDirty();}return;}
  doc.text=text.slice(0,start)+added;
  window.NoteMindHistory.keepCaret(()=>{refreshEditor();window.NoteMindWriting.decorate();});markDirty();
 }
 const oneStep=run=>window.NoteMindHistory?.transaction?window.NoteMindHistory.transaction(run):run();
 // A paste can wait: for marks on their way, for an answer, or for a PDF to be drawn. Its place is found again then: the caret's, however much was
 // typed beside it. Null when that place is gone, as after Undo or another tab; the paste then goes to the end of its note.
 const noteOf=tab=>tab===activeTab?doc:tab.doc,textOf=tab=>tab===activeTab?currentText():tab.doc.text;
 function capturePlace(){const target=window.NoteMindNotes.captureInsertion();if(target)target.node=target.range?.startContainer||null;return target;}
 const inPlace=target=>!!target.node&&target.node!==rich&&rich.contains(target.node)&&target.range.startContainer===target.node;
 function locate(target){
  const text=textOf(target.tab),was=target.text;
  if(target.tab===activeTab&&visual){
   if(inPlace(target)){target.text=text;return true;}
   if(target.node===rich&&target.range?.startContainer===rich&&text===was)return true;
   target.range=null;return false;
  }
  if(typeof target.start!=='number')return false;
  if(text!==was){
   const limit=Math.min(text.length,was.length);let head=0,tail=0;while(head<limit&&text[head]===was[head])head++;while(tail<limit-head&&text[text.length-1-tail]===was[was.length-1-tail])tail++;
   const added=text.length-was.length,first=target.start>=was.length-tail&&target.start>head;
   if(first){target.start+=added;target.end+=added;}else if(target.end>head)return target.start=target.end=target.range=null,false;
   target.text=text;
  }
  return true;
 }
 // Where the next paste goes that was made at the same place while this one waited.
 function placeAfter(target){
  if(target.tab!==activeTab)return;target.text=currentText();
  if(visual){const selection=getSelection();target.range=selection.rangeCount&&rich.contains(selection.anchorNode)?selection.getRangeAt(0).cloneRange():null;target.node=target.range?.startContainer||null;}
 }
 // `now`: nothing happened since the place was captured.
 function insertClip(clip,target,now=false){
  const tab=target.tab;if(!tabs.includes(tab))throw Error('The Notepad it was pasted into is closed.');
  const found=now||locate(target),part=fresh(clip,noteOf(tab)),{markdown,marks:footnoteLabels,assets,graphics,attachments}=part,alone=!/\S/.test(markdown.replace(/!\[[^\]]*\]\([^)]*\)/g,''));
  // Part of a line goes into the line; a heading, a list and the like are blocks of their own.
  const blocks=alone||!found||/\n/.test(markdown)?[]:NoteMindDocument.md.parse(markdown,{notemindFootnotes:[]}),inline=blocks.length===3&&blocks[0].type==='paragraph_open';
  const text=inline?clip.edges[0]+markdown+clip.edges[1]:alone||!found?'\n\n'+markdown+'\n\n':markdown;
  if(tab!==activeTab){insertBehind(target,part,inline||alone||!found?text:'\n\n'+markdown+'\n\n');tell('Pasted into “'+NoteMindNames.name(tab.doc)+'”'+(found?'.':' at its end.'));return true;}
  return oneStep(()=>{
   if(!found&&visual){const line=document.createElement('p');line.append(document.createElement('br'));rich.append(line);target.range=document.createRange();target.range.setStart(line,0);target.range.collapse(true);richChanged=true;target.text=currentText();}
   const done=window.NoteMindNotes.insertMarkdownFor(target,text,{assets,graphics,attachments,inline,footnoteLabels});settle(part);if(waiting.has(tab))placeAfter(target);return done;
  });
 }
 // The same for a note that is no longer the one shown: its Markdown takes the part and its footnotes, in one step of its own history.
 function insertBehind(target,{assets,graphics,attachments,definitions},text){
  const N=window.NoteMindNotes,tab=target.tab,note=tab.doc,line=note.text.includes('\r\n')?'\r\n':'\n',own=value=>value.replace(/\n/g,line);
  if(tab.unavailable)throw Error('This Notepad could not be opened yet. '+tab.unavailable.message);
  if(Object.keys(assets).length||graphics.length||attachments.length)N.addFilesFor(target,{assets,graphics,attachments});else window.NoteMindHistory?.initialize(tab);
  const start=target.start??note.text.length,end=target.end??start,put=own(text),before=note.text.slice(0,start)+put,all=before+note.text.slice(end);
  note.text=definitions.length?all.trimEnd()+own('\n\n'+definitions.join('\n\n')+'\n'):all;
  tab.dirty=true;N.changed(tab);updateTitle();target.text=note.text;target.start=target.end=Math.min(before.length,note.text.length);target.range=null;
 }
 const plural=(count,one)=>count===1?'1 '+one:count+' '+one+'s',titleOf=(clip,name)=>clip.attachments[name]?.title||name.split('/').pop(),listed=names=>names.slice(0,4).join(', ')+(names.length>4?' and '+(names.length-4)+' more':'');
 const pagesOf=info=>Object.values(info?.reference?.pages||{}).filter(Boolean).length;
 // What was written on a file and is not in the record, because this version could not read it. What a PDF names as `notShown` goes along with it
 // into another Notepad: saving that one takes it from the note it was copied from.
 const unreadInk=clip=>[...clip.names.filter(name=>clip.panes[name]?.ink&&!Object.hasOwn(clip.assets,name+'.json')).map(name=>'a drawing'),...Object.entries(clip.attachments).filter(([,info])=>(info.inkId||info.reference?.id)&&!info.reference?.pages&&!window.NoteMindInkNotShown.hiddenInk(info)||Object.values(info.reference?.pages||{}).some(page=>page&&!Object.hasOwn(clip.assets,page.asset))).map(([name])=>titleOf(clip,name))];
 const holdsFiles=file=>!file||/\.(?:nm|wm|md|markdown)$/i.test(file);
 // What a paste of `clip` into the note `into` leaves behind, in lines for the question; null when it cannot go on at all. `cell` is a paste
 // into a table.
 function terms(clip,into,cell=false){
  const plain=!!window.NoteMindMode?.of(into),same=!!into.id&&into.id===clip.note,unread=same?[]:unreadInk(clip),late=clip.late.filter(name=>!(same&&Object.hasOwn(into.assets,name))),lines=[];
  if(unread.length)lines.push('What was written on '+listed(unread)+' could not be read and stays in the file of the note it was copied from.');
  if(late.length)lines.push('The newest marks on '+listed(late.map(name=>titleOf(clip,name)))+' could not be copied.');
  if(plain){
   const hidden=window.NoteMindInkNotShown.places(window.NoteMindInkNotShown.inkNotShown({meta:{attachments:clip.attachments}}));if(hidden)lines.push('Marks that this version cannot show are not in the PDF: '+hidden+'.');
   const drawings=clip.names.filter(name=>Object.hasOwn(clip.assets,name+'.json')).length,marked=Object.entries(clip.attachments).filter(([,info])=>pagesOf(info));
   if(drawings)lines.push((drawings===1?'The drawing becomes a picture; its strokes':'The '+drawings+' drawings become pictures; their strokes')+' can no longer be edited.');
   for(const [name,info] of marked)lines.push('The marks on '+plural(pagesOf(info),'page')+' of '+titleOf(clip,name)+' are drawn into the PDF and can no longer be edited.');
   const flat=[...(Object.keys(clip.widths).length?['The size of '+(Object.keys(clip.widths).length===1?'the picture':'the pictures')]:[]),...(clip.flat?[(Object.keys(clip.widths).length?'u':'U')+'nderline, highlight and colour']:[])];
   if(flat.length)lines.push(flat.join(' and ')+' cannot be kept.');
   if(cell&&marked.length){say('Paste '+listed(marked.map(([name])=>titleOf(clip,name)))+' outside the table.');return null;}
  }
  return lines;
 }
 const askTerms=(lines,tab)=>window.NoteMindAsk({title:tab===activeTab?'Paste':'Paste into “'+NoteMindNames.name(tab.doc)+'”',message:window.NoteMindMode?.of(noteOf(tab))?'A Markdown file cannot hold everything that was copied.':'Not everything that was copied can be pasted.',lines,go:'Paste Anyway'});
 // For a Markdown file: the same record with the marks drawn into its PDFs.
 async function withMarksDrawn(clip,done){
  const marked=Object.entries(clip.attachments).filter(([,info])=>pagesOf(info));if(!marked.length)return clip;
  const sync=window.NoteMindDocumentSync,next={...clip,assets:sync.copyAssets(clip.assets),attachments:{...clip.attachments}};
  for(const [name,info] of marked){const {reference,inkId,...rest}=info,drawn=await window.NoteMindAttachmentCopy.annotated(clip.assets,name,info);Object.defineProperty(next.assets,name,{value:drawn.assets[name],enumerable:true,writable:true,configurable:true});sync.copyHints(drawn.assets,next.assets);next.attachments[name]=rest;done.push(drawn);}
  return next;
 }
 // The marks that were on their way when `clip` was made: null when nothing is, or what to wait for. What failed is tried once more.
 const complete=clip=>clip.ready||clip.retry?.()||null;
 // The pastes that are not in yet, by Notepad. One made at the place of an earlier one goes in behind it.
 const waiting=new Map(),samePlace=(a,b)=>a.range&&b.range?a.range.startContainer===b.range.startContainer&&a.range.startOffset===b.range.startOffset:!a.range&&!b.range&&a.start===b.start&&a.text===b.text;
 function pasteClip(clip){
  const own=capturePlace(),tab=own.tab,earlier=waiting.get(tab)||[],before=earlier.findLast(item=>samePlace(item.target,own)),target=before?.target||own;
  const marked=()=>!!window.NoteMindMode?.of(noteOf(tab))&&Object.values(clip.attachments).some(pagesOf),failed=error=>tell('Nothing was pasted. '+error.message);
  const ready=complete(clip),lines=ready?null:terms(clip,noteOf(tab));
  if(!before&&lines&&!lines.length&&!marked()){try{insertClip(clip,target,true);}catch(error){failed(error);}return;}
  const open=()=>{if(!tabs.includes(tab))throw Error('The Notepad it was pasted into is closed.');};
  const run=async()=>{
   await before?.done;if(ready){say('Copying the newest marks…');await ready;}
   // The note can become a Markdown file while the question is open; then there is more to ask.
   for(let said='';;){
    open();const left=terms(clip,noteOf(tab));if(!left.length||left.join('\n')===said)break;
    if(!await askTerms(left,tab)){say('Ready');return;}said=left.join('\n');
   }
   if(!marked())return insertClip(clip,target);
   say('Drawing the marks into the PDF…');const drawn=[];
   try{insertClip(await withMarksDrawn(clip,drawn),target);}finally{for(const value of drawn)void window.NoteMindDocumentSync.releaseDocument?.(value);}
  };
  const item={target,done:null};waiting.set(tab,[...earlier,item]);
  item.done=run().catch(failed).finally(()=>{const rest=waiting.get(tab).filter(other=>other!==item);if(rest.length)waiting.set(tab,rest);else waiting.delete(tab);});
 }
 // A paste event is empty once it is over. For one that has to wait, its contents are read first; after `wait` says yes the same paste is made
 // again at its place, known to `mark` as one that has waited or was agreed to.
 const agreed=new WeakSet(),waited=new WeakSet(),saidYes=new WeakMap();   // `saidYes`: the lines of `terms` that were agreed to
 function back(place){
  const {tab}=place;if(!tabs.includes(tab))throw Error('The Notepad it was pasted into is closed.');if(tab!==activeTab)activateTab(tab);
  if(!visual){source.focus();if(place.source&&source.value===place.source.value)source.setSelectionRange(place.source.start,place.source.end);else source.setSelectionRange(source.value.length,source.value.length);return;}
  rich.focus();const selection=getSelection(),range=document.createRange();
  if(place.node===rich&&place.range.startContainer===rich||inPlace(place)){selection.removeAllRanges();selection.addRange(place.range);return;}
  range.selectNodeContents(rich);range.collapse(false);selection.removeAllRanges();selection.addRange(range);
 }
 function here(){const range=visual&&getSelection().rangeCount&&rich.contains(getSelection().anchorNode)?getSelection().getRangeAt(0).cloneRange():null;return {tab:activeTab,range,node:range?.startContainer||null,source:visual?null:{value:source.value,start:source.selectionStart,end:source.selectionEnd}};}
 function later(event,mark,wait,change){
  const data=event.clipboardData,place=here(),held=new Map([...data.types].filter(type=>type!=='Files').map(type=>[type,data.getData(type)]));change?.(held);const next={clipboardData:{types:[...held.keys()],files:[...data.files],getData:type=>held.get(type)||''},preventDefault(){}};
  handled.add(event);for(const set of [agreed,waited])if(set===mark||set.has(event))set.add(next);
  void wait().then(yes=>{
   if(!yes)return say('Ready');back(place);
   if(visual&&window.NoteMindTables?.paste(next)||paste(next))return;
   document.execCommand('insertText',false,next.clipboardData.getData('text/plain'));if(visual)richChanged=true;markDirty();
  }).catch(error=>tell('Nothing was pasted. '+error.message));
  return next;
 }
 const tell=text=>window.NoteMindFooter?.tell?window.NoteMindFooter.tell(text):say(text);
 rich.addEventListener('copy',event=>{copyPictures(event);});
 source.addEventListener('copy',event=>{copySource(event);});
 source.addEventListener('cut',event=>{if(!copySource(event))return;void ownCut([...clips.values()].at(-1)).catch(()=>{});document.execCommand('delete');markDirty();});
 // Text without a picture in it is removed as the browser's own cut would remove it.
 rich.addEventListener('cut',event=>{if(!copyPictures(event))return;void ownCut([...clips.values()].at(-1)).catch(()=>{});if(window.NoteMindImageGaps?.removeSelection?.()===false&&!getSelection().isCollapsed){document.execCommand('delete');richChanged=true;markDirty();}window.NoteMindReferences?.refreshFootnotes();});
 const insertHtml=html=>{const markdown=markdownFromHtml(html);if(markdown)window.NoteMindWriting.insertMarkdown(markdown);return !!markdown;};
 const tokenOf=data=>/data-notemind-clip="([\w-]+)"/.exec(data.getData('text/html'))?.[1]||data.getData(clipType),clipOf=data=>clips.get(tokenOf(data));
 // The files a copy of this app had, when its record is gone: another window, a restart or many newer copies.
 const goneFiles=data=>{if(!tokenOf(data)||clipOf(data))return 0;const html=data.getData('text/html');return Number(/data-notemind-files="(\d+)"/.exec(html)?.[1]??(data.getData(countType)||(html.match(/data-asset=|data-attachment=|data-footnote-label=/g)||[]).length));};
 const GONE='The pictures, files and footnotes of this copy are no longer available here. Copy them again in the note they come from.';
 // `root` with the title of each attached file in place of the link to it.
 function titles(root){
  for(const link of root.querySelectorAll('a[href]'))if(link.hasAttribute('data-attachment')||/^(?:\.\/)?assets\//i.test(link.getAttribute('href')))link.replaceWith(link.getAttribute('data-title')||link.textContent);
  return root;
 }
 // The same for Markdown, as the Markdown view copies it: pictures go, files leave their titles.
 const bareText=text=>text.replace(/(!?)\[((?:\\.|[^\[\]\\])*)\]\(<?(?:\.\/)?assets\/(?:\\.|[^()\\\n])*\)(?:\{[^{}\n]*\})?/gi,(_,picture,title)=>picture?'':title);
 const bare=held=>{if(held.has('text/plain'))held.set('text/plain',bareText(held.get('text/plain')));};
 // The page of a copy whose files are gone, without anything that would point at them.
 function withoutGone(html){
  const page=new DOMParser().parseFromString(html,'text/html');page.querySelectorAll('img[data-asset],sup[data-footnote-label]').forEach(node=>node.remove());
  return titles(page.body).innerHTML;
 }
 // Before a paste that can only take the text: what the clipboard has beside it is named, and the paste made again after a yes.
 function textOnly(event,reason){if(!event.clipboardData.getData('text/plain').trim()){handled.add(event);tell(reason);return;}later(event,agreed,()=>window.NoteMindAsk({title:'Paste',message:reason,go:'Paste Text Only'}),reason===GONE?bare:null);}
 const without=(clip,place)=>{const names=[...(clip.names.length?[plural(clip.names.length,'picture')]:[]),...Object.keys(clip.attachments).map(name=>titleOf(clip,name)),...(clip.notes.length?[plural(clip.notes.length,'footnote')]:[])];return names.length?place+' cannot hold '+listed(names)+'.':'';};
 const htmlOf=event=>{const html=event.clipboardData.getData('text/html');return goneFiles(event.clipboardData)?withoutGone(html):html;};
 // The pictures and files of a page from elsewhere, which its text does not hold.
 const leftOf=html=>{const pictures=(html.match(/<img\b/gi)||[]).length,files=(html.match(/data-attachment=/g)||[]).length;return [...(pictures?[plural(pictures,'picture')]:[]),...(files?[plural(files,'file')]:[])].join(' and ');};
 // True when the clipboard was handled here; plain text and single tables stay with the editor's own paste.
 function paste(event){
  const data=event.clipboardData,text=data.getData('text/plain'),html=htmlOf(event),images=[...data.files].filter(file=>types[file.type]);
  if(handled.has(event))return true;
  const clip=clipOf(data);
  if(clip&&holdsFiles(doc.path)){handled.add(event);pasteClip(clip);return true;}
  const reason=clip?without(clip,'A text file'):goneFiles(data)?GONE:'';
  if(reason&&!agreed.has(event)){textOnly(event,reason);return true;}
  const outside=!clip&&!tokenOf(data)&&(text||!images.length)&&leftOf(html);
  if(outside)setTimeout(()=>tell('Pasted the text without '+outside+' of the page. Copy a picture by itself to paste it.'));
  if(!text&&images.length){handled.add(event);queueImages(images).catch(error=>say(error.message));return true;}
  if(!text&&html)return insertHtml(html);
  const kept=visual?raisedText(text,html):text;
  if(kept!==text){handled.add(event);document.execCommand('insertText',false,kept);richChanged=true;markDirty();return true;}
  return false;
 }
 function caretAt(event){const range=document.caretRangeFromPoint?.(event.clientX,event.clientY);if(range&&rich.contains(range.startContainer)){const selection=getSelection();selection.removeAllRanges();selection.addRange(range);}}
 // Files dropped on the page: pictures go in, notes and documents open. Text dragged inside the editor moves as usual.
 function drop(event){
  const files=[...event.dataTransfer.files];
  if(files.length){
   event.preventDefault();if(event.currentTarget===rich)caretAt(event);
   const images=files.filter(file=>types[file.type]);
   if(images.length)queueImages(images).catch(error=>say(error.message));
   const refused=[];
   for(const file of files.filter(file=>!types[file.type])){const path=window.notemind.pathForFile?.(file);if(path&&openable.test(path))window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:path}));else refused.push(file.name||path||'a file');}
   if(refused.length)tell('Not added: '+listed(refused)+'. Use Attach Files… to put '+(refused.length===1?'it':'them')+' in this Notepad.');
   return;
  }
  if(internal){internal=false;return;}
  event.preventDefault();
  const text=event.dataTransfer.getData('text/plain'),html=event.dataTransfer.getData('text/html');
  if(event.currentTarget===rich)caretAt(event);
  if(text){if(visual)document.execCommand('insertText',false,raisedText(text,html));else source.setRangeText(text,source.selectionStart,source.selectionEnd,'end');richChanged=visual||richChanged;markDirty();}
  else if(html)insertHtml(html);
  const left=leftOf(html);if(left)tell('Put in the text without '+left+' of the page. Copy a picture by itself to paste it.');
 }
 const native=action=>{(visual?rich:source).focus();return window.notemind.editNative(action).catch(error=>say(error.message));};
 const selectAll=()=>visual&&rich.contentEditable==='true'?window.NoteMindPicture.selectAll():native('selectAll');
 window.addEventListener('notemind-command',event=>{
  if(event.detail!=='selectAll')return;
  if(document.activeElement===rich&&rich.contentEditable==='true')selectAll();
  else window.notemind.editNative('selectAll').catch(error=>say(error.message));
 });
 const hasSelection=()=>visual?!getSelection().isCollapsed||hasPicture():source.selectionStart!==source.selectionEnd;
 // The word under the pointer, when the spell checker does not know it.
 function misspelled(event,spelling){
  if(!visual||!window.notemind.spell||event.target.closest('[spellcheck=false]'))return null;
  const selection=getSelection();
  if(spelling?.word && selection.rangeCount && selection.toString()===spelling.word && rich.contains(selection.anchorNode)){
   return {word:spelling.word,range:selection.getRangeAt(0).cloneRange()};
  }
  const range=document.caretRangeFromPoint?.(event.clientX,event.clientY);if(!range||range.startContainer.nodeType!==3||!rich.contains(range.startContainer))return null;
  const text=range.startContainer.data,letter=/[\p{L}'’]/u;let start=range.startOffset,end=start;
  while(start>0&&letter.test(text[start-1]))start--;while(end<text.length&&letter.test(text[end]))end++;
  const word=text.slice(start,end);
  if(!word||(word!==spelling?.word&&!window.notemind.spell.misspelled(word)))return null;
  range.setEnd(range.startContainer,end);range.setStart(range.startContainer,start);
  return {range,word};
 }
 function items(event,spelling){
  const list=[],hit=misspelled(event,spelling);
  if(hit){
   const suggestions=spelling?.word===hit.word && spelling.suggestions?.length
    ? spelling.suggestions : window.notemind.spell.suggest(hit.word);
   for(const suggestion of suggestions.slice(0,5))list.push({label:suggestion,run:()=>{
    const {range,word}=hit;
    if(!rich.contains(range.startContainer)||range.toString()!==word)return;
    rich.focus();
    const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    document.execCommand('insertText',false,suggestion);richChanged=true;markDirty();
   }});
   if(!suggestions.length)list.push({label:'No suggestions',disabled:true});
   list.push({label:'Add to Dictionary',run:()=>window.notemind.addToDictionary(hit.word)},'-');
  }
  const selected=hasSelection();
  list.push({label:'Cut',disabled:!selected,run:()=>native('cut')},{label:'Copy',disabled:!selected,run:()=>native('copy')},
   {label:'Copy as Markdown',title:selected?'Copy the selection as Markdown':'Copy the whole Notepad as Markdown',run:copyMarkdown},
   {label:'Paste',run:()=>native('paste')},{label:'Select All',run:selectAll},'-');
  return list;
 }
 // Copy as Markdown: the selection, or the whole Notepad when nothing is selected. The rendered page uses the same Markdown the
 // Notepad saves; the source view copies its text as it is.
 function markdownToCopy(){
  if(!visual){const {selectionStart:start,selectionEnd:end,value}=source;return start!==end?value.slice(start,end):value;}
  const range=clipRange();
  if(!range)return currentText();
  // The selection keeps the blocks and styles around it (a list item stays a list item, a word in a heading or in bold keeps them).
  let content=range.cloneContents();
  for(let node=range.commonAncestorContainer;node&&node!==rich;node=node.parentNode){
   if(node.nodeType!==1)continue;
   content=within(node,content,range);
  }
  const holder=document.createElement('div');holder.append(content);
  holder.querySelectorAll('[data-editor-control],button').forEach(node=>node.remove());
  return NoteMindDocument.toMarkdown(holder.innerHTML).trim();
 }
 const escapeHtml=text=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
 async function copyMarkdown(){
  const text=markdownToCopy();
  try{await navigator.clipboard.writeText(text);}
  catch{await window.notemind.copyTable({text,html:'<pre>'+escapeHtml(text)+'</pre>'});}
  const named=(text.match(/\]\(<?(?:[^()\s/]+\.)?assets\//g)||[]).length;say('Copied as Markdown'+(named?'. The text names '+plural(named,'file')+' but does not hold '+(named===1?'it':'them')+'.':''));
 }
 for(const element of [rich,source]){
  element.addEventListener('dragover',event=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault();});
  element.addEventListener('drop',drop);
 }
 rich.addEventListener('dragstart',()=>{internal=true;});document.addEventListener('dragend',()=>{internal=false;});
 source.addEventListener('paste',event=>{if(paste(event))event.preventDefault();});
 let pendingMenu;
 function cancelMenu(){
  if(!pendingMenu)return;
  clearTimeout(pendingMenu.timer);
  pendingMenu=null;
 }
 for(const type of ['pointerdown','keydown'])window.addEventListener(type,cancelMenu,true);
 window.addEventListener('blur',cancelMenu);
 function finishMenu(spelling){
  if(!pendingMenu)return;
  const {event,tab}=pendingMenu;
  // A delayed native reply can belong to an earlier click in the same tab.
  if(spelling&&(Math.abs(spelling.x-event.clientX)>1||Math.abs(spelling.y-event.clientY)>1))return;
  cancelMenu();
  if(tab===activeTab&&visual&&event.target.isConnected)showEditorMenu(event,spelling);
 }
 window.notemind.onEditorSpelling?.(finishMenu);
 function editorMenu(event){
  cancelMenu();
  if(event.target.closest('img[data-asset]'))return;
  if(event.isTrusted && event.currentTarget===rich && event.target.isContentEditable && window.notemind.onEditorSpelling){
   // Let the native context-menu event reach main. Keep a fallback for hosts without a reply.
   const {target,currentTarget,clientX,clientY}=event;
   pendingMenu={tab:activeTab,event:{target,currentTarget,clientX,clientY},timer:setTimeout(finishMenu,250)};
   return;
  }
  event.preventDefault();
  showEditorMenu(event);
 }
 function showEditorMenu(event,spelling){
  const cell=event.target.closest('td,th'),footnote=event.target.closest('sup[data-notemind-footnote]');
  const entries=[...items(event,spelling),...window.NoteMindFormat.linkItems(event)];
  if(event.currentTarget===rich&&window.NoteMindColour?.hasSelection())entries.push('-',...window.NoteMindColour.menuItem());
  if(event.currentTarget===rich){
   const picture=window.NoteMindPicture,selection=picture.cleanupSelection(event.target);
   if(selection.length>1)entries.unshift({label:'Adjust Paper Cleanup…',run:()=>picture.adjustCleanup(selection)},'-');
  }
  if(footnote)entries.push('-',{label:'Edit Footnote…',run:()=>window.NoteMindReferences?.editFootnote(footnote)});
  if(cell)entries.push('-',...window.NoteMindTables.items(cell));
  window.notemindMenu(entries,event.clientX,event.clientY);
 }
 rich.addEventListener('contextmenu',editorMenu);
 source.addEventListener('contextmenu',editorMenu);
 window.NoteMindClipboard={keep,ownCut:token=>ownCut(clips.get(token)),marker,
  // Whether the paste stops here for now, as files of the copy are gone: asked once, then made again without them.
  goneFirst:event=>{if(agreed.has(event)||!goneFiles(event.clipboardData))return false;later(event,agreed,()=>window.NoteMindAsk({title:'Paste',message:GONE,go:'Paste Without Them'}),bare);return true;},htmlOf,
  // For a paste into table cells: null when no record is there, `stopped` while it waits, and when it must not go on.
  freshTable:event=>{const data=event.clipboardData,clip=clipOf(data);if(!clip)return null;
   if(!holdsFiles(doc.path)){const reason=without(clip,'A text file');if(reason&&!agreed.has(event)){textOnly(event,reason);return {stopped:true};}return fresh({...clip,names:[],attachments:{}},doc,true);}
   const ready=waited.has(event)?null:complete(clip);if(ready){say('Copying the newest marks…');later(event,waited,()=>ready.then(()=>true));return {stopped:true};}
   const lines=terms(clip,doc,true),tab=activeTab;if(!lines)return {stopped:true};
   if(lines.length&&saidYes.get(event)!==lines.join('\n')){saidYes.set(later(event,agreed,()=>askTerms(lines,tab)),lines.join('\n'));return {stopped:true};}
   return fresh(clip,doc,true);},
  // Code holds text only. `put` puts it in, at once or after the question what stays behind.
  asCode:(event,put)=>{const data=event.clipboardData,clip=clipOf(data),reason=clip?without(clip,'A code block'):goneFiles(data)?GONE:'';if(!reason)return put();if(!data.getData('text/plain').trim())return tell(reason);const place=here();
   void window.NoteMindAsk({title:'Paste',message:reason,go:'Paste Text Only'}).then(yes=>{if(yes){back(place);put();}}).catch(error=>tell('Nothing was pasted. '+error.message));},
  settle,oneStep,held:()=>[...clips.values()].map(clip=>clip.assets),paste,holds:event=>!!clipOf(event.clipboardData),insertHtml,drop,items,foreign,markdownFromHtml,markdownToCopy,copyMarkdown};
})();
