// RenderFlow AI — central configuration & path discovery.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..', '..');
export const DATA_DIR = process.env.RENDERFLOW_DATA || path.join(ROOT, 'data');
export const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
export const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
export const TMP_DIR = path.join(DATA_DIR, 'tmp');
export const WEB_DIST = path.join(ROOT, 'web', 'dist');
export const WEB_PUBLIC = path.join(ROOT, 'web', 'public');
export const PORT = +(process.env.PORT || 8787);
export const HOST = process.env.HOST || '127.0.0.1';

for (const d of [DATA_DIR, PROJECTS_DIR, EXPORTS_DIR, TMP_DIR]) fs.mkdirSync(d, { recursive: true });

function firstExisting(list) { return list.find((p) => { try { return p && fs.existsSync(p); } catch { return false; } }); }

/** The bundled rendering engine (faceless-shorts). Override with FACELESS_SKILL_DIR. */
export const SKILL_DIR = (() => {
  const home = os.homedir();
  const cands = [
    process.env.FACELESS_SKILL_DIR,
    path.join(ROOT, 'engine', 'faceless-shorts'),
    path.join(home, '.claude', 'skills', 'faceless-shorts'),
  ];
  const dir = firstExisting(cands.filter(Boolean));
  if (!dir) throw new Error('Rendering engine (faceless-shorts skill) not found. Run: npm run setup');
  return dir;
})();

export const FACELESS_HOME = process.env.FACELESS_HOME || path.join(os.homedir(), '.faceless-shorts');

/** Python interpreter that has kokoro-onnx, faster-whisper, numpy, scipy installed. */
export function findPython() {
  const cands = [
    process.env.RENDERFLOW_PYTHON,
    path.join(FACELESS_HOME, 'venv', 'Scripts', 'python.exe'),
    path.join(FACELESS_HOME, 'venv', 'bin', 'python'),
    'python', 'python3',
  ].filter(Boolean);
  for (const c of cands) {
    if (c === 'python' || c === 'python3' || fs.existsSync(c)) return c;
  }
  return 'python';
}

export function findChrome() {
  const home = os.homedir();
  const cands = [
    process.env.CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    path.join(home, 'AppData/Local/Google/Chrome/Application/chrome.exe'),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
  ].filter(Boolean);
  return cands.find((p) => { try { return fs.existsSync(p); } catch { return false; } }) || null;
}

export function findFfmpeg() {
  const home = os.homedir();
  const cands = [process.env.FFMPEG, path.join(home, '.local', 'bin', 'ffmpeg.exe'), 'ffmpeg'];
  for (const c of cands) {
    if (!c) continue;
    if (c === 'ffmpeg') return 'ffmpeg';
    if (fs.existsSync(c)) return c;
  }
  return 'ffmpeg';
}
export function findFfprobe() {
  const home = os.homedir();
  const cands = [process.env.FFPROBE, path.join(home, '.local', 'bin', 'ffprobe.exe'), 'ffprobe'];
  for (const c of cands) {
    if (!c) continue;
    if (c === 'ffprobe') return 'ffprobe';
    if (fs.existsSync(c)) return c;
  }
  return 'ffprobe';
}

export function systemProfile() {
  const total = os.totalmem(), free = os.freemem();
  const cpus = os.cpus() || [];
  return {
    platform: process.platform, arch: process.arch, node: process.version,
    cpu: cpus[0]?.model?.trim() || 'unknown', cores: cpus.length,
    totalMemMB: Math.round(total / 1048576), freeMemMB: Math.round(free / 1048576),
    lowMemory: total < 4.5 * 1024 ** 3,
  };
}

export const ENV_FILE = path.join(ROOT, '.env');
