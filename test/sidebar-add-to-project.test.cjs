const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {setup,page}=require('./helpers/sidebar-page.cjs');
const until=async(check,what)=>{for(let i=0;i<2400;i++){if(await check())return;await new Promise(resolve=>setTimeout(resolve,50));}assert.fail('never: '+what);};

test('a file added to the Default Workspace from a project window shows there on Refresh and leaves its later changes saved',async t=>{
 const h=await setup(t);for(const name of ['A','B'])await h.close((await h.note(name+'.nm','words '+name)).path);
 const project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),loose=await h.note(path.join(h.root,'Elsewhere','Loose.nm'),'loose');await h.close(loose.path);
 const defaults=await page(h);assert.deepEqual(defaults.rows(),['A.nm','B.nm']);
 const other=h.other(),window=await page(other,{id:project.id});await window.open(loose.path);
 const add=(await window.projectMenu()).find(item=>item?.label==='Add to Project');
 await add.submenu.find(item=>item.label==='Default Workspace').run();
 defaults.byId('sidebarRefresh').onclick();
 await until(()=>defaults.rows().includes('Loose.nm'),'Refresh shows the added file');
 const actions=defaults.win.NoteMindSidebar.entryActions({path:path.join(h.notes,'B.nm'),name:'B.nm',type:'file',attached:true},false);
 actions.find(item=>item.label==='Remove from Project').run();
 await until(()=>!defaults.rows().includes('B.nm'),'B is off the list');await defaults.settle(600);
 assert.ok(!defaults.said.some(text=>/changed on disk/.test(text)),'no conflict: '+defaults.said.join(' | '));
 assert.deepEqual(defaults.rows(),['A.nm','Loose.nm']);
 // A restart reads what was saved.
 assert.deepEqual((await page(h.other())).rows(),['A.nm','Loose.nm']);
});

test('without Refresh the added file comes into the Default Workspace window with its next change',async t=>{
 const h=await setup(t);for(const name of ['A','B'])await h.close((await h.note(name+'.nm','words '+name)).path);
 const project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),loose=await h.note(path.join(h.root,'Elsewhere','Loose.nm'),'loose');await h.close(loose.path);
 const defaults=await page(h),window=await page(h.other(),{id:project.id});await window.open(loose.path);
 await (await window.projectMenu()).find(item=>item?.label==='Add to Project').submenu.find(item=>item.label==='Default Workspace').run();
 defaults.win.NoteMindSidebar.entryActions({path:path.join(h.notes,'B.nm'),name:'B.nm',type:'file',attached:true},false).find(item=>item.label==='Remove from Project').run();
 await until(()=>defaults.rows().join()==='A.nm,Loose.nm','the added file is taken in');
 assert.ok(!defaults.said.some(text=>/changed on disk/.test(text)));
 assert.deepEqual((await page(h.other())).rows(),['A.nm','Loose.nm']);
});

test('a file taken in with Refresh can be removed again at once',async t=>{
 const h=await setup(t);await h.close((await h.note('A.nm','words')).path);
 const project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),loose=await h.note(path.join(h.root,'Elsewhere','Loose.nm'),'loose');await h.close(loose.path);
 const defaults=await page(h),window=await page(h.other(),{id:project.id});await window.open(loose.path);
 await (await window.projectMenu()).find(item=>item?.label==='Add to Project').submenu.find(item=>item.label==='Default Workspace').run();
 defaults.byId('sidebarRefresh').onclick();await until(()=>defaults.rows().includes('Loose.nm'),'Refresh shows the added file');
 defaults.win.NoteMindSidebar.entryActions({path:loose.path,name:'Loose.nm',type:'file',attached:true},false).find(item=>item.label==='Remove from Project').run();await defaults.settle(600);
 assert.deepEqual(defaults.rows(),['A.nm']);assert.ok(!defaults.said.some(text=>/changed on disk/.test(text)),defaults.said.join(' | '));
 assert.deepEqual((await page(h.other())).rows(),['A.nm']);
});
