// Trigger a generate job for an existing project through the HTTP API and follow it to completion.
const BASE = process.env.RF_BASE || 'http://127.0.0.1:8787';
const id = process.argv[2]; const kind = process.argv[3] || 'generate';
const cfgArg = process.argv[4] ? JSON.parse(process.argv[4]) : null;
const provider = process.argv[5] || 'auto';
const j = async (m, p, b) => { const r = await fetch(BASE + p, { method: m, headers: b ? { 'Content-Type': 'application/json' } : undefined, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const body = { kind, provider };
if (cfgArg) body.config = cfgArg;
const g = await j('POST', `/api/projects/${id}/generate`, body);
if (g.status >= 300) { console.error('generate failed', g.status, JSON.stringify(g.data)); process.exit(1); }
const jid = g.data.job.id; console.log('job', jid, 'project', id, 'kind', kind);
const t0 = Date.now(); let last = '';
for (;;) {
  await new Promise((r) => setTimeout(r, 2000));
  const r = await j('GET', `/api/jobs/${jid}`);
  const job = r.data.job; if (!job) { console.log('job vanished'); process.exit(1); }
  const sig = `${job.status}|${job.stage}|${Math.round(job.progress)}|${job.logs.length}`;
  if (sig !== last) { last = sig; console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${job.status} ${job.stage} ${job.progress}% eta=${job.etaSec ?? '-'} logs=${job.logs.length}`); }
  if (['done', 'failed', 'cancelled'].includes(job.status)) {
    for (const l of job.logs.filter((l) => /\[analyze\]|\[storyboard\]|\[validate\]|\[render\]|\[post\]|\[verify\]|Done:|failed|FAIL/.test(l.line))) console.log(`  [${l.level}] ${l.line.slice(0, 240)}`);
    if (job.result) console.log(JSON.stringify({ renderId: job.result.renderId, video: job.result.videoPath, duration: job.result.duration, size: job.result.size, verifyOk: job.result.verify?.ok, checks: job.result.verify?.checks?.map((c) => (c.ok ? 'PASS ' : 'FAIL ') + c.name), storyboard: job.result.storyboard, repair: job.result.repair, warnings: job.result.warnings, renderSeconds: job.result.renderSeconds }, null, 1));
    if (job.error) console.log('ERROR', job.error);
    process.exit(job.status === 'done' ? 0 : 1);
  }
  if (Date.now() - t0 > 40 * 60 * 1000) { console.log('TIMEOUT'); process.exit(2); }
}
