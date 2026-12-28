// NoteMind keeps everything a person sets on a Notepad inside its Markdown (docs/NM-FORMAT-v2.md §4.1):
// YAML front matter for Notepad-level values and Pandoc-style {…} attributes after pictures, drawings and PDF links.
// In memory a document stays {text, meta}: `parse` lifts the metadata out of the file text, `serialize` puts it back.
// Both directions skip the same regions (fenced and indented code, code spans), so a round trip is exact.
'use strict';
// NoteMind's identity key is namespaced: a bare `id` belongs to the person (Jekyll, Hugo, Zettelkasten) and is kept verbatim.
const ID_KEY='notemind-id';
const KNOWN=[ID_KEY,'tags','pinned','collapsed','quickReference'];
const USER_KEYS=['tags','pinned','collapsed','quickReference','frontMatter','imageWidths','graphicsPanes'];
// The cache (manifest.meta, notemind.json) of a Notepad written in this format carries this marker. Without it the
// document.md is an older NoteMind's plain body: nothing in it is read as metadata (docs/NM-FORMAT-v2.md §6).
const MARKER='markdownMetadata';
const encodeUrl=require('mdurl').encode;
// The library's tag rule (notes-store.cjs): trimmed, no leading '#', at most 60 characters each and 100 in all.
const normalizeTags=list=>[...new Set((Array.isArray(list)?list:[]).map(tag=>String(tag).trim().replace(/^#/,'').slice(0,60)).filter(Boolean))].slice(0,100);
const unescapeLabel=label=>String(label).replace(/\\([!-/:-@[-`{-~])/g,'$1');
const escapeLabel=title=>String(title).replace(/[\\[\]]/g,'\\$&');
const INK_ID=/^[A-Za-z0-9_-]{1,64}$/;
const MIN_WIDTH=16,MAX_WIDTH=8192;
const has=(object,key)=>!!object&&Object.prototype.hasOwnProperty.call(object,key);
const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
const sameJson=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const imageWidth=value=>Number.isInteger(value)&&value>=MIN_WIDTH&&value<=MAX_WIDTH?value:null;
const decode=value=>{try{return decodeURIComponent(value);}catch{return value;}};

// ---------- YAML front matter (the small subset NoteMind writes, plus verbatim keeping of everything else) ----------
const LINE=/\r?\n/;
function lines(text){const out=[];let at=0;while(at<text.length){const next=text.indexOf('\n',at);if(next<0){out.push({start:at,text:text.slice(at),end:text.length});break;}out.push({start:at,text:text.slice(at,next).replace(/\r$/,''),end:next+1});at=next+1;}return out;}
const keyLine=/^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#\-:?,[\]{}&*!|>'"%@`][^:]*?)\s*:(?:[ \t]|$)/;
function frontMatterBlock(source){
 if(!source.startsWith('---'))return null;
 const rows=lines(source);if(!rows.length||rows[0].text.trimEnd()!=='---')return null;
 for(let i=1;i<rows.length;i++){
  const line=rows[i].text;
  if(line.trimEnd()==='---'||line.trimEnd()==='...'){
   const inner=rows.slice(1,i).map(row=>row.text);
   if(!validInner(inner))return null;
   // `raw` keeps the block's own line endings, so a CRLF file writes its front matter back with CRLF.
   return {inner,raw:i>1?source.slice(rows[0].end,rows[i].start).replace(/\r?\n$/,''):'',end:rows[i].end===source.length&&!source.endsWith('\n')?source.length:rows[i].end};
  }
 }
 return null;
}
function validInner(inner){
 let sawKey=false;
 for(const line of inner){
  if(!line.trim()||/^\s*#/.test(line))continue;
  if(/^[ \t]/.test(line)||/^-(?:[ \t]|$)/.test(line)){if(!sawKey)return false;continue;}
  if(!keyLine.test(line))return false;sawKey=true;
 }
 return true;
}
function entries(inner){
 const out=[];
 for(const line of inner){
  const isKey=line.trim()&&!/^[ \t#-]/.test(line)&&keyLine.test(line);
  if(isKey){const match=line.match(keyLine)[0],raw=match.replace(/\s*:(?:[ \t]|$)$/,'');out.push({key:unquoteKey(raw),lines:[line],value:line.slice(match.length)});}
  else if(out.length&&(/^[ \t]|^-(?:[ \t]|$)/.test(line)||!line.trim())&&out.at(-1).key!==null)out.at(-1).lines.push(line);
  else out.push({key:null,lines:[line]});
 }
 // Trailing blank lines stay with the block, not with the last key's value.
 for(const entry of out)while(entry.key!==null&&entry.lines.length>1&&!entry.lines.at(-1).trim()){entry.lines.pop();out.splice(out.indexOf(entry)+1,0,{key:null,lines:['']});}
 return out;
}
function unquoteKey(raw){if(raw.startsWith('"'))try{return JSON.parse(raw);}catch{return raw;}if(raw.startsWith("'"))return raw.slice(1,-1).replace(/''/g,"'");return raw.trim();}
function stripComment(value){let quote=null;for(let i=0;i<value.length;i++){const c=value[i];if(quote){if(c==='\\'&&quote==='"')i++;else if(c===quote)quote=null;continue;}if(c==='"'||c==="'")quote=c;else if(c==='#'&&(i===0||/\s/.test(value[i-1])))return value.slice(0,i);}return value;}
function scalar(text){
 const value=stripComment(text).trim();
 if(!value)return {ok:true,value:null};
 if(value.startsWith('"')){if(!/^"(?:[^"\\]|\\.)*"$/.test(value))return {ok:false};try{return {ok:true,value:JSON.parse(value.replace(/\\\//g,'/'))};}catch{return {ok:false};}}
 if(value.startsWith("'")){if(!/^'(?:[^']|'')*'$/.test(value))return {ok:false};return {ok:true,value:value.slice(1,-1).replace(/''/g,"'")};}
 if(/^[[{&*!|>%@`]/.test(value))return {ok:false};
 return {ok:true,value,plain:true};
}
function flowList(text){
 const value=stripComment(text).trim();if(!value.startsWith('[')||!value.endsWith(']'))return null;
 const body=value.slice(1,-1),items=[];let current='',quote=null;
 for(let i=0;i<body.length;i++){const c=body[i];if(quote){current+=c;if(c==='\\'&&quote==='"'){current+=body[++i]??'';}else if(c===quote){if(quote==="'"&&body[i+1]==="'"){current+=body[++i];}else quote=null;}continue;}
  if(c==='"'||c==="'"){quote=c;current+=c;continue;}if(c==='['||c===']'||c==='{'||c==='}')return null;if(c===','){items.push(current);current='';continue;}current+=c;}
 if(quote)return null;if(current.trim()||items.length)items.push(current);
 const out=[];for(const item of items){if(!item.trim())continue;const parsed=scalar(item);if(!parsed.ok||parsed.value===null)return null;out.push(String(parsed.value));}return out;
}
function listValue(entry){
 const first=entry.value.trim();
 if(first.startsWith('['))return entry.lines.length===1?flowList(first):null;
 if(stripComment(first).trim()){if(entry.lines.length>1)return null;const parsed=scalar(first);return parsed.ok&&parsed.value!==null?[String(parsed.value)]:null;}
 const out=[];for(const line of entry.lines.slice(1)){if(!line.trim())continue;const match=line.match(/^\s*-(?:[ \t]+(.*))?$/);if(!match)return null;const parsed=scalar(match[1]||'');if(!parsed.ok||parsed.value===null)return null;out.push(String(parsed.value));}return out;
}
function knownValue(entry){
 if(entry.key==='tags'){const list=listValue(entry);if(!list)return null;const tags=list.length===1&&!entry.value.trim().startsWith('[')&&entry.lines.length===1?list[0].split(',').map(tag=>tag.trim()).filter(Boolean):list;return {value:tags};}
 if(entry.key==='collapsed'){const list=listValue(entry);return list?{value:list}:null;}
 if(entry.lines.length>1&&entry.lines.slice(1).some(line=>line.trim()))return null;
 const parsed=scalar(entry.value);if(!parsed.ok||parsed.value===null)return null;
 if(entry.key==='pinned'){const word=String(parsed.value).toLowerCase();if(parsed.plain&&['true','yes','on'].includes(word))return {value:true};if(parsed.plain&&['false','no','off'].includes(word))return {value:false};return null;}
 if(entry.key===ID_KEY){const id=String(parsed.value);return id?{value:id}:null;}
 if(entry.key==='quickReference'){const value=parsed.plain&&/^-?\d+(?:\.\d+)?$/.test(parsed.value)?Number(parsed.value):parsed.value;return {value};}
 return null;
}
const reserved=/^(?:true|false|yes|no|on|off|null|~|y|n)$/i;
function quote(value){
 value=String(value);
 if(/^[\p{L}\p{N}_][\p{L}\p{N}_ ./+()-]*$/u.test(value)&&!/\s$/.test(value)&&!reserved.test(value)&&!/^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$|^0[xo]|^\d{4}-\d\d-\d\d/i.test(value))return value;
 return JSON.stringify(value);
}
const flow=list=>'['+list.map(quote).join(', ')+']';
function frontMatterLines(key,value){
 if(key===ID_KEY)return [ID_KEY+': '+quote(value)];
 if(key==='tags')return ['tags: '+flow(value)];
 if(key==='pinned')return ['pinned: true'];
 if(key==='collapsed')return ['collapsed: '+flow(value)];
 if(key==='quickReference')return ['quickReference: '+(typeof value==='number'&&Number.isFinite(value)?String(value):quote(value))];
 return [];
}

// ---------- Inline attributes ----------
function parseAttributes(content){
 const tokens=[];let i=0;
 while(i<content.length){
  if(/\s/.test(content[i])){i++;continue;}
  if(content[i]==='.'||content[i]==='#'){const match=content.slice(i+1).match(/^[\w-]+/);if(!match)return null;tokens.push({type:content[i]==='.'?'class':'id',name:match[0]});i+=1+match[0].length;continue;}
  const match=content.slice(i).match(/^[A-Za-z_][\w-]*/);if(!match)return null;const name=match[0];i+=name.length;
  if(content[i]!=='='){tokens.push({type:'flag',name});continue;}
  i++;let value='';
  if(content[i]==='"'||content[i]==="'"){const q=content[i++];let closed=false;while(i<content.length){const c=content[i];if(c==='\\'&&i+1<content.length){value+=content[i+1];i+=2;continue;}if(c===q){closed=true;i++;break;}value+=c;i++;}if(!closed)return null;}
  else{const raw=content.slice(i).match(/^[^\s"'{}]+/);if(!raw)return null;value=raw[0];i+=value.length;}
  if(i<content.length&&!/\s/.test(content[i]))return null;
  tokens.push({type:'pair',name,value});
 }
 return tokens;
}
function widthOf(value){const match=String(value).match(/^(\d{1,5})(?:px)?$/);return match?imageWidth(Number(match[1])):null;}
function imageAttributes(content){
 const tokens=parseAttributes(content);if(!tokens||!tokens.length)return null;
 const out={};const seen=new Set();
 for(const token of tokens){
  const key=token.type+':'+token.name;if(seen.has(key))return null;seen.add(key);
  if(token.type==='class'&&token.name==='drawing')out.drawing=true;
  else if(token.type==='class'&&token.name==='ink-only')out.inkOnly=true;
  else if(token.type==='pair'&&token.name==='width'){const width=widthOf(token.value);if(!width)return null;out.width=width;}
  else if(token.type==='pair'&&token.name==='strokes'){if(!token.value)return null;out.strokes=token.value;}
  else if(token.type==='pair'&&token.name==='ink'){if(!INK_ID.test(token.value))return null;out.ink=token.value;}
  else if(token.type==='pair'&&token.name==='docked'){if(!['true','false'].includes(token.value))return null;out.docked=token.value==='true';}
  else if(token.type==='pair'&&token.name==='ink-only'){if(token.value!=='true')return null;out.inkOnly=true;}
  else if(token.type==='flag'&&token.name==='ink-only')out.inkOnly=true;
  else return null;
 }
 if(!out.drawing&&(out.strokes!==undefined||out.ink!==undefined||out.docked!==undefined||out.inkOnly))return null;
 return out;
}
function linkAttributes(content){
 const tokens=parseAttributes(content);if(!tokens||!tokens.length)return null;
 const out={},seen=new Set();
 for(const token of tokens){
  if(token.type!=='pair'||seen.has(token.name))return null;seen.add(token.name);
  // Version 2 names the ink by id (ink=<uuid>); version 1 put the whole JSON reference there.
  if(token.name==='ink'){if(token.value.startsWith('{')){let reference;try{reference=JSON.parse(token.value);}catch{return null;}if(!reference||typeof reference!=='object'||Array.isArray(reference))return null;out.reference=reference;}else if(INK_ID.test(token.value))out.inkId=token.value;else return null;}
  else if(token.name==='title'){if(!token.value)return null;out.title=token.value;}
  else return null;
 }
 return out;
}
const attributeValue=value=>/^[\w./%+-]+$/.test(value)?value:'"'+String(value).replace(/[\\"]/g,'\\$&')+'"';
function attributeBlock(at,source,image){
 // Returns {length, attributes} for a recognised {…} block starting at `at`, else null.
 if(source[at]!=='{')return null;
 let end=-1,quoteChar=null;
 for(let i=at+1;i<source.length;i++){const c=source[i];if(c==='\n')return null;if(quoteChar){if(c==='\\')i++;else if(c===quoteChar)quoteChar=null;continue;}if(c==='"'||c==="'"){quoteChar=c;continue;}if(c==='{')return null;if(c==='}'){end=i;break;}}
 if(end<0)return null;
 const attributes=image?imageAttributes(source.slice(at+1,end)):linkAttributes(source.slice(at+1,end));
 return attributes?{length:end+1-at,attributes}:null;
}

// ---------- Markdown inline scanning ----------
function skipCode(s,i){let n=0;while(s[i+n]==='`')n++;let at=i+n;while(at<s.length){const next=s.indexOf('`',at);if(next<0)return i+n;let m=0;while(s[next+m]==='`')m++;if(m===n)return next+m;at=next+m;}return i+n;}
function closeBracket(s,i){let depth=0;for(let at=i;at<s.length;at++){const c=s[at];if(c==='\\'){at++;continue;}if(c==='`'){at=skipCode(s,at)-1;continue;}if(c==='[')depth++;else if(c===']'&&--depth===0)return at;}return -1;}
function destination(s,i){
 // s[i]==='('; returns {dest,end} where end is the index after ')'.
 let at=i+1;while(s[at]===' '||s[at]==='\t'||s[at]==='\n')at++;let dest='';
 if(s[at]==='<'){const close=s.indexOf('>',at);if(close<0||s.slice(at,close).includes('\n'))return null;dest=s.slice(at+1,close);at=close+1;}
 else{let depth=0;const start=at;while(at<s.length){const c=s[at];if(c==='\\'){at+=2;continue;}if(/\s/.test(c))break;if(c==='(')depth++;else if(c===')'){if(!depth)break;depth--;}at++;}dest=s.slice(start,at);}
 while(s[at]===' '||s[at]==='\t'||s[at]==='\n')at++;
 if(s[at]==='"'||s[at]==="'"||s[at]==='('){const close=s[at]==='('?')':s[at];at++;while(at<s.length&&s[at]!==close){if(s[at]==='\\')at++;at++;}if(at>=s.length)return null;at++;while(s[at]===' '||s[at]==='\t'||s[at]==='\n')at++;}
 if(s[at]!==')')return null;
 return {dest:dest.replace(/\\([!-/:-@[-`{-~])/g,'$1'),end:at+1};
}
// Section 4.2 rule 3: a {...} block after a link is metadata only when the destination resolves to an entry of the document.
// Reading knows the entry names; writing knows them or the attachments the cache records. Without either, the destination's
// own shape decides (img/..., assets/..., a companion folder), never a URL. A block that is not metadata stays text, untouched.
const entryShaped=dest=>{const d=decode(dest);return !/^[a-z][a-z0-9+.-]*:/i.test(d)&&/(?:^|\/)(?:img|assets)\/[^/]|\.assets\/[^/]/.test(d);};
function linkIsEntry(dest,context){
 if(context.names){for(const form of aliases(dest))if(context.names.has(form))return true;}
 if(context.known){for(const form of aliases(dest))if(context.known(form))return true;}
 return context.names?false:entryShaped(dest);
}
// Reference definitions (`[p]: assets/p.png`) outside code, keyed as CommonMark matches them.
const refKey=label=>String(label).trim().replace(/\s+/g,' ').toLowerCase();
function definitions(body){
 const out=new Map();let open=null;
 for(const row of lines(body)){
  const line=row.text;
  if(open){const match=line.match(/^[ \t>]*(`{3,}|~{3,})[ \t]*$/);if(match&&match[1][0]===open[0]&&match[1].length>=open.length)open=null;continue;}
  const start=line.match(fence);if(start){open=start[1];continue;}
  const match=line.match(/^ {0,3}\[((?:[^\]\\\n]|\\.)+)\]:[ \t]*(?:<([^>\n]*)>|(\S+))/);
  if(match&&!out.has(refKey(match[1])))out.set(refKey(match[1]),(match[2]??match[3]).replace(/\\([!-/:-@[-`{-~])/g,'$1'));
 }
 return out;
}
// visit({image,dest,label}) → {attributes}: string to place after ')' when writing; reading gets {found} with attributes.
function scanInline(s,mode,visit,added,context){
 let out='',i=0;
 while(i<s.length){
  const c=s[i];
  if(c==='\\'){out+=s.slice(i,i+2);i+=2;continue;}
  if(c==='`'){const end=skipCode(s,i);out+=s.slice(i,end);i=end;continue;}
  const image=c==='!'&&s[i+1]==='[';
  if(image||c==='['){
   const open=image?i+1:i,close=closeBracket(s,open);
   let target=null;
   if(close>0&&s[close+1]==='('){const found=destination(s,close+1);if(found)target={...found,inline:true};}
   // Reference-style pictures (`![a][p]`, `![p][]`, `![p]`) carry their attributes after the reference.
   else if(close>0&&image&&context.defs.size){
    let ref=s.slice(open+1,close),end=close+1;
    if(s[close+1]==='['){const shut=s.indexOf(']',close+2);if(shut<0||/[[\n]/.test(s.slice(close+2,shut)))ref=null;else{if(shut>close+2)ref=s.slice(close+2,shut);end=shut+1;}}
    if(ref!==null&&context.defs.has(refKey(ref)))target={dest:context.defs.get(refKey(ref)),end};
   }
   if(target){
    const label=s.slice(open+1,close),inner=image||!target.inline?label:scanInline(label,mode,visit,added,context);
    out+=s.slice(i,open+1)+inner+s.slice(close,target.end);i=target.end;
    let extra='';
    if(mode==='read'){
     const lifts=image||linkIsEntry(target.dest,context),block=context.attributes&&lifts?attributeBlock(i,s,image):null;
     visit({image,dest:target.dest,label,attributes:block?.attributes||null});
     if(block)i+=block.length;
     // A literal {…} that would read as metadata is written as \{…} and read back as {…}.
     else if(context.attributes&&lifts&&s[i]==='\\'&&attributeBlock(i+1,s,image))i++;
    }else{
     extra=visit({image,dest:target.dest,label})||'';
     if((image||linkIsEntry(target.dest,context))&&attributeBlock(i,s,image))extra+='\\';
    }
    if(extra&&added)added.push(extra);out+=extra;continue;
   }
  }
  out+=c;i++;
 }
 return out;
}
const fence=/^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?[ \t]*(`{3,}|~{3,})/,listItem=/^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/,indent=/^(?: {4}|\t)/;
function scanBody(body,mode,visit,added,{attributes=true,names=null,known=null}={}){
 // Fenced code and indented code pass through untouched; everything else is scanned a paragraph at a time.
 let out='',chunk='',open=null,code=false,list=false,blank=true;const context={attributes,defs:definitions(body),names,known};
 const flush=()=>{if(chunk){out+=scanInline(chunk,mode,visit,added,context);chunk='';}};
 for(const row of lines(body)){
  const raw=body.slice(row.start,row.end),line=row.text;
  if(open){out+=raw;const match=line.match(/^[ \t>]*(`{3,}|~{3,})[ \t]*$/);if(match&&match[1][0]===open[0]&&match[1].length>=open.length)open=null;continue;}
  const start=line.match(fence);
  if(start&&!(start[1][0]==='`'&&line.slice(line.indexOf(start[1])+start[1].length).includes('`'))){flush();open=start[1];code=false;blank=false;out+=raw;continue;}
  if(!line.trim()){flush();blank=true;out+=raw;continue;}
  if(indent.test(line)&&(code||blank&&!chunk&&!list)){code=true;blank=false;out+=raw;continue;}
  code=false;
  if(listItem.test(line))list=true;else if(!indent.test(line)&&blank)list=false;
  blank=false;chunk+=raw;
 }
 flush();
 return out;
}

// ---------- Public API ----------
// The forms one link target can take as a key: markdown-it's normalized URL (a Markdown Notepad's asset keys), as written, decoded.
function aliases(dest){const out=[];for(const form of [encodeUrl(dest),dest,decode(dest)])if(!out.includes(form))out.push(form);return out;}
function keyFor(dest,names){
 if(names){for(const form of [dest,encodeUrl(dest),decode(dest)])if(names.has(form))return form;return decode(dest);}
 return dest;
}
// File text → {text, meta, id}. `meta` holds only what the Markdown declares; `assetNames` maps link targets to asset keys.
// `frontMatter: false` / `attributes: false` read an older NoteMind's document.md, whose whole text is the body.
function parse(source,{assetNames,frontMatter=true,attributes=true}={}){
 source=String(source??'');
 const names=assetNames?new Set(assetNames):null,meta={};let id,body=source;
 const bom=source.startsWith('﻿'),bare=bom?source.slice(1):source,block=frontMatter?frontMatterBlock(bare):null;
 if(block){
  // A byte order mark stays at the start of the body, as it does in a file without front matter.
  body=(bom?'﻿':'')+bare.slice(block.end);
  const list=entries(block.inner),seen=new Set();
  for(const entry of list){
   if(entry.key===null)continue;
   const known=KNOWN.includes(entry.key)&&!seen.has(entry.key)?knownValue(entry):null;
   if(!known)continue;seen.add(entry.key);
   if(entry.key===ID_KEY)id=known.value;
   else if(entry.key==='pinned'){if(known.value)meta.pinned=true;else meta.pinned=false;}
   else meta[entry.key]=known.value;
  }
  // The block's own lines, so unchanged keys, unknown keys, comments and line endings write back byte for byte. A block
  // exactly as NoteMind writes it needs no copy; an empty one is kept unless it is only the guard before a body like it.
  const canonical=[];for(const key of KNOWN){const value=key===ID_KEY?id:meta[key];if(value===undefined)continue;if(key==='pinned'&&value!==true||Array.isArray(value)&&!value.length||key==='tags'&&!sameJson(normalizeTags(value),value)){canonical.push(null);continue;}canonical.push(...frontMatterLines(key,value));}
  if(block.raw.trim()?canonical.includes(null)||block.raw!==canonical.join('\n'):!frontMatterBlock(bare.slice(block.end)))meta.frontMatter=block.raw;
 }
 const imageWidths={},graphicsPanes={},attachments={};
 const text=scanBody(body,'read',({image,dest,label,attributes})=>{
  const key=keyFor(dest,names);
  if(image){
   if(!attributes)return;
   if(attributes.width&&!has(imageWidths,key))imageWidths[key]=attributes.width;
   if(attributes.drawing&&!has(graphicsPanes,key)){
    const pane={version:1,...(attributes.ink?{ink:attributes.ink}:{}),...(attributes.inkOnly?{inkOnly:true}:{}),...(typeof attributes.docked==='boolean'?{docked:attributes.docked}:{})};
    // NoteMind reads strokes from the picture's name + .json; any other reference is kept as written, never replaced.
    if(attributes.strokes&&!aliases(dest).some(form=>[attributes.strokes,decode(attributes.strokes)].includes(form+'.json')))pane.strokes=attributes.strokes;
    graphicsPanes[key]=pane;
   }
  }else{
   const entry=has(attachments,key)?attachments[key]:(attachments[key]={});
   if(entry.title===undefined){entry.title=unescapeLabel(label);if(attributes?.title)entry.titleAttribute=attributes.title;}
   if(names&&names.has(key))entry.asset=true;
   if(attributes?.reference&&!entry.reference)entry.reference=attributes.reference;
   if(attributes?.inkId&&!entry.inkId)entry.inkId=attributes.inkId;
  }
 },null,{attributes,names});
 if(Object.keys(imageWidths).length)meta.imageWidths=imageWidths;
 if(Object.keys(graphicsPanes).length)meta.graphicsPanes=graphicsPanes;
 return {text,meta,id,links:attachments,frontMatter:!!block};
}
// The {…} attributes a body gets on saving, and which values found a place.
function writeBody(text,widths,panes,attachments,added,assetNames,v2=false){
 const placed={widths:new Set(),panes:new Set(),references:new Set(),linked:new Set()};
 // The first form present holds the value; every form present is placed, so an older alias never lingers in the cache.
 const lookup=(object,dest,done)=>{let found=null;for(const form of aliases(dest))if(has(object,form)){if(found===null)found=form;done?.add(form);}return found;};
 const body=scanBody(text,'write',({image,dest,label})=>{
  if(image){
   const paneKey=lookup(panes,dest),pane=paneKey!==null?panes[paneKey]:null,tokens=[];
   if(pane&&pane.version===1&&Object.keys(pane).every(key=>(v2?['version','inkOnly','docked','ink']:['version','inkOnly','docked','strokes']).includes(key))&&(pane.strokes===undefined||typeof pane.strokes==='string'&&pane.strokes)&&(pane.ink===undefined||v2&&INK_ID.test(pane.ink))&&!(!v2&&pane.ink!==undefined)){lookup(panes,dest,placed.panes);tokens.push('.drawing');if(v2){if(pane.ink)tokens.push('ink='+attributeValue(pane.ink));}else tokens.push('strokes='+attributeValue(pane.strokes??dest+'.json'));if(typeof pane.docked==='boolean')tokens.push('docked='+pane.docked);if(pane.inkOnly===true)tokens.push('ink-only=true');}
   const widthKey=lookup(widths,dest),width=widthKey!==null?imageWidth(widths[widthKey]):null;
   if(width){tokens.push('width='+width);lookup(widths,dest,placed.widths);}
   return tokens.length?'{'+tokens.join(' ')+'}':'';
  }
  const key=lookup(attachments,dest);if(key===null)return '';lookup(attachments,dest,placed.linked);
  const info=attachments[key],tokens=[];
  // The link text is the title; one that differs from it (an older title with brackets, say) is kept as an attribute.
  if(typeof info?.title==='string'&&info.title&&info.title!==unescapeLabel(label))tokens.push('title="'+info.title.replace(/[\\"]/g,'\\$&')+'"');
  const reference=info?.reference;
  if(!v2){if(reference&&typeof reference==='object'){lookup(attachments,dest,placed.references);tokens.push("ink='"+JSON.stringify(reference).replace(/[\']/g,'\$&')+"'");}}
  else{const inkId=typeof info?.reference?.id==='string'&&INK_ID.test(info.reference.id)?info.reference.id:typeof info?.inkId==='string'&&INK_ID.test(info.inkId)?info.inkId:null;
  if(inkId){lookup(attachments,dest,placed.references);tokens.push('ink='+attributeValue(inkId));}}
  return tokens.length?'{'+tokens.join(' ')+'}':'';
 },added,{names:assetNames?new Set(assetNames):null,known:form=>has(attachments,form)});
 return {body,placed};
}
// What saving adds to a piece of Markdown (the PDF import budget counts pages without re-reading the whole note).
function additions(text,meta={}){const added=[],object=key=>meta&&meta[key]&&typeof meta[key]==='object'?meta[key]:{};const {placed}=writeBody(String(text??''),object('imageWidths'),object('graphicsPanes'),object('attachments'),added);return {added,placed};}
// In-memory {text, meta} → {text: file text, cache: the meta that is not the person's (rebuildable caches, unplaced values)}.
// `id` is a Markdown Notepad's identity: written when its front matter already has one or NoteMind writes a key of its own,
// so a plain file stays plain. Without `id` (an .nm, whose identity is its manifest) a `notemind-id` line is kept as it is.
function serialize(text,meta={},{id,assetNames,v2=false}={}){
 text=String(text??'');meta=meta&&typeof meta==='object'?meta:{};
 const cache=clone(meta)||{};for(const key of USER_KEYS)delete cache[key];
 // An explicit "none" (no tags, not pinned, nothing folded) carries no value; the cache keeps it so a file reads back exactly.
 if(Array.isArray(meta.tags)&&!meta.tags.length)cache.tags=[];if(meta.pinned===false)cache.pinned=false;if(Array.isArray(meta.collapsed)&&!meta.collapsed.length)cache.collapsed=[];
 const widths=meta.imageWidths&&typeof meta.imageWidths==='object'?meta.imageWidths:{},panes=meta.graphicsPanes&&typeof meta.graphicsPanes==='object'?meta.graphicsPanes:{},attachments=meta.attachments&&typeof meta.attachments==='object'?meta.attachments:{};
 const {body,placed}=writeBody(text,widths,panes,attachments,undefined,assetNames,v2);
 // Anything that found no place in the Markdown stays in the cache, so nothing is ever dropped.
 const rest=(object,done)=>{const out={};for(const [key,value] of Object.entries(object||{}))if(!done.has(key))out[key]=clone(value);return Object.keys(out).length?out:null;};
 const restWidths=rest(widths,placed.widths),restPanes=rest(panes,placed.panes);if(restWidths)cache.imageWidths=restWidths;if(restPanes)cache.graphicsPanes=restPanes;
 // A PDF's ink reference also stays in the cache: an older NoteMind's Clean Unused keeps the ink files only through it.
 if(cache.attachments){for(const [key,info] of Object.entries(cache.attachments)){if(!info||typeof info!=='object')continue;if(placed.linked.has(key))delete info.title;}}
 // Front matter.
 const original=typeof meta.frontMatter==='string'?entries(meta.frontMatter.split(LINE)):[];
 const values={};
 const tags=Array.isArray(meta.tags)?meta.tags.filter(tag=>typeof tag==='string'&&tag):[];if(tags.length)values.tags=tags;
 if(meta.pinned===true)values.pinned=true;
 const collapsed=Array.isArray(meta.collapsed)?meta.collapsed.filter(key=>typeof key==='string'):[];if(collapsed.length)values.collapsed=collapsed;
 if(meta.quickReference!==undefined&&meta.quickReference!==null&&meta.quickReference!=='')values.quickReference=meta.quickReference;
 const idGiven=typeof id==='string'&&!!id;
 if(idGiven&&(Object.keys(values).length||original.some(entry=>entry.key===ID_KEY)))values[ID_KEY]=id;
 const current={[ID_KEY]:values[ID_KEY],tags,pinned:meta.pinned===true,collapsed,quickReference:values.quickReference};
 const output=[],used=new Set();
 const replaced=original.map(entry=>{
  if(entry.key===ID_KEY&&!idGiven){used.add(ID_KEY);return entry.lines;}
  const known=entry.key!==null&&KNOWN.includes(entry.key)&&!used.has(entry.key)?knownValue(entry):null;
  if(known){
   used.add(entry.key);
   if(sameJson(known.value,current[entry.key]))return entry.lines;
   // Tags the library only normalized (a '#', more than 100, longer than 60 characters) are not an edit: the lines stay.
   if(entry.key==='tags'&&tags.length&&sameJson(normalizeTags(known.value),normalizeTags(tags)))return entry.lines;
   return has(values,entry.key)?frontMatterLines(entry.key,values[entry.key]):[];
  }
  if(entry.key!==null&&KNOWN.includes(entry.key))used.add(entry.key);
  return entry.lines;
 });
 for(const key of KNOWN)if(has(values,key)&&!used.has(key))output.push(...frontMatterLines(key,values[key]));
 for(const block of replaced)output.push(...block);
 while(output.length&&!output.at(-1).trim()&&original.length)output.pop();
 // The front matter keeps the file's line endings: the block's own, else the body's first line ending.
 const bom=body.startsWith('﻿'),bare=bom?body.slice(1):body,eol=typeof meta.frontMatter==='string'&&meta.frontMatter.includes('\n')?(meta.frontMatter.includes('\r\n')?'\r\n':'\n'):/^[^\n]*\r\n/.test(bare)?'\r\n':'\n';
 let head='';
 if(output.length)head='---'+eol+output.join(eol)+eol+'---'+eol;
 // An empty block the file already had stays; one emptied here by removing NoteMind's values goes.
 else if(frontMatterBlock(bare)||typeof meta.frontMatter==='string'&&!meta.frontMatter.trim())head='---'+eol+'---'+eol;
 // Empty containers the document already had stay as they were; ones emptied here by moving values out go.
 for(const key of ['imageWidths','graphicsPanes'])if(meta[key]&&typeof meta[key]==='object'&&!Object.keys(meta[key]).length)cache[key]={};
 if(cache.attachments)for(const [key,info] of Object.entries(cache.attachments))if(info&&typeof info==='object'&&!Object.keys(info).length&&Object.keys(attachments[key]||{}).length)delete cache.attachments[key];
 cache[MARKER]=1;
 return {text:(bom&&head?'﻿':'')+head+(bom&&head?bare:body),cache};
}
// The old place (manifest.meta / notemind.json) merged under what the Markdown says: the Markdown wins.
function merge(legacy,parsed){
 const meta=clone(legacy&&typeof legacy==='object'&&!Array.isArray(legacy)?legacy:{})||{};delete meta[MARKER];
 for(const key of ['tags','pinned','collapsed','quickReference','frontMatter'])if(has(parsed.meta,key))meta[key]=clone(parsed.meta[key]);
 for(const key of ['imageWidths','graphicsPanes'])if(parsed.meta[key])meta[key]={...(meta[key]&&typeof meta[key]==='object'?meta[key]:{}),...clone(parsed.meta[key])};
 const attachments=meta.attachments&&typeof meta.attachments==='object'?meta.attachments:null;
 for(const [key,link] of Object.entries(parsed.links||{})){
  const current=attachments&&has(attachments,key)&&attachments[key]&&typeof attachments[key]==='object'?attachments[key]:null;
  // Every linked asset gets an entry, so its title (the link text) survives even when no cache entry was kept.
  if(!current&&!link.reference&&!link.asset&&!link.inkId)continue;
  const entry={...(current||{})};
  if(link.reference)entry.reference=clone(link.reference);
  if(link.inkId)entry.inkId=link.inkId;
  // A title attribute wins; then an older NoteMind's stored title (its link text lost any brackets); then the link text.
  const title=link.titleAttribute||(typeof current?.title==='string'&&current.title?current.title:link.title);
  if(typeof title==='string'&&title)entry.title=title;
  meta.attachments ||= {};meta.attachments[key]=entry;
 }
 return meta;
}
// The in-memory shape every opened Notepad has (the library's defaults), so a file and the open copy compare equal.
function withDefaults(meta){
 const out={tags:[],pinned:false,collapsed:[],attachments:{},graphicsPanes:{},...(meta&&typeof meta==='object'?meta:{})};
 if(out.imageWidths&&typeof out.imageWidths==='object'&&!Object.keys(out.imageWidths).length)delete out.imageWidths;
 delete out[MARKER];
 return out;
}
// Whether a cache (manifest.meta / notemind.json meta) was written in this format.
const current=cache=>!!cache&&typeof cache==='object'&&cache[MARKER]===1;
// File text + the old metadata place → the in-memory document parts. `legacy`: 'archive' for an .nm whose manifest lacks the
// marker (its document.md is all body), 'markdown' for a .md whose notemind.json lacks it (front matter is still front matter).
function read(source,legacyMeta,{assetNames,id,legacy}={}){
 const parsed=parse(source,{assetNames,frontMatter:legacy!=='archive',attributes:!legacy});
 return {text:parsed.text,meta:merge(legacyMeta,parsed),id:parsed.id??id};
}
// What a file gets: `notShown` of a PDF (nm-compat.cjs) is only true of the document that is open.
function storedCache(...args){const written=serialize(...args);for(const info of Object.values(written.cache.attachments||{}))if(info&&typeof info==='object')delete info.notShown;return written;}
// The Markdown source view: the whole file text, and back. Values the text no longer carries come from the cache only.
const sourceText=(text,meta,options)=>serialize(text,meta,options).text;
function fromSource(source,meta,{assetNames}={}){
 const parsed=parse(source,{assetNames});
 return {text:parsed.text,meta:withDefaults(merge(serialize(parsed.text,meta).cache,parsed)),id:parsed.id};
}
// Caret positions between the source view (file text) and the body.
function bodyOffset(source,offset){
 source=String(source??'');const bom=source.startsWith('﻿'),block=frontMatterBlock(bom?source.slice(1):source),start=block?block.end+(bom?1:0):0;
 if(offset<=start)return 0;
 return Math.min(parse(source.slice(0,offset)).text.length,parse(source).text.length);
}
const sourceOffset=(text,meta,options,offset)=>serialize(String(text??'').slice(0,Math.max(0,offset)),meta,options).text.length;
// Order-independent comparison of two meta objects.
const sorted=value=>Array.isArray(value)?value.map(sorted):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sorted(value[key])])):value;
const sameMeta=(a,b)=>JSON.stringify(sorted(a??{}))===JSON.stringify(sorted(b??{}));
// The Markdown body without front matter or metadata attributes (search, previews, the web reader's list).
const body=source=>parse(source).text;
// Asset paths the Markdown itself references through metadata (drawing strokes, PDF ink pages).
function referencedAssets(meta){const out=new Set();for(const info of Object.values(meta?.attachments||{}))for(const page of Object.values(info?.reference?.pages||{}))if(typeof page?.asset==='string')out.add(page.asset);return [...out];}
// The keys a front matter names, in its order.
const frontMatterKeys=raw=>typeof raw==='string'?[...new Set(entries(raw.split(LINE)).map(entry=>entry.key).filter(key=>key!==null))]:[];
// The text of a .md file (§8.1 rule 1): the body exactly as it is, no {…} and no guard, after the front matter the person has. Of the keys NoteMind
// knows, only those already in it follow what was set since; none is added.
function plainText(text,meta){
 text=String(text??'');const raw=meta?.frontMatter;if(typeof raw!=='string')return text;
 const keys=frontMatterKeys(raw),bom=text.startsWith('\ufeff'),body=bom?text.slice(1):text,sample=/^[^\n]*\r\n/.test(body)?'\r\n':'\n';
 const head=serialize(sample,{frontMatter:raw,...Object.fromEntries(keys.filter(key=>KNOWN.includes(key)&&has(meta,key)).map(key=>[key,meta[key]]))}).text;
 return (bom?'\ufeff':'')+head.slice(0,head.length-sample.length)+body;
}
module.exports={storedCache,frontMatterKeys,plainText,frontMatterBlock,parse,serialize,additions,merge,read,withDefaults,body,referencedAssets,sourceText,fromSource,bodyOffset,sourceOffset,sameMeta,current,normalizeTags,escapeLabel,USER_KEYS,ID_KEY,MARKER,imageWidth};
