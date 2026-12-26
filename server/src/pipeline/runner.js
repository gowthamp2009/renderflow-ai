// RenderFlow job runner: one render at a time, real stages, SSE progress/logs, cancellation, checkpoint resume.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { jobs, projects, renders } from '../db.js';
import { DATA_DIR, EXPORTS_DIR, findFfmpeg } from '../config.js';
import { projectDir, readJson, writeJson, exists, nowIso, truncate, newId } from '../util.js';
import { getStyle } from '../styles.js';
import { GENERATORS, generateShotsJs, fallbackPlan } from '../generators/index.js';
import { normalizeScript } from './script.js';
import { analyzeScript } from './analyze.js';
import { planStoryboard, validateStoryboard } from './storyboard.js';
import { scaffoldProject } from './scaffold.js';
import { runAI } from './ai.js';
import { normalizeConfig } from './options.js';
import { buildTiming, runCapture, runMix, postProcess, targetSize, verifyVideo, parseShotTimings, extractShotThumbs } from './media.js';
import { runProcess, CancelledError } from './proc.js';

export const STAGE_DEFS = [
  { id: 'prepare', label: 'Prepare & normalize script', weight: 3 },
  { id: 'analyze', label: 'AI script analysis', weight: 6 },
  { id: 'storyboard', label: 'Storyboard & scene planning', weight: 8 },
  { id: 'voice', label: 'Voice-over & word timing', weight: 14 },
  { id: 'codegen', label: 'Scene code generation', weight: 7 },
  { id: 'validate', label: 'Code validation & repair', weight: 7 },
  { id: 'audio', label: 'Sound cues & audio mix', weight: 7 },
  { id: 'render', label: 'Frame rendering', weight: 36 },
  { id: 'post', label: 'Compose aspect & resolution', weight: 4 },
  { id: 'verify', label: 'Quality verification', weight: 8 },
];

let hub = null;
export function initRunner(eventHub) { hub = eventHub; }

const hash = (...parts) => crypto.createHash('sha1').update(parts.join('\u0001')).digest('hex').slice(0, 20);
const reg = new Map();          // jobId -> { child, cancelReq }
const queue = [];
let currentId = null;

function freshStages() { return STAGE_DEFS.map((s) => ({ ...s, status: 'pending', progress: 0, detail: '' })); }
function calcProgress(stages) {
  let p = 0;
  for (const s of stages) {
    const w = s.weight || 0;
    if (s.status === 'done' || s.status === 'skipped') p += w;
    else if (s.status === 'running') p += w * (0.04 + 0.96 * Math.min(1, Math.max(0, s.progress || 0)));
  }
  return +Math.min(100, p).toFixed(1);
}

export function jobView(job) {
  if (!job) return null;
  const stages = Array.isArray(job.stages) && job.stages.length ? job.stages : freshStages();
  const progress = job.status === 'done' ? 100 : calcProgress(stages);
  let etaSec = null;
  if (job.status === 'running' && progress > 1) {
    const started = stages.find((s) => s.startedAt)?.startedAt || job.createdAt;
    const elapsed = Math.max(0.5, (Date.now() - Date.parse(started)) / 1000);
    etaSec = Math.max(0, Math.round(elapsed * (100 - progress) / progress));
  }
  return { ...job, stages, progress, etaSec };
}

function emitJob(jobId) {
  const job = jobs.get(jobId); if (!job) return null;
  const v = jobView(job);
  hub?.publish('job:' + jobId, 'job', v);
  hub?.publish('jobs', 'job', { id: v.id, projectId: v.projectId, kind: v.kind, status: v.status, stage: v.stage, progress: v.progress, etaSec: v.etaSec, error: v.error });
  return v;
}

export function getJobWithLogs(id, afterId = 0) {
  const job = jobs.get(id); if (!job) return null;
  const logs = afterId ? jobs.logs(id, afterId, 4000) : jobs.logsAll(id);
  return { ...jobView(job), logs };
}

// ---------- job control ----------
export function createJob({ project, kind = 'generate', options = {} }) {
  if (!project) throw Object.assign(new Error('Project not found'), { status: 404 });
  const busy = jobs.active().find((j) => j.projectId === project.id);
  if (busy) throw Object.assign(new Error('A render job is already active for this project. Wait for it to finish or cancel it first.'), { status: 409, extra: { jobId: busy.id } });
  const id = 'job_' + crypto.randomBytes(6).toString('hex');
  const job = jobs.create({ id, projectId: project.id, kind, options, stages: freshStages() });
  queue.push(id);
  emitJob(id);
  setImmediate(pump);
  return jobView(job);
}

function killTree(child) {
  if (!child || !child.pid) return;
  try { child.kill(); } catch { /* ignore */ }
  if (process.platform === 'win32') {
    try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* ignore */ }
  }
}

export function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) throw Object.assign(new Error('Job not found'), { status: 404 });
  if (!['queued', 'running'].includes(job.status)) return jobView(job);
  jobs.update(id, { cancelRequested: 1 });
  if (job.status === 'queued') {
    const i = queue.indexOf(id); if (i >= 0) queue.splice(i, 1);
    jobs.update(id, { status: 'cancelled', error: 'Cancelled before start', finishedAt: nowIso(), stage: 'cancelled' });
    emitJob(id);
    return jobView(jobs.get(id));
  }
  const ctl = reg.get(id);
  if (ctl) { ctl.cancelReq = true; killTree(ctl.child); }
  return jobView(jobs.get(id));
}

/** Recover jobs left queued/running by a previous server process (their in-memory queue is gone). */
export function reconcileStaleJobs() {
  for (const j of jobs.active()) {
    if (reg.has(j.id) || currentId === j.id) continue;
    const stages = (j.stages || []).map((s) => (s.status === 'running' ? { ...s, status: 'pending', progress: 0, detail: 'interrupted by server restart — will be reused/resumed on retry' } : s));
    jobs.update(j.id, { status: 'cancelled', stage: 'interrupted', error: 'Server restarted while this job was active. Finished stages are checkpointed — retry to resume.', finishedAt: nowIso(), stages });
    const p = projects.get(j.projectId);
    if (p && p.status === 'rendering') projects.update(p.id, { status: p.videoPath ? 'ready' : 'draft' });
    try { emitJob(j.id); } catch { /* ignore */ }
  }
}

function pump() {
  if (currentId) return;
  const next = queue.shift(); if (!next) return;
  currentId = next;
  runJob(next).catch((e) => { console.error('[runner] unexpected', e); }).finally(() => {
    currentId = null;
    try { emitJob(next); } catch { /* ignore */ }
    setImmediate(pump);
  });
}

const IMPORTS_DOC = {
  'inside-out': 'three, ./core/lib.js, ./core/timing.js, ./core/kit.js',
  'stick-story': 'three, ./core/lib.js, ./core/timing.js, ./core/kit.js',
  'paper-atlas': 'three, ./core/lib.js, ./core/timing.js, ./core/kit.js',
  'night-file': 'three, ./core/lib.js, ./core/timing.js, ./core/engine.js, ./core/human.js, ./core/sets3d.js, ./core/kit.js',
  'deep-dive': 'three, ./core/lib.js, ./core/timing.js, ./core/engine.js, ./core/human.js, ./core/sets.js, ./core/look2d.js',
  'tall-tale': 'three, ./core/lib.js, ./core/timing.js, ./core/engine.js, ./core/world.js, ./core/props.js, ./core/toon.js',
};

/** Path (relative to DATA_DIR) of an archived render file. */
export function archiveRel(renderId, ext) { return `exports/${renderId}.${ext}`; }

/** Absolute archive file paths (video + poster) for a render DB row. */
export function jobArchivePaths(r) {
  const out = [];
  if (r?.video_path) out.push(path.join(DATA_DIR, r.video_path));
  if (r?.poster_path) out.push(path.join(DATA_DIR, r.poster_path));
  return out;
}

// ---------- the job ----------
async function runJob(jobId) {
  const job0 = jobs.get(jobId);
  const project = projects.get(job0.projectId);
  const ctl = { cancelReq: false, child: null, killChild() { this.cancelReq = true; killTree(this.child); } };
  reg.set(jobId, ctl);
  const onChild = (child) => { ctl.child = child; if (ctl.cancelReq) killTree(child); };
  const shouldCancel = () => { if (ctl.cancelReq) return true; const j = jobs.get(jobId); return !!(j?.cancelRequested); };

  const stages = freshStages();
  const stage = (id) => stages.find((s) => s.id === id);
  let currentStage = 'prepare';
  const flush = (extra = {}) => { jobs.update(jobId, { stages, progress: calcProgress(stages), stage: currentStage, ...extra }); emitJob(jobId); };
  const log = (level, line) => {
    const clean = String(line).slice(0, 4000);
    jobs.addLog(jobId, level, clean);
    if (hub) hub.publish('job:' + jobId, 'log', { ts: nowIso(), level, line: clean });
  };
  const begin = (id, detail = '') => {
    if (shouldCancel()) throw new CancelledError();
    currentStage = id; const s = stage(id); s.status = 'running'; s.progress = 0; s.startedAt = nowIso(); s.detail = detail; flush();
  };
  const done = (id, detail = '') => { const s = stage(id); s.status = 'done'; s.progress = 1; s.endedAt = nowIso(); if (detail !== undefined && detail !== '') s.detail = detail; flush(); };
  const skip = (id, detail = '') => { const s = stage(id); s.status = 'skipped'; s.progress = 1; s.startedAt = nowIso(); s.endedAt = nowIso(); s.detail = detail; flush(); };
  const setP = (id, p, detail) => { const s = stage(id); s.progress = Math.max(0, Math.min(1, p)); if (detail !== undefined) s.detail = detail; flush(); };

  jobs.update(jobId, { status: 'running', stage: 'prepare', stages, progress: 0, error: null, cancelRequested: 0 });
  if (project) projects.update(project.id, { status: 'rendering' });
  emitJob(jobId);

  const kind = job0.kind || 'generate';
  const resume = !!job0.options?.resume || kind === 'rerender';
  const warnings = [];

  try {
    if (!project) throw new Error('Project no longer exists');
    const styleId = project.style;
    const style = getStyle(styleId);
    if (!style) throw new Error(`Unknown style "${styleId}"`);
    const gen = GENERATORS[styleId];
    if (!gen) throw new Error(`No shot compiler for style ${styleId}`);
    const config = normalizeConfig(styleId, project.config);
    const dir = projectDir(project.id);
    const cpFile = path.join(dir, 'checkpoint.json');
    let cp = readJson(cpFile, {}) || {};
    const saveCp = () => { try { writeJson(cpFile, { ...cp, savedAt: nowIso(), styleId }); } catch { /* ignore */ } };

    let script = null, timing = null, scenes = null, shotsJs = null, shotKey = null, audioHash = null, baseHash = null;
    let sb = project.storyboard && typeof project.storyboard === 'object' ? { ...project.storyboard } : {};
    let repaired = false, usedFallbackPlan = false;

    // ---------- prepare ----------
    begin('prepare');
    scaffoldProject(project.id, styleId);
    script = normalizeScript({ title: project.name, text: project.script, styleId, config });
    writeJson(path.join(dir, 'script.json'), script);
    baseHash = hash(styleId, JSON.stringify(script));
    audioHash = hash(JSON.stringify(script), config.audio.music, config.audio.sfx, config.subtitles);
    if (kind === 'rerender') {
      const needed = ['src/shots.js', 'data/lines.json', 'data/words.json', 'data/mix.wav', 'data/cues.json'];
      const missing = needed.filter((f) => !exists(path.join(dir, f)));
      if (missing.length) throw new Error(`Nothing to re-render yet (missing: ${missing.join(', ')}). Run Generate first.`);
      if (cp.baseHash && cp.baseHash !== baseHash) throw new Error('The script or voice settings changed since the last generate. Run Generate again before re-rendering with new export settings.');
    }
    done('prepare', `${script.lines.length} lines · ${script.lines.reduce((a, l) => a + l.text.split(/\s+/).filter(Boolean).length, 0)} words · ${style.name}`);
    log('info', `RenderFlow job ${jobId} (${kind}${resume ? ', resume' : ''}) · project "${project.name}" · style ${style.name}`);
    log('info', `Script: ${script.lines.length} narration lines · voice ${script.voice} (${config.audio.voice ? 'on' : 'off'}) · music ${script.music} · ${config.aspect} ${config.resolution} @ ${config.fps} fps · quality ${config.quality}.`);

    // ---------- analyze ----------
    const canReuseAnalysis = resume && cp.baseHash === baseHash && cp.analysisDone && sb.analysis;
    if (canReuseAnalysis) {
      skip('analyze', 'reused saved analysis');
      log('info', '[analyze] reused saved analysis from checkpoint.');
    } else {
      begin('analyze', 'AI script analysis');
      const a = await analyzeScript({ title: project.name, lines: script.lines.map((l) => l.text), styleId, script, provider: job0.options?.provider || 'auto', model: job0.options?.model || 'auto' });
      sb.analysis = a.analysis;
      sb.analysisMeta = { ai: a.ai, engine: a.engine, provider: a.provider, model: a.model, latencyMs: a.latencyMs || 0, error: a.error || null, at: nowIso() };
      projects.update(project.id, { storyboard: sb });
      if (a.ai) {
        log('info', `[analyze] ${a.provider}/${a.model} → topic "${a.analysis.topic}", tone ${a.analysis.tone} (${a.latencyMs} ms)`);
        done('analyze', `AI · ${a.model}`);
      } else {
        warnings.push(`AI analysis unavailable (${a.error || 'no provider'}); used the deterministic local analyst.`);
        log('warn', `[analyze] AI unavailable: ${a.error || 'no provider'} — deterministic local analysis used.`);
        done('analyze', 'local analyst fallback');
      }
      cp.baseHash = baseHash; cp.analysisDone = true; saveCp();
    }

    // ---------- storyboard ----------
    const lineTexts = script.lines.map((l) => l.text);
    const reuseScenes = resume && kind !== 'regenerate' && cp.baseHash === baseHash && cp.storyboardDone && Array.isArray(sb.scenes) && sb.scenes.length === script.lines.length;
    if (reuseScenes) {
      scenes = validateStoryboard(styleId, sb.scenes, lineTexts);
      skip('storyboard', 'reused saved storyboard');
      log('info', '[storyboard] reused saved storyboard.');
    } else {
      begin('storyboard', 'AI storyboard plan');
      const saved = kind !== 'regenerate' && Array.isArray(sb.scenes) && sb.scenes.length === script.lines.length && sb.baseHash === baseHash
        ? validateStoryboard(styleId, sb.scenes, lineTexts) : null;
      let plan;
      if (saved) {
        plan = { scenes: saved, source: sb.scenesMeta?.source || 'manual', provider: sb.scenesMeta?.provider || 'local', model: sb.scenesMeta?.model || 'manual', stats: sb.scenesMeta?.stats, edited: true };
      } else {
        plan = await planStoryboard({ styleId, script, analysis: sb.analysis, provider: job0.options?.provider || 'auto', model: job0.options?.model || 'auto' });
      }
      scenes = plan.scenes;
      sb.scenes = scenes; sb.baseHash = baseHash;
      sb.scenesMeta = { source: plan.edited ? 'manual' : plan.source, provider: plan.provider, model: plan.model, latencyMs: plan.latencyMs || 0, error: plan.error || null, stats: plan.stats, at: nowIso() };
      projects.update(project.id, { storyboard: sb });
      if (plan.edited) {
        log('info', `[storyboard] using the saved studio storyboard (${scenes.length} shots).`);
        done('storyboard', 'saved studio storyboard');
      } else if (plan.source === 'ai') {
        log('info', `[storyboard] ${plan.provider}/${plan.model} planned ${scenes.length} shots (${plan.stats?.archetypesUsed?.length || 0} archetypes) in ${plan.latencyMs} ms`);
        done('storyboard', `AI · ${plan.model}`);
      } else {
        warnings.push(`AI storyboard unavailable (${plan.error || 'no provider'}); deterministic local plan used.`);
        log('warn', `[storyboard] AI unavailable: ${plan.error || 'no provider'} — deterministic local plan used.`);
        done('storyboard', 'local plan fallback');
      }
      cp.storyboardDone = true; cp.baseHash = baseHash; cp.shotKey = null; cp.validated = null; saveCp();
    }
    log('info', 'Shots: ' + scenes.map((s, i) => `#${i + 1} ${s.archetype}`).join(' · '));

    // ---------- voice / timing ----------
    const needNarration = config.audio.voice;
    const timingOk = cp.audioHash === audioHash && cp.timingDone
      && exists(path.join(dir, 'data', 'lines.json')) && exists(path.join(dir, 'data', 'words.json'))
      && (!needNarration || exists(path.join(dir, 'data', 'narration.wav')));
    if (resume && timingOk) {
      timing = readJson(path.join(dir, 'data', 'lines.json'));
      skip('voice', `reused timing · ${Number(timing?.duration || 0).toFixed(2)} s`);
      log('info', `[voice] reused timing from checkpoint (${Number(timing?.duration || 0).toFixed(2)} s).`);
      if (cp.voiceUsed === false && needNarration) warnings.push('Voice-over had failed in the earlier run; this resumed render uses captions-only timing.');
    } else {
      begin('voice', config.audio.voice ? 'Kokoro TTS → Whisper word alignment' : 'captions-only estimate');
      const t = await buildTiming({ dir, voiceEnabled: config.audio.voice, log, onChild, shouldCancel, quality: config.quality });
      timing = { duration: t.duration, voiceUsed: t.voiceUsed, estimated: t.estimated };
      cp.audioHash = audioHash; cp.timingDone = true; cp.voiceUsed = t.voiceUsed;
      if (t.warning) warnings.push(t.warning);
      const label = t.voiceUsed ? `voice + word timings · ${t.duration.toFixed(2)} s · ${t.wordCount} words` : `captions-only timing · ${t.duration.toFixed(2)} s${t.estimated ? ' (estimated)' : ''}`;
      log('info', `[voice] ${label}`);
      saveCp();
      done('voice', label);
    }

    // ---------- codegen ----------
    const freshShots = generateShotsJs(styleId, { title: script.title, scenes, options: { intensity: config.intensity } });
    const freshKey = hash(freshShots, audioHash);
    const repairedFile = path.join(dir, 'src', 'shots.repaired.js');
    const reusedRepair = resume && cp.repairedFor === freshKey && exists(repairedFile) ? fs.readFileSync(repairedFile, 'utf8') : null;
    const desiredShots = reusedRepair || freshShots;
    const nextShotKey = hash(desiredShots, audioHash);
    const nextShots = desiredShots;
    const shotsFile = path.join(dir, 'src', 'shots.js');
    const curShots = exists(shotsFile) ? fs.readFileSync(shotsFile, 'utf8') : '';
    const codeReusable = resume && cp.shotKey === nextShotKey && curShots === nextShots && cp.codegenDone;
    begin('codegen');
    if (codeReusable) {
      shotsJs = nextShots; shotKey = nextShotKey;
      skip('codegen', 'reused generated shots.js');
      log('info', '[codegen] shots.js unchanged since last validated build — reused.');
    } else {
      if (resume && curShots && curShots !== nextShots) log('info', '[codegen] plan or narration changed — regenerating shots.js.');
      fs.writeFileSync(shotsFile, nextShots);
      shotsJs = nextShots; shotKey = nextShotKey;
      cp.codegenDone = true; cp.shotKey = shotKey; cp.validated = null; cp.cuesKey = null; cp.mixKey = null;
      saveCp();
      log('info', `[codegen] emitted src/shots.js (${(nextShots.length / 1024).toFixed(1)} KB) with the ${style.name} kit compiler${reusedRepair ? ' (reusing an AI-repaired build)' : ''}.`);
      done('codegen', `${(nextShots.length / 1024).toFixed(1)} KB · ${scenes.length} shots${reusedRepair ? ' · repaired' : ''}`);
    }

    // ---------- validate (capture.mjs check + bounded repair) ----------
    const captureEnv = () => {
      const env = { FPS: String(effectiveFps(config)) };
      let qs = '';
      if (!config.subtitles) qs += '&nocaps=1';
      if (style.engine === '3d') {
        if (config.quality === 'performance') qs += '&res=0.75&aa=0&shadow=1024';
        if (config.quality === 'lite') qs += '&res=0.6&aa=0&shadow=1024';
        if (config.softwareGl) env.SOFTWARE_GL = '1';
      }
      if (qs) env.QS = qs;
      return env;
    };
    const checkOutput = (r) => {
      const out = `${r.stdout || ''}\n${r.stderr || ''}`;
      const ok = r.code === 0 && /(^|\n)CHECK OK\s*$/m.test(out);
      return { ok, out };
    };
    const tailOf = (s) => String(s).replace(/\r/g, '\n').split('\n').filter((l) => /ERROR|fail|error|exception|CHECK|boot/i.test(l)).slice(-8).join(' | ').slice(0, 900);
    if (resume && cp.validated === shotKey && cp.shotKey === shotKey && curShots === nextShots) {
      skip('validate', 'reused validation result');
      log('info', '[validate] shots.js already passed capture.mjs check — reused.');
    } else {
      begin('validate', 'node tools/capture.mjs check');
      let r = await runCapture({ dir, mode: 'check', log, onChild, shouldCancel, env: captureEnv(), timeoutMs: 10 * 60 * 1000 });
      let chk = checkOutput(r);
      if (chk.ok) {
        log('info', '[validate] capture.mjs check → CHECK OK (every 0.25 s of the film drew without errors).');
        cp.validated = shotKey; cp.shotKey = shotKey;
      } else {
        log('warn', `[validate] capture.mjs check FAILED: ${tailOf(chk.out) || 'exit ' + r.code}`);
        // repair attempt 1 (bounded): AI repairs the generated module
        begin('validate', 'AI repair attempt 1/1');
        const messages = [
          { role: 'system', content: 'You repair JavaScript ES modules for a browser Three.js/Canvas video engine. Reply with ONLY the complete corrected module source code (no markdown fences, no commentary).' },
          { role: 'user', content: `The generated src/shots.js below fails the headless-Chrome validation "node tools/capture.mjs check".\n\nFailure output:\n${truncate(chk.out.replace(/\r/g, '\n'), 2500)}\n\nImports available (do not add imports beyond these): ${IMPORTS_DOC[styleId] || 'three, ./core/lib.js, ./core/timing.js'}\n\nRequirements: keep the same exported buildShots signature and the same PLAN data; fix only what causes the error. Output the full corrected module.\n\nCurrent module:\n${freshShots}` },
        ];
        const rep = await runAI('repair', messages, { maxTokens: 8000, temperature: 0.1, timeoutMs: 150000, json: false });
        if (rep.ok && rep.content) {
          let code = String(rep.content).replace(/^```[a-z]*\s*/i, '').replace(/\s*```\s*$/, '');
          const i0 = code.indexOf('import ');
          if (i0 > 0) code = code.slice(i0);
          if (/export\s+function\s+buildShots/.test(code) && code.includes('return { shots')) {
            const candFile = path.join(dir, 'src', '.shots.repair.mjs');
            fs.writeFileSync(candFile, code);
            const syn = await runProcess(process.execPath, ['--check', candFile], { cwd: dir, timeoutMs: 30_000 });
            if (syn.code === 0) {
              fs.writeFileSync(shotsFile, code);
              r = await runCapture({ dir, mode: 'check', log, onChild, shouldCancel, env: captureEnv(), timeoutMs: 10 * 60 * 1000 });
              chk = checkOutput(r);
              if (chk.ok) {
                repaired = true; shotsJs = code;
                shotKey = hash(code, audioHash);
                fs.writeFileSync(repairedFile, code);
                cp.repairedFor = freshKey; cp.shotKey = shotKey; cp.validated = shotKey; cp.codegenDone = true;
                cp.cuesKey = null; cp.mixKey = null;
                log('info', `[validate] AI repair succeeded (${rep.provider}/${rep.model}); shots.js updated and re-validated.`);
              } else log('warn', `[validate] AI repair candidate still failed: ${tailOf(chk.out)}`);
            } else log('warn', `[validate] AI repair candidate had a syntax error: ${(syn.stderr || '').slice(0, 300)}`);
            fs.rmSync(candFile, { force: true });
          } else log('warn', '[validate] AI repair reply was not a complete buildShots module — ignored.');
        } else log('warn', `[validate] AI repair unavailable: ${rep.error || 'no provider'}`);
      }
      if (!chk.ok) {
        // repair attempt 2 (bounded): deterministic local plan compiled by the kit compiler
        begin('validate', 'deterministic fallback plan');
        const fbScenes = validateStoryboard(styleId, fallbackPlan(styleId, lineTexts.map((text) => ({ text })), {}), lineTexts);
        const fbJs = generateShotsJs(styleId, { title: script.title, scenes: fbScenes, options: { intensity: config.intensity } });
        fs.writeFileSync(shotsFile, fbJs);
        r = await runCapture({ dir, mode: 'check', log, onChild, shouldCancel, env: captureEnv(), timeoutMs: 10 * 60 * 1000 });
        chk = checkOutput(r);
        if (chk.ok) {
          usedFallbackPlan = true; repaired = false; shotsJs = fbJs; scenes = fbScenes;
          shotKey = hash(fbJs, audioHash);
          try { fs.rmSync(repairedFile, { force: true }); } catch { /* ignore */ }
          sb.scenes = fbScenes;
          sb.scenesMeta = { ...(sb.scenesMeta || {}), source: 'local', provider: 'local', model: 'local-planner', fallbackReason: 'generated module failed validation twice', at: nowIso() };
          projects.update(project.id, { storyboard: sb });
          cp.repairedFor = null; cp.shotKey = shotKey; cp.codegenDone = true; cp.validated = shotKey; cp.cuesKey = null; cp.mixKey = null;
          warnings.push('The AI-planned shot module failed validation; a deterministic local plan was compiled instead (the saved storyboard was updated to match the render).');
          log('warn', '[validate] deterministic fallback plan passed capture.mjs check → CHECK OK.');
        }
      }
      if (!chk.ok) {
        fs.writeFileSync(path.join(dir, 'renders', 'check-failure.log'), chk.out);
        saveCp();
        throw new Error(`Code validation failed after bounded repair: ${tailOf(chk.out) || 'capture.mjs check did not report CHECK OK'} (full log saved to the project's renders/check-failure.log)`);
      }
      // Real per-shot timings reported by the engine (used for the Studio timeline + scene thumbnails).
      const timings = parseShotTimings(chk.out);
      if (timings.length) { sb.shots = timings; sb.shotsAt = nowIso(); projects.update(project.id, { storyboard: sb }); }
      saveCp();
      done('validate', repaired ? 'passed after AI repair' : usedFallbackPlan ? 'passed with local fallback plan' : 'CHECK OK');
    }

    // ---------- audio: cues + mix ----------
    const cuesFile = path.join(dir, 'data', 'cues.json');
    const audioReusable = resume && cp.cuesKey === shotKey && cp.mixKey === shotKey && cp.audioHash === audioHash && exists(cuesFile) && exists(path.join(dir, 'data', 'mix.wav'));
    begin('audio', 'sound cues + procedural mix');
    if (audioReusable) {
      skip('audio', 'reused data/mix.wav');
      log('info', '[audio] cues + mix reused from checkpoint.');
    } else {
      if (config.audio.sfx) {
        const c = await runCapture({ dir, mode: 'cues', log, onChild, shouldCancel, env: captureEnv(), timeoutMs: 10 * 60 * 1000 });
        if (c.code !== 0 || !exists(cuesFile)) throw new Error(`capture.mjs cues failed (exit ${c.code}): ${truncate((c.stderr || c.stdout || '').slice(-400), 400)}`);
      } else {
        const lines = readJson(path.join(dir, 'data', 'lines.json'));
        writeJson(cuesFile, { duration: Number(lines.duration), cues: [] });
        log('info', '[audio] SFX off → data/cues.json contains 0 cues.');
      }
      await runMix({ dir, log, onChild, shouldCancel });
      cp.cuesKey = shotKey; cp.mixKey = shotKey; cp.audioHash = audioHash; saveCp();
      log('info', `[audio] mixed data/mix.wav (voice ${config.audio.voice ? 'on' : 'off'} · music ${script.music} · SFX ${config.audio.sfx ? 'on' : 'off'}).`);
      done('audio', `mix.wav · music ${script.music} · SFX ${config.audio.sfx ? 'on' : 'off'}`);
    }

    // ---------- render ----------
    const effFps = effectiveFps(config);
    const rawMp4 = path.join(dir, 'renders', 'render.mp4');
    const renderKey = hash(shotKey, effFps, style.engine === '3d' ? config.quality : '2d', config.subtitles ? 'caps' : 'nocaps', config.draft ? 'draft' : 'full');
    let renderSec = cp.renderSeconds || 0, gotFrames = 0;
    if (resume && cp.renderKey === renderKey && exists(rawMp4) && fs.statSync(rawMp4).size > 100_000) {
      skip('render', `reused captured film · ${(fs.statSync(rawMp4).size / 1048576).toFixed(1)} MB`);
      log('info', `[render] reused captured renders/render.mp4 from checkpoint (${renderSec || '?'} s capture).`);
    } else {
      begin('render', 'headless Chrome frame capture');
      fs.rmSync(rawMp4, { force: true });
      const expectedFrames = Math.round((timing.duration || 0) * effFps);
      let lastP = -1;
      const sp = { buf: '', push(chunk) { if (!chunk) return; this.buf = (this.buf + chunk).slice(-400); const re = /(\d+)\/(\d+) frames/g; let m, last = null; while ((m = re.exec(this.buf))) last = m; if (last) { const i = +last[1], n = +last[2]; if (n > 0) { const p = Math.min(0.985, i / n); if (p - lastP >= 0.008 || lastP < 0) { lastP = p; setP('render', p, `${i}/${n} frames`); } } } } };
      log('info', `[render] capture.mjs video · ${effFps} fps · ~${expectedFrames} frames · quality ${config.quality}${config.quality !== 'balanced' && style.engine === '3d' ? ` (3D at ${config.quality === 'lite' ? '60%' : '75%'} resolution` + (config.quality === 'lite' ? ', 24 fps cap)' : ')') : ''}${config.softwareGl ? ' · software GL' : ''}${config.draft ? ' · draft (fast, lower bitrate)' : ''}`);
      const rStart = Date.now();
      const rr = await runCapture({ dir, mode: 'video', rest: ['renders/render.mp4', ...(config.draft ? ['--draft'] : [])], onProgress: (c) => sp.push(c), onChild, shouldCancel, env: captureEnv(), timeoutMs: 50 * 60 * 1000 });
      if (shouldCancel()) throw new CancelledError();
      if (rr.code !== 0 || !exists(rawMp4)) {
        throw new Error(`Frame capture failed (exit ${rr.code}): ${truncate((rr.stderr || rr.stdout || '').replace(/\r/g, '\n').trim().slice(-700), 700)}`);
      }
      renderSec = Math.round((Date.now() - rStart) / 1000);
      const rawSize = fs.statSync(rawMp4).size;
      const mFrames = /\((\d+) frames/.exec(rr.stdout || ''); gotFrames = mFrames ? +mFrames[1] : expectedFrames;
      cp.renderKey = renderKey; cp.renderSeconds = renderSec; saveCp();
      log('info', `[render] captured ${gotFrames} frames (${(rawSize / 1048576).toFixed(2)} MB raw film) in ${renderSec} s${rawSize < 30_000 ? ' — WARNING: suspiciously small raw film' : ''}.`);
      done('render', `${gotFrames} frames · ${effFps} fps · ${renderSec} s · ${(rawSize / 1048576).toFixed(1)} MB`);
    }

    // ---------- post: aspect / resolution / poster ----------
    begin('post', `${config.aspect} · ${config.resolution} · ${config.aspect === '9:16' ? 'native' : 'bg ' + config.background}`);
    const size = targetSize(config.aspect, config.resolution);
    const finalMp4 = path.join(dir, 'renders', 'final.mp4');
    const post = await postProcess({ dir, src: rawMp4, dst: finalMp4, aspect: config.aspect, resolution: config.resolution, background: config.background, fps: effFps, log, onChild, shouldCancel });
    if (exists(finalMp4) && finalMp4 !== rawMp4) fs.rmSync(rawMp4, { force: true });
    const poster = path.join(dir, 'renders', 'poster.jpg');
    fs.rmSync(poster, { force: true });
    const ff = findFfmpeg();
    const pt = Math.max(0.1, Math.min((timing.duration || 1) * 0.35, (timing.duration || 1) - 0.2));
    const pr = await runProcess(ff, ['-v', 'error', '-y', '-ss', pt.toFixed(2), '-i', finalMp4, '-frames:v', '1', '-q:v', '2', poster], { timeoutMs: 60_000, onSpawn: onChild });
    if (pr.code !== 0 || !exists(poster)) { warnings.push('Poster frame could not be extracted from the export.'); log('warn', '[post] poster extraction failed.'); }
    log('info', `[post] composed ${config.aspect} at ${post.width}×${post.height}${config.aspect === '9:16' ? ' (full-frame vertical export)' : ' (full vertical frame over ' + config.background + ' background, nothing cropped)'}${exists(poster) ? ' + poster frame' : ''}.`);
    done('post', `${post.width}×${post.height}${config.aspect === '9:16' ? '' : ' · bg ' + config.background}`);

    // ---------- verify ----------
    begin('verify', 'ffprobe + decode pass + audio level');
    const expectAudio = config.audio.voice || config.audio.music !== 'none' || config.audio.sfx;
    const report = await verifyVideo({ file: finalMp4, expected: { width: size.width, height: size.height, fps: effFps, duration: timing.duration }, expectAudio, log, shouldCancel });
    writeJson(path.join(dir, 'renders', 'verify.json'), { ...report, expected: { width: size.width, height: size.height, fps: effFps, duration: timing.duration }, checkedAt: nowIso() });
    for (const c of report.checks) log(c.ok ? 'info' : 'error', `[verify] ${c.ok ? 'PASS' : 'FAIL'} ${c.name}: ${c.detail}`);
    const renderId = 'rnd_' + crypto.randomBytes(5).toString('hex');
    if (!report.ok) {
      // archive the failed artifact for transparency, recorded as unverified
      fs.mkdirSync(path.join(DATA_DIR, 'renders'), { recursive: true });
      if (exists(finalMp4)) fs.copyFileSync(finalMp4, path.join(EXPORTS_DIR, `${renderId}.mp4`));
      if (exists(poster)) fs.copyFileSync(poster, path.join(EXPORTS_DIR, `${renderId}.jpg`));
      renders.add({ id: renderId, projectId: project.id, jobId, videoPath: archiveRel(renderId, 'mp4'), posterPath: exists(poster) ? archiveRel(renderId, 'jpg') : null, duration: report.probe?.duration || timing.duration, width: size.width, height: size.height, fps: effFps, size: exists(finalMp4) ? fs.statSync(finalMp4).size : 0, verified: false, verifyReport: report });
      throw new Error(`Quality verification failed: ${report.checks.filter((c) => !c.ok).map((c) => `${c.name} (${c.detail})`).join('; ')}`);
    }
    done('verify', `${report.checks.filter((c) => c.ok).length} checks passed · ${report.probe.video.width}×${report.probe.video.height} · ${report.probe.duration.toFixed(2)} s`);

    // ---------- archive + finalize ----------
    fs.mkdirSync(EXPORTS_DIR, { recursive: true });
    const archiveMp4 = path.join(EXPORTS_DIR, `${renderId}.mp4`);
    const archivePoster = path.join(EXPORTS_DIR, `${renderId}.jpg`);
    fs.copyFileSync(finalMp4, archiveMp4);
    if (exists(poster)) fs.copyFileSync(poster, archivePoster);
    // One real mid-shot thumbnail per scene, taken from the archived export (best effort; never fails the job).
    let thumbs = 0;
    try {
      // Only real engine timings are used; without them the timeline shows no thumbnails.
      const shotList = Array.isArray(sb.shots) && sb.shots.length === scenes.length ? sb.shots : null;
      if (shotList) thumbs = await extractShotThumbs({ file: archiveMp4, shots: shotList, outDir: path.join(EXPORTS_DIR, 'thumbs', renderId), onChild, shouldCancel });
    } catch { /* thumbnails are optional */ }
    if (thumbs) log('info', `[post] extracted ${thumbs} scene thumbnails for the timeline.`);
    const render = renders.add({
      id: renderId, projectId: project.id, jobId, videoPath: archiveRel(renderId, 'mp4'), posterPath: exists(poster) ? archiveRel(renderId, 'jpg') : null,
      duration: report.probe.duration, width: size.width, height: size.height, fps: effFps, size: fs.statSync(archiveMp4).size, verified: true, verifyReport: report,
    });
    cp.storyboardDone = true; cp.analysisDone = true; cp.timingDone = true; cp.baseHash = baseHash; cp.audioHash = audioHash;
    cp.voiceUsed = !!exists(path.join(dir, 'data', 'narration.wav')) && readJson(path.join(dir, 'data', 'lines.json'))?.estimated !== true;
    saveCp();
    const outcome = {
      renderId, videoPath: render.video_path, posterPath: render.poster_path,
      duration: report.probe.duration, width: size.width, height: size.height, fps: effFps, size: render.size,
      aspect: config.aspect, resolution: config.resolution, background: config.background, quality: config.quality, draft: config.draft,
      audio: { voice: cp.voiceUsed, music: script.music, sfx: config.audio.sfx, subtitles: config.subtitles },
      repair: { ai: repaired, localFallback: usedFallbackPlan },
      storyboard: { source: sb.scenesMeta?.source || 'unknown', model: sb.scenesMeta?.model || null, scenes: scenes.length },
      verify: report, warnings, renderSeconds: renderSec,
    };
    projects.update(project.id, { status: 'ready', duration: report.probe.duration, videoPath: render.video_path, posterPath: render.poster_path });
    jobs.update(jobId, { status: 'done', stage: 'done', progress: 100, finishedAt: nowIso(), result: outcome, stages });
    emitJob(jobId);
    log('success', `Done: ${renderId} · ${config.aspect} ${size.width}×${size.height} · ${report.probe.duration.toFixed(2)} s · ${(render.size / 1048576).toFixed(2)} MB · ${report.checks.length} quality checks passed.`);
  } catch (e) {
    const cancelled = e instanceof CancelledError || e?.cancelled || shouldCancel();
    if (cancelled) {
      for (const s of stages) if (s.status === 'running') { s.status = 'pending'; s.progress = 0; s.detail = 'interrupted — completed stages are reused on retry'; }
      currentStage = 'cancelled';
      jobs.update(jobId, { status: 'cancelled', stage: 'cancelled', error: 'Cancelled by user', finishedAt: nowIso(), stages });
      if (project) projects.update(project.id, { status: project.status === 'ready' ? 'ready' : 'cancelled' });
      log('warn', 'Job cancelled. Finished stages are checkpointed — Retry resumes from the first unfinished stage.');
    } else {
      const msg = e?.message || String(e);
      for (const s of stages) if (s.status === 'running') { s.status = 'failed'; s.detail = truncate(msg, 200); s.endedAt = nowIso(); }
      jobs.update(jobId, { status: 'failed', stage: currentStage, error: truncate(msg, 1500), finishedAt: nowIso(), stages });
      if (project) projects.update(project.id, { status: 'failed' });
      try { log('error', 'Job failed: ' + msg); } catch { /* ignore */ }
    }
    try { emitJob(jobId); } catch { /* ignore */ }
  } finally {
    reg.delete(jobId);
  }
}

export function effectiveFps(config) {
  if (config.quality === 'lite') return Math.min(config.fps, 24);
  return config.fps;
}
