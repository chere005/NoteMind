const {test}=require('node:test');
const assert=require('node:assert/strict');
const {hiddenCheck}=require('./helpers/hidden-check.cjs');

test('Recently Deleted keeps a deleted copy when its Notepad is duplicated again and clears only the confirmed entries', {
 skip:process.platform==='darwin'?false:'the hidden app check needs the Mac app',
 timeout:65000,
},()=>{
 const {run,result}=hiddenCheck('recently-deleted',55000);
 assert.ok(result,'the check wrote no report: '+String(run.stderr||run.error||'').slice(0,1000));
 assert.equal(result.ok,true,[result.error,JSON.stringify(result.state)].filter(Boolean).join('\n'));
 assert.equal(run.status,0);
 assert.equal(result.pictures.length,2);
});
