// Source bundle export: zips the project's runnable folder + metadata.
import fs from 'node:fs';
import path from 'node:path';
import { makeZip } from '../zip.js';
import { readJson, nowIso } from '../util.js';
import { normalizeConfig } from './options.js';

const SKIP_FILES = new Set(['checkpoint.json', '.scaffold.json', 'render.mp4']);
const SKIP_DIRS = new Set(['node_modules', '.git']);
const MAX_FILE = 60 * 1024 * 1024;
const MAX_TOTAL = 220 * 1024 * 1024;

export function buildZip(project, { dataDir }) {
  const dir = path.join(dataDir, 'projects', project.id);
  const entries = [];
  let total = 0;
  const skipped = [];
  const walk = (abs, rel) => {
    let list;
    try { list = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const ent of list) {
      const childAbs = path.join(abs, ent.name);
      const childRel = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        walk(childAbs, childRel);
      } else if (ent.isFile()) {
        if (SKIP_FILES.has(childRel) || /^renders\/test/.test(childRel)) continue;
        let st; try { st = fs.statSync(childAbs); } catch { continue; }
        if (st.size > MAX_FILE || total + st.size > MAX_TOTAL) { skipped.push(`${childRel} (${(st.size / 1048576).toFixed(1)} MB)`); continue; }
        try { entries.push({ name: `project/${childRel}`, data: fs.readFileSync(childAbs), mtime: st.mtime }); total += st.size; } catch { skipped.push(childRel); }
      }
    }
  };
  walk(dir, '');

  const meta = {
    app: 'RenderFlow AI', exportedAt: nowIso(), id: project.id, name: project.name, style: project.style,
    duration: project.duration, renderedAt: project.updatedAt, config: normalizeConfig(project.style, project.config),
    storyboard: project.storyboard ? { analysis: project.storyboard.analysis, scenes: project.storyboard.scenes, scenesMeta: project.storyboard.scenesMeta } : null,
    files: 'project/ is a complete faceless-shorts project: open index.html through a local web server or run "node tools/capture.mjs preview" inside project/ (needs the faceless-shorts Python environment for server-side tools; the in-browser preview only needs the files).',
    skipped,
  };
  entries.push({ name: 'renderflow.json', data: JSON.stringify(meta, null, 2) });
  entries.push({
    name: 'README.txt',
    data: [
      `RenderFlow AI — source export for "${project.name}"`,
      `Style: ${project.style} · exported ${nowIso()}`,
      '',
      'Contents',
      '  project/        the full runnable style project (index.html, src/, tools/, fonts/, vendor/, data/, script.json)',
      '  project/script.json   narration script + voice/music settings used for the timing',
      '  project/src/shots.js  the generated scene choreography that drives the original engine',
      '  project/renders/final.mp4 + poster.jpg + verify.json   the exported film and its verification report (if a render exists)',
      '  renderflow.json       project settings, analysis and storyboard plan',
      '',
      skipped.length ? `Files skipped for size: ${skipped.join(', ')}` : 'No files were skipped.',
      '',
    ].join('\n'),
  });
  const buffer = makeZip(entries);
  const slug = String(project.name || 'project').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project';
  return { buffer, name: `${slug}-${project.id}-source.zip`, count: entries.length, bytes: buffer.length };
}
