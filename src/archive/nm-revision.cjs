'use strict';
// The revision of a version 2 .nm (docs/NM-FORMAT-v2.md section 7.2): its stamp, never a hash of the whole file. The stamp is the
// file's length, its modification time and the hash of its authoritative central directory (which lists every entry's size, CRC-32
// and offset). The revision is a 64-digit hex digest of those three values so it keeps the shape every revision has.
const fsp=require('node:fs/promises'),{createHash}=require('node:crypto');
const zip=require('./nm-zip.cjs'),{fileStamp}=require('../main/file-stamp.cjs');
const revisionOfStamp=stamp=>createHash('sha256').update('notemind-nm-stamp\0'+stamp.size+'\0'+Math.floor(stamp.mtimeMs)+'\0'+stamp.directory).digest('hex');
// {sha256, bytes, stamp?, nm:true} for a readable version 2 archive, null when the file is missing, undefined when it is not a v2 .nm.
async function nmRevision(file,{includeStat=false}={}){
 let before;try{before=await fsp.stat(file,{bigint:true});}catch(error){if(error.code==='ENOENT')return null;throw error;}
 if(!before.isFile())throw Error('The save target is not a regular file.');
 let archive;try{archive=await zip.openArchive(file,{legacy:false});}catch{return undefined;}
 try{
  const entry=archive.byName.get('manifest.json');if(!entry)return undefined;
  try{if(JSON.parse((await zip.readEntry(archive,entry)).toString('utf8')).version!==2)return undefined;}catch{return undefined;}
  const after=await fsp.stat(file,{bigint:true});
  if(after.size!==before.size||after.mtimeNs!==before.mtimeNs)throw Error('The file changed while its save revision was being read.');
  const result={sha256:revisionOfStamp({size:Number(after.size),mtimeMs:Math.floor((await fsp.stat(file)).mtimeMs),directory:archive.cdHash}),bytes:Number(after.size),nm:true};
  if(includeStat)result.stamp=fileStamp(after);
  return result;
 }finally{await archive.close();}
}
// A version 2 .nm by its stamp; any other file (version 1, Markdown, text, Python) by the guarded full-file digest, as before.
async function fileRevision(file,options={}){
 if(/\.(nm|wm)$/i.test(file)){const revision=await nmRevision(file,options);if(revision!==undefined)return revision;}
 return require('../main/source-file-revision.cjs').sourceFileRevision(file,options);
}
module.exports={nmRevision,fileRevision,revisionOfStamp};
