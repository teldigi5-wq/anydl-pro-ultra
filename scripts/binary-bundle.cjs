'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const extract = require('extract-zip');

function requireFile(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || !stat.size) throw new Error('Missing or empty bundled file: ' + file);
  return file;
}
function findFile(root, name) {
  const matches = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error('Unexpected archive symlink: ' + full);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) matches.push(full);
    }
  }
  walk(root);
  if (matches.length !== 1) throw new Error('Expected exactly one ' + name + ', found ' + matches.length);
  return requireFile(matches[0]);
}
async function extractPayload(archive, extracted, payload, kind) {
  if (fs.existsSync(extracted)) throw new Error('Extraction destination must be fresh');
  await extract(archive, { dir: path.resolve(extracted) });
  fs.mkdirSync(payload, { recursive: true });
  if (kind === 'realesrgan') {
    const exe = findFile(extracted, 'realesrgan-ncnn-vulkan.exe');
    const target = path.join(payload, 'realesrgan');
    const source = path.dirname(exe);
    for (const name of ['realesrgan-x4plus.param', 'realesrgan-x4plus.bin']) requireFile(path.join(source, 'models', name));
    fs.mkdirSync(target, { recursive: true });
    fs.copyFileSync(exe, path.join(target, path.basename(exe)));
    fs.cpSync(path.join(source, 'models'), path.join(target, 'models'), { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (entry.isFile() && /\.dll$/i.test(entry.name)) fs.copyFileSync(path.join(source, entry.name), path.join(target, entry.name));
    }
  } else {
    const names = kind === 'ffmpeg' ? ['ffmpeg.exe', 'ffprobe.exe'] : kind === 'aria2' ? ['aria2c.exe'] : null;
    if (!names) throw new Error('Unknown bundle kind');
    const files = names.map(name => findFile(extracted, name));
    files.forEach((file, i) => fs.copyFileSync(file, path.join(payload, names[i])));
  }
}
function verifyBundle(root, execute = process.platform === 'win32') {
  const commands = [['yt-dlp.exe', '--version'], ['ffmpeg.exe', '-version'], ['ffprobe.exe', '-version'], ['aria2c.exe', '--version']];
  for (const [name, flag] of commands) {
    const file = requireFile(path.resolve(root, name));
    if (execute) execFileSync(file, [flag], { timeout: 30000, windowsHide: true, stdio: 'pipe' });
  }
  for (const name of ['realesrgan-ncnn-vulkan.exe', 'models/realesrgan-x4plus.param', 'models/realesrgan-x4plus.bin']) requireFile(path.join(root, 'realesrgan', name));
}
module.exports = { requireFile, findFile, extractPayload, verifyBundle };
if (require.main === module) {
  try { verifyBundle(process.argv[2] || 'resources/bin'); console.log('Verified complete binary bundle:', process.argv[2] || 'resources/bin'); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
