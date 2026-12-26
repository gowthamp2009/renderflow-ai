// Storyboard planning: AI picks a shot archetype + its short labels for every narration line; local fallback
// spreads the style's archetypes deterministically. Everything is validated against the style's own compiler.
import { GENERATORS, styleArchetypes, fallbackPlan } from '../generators/index.js';
import { cleanWord, cleanText, cleanBig } from '../generators/_util.js';
import { runAI } from './ai.js';
import { getStyle } from '../styles.js';

const ROLES = ['king', 'queen', 'sailor', 'scholar', 'guard', 'merchant', 'worker'];
const PROPS = ['phone', 'bottle', 'can', 'flashlight', 'backpack'];

function sanitizeKeywords(Q, lineText) {
  const words = String(lineText || '').replace(/[^A-Za-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean);
  const k = String(Q.keyword || '').replace(/[^A-Za-z0-9' ]/g, ' ').trim();
  if (!k) return '';
  const first = k.split(/\s+/)[0].toLowerCase();
  const hit = words.find((w) => w.toLowerCase() === first) || words.find((w) => w.toLowerCase().startsWith(first) && first.length >= 3);
  return (hit || '').replace(/[^A-Za-z0-9']/g, '').slice(0, 16);
}

/** Validate + clamp a single scene for a style. Falls back to a safe archetype when unknown. */
export function sanitizeScene(styleId, raw, i, lineText, ids) {
  const g = GENERATORS[styleId];
  const q = raw && typeof raw === 'object' ? raw : {};
  let archetype = typeof q.archetype === 'string' ? q.archetype.trim().toLowerCase() : '';
  if (!g.archetypes[archetype]) {
    const order = ids.filter((a) => a !== 'outro');
    archetype = i === -1 ? order[i % order.length] : order[Math.floor(i / 1) % order.length];
  }
  const out = {
    line: i, archetype,
    note: cleanText(q.note || '', 140, { upper: false }) || `${g.archetypes[archetype].split('.')[0]} beat`,
    pill: cleanWord(q.pill || '', 26), pill2: cleanWord(q.pill2 || '', 24),
    label: cleanWord(q.label || '', 22), label2: cleanWord(q.label2 || '', 20),
    date: cleanWord(q.date || '', 28), keyword: sanitizeKeywords(q, lineText),
  };
  if (q.big !== undefined && q.big !== null && q.big !== '') {
    if (styleId === 'tall-tale' && archetype === 'scale') {
      const n = parseFloat(String(q.big).replace(/[^0-9.]/g, '')); out.big = Number.isFinite(n) ? String(Math.max(1, Math.min(60, +n.toFixed(1)))) : '48.5';
    } else out.big = cleanBig(q.big);
  }
  if (styleId === 'paper-atlas') {
    if (ROLES.includes(q.role)) out.role = q.role;
    if (Number.isInteger(q.highlight) && q.highlight >= 0 && q.highlight <= 2) out.highlight = q.highlight;
  }
  if (styleId === 'stick-story' && PROPS.includes(q.prop)) out.prop = q.prop;
  return out;
}

/** Validate a full storyboard (possibly partial / hand-edited) against the narration lines. */
export function validateStoryboard(styleId, scenes, lines) {
  const g = GENERATORS[styleId]; if (!g) throw Object.assign(new Error(`Unknown style "${styleId}"`), { status: 400 });
  const ids = Object.keys(g.archetypes);
  const byLine = new Map();
  (Array.isArray(scenes) ? scenes : []).forEach((s, k) => {
    if (!s || typeof s !== 'object') return;
    const li = Number.isInteger(s.line) ? s.line : k;
    if (li >= 0 && li < lines.length && !byLine.has(li)) byLine.set(li, s);
  });
  const base = fallbackPlan(styleId, lines.map((t) => ({ text: t })), {});
  return lines.map((text, i) => sanitizeScene(styleId, byLine.get(i) || base[i], i, text, ids));
}

/** Enrich scenes with the narration text for display / editing. */
export function storyboardView(styleId, scenes, lines) {
  return scenes.map((s, i) => ({ ...s, text: lines[i] || '', archetypeDoc: GENERATORS[styleId]?.archetypes[s.archetype] || '' }));
}

export async function planStoryboard({ styleId, script, analysis, provider, model }) {
  const style = getStyle(styleId);
  const g = GENERATORS[styleId];
  if (!style || !g) throw Object.assign(new Error(`Unknown style "${styleId}"`), { status: 400 });
  const lines = script.lines.map((l) => l.text);
  const ids = Object.keys(g.archetypes);

  const catalogue = styleArchetypes(styleId).map(({ id, description }) => `- "${id}": ${description}`).join('\n');
  const numbered = lines.map((l, i) => `${i}: ${l}`).join('\n');
  const messages = [
    { role: 'system', content: `You are a storyboard planner for "${style.name}" vertical shorts (${style.tagline}). You match every narration line to ONE shot type from the fixed list, and write the few short on-screen words that shot needs. Never invent facts, names or numbers that are not in the narration or analysis. Reply with a single JSON object only.` },
    { role: 'user', content: `Available shot archetypes (use ONLY these ids):\n${catalogue}\n\nTopic: ${analysis?.topic || script.title}\nTone: ${analysis?.tone || 'explanatory'}\nSummary: ${analysis?.summary || ''}\n\nNarration lines (one shot per line, 0-indexed):\n${numbered}\n\nRules:\n1. Return exactly ${lines.length} scene objects, one per line, in order (line 0..${lines.length - 1}).\n2. archetype must be one of the ids above; vary shots so consecutive lines usually differ; the visual language must make sense for the words.\n3. keyword: ONE word copied from that line (used for timing the on-screen beat). Never a word that is not in the line.\n4. pill/label/date/big etc.: 1-4 UPPERCASE words taken from or strictly implied by the narration (no new facts). Keep within the length limits in the descriptions. Use "" when a shot type does not need a field.\n5. note: max 12 words describing the camera/action.\n\nReturn JSON: {"scenes":[{"line":0,"archetype":"...","pill":"","label":"","label2":"","pill2":"","date":"","big":"","keyword":"","note":""}]}` },
  ];
  const ai = await runAI('storyboard', messages, { provider, model, maxTokens: 3400, temperature: 0.55, timeoutMs: 150000 });
  if (ai.ok && ai.json) {
    const arr = Array.isArray(ai.json) ? ai.json : Array.isArray(ai.json.scenes) ? ai.json.scenes : null;
    if (arr && arr.length) {
      const byLine = new Map();
      arr.forEach((s, k) => { if (s && typeof s === 'object') { const li = Number.isInteger(s.line) ? s.line : k; if (li >= 0 && li < lines.length && !byLine.has(li)) byLine.set(li, s); } });
      const fb = fallbackPlan(styleId, lines.map((t) => ({ text: t })), {});
      const scenes = lines.map((text, i) => sanitizeScene(styleId, byLine.get(i) || fb[i], i, text, ids));
      const usedArchetypes = [...new Set(scenes.map((s) => s.archetype))];
      return {
        scenes, source: 'ai', provider: ai.provider, model: ai.model, latencyMs: ai.latencyMs, attempts: ai.attempts,
        stats: { lines: lines.length, plannedByAI: byLine.size, archetypesUsed: usedArchetypes },
      };
    }
    return finishLocal(styleId, lines, ai.attempts, 'AI returned no usable scenes');
  }
  return finishLocal(styleId, lines, ai.attempts, ai.error || 'AI unavailable');
}

function finishLocal(styleId, lines, attempts, error) {
  const scenes = validateStoryboard(styleId, fallbackPlan(styleId, lines.map((t) => ({ text: t })), {}), lines);
  return { scenes, source: 'local', provider: 'local', model: 'local-planner', attempts, error, stats: { lines: lines.length, plannedByAI: 0, archetypesUsed: [...new Set(scenes.map((s) => s.archetype))] } };
}
