// The small lock beside a password protected Notepad or project (docs/NM-FORMAT-v2.md section 11) wherever it is listed by name:
// the sidebar, the tabs, the Notepads list, the project name and the Welcome window. It is drawn like the app's other 16-unit stroke
// icons and takes the colour of the text around it. Whether a file is protected comes from what the app already knows (a library
// record's `sealed`, an open document's `sealed`, or the file's first bytes); nothing is decrypted to draw it.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.NoteMindLock=api;})(typeof self!=='undefined'?self:this,()=>{
 const LABEL='Password protected';
 const PATHS='<rect x="3.5" y="7.25" width="9" height="6.5" rx="1.5"/><path d="M5.5 7.25V5.5a2.5 2.5 0 0 1 5 0v1.75"/>';
 const svg=(size=12)=>'<svg class="wm-icon lock-glyph" width="'+size+'" height="'+size+'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+PATHS+'</svg>';
 // One lock as an element: an image named "Password protected", with that tooltip.
 function badge(size=12,doc=document){
  const span=doc.createElement('span');
  span.className='lock-badge';
  span.setAttribute('role','img');
  span.setAttribute('aria-label',LABEL);
  span.title=LABEL;
  span.innerHTML=svg(size);
  return span;
 }
 // Add or remove the lock at the end of `parent`; at most one, so a row drawn again never gets a second.
 function mark(parent,on,size=12,doc=document){
  if(!parent)return null;
  let found=null;
  for(const child of [...(parent.children||[])])if(child.classList?.contains('lock-badge')){if(on&&!found)found=child;else child.remove();}
  if(on&&!found){found=badge(size,doc);parent.append(found);}
  return found;
 }
 return {LABEL,PATHS,svg,badge,mark};
});
