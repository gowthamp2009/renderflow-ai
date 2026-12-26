// Render/video configuration: normalization, defaults, fixed "style DNA" metadata and option enumerations.
import { STYLES, getStyle, VOICES } from '../styles.js';

export const ASPECTS = ['9:16', '16:9', '1:1'];
export const RESOLUTIONS = ['720p', '1080p'];
export const FPS_OPTIONS = [24, 30];
export const BACKGROUNDS = ['blur', 'black', 'cream'];
export const QUALITIES = ['balanced', 'lite', 'performance'];

const clampNum = (v, a, b, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : d; };
const musicForMix = (m) => (m === 'bounce' ? 'bed' : m);

export function normalizeConfig(styleId, raw = {}) {
  const style = getStyle(styleId);
  const d = style.defaults || {};
  const a = raw.audio && typeof raw.audio === 'object' ? raw.audio : {};
  const styleMusic = musicForMix(style.music);
  const music = ['bed', 'tension', 'none'].includes(a.music) ? a.music : styleMusic;
  const styleVoices = Array.isArray(style.voices) ? style.voices : [];
  const voiceName = styleVoices.includes(a.voiceName) ? a.voiceName : style.voice;
  return {
    aspect: ASPECTS.includes(raw.aspect) ? raw.aspect : '9:16',
    resolution: RESOLUTIONS.includes(raw.resolution) ? raw.resolution : '1080p',
    fps: FPS_OPTIONS.includes(Number(raw.fps)) ? Number(raw.fps) : 30,
    intensity: +clampNum(raw.intensity, 0.3, 1.5, 1).toFixed(2),
    background: BACKGROUNDS.includes(raw.background) ? raw.background : 'blur',
    subtitles: raw.subtitles !== false,
    audio: {
      voice: typeof a.voice === 'boolean' ? a.voice : (a.voiceEnabled === false ? false : d.voice !== false),
      voiceName,
      speed: +clampNum(a.speed, 0.7, 1.4, d.speed ?? 1).toFixed(2),
      music,
      sfx: a.sfx !== false,
    },
    quality: QUALITIES.includes(raw.quality) ? raw.quality : 'balanced',
    draft: !!raw.draft,
    softwareGl: !!raw.softwareGl,
    // fixed style DNA (preserved from the original engine; shown read-only in the UI)
    typography: style.typography,
    transition: 'Style-native beat cuts (engine default)',
  };
}

/** Everything the Studio UI needs to render configuration controls honestly. */
export function configSchema() {
  return {
    aspects: [
      { id: '9:16', label: '9:16 · Vertical', note: 'Native engine format. Full-quality direct render.' },
      { id: '16:9', label: '16:9 · Landscape', note: 'The full vertical film is composed over a background (no cropping).' },
      { id: '1:1', label: '1:1 · Square', note: 'The full vertical film is composed over a background (no cropping).' },
    ],
    resolutions: [
      { id: '720p', label: '720p', note: '720×1280 · 1280×720 · 720×720' },
      { id: '1080p', label: '1080p', note: '1080×1920 · 1920×1080 · 1080×1080' },
    ],
    fps: FPS_OPTIONS,
    intensity: { min: 0.3, max: 1.5, step: 0.05, default: 1 },
    backgrounds: [
      { id: 'blur', label: 'Blurred film', note: 'Blurred copy of the frame fills 16:9 / 1:1.' },
      { id: 'black', label: 'Cinema black', note: 'Deep charcoal fill.' },
      { id: 'cream', label: 'Paper cream', note: 'Warm paper fill.' },
    ],
    qualities: [
      { id: 'balanced', label: 'Balanced', note: 'Native 3D quality (full resolution, 4× MSAA, 2048 shadows).' },
      { id: 'performance', label: 'Performance', note: '3D at 75% internal resolution, no MSAA, 1024 shadows.' },
      { id: 'lite', label: 'Lite (low-end)', note: '3D at 60% internal resolution, no MSAA, 1024 shadows, 24 fps cap.' },
    ],
    softwareGl: {
      label: 'Force software WebGL (SwiftShader)',
      note: 'Off by default: headless Chrome uses this computer\'s GPU, which is far faster. Turn on only if 3D styles fail to boot or render frames are corrupted. 2D styles are unaffected.',
    },
    voices: VOICES,
    music: [
      { id: 'bed', label: 'Upbeat procedural bed', note: 'Soft pad + plucked arpeggio (shared "bed" score).' },
      { id: 'tension', label: 'Tension drone', note: 'Low drone + slow minor pulse.' },
      { id: 'none', label: 'No music', note: 'Voice and SFX only.' },
    ],
    fixed: {
      typography: 'Typography is part of each original style and is preserved exactly.',
      transition: 'Transitions are the original engine beat cuts and are preserved exactly.',
      fourK: '4K export is not offered: the bundled engines render at 1080×1920, so 4K would be upscaled, not true 4K.',
    },
    styles: Object.fromEntries(STYLES.map((s) => [s.id, {
      typography: s.typography, transition: 'Style-native beat cuts (engine default)', aspect: s.aspect,
      musicOptions: (s.musicOptions || []).map(musicForMix).filter((v, i, arr) => arr.indexOf(v) === i),
      voices: s.voices, voice: s.voice, music: musicForMix(s.music), defaults: s.defaults, durationHint: s.durationHint,
    }])),
  };
}
