'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { upscalePlan, verifyUpscaledProbe, validateOutputProbe, thumbnailCandidates, webUrl, sourceBytes, buildMediaFormats, parseProgress, createProgressTracker, transportArgs, explainFailure, encoderCandidates, probeDirectSize } = require('./media-pipeline.cjs');
const MiB = 1024 * 1024;
const fixture = {
  duration: 60,
  formats: [
    { format_id:'progressive', height:540, vcodec:'avc1', acodec:'mp4a', ext:'mp4', filesize:20*MiB },
    { format_id:'v', height:1080, vcodec:'vp9', acodec:'none', ext:'webm', filesize:80*MiB },
    { format_id:'a', vcodec:'none', acodec:'opus', ext:'webm', filesize:20*MiB, abr:128 },
    { format_id:'drm', height:4320, vcodec:'avc1', acodec:'mp4a', ext:'mp4', has_drm:true }
  ]
};
test('real formats include nonstandard heights; multiplexed tracks are not paired twice', () => {
  const result = buildMediaFormats(fixture);
  assert.deepEqual(result.map(x => x.formatId), ['v+a','progressive','a']);
  assert.equal(result[0].exactSizeMB,100);
  assert.equal(result[1].exactSizeMB,20);
  assert.equal(result[1].resolution,'540p');
  assert.equal(result[2].resolution,'Audio Only');
  assert.equal(result[0].ext,'webm');
});
test('source size provenance: exact, approximate, bitrate, unknown', () => {
  assert.deepEqual(sourceBytes({filesize:1000,filesize_approx:2000},10),{bytes:1000,exact:true});
  assert.deepEqual(sourceBytes({filesize_approx:2000},10),{bytes:2000,exact:false});
  assert.deepEqual(sourceBytes({tbr:80},10),{bytes:100000,exact:false});
  assert.deepEqual(sourceBytes({},10),{bytes:null,exact:false});
  const [plan] = buildMediaFormats({duration:10,formats:[{format_id:'x',vcodec:'avc1',acodec:'aac',height:720,filesize_approx:MiB}]});
  assert.equal(plan.exactSizeMB,null); assert.equal(plan.estimatedSizeMB,1);
});
test('DRM-only input and non-web schemes fail clearly', () => {
  assert.throws(()=>buildMediaFormats({formats:[fixture.formats[3]]}),/Protected media/);
  for (const url of ['file:///etc/passwd','ftp://example.com/x','--exec=anything','https://user:pass@example.com']) assert.throws(()=>webUrl(url));
  assert.equal(webUrl('https://example.com/clip.m3u8'),'https://example.com/clip.m3u8');
});
test('direct source and audio-only formats keep real metadata', () => {
  assert.equal(buildMediaFormats({format_id:'http',url:'https://example.com/media.mp4',ext:'mp4'})[0].resolution,'Source quality');
  const [plan] = buildMediaFormats({format_id:'a',ext:'flac',acodec:'flac',vcodec:'none',filesize:MiB});
  assert.equal(plan.ext,'flac'); assert.equal(plan.resolution,'Audio Only');
});
test('structured progress handles byte values and aggregates sequential video/audio streams', () => {
  const track = createProgressTracker([{id:'v',bytes:80*MiB,exact:true},{id:'a',bytes:20*MiB,exact:true}]);
  const make = (id,bytes,total) => parseProgress('ANYDL_PROGRESS '+JSON.stringify({format:id,progress:{status:'downloading',downloaded_bytes:bytes*MiB,total_bytes:total*MiB,speed:MiB,eta:5}}));
  assert.equal(track(make('v',40,80)).percent,40);
  assert.equal(track(make('v',80,80)).percent,80);
  const next = track(make('a',10,20));
  assert.equal(next.percent,90); assert.equal(next.downloadedMB,90); assert.equal(next.totalMB,100); assert.equal(next.speedMBps,1);
  assert.equal(track(make('a',20,20)).percent,99.9);
});
test('combined format ID can be resolved from per-format filename', () => {
  const tracker = createProgressTracker([{id:'v',bytes:80*MiB,exact:true},{id:'a',bytes:20*MiB,exact:true}]);
  const p = parseProgress('ANYDL_PROGRESS '+JSON.stringify({format:'v+a',progress:{status:'downloading',filename:'clip.fv.webm.part',downloaded_bytes:40*MiB,total_bytes:80*MiB}}));
  assert.equal(tracker(p).percent,40);
});
test('unknown-length stream reports measured bytes without invented percent or ETA', () => {
  const p = parseProgress('ANYDL_PROGRESS {"format":"live","progress":{"status":"downloading","downloaded_bytes":1024}}');
  const result = createProgressTracker()(p);
  assert.equal(result.percent,null); assert.equal(result.totalMB,null); assert.equal(result.eta,null); assert.equal(result.downloadedMB,1024/MiB);
  assert.equal(parseProgress('ANYDL_PROGRESS malformed'),null);
});
test('native segmented protocols retained; cap disables external downloader; limits bounded', () => {
  const external = transportArgs({useAria2:true,aria2Path:'aria2c.exe',concurrentFragments:200,retries:100});
  assert.ok(external.includes('http,https:aria2c.exe')); assert.ok(external.includes('32'));assert.ok(external.some(arg=>arg.includes('-x 16 -s 16')));assert.ok(external.includes('20')); assert.ok(external.includes('--abort-on-unavailable-fragments'));
  const capped = transportArgs({useAria2:true,aria2Path:'aria2c.exe',limitRateKBps:100});
  assert.ok(!capped.includes('--downloader')); assert.ok(capped.includes('100K'));
});
test('hardware encoding candidates use detected hardware and always have CPU fallback', () => {
  const candidates = encoderCandidates([{vendor:'NVIDIA',model:'RTX 4050'}],20,['h264_nvenc','h264_qsv']);
  assert.deepEqual(candidates.map(c=>c.name),['h264_nvenc','libx264']);
  assert.ok(candidates[0].args.includes('20'));
  assert.deepEqual(encoderCandidates([],100,[])[0].args.slice(-2),['-crf','32']);
});
test('access and unsupported-source failures are explicit, not disguised as success', () => {
  assert.match(explainFailure('HTTP 403'),/requires access/);
  assert.match(explainFailure('HTTP 429'),/rate-limited/);
  assert.match(explainFailure('Unsupported URL'),/not currently supported/);
});

test('direct HEAD verifies size only on exact requested URL and identity-encoded media', async () => {
  const url = 'https://example.com/media.mp4';
  const info={formats:[{format_id:'x',protocol:'https',url,ext:'mp4'}]};
  let calls=0;
  const fetcher=async (value,options)=>{
    calls++; assert.equal(value,url); assert.equal(options.method,'HEAD'); assert.equal(options.redirect,'manual');
    return {ok:true,headers:new Headers({'content-length':String(MiB),'content-type':'video/mp4'})};
  };
  await probeDirectSize(url,info,null,fetcher);
  assert.equal(info.formats[0].filesize,MiB);
  await probeDirectSize('https://other.example/file.mp4',info,null,fetcher);
  assert.equal(calls,1);
  const proxied={formats:[{protocol:'https',url}]};
  await probeDirectSize(url,proxied,'http://proxy.example',fetcher);
  assert.equal(calls,1);
});

test('thumbnail candidates preserve real metadata, prioritize larger alternatives and reject unsafe URLs', () => {
  assert.deepEqual(thumbnailCandidates({thumbnail:'https://example.com/main.jpg', thumbnails:[
    {url:'javascript:alert(1)'}, {url:'https://example.com/small.jpg',width:100,height:50},
    {url:'https://example.com/large.jpg',width:800,height:400}, {url:'https://example.com/main.jpg'},
    {url:'https://user:secret@example.com/private.jpg'}]}),
    ['https://example.com/main.jpg','https://example.com/large.jpg','https://example.com/small.jpg']);
  assert.deepEqual(thumbnailCandidates({}), []);
});

test('completion rejects unreadable, missing audio, and substantially shortened media', () => {
  const params = {resolution:'1080p',streams:[{},{}],expectedDurationSeconds:100};
  const video = {codec_type:'video'}, audio = {codec_type:'audio'};
  assert.throws(() => validateOutputProbe({streams:[]}, params), /No playable/);
  assert.throws(() => validateOutputProbe({streams:[video]}, params), /Missing merged audio/);
  assert.throws(() => validateOutputProbe({streams:[video,audio],format:{duration:'45.0'}}, params), /Partial media/);
  assert.doesNotThrow(() => validateOutputProbe({streams:[video,audio],format:{duration:'99.5'}}, params));
  assert.doesNotThrow(() => validateOutputProbe({streams:[audio]}, {resolution:'Audio Only'}));
});

test('upscale plan uses native 4x model, supports 2x output and rejects excessive intermediate sizes', () => {
  const source={streams:[{codec_type:'video',width:1280,height:720},{codec_type:'audio'}],format:{duration:'10'}};
  const two=upscalePlan(source,2);assert.equal(two.modelScale,4);assert.equal(two.width,2560);assert.equal(two.height,1440);assert.ok(two.filter.includes('lanczos'));
  const four=upscalePlan(source,4);assert.equal(four.width,5120);assert.equal(four.height,2880);assert.equal(four.filter,null);
  assert.throws(()=>upscalePlan({streams:[{codec_type:'video',width:3840,height:2160}]},2),/too large/);
  const output={streams:[{codec_type:'video',width:2560,height:1440},{codec_type:'audio'}],format:{duration:'10'}};
  assert.doesNotThrow(()=>verifyUpscaledProbe(output,two));
  assert.throws(()=>verifyUpscaledProbe({...output,streams:[output.streams[0]]},two),/audio/);
  assert.throws(()=>verifyUpscaledProbe({...output,format:{duration:'3'}},two),/Partial media/);
});
