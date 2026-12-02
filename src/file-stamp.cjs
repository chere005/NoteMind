'use strict';

const fs=require('node:fs/promises');

function nanos(value,milliseconds){
 if(value!==undefined)return String(value);
 return String(BigInt(Math.trunc(Number(milliseconds)*1e6)));
}

function fileStamp(stat){
 return {dev:String(stat.dev),ino:String(stat.ino),size:String(stat.size),mtimeNs:nanos(stat.mtimeNs,stat.mtimeMs),ctimeNs:nanos(stat.ctimeNs,stat.ctimeMs)};
}

function sameFileStamp(a,b){
 return !!a&&!!b&&['dev','ino','size','mtimeNs','ctimeNs'].every(key=>a[key]===b[key]);
}

async function readFileStamp(file){
 let stat;
 try{stat=await fs.stat(file,{bigint:true});}
 catch(error){if(error.code==='ENOENT')return null;throw error;}
 if(!stat.isFile())throw Error('The save target is not a regular file.');
 return fileStamp(stat);
}

module.exports={fileStamp,sameFileStamp,readFileStamp};
