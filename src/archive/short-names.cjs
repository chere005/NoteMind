'use strict';
// The names of temporary and lock files beside a file: its own name with something added, or a hash of its name where that would be
// longer than a drive allows (255 characters on Windows, 255 bytes elsewhere). The hash is of the name without its case, so every
// spelling of one name has one lock.
const path=require('node:path'),{createHash}=require('node:crypto');
const fits=name=>(process.platform==='win32'?name.length:Buffer.byteLength(name))<=255;
const shortName=name=>'.nm-'+createHash('sha256').update(name.normalize('NFC').toLowerCase()).digest('hex').slice(0,32);
function beside(file,tail,prefix=''){const name=path.basename(file),full=prefix+name+tail;return path.join(path.dirname(file),fits(full)?full:shortName(name)+tail);}
module.exports={beside,shortName};
