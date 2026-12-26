// Registry of per-style shot compilers. Each compiler turns a validated scene plan into a complete src/shots.js
// for that style's original rendering engine (never invents a new engine or style).
import * as insideOut from './inside-out.js';
import * as stickStory from './stick-story.js';
import * as paperAtlas from './paper-atlas.js';
import * as nightFile from './night-file.js';
import * as deepDive from './deep-dive.js';
import * as tallTale from './tall-tale.js';

export const GENERATORS = {
  'inside-out': insideOut,
  'stick-story': stickStory,
  'paper-atlas': paperAtlas,
  'night-file': nightFile,
  'deep-dive': deepDive,
  'tall-tale': tallTale,
};

export function styleArchetypes(styleId) {
  const g = GENERATORS[styleId];
  if (!g) return null;
  return Object.entries(g.archetypes).map(([id, description]) => ({ id, description }));
}

export function generateShotsJs(styleId, args) {
  const g = GENERATORS[styleId];
  if (!g) throw new Error(`Unknown style "${styleId}"`);
  if (!args || !Array.isArray(args.scenes) || !args.scenes.length) throw new Error('A non-empty scene plan is required');
  return g.generateShotsJs(args);
}

/** Deterministic fallback plan when the AI planner is unavailable: spread the style's archetypes over the lines. */
export function fallbackPlan(styleId, lines, style) {
  const g = GENERATORS[styleId];
  if (!g) throw new Error(`Unknown style "${styleId}"`);
  const ids = Object.keys(g.archetypes).filter((a) => a !== 'outro');
  const scenes = [];
  const n = lines.length;
  lines.forEach((ln, i) => {
    const text = String(ln.text || '');
    const words = text.replace(/[^A-Za-z0-9' ]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !/^(what|when|with|that|this|they|them|then|than|were|have|been|from|into|your|about|because|which|would|could|should|there|their|where|while|will|just|like|some|more|very|only|also|over|after|before|every|other|most|such|even|because)$/i.test(w));
    const keyword = (words.sort((a, b) => b.length - a.length)[0] || text.split(/\s+/)[1] || text.split(/\s+/)[0] || '').replace(/[^A-Za-z0-9']/g, '');
    const chunk = (k, max = 20) => { const w = text.replace(/[^A-Za-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean); return w.slice(0, k).join(' ').slice(0, max).toUpperCase(); };
    const archetype = i === n - 1 ? 'outro' : ids[i % ids.length];
    const base = { line: i, text, keyword: keyword || undefined };
    // small style-aware, content-derived decorations (never invented facts about the user's subject)
    if (styleId === 'paper-atlas') {
      const years = text.match(/\b(1[0-9]{3}|20[0-9]{2})\b/g);
      base.pill = years && years.length ? years.slice(0, 4).join(', ') : chunk(2, 14);
      base.label = chunk(2, 18);
    } else if (styleId === 'night-file') {
      base.pill = chunk(3, 22); base.date = chunk(2, 24); base.label = styleId === 'night-file' && /circle/i.test(text) ? 'circle' : chunk(2, 18);
    } else if (styleId === 'deep-dive') {
      base.pill = chunk(2, 18);
      base.label = /lung|breath/i.test(text) ? 'LUNGS' : /heart|pulse/i.test(text) ? 'HEART' : /brain/i.test(text) ? 'BRAIN' : chunk(1, 12);
    } else if (styleId === 'tall-tale') {
      base.pill = chunk(2, 20);
      base.label = chunk(2, 16); base.label2 = chunk(1, 14);
    } else if (styleId === 'stick-story') {
      base.pill = chunk(2, 18); base.label = chunk(2, 16);
      if (archetype === 'step') base.big = String((Math.floor(i / 2) % 3) + 1);
    } else {
      base.pill = chunk(2, 18); base.label = chunk(2, 16);
    }
    scenes.push(base);
  });
  return scenes;
}
