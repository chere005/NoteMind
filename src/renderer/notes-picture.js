(() => {
 async function edit(img){
  const target=activeTab,original=img.dataset.asset,expected=doc.assets[original];if(!original||!expected)return;
  const release=NoteMindImagePreviews.pin(img);let image=img,pixels=null,d=null,shown=false,cleaned=false;
  const cleanup=()=>{if(cleaned)return;cleaned=true;if(pixels){pixels.width=0;pixels.height=0;pixels=null;}const preview=d?.querySelector('canvas');if(preview){preview.width=0;preview.height=0;}image=null;release();};
  try{
  await NoteMindImagePreviews.ensure(img);
  if(activeTab!==target||!img.isConnected||img.dataset.asset!==original||target.doc?.assets&&target.doc.assets[original]!==expected)return;
  d=document.createElement('dialog');d.className='shell-dialog picture-editor';
  d.innerHTML='<h2>Edit Picture</h2><p>Drag on the picture to select an area to crop.</p><div class="picture-preview"><canvas aria-label="Picture preview"></canvas></div><div class="picture-controls"><button type="button" data-act="left" title="Rotate picture 90° left">↶ Rotate left</button><button type="button" data-act="right" title="Rotate picture 90° right">↷ Rotate right</button><button type="button" data-act="crop" title="Keep only the selected area of the picture" disabled>Crop selection</button><button type="button" data-act="reset" title="Restore the original picture">Reset</button></div><div class="picture-controls"><label>Width <input data-width type="number" min="1" max="8192"></label><label>Height <input data-height type="number" min="1" max="8192"></label><label><input data-lock type="checkbox" checked> Keep proportions</label></div><p class="picture-message" role="status"></p><div class="dialog-actions"><button type="button" data-act="cancel" title="Close without applying picture edits">Cancel</button><button type="button" data-act="apply" title="Apply these picture edits to the Notepad" class="primary">Apply</button></div>';
  const canvas=d.querySelector('canvas'),ctx=canvas.getContext('2d'),width=d.querySelector('[data-width]'),height=d.querySelector('[data-height]'),lock=d.querySelector('[data-lock]'),crop=d.querySelector('[data-act=crop]'),message=d.querySelector('.picture-message');
  pixels=document.createElement('canvas');pixels.width=image.naturalWidth;pixels.height=image.naturalHeight;pixels.getContext('2d').drawImage(image,0,0);
  function replacePixels(next){const previous=pixels;pixels=next;previous.width=0;previous.height=0;}
  let selected=null,start=null,ratio=pixels.width/pixels.height;
  function dimensions(){width.value=pixels.width;height.value=pixels.height;ratio=pixels.width/pixels.height;}
  function draw(){canvas.width=pixels.width;canvas.height=pixels.height;ctx.drawImage(pixels,0,0);if(selected){ctx.save();ctx.strokeStyle='#1683ff';ctx.lineWidth=Math.max(2,canvas.width/300);ctx.setLineDash([ctx.lineWidth*3,ctx.lineWidth*2]);ctx.strokeRect(selected.x,selected.y,selected.width,selected.height);ctx.restore();}crop.disabled=!selected||selected.width<1||selected.height<1;}
  function point(e){const r=canvas.getBoundingClientRect();return {x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height};}
  const releaseCrop=()=>{const held=start;start=null;if(held&&canvas.hasPointerCapture?.(held.pointerId))try{canvas.releasePointerCapture(held.pointerId);}catch{}};
  canvas.onpointerdown=e=>{if(start||e.button!==0)return;start={pointerId:e.pointerId,point:point(e)};selected=null;canvas.setPointerCapture(e.pointerId);draw();};
  canvas.onpointermove=e=>{if(!start||start.pointerId!==e.pointerId)return;selected=NoteMindPictureGeometry.selection(start.point,point(e),canvas.width,canvas.height);draw();};
  canvas.onpointerup=e=>{if(!start||start.pointerId!==e.pointerId)return;selected=NoteMindPictureGeometry.selection(start.point,point(e),canvas.width,canvas.height);releaseCrop();draw();};
  const cancelCrop=e=>{if(!start||start.pointerId!==e.pointerId||e.type==='lostpointercapture'&&canvas.hasPointerCapture?.(e.pointerId))return;releaseCrop();selected=null;draw();};
  canvas.onpointercancel=cancelCrop;canvas.onlostpointercapture=cancelCrop;
  const rotate=angle=>{releaseCrop();const next=document.createElement('canvas'),size=NoteMindPictureGeometry.output(pixels.width,pixels.height,angle);next.width=size.width;next.height=size.height;const c=next.getContext('2d');c.translate(next.width/2,next.height/2);c.rotate(angle*Math.PI/180);c.drawImage(pixels,-pixels.width/2,-pixels.height/2);replacePixels(next);selected=null;dimensions();draw();};
  d.querySelector('[data-act=left]').onclick=()=>rotate(-90);d.querySelector('[data-act=right]').onclick=()=>rotate(90);
  crop.onclick=()=>{if(!selected||!selected.width||!selected.height)return;releaseCrop();const next=document.createElement('canvas');next.width=selected.width;next.height=selected.height;next.getContext('2d').drawImage(pixels,selected.x,selected.y,selected.width,selected.height,0,0,next.width,next.height);replacePixels(next);selected=null;dimensions();draw();};
  d.querySelector('[data-act=reset]').onclick=()=>{releaseCrop();const next=document.createElement('canvas');next.width=image.naturalWidth;next.height=image.naturalHeight;next.getContext('2d').drawImage(image,0,0);replacePixels(next);selected=null;dimensions();draw();};
  width.oninput=()=>{if(lock.checked&&Number(width.value)>0)height.value=Math.max(1,Math.round(Number(width.value)/ratio));};height.oninput=()=>{if(lock.checked&&Number(height.value)>0)width.value=Math.max(1,Math.round(Number(height.value)*ratio));};
  d.querySelector('[data-act=cancel]').onclick=()=>d.close();
  d.querySelector('[data-act=apply]').onclick=()=>{const w=Number(width.value),h=Number(height.value);if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>8192||h>8192||w*h>32000000){message.textContent='Choose whole-number dimensions up to 8192 pixels and 32 million pixels total.';return;}if(activeTab!==target||!img.isConnected||img.dataset.asset!==original||doc.assets[original]!==expected){message.textContent='The original picture is no longer open.';return;}const result=document.createElement('canvas');try{result.width=w;result.height=h;result.getContext('2d').drawImage(pixels,0,0,w,h);const data=result.toDataURL('image/png').split(',')[1],name=window.NoteMindAssetName.assetName('picture','png',doc?.assets);applyPixels(img,name,data);d.close();}finally{result.width=0;result.height=0;}};
  d.onclose=()=>{releaseCrop();cleanup();d.remove();};document.body.append(d);dimensions();draw();d.showModal();shown=true;
  }finally{if(!shown)cleanup();}
 }
 function applyPixels(img,name,data){applyPictureEdits([{img,name,data}]);}

 function applyPictureEdits(edits,{pruneOriginal=false}={}){
  const previousAssets=doc.assets,previousMeta=doc.meta,add={};
  const replacements=edits.map(({img,name,data})=>{
   const original=img.dataset.asset;
   const graphic=Object.hasOwn(doc.assets,original+'.json')?null:previousMeta?.graphicsPanes?.[original];
   const pane=graphic&&img.closest('.graphics-pane');
   add[name]=data;
   return {img,name,data,original,graphic,pane,width:previousMeta?.imageWidths?.[original]};
  });
  let remove=[],meta=previousMeta;
  if(pruneOriginal){
   // Serialize the new placements together so shared originals survive wherever they are still used.
   for(const {img,name} of replacements)img.dataset.asset=name;
   try{
    const text=NoteMindDocument.toMarkdown(rich.innerHTML);
    const pruned=NoteMindPruneReplacedAssets(NoteMindDocument.md,{...doc,text},replacements.map(item=>item.original));
    remove=pruned.removed;meta=pruned.meta;
   }finally{
    for(const {img,original} of replacements)img.dataset.asset=original;
   }
   window.NoteMindAssetAdmission?.admit(doc.assets,{add,remove,chunks:(owned,key)=>window.NoteMindDocumentSync?.assetChunks(owned,key)});
  }
  let imageWidths,graphicsPanes;
  for(const {name,width,graphic} of replacements){
   if(width){imageWidths??={...meta.imageWidths};imageWidths[name]=width;}
   if(graphic){graphicsPanes??={...meta.graphicsPanes};graphicsPanes[name]=graphic;}
  }
  if(imageWidths)meta={...meta,imageWidths};
  if(graphicsPanes)meta={...meta,graphicsPanes};
  let assets=previousAssets,restore=null;
  if(pruneOriginal){
   assets=window.NoteMindDocumentSync?.copyAssets(previousAssets)||{...previousAssets};
   for(const key of remove)delete assets[key];
   const attrs=['data-asset','src','width','height','loading','decoding'];
   restore=replacements.map(({img,pane})=>({
    img,pane,values:attrs.map(key=>[key,img.getAttribute(key)]),paneName:pane?.getAttribute('data-graphics-pane')
   }));
  }
  NoteMindHistory.transaction(()=>{
   doc.assets=Object.assign(assets,add);
   try{
    for(const {img,name,data,pane} of replacements){
     NoteMindImagePreviews.apply(img,name,data,'image/png');
     if(pane)pane.dataset.graphicsPane=name;
    }
   }catch(error){
    if(restore){
     doc.assets=previousAssets;
     for(const {img,pane,values,paneName} of restore){
      for(const [key,value] of values){if(value===null)img.removeAttribute(key);else img.setAttribute(key,value);}
      if(pane){if(paneName===null)pane.removeAttribute('data-graphics-pane');else pane.setAttribute('data-graphics-pane',paneName);}
     }
    }
    throw error;
   }
   doc.meta=meta;
   richChanged=true;markDirty();
  });
 }

 const cleanupDefaults=Object.freeze({paperColour:'white',backgroundCleanup:38,textLightness:12,highlightPickup:66,flattenPaper:true});
 let cleanupRequest=null;
 function canCleanInPlace(img){
  const name=img.dataset.asset;
  return rich.contentEditable==='true'&&rich.contains(img)&&/\.(?:png|jpe?g|webp|bmp|avif)$/i.test(name)&&
   !img.closest('.attachment-card')&&Object.hasOwn(doc.assets,name)&&!Object.hasOwn(doc.assets,name+'.json');
 }

 function paperPicture(img){
  const tab=activeTab,name=img.dataset.asset,sync=window.NoteMindDocumentSync;
  if(!tab||!rich.contains(img)||!Object.hasOwn(tab.doc.assets,name))throw Error('The original picture is no longer open.');
  return {tab,img,name,sync,data:tab.doc.assets[name],sidecar:tab.doc.assets[name+'.json'],identity:sync?.assetIdentity?.(tab.doc.assets,name)};
 }

 function confirmPaperPicture(picture,inPlace){
  const {tab,img,name,sync,data,sidecar,identity}=picture;
  if(!tabs.includes(tab)||inPlace&&(activeTab!==tab||img.dataset.asset!==name||!canCleanInPlace(img)))throw Error('The original picture is no longer open.');
  const assets=tab.doc.assets;
  const same=identity===undefined?assets[name]===data:Object.hasOwn(assets,name)&&sync.assetIdentity(assets,name)===identity;
  if(!same||assets[name+'.json']!==sidecar)throw Error('The original picture changed while it was being cleaned. Open it again to use the latest version.');
 }

 async function loadPaperBitmap(picture,signal){
  const {tab,img,name,sync,data}=picture;
  const maxPixels=16*1024*1024;
  const sizeError=()=>Error('This picture is too large to clean up safely.');
  // The note may show a display-size copy of a large picture: its reserved width and height are the original's.
  if(Math.max(img.naturalWidth,Number(img.getAttribute('width'))||0)*Math.max(img.naturalHeight,Number(img.getAttribute('height'))||0)>maxPixels)throw sizeError();
  let bitmap;
  try{
   if(sync?.withAssetBytes){
    const assets=sync.copyAssets(tab.doc.assets,[name]);
    const mime=sync.isRef(data)?sync.info(assets,name).mime:NoteMindDocument.mime(name);
    if(!mime?.startsWith('image/'))throw Error('The original picture is unavailable.');
    await sync.withAssetBytes(assets,name,{signal},async bytes=>{
     bitmap=await createImageBitmap(new Blob([bytes],{type:mime}));
    });
   }else{
    const image=new Image();image.src=assetUrl(name);await image.decode();
    signal.throwIfAborted();
    bitmap=await createImageBitmap(image);
   }
   signal.throwIfAborted();
   if(bitmap.width*bitmap.height>maxPixels)throw sizeError();
   return bitmap;
  }catch(error){bitmap?.close();throw error;}
 }

 function cleanedImageURL(blob,signal){
  signal.throwIfAborted();
  if(blob.size>64*1024*1024)throw Error('The cleaned picture is too large.');
  return new Promise((resolve,reject)=>{
   const reader=new FileReader();
   const abort=()=>reader.abort();
   reader.onload=()=>resolve(reader.result);
   reader.onerror=()=>reject(reader.error||Error('The cleaned picture could not be read.'));
   reader.onabort=()=>reject(signal.reason);
   reader.onloadend=()=>signal.removeEventListener('abort',abort);
   reader.readAsDataURL(blob);
   signal.addEventListener('abort',abort,{once:true});
  });
 }

 async function cleanedPicture(result,signal){
  const url=await cleanedImageURL(result.blob,signal);
  return {name:window.NoteMindAssetName.assetName('picture','png',doc?.assets),data:url.slice(url.indexOf(',')+1)};
 }

 function applyPaperCleanup(edits,signal){
  signal.throwIfAborted();
  for(const {picture} of edits)confirmPaperPicture(picture,true);
  applyPictureEdits(edits.map(({picture,name,data})=>({img:picture.img,name,data})),{pruneOriginal:true});
  document.getElementById('status').textContent=edits.length===1?'Paper cleaned.':edits.length+' pages cleaned.';
 }

 async function cleanPicture(picture,paperColour,options,signal,maxEdge){
  const full=await loadPaperBitmap(picture,signal);
  let bitmap=full;
  try{
   if(maxEdge&&Math.max(full.width,full.height)>maxEdge){
    const scale=maxEdge/Math.max(full.width,full.height);
    bitmap=await createImageBitmap(full,{
     resizeWidth:Math.max(1,Math.round(full.width*scale)),resizeHeight:Math.max(1,Math.round(full.height*scale)),resizeQuality:'high'
    });
    full.close();
   }
   signal.throwIfAborted();
   return await NoteMindPaperCleanup.clean(bitmap,paperColour,{...options,signal});
  }finally{bitmap.close();}
 }

 async function cleanOnce(img,paperColour,inPlace){
  const picture=paperPicture(img);
  confirmPaperPicture(picture,inPlace);
  cleanupRequest?.abort();
  const controller=new AbortController();
  cleanupRequest=controller;
  const {signal}=controller;
  try{
   const result=await cleanPicture(picture,paperColour,inPlace?cleanupDefaults:null,signal);
   if(inPlace){
    const replacement=await cleanedPicture(result,signal);
    applyPaperCleanup([{picture,...replacement}],signal);
    rich.focus({preventScroll:true});
    return;
   }
   const url=await cleanedImageURL(result.blob,signal);
   signal.throwIfAborted();
   confirmPaperPicture(picture,false);
   const {tab,name,data,identity}=picture,graphic=tab.doc.meta?.graphicsPanes?.[name];
   window.dispatchEvent(new CustomEvent('tablet-edit-image',{detail:{url,paperColour,private:!!tab.doc.sealed,target:{
    tabId:tab.id,assetName:name,inkOnly:graphic?.inkOnly===true,docked:graphic?.docked,
    ...(identity===undefined?{expectedData:data}:{expectedIdentity:identity})
   }}}));
   if(document.getElementById('pane').hidden)document.getElementById('paneToggle').click();
  }catch(error){if(!signal.aborted)throw error;}
  finally{if(cleanupRequest===controller)cleanupRequest=null;}
 }

 function adjustCleanup(selection){
  const images=Array.isArray(selection)?[...new Set(selection)]:[selection];
  if(!images.length)return;
  const pictures=images.map(paperPicture),batch=pictures.length>1;
  for(const picture of pictures)confirmPaperPicture(picture,true);
  cleanupRequest?.abort();
  const controller=new AbortController();
  cleanupRequest=controller;
  const {signal}=controller;
  const dialog=document.createElement('dialog');
  dialog.className='shell-dialog picture-editor paper-cleanup-dialog';
  dialog.dataset.paperCleanup='';
  if(batch)dialog.dataset.cleanupBatch='';
  dialog.setAttribute('aria-labelledby','paper-cleanup-title');
  dialog.innerHTML=`
   <header class="cleanup-heading">
    <h2 id="paper-cleanup-title">Adjust Paper Cleanup</h2>
    <label>Paper color <select name="paperColour"></select></label>
   </header>
   <div class="cleanup-previews">
    ${batch?'<div class="cleanup-thumbnails" data-cleanup-thumbnails role="group" aria-label="Cleaned page previews"></div>':''}
    <div class="picture-preview"><img data-cleanup-preview alt="Cleaned picture preview" hidden></div>
   </div>
   <div class="cleanup-sliders">
    <label>Background cleanup <output for="paper-cleanup-strength"></output>
     <input type="range" id="paper-cleanup-strength" name="backgroundCleanup" min="0" max="100" autofocus>
     <span class="cleanup-scale"><span>Gentle</span><span>Strong</span></span>
    </label>
    <label>Text lightness <output for="paper-cleanup-text"></output>
     <input type="range" id="paper-cleanup-text" name="textLightness" min="0" max="100">
     <span class="cleanup-scale"><span>Dark</span><span>Light</span></span>
    </label>
    <label>Highlight pickup <output for="paper-cleanup-highlight"></output>
     <input type="range" id="paper-cleanup-highlight" name="highlightPickup" min="0" max="100">
     <span class="cleanup-scale"><span>Less</span><span>More</span></span>
    </label>
   </div>
   <p class="picture-message" role="status"></p>
   <div class="dialog-buttons">
    <button type="button" data-cleanup-cancel>Cancel</button>
    <button type="submit" data-cleanup-apply disabled>${batch?'Apply to '+pictures.length+' Pages':'Apply to Picture'}</button>
   </div>`;
  const preview=dialog.querySelector('[data-cleanup-preview]'),message=dialog.querySelector('[role=status]');
  const apply=dialog.querySelector('[data-cleanup-apply]');
  const paper=dialog.querySelector('select[name=paperColour]');
  for(const {value,label} of window.NoteMindTabletPaper.colours)paper.add(new Option(label,value));
  paper.value=cleanupDefaults.paperColour;
  let darkPaper=paper.value==='dark';
  const grid=dialog.querySelector('[data-cleanup-thumbnails]'),visible=new Set(),tiles=[];
  let selectedPage=0;
  const fields=[...dialog.querySelectorAll('input[type=range]')];
  const textLightness=dialog.querySelector('[name=textLightness]');
  for(const field of fields)field.value=cleanupDefaults[field.name];
  if(batch){
   const labels=pictures.map(({img},index)=>'Page '+(index+1)+(img.alt?.trim()?' — '+img.alt.trim():''));
   for(const [index,picture] of pictures.entries()){
    const button=document.createElement('button'),image=document.createElement('img'),number=document.createElement('span');
    button.type='button';button.dataset.cleanupThumbnail=String(index);button.title=labels[index];
    button.setAttribute('aria-label',labels[index]);button.setAttribute('aria-pressed',String(index===0));button.tabIndex=index===0?0:-1;
    image.alt='';image.hidden=true;number.textContent=String(index+1);
    button.append(image,number);grid.append(button);
    button.onclick=()=>changePage(index);
    tiles.push({picture,button,image,url:null,done:false});
   }
  }
  let original,previewJob,timer,url,previewResult,currentSettings,applying=false,previewTail=Promise.resolve();
  function updateValues(){
   for(const field of fields){
    const value=field.value+'%';
    field.parentElement.querySelector('output').value=value;
    field.setAttribute('aria-valuetext',value);
   }
  }
  const options=()=>({...cleanupDefaults,paperColour:paper.value,...Object.fromEntries(fields.map(field=>[field.name,field.valueAsNumber]))});
  function resetThumbnails(){
   for(const tile of tiles){
    if(tile.url)URL.revokeObjectURL(tile.url);
    tile.url=null;tile.done=false;tile.image.hidden=true;
    tile.image.removeAttribute('src');delete tile.button.dataset.cleanupThumbnailState;
   }
  }
  async function largePreview(picture,settings,job){
   try{
    confirmPaperPicture(picture,true);
    let result;
    if(batch)result=await cleanPicture(picture,settings.paperColour,settings,job.signal);
    else{
     if(!original)original=await loadPaperBitmap(picture,job.signal);
     const bitmap=await createImageBitmap(original);
     result=await NoteMindPaperCleanup.clean(bitmap,settings.paperColour,{...settings,signal:job.signal});
    }
    if(job.signal.aborted||signal.aborted)return;
    confirmPaperPicture(picture,true);
    const next=URL.createObjectURL(result.blob);
    if(url)URL.revokeObjectURL(url);
    url=next;preview.src=url;preview.hidden=false;
    previewResult={name:picture.name,result,settings};message.textContent='';apply.disabled=false;
   }catch(error){
    if(!job.signal.aborted&&!signal.aborted){preview.hidden=true;message.textContent=error.message;}
   }
  }
  async function runPreview(picture,settings,job){
   try{
    if(job.signal.aborted)return;
    if(picture)await largePreview(picture,settings,job);
    while(!job.signal.aborted&&!signal.aborted){
     const tile=[...visible].find(item=>!item.done);
     if(!tile)return;
     try{
      confirmPaperPicture(tile.picture,true);
      const result=await cleanPicture(tile.picture,settings.paperColour,settings,job.signal,260);
      if(job.signal.aborted||signal.aborted)return;
      confirmPaperPicture(tile.picture,true);
      tile.url=URL.createObjectURL(result.blob);tile.image.src=tile.url;tile.image.hidden=false;
      tile.button.dataset.cleanupThumbnailState='ready';
     }catch{
      if(job.signal.aborted||signal.aborted)return;
      tile.button.dataset.cleanupThumbnailState='unavailable';
     }
     tile.done=true;
    }
   }finally{
    if(previewJob===job)previewJob=null;
   }
  }
  function queuePreview(picture){
   const job=new AbortController(),settings=currentSettings;
   previewJob=job;
   // Wait for any non-cancellable bitmap decode before starting the next worker.
   previewTail=previewTail.then(()=>runPreview(picture,settings,job));
  }
  const observer=batch?new IntersectionObserver(entries=>{
   for(const entry of entries){
    const tile=tiles[Number(entry.target.dataset.cleanupThumbnail)];
    if(entry.isIntersecting)visible.add(tile);else visible.delete(tile);
   }
   if(currentSettings&&!previewJob&&!applying&&!signal.aborted&&[...visible].some(tile=>!tile.done))queuePreview();
  },{root:grid}):null;
  function schedulePreview(settingsChanged){
   updateValues();
   clearTimeout(timer);
   previewJob?.abort();
   previewResult=null;currentSettings=null;
   if(settingsChanged)resetThumbnails();
   apply.disabled=true;
   if(applying||signal.aborted)return;
   const picture=pictures[selectedPage];
   message.textContent=original?'Updating preview…':'Preparing preview…';
   timer=setTimeout(()=>{currentSettings=options();queuePreview(picture);},150);
  }
  function changePage(index){
   if(index===selectedPage)return;
   const old=tiles[selectedPage].button,next=tiles[index].button;
   old.setAttribute('aria-pressed','false');old.tabIndex=-1;
   next.setAttribute('aria-pressed','true');next.tabIndex=0;
   selectedPage=index;preview.hidden=true;schedulePreview(false);
  }
  grid?.addEventListener('keydown',event=>{
   if(event.defaultPrevented||event.isComposing||event.ctrlKey||event.metaKey||event.altKey||applying||!event.target.matches('[data-cleanup-thumbnail]'))return;
   const layout=getComputedStyle(grid);
   const columns=layout.display==='grid'?layout.gridTemplateColumns.split(' ').length:1;
   const offsets={ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns};
   if(!Object.hasOwn(offsets,event.key)&&event.key!=='Home'&&event.key!=='End')return;
   event.preventDefault();
   const index=event.key==='Home'?0:event.key==='End'?tiles.length-1:
    Math.max(0,Math.min(tiles.length-1,Number(event.target.dataset.cleanupThumbnail)+offsets[event.key]));
   changePage(index);
   tiles[index].button.focus({preventScroll:true});
   tiles[index].button.scrollIntoView({block:'nearest',inline:'nearest'});
  });
  for(const field of fields)field.oninput=()=>schedulePreview(true);
  paper.onchange=()=>{
   const dark=paper.value==='dark';
   // Preserve the distance from the paper's lightness when switching between light and dark paper.
   if(dark!==darkPaper)textLightness.valueAsNumber=100-textLightness.valueAsNumber;
   darkPaper=dark;
   schedulePreview(true);
  };
  dialog.querySelector('[data-cleanup-cancel]').onclick=()=>controller.abort();
  dialog.oncancel=event=>{event.preventDefault();controller.abort();};
  apply.onclick=async()=>{
   if(!previewResult||applying||signal.aborted)return;
   const selectedPreview=previewResult,processed=new Map(),edits=[];
   applying=true;apply.disabled=true;
   paper.disabled=true;
   for(const field of fields)field.disabled=true;
   for(const tile of tiles)tile.button.disabled=true;
   previewJob?.abort();
   let bytes=0,index=0;
   const limits=window.NoteMindAssetAdmission?.limits;
   try{
    await previewTail;
    signal.throwIfAborted();
    for(const picture of pictures)confirmPaperPicture(picture,true);
    for(const picture of pictures){
     confirmPaperPicture(picture,true);
     let replacement=processed.get(picture.name);
     if(!replacement){
      message.textContent=batch?'Cleaning page '+(index+1)+' of '+pictures.length+'…':'Cleaning picture…';
      const result=picture.name===selectedPreview.name?selectedPreview.result:
       await cleanPicture(picture,selectedPreview.settings.paperColour,selectedPreview.settings,signal);
      bytes+=result.blob.size;
      if(limits&&(result.blob.size>limits.entry||bytes>limits.total))throw Error('The cleaned pictures exceed the Notepad asset limit.');
      replacement=await cleanedPicture(result,signal);
      processed.set(picture.name,replacement);
     }
     edits.push({picture,...replacement});
     index++;
    }
    applyPaperCleanup(edits,signal);
    dialog.close();
   }catch(error){
    if(!signal.aborted)message.textContent=batch&&index<pictures.length?'Page '+(index+1)+' could not be cleaned. '+error.message:error.message;
   }finally{
    applying=false;
    if(!signal.aborted){
     apply.disabled=false;
     paper.disabled=false;
     for(const field of fields)field.disabled=false;
     for(const tile of tiles)tile.button.disabled=false;
     if(currentSettings&&!previewJob&&[...visible].some(tile=>!tile.done))queuePreview();
    }
   }
  };
  signal.addEventListener('abort',()=>{
   if(dialog.open)dialog.close();
   clearTimeout(timer);previewJob?.abort();original?.close();
   observer?.disconnect();resetThumbnails();
   if(url)URL.revokeObjectURL(url);
   dialog.remove();
   if(cleanupRequest===controller)cleanupRequest=null;
  },{once:true});
  dialog.onclose=()=>{
   controller.abort();
   if(!cleanupRequest&&activeTab===pictures[0].tab)rich.focus({preventScroll:true});
  };
  document.body.append(dialog);
  dialog.showModal();
  for(const tile of tiles)observer?.observe(tile.button);
  schedulePreview(false);
 }
 function displayWidth(img,width){
  if(width){img.setAttribute('data-image-width','');img.style.width=width+'px';}
  else{img.removeAttribute('data-image-width');img.style.removeProperty('width');}
 }
 function sizePicture(img,width){
  const name=img.dataset.asset,prior=doc.meta?.imageWidths?.[name];
  if(width===prior||!width&&!prior)return;
  let nextName=name,assets=doc.assets,meta={...doc.meta,imageWidths:{...doc.meta?.imageWidths}};
  const shared=[...rich.querySelectorAll('img[data-asset]')].filter(other=>other.dataset.asset===name).length>1;
  if(shared){
   // The size belongs to this placement. Share the original bytes and drawing sidecar under a separate name.
   nextName=window.NoteMindAssetName.assetName('picture',name.slice(name.lastIndexOf('.')+1),doc.assets);
   const sync=window.NoteMindDocumentSync;
   assets=sync?.copyAssets(doc.assets)||{...doc.assets};
   for(const suffix of ['', '.json'])if(Object.hasOwn(doc.assets,name+suffix)){
    const data=assets[nextName+suffix]=doc.assets[name+suffix],chunks=sync?.assetChunks(doc.assets,name+suffix);
    if(chunks)sync.hint(assets,nextName+suffix,data,chunks);
   }
   window.NoteMindAssetAdmission?.admit(assets,{chunks:(owned,key)=>sync?.assetChunks(owned,key)});
   if(meta.graphicsPanes?.[name])meta.graphicsPanes={...meta.graphicsPanes,[nextName]:meta.graphicsPanes[name]};
  }
  if(width)meta.imageWidths[nextName]=width;else delete meta.imageWidths[nextName];
  NoteMindHistory.transaction(()=>{
   doc.meta=meta;
   if(shared){
    doc.assets=assets;
    NoteMindImagePreviews.apply(img,nextName,assets[nextName],NoteMindDocument.mime(nextName));
    const pane=img.closest('.graphics-pane');if(pane)pane.dataset.graphicsPane=nextName;
    richChanged=true;
   }
   displayWidth(img,width);
   markDirty();
  });
 }
 function editSize(img){
  const tab=activeTab,name=img.dataset.asset,asset=doc.assets[name];
  const dialog=document.createElement('dialog');dialog.className='shell-dialog';
  dialog.innerHTML='<h2>Display Size</h2><label>Width at 100% (px) <input type="number" min="16" max="8192" step="1" required></label><div class="dialog-buttons"><button type="button" data-default>Use Default</button><button type="button" data-cancel>Cancel</button><button type="button" data-apply>Apply</button></div>';
  const field=dialog.querySelector('input');
  field.value=doc.meta?.imageWidths?.[name]||Math.max(16,img.clientWidth);
  const apply=width=>{
   if(tab!==activeTab||!img.isConnected||img.dataset.asset!==name||doc.assets[name]!==asset){dialog.close();return;}
   try{sizePicture(img,width);dialog.close();}catch(error){field.setCustomValidity(error.message);field.reportValidity();}
  };
  const save=()=>{if(field.reportValidity())apply(Number(field.value));};
  field.oninput=()=>field.setCustomValidity('');
  field.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();save();}};
  dialog.querySelector('[data-default]').onclick=()=>apply(null);
  dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();
  dialog.querySelector('[data-apply]').onclick=save;
  dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();field.select();
 }
 // A selected picture has a display resize handle and quick rotation controls outside the editable text.
 function installSelection(){
  const box=document.createElement('div');box.className='picture-selection';box.hidden=true;box.innerHTML='<div class="picture-selection-tools"><button type="button" data-rotate="-90" aria-label="Rotate picture left" title="Rotate picture 90° left">↶</button><button type="button" data-rotate="90" aria-label="Rotate picture right" title="Rotate picture 90° right">↷</button><button type="button" data-edit aria-label="Crop or resize picture" title="Crop or resize this picture">Crop…</button></div><button type="button" class="picture-resize-handle" aria-label="Drag to resize picture" title="Drag to resize the picture while keeping its proportions"></button>';document.body.append(box);
  const selector='img[data-asset]';
  const mac=window.notemind?.platform==='darwin'||/Mac/i.test(window.navigator?.platform||'');
  const imageAt=target=>{const img=target.closest?.(selector);return img&&rich.contains(img)?img:null;};
  const eligibleImages=()=>Array.from(rich.querySelectorAll(selector)).filter(canCleanInPlace);
  let selected=null,images=[],anchor=null,extent=null,owner=null,drag=null,contextSelection=null,marker=null;
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>place()):null;
  const current=()=>owner===activeTab&&visual&&images.length>0&&images.every(img=>img.isConnected&&rich.contains(img));
  const unmark=()=>{if(images.length>1)for(const img of images)img.removeAttribute('data-paper-selected');};
  const where=()=>{const s=window.getSelection?.();return s?.rangeCount?[s.anchorNode,s.anchorOffset,s.focusNode,s.focusOffset]:null;};
  const clear=()=>{unmark();selected=anchor=extent=owner=marker=null;images=[];observer?.disconnect();box.hidden=true;if(drag)finish({pointerId:drag.pointerId,preventDefault(){}},true);};
  function place(){if(!current()){clear();return;}if(!selected){box.hidden=true;return;}const r=selected.getBoundingClientRect();if(!r.width||!r.height){box.hidden=true;return;}box.hidden=false;box.style.left=r.left+'px';box.style.top=r.top+'px';box.style.width=r.width+'px';box.style.height=r.height+'px';const editor=rich.closest?.('.editor-wrap')?.getBoundingClientRect();if(editor)box.style.clipPath=`inset(${editor.top-r.top}px ${r.right-editor.right}px ${r.bottom-editor.bottom}px ${editor.left-r.left}px)`;}
  function commit(img,canvas,tab){if(tab!==activeTab||!img.isConnected)return;const data=canvas.toDataURL('image/png').split(',')[1],name=window.NoteMindAssetName.assetName('picture','png',doc?.assets);applyPixels(img,name,data);img.addEventListener('load',place,{once:true});place();}
  function selectImages(next,start=next[0],end=next.at(-1)){
   if(drag||!next.length)clear();
   if(!next.length)return;
   unmark();observer?.disconnect();
   images=next;anchor=start;extent=end;owner=activeTab;marker=where();
   selected=next.length===1?next[0]:null;
   if(selected)observer?.observe(selected);
   else for(const img of next)img.setAttribute('data-paper-selected','');
   place();
  }
  const select=img=>selectImages([img]);
  function extend(to){
   const pages=eligibleImages(),end=pages.indexOf(to),start=current()?pages.indexOf(anchor):-1;
   if(end<0)return;
   const from=start<0?end:start;
   selectImages(pages.slice(Math.min(from,end),Math.max(from,end)+1),pages[from],to);
  }
  function toggle(img){
   const previous=current()?images:[],removing=previous.includes(img);
   const next=eligibleImages().filter(page=>page===img?!removing:previous.includes(page));
   selectImages(next,removing?(next.includes(anchor)?anchor:next[0]):img,removing?next.at(-1):img);
  }
  function selectAll(){
   clear();
   rich.focus({preventScroll:true});
   // Include docked pictures at either edge of the note, even when Chromium skips their locked wrappers.
   const selection=window.getSelection(),range=document.createRange();
   range.selectNodeContents(rich);
   selection.removeAllRanges();
   selection.addRange(range);
  }
  function nativeImages(target=rich){
   const selection=window.getSelection?.();
   if(!visual||!selection?.rangeCount||selection.isCollapsed)return [];
   const range=selection.getRangeAt(0);
   if(!rich.contains(range.startContainer)||!rich.contains(range.endContainer)||!range.intersectsNode(target))return [];
   return eligibleImages().filter(img=>range.intersectsNode(img));
  }
  function cleanupSelection(target){
   const img=imageAt(target);
   const pressed=contextSelection;
   contextSelection=null;
   if(img&&current()&&images.length>1&&images.includes(img))return images.filter(canCleanInPlace);
   const native=pressed?.tab===activeTab&&pressed.target===target?pressed.images.filter(canCleanInPlace):nativeImages(target);
   return !img||native.includes(img)?native:[];
  }
  const toggleModifier=e=>e.metaKey||(!mac&&e.ctrlKey);
  const modifiedClick=e=>!e.altKey&&e.pointerType!=='pen'&&(e.shiftKey||toggleModifier(e));
  rich.addEventListener('click',e=>{
   if(window.NoteMindMode?.markdown()){clear();return;}
   if(e.button>0||e.defaultPrevented||mac&&e.ctrlKey)return;
   const img=imageAt(e.target);
   if(!img){clear();return;}
   if(modifiedClick(e)&&canCleanInPlace(img)){
    e.preventDefault();e.stopImmediatePropagation();
    rich.focus({preventScroll:true});
    if(e.shiftKey)extend(img);else toggle(img);
   }else{
    if(canCleanInPlace(img))rich.focus({preventScroll:true});
    select(img);
   }
  });
  document.addEventListener('pointerdown',e=>{
   contextSelection=null;
   const img=imageAt(e.target);
   if(e.button===2||mac&&e.button===0&&e.ctrlKey){
    if(rich.contains(e.target)){
     const native=nativeImages(e.target);
     if(native.length>1)contextSelection={tab:activeTab,target:e.target,images:native};
    }
    return;
   }
   if(e.button!==0||box.contains(e.target))return;
   if(images.length>1&&e.target.closest?.('.float-menu,.context-actions,[data-paper-cleanup]'))return;
   if(img&&modifiedClick(e)&&canCleanInPlace(img)){e.preventDefault();return;}
   if(!selected||img!==selected)clear();
  },true);
  rich.addEventListener('keydown',e=>{
   if(e.defaultPrevented||e.isComposing||e.keyCode===229||!visual)return;
   if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){
    const native=nativeImages();
    const target=current()&&(images.length>1||native.length<2)?extent:native[0];
    if(!target)return;
    e.preventDefault();
    const rect=target.getBoundingClientRect();
    target.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:rect.left,clientY:rect.top}));
    return;
   }
   if(!current()||e.altKey||e.ctrlKey||e.metaKey)return;
   if(e.key==='Escape'&&images.length>1){e.preventDefault();clear();return;}
   if(!e.shiftKey&&images.length>1&&(e.key==='Delete'||e.key==='Backspace')){e.preventDefault();return;}
   const direction=e.key==='ArrowDown'||e.key==='ArrowRight'?1:e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:0;
   if(!direction)return;
   if(!e.shiftKey){if(images.length>1)clear();return;}
   const pages=eligibleImages(),index=pages.indexOf(extent),next=pages[index+direction];
   if(index<0||!next)return;
   e.preventDefault();
   extend(next);
   next.scrollIntoView({block:'nearest',inline:'nearest'});
  },true);
  rich.addEventListener('beforeinput',()=>{if(images.length>1)clear();});
  // The selected look belongs to the selection the picture was chosen with: once the text selection moves (typing, a paste, undo,
  // the arrow keys), the picture is no longer the selection.
  document.addEventListener('selectionchange',()=>{
   if(drag||!images.length)return;
   const now=where();
   if(!current()||!marker||!now||now.some((part,index)=>part!==marker[index]))clear();
  });
  window.addEventListener('scroll',place,true);window.addEventListener('resize',place);
  new MutationObserver(place).observe(rich,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
  box.querySelector('[data-edit]').onclick=()=>{if(!selected)return;const img=selected;clear();edit(img).catch(error=>alert(error.message));};
  for(const button of box.querySelectorAll('[data-rotate]'))button.onclick=()=>{if(!selected)return;const img=selected,tab=owner,angle=Number(button.dataset.rotate);NoteMindImagePreviews.withImage(img,()=>{if(tab!==activeTab||!img.isConnected)return;const canvas=document.createElement('canvas'),size=NoteMindPictureGeometry.output(img.naturalWidth,img.naturalHeight,angle);if(!size.width||!size.height||size.width*size.height>32000000){alert('This picture is too large to rotate.');return;}canvas.width=size.width;canvas.height=size.height;const c=canvas.getContext('2d');c.translate(canvas.width/2,canvas.height/2);c.rotate(angle*Math.PI/180);c.drawImage(img,-img.naturalWidth/2,-img.naturalHeight/2);commit(img,canvas,tab);}).catch(error=>alert(error.message));};
  const handle=box.querySelector('.picture-resize-handle');
  handle.onpointerdown=e=>{
   if(drag||!selected||e.button!==0)return;
   e.preventDefault();e.stopPropagation();
   const img=selected,r=img.getBoundingClientRect(),zoom=Number(getComputedStyle(rich).zoom)||1;
   if(!(r.width>0&&r.height>0))return;
   try{handle.setPointerCapture(e.pointerId);}catch{return;}
   drag={pointerId:e.pointerId,img,tab:owner,name:img.dataset.asset,asset:doc.assets[img.dataset.asset],x:e.clientX,y:e.clientY,
    width:r.width/zoom,zoom,ratio:r.width/r.height,prior:doc.meta?.imageWidths?.[img.dataset.asset]};
  };
  const resize=e=>{
   if(!drag||drag.pointerId!==e.pointerId)return;
   const dx=e.clientX-drag.x,dy=(e.clientY-drag.y)*drag.ratio;
   const width=Math.round(drag.width+(Math.abs(dx)>=Math.abs(dy)?dx:dy)/drag.zoom);
   drag.next=Math.abs(width-drag.width)>1?Math.max(16,Math.min(8192,width)):null;
   displayWidth(drag.img,drag.next||drag.prior);place();
  };
  handle.onpointermove=resize;
  function finish(e,cancel){
   if(!drag||drag.pointerId!==e.pointerId||e.type==='lostpointercapture'&&handle.hasPointerCapture?.(e.pointerId))return;
   e.preventDefault();
   const eligible=()=>drag.tab===activeTab&&drag.img.isConnected&&drag.img.dataset.asset===drag.name&&doc.assets[drag.name]===drag.asset;
   if(!cancel&&eligible())resize(e);
   if(!drag)return;
   const current=drag,commit=!cancel&&eligible()&&current.next;
   drag=null;
   if(handle.hasPointerCapture?.(current.pointerId))try{handle.releasePointerCapture(current.pointerId);}catch{}
   displayWidth(current.img,current.prior);
   try{if(commit)sizePicture(current.img,current.next);}catch(error){alert(error.message);}
   place();
  }
  handle.onpointerup=e=>finish(e,false);handle.onpointercancel=e=>finish(e,true);handle.onlostpointercapture=e=>finish(e,true);
  // notes-image-gaps.js selects with the keyboard and deletes the selected picture.
  return {selected:()=>current()?selected:null,select,selectAll,clear,cleanupSelection};
 }
 window.NoteMindPicture={edit,editSize,canCleanInPlace,adjustCleanup,cleanInPlace:img=>cleanOnce(img,cleanupDefaults.paperColour,true),cleanForTablet:(img,colour)=>cleanOnce(img,colour,false),...(typeof rich!=='undefined'&&document.body?installSelection():null)};
})();
