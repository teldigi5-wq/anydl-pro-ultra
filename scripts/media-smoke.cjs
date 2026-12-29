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

const ffmpeg = args => execFileSync('ffmpeg', ['-hide_banner','-loglevel','error','-y',...args], { timeout: 60000, stdio: 'pipe', windowsHide:true });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anydl-media-smoke-'));
const source = path.join(root,'source');
const settings = {useSystemYtDlp: process.platform !== 'win32'};
const output = path.join(root,'output');
fs.mkdirSync(source); fs.mkdirSync(output);
const server = http.createServer((req,res) => {
  const name = path.basename(new URL(req.url,'http://127.0.0.1').pathname);
  const file = path.join(source,name);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
  const type = name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : name.endsWith('.mpd') ? 'application/dash+xml' : name.endsWith('.ts') ? 'video/mp2t' : 'video/mp4';
  res.setHeader('Content-Type',type); res.setHeader('Content-Length',fs.statSync(file).size);
  if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).pipe(res);
});
async function run() {
  try {
    ffmpeg(['-f','lavfi','-i','testsrc2=size=320x180:rate=24','-t','3','-c:v','libx264','-g','24','-pix_fmt','yuv420p',path.join(source,'sample.mp4')]);
    ffmpeg(['-i',path.join(source,'sample.mp4'),'-c','copy','-hls_time','1','-hls_playlist_type','vod',path.join(source,'sample.m3u8')]);
    ffmpeg(['-f','lavfi','-i','testsrc2=size=320x180:rate=24','-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t','4','-c:v','libx264','-c:a','aac','-b:a','96k','-f','dash','-seg_duration','1',path.join(source,'sample.mpd')]);
    const manifest = fs.readFileSync(path.join(source,'sample.m3u8'),'utf8');
    const segments = manifest.match(/^.+\.ts$/gm) || [];
    assert.ok(segments.length > 1, 'need multiple segments to test truncated downloads');
    fs.writeFileSync(path.join(source,'broken.m3u8'), manifest.replace(segments[1], 'missing-segment.ts'));
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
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
      console.log('Verified:',name,'— output bytes',fs.statSync(final.filePath).size);
    }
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
