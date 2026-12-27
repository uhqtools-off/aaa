'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const SCRYPT_KEYLEN = 64;

function scryptHash(password, salt) {
  return crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN).toString('hex');
}

function safeEqualHex(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/** Admin credentials and in-memory session store. */
class Auth {
  constructor({ dataDir, username, password, sessionTtlMs }) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'admin.json');
    this.credentialsFile = path.join(dataDir, 'admin-credentials.txt');
    this.envUsername = username;
    this.envPassword = password;
    this.sessionTtlMs = sessionTtlMs;
    this.sessions = new Map();
    this.username = username;
    this.record = null;
    this.generatedPassword = null;
  }

  async init() {
    await fsp.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    let existing = null;
    try {
      existing = JSON.parse(await fsp.readFile(this.file, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') throw new Error(`Cannot read admin credentials: ${err.message}`);
    }

    if (this.envPassword) {
      // An explicit ADMIN_PASSWORD always defines the active login.
      await this._writeCredentials(this.envUsername || 'admin', this.envPassword);
      await fsp.rm(this.credentialsFile, { force: true });
      return;
    }

    if (existing && typeof existing.username === 'string' && typeof existing.hash === 'string' && typeof existing.salt === 'string') {
      this.record = existing;
      this.username = existing.username;
      return;
    }

    const password = crypto.randomBytes(12).toString('base64url');
    const username = this.envUsername || 'admin';
    await this._writeCredentials(username, password);
    this.generatedPassword = password;
    const text =
      'Theme Store admin credentials (created on first start)\n' +
      `Username: ${username}\n` +
      `Password: ${password}\n\n` +
      'Keep this file private. Set ADMIN_PASSWORD in server/.env to choose your own password.\n';
    await fsp.writeFile(this.credentialsFile, text, { mode: 0o600 });
  }

  async _writeCredentials(username, password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const record = {
      username,
      salt,
      hash: scryptHash(password, salt),
      iterations: 1,
      algorithm: 'scrypt',
      updatedAt: new Date().toISOString(),
    };
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(record, null, 2), { mode: 0o600 });
    await fsp.rename(tmp, this.file);
    try { await fsp.chmod(this.file, 0o600); } catch { /* Windows ignores POSIX modes */ }
    this.record = record;
    this.username = username;
  }

  verify(username, password) {
    if (!this.record) return false;
    if (typeof username !== 'string' || typeof password !== 'string') return false;
    const userOk = safeEqualHex(username, this.record.username);
    const candidate = scryptHash(password, this.record.salt);
    const passOk = safeEqualHex(candidate, this.record.hash);
    return userOk && passOk;
  }

  createSession() {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const now = Date.now();
    for (const [key, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(key);
    }
    this.sessions.set(tokenHash, { username: this.username, createdAt: now, expiresAt: now + this.sessionTtlMs });
    return { token, maxAgeSeconds: Math.floor(this.sessionTtlMs / 1000) };
  }

  verifySession(token) {
    if (typeof token !== 'string' || token.length < 20) return null;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const session = this.sessions.get(tokenHash);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(tokenHash);
      return null;
    }
    return session;
  }

  destroySession(token) {
    if (typeof token !== 'string') return;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    this.sessions.delete(tokenHash);
  }
}

module.exports = { Auth };
