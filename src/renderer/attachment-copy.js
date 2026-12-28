// A PDF somebody wrote on leaves the note either as it was attached or as a copy with the marks drawn into it.
(() => {
 const pages=reference=>Object.values(reference?.pages||{}).filter(Boolean);
 // The PDF `name` of `assets` with its marks drawn in: a document that holds it under the same name.
 async function annotated(assets,name,info){
  const sync=window.NoteMindDocumentSync;if(!sync?.call)throw Error('The marks cannot be drawn into this PDF here.');
  return sync.call('annotateAttachment',{text:'',assets:sync.copyAssets(assets,[name,...pages(info.reference).map(page=>page.asset)]),meta:{attachment:{asset:name,name:info.title||name,reference:info.reference}}});
 }
 function choose(title,count){return new Promise(resolve=>{let value=null;const pick=next=>d=>{value=next;d.close();};
  const body=document.createElement('p');body.textContent='You wrote on '+(count===1?'1 page':count+' pages')+' of '+title+'.';
  window.NoteMindNotes.dialog('Save Attachment',body,[{label:'With My Marks…',title:'Save a copy with your marks drawn into it',run:pick('marks')},{label:'Original PDF…',title:'Save the PDF as it was attached, without your marks',run:pick('original')}]).addEventListener('close',()=>resolve(value),{once:true});});}
 // Save As for the attachment `name` of the open Notepad `tab`.
 // `save(title,data,document)` writes the file; the app's own Save dialog unless given.
 async function saveAs(tab,name,{save=window.NoteMindNotes.api.exportAttachment}={}){
  const title=()=>tab.doc.meta?.attachments?.[name]?.title||name;
  if(/\.pdf$/i.test(name))await window.NoteMindPDFReferences?.prepareImport?.(tab);
  if(!tabs.includes(tab)||!Object.hasOwn(tab.doc.assets,name))throw Error('The original attachment is no longer available.');
  const info=tab.doc.meta?.attachments?.[name]||{},marked=pages(info.reference).length;
  if(!marked){
   if(/\.pdf$/i.test(name)&&(info.inkId||info.reference?.id)&&!info.reference?.pages&&!await window.NoteMindAsk({title:'Save Attachment',message:'The marks on this PDF could not be read, so they are not in the copy.',go:'Save Original PDF…'}))return null;
   return save(title(),tab.doc.assets[name],{assets:tab.doc.assets,assetName:name});
  }
  const choice=await choose(title().split('/').pop(),marked);if(!choice)return null;
  if(choice==='original')return save(title(),tab.doc.assets[name],{assets:tab.doc.assets,assetName:name});
  const copy=await annotated(tab.doc.assets,name,info);
  try{return await save(title().replace(/\.pdf$/i,'')+' annotated.pdf',copy.assets[name],{assets:copy.assets,assetName:name});}
  finally{await window.NoteMindDocumentSync.releaseDocument?.(copy);}
 }
 window.NoteMindAttachmentCopy={annotated,saveAs};
})();
