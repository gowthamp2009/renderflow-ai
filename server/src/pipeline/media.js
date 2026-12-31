// Audio timing + post-production helpers that wrap the original faceless-shorts scripts and ffmpeg.
import fs from 'node:fs';
import path from 'node:path';
import { SKILL_DIR, findPython, findFfmpeg, findFfprobe } from '../config.js';
import { readJson, exists } from '../util.js';
import { runProcess, CancelledError } from './proc.js';

const CAPTURE_TIMEOUT = 15 * 60 * 1000;

// UTF-8 mode for every Python child: script/project text may contain emoji or non-ASCII, and Windows Python would
// otherwise open files as cp1252 (e.g. voice.py/estimate.py/mix.py reading script.json) and crash with UnicodeDecodeError.
function childEnv(extra = {}) { return { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', ...extra }; }

/**
 * Narration + word timings inside a scaffolded project.
 * voice on  : scripts/voice.py (Kokoro) then scripts/words.py (Whisper, with its own inline fallback)
 * voice off : scripts/estimate.py (captions-only timing, silent film)
 */
export async function buildTiming({ dir, projectId, voiceEnabled, log, onChild, shouldCancel, quality }) {
  const py = findPython();
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  for (const f of ['lines.json', 'words.json', 'words.txt', 'narration.wav', 'mix.wav', 'cues.json']) fs.rmSync(path.join(dataDir, f), { force: true });

  const run = async (label, args, timeoutMs = CAPTURE_TIMEOUT) => {
    if (shouldCancel?.()) throw new CancelledError();
    log?.('info', `$ ${label}`);
    const r = await runProcess(py, args, {
      cwd: dir, env: childEnv(), timeoutMs, onSpawn: onChild,
      onStdout: (chunk) => { for (const l of chunk.split(/[\r\n]+/)) if (l.trim()) log?.('info', '  ' + l.trim()); },
      onStderr: (chunk) => { for (const l of chunk.split(/[\r\n]+/)) if (l.trim()) log?.('warn', '  ' + l.trim()); },
    });
    if (shouldCancel?.()) throw new CancelledError();
    if (r.killed) throw new CancelledError();
    if (r.timedOut) throw new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)} s`);
    return r;
  };

  let warning = null, voiceUsed = false;
  if (voiceEnabled) {
    const v = await run('voice.py (Kokoro TTS)', [path.join(SKILL_DIR, 'scripts', 'voice.py'), dir], 12 * 60 * 1000);
    if (v.code === 0 && exists(path.join(dataDir, 'narration.wav')) && exists(path.join(dataDir, 'lines.json'))) {
      voiceUsed = true;
      const w = await run('words.py (Whisper word alignment)', [path.join(SKILL_DIR, 'scripts', 'words.py'), dir], 12 * 60 * 1000);
      if (w.code !== 0 || !exists(path.join(dataDir, 'words.json'))) {
        warning = `Word alignment failed (exit ${w.code}); word timings fall back to estimated placement.`;
        log?.('warn', warning);
        if (!exists(path.join(dataDir, 'words.json'))) {
          fs.rmSync(path.join(dataDir, 'narration.wav'), { force: true });
          await run('estimate.py (fallback timing)', [path.join(SKILL_DIR, 'scripts', 'estimate.py'), dir], 60_000);
          voiceUsed = false;
        }
      }
    } else {
      warning = `Voice generation failed (exit ${v.code}); produced captions-only timing with no narration. Check Python environment (npm run setup) or turn Voice off.`;
      log?.('warn', warning);
      for (const f of ['lines.json', 'words.json', 'narration.wav']) fs.rmSync(path.join(dataDir, f), { force: true });
      const e = await run('estimate.py (fallback timing)', [path.join(SKILL_DIR, 'scripts', 'estimate.py'), dir], 60_000);
      if (e.code !== 0) throw new Error(`Timing failed: estimate.py exited with ${e.code}: ${(e.stderr || '').slice(-400)}`);
      voiceUsed = false;
    }
  } else {
    const e = await run('estimate.py (captions-only timing)', [path.join(SKILL_DIR, 'scripts', 'estimate.py'), dir], 60_000);
    if (e.code !== 0) throw new Error(`estimate.py failed (exit ${e.code}): ${(e.stderr || '').slice(-500)}`);
    voiceUsed = false;
  }

  const lines = readJson(path.join(dataDir, 'lines.json'));
  const words = readJson(path.join(dataDir, 'words.json'));
  if (!lines?.lines?.length || !Array.isArray(words)) throw new Error('Timing artifacts missing after timing stage (data/lines.json or data/words.json).');
  return { duration: Number(lines.duration), lineCount: lines.lines.length, wordCount: words.length, voiceUsed, warning, estimated: !!lines.estimated };
}

/** Node + headless Chrome harness from the style project (capture.mjs). */
export async function runCapture({ dir, mode, rest = [], log, onChild, shouldCancel, timeoutMs = CAPTURE_TIMEOUT, onProgress, env = {} }) {
  const chrome = process.env.CHROME || undefined;
  const fullEnv = { ...env, ...(chrome ? { CHROME: chrome } : {}) };
  const args = [path.join(dir, 'tools', 'capture.mjs'), mode, ...rest];
  log?.('info', `$ node tools/capture.mjs ${mode}${rest.length ? ' ' + rest.join(' ') : ''}`);
  const r = await runProcess(process.execPath, args, {
    cwd: dir, env: fullEnv, timeoutMs, onSpawn: onChild,
    onStdout: (chunk) => { onProgress?.(chunk); if (mode !== 'video') for (const l of chunk.split(/[\r\n]+/)) if (l.trim()) log?.('info', '  ' + l.trim()); },
    onStderr: (chunk) => { for (const l of chunk.split(/[\r\n]+/)) if (l.trim()) log?.('warn', '  ' + l.trim()); },
  });
  if (shouldCancel?.() || r.killed) throw new CancelledError();
  return r;
}

/** Run tools/mix.py: narration + procedural SFX from cues.json + music bed -> data/mix.wav */
export async function runMix({ dir, log, onChild, shouldCancel }) {
  const py = findPython();
  fs.rmSync(path.join(dir, 'data', 'mix.wav'), { force: true });
  log?.('info', '$ python tools/mix.py .');
  const r = await runProcess(py, [path.join(dir, 'tools', 'mix.py'), dir], {
    cwd: dir, env: childEnv(), timeoutMs: 8 * 60 * 1000, onSpawn: onChild,
    onStdout: (chunk) => { for (const l of chunk.split(/[\r\n]+/)) if (l.trim()) log?.('info', '  ' + l.trim()); },
    onStderr: (chunk) => { for (const l of chunk.split(/[\r\n]+/)) if (l.trim()) log?.('warn', '  ' + l.trim()); },
  });
  if (shouldCancel?.() || r.killed) throw new CancelledError();
  if (r.code !== 0 || !exists(path.join(dir, 'data', 'mix.wav'))) throw new Error(`Audio mix failed (exit ${r.code}): ${(r.stderr || r.stdout || '').slice(-600)}`);
  return { mixPath: path.join(dir, 'data', 'mix.wav') };
}

// ---------- output sizes & ffmpeg post-production ----------
export function targetSize(aspect, resolution) {
  const hd = resolution !== '720p';
  if (aspect === '16:9') return { width: hd ? 1920 : 1280, height: hd ? 1080 : 720 };
  if (aspect === '1:1') return { width: hd ? 1080 : 720, height: hd ? 1080 : 720 };
  return { width: hd ? 1080 : 720, height: hd ? 1920 : 1280 };
}

const BG_SOLID = { black: '0x0B0D12', cream: '0xF4EBD6' };

/**
 * Compose the engine's native 1080x1920 film into the requested aspect ratio / resolution with ffmpeg.
 * 9:16 is scaled directly; 16:9 and 1:1 place the full uncropped frame over a background (blurred copy or solid colour),
 * because the six engines author vertically — nothing is cropped and captions stay readable.
 */
export async function postProcess({ dir, src, dst, aspect, resolution, background = 'blur', fps = 30, log, onChild, shouldCancel }) {
  const { width: W, height: H } = targetSize(aspect, resolution);
  const ff = findFfmpeg();
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.rmSync(dst, { force: true });

  // The engine's raw film comes from JPEG frames (full-range yuvj420p). Always convert explicitly to
  // broadcast limited-range yuv420p so every player renders it correctly and verification can demand standard yuv420p.
  let filter;
  let shortest = false;
  if (aspect === '9:16') {
    filter = `[0:v]scale=${W}:${H}:flags=lanczos:in_range=full:out_range=tv,setsar=1,format=yuv420p[v]`;
  } else if (background === 'black' || background === 'cream') {
    const col = BG_SOLID[background];
    filter = `color=c=${col}:s=${W}x${H}:r=${fps}[bg];[0:v]scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos:in_range=full:out_range=tv,setsar=1[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2:format=yuv420:shortest=1,format=yuv420p[v]`;
    shortest = true;
  } else {
    const sig = Math.max(14, Math.round(Math.min(W, H) / 34));
    filter = `[0:v]split=2[bgs][fgs];[bgs]scale=${W}:${H}:force_original_aspect_ratio=increase:in_range=full:out_range=tv,crop=${W}:${H},gblur=sigma=${sig}:steps=2,eq=brightness=-0.07,format=yuv420p[bg];[fgs]scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos:in_range=full:out_range=tv,setsar=1,format=yuv420p[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2:format=yuv420:shortest=1,format=yuv420p[v]`;
  }
  const args = ['-v', 'error', '-y', '-i', src, '-filter_complex', filter, '-map', '[v]', '-map', '0:a?',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-profile:v', 'high',
    '-c:a', 'copy', '-movflags', '+faststart', ...(shortest ? ['-shortest'] : []), dst];
  log?.('info', `ffmpeg compose ${aspect} ${W}x${H} (background: ${background === 'blur' || aspect === '9:16' ? (aspect === '9:16' ? 'n/a' : 'blurred copy') : background})`);
  const r = await runProcess(ff, args, {
    cwd: dir, timeoutMs: 15 * 60 * 1000, onSpawn: onChild,
    onStderr: (c) => { for (const l of c.split(/[\r\n]+/)) if (l.trim()) log?.('warn', '  ffmpeg: ' + l.trim().slice(0, 300)); },
  });
  if (shouldCancel?.() || r.killed) throw new CancelledError();
  if (r.code !== 0 || !exists(dst)) throw new Error(`ffmpeg compose failed (exit ${r.code}): ${(r.stderr || '').slice(-600)}`);
  return { width: W, height: H, filter: background };
}

// ---------- verification ----------
export async function ffprobe(file) {
  const fp = findFfprobe();
  const r = await runProcess(fp, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs: 30_000 });
  if (r.code !== 0) throw new Error(`ffprobe failed: ${(r.stderr || '').slice(-300)}`);
  try { return JSON.parse(r.stdout); } catch { throw new Error('ffprobe returned unreadable output'); }
}

const parseFps = (s) => { const [a, b] = String(s || '').split('/').map(Number); return b ? a / b : a || 0; };

/** Real, measured verification of the exported MP4: container, streams, dimensions, fps, duration, decode, audio level. */
export async function verifyVideo({ file, expected, expectAudio = true, log, shouldCancel }) {
  const checks = [];
  const add = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail: String(detail) }); };
  if (!exists(file)) { add('file exists', false, `missing: ${file}`); return { ok: false, checks }; }
  const st = fs.statSync(file);
  add('file written', st.size > 20_000, `${(st.size / 1048576).toFixed(2)} MB`);
  let info;
  try { info = await ffprobe(file); } catch (e) { add('ffprobe readable', false, e.message); return { ok: false, checks }; }
  const v = (info.streams || []).find((s) => s.codec_type === 'video');
  const a = (info.streams || []).find((s) => s.codec_type === 'audio');
  const fmt = info.format || {};
  add('video stream', !!v, v ? `${v.codec_name} ${v.pix_fmt} ${v.width}x${v.height}` : 'no video stream');
  if (v) {
    add('codec H.264 / yuv420p', v.codec_name === 'h264' && v.pix_fmt === 'yuv420p', `${v.codec_name} / ${v.pix_fmt}`);
    add('resolution', v.width === expected.width && v.height === expected.height, `${v.width}x${v.height} (expected ${expected.width}x${expected.height})`);
    const fps = parseFps(v.avg_frame_rate || v.r_frame_rate);
    add('frame rate', Math.abs(fps - expected.fps) <= 0.25, `${fps.toFixed(2)} fps (expected ${expected.fps})`);
    const dur = Number(fmt.duration || v.duration || 0);
    add('duration matches narration clock', Math.abs(dur - expected.duration) <= Math.max(0.8, 2 / expected.fps + 0.5), `${dur.toFixed(2)} s (timing clock ${expected.duration.toFixed(2)} s)`);
  }
  add('audio stream', !!a, a ? `${a.codec_name} ${a.channels}ch ${a.sample_rate} Hz` : 'no audio stream');
  // full decode pass
  const ff = findFfmpeg();
  if (shouldCancel?.()) throw new CancelledError();
  const dec = await runProcess(ff, ['-v', 'error', '-i', file, '-f', 'null', '-'], { timeoutMs: 10 * 60 * 1000 });
  add('decodes end-to-end', dec.code === 0 && !dec.stderr.trim(), dec.code === 0 ? (dec.stderr.trim() ? dec.stderr.trim().slice(0, 200) : 'no decoder errors') : `ffmpeg exit ${dec.code}: ${dec.stderr.slice(-200)}`);
  // audio level
  let meanVol = null;
  if (a) {
    const vol = await runProcess(ff, ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { timeoutMs: 3 * 60 * 1000 });
    const m = /mean_volume:\s*(-?[\d.]+) dB/.exec(vol.stderr || '');
    meanVol = m ? Number(m[1]) : null;
    add('audio level', meanVol != null && (expectAudio ? meanVol > -45 : true), meanVol != null ? `mean ${meanVol.toFixed(1)} dB${expectAudio ? '' : ' (sound optional in current settings)'}` : 'could not measure');
  }
  const ok = checks.every((c) => c.ok);
  return {
    ok,
    checks,
    probe: {
      format: fmt.format_name, duration: Number(fmt.duration || 0), sizeBytes: st.size, bitRate: Number(fmt.bit_rate || 0),
      video: v ? { codec: v.codec_name, width: v.width, height: v.height, fps: +parseFps(v.avg_frame_rate || v.r_frame_rate).toFixed(3), frames: Number(v.nb_frames || 0) } : null,
      audio: a ? { codec: a.codec_name, channels: a.channels, sampleRate: Number(a.sample_rate), meanVolumeDb: meanVol } : null,
    },
  };
}

/** Parse the per-shot timing lines printed by `capture.mjs check`:
 *  "S01     0.00 →   4.84  (4.84 s)  Wide crane down ..."  → [{index,start,end,duration,note}] */
export function parseShotTimings(out) {
  const shots = [];
  for (const raw of String(out || '').replace(/\r/g, '\n').split('\n')) {
    const m = /^\s*S(\d+)\s+([\d.]+)\s+→\s+([\d.]+)\s+\(([\d.]+)\s*s\)\s*(.*)$/.exec(raw);
    if (!m) continue;
    const start = +m[2], end = +m[3];
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    shots.push({ index: shots.length, shotId: `S${m[1]}`, start, end, duration: +(end - start).toFixed(3), note: String(m[5] || '').slice(0, 200) });
  }
  return shots;
}

/** Extract one real thumbnail per shot (mid-shot frame) from a finished export. Best-effort; never throws. */
export async function extractShotThumbs({ file, shots, outDir, onChild, shouldCancel }) {
  const ff = findFfmpeg();
  try { fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true }); } catch { return 0; }
  let made = 0;
  for (const s of shots || []) {
    if (shouldCancel?.()) break;
    const mid = Math.max(0.05, (s.start + s.end) / 2);
    const out = path.join(outDir, `${s.index}.jpg`);
    try {
      const r = await runProcess(ff, ['-v', 'error', '-y', '-ss', mid.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=220:-2', '-q:v', '6', out], { timeoutMs: 45_000, onSpawn: onChild });
      if (r.code === 0 && exists(out)) made++;
    } catch { /* skip this thumbnail */ }
  }
  return made;
}
