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
