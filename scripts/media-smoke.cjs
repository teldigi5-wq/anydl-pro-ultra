'use strict';
// Integration test against synthetic, locally hosted video only.
// Requires trusted yt-dlp, FFmpeg and ffprobe on PATH.
const assert = require('node:assert/strict');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const load = Module._load;
let engine;
try {
  // The engine uses only app.isPackaged for binary discovery here; no GUI.
  Module._load = function(name, ...args) {
    return name === 'electron' ? { app: { isPackaged: false } } : load.call(this, name, ...args);
  };
  engine = require('../electron/engine.cjs');
} finally { Module._load = load; }

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anydl-media-smoke-'));
const source = path.join(root,'source');
const settings = {useSystemYtDlp: process.platform !== 'win32'};
const output = path.join(root,'output');
fs.mkdirSync(source); fs.mkdirSync(output);
// Generate relative, HTTP-portable segment URLs, independent of the runner's OS path.
const ffmpeg = args => execFileSync('ffmpeg', ['-hide_banner','-loglevel','error','-y',...args], { cwd:source, timeout:60000, stdio:'pipe', windowsHide:true });
const resumedRanges = [];
const server = http.createServer((req,res) => {
  const name = path.posix.basename(new URL(req.url,'http://127.0.0.1').pathname);
  const file = path.join(source,name);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { console.log('Fixture HTTP 404:',req.url,'available:',fs.readdirSync(source).join(', ')); res.writeHead(404).end(); return; }
  const type = name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : name.endsWith('.mpd') ? 'application/dash+xml' : name.endsWith('.ts') ? 'video/mp2t' : 'video/mp4';
  const length = fs.statSync(file).size;
  res.setHeader('Content-Type',type); res.setHeader('Accept-Ranges','bytes');
  const match = /^bytes=(\d+)-$/.exec(req.headers.range || '');
  const start = match ? Number(match[1]) : 0;
  if (match && start >= length) { res.writeHead(416, {'Content-Range':'bytes */'+length}).end(); return; }
  if (match) {
    resumedRanges.push({name,start});
    res.statusCode = 206; res.setHeader('Content-Range','bytes '+start+'-'+(length-1)+'/'+length);
  }
  res.setHeader('Content-Length',length-start);
  if (req.method === 'HEAD') res.end(); else fs.createReadStream(file,{start}).pipe(res);
});
async function run() {
  try {
    ffmpeg(['-f','lavfi','-i','testsrc2=size=320x180:rate=24','-t','3','-c:v','libx264','-g','24','-pix_fmt','yuv420p','sample.mp4']);
    ffmpeg(['-i','sample.mp4','-c','copy','-hls_time','1','-hls_playlist_type','vod','sample.m3u8']);
    ffmpeg(['-f','lavfi','-i','testsrc2=size=320x180:rate=24','-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t','4','-c:v','libx264','-g','24','-c:a','aac','-b:a','96k','-f','dash','-seg_duration','1','-use_template','0','-use_timeline','0','-init_seg_name','dash-init-$RepresentationID$.m4s','-media_seg_name','dash-seg-$RepresentationID$-$Number%05d$.m4s','sample.mpd']);
    const mpd = fs.readFileSync(path.join(source,'sample.mpd'),'utf8');
    const references = [...mpd.matchAll(/(?:sourceURL|media)="([^"]+)"/g)].map(match => match[1]);
    assert.ok(references.length >= 4, 'DASH fixture must contain explicit init and media references');
    for (const ref of references) {
      assert.match(ref, /^dash-[a-z]+-[0-9-]+\.m4s$/, 'DASH references must be relative portable names');
      assert.ok(fs.existsSync(path.join(source,ref)), 'DASH fixture is missing ' + ref);
    }
    const manifest = fs.readFileSync(path.join(source,'sample.m3u8'),'utf8');
    const segments = manifest.match(/^.+\.ts$/gm) || [];
    assert.ok(segments.length > 1, 'need multiple segments to test truncated downloads');
    fs.writeFileSync(path.join(source,'broken.m3u8'), manifest.replace(segments[1], 'missing-segment.ts'));
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    let directOutput;
    for (const name of ['sample.mp4','sample.m3u8','sample.mpd']) {
      const url = 'http://127.0.0.1:' + server.address().port + '/' + name;
      const { availableFormats } = await engine.analyzeUrl(url,settings);
      const format = availableFormats[0];
      assert.ok(format, name + ' has real formats');
      if (name === 'sample.mp4') assert.equal(format.exactSizeMB, fs.statSync(path.join(source,name)).size/(1024*1024));
      if (name === 'sample.mpd') assert.equal(format.streams.length,2);
      const id = 'smoke-' + name.replace('.','-');
      const events = [];
      const final = await new Promise((resolve,reject) => {
        const timer = setTimeout(() => { engine.cancelDownload(id); reject(new Error('Timeout: '+name)); },60000);
        try {
          engine.startDownload(id,{url,formatSelector:format.formatId,streams:format.streams,container:format.ext,outputDir:output,concurrentFragments:3,retries:2,smartTools:{}},settings,event => {
            events.push(event);
            if (event.type === 'complete') { clearTimeout(timer); resolve(event); }
            if (event.type === 'error') { clearTimeout(timer); reject(new Error(JSON.stringify(events.slice(-10)))); }
          });
        } catch(error) { clearTimeout(timer); reject(error); }
      });
      assert.ok(events.some(e=>e.type==='progress' && e.downloadedMB > 0), name+' reports actual bytes');
      assert.equal(final.finalSizeMB, fs.statSync(final.filePath).size/(1024*1024));
      const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',final.filePath],{encoding:'utf8',timeout:15000,windowsHide:true}));
      assert.ok(probe.streams.some(s=>s.codec_type==='video'));
      const expectedDuration = name === 'sample.mpd' ? 4 : 3;
      assert.ok(Math.abs(Number(probe.format.duration) - expectedDuration) < 0.35, name + ' must retain full playback duration');
      if (name==='sample.mpd') assert.ok(probe.streams.some(s=>s.codec_type==='audio'));
      if (name==='sample.mp4') directOutput=final.filePath;
      console.log('Verified:',name,'— output bytes',fs.statSync(final.filePath).size);
    }
    // Simulate a saved partial file from an interrupted transfer, using the
    // exact stable output name and task id that restart recovery preserves.
    const resumeId='smoke-resume';
    const partialPath=directOutput.replace('smoke-sample-mp4',resumeId)+'.part';
    assert.notEqual(partialPath, directOutput+'.part');
    const directData=fs.readFileSync(path.join(source,'sample.mp4'));
    const partialBytes=Math.floor(directData.length/2);
    fs.writeFileSync(partialPath,directData.subarray(0,partialBytes));
    const resumeUrl='http://127.0.0.1:'+server.address().port+'/sample.mp4';
    const resumeFormat=(await engine.analyzeUrl(resumeUrl,settings)).availableFormats[0];
    resumedRanges.length=0;
    const resumed=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{engine.cancelDownload(resumeId);reject(new Error('Resume timed out'));},60000);
      engine.startDownload(resumeId,{url:resumeUrl,formatSelector:resumeFormat.formatId,streams:resumeFormat.streams,container:resumeFormat.ext,outputDir:output,useAria2:false,concurrentFragments:1,retries:1,expectedDurationSeconds:3,smartTools:{}},settings,event=>{
        if(event.type==='complete'){clearTimeout(timer);resolve(event);}
        if(event.type==='error'){clearTimeout(timer);reject(new Error(event.message));}
      });
    });
    assert.ok(resumedRanges.some(r=>r.name==='sample.mp4' && r.start===partialBytes),'Native engine must request remaining bytes, not redownload from zero');
    assert.ok(fs.existsSync(resumed.filePath) && !fs.existsSync(partialPath));
    console.log('Verified: native HTTP resume reused '+partialBytes+' partial bytes');
    const brokenUrl = 'http://127.0.0.1:' + server.address().port + '/broken.m3u8';
    const brokenFormat = (await engine.analyzeUrl(brokenUrl, settings)).availableFormats[0];
    const events = [];
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { engine.cancelDownload('smoke-broken'); reject(new Error('Missing fragment test timed out')); }, 60000);
      engine.startDownload('smoke-broken', {url:brokenUrl,formatSelector:brokenFormat.formatId,streams:brokenFormat.streams,container:brokenFormat.ext,outputDir:output,concurrentFragments:1,retries:1,smartTools:{}},settings,event => {
        events.push(event);
        if (event.type === 'complete') { clearTimeout(timer); reject(new Error('Missing segment incorrectly completed')); }
        if (event.type === 'error') { clearTimeout(timer); resolve(); }
      });
    });
    assert.ok(events.some(e=>e.type==='error'));
    console.log('Verified: missing HLS segment fails instead of producing a shortened success');
  } finally {
    server.close();
    fs.rmSync(root,{recursive:true,force:true});
  }
}
run().catch(error=>{ console.error(error); process.exitCode=1; });
