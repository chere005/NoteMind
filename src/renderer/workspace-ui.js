(() => {
 const toolbar=$('toolbar'),more=$('writingTools');
 new ResizeObserver(()=>revealActiveTab()).observe($('documentTabs'));
 const icon=(name)=>({
  bold:'<text x="8" y="12.2" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="750">B</text>',
  italic:'<path d="M9.5 3h4M6.5 13h4M10.75 3l-3.5 10"/>',
  underline:'<path d="M5 3.5v3.75a3 3 0 0 0 6 0V3.5M3.5 13h9"/>',
  plus:'<path d="M8 3.25v9.5M3.25 8h9.5"/>',
  list:'<circle cx="3" cy="4" r=".75" fill="currentColor" stroke="none"/><circle cx="3" cy="8" r=".75" fill="currentColor" stroke="none"/><circle cx="3" cy="12" r=".75" fill="currentColor" stroke="none"/><path d="M6 4h7M6 8h7M6 12h7"/>',
  format:'<path d="m2 12 3.3-8 3.2 8M3.2 9h4.2M13.5 7.5V12m0-3.7c-.3-.5-.8-.8-1.5-.8-1.1 0-1.9.9-1.9 2.3S10.9 12 12 12c.7 0 1.2-.3 1.5-.8"/>',
  indent:'<path d="M8 4h5.5M8 8h5.5M8 12h5.5M3 3v10"/><path d="m4.5 6 2 2-2 2"/>',
  outdent:'<path d="M8 4h5.5M8 8h5.5M8 12h5.5M3 3v10"/><path d="m5.5 6-2 2 2 2"/>',
  pen:'<path d="m3 13 .65-2.7L10.2 3.75l2.05 2.05-6.55 6.55L3 13Z"/><path d="m8.85 5.1 2.05 2.05M3.8 10.2l2 2"/>',
  chevron:'<path d="m5.25 6.5 2.75 3 2.75-3"/>'
 }[name]);
 const svg=name=>'<svg class="wm-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icon(name)+'</svg>';
 const mod=/Mac/i.test(navigator.userAgent)?'Cmd':'Ctrl';
 const command=detail=>window.dispatchEvent(new CustomEvent('notemind-command',{detail}));
 const menu=(button,items,label)=>{const r=button.getBoundingClientRect();window.notemindMenu(items,r.left,r.bottom+3,{trigger:button,label});};
 const make=(id,label,image,items)=>{const button=document.createElement('button');button.id=id;button.className='bar-btn toolbar-menu';button.title=label;button.setAttribute('aria-label',label);button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');button.innerHTML=svg(image)+'<span class="bar-label-text">'+label+'</span><span class="menu-chevron" aria-hidden="true">'+svg('chevron')+'</span>';button.onclick=()=>menu(button,items(),label);return button;};
 const listItems=()=>[{label:'Bulleted List',icon:'list',run:()=>window.NoteMindStyles.apply('ul')},{label:'Numbered List',icon:'listnum',run:()=>window.NoteMindStyles.apply('ol')},{label:'Checklist',icon:'listcheck',run:()=>window.NoteMindStyles.apply('task')}];
 // Insert → Date uses Long Date until another format is chosen; the latest choice is the default for the rest of the session
 // (this window, never saved to disk).
 const dateSession='notemind.insertDateFormat';
 let dateChoice=null;
 const sessionDate=()=>{if(dateChoice)return dateChoice;try{return sessionStorage.getItem(dateSession);}catch{return null;}};
 const chooseDate=id=>{dateChoice=id;try{sessionStorage.setItem(dateSession,id);}catch{}};
 function dateItems(now=new Date(),insertion=null){
  const format=options=>new Intl.DateTimeFormat(undefined,options).format(now);
  const pad=n=>String(n).padStart(2,'0');
  const choices=[
   ['full','Full Date',format({dateStyle:'full'})],
   ['long','Long Date',format({dateStyle:'long'})],
   ['short','Short Date',format({dateStyle:'short'})],
   ['iso','ISO Date',`${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}`],
   ['date-time','Date and Time',format({dateStyle:'long',timeStyle:'short'})],
   ['time','Time',format({timeStyle:'short'})]
  ];
  const saved=sessionDate(),selected=choices.some(([id])=>id===saved)?saved:'long';
  const insert=text=>{const notes=window.NoteMindNotes;notes.insertTextFor(insertion||notes.captureInsertion(),text);};
  return choices.map(([id,label,text])=>({
   label,hint:text,checked:id===selected,format:id,insert:()=>insert(text),run:()=>{chooseDate(id);insert(text);}
  }));
 }
 const MARKDOWN_HIDDEN=new Set(['Citation…','Footnote…','Annotate Selection…','Page Break','Attachment…','Scan Pages…','Timeline…','Link to Notepad…','Highlight','Text Colour','Attachments…']);
 const plain=items=>window.NoteMindMode?.markdown()?items.filter(item=>!MARKDOWN_HIDDEN.has(item?.label)):items;
 function insertItems(insertion=null){return plain(insertItemsAll(insertion));}
 function insertItemsAll(insertion=null){
  const dates=dateItems(new Date(),insertion),date=dates.find(item=>item.checked);
  return [
   {label:'Citation…',run:()=>window.NoteMindReferences?.citation()},{label:'Footnote…',run:()=>window.NoteMindReferences?.footnote()},
   {label:'Annotate Selection…',disabled:!window.NoteMindReferences?.hasTextSelection?.(),run:()=>window.NoteMindReferences?.annotate()},
   {label:'Callout',submenu:['NOTE','TIP','IMPORTANT','WARNING','CAUTION'].map(kind=>({label:kind[0]+kind.slice(1).toLowerCase(),run:()=>window.NoteMindReferences?.callout(kind)}))},'-',
   {label:'Image…',icon:'image',run:()=>$('insertImage').click()},{label:'Table…',icon:'table',run:()=>$('insertTable').click()},
   {label:'Page Break',run:()=>window.NoteMindWriting.insertMarkdown('\n\n\\newpage\n\n')},{label:'Attachment…',run:()=>command('attachFiles')},{label:'Scan Pages…',icon:'camera',run:()=>command('scanPages')},'-',
   {label:'Date',hint:date.hint,title:`Insert ${date.hint}`,run:date.insert,submenu:dates},
   {label:'Timeline…',run:()=>window.NoteMindGraphicBlocks.create('timeline')},{label:'Link to Notepad…',icon:'link',run:()=>window.NoteMindLibrary.library({link:true,insertion})}
  ];
 }
 const formatItems=()=>plain(formatItemsAll());
 const formatItemsAll=()=>[
  {label:'Strikethrough',checked:visual&&rich.contains(getSelection()?.anchorNode)&&document.queryCommandState('strikeThrough'),run:()=>window.NoteMindFormat.commands.fmtStrike()},
  {label:'Inline Code',run:()=>window.NoteMindFormat.commands.fmtCode()},{label:'Highlight',run:()=>window.NoteMindWriting.format('highlight')},
  ...(window.NoteMindColour?.menuItem()||[]),
  ...window.NoteMindFormat.linkItems(),
  ...(!$('indentButton').getClientRects().length?['-',...['Indent','Outdent'].map(label=>({label,disabled:!window.NoteMindWriting.indentKind(),run:()=>window.NoteMindFormat.commands['fmt'+label]()}))]:[]),
  ...(getSelection()?.anchorNode?.parentElement?.closest('td,th')?['-',{label:'Table',submenu:window.NoteMindTables.items()}]:[]),'-',
  {label:'Collapse Headings',run:()=>window.NoteMindWriting.collapseAll(true)},{label:'Expand Headings',run:()=>window.NoteMindWriting.collapseAll(false)}
 ];
 const legacy=document.createElement('span');legacy.hidden=true;legacy.id='legacy-tools';
 for(const node of [...toolbar.children])if(node!==$('heading')&&node!==more&&!node.matches('[data-command=bold],[data-command=italic],[data-format=fmtUnderline],.grow'))legacy.append(node);
 toolbar.append(legacy);
 const textGroup=document.createElement('span');textGroup.className='toolbar-group text-tools';textGroup.setAttribute('role','group');textGroup.setAttribute('aria-label','Text formatting');
 const textTools=[$('heading'),toolbar.querySelector('[data-command=bold]'),toolbar.querySelector('[data-command=italic]'),toolbar.querySelector('[data-format=fmtUnderline]')];
 for(const button of textTools){button.classList.add('bar-btn','toolbar-control');textGroup.append(button);}
 for(const [button,name]of [[textTools[1],'bold'],[textTools[2],'italic'],[textTools[3],'underline']]){button.classList.add('toolbar-glyph');button.innerHTML=svg(name);}
 const list=make('listMenu','Lists','list',listItems),insert=make('insertMenu','Insert','plus',()=>insertItems(window.NoteMindNotes.captureInsertion())),grow=toolbar.querySelector('.grow');
 more.className='bar-btn toolbar-menu format-menu';more.title='Formatting options';more.setAttribute('aria-label','Formatting options');more.setAttribute('aria-haspopup','menu');more.setAttribute('aria-expanded','false');more.innerHTML=svg('format')+'<span class="bar-label-text">Format</span><span class="menu-chevron" aria-hidden="true">'+svg('chevron')+'</span>';more.onclick=()=>menu(more,formatItems(),'Formatting options');
 const tool=(id,label,image,run)=>{const button=document.createElement('button');button.id=id;button.className='bar-btn toolbar-icon';button.title=label;button.setAttribute('aria-label',label);button.innerHTML=svg(image);button.onmousedown=e=>e.preventDefault();button.onclick=run;return button;};
 const indentGroup=document.createElement('span');indentGroup.className='toolbar-group indent-tools';indentGroup.setAttribute('role','group');indentGroup.setAttribute('aria-label','Indent');
 indentGroup.append(tool('outdentButton','Outdent ('+mod+'+[)','outdent',()=>window.NoteMindFormat.commands.fmtOutdent()),tool('indentButton','Indent ('+mod+'+])','indent',()=>window.NoteMindFormat.commands.fmtIndent()));
 const drawing=tool('drawingButton','New drawing','pen',()=>command('newDrawing'));
 toolbar.prepend(textGroup,list,indentGroup,drawing,insert,more);toolbar.append(grow);
 for(const [selector,label,key]of [['[data-command=bold]','Bold','B'],['[data-command=italic]','Italic','I'],['[data-format=fmtUnderline]','Underline','U']]){const button=toolbar.querySelector(selector);button.title=label+' ('+mod+'+'+key+')';button.setAttribute('aria-label',label);}
 for(const button of toolbar.querySelectorAll('button'))if(!button.hasAttribute('aria-label'))button.setAttribute('aria-label',button.title||button.textContent.trim());
 function updateState(){const kind=window.NoteMindWriting?.indentKind?.();for(const id of ['indentButton','outdentButton'])$(id).disabled=!kind;for(const [selector,key]of [['[data-command=bold]','bold'],['[data-command=italic]','italic'],['[data-format=fmtUnderline]','underline']])toolbar.querySelector(selector)?.setAttribute('aria-pressed',String(!!(visual&&rich.contains(getSelection()?.anchorNode)&&document.queryCommandState(key))));}
 document.addEventListener('selectionchange',updateState);rich.addEventListener('input',updateState);source.addEventListener('input',updateState);source.addEventListener('keyup',updateState);source.addEventListener('mouseup',updateState);window.addEventListener('notemind-document',updateState);new MutationObserver(updateState).observe(rich,{attributes:true,attributeFilter:['hidden']});
 // The same keyboard rules apply in the main window and on the pen display.
 function installToolbarKeys(doc){const key=event=>{
  if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.isComposing)return;
  const target=event.target;if(target.closest('input,select,textarea,[contenteditable=true],.float-menu'))return;
  if(target.getAttribute('role')==='tab'&&['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){const group=target.closest('[role=tablist]'),tabs=[...group.querySelectorAll('[role=tab]')].filter(el=>el.getClientRects().length),at=tabs.indexOf(target),index=event.key==='Home'?0:event.key==='End'?tabs.length-1:(at+(event.key==='ArrowRight'?1:tabs.length-1))%tabs.length;event.preventDefault();event.stopPropagation();tabs[index]?.click();doc.defaultView.setTimeout(()=>group.querySelector('[role=tab][aria-selected=true]')?.focus(),0);return;}
  const button=target.closest('button');if(!button)return;
  if(['ArrowDown','ArrowUp'].includes(event.key)&&button.getAttribute('aria-haspopup')==='menu'){
   event.preventDefault();
   if(button.getAttribute('aria-expanded')!=='true')button.click();
   doc.defaultView.requestAnimationFrame(()=>{
    // Key repeats can already have advanced into a row or submenu before this frame.
    const active=doc.activeElement;
    if(active!==button&&!active?.matches('.float-menu:not(.sub)'))return;
    const rows=[...doc.querySelectorAll('.float-menu:not(.sub) > .float-row > button:not(:disabled)')];
    (event.key==='ArrowDown'?rows[0]:rows.at(-1))?.focus();
   });
   return;
  }
  const bar=target.closest('[role=toolbar]');if(!bar||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const controls=[...bar.querySelectorAll('button:not(:disabled),select:not(:disabled)')].filter(el=>el.getClientRects().length),at=controls.indexOf(button);if(at<0)return;
  event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?controls.length-1:(at+(event.key==='ArrowRight'?1:controls.length-1))%controls.length;controls[next]?.focus();
 };const dismiss=()=>doc.dispatchEvent(new doc.defaultView.Event('notemind-menu-dismiss'));doc.addEventListener('keydown',key);window.addEventListener('notemind-command',dismiss,true);return()=>{doc.removeEventListener('keydown',key);window.removeEventListener('notemind-command',dismiss,true)};}
 window.NoteMindToolbarKeys=installToolbarKeys;installToolbarKeys(document);
 window.NoteMindMenus={listItems,insertItems,dateItems,formatItems,noteItems:()=>plain([
  {label:'Save',hint:mod+'+S',onClick:()=>$('save').click()},{label:'Save As…',hint:mod+'+Shift+S',onClick:()=>$('saveAs').click()},
  {label:'Delete Notepad…',hint:mod+'+Backspace',danger:true,disabled:!!activeTab.placeholder,onClick:()=>command('deleteNote')},
  {label:'Export',submenu:[{label:'PDF…',onClick:()=>command('exportPDF')},{label:'Word…',onClick:()=>command('exportWord')}]},'-',
  {label:'Find in Notepad…',onClick:()=>command('findNote')},{label:'Tags and Pin…',onClick:()=>command('noteInfo')},{label:'Version History…',onClick:()=>command('versions')},{label:'Attachments…',onClick:()=>command('attachments')},
 ])};
})();
