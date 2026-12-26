import { jobs, closeDb } from '../server/src/db.js';
const j = jobs.get('job_e393ad8deba9');
console.log('status', j?.status, 'stage', j?.stage);
const logs = jobs.logsAll('job_e393ad8deba9');
for (const l of logs) console.log(`[${l.level}] ${String(l.line).slice(0, 160)}`);
closeDb();
