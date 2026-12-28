(() => {
 // File > Export as PDF…: the options, remembered, and a paginated preview at the chosen paper and margins.
 const stored=()=>{try{return JSON.parse(localStorage.getItem('notemind.pdfExport')||'{}');}catch{return {};}};
 const options=()=>({pageSize:'A4',orientation:'portrait',margin:'normal',imageSize:'original',customImageSize:'3',compression:'light',pageNumbers:false,clean:false,open:false,...stored()});
 const choose=(label,name,list)=>'<label>'+label+' <select data-k="'+name+'">'+list.map(([value,text])=>'<option value="'+value+'">'+text+'</option>').join('')+'</select></label>';
 const toggle=(label,name)=>'<label class="pdf-toggle"><input type="checkbox" data-k="'+name+'"> '+label+'</label>';
 const captureDocument=()=>window.NoteMindDocumentSync?.capture({...doc,text:currentText()})||structuredClone({...doc,text:currentText()});
 // What is still on its way into the note, the newest strokes of an open drawing and of an open PDF, goes in before the note is read.
 // True at once when there is nothing on its way: the export then holds the note as it is at the click.
 function prepare(){
  if(preparing){$('status').textContent='Still adding the newest strokes to the Notepad. The export opens after that.';return false;}   // a second click while the first one waits
  const promises=[];window.dispatchEvent?.(new CustomEvent('notemind-flush-drawings',{detail:{tabId:activeTab.id,promises}}));
  return !promises.length&&!window.NoteMindPDFReferences?.hasPending?.(activeTab)||hold(settle(activeTab,promises));
 }
 let preparing=false;
 async function hold(done){
  preparing=true;$('status').textContent='Adding the newest strokes to the Notepad…';
  try{return await done;}finally{preparing=false;$('status').textContent='Ready';}
 }
 // What `work` gives, or LATE when it has not ended after `limit` milliseconds: an export never waits for ever.
 const LATE={};
 async function within(work,limit){let timer;try{return await Promise.race([work,new Promise(resolve=>{timer=setTimeout(()=>resolve(LATE),limit);})]);}finally{clearTimeout(timer);}}
 async function settle(tab,promises,limit=30000){
  const until=Date.now()+limit,missing=[],stop=new AbortController();
  const drawings=await within(Promise.allSettled(promises),limit);if(!tabs.includes(tab))return false;
  if(drawings===LATE||drawings.some(result=>result.status==='rejected'||!result.value))missing.push('of the open drawing');
  const marks=await within(Promise.resolve(window.NoteMindPDFReferences?.prepareImport?.(tab,{signal:stop.signal})).then(()=>true,()=>LATE),Math.max(5000,until-Date.now()));stop.abort();if(!tabs.includes(tab))return false;
  if(marks===LATE)missing.push('of the open PDF');
  if(missing.length&&!await window.NoteMindAsk({title:'Export',message:'The newest strokes '+missing.join(' and ')+' could not be put into this Notepad.',go:'Export Without Them'}))return false;
  if(!tabs.includes(tab))return false;if(activeTab!==tab)activateTab(tab);return true;
 }
 // Properties of the note are never part of the page. The options say so, as asking each time would stop every note that has a tag.
 function propertiesNote(kind,value=doc){
  const tags=value.meta?.tags||[],top=value.meta?.frontMatter,front=typeof top==='string'?!!top.trim():!!top&&Object.keys(top).length>0||!!globalThis.NoteMindMode?.markdown?.()&&NoteMindDocument.markdownMode.layout(value.text).bodyStart>0;
  const names=[...(tags.length?['tags ('+tags.slice(0,6).join(', ')+(tags.length>6?', …':'')+')']:[]),...(front?['properties at the top of the note']:[])];
  if(!names.length)return null;const line=document.createElement('p');line.className='notes-muted';line.textContent='Not in the '+kind+': '+names.join(' and ')+'.';return line;
 }
 async function dialog(snapshot){
  const ownsSnapshot=snapshot===undefined;if(ownsSnapshot)snapshot=captureDocument();
  try{return await new Promise(resolve=>{
   const d=document.createElement('dialog');d.className='shell-dialog pdf-dialog';
   d.innerHTML='<h2>Export as PDF</h2><div class="pdf-layout"><div class="pdf-controls">'
    +choose('Paper','pageSize',[['A4','A4'],['Letter','Letter']])
    +choose('Orientation','orientation',[['portrait','Portrait'],['landscape','Landscape']])
    +choose('Margins','margin',[['normal','Normal (0.75 in)'],['narrow','Narrow (0.5 in)'],['none','None']])
    +choose('Picture size','imageSize',[['original','As in note'],['small','Small (2 in)'],['medium','Medium (3.25 in)'],['large','Large (5 in)'],['custom','Custom']])
    +'<label data-custom-size>Longest side (in) <input type="number" data-k="customImageSize" min="1" max="11" step="0.25"></label>'
    +choose('Picture compression','compression',[['none','None (largest file)'],['light','Light (best quality)'],['medium','Medium'],['strong','Strong (smallest file)']])
    +toggle('Page numbers (1 / N)','pageNumbers')+toggle('Remove picture backgrounds','clean')+toggle('Open after export','open')
    +'</div><div class="pdf-preview"><div class="pdf-frame"><div class="pdf-sheet"><iframe sandbox="allow-same-origin" scrolling="no" title="PDF page preview"></iframe><div class="pdf-folio"></div></div></div><div class="pdf-paging"><button data-back title="Previous page" aria-label="Previous page">‹</button><span class="pdf-note" role="status"></span><button data-forward title="Next page" aria-label="Next page">›</button></div></div></div>'
    +'<div class="dialog-actions"><button data-cancel title="Cancel PDF export">Cancel</button><button data-go title="Choose where to save the PDF">Export…</button></div>';
   const properties=propertiesNote('PDF',snapshot);if(properties)d.querySelector('.pdf-controls').append(properties);
   const value=options(),fields=[...d.querySelectorAll('[data-k]')],frame=d.querySelector('.pdf-frame'),sheet=d.querySelector('.pdf-sheet'),iframe=d.querySelector('iframe'),folio=d.querySelector('.pdf-folio'),note=d.querySelector('.pdf-note');
   for(const field of fields){if(field.type==='checkbox')field.checked=!!value[field.dataset.k];else field.value=value[field.dataset.k];}
   const read=()=>{const next={};for(const field of fields)next[field.dataset.k]=field.type==='checkbox'?field.checked:field.value;return next;};
   const request=next=>({pageSize:next.pageSize,landscape:next.orientation==='landscape',margin:next.margin,imageSize:next.imageSize,customImageSize:Number(next.customImageSize),compression:next.compression,pageNumbers:next.pageNumbers,clean:next.clean,open:next.open});
   const customRow=d.querySelector('[data-custom-size]'),showCustom=()=>{customRow.hidden=read().imageSize!=='custom';};
   const sync=window.NoteMindDocumentSync,html=new Map(),tokens=new Set(),retiring=new Set(),thumbnails=new Map();
   const back=d.querySelector('[data-back]'),forward=d.querySelector('[data-forward]');
   let serial=0,active=null,closed=false,page=0,pages=0,showPage,folioText='';
   function releasePreview(){
    const owner=active;active=null;
    if(owner){
     owner.controller.abort();
     for(const [image,source]of owner.sources)image.src=source;
     const done=owner.consumers.retire().then(()=>{if(owner.prepared)sync.releaseDocument?.(owner.prepared);});
     retiring.add(done);void done.finally(()=>retiring.delete(done));
    }
    return Promise.allSettled([...retiring]);
   }
   // Preview placeholders reserve the final image boxes. Index their columns once
   // per layout so paging only touches the pictures on the selected sheet.
   function picturesByPage(view,box){
    const pictures=new Map();
    if(!sync)return pictures;
    view.documentElement.scrollLeft=0;
    for(const img of view.querySelectorAll('img[data-asset]')){
     const r=img.getBoundingClientRect();
     if(r.width<=0||r.bottom<=0||r.top>=box.height)continue;
     const first=Math.max(0,Math.floor((r.left+0.5)/box.width));
     const last=Math.min(box.pages-1,Math.ceil((r.right-0.5)/box.width)-1);
     for(let index=first;index<=last;index++){
      if(!pictures.has(index))pictures.set(index,[]);
      pictures.get(index).push(img);
     }
    }
    return pictures;
   }
   async function loadPictures(images,clean,owner){
    if(!images)return;
    // One conversion per background setting at a time. After a burst of
    // paging, only the current page can submit another request to Main.
    const previous=thumbnails.get(clean);
    if(previous){await previous;if(active!==owner)return;}
    const names=[...new Set(images.map(img=>img.getAttribute('data-asset')))]
     .filter(name=>typeof snapshot.assets[name]==='string'||sync.isRef?.(snapshot.assets[name]));
    if(!names.length)return;
    const request=sync.call('previewImages',{id:snapshot.id,text:'',assets:sync.copyAssets(snapshot.assets,names),meta:{}},{clean});
    thumbnails.set(clean,request.catch(()=>{}));
    let prepared;
    try{prepared=await request;}finally{thumbnails.delete(clean);}
    if(active!==owner){sync.releaseDocument?.(prepared);return;}
    owner.prepared=prepared;
    await Promise.all(images.map(async img=>{
     const name=img.getAttribute('data-asset'),data=prepared.assets[name];
     if(!data)return;
     const lease=await NoteMindImagePreviews.leaseAsync(name,data,'image/png',{signal:owner.controller.signal});
     if(active!==owner){lease.release();return;}
     owner.sources.set(img,img.src);
     await owner.consumers.hold(lease,()=>{img.loading='eager';img.src=lease.url;return img.decode();});
    }));
   }
   const showError=error=>{note.textContent='Preview unavailable. '+error.message;};
   function save(next){try{localStorage.setItem('notemind.pdfExport',JSON.stringify(next));}catch{}}
   async function draw(next){
    const mine=++serial;
    releasePreview();showPage=null;back.disabled=forward.disabled=true;
    note.textContent='Preparing pages…';sheet.style.visibility='hidden';iframe.onload=null;
    const geometry=await window.notemind.pdfGeometry(request(next));if(mine!==serial)return;
    const px=inches=>Math.round(inches*96),width=px(geometry.width),height=px(geometry.height);
    const scale=Math.min(1,344/width,Math.max(240,(window.innerHeight||800)-210)/height);
    frame.style.width=Math.round(width*scale)+'px';frame.style.height=Math.round(height*scale)+'px';
    sheet.style.cssText='visibility:hidden;width:'+width+'px;height:'+height+'px;transform:scale('+scale+')';
    const m=geometry.margins;
    iframe.style.cssText='left:'+px(m.left)+'px;top:'+px(m.top)+'px;width:'+Math.floor(96*(geometry.width-m.left-m.right))+'px;height:'+Math.floor(96*(geometry.height-m.top-m.bottom))+'px';
    folio.style.bottom=Math.round(px(m.bottom)/2-6)+'px';
    const key=sync?'layout':next.clean;
    if(!html.has(key))html.set(key,(sync?sync.call('printHtml',snapshot,{preview:true}):window.notemind.printHtml(snapshot,{clean:next.clean})).then(markup=>{
     const token=/<meta name="notemind-print-assets" content="([a-f0-9-]{36})">/i.exec(markup)?.[1];
     if(token){if(closed)void window.notemind.releasePrintAssets?.(token).catch(()=>{});else tokens.add(token);}
     return markup;
    }));
    let markup;try{markup=await html.get(key);}catch(error){html.delete(key);throw error;}
    if(mine!==serial)return;
    iframe.onload=()=>{
     async function paginate(){
      const view=iframe.contentDocument;
      await view.fonts?.ready;
      if(mine!==serial)return;
      const box=window.NoteMindPageLayout(view,geometry,true);
      const truncated=!!view.querySelector('meta[name=notemind-preview-truncated]');
      const pictures=picturesByPage(view,box);
      pages=box.pages;
      showPage=index=>{
       releasePreview();
       const owner={controller:new AbortController(),consumers:NoteMindImagePreviews.consumerPool(),sources:new Map()};
       active=owner;page=Math.min(pages-1,Math.max(0,index));
       view.documentElement.scrollLeft=page*box.width;
       back.disabled=page===0;forward.disabled=page===pages-1;
       const current=read();
       folioText=(page+1)+(truncated?'':' / '+pages);
       folio.textContent=current.pageNumbers?folioText:'';
       note.textContent=truncated?'Page '+folioText+' · Partial preview':'Page '+(page+1)+' of '+pages;
       sheet.style.visibility='visible';
       void loadPictures(pictures.get(page),current.clean,owner).catch(error=>{
        if(active===owner){releasePreview();showError(error);}
       });
      };
      showPage(page);
     }
     void paginate().catch(error=>{if(mine===serial)showError(error);});
    };
    iframe.srcdoc=markup;
   }
   back.onclick=()=>showPage?.(page-1);
   forward.onclick=()=>showPage?.(page+1);
   d.addEventListener('keydown',event=>{
    if(event.target.tagName==='SELECT'||event.target.type==='number'||!showPage)return;
    if(event.key==='PageDown'||event.key==='ArrowRight'){event.preventDefault();forward.click();}
    if(event.key==='PageUp'||event.key==='ArrowLeft'){event.preventDefault();back.click();}
   });
   function refresh(key){
    const next=read();save(next);showCustom();
    // Compression changes the saved file, not the page layout.
    if(key==='open'||key==='compression'||key==='customImageSize'&&next.imageSize!=='custom')return;
    // Only zero margins need extra footer space. Cleaning replaces pixels in
    // the existing boxes when the preview uses separate thumbnail requests.
    if(showPage&&key==='pageNumbers'&&next.margin!=='none'){
     folio.textContent=next.pageNumbers?folioText:'';
     return;
    }
    if(showPage&&sync&&key==='clean'){showPage(page);return;}
    const promise=draw(next),mine=serial;
    promise.catch(error=>{if(mine===serial)showError(error);});
   }
   for(const field of fields)field.addEventListener('change',()=>refresh(field.dataset.k));
   let result=null;
   d.querySelector('[data-cancel]').onclick=()=>d.close();
   d.querySelector('[data-go]').onclick=()=>{result=request(read());d.close();};
   d.onclose=()=>{
    closed=true;serial++;showPage=null;
    const drained=releasePreview();
    for(const token of tokens)void window.notemind.releasePrintAssets?.(token).catch(()=>{});
    tokens.clear();html.clear();iframe.onload=null;iframe.srcdoc='';d.remove();
    void drained.then(()=>resolve(result));
   };
   document.body.append(d);d.showModal();showCustom();refresh();
  });}finally{if(ownsSnapshot)window.NoteMindDocumentSync?.releaseDocument?.(snapshot);}
 }
 async function exportPdf(){
  const ready=prepare();if(ready!==true&&!await ready)return;const snapshot=captureDocument();try{const chosen=await dialog(snapshot);if(!chosen)return;
  $('status').textContent='Exporting…';
  const file=await (window.NoteMindDocumentSync?window.NoteMindDocumentSync.call('exportDocument',snapshot,'pdf',chosen):window.notemind.exportDocument(snapshot,'pdf',chosen));
  $('status').textContent=file?'Exported '+file:'Ready';
  }finally{window.NoteMindDocumentSync?.releaseDocument?.(snapshot);}
 }
 window.addEventListener('notemind-command',e=>{if(e.detail==='exportPDF')action(exportPdf,{asked:true});});
 window.NoteMindPdf={dialog,exportPdf,prepare,propertiesNote};
})();
