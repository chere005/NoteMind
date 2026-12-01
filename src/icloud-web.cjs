// Where Sync with iCloud (src/icloud-sync.cjs, src/icloud-sync-service.cjs) keeps Notepads: the private CloudKit database of the
// Apple ID signed in under File > Sync with iCloud, in the container the MindSuite NoteMind reader (seancheren.com/NoteMind/)
// reads. Until 1.7 this file published the iCloud Drive/NoteMind copy one way ("Notepads on the web", 1.6.0); sync replaces it,
// keeping the record types, fields and list the reader knows (docs/CLOUDKIT-SCHEMA.md), and removes the records 1.6.0 published
// from this computer once the sync's own are in.
'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');

/** Where the records live. The container and its web token are AcctMind's (made in CloudKit Console 2026-11-09, DEVELOPMENT
 * environment, sign-in callback "postMessage", allowed origins seancheren.com and test.seancheren.com). The token is not a
 * secret: every page that uses CloudKit JS ships it, and it only lets a page ask a person to sign in. The sign-in itself
 * happens in the browser at seancheren.com/account/apple/ (src/apple-signin.cjs); the page that uses the token is NoteMind's own
 * (src/icloud-web-page.js), given the seancheren.com origin the token allows. */
const CLOUD=Object.freeze({
 container:'iCloud.com.seancheren.acctmind',
 environment:'development',
 apiToken:'61dc739a9fdb70f28ea080bc17c5ef420164be6e50ccd77ed4e791d714bd364f',
 page:'https://seancheren.com/NoteMind/icloud/',
 site:'https://seancheren.com',   // where Sign in with Apple ID happens, in the browser (src/apple-signin.cjs; MINDSUITE_SITE may name the test instance)
});
const FILE_TYPE='NoteMindFile',INDEX_TYPE='NoteMindIndex',INDEX_NAME='notemind-index',FORMAT=1;

/** The record 1.6.0 published for the iCloud Drive/NoteMind file at this path ('/'-separated). */
const recordName=rel=>'nmf-'+crypto.createHash('sha256').update(rel).digest('hex').slice(0,40);

/** What 1.6.0's publisher left in its state file: the Apple ID it was signed in with, and the records it published from here. */
function legacyRecords(file){
 try{
  const state=JSON.parse(fs.readFileSync(file,'utf8'));
  const names=Object.values(state?.records||{}).map(record=>record?.name).filter(name=>typeof name==='string'&&/^nmf-[0-9a-f]{40}$/.test(name));
  return {appleId:typeof state?.appleId==='string'&&state.appleId?state.appleId:null,names};
 }catch{return {appleId:null,names:[]};}
}

module.exports={CLOUD,FILE_TYPE,INDEX_TYPE,INDEX_NAME,FORMAT,recordName,legacyRecords};
