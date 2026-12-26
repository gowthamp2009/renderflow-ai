// RenderFlow AI server: REST API, SSE job stream, media + static hosting. Zero npm dependencies.
import './env.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ROOT, DATA_DIR, PROJECTS_DIR, EXPORTS_DIR, WEB_DIST, PORT, HOST, SKILL_DIR,
  findPython, findChrome, findFfmpeg, findFfprobe, systemProfile,
} from './config.js';
import { STYLES, getStyle } from './styles.js';
import { newId, nowIso, readJson, exists, rmrf, HttpError, readBody, EventHub, truncate } from './util.js';
import { projects, jobs, renders, db, settings, closeDb } from './db.js';
import {
  providerStatus, resolveProvider, discoverModels, cachedModels, recommendModels,
  selectModelForTask, setProviderCredentials, clearProviderCredentials, testProvider, PROVIDER_DEFS,
} from './providers.js';
import { styleArchetypes } from './generators/index.js';
import { normalizeScript } from './pipeline/script.js';
import { normalizeConfig, configSchema } from './pipeline/options.js';
import { analyzeScript } from './pipeline/analyze.js';
import { planStoryboard, validateStoryboard } from './pipeline/storyboard.js';
import { initRunner, createJob, cancelJob, getJobWithLogs, jobView, reconcileStaleJobs, STAGE_DEFS, jobArchivePaths } from './pipeline/runner.js';
import { buildZip } from './pipeline/export.js';

const hub = new EventHub();
initRunner(hub);
reconcileStaleJobs();

const VERSION = '1.0.0';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.zip': 'application/zip', '.map': 'application/json',
};

const baseHashOf = (project) => {
  try {
    const config = normalizeConfig(project.style, project.config);
    const script = normalizeScript({ title: project.name, text: project.script, styleId: project.style, config });
    return crypto.createHash('sha1').update([project.style, JSON.stringify(script)].join('\u0001')).digest('hex').slice(0, 20);
  } catch { return null; }
};

function mediaUrl(rel) { return rel ? `/media/${String(rel).replace(/\\/g, '/').replace(/^\/+/, '')}` : null; }

function serializeRender(r) {
  let report = r.verifyReport ?? null;
  if (!report && typeof r.verify_report === 'string') { try { report = JSON.parse(r.verify_report); } catch { report = null; } }
  return {
    id: r.id, projectId: r.project_id, jobId: r.job_id, videoUrl: mediaUrl(r.video_path), posterUrl: mediaUrl(r.poster_path),
    downloadUrl: mediaUrl(r.video_path), duration: r.duration, width: r.width, height: r.height, fps: r.fps, size: r.size,
    verified: !!(r.verified ?? r.verified === 1), verifyReport: report, createdAt: r.created_at,
  };
}

function storyboardViewFor(project) {
  const sb = project.storyboard && typeof project.storyboard === 'object' ? project.storyboard : {};
  let lines = [];
  let config = null, script = null;
  try {
    config = normalizeConfig(project.style, project.config);
    script = normalizeScript({ title: project.name, text: project.script, styleId: project.style, config });
    lines = script.lines.map((l) => l.text);
  } catch { /* leave empty */ }
  const g = styleArchetypes(project.style) || [];
  const scenes = Array.isArray(sb.scenes) ? sb.scenes.map((s, i) => ({ ...s, text: lines[i] || '', archetypeDoc: g.find((a) => a.id === s.archetype)?.description || '' })) : [];
  const baseHash = baseHashOf(project);
  return {
    analysis: sb.analysis || null, analysisMeta: sb.analysisMeta || null,
    scenes, scenesMeta: sb.scenesMeta || null,
    shots: Array.isArray(sb.shots) ? sb.shots : [], shotsAt: sb.shotsAt || null,
    baseHash, currentHash: baseHash, stale: !!(scenes.length && sb.baseHash && baseHash && sb.baseHash !== baseHash),
    lines, lineCount: lines.length, archetypes: g,
  };
}

function projectSummary(p) {
  const rs = renders.listByProject(p.id);
  return {
    id: p.id, name: p.name, style: p.style, status: p.status, duration: p.duration,
    videoUrl: mediaUrl(p.videoPath), posterUrl: mediaUrl(p.posterPath), aspect: p.config?.aspect || '9:16',
    resolution: p.config?.resolution || '1080p', quality: p.config?.quality || 'balanced', draft: !!p.config?.draft,
    lineCount: (p.script || '').split(/\n+/).filter((l) => l.trim()).length, renderCount: rs.length,
    createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
}

function projectFull(p) {
  const rs = renders.listByProject(p.id).map(serializeRender);
  const js = jobs.listByProject(p.id, 8).map(jobView);
  let config = p.config || {};
  let configError = null;
  try { config = normalizeConfig(p.style, p.config); } catch (e) { configError = e.message; }
  return {
    ...projectSummary(p), script: p.script, config, configError, storyboard: storyboardViewFor(p),
    renders: rs, jobs: js, zipUrl: p.zipPath ? mediaUrl(p.zipPath) : null,
    activeJob: js.find((j) => ['queued', 'running'].includes(j.status)) || null,
    lastJob: js[0] || null,
  };
}

// ---------- helpers ----------
async function removeDirWithRetry(dir) {
  for (let i = 0; i < 6; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* retry */ }
    if (!exists(dir)) return;
    await new Promise((r) => setTimeout(r, 350));
  }
}

function removeRenderFiles(r) {
  jobArchivePaths(r).forEach((f) => { try { fs.rmSync(f, { force: true }); } catch { /* ignore */ } });
  try { fs.rmSync(path.join(EXPORTS_DIR, 'thumbs', r.id), { recursive: true, force: true }); } catch { /* ignore */ }
}

function getProjectOr404(id) {
  const p = projects.get(id);
  if (!p) throw new HttpError(404, 'Project not found');
  return p;
}

function serveFile(req, res, file, { cache = 'no-store' } = {}) {
  let st;
  try { st = fs.statSync(file); } catch { return false; }
  if (!st.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const headers = {
    'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': cache,
    'Access-Control-Allow-Origin': '*',
  };
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m) {
      let start = m[1] === '' ? null : parseInt(m[1], 10);
      let end = m[2] === '' ? null : parseInt(m[2], 10);
      if (start === null && end !== null) { start = Math.max(0, st.size - end); end = st.size - 1; }
      if (start === null) start = 0;
      if (end === null || end >= st.size) end = st.size - 1;
      if (start > end || start >= st.size) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${st.size}` }); res.end(); return true;
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
      return true;
    }
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(file).pipe(res);
  return true;
}

function safeDataJoin(base, rel) {
  const clean = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('\0') || clean.split('/').includes('..')) return null;
  const full = path.resolve(base, clean);
  const r = path.relative(path.resolve(base), full);
  if (r.startsWith('..') || path.isAbsolute(r)) return null;
  return full;
}

// ---------- API handlers ----------
async function apiHealth() {
  const styleIds = STYLES.map((s) => s.id);
  return {
    ok: true, app: 'RenderFlow AI', version: VERSION, time: nowIso(), node: process.version,
    dirs: { root: ROOT, data: DATA_DIR, engine: SKILL_DIR, webDist: exists(path.join(WEB_DIST, 'index.html')) },
    tools: {
      python: { path: findPython(), ok: exists(findPython()) || findPython() === 'python' },
      chrome: findChrome(), ffmpeg: findFfmpeg(), ffprobe: findFfprobe(),
    },
    system: systemProfile(),
    styles: styleIds,
    examples: Object.fromEntries(styleIds.map((id) => [id, {
      video: exists(path.join(DATA_DIR, 'examples', `${id}.mp4`)) ? `/examples/${id}.mp4` : null,
      poster: exists(path.join(DATA_DIR, 'examples', `${id}.jpg`)) ? `/examples/${id}.jpg` : null,
    }])),
    exampleIndex: readJson(path.join(DATA_DIR, 'examples', 'index.json'), {}),
  };
}

async function apiStyles() {
  return {
    styles: STYLES.map((s) => {
      const exDir = path.join(DATA_DIR, 'examples');
      const video = exists(path.join(exDir, `${s.id}.mp4`)) ? `/examples/${s.id}.mp4` : null;
      const poster = exists(path.join(exDir, `${s.id}.jpg`)) ? `/examples/${s.id}.jpg` : null;
      // metadata from index.json goes first so the served URLs (video/poster) can never be shadowed by relative names
      return { ...s, archetypes: styleArchetypes(s.id) || [], preview: video ? { ...(readJson(path.join(exDir, 'index.json'), {})?.[s.id] || {}), video, poster } : null };
    }),
    voices: (await import('./styles.js')).VOICES,
    stageDefs: STAGE_DEFS.map((s) => ({ id: s.id, label: s.label })),
  };
}

async function apiRouting() {
  const out = {};
  for (const task of ['analyze', 'storyboard', 'codegen', 'repair']) {
    try {
      const s = await selectModelForTask(task, { provider: 'auto', model: 'auto' });
      out[task] = { engine: s.engine, provider: s.provider, model: s.model, maxTokens: s.maxTokens, temperature: s.temperature };
    } catch (e) { out[task] = { engine: 'local', provider: 'local', model: 'local-planner', error: e.message }; }
  }
  return { tasks: out, allowPaidModels: !!settings.get('allowPaidModels', false) };
}

async function apiProviderModels(id, url) {
  if (!PROVIDER_DEFS[id]) throw new HttpError(404, `Unknown provider: ${id}`);
  const refresh = url.searchParams.get('refresh') === '1';
  const allowPaid = !!settings.get('allowPaidModels', false);
  const shape = (res, extra = {}) => {
    const rec = {};
    for (const task of ['analyze', 'storyboard', 'codegen', 'repair']) rec[task] = recommendModels(res.models, task, { allowPaid, limit: 6 });
    let available = res.models;
    if (!allowPaid) available = res.models.filter((m) => !m.paid);
    // Trim payload: full list capped at 400 models
    return {
      provider: id, ok: true, error: null, stale: false, count: res.count, fetchedAt: res.fetchedAt, cached: !!res.cached,
      allowPaidModels: allowPaid, models: available.slice(0, 400), truncated: available.length > 400, recommendations: rec, ...extra,
    };
  };
  try {
    return shape(await discoverModels(id, { refresh }));
  } catch (e) {
    const error = e?.message || String(e);
    // Discovery failures (provider down, rate limit, bad key) are reported as honest data, not a broken HTTP call:
    // browsers log 5xx responses as console errors, and the UI needs the error text to show it. A previous real
    // model list is still usable, so return it flagged as stale with the live error attached.
    const stale = cachedModels(id);
    if (stale) return shape(stale, { stale: true, cached: true, error });
    return {
      provider: id, ok: false, error, stale: false, count: 0, fetchedAt: null, cached: false,
      allowPaidModels: allowPaid, models: [], truncated: false, recommendations: {},
    };
  }
}

// ---------- server ----------
async function handleApi(req, res, url) {
  const method = req.method || 'GET';
  const p = url.pathname;
  const seg = p.split('/').filter(Boolean); // ['api', ...]
  const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? await readBody(req, 3 * 1024 * 1024) : {};

  // --- health / meta ---
  if (p === '/api/health' && method === 'GET') return res.json(await apiHealth());
  if (p === '/api/styles' && method === 'GET') return res.json(await apiStyles());
  if (p === '/api/config/schema' && method === 'GET') return res.json({ schema: configSchema(), stageDefs: STAGE_DEFS.map((s) => ({ id: s.id, label: s.label })) });

  // --- providers ---
  if (p === '/api/providers' && method === 'GET') {
    const routing = await apiRouting();
    return res.json({ providers: providerStatus(), routing: routing.tasks, allowPaidModels: routing.allowPaidModels });
  }
  if (seg[1] === 'providers' && seg[2]) {
    const id = seg[2];
    if (!PROVIDER_DEFS[id]) throw new HttpError(404, `Unknown provider: ${id}`);
    if (seg.length === 3 && method === 'GET') {
      const st = providerStatus().find((x) => x.id === id);
      const cache = cachedModels(id);
      return res.json({ provider: st, models: cache?.models || [], fetchedAt: cache?.fetchedAt || null });
    }
    if (seg[3] === 'credentials' && method === 'POST') {
      const st = setProviderCredentials(id, { apiKey: body.apiKey, baseURL: body.baseURL });
      return res.json({ provider: st });
    }
    if (seg[3] === 'credentials' && method === 'DELETE') {
      const st = clearProviderCredentials(id);
      return res.json({ provider: st });
    }
    if (seg[3] === 'test' && method === 'POST') {
      const r = await testProvider(id);
      return res.json({ result: r, provider: providerStatus().find((x) => x.id === id) });
    }
    if (seg[3] === 'models' && method === 'GET') return res.json(await apiProviderModels(id, url));
  }
  if (p === '/api/routing' && method === 'GET') return res.json(await apiRouting());

  // --- settings ---
  if (p === '/api/settings' && method === 'GET') return res.json({ settings: { allowPaidModels: !!settings.get('allowPaidModels', false) } });
  if (p === '/api/settings' && method === 'PUT') {
    if (typeof body.allowPaidModels === 'boolean') settings.set('allowPaidModels', body.allowPaidModels);
    return res.json({ settings: { allowPaidModels: !!settings.get('allowPaidModels', false) } });
  }

  // --- projects ---
  if (p === '/api/projects' && method === 'GET') {
    return res.json({ projects: projects.list().map(projectSummary) });
  }
  if (p === '/api/projects' && method === 'POST') {
    const style = getStyle(body.style);
    if (!style) throw new HttpError(400, 'Choose a valid style for the project');
    const name = String(body.name || '').trim().slice(0, 80) || 'Untitled project';
    const id = 'prj_' + crypto.randomBytes(5).toString('hex');
    const config = normalizeConfig(style.id, body.config || {});
    const created = projects.create({ id, name, style: style.id, script: String(body.script ?? ''), config });
    return res.json({ project: projectFull(created) }, 201);
  }
  if (seg[1] === 'projects' && seg[2]) {
    const id = seg[2];
    const project = getProjectOr404(id);

    if (seg.length === 3 && method === 'GET') return res.json({ project: projectFull(project) });
    if (seg.length === 3 && method === 'PUT') {
      const patch = {};
      let nextStyle = project.style;
      if (body.style !== undefined) {
        const st = getStyle(body.style);
        if (!st) throw new HttpError(400, 'Unknown style');
        nextStyle = st.id; patch.style = st.id;
      }
      if (body.name !== undefined) patch.name = String(body.name || '').trim().slice(0, 80) || project.name;
      if (body.script !== undefined) patch.script = String(body.script ?? '');
      if (body.config !== undefined || nextStyle !== project.style) {
        patch.config = normalizeConfig(nextStyle, body.config !== undefined ? body.config : project.config);
      }
      const styleChanged = nextStyle !== project.style;
      if (styleChanged) patch.storyboard = null;
      else if (patch.name !== undefined || patch.script !== undefined || patch.config !== undefined) {
        // keep the saved storyboard; GET reports if it is stale relative to the edited script
      }
      const updated = projects.update(id, patch);
      return res.json({ project: projectFull(updated) });
    }
    if (seg.length === 3 && method === 'DELETE') {
      const active = jobs.active().filter((j) => j.projectId === id);
      for (const j of active) { try { cancelJob(j.id); } catch { /* ignore */ } }
      if (active.length) await new Promise((r) => setTimeout(r, 900));
      for (const r of renders.listByProject(id)) removeRenderFiles(r);
      if (project.zipPath) { try { fs.rmSync(path.join(DATA_DIR, project.zipPath), { force: true }); } catch { /* ignore */ } }
      const jobIds = jobs.listByProject(id, 500).map((j) => j.id);
      try { for (const jid of jobIds) db.prepare('DELETE FROM job_logs WHERE job_id = ?').run(jid); } catch { /* ignore */ }
      renders.removeByProject(id);
      projects.remove(id);
      await removeDirWithRetry(path.join(PROJECTS_DIR, id));
      return res.json({ deleted: id });
    }

    if (seg[3] === 'analyze' && method === 'POST') {
      const config = normalizeConfig(project.style, project.config);
      const script = normalizeScript({ title: project.name, text: project.script, styleId: project.style, config });
      const lines = script.lines.map((l) => l.text);
      const a = await analyzeScript({ title: project.name, lines, styleId: project.style, script, provider: body.provider || 'auto', model: body.model || 'auto' });
      const sb = { ...(project.storyboard || {}) };
      sb.analysis = a.analysis;
      sb.analysisMeta = { ai: a.ai, engine: a.engine, provider: a.provider, model: a.model, latencyMs: a.latencyMs || 0, error: a.error || null, at: nowIso() };
      const updated = projects.update(id, { storyboard: sb });
      return res.json({ analysis: a.analysis, meta: sb.analysisMeta, warnings: a.ai ? [] : [`AI analysis unavailable (${a.error || 'no provider'}); deterministic local analysis used.`], project: projectFull(updated) });
    }

    if (seg[3] === 'plan' && method === 'POST') {
      const config = normalizeConfig(project.style, project.config);
      const script = normalizeScript({ title: project.name, text: project.script, styleId: project.style, config });
      const lines = script.lines.map((l) => l.text);
      const sb = { ...(project.storyboard || {}) };
      let plan;
      if (body.mode === 'fallback') {
        const { fallbackPlan } = await import('./generators/index.js');
        plan = { scenes: validateStoryboard(project.style, fallbackPlan(project.style, lines.map((text) => ({ text })), {}), lines), source: 'local', provider: 'local', model: 'local-planner', stats: { lines: lines.length } };
      } else {
        plan = await planStoryboard({ styleId: project.style, script, analysis: sb.analysis, provider: body.provider || 'auto', model: body.model || 'auto' });
      }
      sb.scenes = plan.scenes;
      sb.baseHash = baseHashOf(project);
      sb.scenesMeta = { source: plan.source, provider: plan.provider, model: plan.model, latencyMs: plan.latencyMs || 0, error: plan.error || null, stats: plan.stats, at: nowIso() };
      const updated = projects.update(id, { storyboard: sb });
      return res.json({ storyboard: storyboardViewFor(updated), project: projectFull(updated), warnings: plan.source === 'ai' ? [] : [`AI storyboard unavailable (${plan.error || 'no provider'}); deterministic local plan used.`] });
    }

    if (seg[3] === 'storyboard' && method === 'PUT') {
      const config = normalizeConfig(project.style, project.config);
      const script = normalizeScript({ title: project.name, text: project.script, styleId: project.style, config });
      const lines = script.lines.map((l) => l.text);
      if (!Array.isArray(body.scenes)) throw new HttpError(400, 'scenes[] is required');
      const scenes = validateStoryboard(project.style, body.scenes, lines);
      const sb = { ...(project.storyboard || {}) };
      sb.scenes = scenes; sb.baseHash = baseHashOf(project);
      sb.scenesMeta = { ...(sb.scenesMeta || {}), source: 'manual', provider: 'studio-edit', model: 'manual edit', at: nowIso() };
      const updated = projects.update(id, { storyboard: sb });
      return res.json({ storyboard: storyboardViewFor(updated), project: projectFull(updated) });
    }

    if (seg[3] === 'generate' && method === 'POST') {
      let current = project;
      if (body.config !== undefined) {
        const cfg = normalizeConfig(current.style, body.config);
        current = projects.update(id, { config: cfg });
      }
      const kind = ['generate', 'regenerate', 'rerender'].includes(body.kind) ? body.kind : 'generate';
      const options = {
        provider: body.provider || current.config?.provider || 'auto', model: body.model || 'auto',
        resume: kind === 'rerender' ? true : !!body.resume, freshPlan: kind === 'regenerate',
      };
      if (kind === 'regenerate' && body.config !== undefined) { /* config saved above */ }
      const job = createJob({ project: current, kind, options });
      return res.json({ job, project: projectFull(projects.get(id)) }, 202);
    }

    if (seg[3] === 'duplicate' && method === 'POST') {
      const nid = 'prj_' + crypto.randomBytes(5).toString('hex');
      const name = String(body.name || `${project.name} (copy)`).slice(0, 80);
      const created = projects.create({ id: nid, name, style: project.style, script: project.script, config: project.config });
      if (project.storyboard) {
        const sb = { ...project.storyboard };
        projects.update(nid, { storyboard: sb });
      }
      return res.json({ project: projectFull(projects.get(nid)) }, 201);
    }

    if (seg[3] === 'renders' && method === 'GET') {
      return res.json({ renders: renders.listByProject(id).map(serializeRender) });
    }

    if (seg[3] === 'export.zip' && method === 'GET') {
      const { buffer, name } = buildZip(project, { dataDir: DATA_DIR });
      fs.mkdirSync(EXPORTS_DIR, { recursive: true });
      const rel = `exports/${id}-source.zip`;
      try { fs.writeFileSync(path.join(DATA_DIR, rel), buffer); projects.update(id, { zipPath: rel }); } catch { /* still return the bundle */ }
      res.writeHead(200, {
        'Content-Type': 'application/zip', 'Content-Length': buffer.length, 'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="${name}"`,
      });
      res.end(buffer);
      return;
    }
  }

  // --- jobs ---
  if (p === '/api/jobs' && method === 'GET') {
    const pid = url.searchParams.get('projectId');
    const list = pid ? jobs.listByProject(pid, 30) : jobs.list(40);
    return res.json({ jobs: list.map(jobView) });
  }
  if (seg[1] === 'jobs' && seg[2]) {
    const jid = seg[2];
    if (seg[3] === 'stream' && method === 'GET') {
      const j = jobs.get(jid);
      if (!j) throw new HttpError(404, 'Job not found');
      hub.subscribe('job:' + jid, res);
      const full = getJobWithLogs(jid);
      res.write(`event: job\ndata: ${JSON.stringify(jobView(full))}\n\n`);
      res.write(`event: logs\ndata: ${JSON.stringify(full.logs)}\n\n`);
      return;
    }
    if (seg.length === 3 && method === 'GET') {
      const after = Number(url.searchParams.get('afterLog') || 0) || 0;
      const full = getJobWithLogs(jid, after);
      if (!full) throw new HttpError(404, 'Job not found');
      return res.json({ job: full });
    }
    if (seg[3] === 'cancel' && method === 'POST') {
      const j = cancelJob(jid);
      return res.json({ job: j });
    }
    if (seg[3] === 'retry' && method === 'POST') {
      const old = jobs.get(jid);
      if (!old) throw new HttpError(404, 'Job not found');
      if (['queued', 'running'].includes(old.status)) throw new HttpError(409, 'Job is still active');
      if (!['failed', 'cancelled'].includes(old.status)) throw new HttpError(409, `Job is ${old.status}; only failed or cancelled jobs can be retried`);
      const project2 = getProjectOr404(old.projectId);
      const job = createJob({ project: project2, kind: 'generate', options: { resume: true, provider: old.options?.provider || 'auto', model: old.options?.model || 'auto' } });
      return res.json({ job, retriedFrom: jid }, 202);
    }
  }

  // --- renders ---
  if (seg[1] === 'renders' && seg[2] && seg.length === 3 && method === 'DELETE') {
    const r = renders.get(seg[2]);
    if (!r) throw new HttpError(404, 'Render version not found');
    removeRenderFiles(r);
    db.prepare('DELETE FROM renders WHERE id = ?').run(r.id);
    const proj = projects.get(r.project_id);
    if (proj && proj.videoPath === r.video_path) {
      const rest = renders.listByProject(proj.id);
      const next = rest[0] || null;
      projects.update(proj.id, {
        videoPath: next?.video_path || null, posterPath: next?.poster_path || null, duration: next?.duration ?? null,
        status: next ? 'ready' : 'draft', zipPath: proj.zipPath || null,
      });
    }
    return res.json({ deleted: r.id });
  }

  throw new HttpError(404, `Unknown API route: ${method} ${p}`);
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  let url;
  try { url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`); }
  catch { res.writeHead(400); res.end('Bad request'); return; }
  // wrap res.json
  res.json = (data, status = 200) => {
    if (res.headersSent) return;
    const body = JSON.stringify(data);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  };
  try {
    if (url.pathname.startsWith('/api/')) { await handleApi(req, res, url); return; }

    if (req.method === 'GET' || req.method === 'HEAD') {
      const rel = decodeURIComponent(url.pathname);
      // archived renders + source zips from DATA_DIR
      if (rel.startsWith('/media/')) {
        const file = safeDataJoin(DATA_DIR, rel.slice('/media/'.length));
        if (file && serveFile(req, res, file)) return;
        res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return;
      }
      // generated style example previews
      if (rel.startsWith('/examples/')) {
        const file = safeDataJoin(path.join(DATA_DIR, 'examples'), rel.slice('/examples/'.length));
        if (file && serveFile(req, res, file, { cache: 'public, max-age=300' })) return;
        res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return;
      }
      // built web app
      const distIndex = path.join(WEB_DIST, 'index.html');
      if (exists(distIndex)) {
        const clean = rel === '/' ? 'index.html' : rel.replace(/^\/+/, '');
        const file = safeDataJoin(WEB_DIST, clean);
        if (file && exists(file) && fs.statSync(file).isFile()) {
          const hashed = clean.startsWith('assets/');
          serveFile(req, res, file, { cache: hashed ? 'public, max-age=31536000, immutable' : 'no-cache' });
          return;
        }
        // SPA fallback for client-side routes
        if (req.headers.accept?.includes('text/html') || !path.extname(clean)) { serveFile(req, res, distIndex, { cache: 'no-cache' }); return; }
      }
      if (rel === '/' || rel === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(`<!doctype html><html><head><meta charset="utf-8"><title>RenderFlow AI</title></head><body style="font-family:system-ui;background:#08090c;color:#e8eaf0;padding:48px"><h1>RenderFlow AI server is running</h1><p>The web app has not been built yet. Run <code>npm run build</code>, then reload this page. For development run <code>npm run dev</code>.</p><p>API: <a style="color:#7dd3fc" href="/api/health">/api/health</a> · <a style="color:#7dd3fc" href="/api/styles">/api/styles</a></p></body></html>`);
        return;
      }
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
  } catch (e) {
    const status = e?.status || 500;
    const message = e?.message || 'Unexpected server error';
    if (!res.headersSent) res.json({ error: message, ...(e?.extra || {}) }, status);
    else { try { res.end(); } catch { /* ignore */ } }
    if (status >= 500) console.error(`[api] ${req.method} ${url.pathname} → ${status}:`, e?.stack || e);
  } finally {
    if (url.pathname.startsWith('/api/') && !res.writableEnded) { /* long-lived streams (SSE) stay open */ }
    const ms = Date.now() - started;
    if (process.env.RENDERFLOW_DEBUG && ms > 500) console.log(`[api] ${req.method} ${url.pathname} ${res.statusCode} ${ms}ms`);
  }
});

server.keepAliveTimeout = 75_000;
server.requestTimeout = 0; // long SSE streams / uploads are fine
server.headersTimeout = 80_000;

server.listen(PORT, HOST, () => {
  const sys = systemProfile();
  console.log(`\n  RenderFlow AI v${VERSION}`);
  console.log(`  → http://${HOST}:${PORT}  (web dist: ${exists(path.join(WEB_DIST, 'index.html')) ? 'built' : 'not built yet'})`);
  console.log(`  engine: ${SKILL_DIR}`);
  console.log(`  data:   ${DATA_DIR}`);
  console.log(`  system: ${sys.cores} threads · ${sys.totalMemMB} MB RAM · ${sys.platform}/${sys.arch} · node ${process.version}`);
  if (!exists(path.join(WEB_DIST, 'index.html'))) console.log('  hint: run "npm run build" for the production UI, or "npm run dev" for Vite + API.');
  console.log('');
});

function shutdown() {
  try { server.close(); } catch { /* ignore */ }
  closeDb();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
