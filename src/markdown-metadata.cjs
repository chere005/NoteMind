// NoteMind keeps everything a person sets on a Notepad inside its Markdown (FORMAT.md, "Metadata in the Markdown"):
// YAML front matter for Notepad-level values and Pandoc-style {…} attributes after pictures, drawings and PDF links.
// In memory a document stays {text, meta}: `parse` lifts the metadata out of the file text, `serialize` puts it back.
// Both directions skip the same regions (fenced and indented code, code spans), so a round trip is exact.
'use strict';
const KNOWN=['id','tags','pinned','collapsed','quickReference'];
const USER_KEYS=['tags','pinned','collapsed','quickReference','frontMatter','imageWidths','graphicsPanes'];
const MIN_WIDTH=16,MAX_WIDTH=8192;
const has=(object,key)=>!!object&&Object.prototype.hasOwnProperty.call(object,key);
const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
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
   return {inner,end:rows[i].end===source.length&&!source.endsWith('\n')?source.length:rows[i].end};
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
 if(entry.key==='id'){const id=String(parsed.value);return id?{value:id}:null;}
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
 if(key==='id')return ['id: '+quote(value)];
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
  else if(token.type==='pair'&&token.name==='docked'){if(!['true','false'].includes(token.value))return null;out.docked=token.value==='true';}
  else if(token.type==='pair'&&token.name==='ink-only'){if(token.value!=='true')return null;out.inkOnly=true;}
  else if(token.type==='flag'&&token.name==='ink-only')out.inkOnly=true;
  else return null;
 }
 if(!out.drawing&&(out.strokes!==undefined||out.docked!==undefined||out.inkOnly))return null;
 return out;
}
function linkAttributes(content){
 const tokens=parseAttributes(content);if(!tokens||tokens.length!==1||tokens[0].type!=='pair'||tokens[0].name!=='ink')return null;
 let reference;try{reference=JSON.parse(tokens[0].value);}catch{return null;}
 return reference&&typeof reference==='object'&&!Array.isArray(reference)?{reference}:null;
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
// visit({image,dest,label}) → {attributes}: string to place after ')' when writing; reading gets {found} with attributes.
function scanInline(s,mode,visit,added){
 let out='',i=0;
 while(i<s.length){
  const c=s[i];
  if(c==='\\'){out+=s.slice(i,i+2);i+=2;continue;}
  if(c==='`'){const end=skipCode(s,i);out+=s.slice(i,end);i=end;continue;}
  const image=c==='!'&&s[i+1]==='[';
  if(image||c==='['){
   const open=image?i+1:i,close=closeBracket(s,open);
   if(close>0&&s[close+1]==='('){
    const target=destination(s,close+1);
    if(target){
     const label=s.slice(open+1,close),inner=image?label:scanInline(label,mode,visit,added);
     out+=s.slice(i,open+1)+inner+s.slice(close,target.end);i=target.end;
     const extra=handleAttributes();if(extra&&added)added.push(extra);out+=extra;continue;
     function handleAttributes(){
      let text='';
      if(mode==='read'){
       const block=attributeBlock(i,s,image);
       visit({image,dest:target.dest,label,attributes:block?.attributes||null});
       if(block)i+=block.length;
      }else{
       text+=visit({image,dest:target.dest,label})||'';
      }
      // A literal {…} that would read as metadata is written as \{…} and read back as {…}.
      if(mode==='read'&&s[i]==='\\'&&attributeBlock(i+1,s,image)){i++;}
      else if(mode==='write'&&attributeBlock(i,s,image))text+='\\';
      return text;
     }
    }
   }
  }
  out+=c;i++;
 }
 return out;
}
const fence=/^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?[ \t]*(`{3,}|~{3,})/,listItem=/^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/,indent=/^(?: {4}|\t)/;
function scanBody(body,mode,visit,added){
 // Fenced code and indented code pass through untouched; everything else is scanned a paragraph at a time.
 let out='',chunk='',open=null,code=false,list=false,blank=true;
 const flush=()=>{if(chunk){out+=scanInline(chunk,mode,visit,added);chunk='';}};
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
function keyFor(dest,names){
 const decoded=decode(dest);
 if(names){if(names.has(dest))return dest;if(names.has(decoded))return decoded;}
 return names?decoded:dest;
}
// File text → {text, meta, id}. `meta` holds only what the Markdown declares; `assetNames` maps link targets to asset keys.
function parse(source,{assetNames}={}){
 source=String(source??'');
 const names=assetNames?new Set(assetNames):null,meta={};let id,body=source;
 const block=frontMatterBlock(source.replace(/^﻿/,''));
 if(block){
  body=source.replace(/^﻿/,'').slice(block.end);
  const list=entries(block.inner),seen=new Set();let unknown=false;
  for(const entry of list){
   if(entry.key===null){if(entry.lines.some(line=>line.trim()))unknown=true;continue;}
   const known=KNOWN.includes(entry.key)&&!seen.has(entry.key)?knownValue(entry):null;
   if(!known){unknown=true;continue;}seen.add(entry.key);
   if(entry.key==='id')id=known.value;
   else if(entry.key==='pinned'){if(known.value)meta.pinned=true;else meta.pinned=false;}
   else meta[entry.key]=known.value;
  }
  if(unknown)meta.frontMatter=block.inner.join('\n');
 }
 const imageWidths={},graphicsPanes={},attachments={};
 const text=scanBody(body,'read',({image,dest,label,attributes})=>{
  const key=keyFor(dest,names);
  if(image){
   if(!attributes)return;
   if(attributes.width&&!has(imageWidths,key))imageWidths[key]=attributes.width;
   if(attributes.drawing&&!has(graphicsPanes,key))graphicsPanes[key]={version:1,...(attributes.inkOnly?{inkOnly:true}:{}),...(typeof attributes.docked==='boolean'?{docked:attributes.docked}:{})};
  }else{
   const entry=has(attachments,key)?attachments[key]:(attachments[key]={});
   if(entry.title===undefined)entry.title=label;
   if(attributes?.reference&&!entry.reference)entry.reference=attributes.reference;
  }
 });
 if(Object.keys(imageWidths).length)meta.imageWidths=imageWidths;
 if(Object.keys(graphicsPanes).length)meta.graphicsPanes=graphicsPanes;
 return {text,meta,id,links:attachments,frontMatter:!!block};
}
// The {…} attributes a body gets on saving, and which values found a place.
function writeBody(text,widths,panes,attachments,added){
 const placed={widths:new Set(),panes:new Set(),references:new Set(),linked:new Set()};
 const lookup=(object,dest)=>has(object,dest)?dest:has(object,decode(dest))?decode(dest):null;
 const body=scanBody(text,'write',({image,dest})=>{
  if(image){
   const paneKey=lookup(panes,dest),widthKey=lookup(widths,dest),pane=paneKey!==null?panes[paneKey]:null,width=widthKey!==null?imageWidth(widths[widthKey]):null;const tokens=[];
   if(pane&&pane.version===1&&Object.keys(pane).every(key=>['version','inkOnly','docked'].includes(key))){tokens.push('.drawing','strokes='+attributeValue(dest+'.json'));if(typeof pane.docked==='boolean')tokens.push('docked='+pane.docked);if(pane.inkOnly===true)tokens.push('ink-only=true');placed.panes.add(paneKey);}
   if(width){tokens.push('width='+width);placed.widths.add(widthKey);}
   return tokens.length?'{'+tokens.join(' ')+'}':'';
  }
  const key=lookup(attachments,dest);if(key===null)return '';placed.linked.add(key);
  const reference=attachments[key]?.reference;
  if(reference&&typeof reference==='object'){placed.references.add(key);return "{ink='"+JSON.stringify(reference).replace(/[\\']/g,'\\$&')+"'}";}
  return '';
 },added);
 return {body,placed};
}
// What saving adds to a piece of Markdown (the PDF import budget counts pages without re-reading the whole note).
function additions(text,meta={}){const added=[],object=key=>meta&&meta[key]&&typeof meta[key]==='object'?meta[key]:{};const {placed}=writeBody(String(text??''),object('imageWidths'),object('graphicsPanes'),object('attachments'),added);return {added,placed};}
// In-memory {text, meta} → {text: file text, cache: the meta that is not the person's (rebuildable caches, unplaced values)}.
function serialize(text,meta={},{id}={}){
 text=String(text??'');meta=meta&&typeof meta==='object'?meta:{};
 const cache=clone(meta)||{};for(const key of USER_KEYS)delete cache[key];
 // An explicit "none" (no tags, not pinned, nothing folded) carries no value; the cache keeps it so a file reads back exactly.
 if(Array.isArray(meta.tags)&&!meta.tags.length)cache.tags=[];if(meta.pinned===false)cache.pinned=false;if(Array.isArray(meta.collapsed)&&!meta.collapsed.length)cache.collapsed=[];
 const widths=meta.imageWidths&&typeof meta.imageWidths==='object'?meta.imageWidths:{},panes=meta.graphicsPanes&&typeof meta.graphicsPanes==='object'?meta.graphicsPanes:{},attachments=meta.attachments&&typeof meta.attachments==='object'?meta.attachments:{};
 const {body,placed}=writeBody(text,widths,panes,attachments);
 // Anything that found no place in the Markdown stays in the cache, so nothing is ever dropped.
 const rest=(object,done)=>{const out={};for(const [key,value] of Object.entries(object||{}))if(!done.has(key))out[key]=clone(value);return Object.keys(out).length?out:null;};
 const restWidths=rest(widths,placed.widths),restPanes=rest(panes,placed.panes);if(restWidths)cache.imageWidths=restWidths;if(restPanes)cache.graphicsPanes=restPanes;
 if(cache.attachments){for(const [key,info] of Object.entries(cache.attachments)){if(!info||typeof info!=='object')continue;if(placed.linked.has(key))delete info.title;if(placed.references.has(key))delete info.reference;}}
 // Front matter.
 const values={};
 if(typeof id==='string'&&id)values.id=id;
 const tags=Array.isArray(meta.tags)?meta.tags.filter(tag=>typeof tag==='string'&&tag):[];if(tags.length)values.tags=tags;
 if(meta.pinned===true)values.pinned=true;
 const collapsed=Array.isArray(meta.collapsed)?meta.collapsed.filter(key=>typeof key==='string'):[];if(collapsed.length)values.collapsed=collapsed;
 if(meta.quickReference!==undefined&&meta.quickReference!==null&&meta.quickReference!=='')values.quickReference=meta.quickReference;
 const current={id:values.id,tags:tags,pinned:meta.pinned===true,collapsed:collapsed,quickReference:values.quickReference};
 const output=[];const original=typeof meta.frontMatter==='string'?entries(meta.frontMatter.split(LINE)):[];const used=new Set();
 const replaced=original.map(entry=>{
  const known=entry.key!==null&&KNOWN.includes(entry.key)&&!used.has(entry.key)?knownValue(entry):null;
  if(known){used.add(entry.key);if(JSON.stringify(known.value)===JSON.stringify(current[entry.key]))return entry.lines;return has(values,entry.key)?frontMatterLines(entry.key,values[entry.key]):[];}
  if(entry.key!==null&&KNOWN.includes(entry.key))used.add(entry.key);
  return entry.lines;
 });
 for(const key of KNOWN)if(has(values,key)&&!used.has(key))output.push(...frontMatterLines(key,values[key]));
 for(const block of replaced)output.push(...block);
 while(output.length&&!output.at(-1).trim()&&original.length)output.pop();
 let head='';
 if(output.length)head='---\n'+output.join('\n')+'\n---\n';
 else if(frontMatterBlock(body.replace(/^﻿/,'')))head='---\n---\n';
 // Empty containers the document already had stay as they were; ones emptied here by moving values out go.
 for(const key of ['imageWidths','graphicsPanes'])if(meta[key]&&typeof meta[key]==='object'&&!Object.keys(meta[key]).length)cache[key]={};
 if(cache.attachments)for(const [key,info] of Object.entries(cache.attachments))if(info&&typeof info==='object'&&!Object.keys(info).length&&Object.keys(attachments[key]||{}).length)delete cache.attachments[key];
 return {text:head+body,cache};
}
// The old place (manifest.meta / notemind.json) merged under what the Markdown says: the Markdown wins.
function merge(legacy,parsed){
 const meta=clone(legacy&&typeof legacy==='object'&&!Array.isArray(legacy)?legacy:{})||{};
 for(const key of ['tags','pinned','collapsed','quickReference','frontMatter'])if(has(parsed.meta,key))meta[key]=clone(parsed.meta[key]);
 for(const key of ['imageWidths','graphicsPanes'])if(parsed.meta[key])meta[key]={...(meta[key]&&typeof meta[key]==='object'?meta[key]:{}),...clone(parsed.meta[key])};
 const attachments=meta.attachments&&typeof meta.attachments==='object'?meta.attachments:null;
 for(const [key,link] of Object.entries(parsed.links||{})){
  const current=attachments&&has(attachments,key)&&attachments[key]&&typeof attachments[key]==='object'?attachments[key]:null;
  if(link.reference){meta.attachments ||= {};meta.attachments[key]={...(current||{}),reference:clone(link.reference)};}
  if((current||link.reference)&&typeof link.title==='string'&&link.title)meta.attachments[key].title=link.title;
 }
 return meta;
}
// The in-memory shape every opened Notepad has (the library's defaults), so a file and the open copy compare equal.
function withDefaults(meta){
 const out={tags:[],pinned:false,collapsed:[],attachments:{},graphicsPanes:{},...(meta&&typeof meta==='object'?meta:{})};
 if(out.imageWidths&&typeof out.imageWidths==='object'&&!Object.keys(out.imageWidths).length)delete out.imageWidths;
 return out;
}
// File text + the old metadata place → the in-memory document parts.
function read(source,legacyMeta,{assetNames,id}={}){
 const parsed=parse(source,{assetNames});
 return {text:parsed.text,meta:merge(legacyMeta,parsed),id:parsed.id??id};
}
// The Markdown body without front matter or metadata attributes (search, previews, the web reader's list).
const body=source=>parse(source).text;
// Asset paths the Markdown itself references through metadata (drawing strokes, PDF ink pages).
function referencedAssets(meta){const out=new Set();for(const info of Object.values(meta?.attachments||{}))for(const page of Object.values(info?.reference?.pages||{}))if(typeof page?.asset==='string')out.add(page.asset);return [...out];}
module.exports={parse,serialize,additions,merge,read,withDefaults,body,referencedAssets,USER_KEYS,imageWidth};
