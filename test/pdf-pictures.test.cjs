const {test}=require('node:test'),assert=require('node:assert/strict'),{hiddenCheck}=require('./helpers/hidden-check.cjs');
test('PDF picture size and compression reach the saved file',{timeout:120000},()=>{
 const {run,result}=hiddenCheck('pdf-pictures',100000);
 assert.equal(result?.ok,true,result?.error||run.stderr||String(run.error||'the check wrote no report'));
});
