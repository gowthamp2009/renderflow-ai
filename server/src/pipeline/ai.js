// AI helper: picks the best available free model for a task, calls it, extracts JSON, and falls back cleanly.
import { selectModelForTask, chat, cachedModels, recommendModels, resolveProvider, discoverModels } from '../providers.js';
import { truncate } from '../util.js';

/** Pull the first balanced JSON object/array out of a model response (handles code fences and reasoning preludes). */
export function extractJson(text) {
  let s = String(text ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const tryParse = (str) => { try { return JSON.parse(str); } catch { return undefined; } };
  let v = tryParse(s); if (v !== undefined) return v;
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  v = tryParse(s); if (v !== undefined) return v;
  for (const [open, close] of [['{', '}'], ['[', ']']]) {
    let start = s.indexOf(open);
    while (start >= 0) {
      let depth = 0, inStr = false, esc = false;
      for (let i = start; i < s.length; i++) {
        const ch = s[i];
        if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
        if (ch === '"') { inStr = true; continue; }
        if (ch === open) depth++;
        else if (ch === close) {
          depth--;
          if (depth === 0) { const cand = s.slice(start, i + 1); const p = tryParse(cand); if (p !== undefined) return p; break; }
        }
      }
      start = s.indexOf(open, start + 1);
    }
  }
  throw new Error('Model response did not contain valid JSON');
}

/**
 * Run a task with model auto-selection + bounded fallback.
 * Returns { ok, json?, content?, provider, model, latencyMs, attempts, error? }. Never throws for AI failures.
 */
export async function runAI(task, messages, { provider = 'auto', model = 'auto', maxTokens = 2400, temperature, timeoutMs = 120000, json = true, allowPaid } = {}) {
  const attempts = [], t0 = Date.now();
  let candidates = [];
  try {
    const sel = await selectModelForTask(task, { provider, model, allowPaid });
    if (sel.engine === 'local') return { ok: false, engine: 'local', provider: 'local', model: 'local-planner', error: provider === 'local' ? 'local planner selected' : 'no AI provider is connected (deterministic local planner available)', attempts };
    candidates.push({ provider: sel.provider, model: sel.model, maxTokens: Math.min(maxTokens, sel.maxTokens || maxTokens), temperature: temperature ?? sel.temperature });
    if (provider === 'auto' && model === 'auto') {
      const cached = cachedModels(sel.provider);
      const recs = cached ? recommendModels(cached.models, task, { allowPaid: !!allowPaid }) : [];
      const alt = recs.find((m) => m.id !== sel.model);
      if (alt) candidates.push({ ...candidates[0], model: alt.id });
      for (const pid of ['freellmapi', 'ollama', 'openrouter', 'gemini', 'groq', 'openai-compatible', 'openai']) {
        if (pid === sel.provider) continue;
        try {
          const r = resolveProvider(pid); if (!r.configured || (r.paid && !allowPaid)) continue;
          if (!cachedModels(pid)?.models?.length) await discoverModels(pid);
          const s2 = await selectModelForTask(task, { provider: pid, model: 'auto', allowPaid });
          if (s2.engine === 'ai' && s2.model !== sel.model) { candidates.push({ provider: s2.provider, model: s2.model, maxTokens: Math.min(maxTokens, s2.maxTokens || maxTokens), temperature: temperature ?? s2.temperature }); break; }
        } catch { /* try next provider */ }
      }
    }
  } catch (e) {
    return { ok: false, provider, model, error: e.message || String(e), attempts, latencyMs: Date.now() - t0 };
  }
  candidates = candidates.slice(0, 3);
  for (const cand of candidates) {
    const c0 = Date.now();
    try {
      const r = await chat({ provider: cand.provider, model: cand.model, messages, temperature: cand.temperature, maxTokens: cand.maxTokens, timeoutMs });
      const out = { ok: true, content: r.content, provider: r.provider, model: r.model || cand.model, usage: r.usage, latencyMs: Date.now() - t0 };
      if (json) out.json = extractJson(r.content);
      attempts.push({ provider: cand.provider, model: cand.model, ok: true, ms: Date.now() - c0 });
      return { ...out, attempts };
    } catch (e) {
      const msg = truncate(e.message || String(e), 240);
      attempts.push({ provider: cand.provider, model: cand.model, ok: false, ms: Date.now() - c0, error: msg });
    }
  }
  return { ok: false, provider: candidates[0]?.provider, model: candidates[0]?.model, error: attempts[attempts.length - 1]?.error || 'AI request failed', attempts, latencyMs: Date.now() - t0 };
}
