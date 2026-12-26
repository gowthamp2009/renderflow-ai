// Small shared utilities (no external dependencies).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, PROJECTS_DIR } from './config.js';

export const newId = (prefix = '') => prefix + crypto.randomBytes(8).toString('hex');
export const nowIso = () => new Date().toISOString();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
}
export function exists(p) { try { return fs.existsSync(p); } catch { return false; } }
export function rmrf(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* ignore */ } }

/** Resolve a path strictly inside a base directory (prevents traversal). */
export function safeJoin(base, ...parts) {
  const resolved = path.resolve(base, ...parts);
  const rel = path.relative(path.resolve(base), resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw Object.assign(new Error('Path escapes workspace'), { status: 400 });
  return resolved;
}

export function projectDir(id) {
  if (!/^[a-z0-9][a-z0-9_-]{2,48}$/i.test(id)) throw Object.assign(new Error('Invalid project id'), { status: 400 });
  return path.join(PROJECTS_DIR, id);
}

/** Validate/fix a relative project file path. */
export function projectRel(rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || path.isAbsolute(rel)) throw Object.assign(new Error('Invalid file path'), { status: 400 });
  const norm = rel.replace(/\\/g, '/');
  if (norm.split('/').includes('..')) throw Object.assign(new Error('Invalid file path'), { status: 400 });
  return norm;
}

export function slugifyName(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return s || 'project';
}

/** Mask a secret for display: never returns the raw key. */
export function maskKey(key) {
  if (!key) return '';
  const s = String(key);
  if (s.length <= 8) return '••••';
  return s.slice(0, 3) + '••••' + s.slice(-4);
}

export class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

export function ok(res, data, status = 200) {
  const body = JSON.stringify(data ?? { ok: true });
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
export function fail(res, status, message, extra = {}) {
  const body = JSON.stringify({ error: message, ...extra });
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

export async function readBody(req, limitBytes = 2 * 1024 * 1024) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid JSON body'); }
}

/** Server-Sent Events hub keyed by channel name. */
export class EventHub {
  constructor() { this.channels = new Map(); }
  subscribe(channel, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    if (!this.channels.has(channel)) this.channels.set(channel, new Set());
    this.channels.get(channel).add(res);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 15000);
    res.on('close', () => { clearInterval(ping); this.channels.get(channel)?.delete(res); });
  }
  publish(channel, event, data) {
    const set = this.channels.get(channel); if (!set) return;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) { try { res.write(payload); } catch { /* closed */ } }
  }
  closeChannel(channel) {
    const set = this.channels.get(channel); if (!set) return;
    for (const res of set) { try { res.end(); } catch { /* closed */ } }
    this.channels.delete(channel);
  }
}

export function truncate(s, n = 4000) {
  s = String(s ?? '');
  return s.length > n ? s.slice(0, n) + '…[truncated]' : s;
}

/** Remove obvious secrets from text destined for logs. */
export function redactSecrets(text, secrets = []) {
  let out = String(text ?? '');
  for (const s of secrets) {
    if (s && s.length > 6) out = out.split(s).join('••••••');
  }
  out = out.replace(/(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gsk_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{12,})/g, '••••••');
  return out;
}

export { DATA_DIR };
