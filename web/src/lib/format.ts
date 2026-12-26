// Small formatting helpers shared across the landing page and studio.
import type { Config, ConfigSchema, StyleInfo } from './types';

export function fmtDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${String(r).padStart(2, '0')}` : `${r}s`;
}

export function fmtSecs(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  if (sec < 60) return `${Math.round(sec)} s`;
  return `${Math.floor(sec / 60)}m ${String(Math.round(sec % 60)).padStart(2, '0')}s`;
}

export function fmtBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const d = Math.max(0, Math.round((now - t) / 1000));
  if (d < 45) return 'just now';
  if (d < 3600) return `${Math.round(d / 60)} min ago`;
  if (d < 86400) return `${Math.round(d / 3600)} h ago`;
  if (d < 86400 * 7) return `${Math.round(d / 86400)} d ago`;
  return new Date(t).toLocaleDateString();
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  return new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const MAX_LINE = 110;

/** Mirrors the server's splitIntoLines so the Studio shows exactly the shots the engine will plan. */
export function splitIntoLines(text: string): string[] {
  const raw = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, '-');
  const out: string[] = [];
  for (const block of raw.split(/\n+/)) {
    const cleaned = block.replace(/\s+/g, ' ').trim().replace(/^[-*•\d.)]+\s+/, '');
    if (!cleaned) continue;
    if (cleaned.length <= MAX_LINE) { out.push(cleaned); continue; }
    const sentences = cleaned.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [cleaned];
    let buf = '';
    const flush = () => { if (buf.trim()) { out.push(buf.trim()); buf = ''; } };
    for (let s of sentences) {
      s = s.trim(); if (!s) continue;
      if (s.length > MAX_LINE) {
        flush();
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

/** Quick spoken-length estimate: ~165 words per minute + intro and outro. */
export function scriptStats(text: string) {
  const lines = splitIntoLines(text);
  const words = lines.reduce((n, l) => n + l.split(/\s+/).filter(Boolean).length, 0);
  const secs = words / (2.75 * 1.0) + 2.5;
  return { lines: lines.length, words, approxSec: Math.round(secs) };
}

/** Check whether a keyword will survive server-side sanitisation (must be one word present in the line). */
export function keywordInLine(keyword: string, lineText: string): boolean {
  const k = String(keyword || '').trim().toLowerCase().split(/\s+/)[0] || '';
  if (!k) return true;
  const first = k.replace(/[^a-z0-9']/g, '');
  if (!first) return false;
  const words = String(lineText || '').replace(/[^A-Za-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean).map((w) => w.toLowerCase());
  return words.some((w) => w === first || (w.startsWith(first) && first.length >= 3));
}

/** Deterministic default config for a style, mirroring the server's normalizeConfig defaults. */
export function defaultConfig(style: StyleInfo, schema: ConfigSchema | null): Config {
  const s = schema?.styles?.[style.id];
  const musicOptions = s?.musicOptions || ['tension', 'bed', 'none'];
  const styleMusic = s?.music ?? (style.music === 'bounce' ? 'bed' : style.music);
  const music = (['bed', 'tension', 'none'] as const).includes(styleMusic as 'bed') ? (styleMusic as 'bed' | 'tension' | 'none') : (musicOptions.includes('tension') ? 'tension' : 'bed');
  return {
    aspect: '9:16',
    resolution: '1080p',
    fps: 30,
    intensity: 1,
    background: 'blur',
    subtitles: true,
    audio: {
      voice: true,
      voiceName: style.voice,
      speed: style.defaults?.speed ?? 1,
      music,
      sfx: true,
    },
    quality: 'balanced',
    draft: false,
    softwareGl: false,
    typography: style.typography,
    transition: 'Style-native beat cuts (engine default)',
  };
}

/** Default config for switching styles: keeps output format + quality choices, resets voice/music to the new style. */
export function configForStyle(prev: Config, style: StyleInfo, schema: ConfigSchema | null): Config {
  const fresh = defaultConfig(style, schema);
  return {
    ...fresh,
    aspect: prev.aspect,
    resolution: prev.resolution,
    fps: prev.fps,
    intensity: prev.intensity,
    background: prev.background,
    subtitles: prev.subtitles,
    quality: prev.quality,
    draft: prev.draft,
    softwareGl: prev.softwareGl,
    audio: { ...fresh.audio, voice: prev.audio.voice, sfx: prev.audio.sfx },
  };
}

export function isLiteRequested(): boolean {
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get('lite') === '1' || q.get('lite') === 'true') return true;
    if (localStorage.getItem('rf_lite') === '1') return true;
  } catch { /* ignore */ }
  return false;
}

export function setLitePreference(on: boolean) {
  try { if (on) localStorage.setItem('rf_lite', '1'); else localStorage.removeItem('rf_lite'); } catch { /* ignore */ }
}

export function prefersReducedMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** Heuristic for "this machine may struggle with the WebGL hero": low RAM, few cores, save-data, small screen. */
export function looksLowPower(sys?: { totalMemMB?: number; cores?: number; lowMemory?: boolean } | null): boolean {
  try {
    const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    if (nav.connection?.saveData) return true;
    if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 2) return true;
    if (nav.hardwareConcurrency && nav.hardwareConcurrency <= 2) return true;
    if (sys && (sys.lowMemory || (sys.totalMemMB && sys.totalMemMB < 6000) || (sys.cores && sys.cores <= 4))) return true;
    if (window.matchMedia('(max-width: 760px)').matches) return true;
  } catch { /* ignore */ }
  return false;
}

export function styleLetter(name: string): string {
  return (name || '?').trim().charAt(0).toUpperCase();
}

export function clampNum(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}
