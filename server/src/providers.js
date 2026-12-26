// AI provider registry: dynamic model discovery, credential handling, chat completions.
// Credentials stay on the server. Nothing here ever returns a raw key to the client.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { credentials, modelCache, settings } from './db.js';
import { maskKey, HttpError, truncate } from './util.js';

export const PROVIDER_DEFS = {
  freellmapi: {
    id: 'freellmapi', name: 'FreeLLMAPI (local router)', kind: 'openai', local: true, paid: false, keyRequired: true,
    baseURL: 'http://127.0.0.1:31415/v1', envKeys: ['FREELLMAPI_API_KEY'], docs: 'Auto-discovered from the OpenCode configuration when available.',
    note: 'Free OpenAI-compatible router running on this computer. Reuses the credential OpenCode already stores; the key never leaves the server.',
    modelsPath: '/models', autoDiscover: 'opencode',
  },
  ollama: {
    id: 'ollama', name: 'Ollama (local models)', kind: 'openai', local: true, paid: false, keyRequired: false,
    baseURL: 'http://127.0.0.1:11434/v1', envKeys: ['OLLAMA_HOST'], docs: 'https://ollama.com — runs open models on your own hardware.',
    note: 'Zero cost, fully offline. Start Ollama, then refresh models. Your machine needs enough RAM for the model you pick.',
    modelsPath: '/models',
  },
  openrouter: {
    id: 'openrouter', name: 'OpenRouter', kind: 'openai', local: false, paid: false, keyRequired: true,
    baseURL: 'https://openrouter.ai/api/v1', envKeys: ['OPENROUTER_API_KEY'], docs: 'https://openrouter.ai/docs',
    note: 'Model catalog is public. Free models are tagged ":free" and cost $0; paid models are hidden unless you enable paid models in Settings.',
    modelsPath: '/models', keyUrl: 'https://openrouter.ai/keys',
  },
  gemini: {
    id: 'gemini', name: 'Google Gemini', kind: 'gemini', local: false, paid: false, keyRequired: true,
    baseURL: 'https://generativelanguage.googleapis.com/v1beta', envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], docs: 'https://ai.google.dev/gemini-api/docs',
    note: 'Google AI Studio keys include a free tier for several Flash models. Models and limits are fetched live from your key.',
    modelsPath: '/models', keyUrl: 'https://aistudio.google.com/apikey',
  },
  groq: {
    id: 'groq', name: 'Groq', kind: 'openai', local: false, paid: false, keyRequired: true,
    baseURL: 'https://api.groq.com/openai/v1', envKeys: ['GROQ_API_KEY'], docs: 'https://console.groq.com/docs',
    note: 'Very fast inference with a free developer tier and rate limits. Model list is fetched from your account.',
    modelsPath: '/models', keyUrl: 'https://console.groq.com/keys',
  },
  openai: {
    id: 'openai', name: 'OpenAI', kind: 'openai', local: false, paid: true, keyRequired: true,
    baseURL: 'https://api.openai.com/v1', envKeys: ['OPENAI_API_KEY'], docs: 'https://platform.openai.com/docs',
    note: 'Paid API. Only used if you add a key and explicitly enable paid models.',
    modelsPath: '/models', keyUrl: 'https://platform.openai.com/api-keys',
  },
  'openai-compatible': {
    id: 'openai-compatible', name: 'OpenAI-compatible (custom)', kind: 'openai', local: false, paid: false, keyRequired: false,
    baseURL: '', envKeys: ['OPENAI_COMPATIBLE_BASE_URL', 'OPENAI_COMPATIBLE_API_KEY'], docs: 'LM Studio, llama.cpp server, vLLM, Together, Fireworks…',
    note: 'Point to any OpenAI-compatible /v1 endpoint (e.g. LM Studio at http://127.0.0.1:1234/v1).',
    modelsPath: '/models',
  },
};

// ---------- credential resolution ----------
function readOpenCodeLocalProvider() {
  // Reuse the credential OpenCode already stores for a LOCAL openai-compatible provider.
  try {
    const cfgPath = path.join(os.homedir(), '.config', 'opencode', 'opencode.json');
    if (!fs.existsSync(cfgPath)) return null;
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    for (const [pid, prov] of Object.entries(cfg.provider || {})) {
      const baseURL = prov?.options?.baseURL;
      if (!baseURL || !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(baseURL)) continue;
      let key = prov?.options?.apiKey || '';
      if (!key) {
        const authPath = path.join(os.homedir(), '.local', 'share', 'opencode', 'auth.json');
        if (fs.existsSync(authPath)) {
          const auth = JSON.parse(fs.readFileSync(authPath, 'utf8'));
          key = auth?.[pid]?.key || auth?.[pid]?.access || '';
        }
      }
      if (!key && !prov?.options?.baseURL) continue;
      return { baseURL: baseURL.replace(/\/$/, ''), apiKey: key, name: prov?.name || pid, source: 'opencode-config' };
    }
  } catch { /* ignore */ }
  return null;
}

export function resolveProvider(id) {
  const def = PROVIDER_DEFS[id];
  if (!def) throw new HttpError(404, `Unknown provider: ${id}`);
  const stored = credentials.get(id);
  let apiKey = stored?.api_key || '';
  let baseURL = stored?.base_url || '';
  let source = apiKey || baseURL ? 'saved' : 'none';
  if (!apiKey) {
    for (const k of def.envKeys) {
      if (process.env[k]) {
        if (/BASE_URL|HOST/.test(k)) { if (!baseURL) baseURL = process.env[k]; }
        else { apiKey = process.env[k]; source = 'env'; }
        break;
      }
    }
  }
  let discovered = null;
  if (id === 'freellmapi') {
    discovered = readOpenCodeLocalProvider();
    if (discovered) {
      if (!baseURL) baseURL = discovered.baseURL;
      if (!apiKey) { apiKey = discovered.apiKey; source = 'opencode'; }
    }
  }
  if (!baseURL) baseURL = def.baseURL || '';
  if (id === 'ollama' && baseURL && !/\/v1\/?$/.test(baseURL)) baseURL = baseURL.replace(/\/$/, '') + '/v1';
  baseURL = baseURL.replace(/\/$/, '');
  return { ...def, apiKey, baseURL, source: apiKey ? source : (baseURL ? 'url-only' : 'none'), configured: !!baseURL && (!def.keyRequired || !!apiKey) };
}

export function providerStatus() {
  return Object.values(PROVIDER_DEFS).map((def) => {
    const r = resolveProvider(def.id);
    const cache = modelCache.get(def.id);
    return {
      id: def.id, name: def.name, kind: def.kind, local: def.local, paid: def.paid, keyRequired: def.keyRequired,
      configured: r.configured, hasKey: !!r.apiKey, keySource: r.source, keyMasked: r.apiKey ? maskKey(r.apiKey) : '',
      baseURL: r.baseURL, docs: def.docs, keyUrl: def.keyUrl || null, note: def.note,
      modelCount: cache?.models?.length || 0, modelsFetchedAt: cache?.fetchedAt || null,
      displayName: discoveredName(def.id, r),
    };
  });
}
function discoveredName(id, r) {
  if (id !== 'freellmapi') return r.name;
  const d = readOpenCodeLocalProvider();
  return d?.name ? `${d.name}` : r.name;
}

export function setProviderCredentials(id, { apiKey, baseURL } = {}) {
  if (!PROVIDER_DEFS[id]) throw new HttpError(404, `Unknown provider: ${id}`);
  const existing = credentials.get(id) || {};
  const nextKey = apiKey === undefined ? (existing.api_key || null) : (apiKey === '' ? null : String(apiKey).trim());
  let nextUrl = baseURL === undefined ? (existing.base_url || null) : (String(baseURL || '').trim() || null);
  if (nextUrl) {
    try {
      const u = new URL(nextUrl);
      if (!/^https?:$/.test(u.protocol)) throw new Error('bad protocol');
    } catch { throw new HttpError(400, 'Base URL must be a valid http(s) URL'); }
  }
  if (id === 'openai-compatible' && !nextUrl) throw new HttpError(400, 'A base URL is required for a custom OpenAI-compatible provider');
  credentials.set(id, nextKey, nextUrl);
  modelCache.remove(id);
  return providerStatus().find((p) => p.id === id);
}

export function clearProviderCredentials(id) {
  if (!PROVIDER_DEFS[id]) throw new HttpError(404, `Unknown provider: ${id}`);
  credentials.remove(id); modelCache.remove(id);
  return providerStatus().find((p) => p.id === id);
}

// ---------- model discovery ----------
const numberOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const priceNum = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

function capabilitiesFrom(id, raw = {}) {
  const s = id.toLowerCase();
  const params = Array.isArray(raw.supported_parameters) ? raw.supported_parameters : [];
  const arch = raw.architecture || {};
  const inputs = arch.input_modalities || [];
  return {
    tools: params.includes('tools') || !!raw.tool_calling || s.includes('function'),
    reasoning: params.includes('reasoning') || params.includes('include_reasoning') || /reason|thinking|r1\b/.test(s),
    vision: inputs.includes('image') || /vision|vl\b|omni|multimodal/.test(s),
    coding: /cod(er|e)|qwen|deepseek|claude|gpt|gemini|devstral|llama|mistral|nemotron|glm/.test(s),
  };
}

function scoreModel(m, task) {
  const id = m.id.toLowerCase(), name = (m.name || '').toLowerCase();
  let score = 0; const reasons = [];
  if (m.available === false) return { score: -1000, reasons: ['unavailable'] };
  if (/uncensored|roleplay|\brp\b|heretic|abliterat|nsfw|erotic|waifu|sao10k|magnum|rocinante|cydonia|behemoth|impish|bloodmoon|nymphaea|hauhaucs/i.test(id + ' ' + name)) {
    score -= 260; reasons.push('low-reliability roleplay/uncensored family'); }
  if (/embed|whisper|tts|audio|image|dall|flux|stable-diffusion|moderation|guard|rerank|transcribe|speech|sora|veo|vision-encoder/i.test(id)) { score -= 500; reasons.push('not a text chat model'); }
  if (m.free) { score += 70; reasons.push('free'); } else if (m.paid) { score -= 140; reasons.push('paid'); }
  if (m.local) { score += 30; reasons.push('local'); }
  if (m.available === true) score += 10;
  if (m.capabilities?.tools) score += 6;
  const ctx = m.context || 0;
  if (task === 'codegen' || task === 'repair') {
    if (ctx >= 100000) { score += 34; reasons.push('large context'); }
    else if (ctx >= 32000) score += 18;
    else if (ctx && ctx < 12000) { score -= 80; reasons.push('context likely too small for full scene code'); }
    if (/cod(er|e)|qwen|deepseek|claude|gpt-4|gpt-5|gemini|glm|devstral/.test(id)) { score += 22; reasons.push('strong code family'); }
    if (/flash|lite|mini|nano|haiku|small|tiny/.test(id)) score -= 8;
    if (/(^|[-_/])(70b|72b|120b|235b|405b|397b|550b|ultra|opus|sonnet|pro|max|large|27b|30b|31b|32b|35b)([-_/]|$)/.test(id)) { score += 16; reasons.push('larger model'); }
  } else if (task === 'storyboard') {
    if (ctx >= 32000) score += 14;
    if (/gemini|flash|pro|sonnet|gpt|claude|qwen|deepseek|70b|72b|27b|30b|35b|large/.test(id)) { score += 16; reasons.push('strong instruction following'); }
    if (/flash|haiku|mini|auto/.test(id)) score += 14; reasons.push('fast');
  } else { // analyze / route
    if (/flash|haiku|mini|lite|nano|auto|router|8b|9b|7b|4b|small|instant/.test(id)) { score += 28; reasons.push('fast & cheap'); }
    if (ctx >= 32000) score += 10;
    if (ctx && ctx < 6000) score -= 20;
  }
  if (m.id === 'auto') { score += task === 'codegen' ? 6 : 34; reasons.push('router default'); }
  if (/fusion/.test(m.id)) { score += task === 'storyboard' ? 10 : 0; reasons.push('panel'); }
  return { score, reasons };
}

function isFreeOpenRouter(m) {
  const p = m.pricing || {};
  const pr = priceNum(p.prompt), co = priceNum(p.completion);
  if (pr === null && co === null) return /:free$/.test(m.id);
  return pr === 0 && (co === 0 || co === null);
}
function isFreeGeneric(m) {
  if (m.pricing) return isFreeOpenRouter(m);
  return true; // FreeLLMAPI, Ollama, Groq free tier, Gemini free tier: no per-token billing through this app
}

export function normalizeModel(providerId, raw, def = PROVIDER_DEFS[providerId]) {
  const id = String(raw.id || raw.name || '');
  const pricingRaw = raw.pricing || {};
  const prompt = priceNum(pricingRaw.prompt), completion = priceNum(pricingRaw.completion);
  const context = numberOrNull(raw.context_length) ?? numberOrNull(raw.context_window) ?? numberOrNull(raw.max_context_window) ?? numberOrNull(raw.top_provider?.context_length) ?? numberOrNull(raw.inputTokenLimit) ?? null;
  const outTokens = numberOrNull(raw.top_provider?.max_completion_tokens) ?? numberOrNull(raw.max_output_tokens) ?? numberOrNull(raw.outputTokenLimit) ?? null;
  const m = {
    id, name: raw.name || raw.display_name || id, provider: providerId,
    context, maxOutput: outTokens, created: raw.created || null,
    pricing: (prompt !== null || completion !== null) ? { prompt, completion, unit: 'USD per 1M tokens (as reported by provider)' } : null,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    available: raw.available === undefined ? true : !!raw.available,
    unavailableReason: raw.unavailable_reason || null,
    capabilities: capabilitiesFrom(id, raw),
    local: !!def.local,
  };
  m.paid = m.pricing ? !(prompt === 0 && (completion === 0 || completion === null)) : !!def.paid;
  m.free = !m.paid;
  return m;
}

async function fetchJson(url, { headers = {}, method = 'GET', body, timeoutMs = 20000 } = {}) {
  let res;
  try {
    res = await fetch(url, { method, headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const code = e?.cause?.code || e?.name || '';
    if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ECONNRESET|TimeoutError|Timeout/i.test(String(code) + e.message)) throw new HttpError(502, `Cannot reach ${new URL(url).host} (${code || 'network error'}). Is the service running?`);
    throw new HttpError(502, `Network error contacting ${new URL(url).host}: ${e.message}`);
  }
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  if (!res.ok) {
    const msg = json?.error?.message || json?.message || json?.error || text.slice(0, 300);
    const err = new HttpError(res.status === 401 || res.status === 403 ? 401 : res.status === 429 ? 429 : 502,
      res.status === 401 || res.status === 403 ? `Authentication failed (${res.status}): ${truncate(String(msg), 240)}` : res.status === 429 ? `Rate limited (429): ${truncate(String(msg), 240)}` : `Provider error (${res.status}): ${truncate(String(msg), 300)}`);
    err.providerStatus = res.status; throw err;
  }
  return { json, text, status: res.status };
}

export function providerHeaders(r, extra = {}) {
  const h = { ...extra };
  if (r.apiKey) h.Authorization = `Bearer ${r.apiKey}`;
  if (r.id === 'openrouter') { h['HTTP-Referer'] = 'http://localhost:8787'; h['X-Title'] = 'RenderFlow AI'; }
  return h;
}

export async function discoverModels(id, { refresh = false } = {}) {
  const def = PROVIDER_DEFS[id]; if (!def) throw new HttpError(404, `Unknown provider: ${id}`);
  if (!refresh) {
    const cached = modelCache.get(id);
    if (cached && Date.now() - Date.parse(cached.fetchedAt) < 10 * 60 * 1000) return { ...cached, cached: true, source: 'cache' };
  }
  const r = resolveProvider(id);
  if (!r.baseURL) throw new HttpError(400, 'Add a base URL first');
  if (def.keyRequired && !r.apiKey) throw new HttpError(400, 'Add an API key first (or set the environment variable)');

  let models = [];
  if (def.kind === 'gemini') {
    let pageToken = '', all = [];
    for (let page = 0; page < 5; page++) {
      const url = `${r.baseURL}/models?key=${encodeURIComponent(r.apiKey)}&pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const { json } = await fetchJson(url, { timeoutMs: 20000 });
      all.push(...(json.models || []));
      pageToken = json.nextPageToken || ''; if (!pageToken) break;
    }
    models = all.filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => normalizeModel(id, {
      id: String(m.name || '').replace(/^models\//, ''), name: m.displayName, context_length: m.inputTokenLimit, max_output_tokens: m.outputTokenLimit,
      supported_parameters: ['tools'], available: true, pricing: undefined,
    }, def));
  } else {
    const { json } = await fetchJson(`${r.baseURL}${def.modelsPath || '/models'}`, { headers: providerHeaders(r), timeoutMs: 20000 });
    const arr = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : Array.isArray(json) ? json : [];
    models = arr.map((m) => normalizeModel(id, m, def));
  }
  models = models.filter((m) => m.id && m.available !== false || m.id === 'auto');
  modelCache.set(id, models);
  return { provider: id, models, fetchedAt: new Date().toISOString(), cached: false, source: 'live', count: models.length };
}

export function cachedModels(id) {
  const c = modelCache.get(id);
  return c ? { ...c, cached: true, source: 'cache', count: c.models.length } : null;
}

export function recommendModels(models, task = 'analyze', { allowPaid = false, limit = 8 } = {}) {
  return models
    .filter((m) => allowPaid || !m.paid)
    .filter((m) => m.available !== false)
    .map((m) => { const { score, reasons } = scoreModel(m, task); return { ...m, score, reasons: [...new Set(reasons)].slice(0, 4) }; })
    .filter((m) => m.score > -200)
    .sort((a, b) => b.score - a.score || (b.context || 0) - (a.context || 0) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

/** Pick the best model for a task among all configured providers (and local planner as fallback). */
export async function selectModelForTask(task, { provider = 'auto', model = 'auto', allowPaid = settings.get('allowPaidModels', false) } = {}) {
  const taskPrefs = {
    analyze: { temperature: 0.25, maxTokens: 2600, label: 'Script analysis' },
    storyboard: { temperature: 0.55, maxTokens: 5200, label: 'Storyboard & scene planning' },
    codegen: { temperature: 0.2, maxTokens: 8000, label: 'Scene code generation' },
    repair: { temperature: 0.1, maxTokens: 8000, label: 'Code repair' },
    verify: { temperature: 0.1, maxTokens: 1400, label: 'Output verification' },
  }[task] || { temperature: 0.3, maxTokens: 3000, label: task };

  if (provider && provider !== 'auto') {
    if (provider === 'local') return { engine: 'local', provider: 'local', model: 'local-planner', ...taskPrefs };
    const r = resolveProvider(provider);
    if (!r.configured) throw new HttpError(400, `${r.name} is not connected. Add a key in Provider settings.`);
    let models = cachedModels(provider)?.models || [];
    if (!models.length) models = (await discoverModels(provider)).models;
    let pick;
    if (model && model !== 'auto') {
      pick = models.find((m) => m.id === model);
      if (!pick) throw new HttpError(400, `Model "${model}" is not available from ${r.name}. Refresh models.`);
      if (pick.paid && !allowPaid) throw new HttpError(402, `"${model}" is a paid model. Enable paid models in Settings or pick a free one.`);
    } else {
      pick = recommendModels(models, task, { allowPaid })[0];
      if (!pick) throw new HttpError(400, `No suitable ${allowPaid ? '' : 'free '}model found on ${r.name}.`);
    }
    return { engine: 'ai', provider: pick.provider, model: pick.id, ...taskPrefs };
  }

  // auto: prefer configured AI providers that actually list models; fall back to local planner.
  const order = ['freellmapi', 'ollama', 'openrouter', 'gemini', 'groq', 'openai-compatible', 'openai'];
  for (const pid of order) {
    let r; try { r = resolveProvider(pid); } catch { continue; }
    if (!r.configured) continue;
    if (r.paid && !allowPaid) continue;
    let models = cachedModels(pid)?.models || [];
    if (!models.length) { try { models = (await discoverModels(pid)).models; } catch { continue; } }
    const best = recommendModels(models, task, { allowPaid })[0];
    if (best) return { engine: 'ai', provider: pid, model: best.id, ...taskPrefs };
  }
  return { engine: 'local', provider: 'local', model: 'local-planner', ...taskPrefs };
}

// ---------- chat ----------
function extractContent(json) {
  if (!json) return '';
  if (json.choices?.[0]) {
    const m = json.choices[0].message || {};
    const c = m.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : p.text || p.content || '')).join('');
    if (typeof m.reasoning_content === 'string' && m.reasoning_content) return m.reasoning_content;
  }
  if (Array.isArray(json.candidates) && json.candidates[0]) {
    const parts = json.candidates[0].content?.parts || [];
    return parts.map((p) => p.text || '').join('');
  }
  if (typeof json.content === 'string') return json.content;
  return '';
}

export async function chat({ provider, model, messages, temperature = 0.3, maxTokens = 3000, timeoutMs = 180000, jsonMode = false } = {}) {
  const r = resolveProvider(provider);
  if (!r.configured) throw new HttpError(400, `${r.name} is not connected`);
  const started = Date.now();
  let content = '', usage = null, modelUsed = model;
  if (r.kind === 'gemini') {
    const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const contents = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    const body = { contents, generationConfig: { temperature, maxOutputTokens: maxTokens, ...(jsonMode ? { responseMimeType: 'application/json' } : {}) }, ...(sys ? { systemInstruction: { parts: [{ text: sys }] } } : {}) };
    const { json } = await fetchJson(`${r.baseURL}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(r.apiKey)}`, { method: 'POST', body, timeoutMs });
    content = extractContent(json); usage = json.usageMetadata ? { input: json.usageMetadata.promptTokenCount, output: json.usageMetadata.candidatesTokenCount } : null;
    if (json.candidates?.[0]?.finishReason && json.candidates[0].finishReason !== 'STOP') content += '';
  } else {
    const body = { model, messages, temperature, max_tokens: maxTokens, stream: false };
    const { json } = await fetchJson(`${r.baseURL}/chat/completions`, { method: 'POST', headers: providerHeaders(r), body, timeoutMs });
    content = extractContent(json);
    usage = json.usage ? { input: json.usage.prompt_tokens, output: json.usage.completion_tokens } : null;
    modelUsed = json.model || model;
  }
  if (!content || !content.trim()) throw new HttpError(502, `${r.name} returned an empty response`);
  return { content, provider, model: modelUsed, usage, latencyMs: Date.now() - started };
}

export async function testProvider(id) {
  const r = resolveProvider(id);
  if (!r.configured) throw new HttpError(400, `${r.name} is not connected`);
  const t0 = Date.now();
  if (id === 'ollama') { const res = await discoverModels(id, { refresh: true }); return { ok: true, models: res.count, latencyMs: Date.now() - t0, detail: 'Connected to Ollama' }; }
  if (id === 'gemini') { const res = await discoverModels(id, { refresh: true }); return { ok: true, models: res.count, latencyMs: Date.now() - t0, detail: 'Gemini key accepted, models listed' }; }
  // Minimal real completion on an inexpensive model when possible; otherwise just list models.
  const disc = await discoverModels(id, { refresh: true });
  const free = recommendModels(disc.models, 'analyze', { allowPaid: !!PROVIDER_DEFS[id].paid, limit: 3 });
  let chatTest = null;
  if (free[0] && id !== 'openrouter') {
    try {
      const c = await chat({ provider: id, model: free[0].id, messages: [{ role: 'user', content: 'Reply with the single word: OK' }], maxTokens: 8, temperature: 0, timeoutMs: 30000 });
      chatTest = { ok: true, model: free[0].id, reply: truncate(c.content.trim(), 60) };
    } catch (e) { chatTest = { ok: false, model: free[0].id, error: e.message }; }
  }
  return { ok: true, models: disc.count, latencyMs: Date.now() - t0, detail: `${disc.count} models discovered`, chatTest };
}
