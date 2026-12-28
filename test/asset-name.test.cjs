const{test}=require('node:test'),assert=require('node:assert/strict');
const {assetName,attachmentName}=require('../src/shared/asset-name.js');
test('generated asset names carry a local time stamp and never a uuid',()=>{
 const at=new Date(2026,11,10,14,5,9,42);
 assert.equal(assetName('picture','png',null,at),'assets/picture-20261210-140509-042.png');
 assert.equal(assetName('picture','.PNG',null,at),'assets/picture-20261210-140509-042-2.png','a name issued before is not reused');
 assert.equal(assetName('picture','png',null,new Date(2026,11,10,14,5,9,43)),'assets/picture-20261210-140509-043.png');
 assert.equal(assetName('edited','png',{'assets/edited-20261210-140510-000.png':'x'},new Date(2026,11,10,14,5,10,0)),'assets/edited-20261210-140510-000-2.png','a name the note holds gets -n');
 assert.equal(assetName('scan','pdf',new Set(),new Date(2026,0,2,3,4,5,6)),'assets/scan-20260102-030405-006.pdf');
 assert.doesNotMatch(assetName('picture','png'),/[0-9a-f]{8}-[0-9a-f]{4}-/);
});
test('attachments keep their own name and number a repeat',()=>{
 assert.equal(attachmentName('/x/Quarterly report.pdf'),'assets/Quarterly-report.pdf');
 assert.equal(attachmentName('Quarterly report.pdf',{'assets/Quarterly-report.pdf':1}),'assets/Quarterly-report-2.pdf');
 assert.equal(attachmentName('a.txt',{'assets/a.txt':1,'assets/a-2.txt':1}),'assets/a-3.txt');
 assert.equal(attachmentName(''),'assets/attachment');
 // A name a file on disk can have everywhere, short enough for a project's own prefix and a preview's ending.
 assert.equal(attachmentName('con.txt'),'assets/_con.txt');assert.equal(attachmentName('ends in dots...'),'assets/ends-in-dots');
 const long=attachmentName('x'.repeat(250)+'.pdf');assert.ok(long.length<=130&&long.endsWith('x.pdf'),long);
});
