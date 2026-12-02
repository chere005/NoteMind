// Every app carries its full icon set, shipped or not: assets/icons/ is drawn from assets/logo.svg by MindSuite's
// one renderer (node ../MindSuite/tools/make-app-icons.mjs --svg assets/logo.svg --out assets/icons). iOS, Apple
// touch and Android background are opaque RGB (colour type 2); the rest keep alpha (type 6).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const SET=[['ios/icon-1024.png',1024,2],['android/foreground.png',1024,6],['android/background.png',1024,2],['android/monochrome.png',1024,6],['desktop/icon.png',1024,6],['web/favicon-16.png',16,6],['web/favicon-32.png',32,6],['web/apple-touch-icon-180.png',180,2],['web/icon-192.png',192,6],['web/icon-512.png',512,6]];
test('assets/icons holds every scenario of the full set',()=>{
 for(const [file,size,type] of SET){
  const png=fs.readFileSync(path.join(__dirname,'../assets/icons',file));
  assert.equal(png.readUInt32BE(16),size,file);assert.equal(png.readUInt32BE(20),size,file);assert.equal(png[25],type,file);
 }
});
