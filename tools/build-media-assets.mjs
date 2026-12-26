// Builds the landing-page style previews from the bundled faceless-shorts style examples.
//
//   node tools/build-media-assets.mjs                      all six styles
//   node tools/build-media-assets.mjs --only inside-out    just the listed styles (comma separated)
//   node tools/build-media-assets.mjs --duration 7 --start 0.3
//
// For each style it copies the untouched `example/` project into a scratch folder, cuts a short
// silent excerpt with the same headless-Chrome capture the Studio uses, then downscales it to a
// web-friendly 540 px wide MP4 + JPEG poster in data/examples/. Only styles whose output is
// actually produced are written; index.json records exactly what was rendered and when.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = path.join(ROOT, 'engine', 'faceless-shorts', 'styles');
const OUT = path.join(ROOT, 'data', 'examples');
const TMP = path.join(ROOT, 'data', 'tmp');
const INDEX = path.join(OUT, 'index.json');

const STYLES = ['deep-dive', 'night-file', 'inside-out', 'stick-story', 'paper-atlas', 'tall-tale'];
const THREE_D = new Set(['deep-dive', 'night-file', 'tall-tale']);
// Same quality knobs the Studio's Lite mode uses for 3D styles: lighter internal resolution, no AA, 1k shadow map.
const PREVIEW_QS_3D = '&res=0.75&aa=0&shadow=1024';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
};
const only = (arg('--only', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const targetDur = Math.max(2, Math.min(20, +arg('--duration', 7) || 7));
const startOverride = arg('--start', '');
const keepTmp = argv.includes('--keep');

function run(cmd, args, { cwd, env, label }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...(env || {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out, seconds: (Date.now() - t0) / 1000 }));
  });
}

function probe(file) {
  return new Promise((resolve) => {
    const child = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,nb_frames:format=duration', '-of', 'json', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => {
      try {
        const j = JSON.parse(out); const s = j.streams?.[0] || {};
        resolve({ width: s.width, height: s.height, fps: s.r_frame_rate, duration: +(j.format?.duration || 0) });
      } catch { resolve({}); }
    });
  });
}

function readJson(file, dflt) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return dflt; } }

// Pick a narration window: from shortly before the first line to the end of a line that lands near `targetDur`.
function pickWindow(linesData, dur) {
  const lines = (linesData.lines || []).filter((l) => Number.isFinite(l.start) && Number.isFinite(l.end));
  if (!lines.length) return { start: 0, end: Math.min(dur, targetDur) };
  const start = Math.max(0, +(lines[0].start - 0.15).toFixed(2));
  let end = start + targetDur;
  for (const l of lines) { if (l.end + 0.45 >= start + targetDur * 0.72) { end = Math.min(dur, l.end + 0.45); break; } }
  end = Math.min(dur, Math.max(start + 3, end));
  return { start, end: +end.toFixed(2) };
}

const index = readJson(INDEX, {});
const wanted = only.length ? only.filter((s) => STYLES.includes(s)) : STYLES;
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

// Remove stale entries in index for styles we are about to (re)build and fail to produce.
let failures = 0;
for (const id of wanted) {
  const example = path.join(ENGINE, id, 'example');
  if (!fs.existsSync(path.join(example, 'tools', 'capture.mjs')) || !fs.existsSync(path.join(example, 'script.json'))) {
    console.error(`[${id}] missing bundled example at ${example} — skipped`);
    failures++;
    continue;
  }
  const scratch = path.join(TMP, `preview-${id}`);
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.cpSync(example, scratch, { recursive: true });
  // Make sure no stray mix.wav changes the clip (the bundled examples ship without one).
  try { fs.rmSync(path.join(scratch, 'data', 'mix.wav'), { force: true }); } catch { /* ignore */ }

  const linesData = readJson(path.join(scratch, 'data', 'lines.json'), {});
  const dur = +(linesData.duration || 30);
  const { start, end } = startOverride !== ''
    ? { start: Math.max(0, +startOverride || 0), end: Math.min(dur, Math.max(0, +startOverride || 0) + targetDur) }
    : pickWindow(linesData, dur);

  const env = { FPS: '30' };
  if (THREE_D.has(id)) env.QS = PREVIEW_QS_3D;

  const relClip = 'renders/preview-clip.mp4';
  console.log(`[${id}] capturing ${start.toFixed(2)}s → ${end.toFixed(2)}s (${(end - start).toFixed(1)} s, ${THREE_D.has(id) ? '3D preview quality' : '2D'})…`);
  const cap = await run(process.execPath, ['tools/capture.mjs', 'video', relClip, String(start), String(end)], { cwd: scratch, env, label: 'capture' });
  const clip = path.join(scratch, relClip);
  if (cap.code !== 0 || !fs.existsSync(clip) || fs.statSync(clip).size < 20000) {
    console.error(`[${id}] capture failed (exit ${cap.code}, ${cap.seconds.toFixed(0)} s):\n${cap.out.split('\n').slice(-12).join('\n')}`);
    failures++;
    if (!keepTmp) fs.rmSync(scratch, { recursive: true, force: true });
    continue;
  }

  const mp4 = path.join(OUT, `${id}.mp4`);
  const jpg = path.join(OUT, `${id}.jpg`);
  const encArgs = ['-v', 'error', '-y', '-i', clip, '-an', '-vf', 'scale=540:-2:flags=lanczos', '-c:v', 'libx264', '-preset', 'slow', '-crf', '25', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4];
  const enc = await run('ffmpeg', encArgs, { cwd: scratch });
  if (enc.code !== 0) {
    console.error(`[${id}] ffmpeg encode failed: ${enc.out.trim().split('\n').slice(-4).join(' | ')}`);
    fs.rmSync(mp4, { force: true }); failures++;
    if (!keepTmp) fs.rmSync(scratch, { recursive: true, force: true });
    continue;
  }
  const posterAt = Math.min(1.6, Math.max(0.2, (end - start) * 0.35));
  const pos = await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(posterAt), '-i', mp4, '-frames:v', '1', '-q:v', '4', '-vf', 'scale=540:-2', jpg], { cwd: scratch });
  if (pos.code !== 0 || !fs.existsSync(jpg)) { console.error(`[${id}] poster extraction failed: ${pos.out.trim()}`); failures++; }

  const meta = await probe(mp4);
  const webDur = +(meta.duration || 0).toFixed(2);
  const entry = {
    style: id,
    file: `${id}.mp4`, poster: `${id}.jpg`,
    excerpt: { from: start, to: end },
    duration: webDur,
    width: meta.width || 540, height: meta.height || 960, fps: meta.fps || '30/1',
    bytes: fs.statSync(mp4).size,
    audio: false,
    source: 'bundled example project, captured with tools/capture.mjs, downscaled to 540 px',
    quality: THREE_D.has(id) ? 'preview (res=0.75, no AA, 1024 shadow)' : 'full',
    capturedAt: new Date().toISOString(),
    captureSeconds: +cap.seconds.toFixed(1),
  };
  index[id] = entry;
  fs.writeFileSync(INDEX, JSON.stringify(index, null, 2));
  console.log(`[${id}] ✓ ${entry.file} ${meta.width}x${meta.height} ${webDur}s ${(entry.bytes / 1024).toFixed(0)} KB in ${cap.seconds.toFixed(0)} s (capture) + ${enc.seconds.toFixed(1)} s (encode)`);
  if (!keepTmp) fs.rmSync(scratch, { recursive: true, force: true });
}

console.log(failures ? `done with ${failures} failure(s)` : 'all requested previews built');
process.exit(failures ? 1 : 0);
