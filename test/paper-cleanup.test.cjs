const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {hiddenCheck}=require('./helpers/hidden-check.cjs');

test('paper cleanup uses the image context menu and opens it on a chosen Tablet paper colour',{
  skip:process.platform==='darwin'?false:'the hidden app check needs the Mac app',
  timeout:90000,
},()=>{
  const {run,result}=hiddenCheck('paper-cleanup',75000);
  assert.ok(result,'the check wrote no report: '+(run.stderr||run.error||'').toString().slice(0,600));
  assert.equal(result.ok,true,result.error);
  assert.equal(run.status,0);
  assert.equal(result.consoleErrors?.length||0,0,(result.consoleErrors||[]).join('\n'));
  assert.ok(result.checks.length>=7,'all cleanup, colour and preservation checks ran');
  for(const name of ['context-light','paper-choices-light','paper-choices-dark','tablet-light','tablet-dark'])assert.ok(fs.existsSync(path.join(result.root,name+'.png')),name+' capture exists');
});
