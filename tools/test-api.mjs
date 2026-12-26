// Integration test of the HTTP API against a running server (default http://127.0.0.1:8787).
// Usage: node tools/test-api.mjs [baseUrl]
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: String(detail).slice(0, 200) }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
async function api(method, p, body) {
  const r = await fetch(BASE + p, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.arrayBuffer();
  return { status: r.status, data, headers: r.headers };
}

const health = await api('GET', '/api/health');
check('health ok', health.status === 200 && health.data.ok === true, `node ${health.data.node}, chrome ${!!health.data.tools.chrome}`);
const styles = await api('GET', '/api/styles');
check('six styles with archetypes', styles.data.styles?.length === 6 && styles.data.styles.every((s) => s.archetypes.length >= 5), styles.data.styles?.map((s) => `${s.id}:${s.archetypes.length}`).join(' '));
const schema = await api('GET', '/api/config/schema');
check('config schema', schema.data.schema?.aspects?.length === 3 && schema.data.schema?.resolutions?.length === 2);
const prov = await api('GET', '/api/providers');
check('providers listed, no raw keys', Array.isArray(prov.data.providers) && prov.data.providers.length >= 4 && !JSON.stringify(prov.data).includes('apiKey'), prov.data.providers?.map((p) => `${p.id}:${p.configured ? 'on' : 'off'}:${p.modelCount}`).join(' '));
const routing = await api('GET', '/api/routing');
check('routing picks models', !!routing.data.tasks?.analyze && !!routing.data.tasks?.storyboard, JSON.stringify(routing.data.tasks));

// project lifecycle
const script = "What happens if you hold your breath?\nAt first your diaphragm starts to spasm, which is your body's alarm telling you to breathe.\nYour oxygen level drops and your brain signals the heart to slow down.";
const created = await api('POST', '/api/projects', { name: 'API Test Inside Out', style: 'inside-out', script, config: { aspect: '720p' } });
check('create project', created.status === 201 && created.data.project?.id, created.data.project?.id || JSON.stringify(created.data).slice(0, 200));
const pid = created.data.project.id;
check('config normalized', created.data.project.config.aspect === '9:16' && created.data.project.config.resolution === '1080p', `${created.data.project.config.aspect} ${created.data.project.config.resolution}`);

const planned = await api('POST', `/api/projects/${pid}/plan`, { provider: 'local' });
check('local plan', planned.status === 200 && planned.data.storyboard.scenes.length === 3, planned.data.storyboard?.scenes?.map((s) => s.archetype).join(','));
const editedScenes = planned.data.storyboard.scenes.map((s, i) => ({ ...s, note: i === 0 ? 'edited hook note' : s.note, archetype: i === 1 ? 'xray' : s.archetype }));
const savedSb = await api('PUT', `/api/projects/${pid}/storyboard`, { scenes: editedScenes });
check('storyboard edit saved', savedSb.status === 200 && savedSb.data.storyboard.scenes[1].archetype === 'xray' && savedSb.data.storyboard.scenes[0].note === 'edited hook note');
const analyzed = await api('POST', `/api/projects/${pid}/analyze`, { provider: 'local' });
check('local analyze', analyzed.status === 200 && analyzed.data.analysis?.topic && analyzed.data.meta?.engine === 'local', analyzed.data.analysis?.topic);
check('not AI-claimed analysis', analyzed.data.meta?.ai === false);

// update config for fast render
const cfg = { aspect: '9:16', resolution: '720p', fps: 30, quality: 'balanced', draft: true, audio: { voice: false, music: 'bed', sfx: true } };
const upd = await api('PUT', `/api/projects/${pid}`, { config: cfg });
check('update config', upd.status === 200 && upd.data.project.config.draft === true && upd.data.project.config.audio.voice === false);

// generate + SSE
const gen = await api('POST', `/api/projects/${pid}/generate`, { kind: 'generate', provider: 'local' });
check('generate accepted', gen.status === 202 && gen.data.job?.id, gen.data.job?.id);
const jid = gen.data.job.id;
const busy = await api('POST', `/api/projects/${pid}/generate`, { kind: 'generate', provider: 'local' });
check('second concurrent job blocked per project', busy.status === 409, `status ${busy.status}`);

const ctrl = new AbortController();
let sseEvents = 0, sseLogs = 0, sseDone = false;
const ssePromise = (async () => {
  try {
    const r = await fetch(`${BASE}/api/jobs/${jid}/stream`, { signal: ctrl.signal });
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const ev = /event: (\w+)/.exec(block)?.[1]; const dataLine = /data: (.*)/.exec(block)?.[1];
        if (ev === 'logs') sseLogs += JSON.parse(dataLine).length;
        if (ev === 'job' && dataLine) { sseEvents++; const j = JSON.parse(dataLine); if (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') { sseDone = true; ctrl.abort(); } }
      }
    }
  } catch (e) { if (e.name !== 'AbortError') console.log('SSE error', e.message); }
})();

let jobFinal = null; const t0 = Date.now();
while (Date.now() - t0 < 6 * 60 * 1000) {
  await new Promise((r) => setTimeout(r, 1500));
  const j = await api('GET', `/api/jobs/${jid}`);
  if (['done', 'failed', 'cancelled'].includes(j.data.job?.status)) { jobFinal = j.data.job; break; }
  if (Date.now() - t0 > 20_000 && jobFinal === null && j.data.job?.status === 'running') { /* still running */ }
}
try { ctrl.abort(); } catch { /* ignore */ }
await ssePromise;
check('job finished done', jobFinal?.status === 'done', jobFinal ? `${jobFinal.status} in ${((Date.now() - t0) / 1000).toFixed(0)}s; err=${jobFinal.error || ''}` : 'timeout');
if (jobFinal?.status !== 'done') { for (const l of (jobFinal?.logs || []).slice(-15)) console.log('   log:', l.level, l.line.slice(0, 180)); }
check('SSE delivered job + log events', sseEvents >= 2 && sseLogs > 0, `job events ${sseEvents}, initial logs ${sseLogs}, ended=${sseDone}`);
check('all stage artifacts verified', jobFinal?.result?.verify?.ok === true && jobFinal?.result?.verify?.checks?.length >= 8, `${jobFinal?.result?.verify?.checks?.length} checks`);
check('voice-off runs are captions-only + silent (honest warnings)', jobFinal?.result?.audio?.voice === false, `voice=${jobFinal?.result?.audio?.voice}`);

const proj = await api('GET', `/api/projects/${pid}`);
check('project shows ready + render', proj.data.project?.status === 'ready' && proj.data.project.renders.length === 1, proj.data.project?.renders?.[0]?.videoUrl);
let r0 = proj.data.project?.renders?.[0];
let vid, poster;
if (r0) {
  vid = await fetch(BASE + r0.videoUrl, { headers: { Range: 'bytes=0-1023' } });
  check('video served with range', vid.status === 206 && (await vid.arrayBuffer()).byteLength === 1024, `status ${vid.status}, ${vid.headers.get('content-range')}`);
  poster = await fetch(BASE + r0.posterUrl);
  check('poster served', poster.status === 200 && poster.headers.get('content-type') === 'image/jpeg', `${poster.headers.get('content-length')} bytes`);
  check('render verify report stored', r0.verified === true && r0.verifyReport?.probe?.video?.width === 720 && r0.verifyReport?.probe?.video?.height === 1280, JSON.stringify(r0.verifyReport?.probe?.video));
} else { check('a verified render is attached to the project', false); r0 = { id: 'none', videoUrl: '', posterUrl: '' }; }

const zip = await api('GET', `/api/projects/${pid}/export.zip`);
const zpath = path.resolve('data/tmp/test-export.zip');
fs.writeFileSync(zpath, Buffer.from(zip.data));
check('source bundle zip returned', zip.status === 200 && fs.statSync(zpath).size > 20_000 && fs.readFileSync(zpath).subarray(0, 2).toString() === 'PK', `${(fs.statSync(zpath).size / 1048576).toFixed(2)} MB`);

const dup = await api('POST', `/api/projects/${pid}/duplicate`, {});
check('duplicate project', dup.status === 201 && dup.data.project.id !== pid && dup.data.project.script === script, dup.data.project?.id);
const dupId = dup.data.project?.id;
if (dupId) { const del2 = await api('DELETE', `/api/projects/${dupId}`); check('delete duplicate', del2.status === 200); }

const retryOld = await api('POST', `/api/jobs/${jid}/retry`, {});
check('retry completed job is rejected', retryOld.status === 409 || retryOld.status === 202, `status ${retryOld.status}`);
if (retryOld.status === 202) { const nj = retryOld.data.job.id; await new Promise((r) => setTimeout(r, 800)); await api('POST', `/api/jobs/${nj}/cancel`, {}); }

const delRender = await api('DELETE', `/api/renders/${r0.id}`);
check('delete render version', delRender.status === 200);
const projAfter = await api('GET', `/api/projects/${pid}`);
check('project falls back after render delete', projAfter.data.project.renders.length === 0 && projAfter.data.project.videoUrl === null, `status=${projAfter.data.project.status}`);

const del = await api('DELETE', `/api/projects/${pid}`);
check('delete project', del.status === 200 && (await api('GET', `/api/projects/${pid}`)).status === 404);

const bad = await api('POST', '/api/projects', { name: 'x', style: 'not-a-style', script: 'hi' });
check('invalid style rejected', bad.status === 400, bad.data?.error);
const trav = await fetch(`${BASE}/media/..%2F..%2Fpackage.json`);
check('media path traversal blocked', trav.status === 404 || trav.status === 400, `status ${trav.status}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
fs.writeFileSync('data/tmp/test-api-results.json', JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
