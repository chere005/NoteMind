// Exercises the real writing bar, verifies aligned hit shapes, and captures both themes.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {hiddenCheck}=require('./helpers/hidden-check.cjs');

test('the writing toolbar uses consistent icons and centered hover targets',{
  skip:process.platform==='darwin'?false:'the hidden app check needs the Mac app',
  timeout:90000,
},()=>{
  const {run,result}=hiddenCheck('editor-toolbar',75000);
  assert.ok(result,'the check wrote no report: '+(run.stderr||run.error||'').toString().slice(0,600));
  assert.equal(result.ok,true,result.error);
  assert.equal(run.status,0);
  assert.ok(result.checks.length>=26,'every toolbar and behavior check ran: '+result.checks.length);
  for (const theme of ['light','dark']) for (const state of ['toolbar-', 'toolbar-hover-', 'date-menu-']) {
    const name = state + theme + '.png';
    assert.ok(fs.existsSync(path.join(result.root, name)), name + ' capture exists');
  }
});
