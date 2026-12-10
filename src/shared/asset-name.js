// Names NoteMind gives generated assets: never a uuid.
//   assets/<kind>-<YYYYMMDD-HHMMSS-mmm>[-n].<ext>   (local time; milliseconds because a note's undo history may still name an older asset)
//   assets/<original name>[ (n)].<ext>              (attachments)
// `taken` is the note's assets (an object or a Set of names); names issued earlier in this realm are avoided as well.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.NoteMindAssetName=api;})(typeof self!=='undefined'?self:this,()=>{
 const issued=new Set(),pad=(value,width=2)=>String(value).padStart(width,'0');
 const has=(taken,name)=>issued.has(name)||!!taken&&(typeof taken.has==='function'?taken.has(name):Object.prototype.hasOwnProperty.call(taken,name));
 const stamp=now=>`${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${pad(now.getMilliseconds(),3)}`;
 function assetName(kind,ext,taken=null,now=new Date()){
  const extension=String(ext||'').replace(/^\./,'').toLowerCase(),base='assets/'+kind+'-'+stamp(now);
  let name=base+(extension?'.'+extension:'');
  for(let count=2;has(taken,name);count++)name=base+'-'+count+(extension?'.'+extension:'');
  issued.add(name);return name;
 }
 // An attachment keeps its own (sanitised) name; a second one with the same name becomes "name (2).ext".
 function attachmentName(original,taken=null){
  const clean=String(original||'').split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._-]/g,'-').replace(/^\.+/,'')||'attachment',dot=clean.lastIndexOf('.'),stem=dot>0?clean.slice(0,dot):clean,ext=dot>0?clean.slice(dot):'';
  let name='assets/'+stem+ext;
  for(let count=2;has(taken,name)&&taken;count++)name='assets/'+stem+' ('+count+')'+ext;
  return name;
 }
 return {assetName,attachmentName};
});
