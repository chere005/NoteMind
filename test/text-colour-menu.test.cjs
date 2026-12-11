// The native Format menu (macOS runs it; here the template is checked) lists Text Colour beside Highlight and sends fmtColour:<name>.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const keys=require('../src/main/keys.cjs'),palette=require('../src/shared/palette-data.cjs');
const sent=[],template=keys.menu(id=>()=>sent.push(id),'darwin');
test('Format lists Text Colour right after Highlight with Default and the nine palette names',()=>{
 const labels=template.map(item=>item.label);
 assert.equal(labels[labels.indexOf('Highlight')+1],'Text Colour');
 const colour=template.find(item=>item.label==='Text Colour');
 assert.deepEqual(colour.submenu.map(item=>item.type==='separator'?'-':item.label),['Default','-',...Object.keys(palette.colors).map(name=>name[0].toUpperCase()+name.slice(1))]);
 for(const item of colour.submenu.filter(item=>item.click))item.click();
 assert.deepEqual(sent,['fmtColour:default',...Object.keys(palette.colors).map(name=>'fmtColour:'+name)]);
});
test('the main process hides Text Colour in Markdown mode, as it does Highlight, and the renderer answers the command',()=>{
 assert.match(fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),/MARKDOWN_HIDDEN_LABELS=new Set\(\['Highlight','Text Colour'/);
 assert.match(fs.readFileSync(require.resolve('../src/renderer/renderer.js'),'utf8'),/\(pen\|cameraAspect\|fmtColour\):/);
 assert.match(fs.readFileSync(require.resolve('../src/renderer/notes-colour.js'),'utf8'),/fmtColour:/);
});
