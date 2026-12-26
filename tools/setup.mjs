// Environment doctor for RenderFlow AI: `npm run setup` (or `node tools/setup.mjs`).
// Read-only: checks every dependency the server/pipeline needs and prints what is missing + how to fix it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const ENGINE = process.env.FACELESS_SKILL_DIR || path.join(ROOT, 'engine', 'faceless-shorts');
const HOME = process.env.FACELESS_HOME || path.join(os.homedir(), '.faceless-shorts');

const results = [];
function check(group, name, ok, detail, fix, level = 'required') {
  results.push({ group, name, ok: !!ok, detail: String(detail ?? ''), fix: ok ? '' : fix || '', level: ok ? 'ok' : level });
}
function run(cmd, args, timeout = 15000) {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout, windowsHide: true, shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd) });
    return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim(), status: r.status };
  } catch (e) { return { ok: false, out: e.message, status: -1 }; }
}
function firstLine(s, n = 110) { return String(s || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0]?.slice(0, n) || ''; }

// --- Node & project files ---
const [maj, min] = process.versions.node.split('.').map(Number);
const nodeOk = maj > 22 || (maj === 22 && min >= 12);
check('Runtime', 'Node.js ≥ 22.12', nodeOk, process.version, 'Install Node.js 22 LTS or newer from https://nodejs.org');
let sqliteOk = false, sqliteDetail = '';
try { const { DatabaseSync } = await import('node:sqlite'); const db = new DatabaseSync(':memory:'); db.exec('create table t(a)'); db.close(); sqliteOk = true; sqliteDetail = 'node:sqlite available in-memory'; }
catch (e) { sqliteDetail = e.message; }
check('Runtime', 'node:sqlite', sqliteOk, sqliteDetail, 'Use Node.js 22.13+ (node:sqlite is built in, no flag needed)');

check('Project', 'Engine: engine/faceless-shorts', fs.existsSync(path.join(ENGINE, 'styles', 'deep-dive', 'example', 'tools', 'capture.mjs')), ENGINE, 'Keep the bundled engine/ folder or set FACELESS_SKILL_DIR');
const styleDirs = ['deep-dive', 'night-file', 'inside-out', 'stick-story', 'paper-atlas', 'tall-tale'].filter((s) => fs.existsSync(path.join(ENGINE, 'styles', s, 'example', 'script.json')));
check('Project', 'Six style examples', styleDirs.length === 6, `${styleDirs.length}/6: ${styleDirs.join(', ')}`, 'Restore engine/faceless-shorts/styles/*/example');
check('Project', 'web/node_modules installed', fs.existsSync(path.join(ROOT, 'web', 'node_modules', 'vite')), 'web/node_modules', 'Run: npm --prefix web install', 'required');
const distIndex = path.join(ROOT, 'web', 'dist', 'index.html');
check('Project', 'web/dist production build', fs.existsSync(distIndex), fs.existsSync(distIndex) ? `${(fs.statSync(distIndex).size / 1024).toFixed(1)} kB index.html` : 'missing (only needed for `npm start`; `npm run dev` uses Vite)', 'Run: npm run build', 'optional');
const envFile = path.join(ROOT, '.env');
check('Project', '.env file (optional)', fs.existsSync(envFile), fs.existsSync(envFile) ? '.env present' : 'no .env — defaults are used', 'Optional: copy .env.example to .env', 'optional');

// --- Browsers, ffmpeg, Python (rendering) ---
const chromeCandidates = [
  process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  path.join(os.homedir(), 'AppData/Local/Google/Chrome/Application/chrome.exe'), 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);
const chrome = chromeCandidates.find((p) => { try { return fs.existsSync(p); } catch { return false; } });
check('Rendering', 'Chrome / Chromium (headless frame capture)', chrome, chrome || 'not found', 'Install Google Chrome or set CHROME=/path/to/chrome');

const ff = run(process.env.FFMPEG || 'ffmpeg', ['-version']);
check('Rendering', 'ffmpeg', ff.ok, firstLine(ff.out), 'Install ffmpeg and add it to PATH (or set FFMPEG)');
const fp = run(process.env.FFPROBE || 'ffprobe', ['-version']);
check('Rendering', 'ffprobe', fp.ok, firstLine(fp.out), 'Install ffprobe (ships with ffmpeg) and add it to PATH (or set FFPROBE)');

const pyCandidates = [process.env.RENDERFLOW_PYTHON, path.join(HOME, 'venv', 'Scripts', 'python.exe'), path.join(HOME, 'venv', 'bin', 'python'), 'python', 'python3'].filter(Boolean);
let py = null, pyVer = '';
for (const c of pyCandidates) {
  if (c === 'python' || c === 'python3' || fs.existsSync(c)) { const r = run(c, ['--version'], 8000); if (r.ok) { py = c; pyVer = firstLine(r.out); break; } }
}
check('Rendering', 'Python 3 (voice / subtitles / mix)', py, py ? `${pyVer} — ${py}` : 'no working python found', `Create the engine venv: python -m venv "${path.join(HOME, 'venv')}" then pip install kokoro-onnx faster-whisper numpy scipy`, 'optional');
if (py) {
  const mods = run(py, ['-c', 'import importlib.util as u; print(",".join(m for m in ["kokoro_onnx","faster_whisper","numpy","scipy","soundfile"] if u.find_spec(m)))'], 20000);
  const found = mods.ok ? mods.out.split(/\r?\n/).pop().trim().split(',').filter(Boolean) : [];
  const full = ['kokoro_onnx', 'faster_whisper', 'numpy', 'scipy'].every((m) => found.includes(m));
  check('Rendering', 'Python audio modules (kokoro-onnx, faster-whisper, numpy, scipy)', full, found.length ? `installed: ${found.join(', ')}` : 'none of the audio modules found', `"${py}" -m pip install kokoro-onnx faster-whisper numpy scipy soundfile`, 'optional');
}

// --- Data dir writability ---
const dataDir = process.env.RENDERFLOW_DATA || path.join(ROOT, 'data');
let dataOk = false, dataDetail = '';
try { fs.mkdirSync(path.join(dataDir, 'tmp'), { recursive: true }); const probe = path.join(dataDir, 'tmp', `.setup-probe-${process.pid}`); fs.writeFileSync(probe, 'ok'); fs.rmSync(probe); dataOk = true; dataDetail = dataDir + ' (writable)'; } catch (e) { dataDetail = e.message; }
check('Data', 'Data directory writable', dataOk, dataDetail, 'Set RENDERFLOW_DATA to a writable folder');
const exampleCount = ['deep-dive', 'night-file', 'inside-out', 'stick-story', 'paper-atlas', 'tall-tale'].filter((s) => fs.existsSync(path.join(dataDir, 'examples', `${s}.mp4`))).length;
check('Data', 'Landing style previews (data/examples/*.mp4)', exampleCount === 6, `${exampleCount}/6 built`, 'Run: npm run assets  (builds previews with the real capture engine)', 'optional');

// --- AI providers (server-side discovery, best effort) ---
let providerInfo = null;
try {
  const { providerStatus } = await import('../server/src/providers.js');
  const list = providerStatus();
  providerInfo = { providers: list };
  const ready = list.filter((p) => p.configured);
  check('AI', 'At least one AI provider configured', ready.length > 0, ready.length ? ready.map((p) => `${p.name}${p.keySource ? ` (${p.keySource})` : ''}`).join(', ') : 'none configured', 'Open Studio → AI Engine → Configure (or add a local Ollama / API key); local fallback planning still works', 'optional');
} catch (e) {
  check('AI', 'Provider discovery', false, `probe failed: ${e.message}`, 'Server can still run with local fallback planner', 'optional');
}

// --- System info ---
const cpus = os.cpus() || [];
const totalMB = Math.round(os.totalmem() / 1048576), freeMB = Math.round(os.freemem() / 1048576);
const sys = { platform: process.platform, arch: process.arch, cpu: cpus[0]?.model?.trim() || 'unknown', cores: cpus.length, totalMemMB: totalMB, freeMemMB: freeMB };

if (asJson) {
  console.log(JSON.stringify({ system: sys, results, providers: providerInfo ? { count: (providerInfo.providers || []).filter((p) => p.configured).length } : null }, null, 2));
} else {
  const icon = (r) => (r.ok ? '  OK  ' : r.level === 'optional' ? ' warn ' : ' FAIL ');
  console.log(`\nRenderFlow AI — setup check\nSystem: ${sys.cpu} · ${sys.cores} threads · ${(totalMB / 1024).toFixed(1)} GB RAM (${(freeMB / 1024).toFixed(1)} GB free) · ${sys.platform}/${sys.arch} · ${process.version}\n`);
  let group = '';
  for (const r of results) {
    if (r.group !== group) { group = r.group; console.log(`${group}:`); }
    console.log(` [${icon(r)}] ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
    if (!r.ok && r.fix) console.log(`          fix: ${r.fix}`);
  }
  const failReq = results.filter((r) => !r.ok && r.level === 'required').length;
  const warnOpt = results.filter((r) => !r.ok && r.level !== 'required').length;
  console.log(`\n${failReq ? `${failReq} required item(s) missing.` : 'All required items present.'}${warnOpt ? ` ${warnOpt} optional item(s) unavailable (voice-free renders / local planning still work).` : ''}`);
  console.log('Next: npm run dev  →  open http://localhost:5173  (or npm run build && npm start → http://127.0.0.1:8787)\n');
}
process.exit(results.some((r) => !r.ok && r.level === 'required') ? 1 : 0);
