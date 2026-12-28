// Names NoteMind gives generated assets: never a uuid.
//   assets/<kind>-<YYYYMMDD-HHMMSS-mmm>[-n].<ext>   (local time; milliseconds because a note's undo history may still name an older asset)
//   assets/<original name>[-n].<ext>                (attachments)
// `taken` is the note's assets (an object or a Set of names); names issued earlier in this realm are avoided as well.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.NoteMindAssetName=api;})(typeof self!=='undefined'?self:this,()=>{
 // Short enough that a project's own prefix, a preview's ending and a number still fit an entry name.
 const MAX_NAME=120,MAX_EXTENSION=20,RESERVED=/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
 const issued=new Set(),pad=(value,width=2)=>String(value).padStart(width,'0');
 const has=(taken,name)=>issued.has(name)||!!taken&&(typeof taken.has==='function'?taken.has(name):Object.prototype.hasOwnProperty.call(taken,name));
 const stamp=now=>`${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${pad(now.getMilliseconds(),3)}`;
 function assetName(kind,ext,taken=null,now=new Date()){
  const extension=String(ext||'').replace(/^\./,'').toLowerCase(),base='assets/'+kind+'-'+stamp(now);
  let name=base+(extension?'.'+extension:'');
  for(let count=2;has(taken,name);count++)name=base+'-'+count+(extension?'.'+extension:'');
  issued.add(name);return name;
 }
 const parts=file=>{const dot=file.lastIndexOf('.');return dot>0&&file.length-dot<=MAX_EXTENSION?[file.slice(0,dot),file.slice(dot)]:[file,''];};
 // An attachment keeps its own (sanitised, shortened) name; a second one with the same name becomes "name-2.ext" (a file's names hold no brackets).
 // The person reads the whole name in the title.
 function attachmentName(original,taken=null){
  let clean=String(original||'').split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._-]/g,'-').replace(/^\.+/,'').replace(/\.+$/,'')||'attachment';if(RESERVED.test(clean))clean='_'+clean;
  const [whole,ext]=parts(clean),stem=whole.slice(0,MAX_NAME-ext.length);
  let name='assets/'+stem+ext;
  for(let count=2;has(taken,name)&&taken;count++)name='assets/'+stem+'-'+count+ext;
  return name;
 }
 // ---------- a file never takes the place of another one ----------
 // Names that differ in case or in how an accent is written are one file on most disks.
 const fold=name=>String(name).normalize('NFC').toLowerCase(),COMPANIONS=['.json','.preview.png'];
 const put=(target,name,value)=>Object.defineProperty(target,name,{value,enumerable:true,writable:true,configurable:true});
 // What is to go into `doc`, each file under a name the note does not have yet: `names` maps the ones that had to change. A drawing keeps its
 // sheet and an attachment its preview beside it, so these are named together. `rename` tells of each file that got another name.
 function place(doc,{assets={},attachments=[],graphics=[]}={},rename=null){
  const held=new Set([...Object.keys(doc.assets||{}),...Object.keys(doc.meta?.attachments||{})].map(fold)),own=new Set(attachments.map(item=>item.name)),given=new Set([...Object.keys(assets),...own]),names=new Map();
  const parent=name=>own.has(name)?undefined:COMPANIONS.map(end=>name.endsWith(end)?name.slice(0,-end.length):null).find(stem=>stem!==null&&given.has(stem));
  const clash=name=>{const key=fold(name);return held.has(key)||COMPANIONS.some(end=>held.has(key+end)||key.endsWith(end)&&held.has(key.slice(0,-end.length)));};
  for(const name of given){
   if(parent(name)!==undefined)continue;
   const slash=name.lastIndexOf('/')+1,[stem,ext]=parts(name.slice(slash));let next=name;
   for(let count=2;clash(next);count++)next=name.slice(0,slash)+stem+'-'+count+ext;
   if(next!==name)names.set(name,next);held.add(fold(next));
  }
  for(const name of given){const stem=parent(name);if(stem!==undefined&&names.has(stem))names.set(name,names.get(stem)+name.slice(stem.length));}
  if(!names.size)return {assets,attachments,graphics,names};
  const now=name=>names.get(name)??name,moved={};
  for(const [name,data] of Object.entries(assets)){put(moved,now(name),data);rename?.(name,now(name),moved);}
  const info=value=>{
   if(!value||typeof value!=='object')return value;const next={...value};
   if(typeof next.thumbnail==='string')next.thumbnail=now(next.thumbnail);
   if(next.reference?.pages)next.reference={...next.reference,pages:Object.fromEntries(Object.entries(next.reference.pages).map(([page,entry])=>[page,entry?.asset?{...entry,asset:now(entry.asset)}:entry]))};
   return next;
  };
  return {assets:moved,attachments:attachments.map(item=>({...item,name:now(item.name),info:info(item.info)})),graphics:graphics.map(item=>({...item,name:now(item.name)})),names};
 }
 return {assetName,attachmentName,place,fold};
});
