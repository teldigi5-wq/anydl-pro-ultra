import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodeRecovery,decodeRecovery} from '../src/lib/queueRecovery.ts';
import type {DownloadTask} from '../src/types/index.ts';
import type {DownloadStartTask} from '../src/lib/api.ts';
const task = {id:'task-1',videoId:'1',title:'Synthetic sample',url:'https://example.com/test.mp4',platform:'Custom Stream',thumbnailUrl:'',selectedFormatId:'18',resolution:'720p',videoCodec:'avc1',audioCodec:'aac',crf:20,outputFormat:'mp4',priority:'high',status:'downloading',progressPercent:56,downloadedMB:2,downloadSpeedMbps:4,options:{},logs:['transient']} as DownloadTask;
const params = {id:task.id,url:task.url,formatSelector:'18',container:'mp4',subtitleLangs:['en'],concurrentFragments:8,retries:5,crf:20} as DownloadStartTask;
test('recovery preserves identity and format but never claims old progress or autostarts',()=>{
  const rows=decodeRecovery(encodeRecovery([task],new Map([[task.id,params]])));
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].params,params);
  assert.equal(rows[0].task.status,'paused');
  assert.equal(rows[0].task.priority,'high');
  assert.equal(rows[0].task.progressUnknown,true);
  assert.equal(rows[0].task.downloadedMB,0);
  assert.equal(rows[0].task.logs.includes('transient'),false);
});
test('completed or removed transfers do not return',()=>{
  assert.deepEqual(decodeRecovery(encodeRecovery([{...task,status:'completed'}],new Map([[task.id,params]]))),[]);
  assert.deepEqual(decodeRecovery(encodeRecovery([task],new Map())),[]);
});
test('corrupt snapshots, mismatched IDs, file URLs and duplicates are rejected',()=>{
  assert.deepEqual(decodeRecovery('garbage'),[]);
  const obj=JSON.parse(encodeRecovery([task],new Map([[task.id,params]])));
  assert.equal(decodeRecovery(JSON.stringify({...obj,rows:[obj.rows[0],obj.rows[0]]})).length,1);
  obj.rows[0].params.id='different';
  assert.deepEqual(decodeRecovery(JSON.stringify(obj)),[]);
  obj.rows[0].params.id=task.id;obj.rows[0].params.url=obj.rows[0].task.url='file:///test';
  assert.deepEqual(decodeRecovery(JSON.stringify(obj)),[]);
});
