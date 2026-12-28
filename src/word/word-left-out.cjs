'use strict';
// What a Word file holds and the import does not take in, in plain lines. Only names and small parts are read; the file is never changed.
const {discard}=require('./word-import-source.cjs');
const PART=/(?:^|\/)(?:(?:header|footer)\d*\.xml|comments\.xml|embeddings\/[^/]+|charts\/chart\d*\.xml|diagrams\/data\d*\.xml)$/i,MAX=8*1024*1024;
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
// The text of a header or footer without its fields, as a page number is no text somebody wrote.
// One pass over the tags, as a file from elsewhere can hold any number of them, closed or not.
function writtenText(xml){
 let depth=0,simple=0,text=false,out='';
 for(let at=0;at<xml.length;){
  const open=xml.indexOf('<',at),until=open<0?xml.length:open;if(text&&!depth&&!simple)out+=xml.slice(at,until);
  const end=open<0?-1:xml.indexOf('>',open);if(end<0)break;at=end+1;
  const tag=xml.slice(open+1,end),name=/^\/?[\w:]+/.exec(tag)?.[0],empty=tag.endsWith('/');text=name==='w:t'&&!empty;
  if(name==='w:fldChar'){const kind=/w:fldCharType="(\w+)"/.exec(tag)?.[1];if(kind==='begin')depth++;else if(kind==='end')depth=Math.max(0,depth-1);}
  else if(name==='w:fldSimple')simple+=empty?0:1;else if(name==='/w:fldSimple')simple=Math.max(0,simple-1);
  else if(name==='w:tab'||name==='w:br'||name==='/w:p')out+=' ';
 }
 return out.replace(/&(amp|lt|gt|quot|apos);/g,(_,name)=>entities[name]).replace(/\s+/g,' ').trim();
}
const count=(number,one)=>number===1?'1 '+one:number+' '+one+'s',quoted=text=>'“'+(text.length>80?text.slice(0,79)+'…':text)+'”';
async function wordLeftOut(source,{check=()=>{}}={}){
 const found=[...(await source.scan({has:name=>PART.test(name)})).entries()],named=pattern=>found.filter(([name])=>pattern.test(name)).sort(([a],[b])=>a<b?-1:1),lines=[];
 const read=async(name,entry)=>{check();if(entry.original>MAX)return null;const {bytes}=await source.readOwned(name,{maxBytes:MAX});try{return bytes.toString('utf8');}finally{discard(bytes);}};
 for(const [kind,label] of [['header','Page headers'],['footer','Page footers']]){
  const texts=new Set();let images=0;
  for(const [name,entry] of named(new RegExp('(?:^|/)'+kind+'\\d*\\.xml$','i'))){const xml=await read(name,entry);if(xml===null){texts.add('…');continue;}const text=writtenText(xml);if(/[\p{L}\p{N}]/u.test(text))texts.add(text);if(/<(?:w:drawing|w:pict|v:imagedata)\b/.test(xml))images++;}
  if(texts.size||images)lines.push(label+': '+[...[...texts].slice(0,4).map(quoted),...(texts.size>4?[(texts.size-4)+' more']:[]),...(images?['with a picture']:[])].join(', '));
 }
 let comments=0;for(const [name,entry] of named(/(?:^|\/)comments\.xml$/i)){const xml=await read(name,entry);comments+=xml===null?1:(xml.match(/<w:comment[\s>]/g)||[]).length;}
 if(comments)lines.push(count(comments,'comment'));
 const files=named(/(?:^|\/)embeddings\//i).map(([name])=>name.split('/').pop()),charts=named(/\/charts\//i).length,diagrams=named(/\/diagrams\//i).length;
 if(files.length)lines.push('Embedded files: '+files.slice(0,6).join(', ')+(files.length>6?' and '+(files.length-6)+' more':''));
 if(charts)lines.push(count(charts,'chart'));if(diagrams)lines.push(count(diagrams,'diagram'));
 return lines;
}
module.exports={wordLeftOut,writtenText};
