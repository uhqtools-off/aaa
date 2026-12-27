'use strict';

const COOKIE_NAME = 'ts_admin';

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendError(res, status, code, message, details, extraHeaders = {}) {
  const error = { code, message };
  if (details !== undefined) error.details = details;
  sendJson(res, status, { error }, extraHeaders);
}

function sendNoContent(res) {
  res.writeHead(204, { 'Cache-Control': 'no-store' });
  res.end();
}

function sendRedirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 1) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!(name in out)) {
      try { out[name] = decodeURIComponent(value); } catch { out[name] = value; }
    }
  }
  return out;
}

function sessionCookie(token, maxAgeSeconds, secure) {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function expiredSessionCookie(secure) {
  const parts = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function getBaseUrl(req, config) {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  let proto = 'http';
  if (config.trustProxy) {
    const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    if (forwarded === 'http' || forwarded === 'https') proto = forwarded;
  }
  const host = String(req.headers.host || 'localhost').replace(/[\r\n]/g, '');
  return `${proto}://${host}`;
}

function readJsonBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(new HttpError413());
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (total > limitBytes) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try {
        const parsed = JSON.parse(text);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('JSON body must be an object'), { code: 'INVALID_JSON' }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Request body is not valid JSON'), { code: 'INVALID_JSON' }));
      }
    });
    req.on('error', reject);
  });
}

class HttpError413 extends Error {
  constructor() {
    super('Request body is too large');
    this.name = 'HttpError';
    this.status = 413;
    this.code = 'BODY_TOO_LARGE';
  }
}

module.exports = {
  COOKIE_NAME,
  applySecurityHeaders,
  sendJson,
  sendError,
  sendNoContent,
  sendRedirect,
  parseCookies,
  sessionCookie,
  expiredSessionCookie,
  getBaseUrl,
  readJsonBody,
};
