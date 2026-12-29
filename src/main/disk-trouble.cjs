'use strict';
// Whether an error comes from the disk (full, read only, not allowed, taken away), as opposed to NoteMind refusing something, and what to say of it.
const CODES=new Set(['ENOSPC','EDQUOT','EROFS','EACCES','EPERM','EIO','ENXIO','ENODEV','EBUSY']);
const codeOf=error=>CODES.has(error?.code)?error.code:/\b(ENOSPC|EDQUOT|EROFS|EACCES|EPERM|EIO|ENXIO|ENODEV|EBUSY)\b/.exec(error?.message||'')?.[1]||(/no space left|disk is full/i.test(error?.message||'')?'ENOSPC':null);
const diskTrouble=error=>!!codeOf(error);
const SAID={ENOSPC:'The disk with NoteMind\'s own data is full.',EDQUOT:'The disk with NoteMind\'s own data is full.',EROFS:'The disk with NoteMind\'s own data is read only.'};
// For what NoteMind keeps for itself: a recovery copy, a version, its working copy of a note.
const ownDisk=error=>{const code=codeOf(error);return code?SAID[code]||'NoteMind\'s own data folder cannot be written ('+code+').':String(error?.message||error);};
// For a write that failed on either disk, without codes in front or paths. `own`: the folder of NoteMind's own data, which the message may name.
const SAYS={ENOSPC:'The disk is full.',EDQUOT:'The disk is full.',EROFS:'The disk is read only.'};
const eitherDisk=(error,own=null)=>{const message=String(error?.message||error),code=codeOf(error)||/^(E[A-Z]{3,}): /.exec(message)?.[1];return !code?message:own&&message.includes(own)?ownDisk(error):SAYS[code]||'The disk refused it ('+code+').';};
module.exports={diskTrouble,ownDisk,eitherDisk};
