#!/usr/bin/env node
'use strict';
/**
 * Downloads the real, official Windows binaries this app bundles:
 *   - yt-dlp.exe   (https://github.com/yt-dlp/yt-dlp)
 *   - ffmpeg.exe / ffprobe.exe  (https://github.com/GyanD/codexffmpeg)
 *
 * Run once before packaging: `npm run fetch-bin`
 * electron-builder's `extraResources` config then bundles resources/bin/*
 * into the final installer, so end users need zero manual setup.
 */
const https = require('https');
const { createHash } = require('node:crypto');
const { pipeline, Transform } = require('node:stream');
const binaryLock = require('../security/windows-binary-lock.json');
const fs = require('fs');
const path = require('path');
const os = require('node:os');
const { extractPayload, verifyBundle } = require('./binary-bundle.cjs');

const OUT_DIR = path.join(__dirname, '..', 'resources', 'bin');
// A build never executes a downloaded release file without checking that its
// content matches a reviewed, immutable SHA-256 in security/windows-binary-lock.json.
const MAX_DOWNLOAD_BYTES = 350 * 1024 * 1024;
function download(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('Too many redirects'));
    let target;
    try {
      target = new URL(url);
      if (target.protocol !== 'https:') throw new Error('Refusing non-HTTPS binary download or redirect');
    } catch (error) { reject(error); return; }
    const req = https.get(target, { headers: { 'User-Agent': 'anydl-pro-ultra-build' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        let redirected;
        try { redirected = new URL(res.headers.location, target); } catch (error) {
          res.resume(); reject(error); return;
        }
        res.resume();
        resolve(download(redirected.href, dest, redirects + 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode + ' for ' + target.href));
        return;
      }
      const part = dest + '.partial';
      let received = 0;
      const limit = new Transform({
        transform(chunk, _enc, callback) {
          received += chunk.length;
          if (received > MAX_DOWNLOAD_BYTES) {
            callback(new Error('Binary download exceeds 350 MiB maximum'));
          } else callback(null, chunk);
        }
      });
      pipeline(res, limit, fs.createWriteStream(part), (error) => {
        if (error) {
          fs.rmSync(part, { force: true });
          reject(error);
          return;
        }
        try { fs.renameSync(part, dest); resolve(); }
        catch (err) { fs.rmSync(part, { force: true }); reject(err); }
      });
    });
    req.setTimeout(180000, () => req.destroy(new Error('Binary download timed out')));
    req.on('error', reject);
  });
}

async function downloadVerified(asset, dest) {
  if (!asset || typeof asset.url !== 'string' ||
      !asset.url.startsWith('https://github.com/') ||
      /\/latest\//i.test(asset.url) ||
      !/^[0-9a-f]{64}$/i.test(asset.sha256)) {
    throw new Error('Refusing unpinned or unverified third-party binary');
  }
  await download(asset.url, dest);
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(dest)) hash.update(chunk);
  const actual = hash.digest('hex');
  if (actual !== asset.sha256.toLowerCase()) {
    fs.rmSync(dest, { force: true });
    throw new Error('SHA-256 mismatch for ' + path.basename(dest));
  }
  console.log('[fetch-bin] Verified SHA-256: ' + path.basename(dest) + ' (' + actual + ')');
}

async function main() {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'anydl-bundle-'));
  const payload = path.join(stage, 'payload');
  fs.mkdirSync(payload);
  try {
    await downloadVerified(binaryLock.ytDlp, path.join(payload, 'yt-dlp.exe'));
    const ffmpegZip = path.join(stage, 'ffmpeg.zip');
    await downloadVerified(binaryLock.ffmpeg, ffmpegZip);
    await extractPayload(ffmpegZip, path.join(stage, 'ffmpeg'), payload, 'ffmpeg');
    const esrganZip = path.join(stage, 'realesrgan.zip');
    await downloadVerified(binaryLock.realEsrgan, esrganZip);
    await extractPayload(esrganZip, path.join(stage, 'realesrgan'), payload, 'realesrgan');
    const aria2Zip = path.join(stage, 'aria2.zip');
    await downloadVerified(binaryLock.aria2, aria2Zip);
    await extractPayload(aria2Zip, path.join(stage, 'aria2'), payload, 'aria2');
    verifyBundle(payload);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.cpSync(payload, OUT_DIR, { recursive: true, force: true });
    verifyBundle(OUT_DIR);
    console.log('[fetch-bin] Verified all required binaries and model files in', OUT_DIR);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error('[fetch-bin] FAILED:', e.message);
  console.error('[fetch-bin] You can also install yt-dlp/ffmpeg system-wide and enable');
  console.error('[fetch-bin] "Use system yt-dlp" in Settings instead of bundling.');
  process.exit(1);
});
