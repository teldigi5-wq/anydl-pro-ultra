'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { extractArchive, extractPayload, verifyBundle } = require('./binary-bundle.cjs');
const fixtures = {
  ffmpeg: 'UEsDBBQAAAAAAHusnV3uQOUFBwAAAAcAAAAVAAAAbmVzdGVkL2Jpbi9mZm1wZWcuZXhlZml4dHVyZVBLAwQUAAAAAAB7rJ1d7kDlBQcAAAAHAAAAFgAAAG5lc3RlZC9iaW4vZmZwcm9iZS5leGVmaXh0dXJlUEsBAhQDFAAAAAAAe6ydXe5A5QUHAAAABwAAABUAAAAAAAAAAAAAAIABAAAAAG5lc3RlZC9iaW4vZmZtcGVnLmV4ZVBLAQIUAxQAAAAAAHusnV3uQOUFBwAAAAcAAAAWAAAAAAAAAAAAAACAAToAAABuZXN0ZWQvYmluL2ZmcHJvYmUuZXhlUEsFBgAAAAACAAIAhwAAAHUAAAAAAA==',
  missing: 'UEsDBBQAAAAAAHusnV3uQOUFBwAAAAcAAAAVAAAAbmVzdGVkL2Jpbi9mZm1wZWcuZXhlZml4dHVyZVBLAQIUAxQAAAAAAHusnV3uQOUFBwAAAAcAAAAVAAAAAAAAAAAAAACAAQAAAABuZXN0ZWQvYmluL2ZmbXBlZy5leGVQSwUGAAAAAAEAAQBDAAAAOgAAAAAA',
  duplicate: 'UEsDBBQAAAAAAHusnV3uQOUFBwAAAAcAAAAMAAAAYS9mZm1wZWcuZXhlZml4dHVyZVBLAwQUAAAAAAB7rJ1d7kDlBQcAAAAHAAAADAAAAGIvZmZtcGVnLmV4ZWZpeHR1cmVQSwMEFAAAAAAAe6ydXe5A5QUHAAAABwAAAA0AAABhL2ZmcHJvYmUuZXhlZml4dHVyZVBLAQIUAxQAAAAAAHusnV3uQOUFBwAAAAcAAAAMAAAAAAAAAAAAAACAAQAAAABhL2ZmbXBlZy5leGVQSwECFAMUAAAAAAB7rJ1d7kDlBQcAAAAHAAAADAAAAAAAAAAAAAAAgAExAAAAYi9mZm1wZWcuZXhlUEsBAhQDFAAAAAAAe6ydXe5A5QUHAAAABwAAAA0AAAAAAAAAAAAAAIABYgAAAGEvZmZwcm9iZS5leGVQSwUGAAAAAAMAAwCvAAAAlAAAAAAA',
  aria2: 'UEsDBBQAAAAAAHusnV3uQOUFBwAAAAcAAAARAAAAbmVzdGVkL2FyaWEyYy5leGVmaXh0dXJlUEsBAhQDFAAAAAAAe6ydXe5A5QUHAAAABwAAABEAAAAAAAAAAAAAAIABAAAAAG5lc3RlZC9hcmlhMmMuZXhlUEsFBgAAAAABAAEAPwAAADYAAAAAAA==',
  esrgan: 'UEsDBBQAAAAAAHusnV3uQOUFBwAAAAcAAAAhAAAAbmVzdGVkL3JlYWxlc3JnYW4tbmNubi12dWxrYW4uZXhlZml4dHVyZVBLAwQUAAAAAAB7rJ1d7kDlBQcAAAAHAAAAJQAAAG5lc3RlZC9tb2RlbHMvcmVhbGVzcmdhbi14NHBsdXMucGFyYW1maXh0dXJlUEsDBBQAAAAAAHusnV3uQOUFBwAAAAcAAAAjAAAAbmVzdGVkL21vZGVscy9yZWFsZXNyZ2FuLXg0cGx1cy5iaW5maXh0dXJlUEsDBBQAAAAAAHusnV3uQOUFBwAAAAcAAAATAAAAbmVzdGVkL3Zjb21wMTQwLmRsbGZpeHR1cmVQSwECFAMUAAAAAAB7rJ1d7kDlBQcAAAAHAAAAIQAAAAAAAAAAAAAAgAEAAAAAbmVzdGVkL3JlYWxlc3JnYW4tbmNubi12dWxrYW4uZXhlUEsBAhQDFAAAAAAAe6ydXe5A5QUHAAAABwAAACUAAAAAAAAAAAAAAIABRgAAAG5lc3RlZC9tb2RlbHMvcmVhbGVzcmdhbi14NHBsdXMucGFyYW1QSwECFAMUAAAAAAB7rJ1d7kDlBQcAAAAHAAAAIwAAAAAAAAAAAAAAgAGQAAAAbmVzdGVkL21vZGVscy9yZWFsZXNyZ2FuLXg0cGx1cy5iaW5QSwECFAMUAAAAAAB7rJ1d7kDlBQcAAAAHAAAAEwAAAAAAAAAAAAAAgAHYAAAAbmVzdGVkL3Zjb21wMTQwLmRsbFBLBQYAAAAABAAEADQBAAAQAQAAAAA=',
  traversal: 'UEsDBBQAAAAIAAAAIQDHeAfsEQAAAIADAAANAAAALi4vZXNjYXBlLnR4dEvLrCgpLUpNG6VGqVGK/hQAUEsBAhQDFAAAAAgAAAAhAMd4B+wRAAAAgAMAAA0AAAAAAAAAAAAAAIABAAAAAC4uL2VzY2FwZS50eHRQSwUGAAAAAAEAAQA7AAAAPAAAAAAA',
  symlink: 'UEsDBBQAAAAIAAAAIQD7oe/XDAAAAAoAAAAEAAAAbGlua9PT008tTk4sSE0BAFBLAwQUAAAACAAAACEAx3gH7BEAAACAAwAAEAAAAGxpbmsvb3V0c2lkZS50eHRLy6woKS1KTRulRqlRiv4UAFBLAQIUAxQAAAAIAAAAIQD7oe/XDAAAAAoAAAAEAAAAAAAAAAAAAAD/oQAAAABsaW5rUEsBAhQDFAAAAAgAAAAhAMd4B+wRAAAAgAMAABAAAAAAAAAAAAAAAIABLgAAAGxpbmsvb3V0c2lkZS50eHRQSwUGAAAAAAIAAgBwAAAAbQAAAAAA',
  windowsAlias: 'UEsDBBQAAAAIAAAAIQDHeAfsEQAAAIADAAAOAAAAbmVzdGVkL0NPTi50eHRLy6woKS1KTRulRqlRiv4UAFBLAQIUAxQAAAAIAAAAIQDHeAfsEQAAAIADAAAOAAAAAAAAAAAAAACAAQAAAABuZXN0ZWQvQ09OLnR4dFBLBQYAAAAAAQABADwAAAA9AAAAAAA=',
  alternateStream: 'UEsDBBQAAAAIAAAAIQDHeAfsEQAAAIADAAAWAAAAbmVzdGVkL2ZpbGUudHh0OnN0cmVhbUvLrCgpLUpNG6VGqVGK/hQAUEsBAhQDFAAAAAgAAAAhAMd4B+wRAAAAgAMAABYAAAAAAAAAAAAAAIABAAAAAG5lc3RlZC9maWxlLnR4dDpzdHJlYW1QSwUGAAAAAAEAAQBEAAAARQAAAAAA',
  caseCollision: 'UEsDBBQAAAAIAAAAIQDHeAfsEQAAAIADAAARAAAAbmVzdGVkL2ZmbXBlZy5leGVLy6woKS1KTRulRqlRiv4UAFBLAwQUAAAACAAAACEAx3gH7BEAAACAAwAAEQAAAG5lc3RlZC9GRk1QRUcuRVhFS8usKCktSk0bpUapUYr+FABQSwECFAMUAAAACAAAACEAx3gH7BEAAACAAwAAEQAAAAAAAAAAAAAAgAEAAAAAbmVzdGVkL2ZmbXBlZy5leGVQSwECFAMUAAAACAAAACEAx3gH7BEAAACAAwAAEQAAAAAAAAAAAAAAgAFAAAAAbmVzdGVkL0ZGTVBFRy5FWEVQSwUGAAAAAAIAAgB+AAAAgAAAAAAA',
  deflated: 'UEsDBBQAAAAIAAAAIQDHeAfsEQAAAIADAAARAAAAbmVzdGVkL2ZmbXBlZy5leGVLy6woKS1KTRulRqlRiv4UAFBLAwQUAAAACAAAACEAx3gH7BEAAACAAwAAEgAAAG5lc3RlZC9mZnByb2JlLmV4ZUvLrCgpLUpNG6VGqVGK/hQAUEsBAhQDFAAAAAgAAAAhAMd4B+wRAAAAgAMAABEAAAAAAAAAAAAAAIABAAAAAG5lc3RlZC9mZm1wZWcuZXhlUEsBAhQDFAAAAAgAAAAhAMd4B+wRAAAAgAMAABIAAAAAAAAAAAAAAIABQAAAAG5lc3RlZC9mZnByb2JlLmV4ZVBLBQYAAAAAAgACAH8AAACBAAAAAAA=',
};
test('nested Windows ZIPs install exact executables and models without shell tools', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anydl-bundle-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const payload = path.join(root, 'payload');
  async function unpack(fixture, kind) {
    const zip = path.join(root, fixture + '.zip');
    fs.writeFileSync(zip, Buffer.from(fixtures[fixture], 'base64'));
    await extractPayload(zip, path.join(root, fixture), payload, kind);
  }
  await unpack('ffmpeg', 'ffmpeg');
  await unpack('aria2', 'aria2');
  await unpack('esrgan', 'realesrgan');
  fs.writeFileSync(path.join(payload, 'yt-dlp.exe'), 'fixture');
  verifyBundle(payload, false);
  assert.ok(fs.existsSync(path.join(payload, 'realesrgan', 'vcomp140.dll')));
  await assert.rejects(unpack('missing', 'ffmpeg'), /exactly one ffprobe/);
  await assert.rejects(unpack('duplicate', 'ffmpeg'), /exactly one ffmpeg/);
  fs.unlinkSync(path.join(payload, 'ffprobe.exe'));
  assert.throws(() => verifyBundle(payload, false), /ffprobe/);
});
test('invalid archive fails instead of reporting extraction success', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anydl-bundle-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const zip = path.join(root, 'broken.zip');
  fs.writeFileSync(zip, 'not a zip');
  await assert.rejects(extractPayload(zip, path.join(root, 'extract'), path.join(root, 'payload'), 'ffmpeg'));
});

test('archive rejects traversal, symlinks, Windows aliases, alternate streams and duplicate paths', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anydl-zip-safety-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ['traversal','symlink','windowsAlias','alternateStream','caseCollision']) {
    const zip = path.join(root, name + '.zip');
    fs.writeFileSync(zip, Buffer.from(fixtures[name], 'base64'));
    await assert.rejects(extractArchive(zip, path.join(root, name)), undefined, name + ' must be rejected');
  }
  assert.equal(fs.existsSync(path.join(root, 'escape.txt')), false);
  assert.equal(fs.existsSync(path.join(root, 'escaped')), false);
  assert.equal(fs.existsSync(path.join(root, 'symlink', 'link')), false);
});
test('ZIP reader inflates compressed files and refuses preexisting extraction destinations', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anydl-zip-deflate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const zip = path.join(root, 'compressed.zip');
  fs.writeFileSync(zip, Buffer.from(fixtures.deflated, 'base64'));
  await extractArchive(zip, path.join(root, 'fresh'));
  assert.equal(fs.readFileSync(path.join(root, 'fresh', 'nested', 'ffmpeg.exe'), 'utf8'), 'fixture'.repeat(128));
  await assert.rejects(extractArchive(zip, path.join(root, 'fresh')), /EEXIST/);
});
