// CLI smoke test for the whole pipeline (no web UI involved).
// Usage: node tools/smoke.mjs "<style>" [--voice=1] [--aspect=9:16] [--res=1080p] [--quality=balanced] [--provider=local] [--draft=1] [--delete=1]
import { projects, jobs, closeDb } from '../server/src/db.js';
import { createJob, getJobWithLogs } from '../server/src/pipeline/runner.js';
import { normalizeConfig } from '../server/src/pipeline/options.js';
import { getStyle } from '../server/src/styles.js';
import { newId } from '../server/src/util.js';

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || '1']; }));
const styleId = args.find((a) => !a.startsWith('--')) || 'inside-out';
const style = getStyle(styleId);
if (!style) { console.error('unknown style', styleId); process.exit(1); }

const SCRIPTS = {
  'inside-out': "What happens if you swallow your gum? Well, it slides down your throat and lands right in your stomach, where strong acid gets to work on it. The sugar and flavor dissolve pretty quickly, but the gum base is a different story. It's a rubbery polymer, and your body simply can't break it down. So does it stay there for seven years? No. Your gut moves it along like anything else you swallow, and it comes out the other end in a few days. Only a giant wad, swallowed again and again, could ever cause a blockage.",
  'stick-story': "Your hotel room is on fire and the hallway is full of smoke. Stay low and feel the door before you open it. If the door is hot, do not open it. Seal the gap under the door with wet towels and call the front desk. If the door is cool, open it slowly and crawl toward the stairs. Never take the elevator. If smoke blocks the stairs, go back to your room and wave a flashlight from the window.",
  'paper-atlas': "In 1886 the Statue of Liberty was not yet finished, but her torch already crossed the Atlantic in pieces. The French ship Isere carried 350 individual parts packed into crates. Meanwhile, Americans were still raising money for the pedestal on Bedloe's Island. Joseph Pulitzer offered to print every donor's name in his newspaper, and thousands of readers sent in pennies. The statue was dedicated in October 1886.",
  'night-file': "The corridor camera in room 3 stopped recording at 2:14 in the morning. Four minutes later, the door was found open and the hallway was empty. Police circled three details on the case file: a wet footprint, a missing keycard, and a clock that was eight minutes fast. The night manager said nobody left the building. But the stairwell door had been propped open with a folded newspaper.",
  'deep-dive': "What happens if you hold your breath for ten minutes? At first your diaphragm starts to spasm, which is your body's alarm telling you to breathe. Your oxygen level drops and your brain signals the heart to slow down. CO2 builds up in your blood and triggers an overwhelming urge to inhale. Most people black out before serious damage. The danger comes when someone holds their breath in water and loses consciousness.",
  'tall-tale': "In 1962 a man in Iowa mailed a box of envelopes to himself. Each envelope contained nothing but a single brick. The post office had no rule against it, so the packages kept arriving one by one. The local postmaster was baffled. Then a clerk noticed the boxes were addressed to the same house, written in the same handwriting, and paid for with stamps. The man finally admitted he was testing the mail truck's shocks for a wager.",
};

const text = SCRIPTS[styleId] || SCRIPTS['inside-out'];
const cfg = normalizeConfig(styleId, {
  aspect: flags.aspect || '9:16', resolution: flags.res || '720p', fps: Number(flags.fps || 30), quality: flags.quality || 'balanced', draft: flags.draft === '1',
  audio: { voice: flags.voice !== '0', voiceName: style.voice, speed: style.defaults.speed, music: style.music === 'bounce' ? 'bed' : style.music, sfx: true },
});
const id = 'smk' + newId().slice(0, 10).toLowerCase().replace(/[^a-z0-9]/g, '');
const project = projects.create({ id, name: 'Smoke ' + style.name, style: styleId, script: text, config: cfg });
const job = createJob({ project, kind: 'generate', options: { provider: flags.provider || 'local', model: 'auto' } });
console.log('job', job.id, 'project', id);
let last = null;
const t0 = Date.now();
for (;;) {
  await new Promise((r) => setTimeout(r, 1500));
  const j = getJobWithLogs(job.id);
  const sig = `${j.status}|${j.stage}|${Math.round(j.progress)}|${j.logs.length}`;
  if (sig !== last) {
    last = sig;
    console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${j.status} stage=${j.stage} progress=${j.progress}% eta=${j.etaSec ?? '-'}s logs=${j.logs.length}`);
  }
  if (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') {
    console.log('--- logs ---');
    for (const l of j.logs.slice(-60)) console.log(`[${l.level}] ${l.line}`);
    console.log('--- result ---');
    console.log(JSON.stringify(j.status === 'done' ? { renderId: j.result.renderId, videoPath: j.result.videoPath, posterPath: j.result.posterPath, duration: j.result.duration, width: j.result.width, height: j.result.height, size: j.result.size, verifyOk: j.result.verify.ok, checks: j.result.verify.checks.map((c) => `${c.ok ? 'PASS' : 'FAIL'} ${c.name}`), warnings: j.result.warnings, storyboard: j.result.storyboard, renderSeconds: j.result.renderSeconds } : { error: j.error }, null, 2));
    if (flags.delete === '1') {
      const { rmrf } = await import('../server/src/util.js');
      const { projectDir } = await import('../server/src/util.js');
      rmrf(projectDir(id));
      projects.remove(id);
      console.log('deleted');
    }
    break;
  }
  if (Date.now() - t0 > 30 * 60 * 1000) { console.log('TIMEOUT'); process.exit(2); }
}
closeDb();
process.exit(0);
