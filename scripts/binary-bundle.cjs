'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const yauzl = require('yauzl');
const { pipeline } = require('node:stream/promises');

const MAX_ENTRIES = 10000;
const MAX_EXPANDED_BYTES = 2 * 1024 * 1024 * 1024;

async function extractArchive(archive, destination) {
  const root = path.resolve(destination);
  // The caller supplies a new private staging path. Never extract over existing files.
  fs.mkdirSync(root, { mode: 0o700 });
  const zip = await yauzl.openPromise(archive, { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true });
  const seen = new Set();
  let total = 0;
  try {
    if (zip.entryCount > MAX_ENTRIES) throw new Error('ZIP contains too many entries');
    for await (const entry of zip.eachEntry()) {
      const directory = entry.fileName.endsWith('/');
      const name = directory ? entry.fileName.slice(0, -1) : entry.fileName;
      const parts = name.split('/');
      // Reject traversal, Windows aliases/device names, alternate streams and ambiguous paths on every OS.
      if (parts.some(part => !part || part === '.' || part === '..' ||
        /[<>:"\\|?*\x00-\x1f]/.test(part) || /[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
        throw new Error('Unsafe ZIP entry path: ' + entry.fileName);
      }
      const type = (entry.externalFileAttributes >>> 16) & 0o170000;
      if (type && type !== (directory ? 0o040000 : 0o100000)) throw new Error('ZIP links and special files are forbidden: ' + name);
      const key = name.toLowerCase();
      if (seen.has(key)) throw new Error('Duplicate ZIP path: ' + name);
      seen.add(key);
      total += entry.uncompressedSize;
      if (!Number.isSafeInteger(total) || total > MAX_EXPANDED_BYTES) throw new Error('ZIP expanded size exceeds limit');
      const target = path.resolve(root, ...parts);
      const relative = path.relative(root, target);
      if (!relative || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('ZIP path outside staging root');
      if (directory) fs.mkdirSync(target, { recursive: true });
      else {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        // Only create new regular files; no archive-supplied symlinks or permissions.
        await pipeline(await zip.openReadStreamPromise(entry), fs.createWriteStream(target, { flags: 'wx', mode: 0o600 }));
      }
    }
  } finally { zip.close(); }
}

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
  await extractArchive(archive, extracted);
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
module.exports = { extractArchive, requireFile, findFile, extractPayload, verifyBundle };
if (require.main === module) {
  try { verifyBundle(process.argv[2] || 'resources/bin'); console.log('Verified complete binary bundle:', process.argv[2] || 'resources/bin'); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
