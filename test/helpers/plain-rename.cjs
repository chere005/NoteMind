// Tests that stand in for fs/promises.rename or unlink (a drive that refuses, a step that takes long) reach replace-file.cjs through this: while one
// of the two is replaced, it makes that one call and nothing else. Every other test of the same file runs the whole routine. What that does itself
// is in replace-file.test.cjs and same-instant.test.cjs.
const fsp=require('node:fs/promises'),{rename,unlink}=fsp;
Object.defineProperty(require('../../src/archive/replace-file.cjs').seams,'io',{configurable:true,enumerable:true,get:()=>fsp.rename!==rename||fsp.unlink!==unlink?fsp:null,set(){}});
