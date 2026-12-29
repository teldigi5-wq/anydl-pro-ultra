'use strict';
const fs = require('node:fs');
const path = require('node:path');
const MAX_BYTES = 150000;
function parseSrt(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_BYTES) throw new Error('Subtitle file is empty or exceeds the size limit.');
  const blocks = text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n/);
  if (blocks.length > 2000) throw new Error('Subtitle file has too many cues.');
  const cues = blocks.map(block => {
    const [index,timing,...lines] = block.split('\n');
    if (!/^\d+$/.test(index) || !/^\d{2,3}:\d{2}:\d{2},\d{3} --> \d{2,3}:\d{2}:\d{2},\d{3}(?: .*)?$/.test(timing || '') || !lines.some(line => line.trim()))
      throw new Error('Invalid or unsupported SRT cue structure.');
    return {index,timing,lines};
  });
  return cues;
}
function serialize(cues) { return cues.map(c=>[c.index,c.timing,...c.lines].join('\n')).join('\n\n')+'\n'; }
function verifyTranslation(input, output) {
  const source = parseSrt(input);
  const result = parseSrt(output.replace(/^\s*```(?:srt)?\s*|\s*```\s*$/gi,''));
  if (source.length !== result.length || source.some((cue,i) => cue.index !== result[i].index || cue.timing !== result[i].timing))
    throw new Error('AI changed subtitle timing or omitted cues. No translated file was saved.');
  return serialize(result);
}
function chunkSrt(input, limit=3000) {
  const out = [];
  let current = [];
  for (const cue of parseSrt(input)) {
    if (serialize([cue]).length > limit) throw new Error('A subtitle cue exceeds the allowed AI chunk size.');
    if (current.length && serialize([...current,cue]).length > limit) {out.push(serialize(current));current=[];}
    current.push(cue);
  }
  if (current.length) out.push(serialize(current));
  if (out.length > 24) throw new Error('Subtitle file is too long for a single translation. Split it into smaller files.');
  return out;
}
function safeLanguage(value) {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z -]{0,39}$/.test(value)) throw new Error('Invalid target language.');
  return value.trim().toLowerCase().replace(/ +/g,'-');
}
function createSubtitleGrant() {
  let selected = null;
  return {
    choose(file) {
      const actual = fs.realpathSync(file);
      if (path.extname(actual).toLowerCase() !== '.srt' || !fs.statSync(actual).isFile()) throw new Error('Choose an SRT file.');
      selected = actual; return actual;
    },
    read(file) {
      if (typeof file !== 'string' || file !== selected || fs.realpathSync(file) !== selected) throw new Error('Select this subtitle file using the file picker first.');
      const fd = fs.openSync(file,'r');
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('Subtitle file exceeds the allowed size.');
        const buffer = Buffer.alloc(MAX_BYTES+1);
        const count = fs.readSync(fd,buffer,0,buffer.length,0);
        if (count > MAX_BYTES) throw new Error('Subtitle file exceeds the allowed size.');
        return buffer.subarray(0,count).toString('utf8');
      } finally { fs.closeSync(fd); }
    },
    save(file, language, translated) {
      if (file !== selected || fs.realpathSync(file) !== selected) throw new Error('Subtitle selection changed during translation.');
      const slug = safeLanguage(language);
      const base = file.slice(0,-4)+'.ai-'+slug;
      for (let n=0;n<100;n++) {
        const out = base+(n ? '-'+n : '')+'.srt';
        try { fs.writeFileSync(out,translated,{encoding:'utf8',flag:'wx'}); return out; }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
      }
      throw new Error('Too many translated files with the same name.');
    }
  };
}
module.exports = { parseSrt, verifyTranslation, chunkSrt, safeLanguage, createSubtitleGrant };
