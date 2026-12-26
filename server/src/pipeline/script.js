// Turns the user's script text (or an imported file's text) into the faceless-shorts script.json shape.
import { getStyle } from '../styles.js';

const MAX_LINE = 110;

export function splitIntoLines(text) {
  const raw = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, '-');
  const out = [];
  for (const block of raw.split(/\n+/)) {
    const cleaned = block.replace(/\s+/g, ' ').trim().replace(/^[-*•\d.)]+\s+/, '');
    if (!cleaned) continue;
    if (cleaned.length <= MAX_LINE) { out.push(cleaned); continue; }
    // split long blocks at sentence boundaries, then at commas/clauses if a sentence is still too long
    const sentences = cleaned.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [cleaned];
    let buf = '';
    const flush = () => { if (buf.trim()) { out.push(buf.trim()); buf = ''; } };
    for (let s of sentences) {
      s = s.trim(); if (!s) continue;
      if (s.length > MAX_LINE) {
        flush();
        // clause split near the middle, preferring commas / semicolons / dashes
        let rest = s;
        while (rest.length > MAX_LINE) {
          let cut = -1;
          const window = rest.slice(20, MAX_LINE + 30);
          const m = window.match(/.*[,;:—] |.*\s(and|but|so|because|which|that|where|when|while)\s/i);
          if (m) cut = 20 + m[0].length;
          if (cut < 20 || cut > MAX_LINE + 32) { const sp = rest.lastIndexOf(' ', MAX_LINE); cut = sp > 20 ? sp + 1 : MAX_LINE; }
          out.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim();
        }
        if (rest) buf = rest + ' ';
      } else if ((buf + ' ' + s).trim().length <= MAX_LINE) {
        buf = (buf + ' ' + s).trim();
      } else { flush(); buf = s; }
    }
    flush();
  }
  return out.filter(Boolean).slice(0, 80);
}

const VOICE_OK = new Set(['am_michael', 'am_puck', 'am_fenrir', 'am_onyx', 'af_heart', 'af_bella', 'af_nicole', 'bm_george', 'bm_fable', 'bf_emma']);
const MUSIC_OK = new Set(['bed', 'tension', 'none']);

/** Effective music value understood by tools/mix.py (Tall Tale's "bounce" maps to the shared upbeat "bed"). */
export function effectiveMusic(style, requested) {
  let m = requested || style.music || 'bed';
  if (m === 'bounce') m = 'bed';
  if (!MUSIC_OK.has(m)) m = MUSIC_OK.has(style.music) ? style.music : 'bed';
  return m;
}

export function normalizeScript({ title, text, styleId, config = {} }) {
  const style = getStyle(styleId);
  if (!style) throw Object.assign(new Error(`Unknown style "${styleId}"`), { status: 400 });
  const lines = splitIntoLines(text);
  if (!lines.length) throw Object.assign(new Error('Script is empty. Write or import a script first.'), { status: 400 });
  const d = style.defaults || {};
  const audio = config.audio || {};
  const voice = VOICE_OK.has(audio.voiceName) ? audio.voiceName : (VOICE_OK.has(audio.voice) ? audio.voice : style.voice);
  const music = effectiveMusic(style, audio.music);
  const speed = Math.min(1.4, Math.max(0.7, Number(audio.speed ?? d.speed ?? 1)));
  const cleanTitle = String(title || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 80) || deriveTitle(lines[0]);
  return {
    title: cleanTitle,
    voice,
    speed: +speed.toFixed(2),
    lead: Number(audio.lead ?? d.lead ?? 0.35),
    outro: Number(audio.outro ?? d.outro ?? 1.0),
    gap: Number(audio.gap ?? d.gap ?? 0.3),
    music,
    lines: lines.map((t, i) => {
      const o = { text: t };
      if (config.audio?.gapAfter && config.audio.gapAfter[i] != null) o.gap = Math.max(0.05, Math.min(2, Number(config.audio.gapAfter[i])));
      return o;
    }),
  };
}

function deriveTitle(firstLine) {
  const t = String(firstLine || 'Untitled').replace(/[?!.]+$/, '').split(/\s+/).slice(0, 7).join(' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
