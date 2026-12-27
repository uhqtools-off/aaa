'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SERVER_ROOT = path.resolve(__dirname, '..');

/** Load KEY=VALUE lines from server/.env without overriding real environment variables. */
function loadDotEnv(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function intFrom(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function loadConfig(overrides = {}) {
  // Render sets RENDER=true and RENDER_EXTERNAL_URL on every web service.
  // On Render, settings come from the Render Dashboard; server/.env is ignored.
  const onRender = String(process.env.RENDER || '') === 'true' || Boolean(process.env.RENDER_EXTERNAL_URL);
  if (!onRender && !overrides.ignoreDotEnv) loadDotEnv(path.join(SERVER_ROOT, '.env'));
  const env = process.env;
  const mb = (key, fallback, maxMb) => intFrom(env[key], fallback, 1, maxMb) * 1024 * 1024;
  const host = overrides.host ?? (env.HOST || '0.0.0.0');
  const port = overrides.port ?? intFrom(env.PORT, onRender ? 10000 : 8080, 0, 65535);
  const publicRaw = overrides.publicBaseUrl ?? (
    String(env.PUBLIC_BASE_URL || '').trim() ||
    (onRender ? String(env.RENDER_EXTERNAL_URL || '').trim() : '')
  );
  const publicBaseUrl = String(publicRaw).trim().replace(/\/+$/, '');
  const dataDir = path.resolve(overrides.dataDir ?? (env.DATA_DIR || path.join(SERVER_ROOT, 'data')));
  // MAX_UPDATE_MB is the upload limit for a compiled update package. The old name MAX_PKG_MB still works.
  const updateMbFallback = env.MAX_PKG_MB !== undefined && String(env.MAX_PKG_MB).trim() !== '' ? env.MAX_PKG_MB : undefined;
  const maxUpdateBytes = overrides.maxUpdateBytes ?? (
    overrides.maxPkgBytes ??
    (env.MAX_UPDATE_MB !== undefined && String(env.MAX_UPDATE_MB).trim() !== ''
      ? mb('MAX_UPDATE_MB', 8192, 32768)
      : intFrom(updateMbFallback, 8192, 1, 32768) * 1024 * 1024)
  );
  return {
    serverRoot: SERVER_ROOT,
    onRender,
    host,
    port,
    dataDir,
    publicBaseUrl: /^https?:\/\/[^/\s]+/i.test(publicBaseUrl) ? publicBaseUrl : '',
    trustProxy: String(env.TRUST_PROXY || (onRender ? '1' : '0')) === '1',
    adminUsername: overrides.adminUsername ?? (env.ADMIN_USERNAME || 'admin'),
    adminPassword: overrides.adminPassword ?? (env.ADMIN_PASSWORD || ''),
    sessionTtlMs: intFrom(env.SESSION_TTL_HOURS, 12, 1, 72) * 3600 * 1000,
    maxUpdateBytes,
    maxPreviewBytes: overrides.maxPreviewBytes ?? mb('MAX_PREVIEW_MB', 15, 100),
    maxGalleryImages: 8,
    cookieSecure: String(env.COOKIE_SECURE || (onRender ? '1' : '0')) === '1',
    logRequests: String(env.LOG_REQUESTS ?? '1') !== '0',
    bodyLimitBytes: 32 * 1024,
  };
}

module.exports = { loadConfig, SERVER_ROOT };
