// Project scaffolding: copies the untouched style example (engine + tools + fonts + vendor) into a project dir.
import fs from 'node:fs';
import path from 'node:path';
import { SKILL_DIR } from '../config.js';
import { projectDir, readJson, writeJson, exists } from '../util.js';

const CAPTION_PATCH_FROM = 'export function drawCaption(t) {';
const CAPTION_PATCH_TO = 'export function drawCaption(t) {\n  if (typeof location !== \'undefined\' && /[?&]nocaps=1/.test(location.search)) return;';

/** Add a URL-controlled captions-off guard inside the COPIED project's captions module (engine stays untouched). */
function patchCaptionsToggle(dir) {
  const f = path.join(dir, 'src', 'core', 'captions.js');
  try {
    let s = fs.readFileSync(f, 'utf8');
    if (s.includes('nocaps=1')) return true;
    if (!s.includes(CAPTION_PATCH_FROM)) return false;
    s = s.replace(CAPTION_PATCH_FROM, CAPTION_PATCH_TO);
    fs.writeFileSync(f, s);
    return true;
  } catch { return false; }
}

export function scaffoldProject(projectId, styleId, { force = false } = {}) {
  const dir = projectDir(projectId);
  const src = path.join(SKILL_DIR, 'styles', styleId, 'example');
  if (!exists(src)) throw new Error(`Style example not found: ${styleId}`);
  const marker = readJson(path.join(dir, '.scaffold.json'));
  const needCopy = force || !marker || marker.styleId !== styleId || !exists(path.join(dir, 'index.html'));
  if (needCopy) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const skipTop = new Set(['data', 'renders', 'review']);
    fs.cpSync(src, dir, {
      recursive: true,
      filter: (s) => {
        const rel = path.relative(src, s).replace(/\\/g, '/');
        if (!rel) return true;
        const top = rel.split('/')[0];
        if (skipTop.has(top)) return false;
        return true;
      },
    });
    for (const d of ['data', 'renders', 'review']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    patchCaptionsToggle(dir);
    writeJson(path.join(dir, '.scaffold.json'), { styleId, scaffoldedAt: new Date().toISOString(), source: 'engine/styles/' + styleId + '/example' });
  }
  return dir;
}

export function cleanAudioArtifacts(dir) {
  for (const f of ['lines.json', 'words.json', 'words.txt', 'narration.wav', 'mix.wav', 'cues.json', 'timing.json']) {
    try { fs.rmSync(path.join(dir, 'data', f), { force: true }); } catch { /* ignore */ }
  }
}
