'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { makeError } = require('./adapter-contract');

const MAX_BYTES = 20 * 1024 * 1024;

// The content decides the type, never the name or type the sender gave.
function kindOf(buf) {
  const text = (from, to) => buf.toString('latin1', from, to);
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (text(0, 3) === '\xff\xd8\xff') return 'jpg';
  if (/^GIF8[79]a$/.test(text(0, 6))) return 'gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp';
  return '';
}

// Agents on this computer open a picture by its path, so it needs a file.
function savePicture(stateDir, buf) {
  const kind = kindOf(buf);
  if (!kind) throw makeError('bad_picture', 'not a PNG, JPEG, GIF or WebP picture', 400);
  if (buf.length > MAX_BYTES) throw makeError('too_large', 'picture is too large', 413);
  const dir = path.join(stateDir, 'pictures');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `picture-${crypto.randomBytes(8).toString('hex')}.${kind}`);
  fs.writeFileSync(file, buf, { mode: 0o600, flag: 'wx' });
  return file;
}

module.exports = { savePicture, MAX_BYTES };
