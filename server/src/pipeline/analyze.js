// Script analysis: real AI analysis with a deterministic local fallback (never invented facts).
import { runAI } from './ai.js';
import { getStyle } from '../styles.js';

const STOP = new Set('the a an and or but if then than that this these those of to in on at for with from by as is are was were be been being it its it\'s you your yours we our ours they them their he she his her not no so do does did done have has had can could will would should may might must just like about into over under more most very also only even what when where which who whom how why there here out up down off again once all any some such own same too s t don now'.split(' '));

function topKeywords(text, n = 8) {
  const freq = new Map();
  for (const w of String(text).toLowerCase().match(/[a-z][a-z'-]{2,}/g) || []) {
    if (STOP.has(w)) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, n).map(([w]) => w);
}

function cleanStr(v, max = 220) {
  return String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function cleanList(v, max = 8, len = 90) {
  if (!Array.isArray(v)) return [];
  return v.map((x) => cleanStr(x, len)).filter(Boolean).slice(0, max);
}

export function localAnalysis({ title, lines, styleId, script }) {
  const text = lines.join(' ');
  const words = text.split(/\s+/).filter(Boolean);
  const speed = Number(script?.speed ?? 1) || 1;
  const secs = words.length / (2.75 * speed) + 1.5 + (script?.outro ?? 1);
  const numbers = [...new Set(text.match(/\b\d[\d,.]*\s?(?:%|percent|years?|days?|hours?|minutes?|miles?|pounds?|kg|km|dollars?|cents?)?/gi) || [])].map((s) => s.trim()).filter(Boolean).slice(0, 8);
  const questions = lines.filter((l) => /\?/.test(l)).slice(0, 4);
  const words2 = text.toLowerCase();
  const toneHints = [['tense', /mystery|crime|missing|unsolved|disappear|murder|stole|heist|secret|dark|night|dead|body/], ['playful', /funny|hilarious|absurd|ridiculous|silly|joke|laughed|grandma|mail/], ['explanatory', /because|actually|scientists|study|research|body|brain|cell|how|works/], ['dramatic', /never|shocking|banned|warning|danger|stop|died|war|fire/]];
  const tone = (toneHints.find(([, re]) => re.test(words2)) || ['explanatory'])[0];
  const hook = lines[0] || title || '';
  const topicWords = topKeywords(title && title.length > 3 ? title + ' ' + text : text, 4);
  const topic = cleanStr(title || topicWords.join(' ') || 'Untitled', 90);
  const style = styleId ? getStyle(styleId) : null;
  return {
    topic, hook: cleanStr(hook, 180), tone,
    summary: cleanStr(`A ${style ? style.name + ' ' : ''}short about ${topicWords.join(', ') || 'the topic'} in ${lines.length} narration lines (${words.length} words, about ${Math.round(secs)} s).`, 300),
    keyFacts: numbers, keywords: topKeywords(text, 8), questions, lineCount: lines.length, wordCount: words.length,
    estimatedDurationSec: Math.round(secs), styleFit: style ? `${style.name}: ${style.tagline}` : '',
  };
}

export async function analyzeScript({ title, lines, styleId, script, provider, model }) {
  const style = getStyle(styleId);
  const local = localAnalysis({ title, lines, styleId, script });
  const numbered = lines.map((l, i) => `${i}: ${l}`).join('\n');
  const messages = [
    { role: 'system', content: 'You are a precise script analyst for short vertical videos. Analyse ONLY the narration provided; never invent facts. Reply with a single JSON object and nothing else.' },
    { role: 'user', content: `Style: ${style?.name} — ${style?.description}\nWorking title: ${title || '(untitled)'}\n\nNarrated lines (one shot per line, 0-indexed):\n${numbered}\n\nReturn JSON with exactly these keys:\n{"topic": string (short noun phrase), "hook": string (the attention grab in one clause), "tone": one of "explanatory"|"tense"|"playful"|"dramatic"|"warm", "summary": string (max 35 words), "keyFacts": string[] (numbers/claims actually stated, max 6), "keywords": string[] (max 8 topical words as spoken), "questions": string[] (questions the script raises or answers, max 4), "beats": string[] (one short 2-4 word beat label per line, same order, max ${lines.length})}` },
  ];
  const ai = await runAI('analyze', messages, { provider, model, maxTokens: 1300, temperature: 0.25, timeoutMs: 100000 });
  if (!ai.ok || !ai.json || typeof ai.json !== 'object' || Array.isArray(ai.json)) {
    return { analysis: local, ai: false, engine: 'local', provider: 'local', model: 'local-planner', error: ai.error || 'invalid analysis JSON', attempts: ai.attempts || [] };
  }
  const j = ai.json;
  const beats = cleanList(j.beats, 80, 48);
  const analysis = {
    topic: cleanStr(j.topic, 90) || local.topic,
    hook: cleanStr(j.hook, 180) || local.hook,
    tone: ['explanatory', 'tense', 'playful', 'dramatic', 'warm'].includes(j.tone) ? j.tone : local.tone,
    summary: cleanStr(j.summary, 320) || local.summary,
    keyFacts: cleanList(j.keyFacts, 8, 110),
    keywords: cleanList(j.keywords, 10, 40),
    questions: cleanList(j.questions, 5, 120),
    beats,
    lineCount: local.lineCount, wordCount: local.wordCount, estimatedDurationSec: local.estimatedDurationSec,
    styleFit: local.styleFit,
  };
  return { analysis, ai: true, engine: 'ai', provider: ai.provider, model: ai.model, latencyMs: ai.latencyMs, attempts: ai.attempts };
}
