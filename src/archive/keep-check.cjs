'use strict';
// What a kind of file cannot hold of a document, as a named list: the one place that decides it (docs/NM-FORMAT-v2.md section 8.1).
// Pure: no files, no Electron. Used by saveDocument (main.cjs) before anything is written, and by whoever else turns a Notepad into
// Markdown or text. What cannot be told apart from content counts as content.
const path=require('node:path'),graphics=require('../shared/graphics-pane.js'),metadata=require('./markdown-metadata.cjs');
const {md}=require('../document/document-renderer.cjs');
const has=(object,key)=>!!object&&Object.prototype.hasOwnProperty.call(object,key);
const imageName=name=>/\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(name);
// 'note' (.nm, .wm and a note of a project, also one that is not saved yet), 'markdown', or 'text' (.txt and code).
const kindOf=file=>!file||/\.(nm|wm|nmpr)$/i.test(file)?'note':/\.(md|markdown)$/i.test(file)?'markdown':'text';
const inline=value=>typeof value==='string'?Buffer.from(value,'base64'):Buffer.isBuffer(value)?value:null;
const bare=url=>String(url).replace(/[?#].*$/,'');
const decoded=url=>{try{return decodeURIComponent(url);}catch{return url;}};
const count=(n,one,many=one+'s')=>n+' '+(n===1?one:many);
const quoted=name=>'"'+name+'"';

// The text of each link and picture by its target, as the text names it and decoded: {url -> [labels]}.
function labels(text){
 const out=new Map(),add=(url,label)=>{for(const key of new Set([url,bare(url),decoded(url),decoded(bare(url))]))out.set(key,[...(out.get(key)||[]),label]);};
 for(const token of md.parse(String(text??''),{})){
  let open=null,label='';
  for(const child of token.children||[]){
   if(child.type==='image')add(child.attrGet('src'),child.content);
   if(child.type==='link_open'){open=child.attrGet('href');label='';}
   else if(child.type==='link_close'){if(open!==null)add(open,label);open=null;}
   else if(open!==null)label+=child.content||'';
  }
 }
 return out;
}
function decodeSheet(bytes){if(!bytes)return null;try{const sheet=graphics.decode(bytes);return sheet&&Array.isArray(sheet.strokes)?sheet:null;}catch{return null;}}
// What each asset is: {name -> {role, of, page, strokes, generated}}.
//  picture | file: content that becomes a file of its own · sheet: the editable strokes of the picture `of` · ink: marks on one page of the
//  PDF `of` · thumbnail: the preview of `of`, `generated` when NoteMind made it. `strokes` is null when they cannot be read.
// `bytes(name)` gives an asset that is not a base64 string (a raw descriptor), or null.
function roles(doc,{bytes=()=>null}={}){
 const assets=doc?.assets||{},infos=doc?.meta?.attachments||{},panes=doc?.meta?.graphicsPanes||{},out=new Map(),shown=labels(doc?.text);
 const read=name=>inline(assets[name])||bytes(name),strokesOf=name=>decodeSheet(read(name))?.strokes.length??null;
 for(const [name,info] of Object.entries(infos)){
  if(!info||typeof info!=='object')continue;
  for(const [page,entry] of Object.entries(info.reference?.pages||{}))if(has(assets,entry?.asset))out.set(entry.asset,{role:'ink',of:name,page:Number(page),strokes:strokesOf(entry.asset)});
  if(has(assets,info.thumbnail)&&info.thumbnail!==name&&!shown.has(info.thumbnail))out.set(info.thumbnail,{role:'thumbnail',of:name,generated:/\.preview\.png$/i.test(info.thumbnail)});
 }
 for(const name of Object.keys(assets)){
  if(out.has(name))continue;
  if(/\.json$/i.test(name)&&!shown.has(name)){
   const picture=name.slice(0,-5),sheet=decodeSheet(read(name));
   if(has(assets,picture)&&imageName(picture)&&(sheet||has(panes,picture)||!read(name))){out.set(name,{role:'sheet',of:picture,strokes:sheet?.strokes.length??null});continue;}
   if(sheet?.paper?.pdfReference){out.set(name,{role:'ink',of:null,page:sheet.paper.pdfReference.page,strokes:sheet.strokes.length});continue;}
  }
  out.set(name,{role:imageName(name)?'picture':'file'});
 }
 return out;
}
// The name an attached file gets on disk: the title it is shown with, else its own, made safe for every file system.
function fileName(name,info){
 const ext=path.extname(name),title=typeof info?.title==='string'?info.title.trim():'',wanted=title?(path.extname(title).toLowerCase()===ext.toLowerCase()?title:title+ext):path.basename(decoded(name));
 let safe=wanted.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g,'-').replace(/^[.\s]+|[.\s]+$/g,'');
 const last=path.extname(safe);let stem=safe.slice(0,safe.length-last.length);
 if(/^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)||/^notemind\.json$/i.test(safe))stem='_'+stem;   // notemind.json would read as an older NoteMind's own
 while(Buffer.byteLength(stem)>120)stem=[...stem].slice(0,-1).join('');
 return (stem||'file')+last;
}
// What the front matter the person wrote names, so that the file goes on saying it.
const frontMatterKeys=meta=>new Set(metadata.frontMatterKeys(meta?.frontMatter));
// Everything in `doc` a file at `file` cannot hold: [{kind, name, text, assets}]. `text` completes "cannot keep: …"; `assets` are the
// assets that go with it. Empty: nothing is lost. `known`: the roles, where the caller has them already.
function cannotHold(doc,file,{bytes,known}={}){
 const target=kindOf(file),source=kindOf(doc?.path),lost=[],add=(kind,name,text,assets=[])=>lost.push({kind,name,text,assets});
 const assets=doc?.assets||{},meta=doc?.meta||{},infos=meta.attachments||{},samePlace=!!doc?.path&&path.resolve(doc.path)===path.resolve(file||'');
 // Pictures and attachments this window never got from the note's file: only that file has them.
 if(!samePlace)for(const name of doc?.unloadedAssets||[])if(!has(assets,name))add('unloaded',name,quoted(infos[name]?.title||path.basename(name))+', which could not be read'+(doc.path?' from '+quoted(path.basename(doc.path)):''));
 if(target==='note')return lost;
 const shown=labels(doc?.text),roleOf=known||roles(doc,{bytes}),held=frontMatterKeys(meta),library=source!=='note';
 const label=name=>infos[name]?.title||shown.get(name)?.find(Boolean)||shown.get(decoded(name))?.find(Boolean)||path.basename(decoded(name));
 if(target==='text'){
  for(const [name,{role}] of roleOf)if(role==='picture'||role==='file')add('file',label(name),quoted(label(name)),[name]);
  const keys=[...held].filter(key=>!['tags','pinned','collapsed','quickReference',metadata.ID_KEY].includes(key));   // those are named below
  if(!library&&keys.length)add('frontMatter','front matter','The front matter ('+keys.join(', ')+')');
 }
 const marked=new Map();
 for(const [name,{role,of,page,strokes,generated}] of roleOf){
  if(role==='ink'&&strokes!==0)marked.set(of,[...(marked.get(of)||[]),[page,name]]);
  if(role==='sheet')add('strokes',label(of),target==='text'?'The drawing '+quoted(label(of)):'The drawing '+quoted(label(of))+' becomes a picture and can no longer be edited',[name]);
  if(role==='thumbnail'&&!generated)add('thumbnail',label(of),'The chosen preview of '+quoted(label(of)),[name]);
 }
 for(const [of,pages] of marked){
  const name=of===null?'a PDF':quoted(label(of)),where='Marks on '+count(pages.length,'page')+' of '+name;
  add('ink',of===null?'':label(of),of!==null&&has(assets,of)&&target==='markdown'?where+' can no longer be edited':where+(of!==null&&has(assets,of)?'':', which is not in this Notepad'),pages.map(([,asset])=>asset));
 }
 // Marks of a newer NoteMind that this one keeps in the Notepad but cannot show, and so cannot draw into the PDF either.
 const unseen=new Map();for(const {key,title,page} of require('./nm-compat.cjs').inkNotShown(doc))unseen.set(key,{title,pages:[...(unseen.get(key)?.pages||[]),...(page===null?[]:[page])]});
 for(const {title,pages} of unseen.values())add('unseen',title,'Marks'+(pages.length?' on '+(pages.length===1?'page ':'pages ')+pages.join(', ')+' of ':' on ')+quoted(title)+' that were made with a newer NoteMind and that this version cannot show');
 if(target==='markdown'){
  const sized=Object.keys(meta.imageWidths||{}).filter(name=>meta.imageWidths[name]&&(has(assets,name)||shown.has(name)));
  for(const name of sized)add('width',label(name),'The chosen size of '+quoted(label(name)));
  for(const [name,info] of Object.entries(infos)){
   const title=info?.title;if(typeof title!=='string'||!title||!has(assets,name)||(shown.get(name)||shown.get(decoded(name))||[]).includes(title))continue;
   const written=fileName(name,info);if(written!==title&&written.slice(0,-path.extname(written).length||undefined)!==title)add('title',title,'The title '+quoted(title));
  }
  // A picture nothing names is left over; a file nothing names is still listed under Attachments, which a .md does not have.
  if(!library)for(const [name,{role}] of roleOf)if(role==='file'&&!shown.has(name))add('unlinked',label(name),quoted(label(name))+' is not linked in the text and will only be in the folder beside the file');
 }
 // Of a file that is not a Notepad these are in the library, not in the file.
 if(!library){
  const tags=metadata.normalizeTags(meta.tags);
  if(tags.length&&(target==='text'||!held.has('tags')))add('tags',tags.join(', '),(tags.length===1?'The tag ':'The tags ')+tags.join(', '));
  if(meta.pinned===true&&(target==='text'||!held.has('pinned')))add('pinned','pinned','That it is pinned');
  if(meta.collapsed?.length&&(target==='text'||!held.has('collapsed')))add('collapsed','folded headings','Which headings are folded');
 }
 return lost;
}
// The list for a dialog: the first ones by name, the rest counted.
function describe(lost,{most=12}={}){const lines=lost.map(item=>'• '+item.text);return lines.length<=most?lines.join('\n'):[...lines.slice(0,most-1),'• and '+(lines.length-most+1)+' more'].join('\n');}
// What stops an autosave or a plain Save, which never ask. Not a picture that goes back to its own size: that was said when it was put in, and
// refusing would keep every word typed after it out of the file.
const refusing=lost=>lost.filter(({kind})=>kind!=='width');
// Why they did not write. The window knows it by its first words (notes-core.js).
function refusal(lost,file){const said=lost.map(item=>item.text);return 'Not saved: '+quoted(path.basename(file))+' cannot keep everything. '+(said.length>10?[...said.slice(0,10),'and '+(said.length-10)+' more']:said).join('; ')+'. Use Save As: a .nm keeps it all.';}
module.exports={cannotHold,roles,kindOf,fileName,describe,refusing,refusal,labels,imageName,bare,decoded};
