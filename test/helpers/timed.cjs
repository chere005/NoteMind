'use strict';
// A time limit inside a check that also proves other things. `measure` always runs, so the rest is always checked; `judge` sees
// its result only when the machine was quiet. Resolves to { value }, or { value, skip } with the reason why nothing was judged.
const {quiet}=require('./quiet-time.cjs');
async function timed(name,measure,judge){
 const done=await quiet(name,async()=>{const value=await measure();judge(value);return value;});
 return done.skip?{value:await measure(),skip:done.skip}:done;
}
module.exports={timed};
