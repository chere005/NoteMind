'use strict';

const path=require('node:path');
const {keyPath}=require('./path-key.cjs');
const {readFileStamp,sameFileStamp}=require('./file-stamp.cjs');
const {sourceFileRevision}=require('./source-file-revision.cjs');

function createFileRevisionCache({maxEntries=1024,revision=sourceFileRevision,stamp=readFileStamp}={}){
 const entries=new Map();
 const key=file=>keyPath(path.resolve(file));

 function remember(file,sha256,fileStamp){
  if(typeof file!=='string'||typeof sha256!=='string'||!fileStamp)return false;
  const id=key(file);entries.delete(id);entries.set(id,{file:path.resolve(file),sha256,stamp:fileStamp});
  while(entries.size>maxEntries)entries.delete(entries.keys().next().value);
  return true;
 }

 function forget(file){if(typeof file==='string')entries.delete(key(file));}

 async function current(file,expected){
  const id=key(file),known=entries.get(id),observed=await stamp(file);
  if(!observed){entries.delete(id);return {revision:null,stamp:null,changed:true};}
  if(known&&sameFileStamp(known.stamp,observed)){
   entries.delete(id);entries.set(id,known);
   return {revision:known.sha256,stamp:known.stamp,changed:known.sha256!==expected};
  }
  const read=await revision(file,{includeStat:true});
  if(!read){entries.delete(id);return {revision:null,stamp:null,changed:expected!==null};}
  const result={revision:read.sha256,stamp:read.stamp,changed:read.sha256!==expected};
  remember(file,result.revision,result.stamp);
  return result;
 }

 return {remember,forget,current,clear:()=>entries.clear(),size:()=>entries.size};
}

const shared=createFileRevisionCache();
module.exports={createFileRevisionCache,shared};
