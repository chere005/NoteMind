const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const palette=require('../scripts/build-palette.cjs'),json=JSON.parse(fs.readFileSync(palette.source,'utf8'));
const channel=v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;};
const luminance=hex=>{const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));return .2126*channel(r)+.7152*channel(g)+.0722*channel(b);};
const contrast=(a,b)=>{const [x,y]=[luminance(a),luminance(b)].sort((p,q)=>q-p);return (x+.05)/(y+.05);};

test('the committed palette files equal what the generator writes from palette/palette.json',()=>{
 const out=palette.build();
 assert.equal(fs.readFileSync(palette.cssFile,'utf8'),out.css,'src/renderer/palette.css is stale: run node scripts/build-palette.cjs');
 assert.equal(fs.readFileSync(palette.dataFile,'utf8'),out.data,'src/shared/palette-data.cjs is stale: run node scripts/build-palette.cjs');
});

test('palette.css defines every role and colour for light in :root and for dark under prefers-color-scheme',()=>{
 const css=fs.readFileSync(palette.cssFile,'utf8'),[light,dark]=css.split('@media (prefers-color-scheme: dark)');
 assert.ok(dark,'a dark block exists');
 for(const group of ['roles','colors'])for(const [name,value] of Object.entries(json[group])){
  const property=group==='roles'?'--pal-'+name:'--pal-color-'+name;
  assert.ok(light.includes(property+':'+value.light+';'),property+' light');
  assert.ok(dark.includes(property+':'+value.dark+';'),property+' dark');
 }
 for(const name of Object.keys(json.colors))assert.ok(css.includes('.nm-color-'+name+'{color:var(--pal-color-'+name+')}'),'class for '+name);
});

test('the generator refuses a palette that is not agentsuite-palette version 1 with #rrggbb values',()=>{
 const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'palette-'));
 try{
  const file=path.join(root,'p.json');
  fs.writeFileSync(file,JSON.stringify({...json,version:2}));assert.throws(()=>palette.build(file),/version 1/);
  fs.writeFileSync(file,JSON.stringify({...json,colors:{red:{light:'red',dark:'#ffffff'}}}));assert.throws(()=>palette.build(file),/colors\.red\.light/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('every text colour reads at 4.5:1 or better on the page and on code, in both modes',()=>{
 for(const mode of ['light','dark'])for(const [name,value] of Object.entries(json.colors)){
  assert.ok(contrast(value[mode],json.roles.background[mode])>=4.5,name+' on background in '+mode+': '+contrast(value[mode],json.roles.background[mode]).toFixed(2));
  assert.ok(contrast(value[mode],json.roles['code-background'][mode])>=4.5,name+' on code-background in '+mode+': '+contrast(value[mode],json.roles['code-background'][mode]).toFixed(2));
 }
});

test('text, heading, link and code roles read at 4.5:1 or better in both modes',()=>{
 for(const mode of ['light','dark']){
  for(const role of ['text','text-muted','heading-1','heading-2','heading-3','link'])assert.ok(contrast(json.roles[role][mode],json.roles.background[mode])>=4.5,role+' '+mode);
  assert.ok(contrast(json.roles.accent[mode],json.roles.background[mode])>=3,'accent (not text) '+mode);
  assert.ok(contrast(json.roles['code-text'][mode],json.roles['code-background'][mode])>=4.5,'code-text '+mode);
  assert.ok(contrast(json.roles.text[mode],json.roles['highlight-background'][mode])>=4.5,'text on highlight '+mode);
  assert.ok(contrast(json.roles.text[mode],json.roles['selection-background'][mode])>=4.5,'text on selection '+mode);
 }
});

test('the nine colour names are the ones the text colour grammar accepts',()=>{
 assert.deepEqual([...require('../src/shared/text-colour.cjs').NAMES],Object.keys(json.colors));
 assert.equal(Object.keys(json.colors).length,9);
});

test('every colour reads at 4.5:1 or better over the highlight and over the selection, in both modes',()=>{
 for(const mode of ['light','dark'])for(const [name,value] of Object.entries(json.colors))for(const role of ['highlight-background','selection-background'])
  assert.ok(contrast(value[mode],json.roles[role][mode])>=4.5,name+' on '+role+' in '+mode+': '+contrast(value[mode],json.roles[role][mode]).toFixed(2));
});
