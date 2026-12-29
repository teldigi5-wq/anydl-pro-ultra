'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {parseSrt,verifyTranslation,chunkSrt,createSubtitleGrant}=require('./subtitle-ai.cjs');
const source='1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nWorld\n';
test('SRT translation must preserve all cue numbers and timings',()=>{
  const translated=source.replace('Hello','Bonjour').replace('World','Monde');
  assert.equal(verifyTranslation(source,translated),translated);
  assert.throws(()=>verifyTranslation(source,source.replace('00:00:04,000','00:00:05,000')),/timing/);
  assert.throws(()=>verifyTranslation(source,source.split('\n\n')[0]),/omitted/);
  const chunks=chunkSrt(source,55);
  assert.equal(chunks.length,2);
  assert.equal(parseSrt(chunks.map(s=>s.trimEnd()).join('\n\n')).length,2);
});
test('subtitle access is limited to a chosen SRT and saves unique files without overwrite', t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'anydl-sub-test-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'source.srt'), other=path.join(root,'other.srt');
  fs.writeFileSync(file,source);fs.writeFileSync(other,source);
  const grant=createSubtitleGrant();assert.throws(()=>grant.read(file),/picker/);
  const selected=grant.choose(file);assert.equal(grant.read(selected),source);
  assert.throws(()=>grant.read(other),/picker/);assert.throws(()=>grant.save(selected,'../bad',source),/language/);
  const one=grant.save(selected,'Sinhala',source), two=grant.save(selected,'Sinhala',source+'\n');
  assert.notEqual(one,two);assert.equal(fs.readFileSync(one,'utf8'),source);
  assert.equal(fs.readFileSync(file,'utf8'),source);
});
