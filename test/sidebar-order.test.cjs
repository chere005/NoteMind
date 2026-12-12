const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sortItems, reorder, remap } = require('../src/renderer/sidebar-order.js');
test('manual sibling order survives fresh directory listings and new entries', () => {
  const paths = ['C:\\notes\\b.wm', 'C:\\notes\\a.wm', 'C:\\notes\\c.wm'];
  const order = reorder(paths, paths[2], paths[0]);
  assert.deepEqual(order, [paths[2], paths[0], paths[1]]);
  const later = [paths[1], paths[0], paths[2], 'C:\\notes\\new.wm'].map(path => ({ path }));
  assert.deepEqual(sortItems(later, order).map(item => item.path), [...order, 'C:\\notes\\new.wm']);
});
test('renaming a section updates its stored order and descendants', () => {
  assert.deepEqual(remap({ 'C:\\notes': ['C:\\notes\\old'], 'C:\\notes\\old': ['C:\\notes\\old\\a.wm'] }, 'C:\\notes\\old', 'C:\\notes\\new'), { 'C:\\notes': ['C:\\notes\\new'], 'C:\\notes\\new': ['C:\\notes\\new\\a.wm'] });
});

test('sectionFor names the first-level folder under the project folder holding a saved file',()=>{
 const {sectionFor}=require('../src/renderer/sidebar-order.js');
 assert.equal(sectionFor('/home-a/P/New/Deep/a.nm','/home-a/P'),'/home-a/P/New');
 assert.equal(sectionFor('/home-a/P/New/a.nm','/home-a/P/'),'/home-a/P/New');
 assert.equal(sectionFor('/home-a/P/a.nm','/home-a/P'),null);
 assert.equal(sectionFor('/home-a/Other/New/a.nm','/home-a/P'),null);
 assert.equal(sectionFor('C:\\P\\New\\a.nm','C:\\P'),'C:\\P\\New');
});

test('swallowed lists project folders a picked folder would absorb',()=>{
 const {swallowed}=require('../src/renderer/sidebar-order.js');
 assert.deepEqual(swallowed('/home-a/Docs',['/home-a/Docs/P/A','/home-a/Elsewhere'],'/home-a/Docs/P'),['/home-a/Docs/P/A']);
 assert.deepEqual(swallowed('/home-a/Docs/P',[],'/home-a/Docs/P'),['/home-a/Docs/P']);
 assert.deepEqual(swallowed('/home-a/Docs/P/A',['/home-a/Docs/P/A'],'/home-a/Docs/P'),[]);
 assert.deepEqual(swallowed('/home-a/New',['/home-a/Docs/P/A'],'/home-a/Docs/P'),[]);
});

test('the top list keeps stored order, puts new drafts on top and new files last, and ignores stale tokens', () => {
  const { arrange, prune, syncFiles } = require('../src/renderer/sidebar-order.js');
  const natural = ['draft:n2', 'draft:n1', 'C:\\A.nm', 'C:\\B.nm'];
  assert.deepEqual(arrange(natural, []), natural);
  assert.deepEqual(arrange(natural, ['c:\\b.NM', 'draft:n1', 'draft:gone', 'C:\\A.nm', 'draft:n1']), ['draft:n2', 'C:\\B.nm', 'draft:n1', 'C:\\A.nm']);
  assert.deepEqual(arrange(['draft:n1', 'C:\\A.nm', 'C:\\New.nm'], ['C:\\A.nm', 'draft:n1']), ['C:\\A.nm', 'draft:n1', 'C:\\New.nm']);
  assert.deepEqual(arrange(natural, ['nothing']), natural);
});
test('pruning drops tokens of things that are gone, case-insensitively, and repeats', () => {
  const { prune } = require('../src/renderer/sidebar-order.js');
  assert.deepEqual(prune(['draft:a', 'C:\\X.nm', 'c:\\x.nm', 'draft:b', 'C:\\Gone.nm'], ['draft:b', 'c:\\x.NM']), ['C:\\X.nm', 'draft:b']);
  assert.deepEqual(prune([], ['draft:b']), []);
});
test('syncFiles puts the listed files in the new relative order within the slots they held', () => {
  const { syncFiles } = require('../src/renderer/sidebar-order.js');
  assert.deepEqual(syncFiles(['C:\\A', 'C:\\Hidden', 'C:\\B', 'C:\\C'], ['draft:x', 'c:\\c', 'C:\\A', 'C:\\B']), ['C:\\C', 'C:\\Hidden', 'C:\\A', 'C:\\B']);
  assert.deepEqual(syncFiles(['C:\\A', 'C:\\B'], ['draft:x']), ['C:\\A', 'C:\\B']);
});

test('adopt appends new entries of the project folder and skips what is linked, under a root, hidden or deleted',()=>{
 const {adopt,direct}=require('../src/renderer/sidebar-order.js');
 const project={files:['/home-a/Notes/Linked.nm'],folders:['/home-a/Notes/Root'],excluded:['/home-a/Notes/Hidden.nm','/home-a/Notes/HiddenDir'],deleted:['/home-a/Notes/Gone.nm']};
 const frozen=JSON.stringify(project);
 const entries=[{path:'/home-a/Notes/New.nm',type:'file'},{path:'/home-a/Notes/NewDir',type:'directory'},{path:'/home-a/NOTES/linked.NM',type:'file'},{path:'/home-a/Notes/root',type:'directory'},{path:'/home-a/Notes/Root/Inside.nm',type:'file'},{path:'/home-a/Notes/Hidden.nm',type:'file'},{path:'/home-a/Notes/HiddenDir',type:'directory'},{path:'/home-a/Notes/Gone.nm',type:'file'},{path:'/home-a/Notes/Later.md',type:'file'}];
 const result=adopt(project,entries);
 assert.deepEqual(result.added,{files:['/home-a/Notes/New.nm','/home-a/Notes/Later.md'],folders:['/home-a/Notes/NewDir']});
 assert.deepEqual(result.files,['/home-a/Notes/Linked.nm','/home-a/Notes/New.nm','/home-a/Notes/Later.md']);
 assert.deepEqual(result.folders,['/home-a/Notes/Root','/home-a/Notes/NewDir']);
 assert.equal(JSON.stringify(project),frozen);
 assert.equal(adopt(project,entries.slice(2,8)),null);
 assert.equal(adopt({files:[],folders:[],excluded:[],deleted:[]},[]),null);
 assert.equal(adopt({},[{path:'/a/b.nm',type:'file'}]).files[0],'/a/b.nm');
});

test('adopt and direct compare Windows-style paths the way the sidebar does',()=>{
 const {adopt,direct}=require('../src/renderer/sidebar-order.js');
 const result=adopt({files:['C:\\Notes\\A.nm'],folders:[],excluded:['c:\\notes\\Hidden'],deleted:[]},[{path:'c:\\NOTES\\a.nm',type:'file'},{path:'C:\\Notes\\Hidden',type:'directory'},{path:'C:\\Notes\\B.nm',type:'file'}]);
 assert.deepEqual(result.added,{files:['C:\\Notes\\B.nm'],folders:[]});
 assert.equal(direct('C:\\Notes\\B.nm','c:\\notes'),true);
 assert.equal(direct('C:\\Notes\\Sub\\B.nm','C:\\Notes'),false);
 assert.equal(direct('C:\\Notes','C:\\Notes'),false);
 assert.equal(direct('/home-a/Notes/a.nm','/home-a/Notes/'),true);
 assert.equal(direct('/home-a/Notes2/a.nm','/home-a/Notes'),false);
});

test('adopt skips a folder that already holds a linked root',()=>{
 const {adopt}=require('../src/renderer/sidebar-order.js');
 assert.equal(adopt({files:[],folders:['/home-a/Notes/Group/Inner'],excluded:[],deleted:[]},[{path:'/home-a/Notes/Group',type:'directory'}]),null);
 assert.deepEqual(adopt({files:[],folders:['/home-a/Notes/Group2'],excluded:[],deleted:[]},[{path:'/home-a/Notes/Group',type:'directory'}]).added.folders,['/home-a/Notes/Group']);
});

test('replace a whole-folder link and stale section links without losing hides or external links', () => {
  const {reconcile} = require('../src/renderer/sidebar-order.js');
  const given = 'C:/Documents/NoteMind', folder = 'G:/Sync/NoteMind';
  const found = {given, folder, sections: [], projects: [
    {folder: folder + '/Garden', path: folder + '/Garden/Journal.nmpr'},
    {folder, path: folder + '/Sketches.nmpr'}
  ], entries: [
    {path: folder + '/Archive', type: 'directory'}, {path: folder + '/Hidden', type: 'directory'},
    {path: folder + '/Readme.md', type: 'file'}, {path: folder + '/Deleted.md', type: 'file'}
  ]};
  const old = {folders: ['D:/Elsewhere', folder, given + '/Garden', given + '/Archive/Year'],
    files: [given + '/Readme.md', folder + '/Readme.md', 'D:/Other.md', given + '/Garden/old.md'],
    excluded: [given + '/Hidden'], deleted: [folder + '/Deleted.md']};
  const result = reconcile(old, found);
  assert.deepEqual(result.folders, ['D:/Elsewhere', folder + '/Archive']);
  assert.deepEqual(result.files, [folder + '/Readme.md', 'D:/Other.md']);
  assert.deepEqual(result.excluded, [folder + '/Hidden']);
  assert.deepEqual(result.added, {folders: [folder + '/Archive'], files: []});
  assert.equal(reconcile({...result, deleted: old.deleted}, found), null);
  assert.equal(reconcile(old, {folder, entries: []}), null, 'an unavailable documents root changes nothing');
});

test('section counts use reachable, visible descendants and distinguish empty from unreadable', () => {
  const {inventory} = require('../src/renderer/sidebar-order.js');
  const dir = path => ({path, type:'directory'}), file = path => ({path, type:'file'});
  const contents = new Map([
    ['/a', [dir('/a/nested'), dir('/a/hidden'), file('/a/one.nm'), file('/a/gone.nm')]],
    ['/a/nested', [file('/a/nested/two.nm'), dir('/a/nested/empty')]], ['/a/nested/empty', []],
    ['/a/hidden', [file('/a/hidden/three.nm')]], ['/stale', [file('/stale/old.nm')]],
    ['/offline', [dir('/offline/unavailable')]]
  ]);
  const result = inventory(['/a','/offline'], contents, ['/a/one.nm','/extra.md'], item => !/hidden|gone/.test(item.path));
  assert.equal(result.total, 3);
  assert.equal(result.counts.get('/a'), 2);
  assert.equal(result.counts.get('/a/nested'), 1);
  assert.equal(result.counts.get('/a/nested/empty'), 0);
  assert.equal(result.counts.get('/offline'), null);
  assert.equal(result.counts.has('/stale'), false);
});
