import { projects, closeDb } from '../server/src/db.js';
import { createJob, getJobWithLogs, reconcileStaleJobs } from '../server/src/pipeline/runner.js';
reconcileStaleJobs();
const id = process.argv[2] || 'smk4378186a33';
const kind = process.argv[3] || 'rerender';
const project = projects.get(id);
if (!project) { console.error('no project', id); process.exit(1); }
const job = createJob({ project, kind, options: { resume: true, provider: 'local' } });
console.log('job', job.id, 'project', id, 'kind', kind);
const t0 = Date.now();
for (;;) {
  await new Promise((r) => setTimeout(r, 1500));
  const j = getJobWithLogs(job.id);
  if (j.status !== 'queued' && j.status !== 'running') {
    console.log('status', j.status, 'after', ((Date.now() - t0) / 1000).toFixed(0) + 's');
    for (const l of j.logs) console.log(`[${l.level}] ${l.line.slice(0, 260)}`);
    if (j.result) console.log(JSON.stringify({ renderId: j.result.renderId, videoPath: j.result.videoPath, posterPath: j.result.posterPath, verify: j.result.verify.checks.map((c) => (c.ok ? 'PASS ' : 'FAIL ') + c.name + ' — ' + c.detail), duration: j.result.duration, width: j.result.width, height: j.result.height, size: j.result.size, renderSeconds: j.result.renderSeconds }, null, 1));
    if (j.error) console.log('ERROR', j.error);
    break;
  }
}
closeDb(); process.exit(0);

