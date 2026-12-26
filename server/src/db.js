// Local persistence with Node's built-in SQLite (node:sqlite). No native packages.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { DATA_DIR } from './config.js';
import { nowIso } from './util.js';

const DB_PATH = path.join(DATA_DIR, 'renderflow.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  style TEXT NOT NULL,
  script TEXT NOT NULL DEFAULT '',
  config TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft',
  storyboard TEXT,
  duration REAL,
  video_path TEXT,
  poster_path TEXT,
  zip_path TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'generate',
  status TEXT NOT NULL DEFAULT 'queued',
  stage TEXT NOT NULL DEFAULT 'queued',
  progress REAL NOT NULL DEFAULT 0,
  stages TEXT NOT NULL DEFAULT '[]',
  result TEXT,
  error TEXT,
  options TEXT NOT NULL DEFAULT '{}',
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS job_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  line TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_job_logs_job ON job_logs(job_id, id);
CREATE TABLE IF NOT EXISTS renders (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  job_id TEXT,
  video_path TEXT NOT NULL,
  poster_path TEXT,
  duration REAL, width INTEGER, height INTEGER, fps REAL, size INTEGER,
  verified INTEGER NOT NULL DEFAULT 0,
  verify_report TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS provider_credentials (
  provider TEXT PRIMARY KEY,
  api_key TEXT,
  base_url TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS model_cache (
  provider TEXT PRIMARY KEY,
  models TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  kind TEXT NOT NULL,
  prompt TEXT,
  response TEXT,
  meta TEXT,
  created_at TEXT NOT NULL
);
`);

const parse = (s, f) => { try { return s ? JSON.parse(s) : f; } catch { return f; } };

export function rowToProject(r) {
  if (!r) return null;
  return {
    id: r.id, name: r.name, style: r.style, script: r.script, config: parse(r.config, {}), status: r.status,
    storyboard: parse(r.storyboard, null), duration: r.duration, videoPath: r.video_path, posterPath: r.poster_path,
    zipPath: r.zip_path, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
export function rowToJob(r) {
  if (!r) return null;
  return {
    id: r.id, projectId: r.project_id, kind: r.kind, status: r.status, stage: r.stage, progress: r.progress,
    stages: parse(r.stages, []), result: parse(r.result, null), error: r.error, options: parse(r.options, {}),
    cancelRequested: !!r.cancel_requested, createdAt: r.created_at, updatedAt: r.updated_at, finishedAt: r.finished_at,
  };
}

// ---------- projects ----------
export const projects = {
  list() {
    return db.prepare(`SELECT * FROM projects ORDER BY updated_at DESC`).all().map(rowToProject);
  },
  get(id) { return rowToProject(db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id)); },
  create({ id, name, style, script = '', config = {} }) {
    const t = nowIso();
    db.prepare(`INSERT INTO projects (id, name, style, script, config, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`)
      .run(id, name, style, script, JSON.stringify(config), 'draft', t, t);
    return this.get(id);
  },
  update(id, patch) {
    const cur = this.get(id); if (!cur) return null;
    const map = { name: 'name', style: 'style', script: 'script', status: 'status', duration: 'duration', videoPath: 'video_path', posterPath: 'poster_path', zipPath: 'zip_path' };
    const sets = [], vals = [];
    for (const [k, col] of Object.entries(map)) if (k in patch) { sets.push(`${col} = ?`); vals.push(patch[k]); }
    if ('config' in patch) { sets.push('config = ?'); vals.push(JSON.stringify(patch.config)); }
    if ('storyboard' in patch) { sets.push('storyboard = ?'); vals.push(patch.storyboard == null ? null : JSON.stringify(patch.storyboard)); }
    sets.push('updated_at = ?'); vals.push(nowIso()); vals.push(id);
    db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    return this.get(id);
  },
  remove(id) { db.prepare(`DELETE FROM projects WHERE id = ?`).run(id); db.prepare(`DELETE FROM jobs WHERE project_id = ?`).run(id); },
};

// ---------- jobs ----------
export const jobs = {
  create({ id, projectId, kind = 'generate', options = {}, stages = [] }) {
    const t = nowIso();
    db.prepare(`INSERT INTO jobs (id, project_id, kind, status, stage, progress, stages, options, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(id, projectId, kind, 'queued', 'queued', 0, JSON.stringify(stages), JSON.stringify(options), t, t);
    return this.get(id);
  },
  get(id) { return rowToJob(db.prepare(`SELECT * FROM jobs WHERE id = ?`).get(id)); },
  active() { return db.prepare(`SELECT * FROM jobs WHERE status IN ('queued','running') ORDER BY created_at`).all().map(rowToJob); },
  listByProject(projectId, limit = 20) {
    return db.prepare(`SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?`).all(projectId, limit).map(rowToJob);
  },
  list(limit = 50) { return db.prepare(`SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?`).all(limit).map(rowToJob); },
  update(id, patch) {
    const cols = { status: 'status', stage: 'stage', progress: 'progress', error: 'error', finishedAt: 'finished_at', cancelRequested: 'cancel_requested' };
    const sets = [], vals = [];
    for (const [k, c] of Object.entries(cols)) if (k in patch) { sets.push(`${c} = ?`); vals.push(patch[k]); }
    if ('stages' in patch) { sets.push('stages = ?'); vals.push(JSON.stringify(patch.stages)); }
    if ('result' in patch) { sets.push('result = ?'); vals.push(patch.result == null ? null : JSON.stringify(patch.result)); }
    if ('options' in patch) { sets.push('options = ?'); vals.push(JSON.stringify(patch.options)); }
    sets.push('updated_at = ?'); vals.push(nowIso()); vals.push(id);
    db.prepare(`UPDATE jobs SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    return this.get(id);
  },
  addLog(jobId, level, line) {
    const ts = nowIso();
    db.prepare(`INSERT INTO job_logs (job_id, ts, level, line) VALUES (?,?,?,?)`).run(jobId, ts, level, String(line).slice(0, 6000));
  },
  logs(jobId, afterId = 0, limit = 2000) {
    return db.prepare(`SELECT id, ts, level, line FROM job_logs WHERE job_id = ? AND id > ? ORDER BY id LIMIT ?`).all(jobId, afterId, limit);
  },
  logsAll(jobId) { return db.prepare(`SELECT id, ts, level, line FROM job_logs WHERE job_id = ? ORDER BY id`).all(jobId); },
  recentLogs(limit = 200) { return db.prepare(`SELECT * FROM (SELECT id, job_id, ts, level, line FROM job_logs ORDER BY id DESC LIMIT ?) ORDER BY id ASC`).all(limit); },
};

// ---------- renders ----------
export const renders = {
  add(r) {
    db.prepare(`INSERT INTO renders (id, project_id, job_id, video_path, poster_path, duration, width, height, fps, size, verified, verify_report, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(r.id, r.projectId, r.jobId || null, r.videoPath, r.posterPath || null, r.duration ?? null, r.width ?? null, r.height ?? null, r.fps ?? null, r.size ?? null, r.verified ? 1 : 0, r.verifyReport ? JSON.stringify(r.verifyReport) : null, nowIso());
    return this.get(r.id);
  },
  get(id) {
    const r = db.prepare(`SELECT * FROM renders WHERE id = ?`).get(id);
    return r ? { ...r, verifyReport: parse(r.verify_report, null), verified: !!r.verified } : null;
  },
  listByProject(projectId) {
    return db.prepare(`SELECT * FROM renders WHERE project_id = ? ORDER BY created_at DESC`).all(projectId).map((r) => ({ ...r, verifyReport: parse(r.verify_report, null), verified: !!r.verified }));
  },
  removeByProject(projectId) { db.prepare(`DELETE FROM renders WHERE project_id = ?`).run(projectId); },
};

// ---------- credentials & settings ----------
export const credentials = {
  get(provider) { return db.prepare(`SELECT * FROM provider_credentials WHERE provider = ?`).get(provider) || null; },
  list() { return db.prepare(`SELECT * FROM provider_credentials`).all(); },
  set(provider, apiKey, baseUrl) {
    db.prepare(`INSERT INTO provider_credentials (provider, api_key, base_url, updated_at) VALUES (?,?,?,?)
      ON CONFLICT(provider) DO UPDATE SET api_key = excluded.api_key, base_url = excluded.base_url, updated_at = excluded.updated_at`)
      .run(provider, apiKey ?? null, baseUrl ?? null, nowIso());
  },
  remove(provider) { db.prepare(`DELETE FROM provider_credentials WHERE provider = ?`).run(provider); },
};

export const settings = {
  get(key, fallback = null) {
    const r = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key);
    if (!r) return fallback;
    return parse(r.value, r.value);
  },
  set(key, value) {
    db.prepare(`INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, JSON.stringify(value));
  },
};

export const modelCache = {
  get(provider) {
    const r = db.prepare(`SELECT * FROM model_cache WHERE provider = ?`).get(provider);
    return r ? { provider: r.provider, models: parse(r.models, []), fetchedAt: r.fetched_at } : null;
  },
  set(provider, models) {
    db.prepare(`INSERT INTO model_cache (provider, models, fetched_at) VALUES (?,?,?) ON CONFLICT(provider) DO UPDATE SET models = excluded.models, fetched_at = excluded.fetched_at`)
      .run(provider, JSON.stringify(models), nowIso());
  },
  remove(provider) { db.prepare(`DELETE FROM model_cache WHERE provider = ?`).run(provider); },
};

export const conversations = {
  add(c) {
    db.prepare(`INSERT INTO conversations (id, project_id, kind, prompt, response, meta, created_at) VALUES (?,?,?,?,?,?,?)`)
      .run(c.id, c.projectId || null, c.kind, c.prompt || null, c.response || null, JSON.stringify(c.meta || {}), nowIso());
  },
};

export function closeDb() { try { db.close(); } catch { /* ignore */ } }
