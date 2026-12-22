'use strict';
// The only writer of startup.log. No name of a note or project reaches it (docs/NM-FORMAT-v2.md section 11.2): on a line with a
// .nm, .wm, .nmpr or .wmpr name, everything from the first quote or absolute path to the last such extension becomes "<file>".
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');

const EXTENSION=/(?<!<file>)\.(?:nmpr|wmpr|nm|wm)(?![A-Za-z0-9_])/gi;
// Where a name may start: an opening quote (not the apostrophe in a word), or a POSIX, drive letter or UNC path.
const START=/(?<![\p{L}\p{N}])["'‘“`]|(?<![\p{L}\p{N}_.<>-])\/(?!\s)|(?<![\p{L}\p{N}])[A-Za-z]:[\\/]|(?<![\p{L}\p{N}_\\])\\\\(?=[\p{L}\p{N}?.])/u;
// The messages that give a name without its extension. A quote in a name does not end it: the first one after a colon starts it.
const QUOTED=/(?:(?<=^|: |\\)".*"|"[^"]*")(?= is (?:locked|password protected|open in another program)| has unsaved changes )/g,EXISTS=/A project named (?!<file>).*(?= already exists)/g;
function scrubLine(text){
 // Electron quotes the channel, which stays.
 text=text.replace(/(remote method )'([\w:.-]+)'/g,'$1$2').replace(QUOTED,'"<file>"').replace(EXISTS,named=>'A project named <file>'+(/\.nmpr$/i.exec(named)?.[0]||''));
 const found=[...text.matchAll(EXTENSION)];if(!found.length)return text;
 const first=found[0].index,last=found.at(-1);let start=text.search(START);
 // A bare name ("protect: Foo.nm kept"): from the last colon before it.
 if(start<0||start>first){const colon=text.lastIndexOf(': ',first);start=colon<0?0:colon+2;}
 return text.slice(0,start)+'<file>'+text.slice(last.index);
}
const scrub=message=>String(message).split('\n').map(scrubLine).join('\n');

const logOf=folder=>path.join(folder,'startup.log');
const entry=message=>new Date().toISOString()+' '+scrub(message)+'\n';
const write=(folder,message)=>fs.promises.appendFile(logOf(folder),entry(message)).catch(()=>{});
// At quit, when the event loop is about to block.
const writeSync=(folder,message)=>{try{fs.appendFileSync(logOf(folder),entry(message));}catch{}};
// What earlier runs wrote, once a name has to leave it.
async function clean(folder){
 let text;try{text=await fs.promises.readFile(logOf(folder),'utf8');}catch(error){if(error.code==='ENOENT')return;throw error;}
 const next=text.split('\n').map(line=>{const stamp=/^\d{4}-\d\d-\d\dT[\d:.]+Z /.exec(line)?.[0]||'';return stamp+scrubLine(line.slice(stamp.length));}).join('\n');
 if(next===text)return;
 const temp=logOf(folder)+'.'+randomUUID()+'.tmp';
 try{await fs.promises.writeFile(temp,next,{flag:'wx'});await fs.promises.rename(temp,logOf(folder));}finally{await fs.promises.rm(temp,{force:true}).catch(()=>{});}
}
module.exports={scrub,write,writeSync,clean};
