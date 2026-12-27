'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const Busboy = require('busboy');
const { HttpError } = require('./errors');

const PKG_MAGIC = Buffer.from([0x7f, 0x43, 0x4e, 0x54]);

function safeClientName(name) {
  const base = path.basename(String(name || '').replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return base.slice(0, 180) || 'file';
}

/** Identify an image by its magic bytes. These are the formats the PS4 app decodes. */
function detectImageType(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: '.png', mime: 'image/png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', mime: 'image/webp' };
  }
  return null;
}

function removeQuietly(filePath) {
  if (!filePath) return;
  fs.rm(filePath, { force: true }, () => {});
}

/**
 * Stream one update package from a multipart upload (`pkg` field) into a private temp file.
 * Package bytes never sit in memory; the SHA-256 of the whole upload is calculated on the fly.
 */
function parseUpdateUpload(req, { tmpDir, maxBytes }) {
  return new Promise((resolve, reject) => {
    let busboy;
    try {
      busboy = Busboy({
        headers: req.headers,
        defParamCharset: 'utf8',
        limits: { files: 1, fields: 4, fieldSize: 4096, fileSize: maxBytes, parts: 8 },
      });
    } catch {
      reject(new HttpError(400, 'INVALID_UPLOAD', 'Send the update package as multipart/form-data.'));
      return;
    }

    let failed = false;
    let file = null;
    let tempPath = null;
    let ws = null;
    let hash = null;
    let size = 0;
    let truncated = false;
    let writeDone = Promise.resolve();

    const abort = (error) => {
      if (failed) return;
      failed = true;
      try { req.unpipe(busboy); } catch { /* ignore */ }
      try { busboy.destroy(); } catch { /* ignore */ }
      if (ws) { try { ws.destroy(); } catch { /* ignore */ } }
      Promise.resolve(writeDone).catch(() => {}).finally(() => {
        removeQuietly(tempPath);
        reject(error);
      });
    };

    busboy.on('field', () => { /* no form fields are needed */ });

    busboy.on('file', (name, stream, info) => {
      if (failed || name !== 'pkg' || file) {
        stream.resume();
        return;
      }
      tempPath = path.join(tmpDir, `${crypto.randomUUID()}.update`);
      const originalName = safeClientName(info.filename);
      hash = crypto.createHash('sha256');
      ws = fs.createWriteStream(tempPath, { flags: 'wx', mode: 0o600 });
      file = { originalName, tempPath, size: 0, sha256: '', truncated: false };
      let streamError = null;

      stream.on('data', (chunk) => {
        hash.update(chunk);
        size += chunk.length;
      });
      stream.on('limit', () => { truncated = true; });
      stream.on('error', (err) => { streamError = streamError || err; });
      ws.on('error', (err) => {
        streamError = streamError || err;
        stream.resume();
      });

      writeDone = new Promise((resolveWrite) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolveWrite();
        };
        ws.on('finish', finish);
        ws.on('close', finish);
        stream.pipe(ws);
      }).then(() => {
        if (failed) return;
        if (streamError) throw streamError;
        file.size = size;
        file.truncated = truncated;
        file.sha256 = hash.digest('hex');
      });
      writeDone.catch(() => abort(new HttpError(500, 'UPLOAD_FAILED', 'The update upload could not be saved.')));
    });

    busboy.on('filesLimit', () => { /* extra files are ignored by design */ });
    busboy.on('partsLimit', () => abort(new HttpError(400, 'INVALID_UPLOAD', 'Too many form parts.')));
    busboy.on('fieldsLimit', () => abort(new HttpError(400, 'INVALID_UPLOAD', 'Too many form fields.')));
    busboy.on('error', () => abort(new HttpError(400, 'INVALID_UPLOAD', 'The upload stream is malformed.')));
    req.on('aborted', () => abort(new HttpError(400, 'UPLOAD_ABORTED', 'The upload was interrupted.')));

    busboy.on('close', () => {
      Promise.resolve(writeDone).then(() => {
        if (failed) return;
        if (!file) {
          reject(new HttpError(400, 'MISSING_PKG', 'Choose an update package (.pkg) to upload.', { fields: { pkg: 'Choose the update .pkg file.' } }));
          return;
        }
        if (file.truncated) {
          removeQuietly(file.tempPath);
          reject(new HttpError(413, 'FILE_TOO_LARGE', `Update package is larger than the ${Math.round(maxBytes / 1048576)} MB limit.`));
          return;
        }
        resolve({
          file,
          cleanup: async () => {
            await fsp.rm(file.tempPath, { force: true }).catch(() => {});
          },
        });
      }).catch(() => {});
    });

    req.pipe(busboy);
  });
}

module.exports = {
  PKG_MAGIC,
  detectImageType,
  parseUpdateUpload,
  safeClientName,
  removeQuietly,
};
