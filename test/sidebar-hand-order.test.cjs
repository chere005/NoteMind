const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {setup,page}=require('./helpers/sidebar-page.cjs');
const until=async(check,what)=>{for(let i=0;i<2400;i++){if(await check())return;await new Promise(resolve=>setTimeout(resolve,50));}assert.fail('never: '+what);};
// The Default Workspace with A to D sorted by hand to D, B, A, C.
async function sorted(t){
 const h=await setup(t);for(const name of ['A','B','C','D'])await h.close((await h.note(name+'.nm','words '+name)).path);
 await page(h);   // the Default Workspace takes the four files in
 const entry=(await h.projectService.registry.list()).find(item=>item.id==='default');
 await h.features('workspace-put',{...entry,topOrder:['D','B','A','C'].map(name=>path.join(h.notes,name+'.nm'))});
 const s=await page(h);assert.deepEqual(s.rows(),['D.nm','B.nm','A.nm','C.nm']);
 const actions=name=>s.win.NoteMindSidebar.entryActions({path:path.join(h.notes,name),name,type:'file',attached:true},false);
 return {h,s,actions};
}

test('a file renamed in a list sorted by hand keeps its place, also after a restart',async t=>{
 const {h,s,actions}=await sorted(t);
 h.pick.name='Diary';await actions('D.nm').find(item=>item.label==='Rename…').run();
 await until(()=>s.rows().includes('Diary.nm'),'the new name shows');await s.settle(400);
 assert.deepEqual(s.rows(),['Diary.nm','B.nm','A.nm','C.nm']);
 assert.deepEqual((await page(h)).rows(),['Diary.nm','B.nm','A.nm','C.nm']);
});

test('a file moved to a folder outside the list keeps its place in the hand-made order',async t=>{
 const {h,s,actions}=await sorted(t),away=path.join(h.root,'Away');await fs.mkdir(away);
 h.pick.folder=away;await actions('B.nm').find(item=>item.label==='Move to Folder…').run();
 await until(()=>h.exists(path.join(away,'B.nm')),'the file is moved');await s.settle(400);
 assert.deepEqual(s.rows(),['D.nm','B.nm','A.nm','C.nm']);
 assert.deepEqual((await page(h)).rows(),['D.nm','B.nm','A.nm','C.nm']);
});
