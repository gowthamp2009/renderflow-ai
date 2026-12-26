// Night File 3D compiler: emits src/shots.js for the original dark 3D mystery engine.
// Reuses the style's sets3d (corridor, houseNight, caseWall), Human (face:false) with witness/subject
// materials and the kit's 2D props (caseFile, dateStamp, redCircle, redacted, filmLook).
import { cleanWord, cleanText, header } from './_util.js';

export const archetypes = {
  corridor: 'Dark 3D corridor with one ceiling light: the glowing red SUBJECT walks toward the camera. Uses: pill (typewriter line 1, e.g. date/place <= 22 chars), date (red second line <= 26 chars), keyword (word where the subject stops/stares).',
  house: 'Night 3D house with one lit window and a streetlight; the subject stands outside. Uses: pill (typed line 1), date (red line 2), keyword (word where something shifts).',
  insert: '2D paper document insert over a dark blurred corridor: typed lines and a red circle. Uses: label (heading on paper <= 20 chars), pill (main typed line <= 18 chars), pill2 (second typed line <= 18 chars), date (red stamp line <= 22 chars), keyword (word that gets circled).',
  casewall: '3D cork case wall with pinned photos and red string; a red hand-drawn circle appears. Uses: pill (typed line 1), date (red line 2), keyword (word where the red circle draws), label (set to "circle" for a big centre circle, else photos).',
  dossier: '3D case wall behind a manila case folder that slams down, UNSOLVED stamped. Uses: pill (case number <= 20 chars), label (stamp text default UNSOLVED), keyword (word when the stamp hits).',
  outro: 'Closing dossier: folder slams down, final red typewriter lines type on. Uses: pill (line 1 <= 20 chars), date (red line 2), label (case number <= 20 chars).',
};

export function generateShotsJs({ title, scenes, options = {} }) {
  const plan = scenes.map((s, i) => ({
    line: Number.isInteger(s.line) ? s.line : i, archetype: String(s.archetype || 'corridor'),
    note: cleanText(s.note || '', 140, { upper: false }),
    pill: cleanWord(s.pill || '', 30), pill2: cleanWord(s.pill2 || '', 26), date: cleanWord(s.date || '', 30), label: cleanWord(s.label || '', 24),
    keyword: cleanWord(s.keyword || '', 16),
  }));
  const INT = Number(options.intensity ?? 1).toFixed(2);
  return `${header('night-file', title, 'Night File 3D')}import * as THREE from 'three';
import { ctx, setCtx, clamp, lerp, seg, eo, eio, eob, rr } from './core/lib.js';
import { L, Wd, T } from './core/timing.js';
import { camera } from './core/engine.js';
import { Human } from './core/human.js';
import * as SETS from './core/sets3d.js';
import * as K from './core/kit.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z), lerpV = (a, b, k) => a.clone().lerp(b, k);
const NIGHT = { exposure: 1.25, bloom: 0.85, bloomThreshold: 0.55, vignette: 0.6, grain: 0.05, warm: 0 };
const PLAN = ${JSON.stringify(plan, null, 1)};

/** paper insert drawn in 2D: lines = [[text, sizePx, colour, dy]] */
function paper(x, y, w, h, rot, lines, sc = 1) {
  if (sc <= 0) return; ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(sc, sc); ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 40;
  rr(-w / 2, -h / 2, w, h, 6); ctx.fillStyle = K.P.paper; ctx.fill(); ctx.shadowBlur = 0; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  lines.forEach(([txt, size, col, dy]) => { ctx.font = \`700 \${size}px FreeMono\`; ctx.fillStyle = col || K.P.ink; ctx.fillText(txt, -w / 2 + 40, -h / 2 + dy); });
  ctx.restore();
}

export function buildShots(E) {
  const S = [], CUES = [], add = (o) => (S.push(o), o), cue = (t, type, o = {}) => CUES.push({ t: +t.toFixed(3), type, ...o });
  const cut = (i) => (i === 0 ? 0 : L(i) - 0.08);
  const at = (w, i, st, d, frac = 0.5) => { if (!w) return d * frac; try { return clamp(Wd(String(w).split(' ')[0], i) - st - 0.05, 0.15, Math.max(0.25, d - 0.15)); } catch { return d * frac; } };
  const cam = camera(34);

  // ── the world (original sets3d) ──────────────────────────────────────────
  const COR = SETS.corridor(), HS = SETS.houseNight();
  const CW = SETS.caseWall([0, 1, 2].map((k2) => { const c = document.createElement('canvas'); c.width = 360; c.height = 420; const g = c.getContext('2d'), prev = ctx; setCtx(g); g.fillStyle = '#D8CFBA'; g.fillRect(0, 0, 360, 420); g.save(); g.translate(180, 210); g.scale(1.5, 1.5); K.polaroid(0, 0, 1, 0, ['glow', 'house', 'dark'][k2]); g.restore(); setCtx(prev); return c; }));
  const person = (kind) => { const h = new Human({ face: false }); h.setAllMaterial(kind === 'subject' ? SETS.subjectMat() : SETS.witnessMat()); return h; };
  const subject = person('subject'), witness = person('witness');
  const inScene = {};                        // a Human group can only have one parent; add on demand
  const put = (h, scene) => { if (h.group.parent !== scene) scene.add(h.group); };
  const show = (scene, h) => { put(h, scene); h.group.visible = true; };
  const hide = (h) => { h.group.visible = false; };
  const render = (scene, focusP, extra = {}) => { if (cam.fov !== (extra.fov || 34)) { cam.fov = extra.fov || 34; cam.updateProjectionMatrix(); } E.render(scene, cam, { ...NIGHT, focus: cam.position.distanceTo(focusP), aperture: 0.0012 * INTENSITY, ...extra }); };

  PLAN.forEach((Q, i) => {
    const st = cut(i), d = (i < T.lines.length - 1 ? (L(i + 1) - 0.08) : T.dur) - st, id = 'S' + String(i + 1).padStart(2, '0');
    const hit = at(Q.keyword, i, st, d, 0.45);

    if (Q.archetype === 'house') {
      add({ id, at: st, note: Q.note || 'night house, one lit window, subject outside', draw(lt, d, t, blit) {
        hide(subject); hide(witness); show(HS.scene, subject); HS.update(t);
        const z = lerp(-2.6, -3.35, eio(clamp(lt / d)));
        subject.group.position.set(lerp(-0.7, 0.2, clamp(lt / d)), 0, z); subject.group.rotation.y = 0;
        if (lt < hit) subject.walk(lt * 4.4, 0.55); else subject.pose({ head: [4, 18 * Math.sin(clamp((lt - hit) * 2.2, 0, 1) * Math.PI), 0], shL: [8, 0, 7], shR: [8, 0, 7] });
        cam.position.copy(lerpV(V3(0.9, 1.75, 4.6), V3(0.45, 1.6, 3.3), eio(clamp(lt / d)))); cam.lookAt(0.1, 1.35, -4.2); render(HS.scene, subject.group.position.clone().add(V3(0, 1.2, 0)));
        blit(); if (Q.pill) K.dateStamp(Q.pill, Q.date || '', clamp(lt / 1.2), 80, 260);
      } });
      cue(st, 'whoosh', { gain: 0.5 }); if (Q.pill) cue(st + 0.5, 'tock', { gain: 0.35 }); cue(st + hit, 'thud', { gain: 0.4 });
      return;
    }

    if (Q.archetype === 'insert') {
      add({ id, at: st, note: Q.note || 'paper insert over dark corridor', draw(lt, d, t, blit) {
        hide(subject); hide(witness); cam.position.set(0.2, 1.5, 0.8); cam.lookAt(0, 1.15, -8); render(COR.scene, V3(0, 1, -3), { aperture: 0.014, maxblur: 0.018, exposure: 0.85, bloom: 0.4 });
        ctx.save(); ctx.globalAlpha = 0.35; ctx.fillStyle = '#05070B'; ctx.fillRect(0, 0, 1080, 1920); ctx.restore(); blit();
        const k = eo(clamp(lt / 0.5));
        const lines = [];
        if (Q.label) lines.push(['— ' + Q.label + ' —', 34, K.P.redDeep, 70]);
        if (Q.pill) lines.push([Q.pill, 66, null, 170]);
        if (Q.pill2) lines.push([Q.pill2, 66, null, 250]);
        lines.push(['████████████████', 34, '#6A6458', 336]); lines.push(['██████  ████████', 34, '#6A6458', 386]);
        if (Q.date) lines.push([Q.date, 40, K.P.red, 450]);
        paper(540, lerp(1060, 860, k), 860, 500, -0.035, lines, k);
        if (lt > hit) K.redCircle(540, lerp(1060, 860, k) + 208, 340, 50, seg(lt, hit, hit + 0.5));
        K.dateStamp(Q.pill || Q.label || '', Q.date || '', lt > hit ? 1 : clamp(lt / 1.2) * 0.62, 250, 1010);
      } });
      cue(st, 'whoosh', { gain: 0.5 }); cue(st + 0.1, 'tock', { gain: 0.35 }); cue(st + hit, 'slide', { dur: 0.5, gain: 0.45 });
      return;
    }

    if (Q.archetype === 'casewall') {
      add({ id, at: st, note: Q.note || 'case wall, red circle, typed date', draw(lt, d, t, blit) {
        cam.position.copy(lerpV(V3(0.5, 0.35, 9.4), V3(0.25, 0.2, 7.0), eio(clamp(lt / d)))); cam.lookAt(0, 0.2, 0); render(CW.scene, V3(0, 0.2, 0), { bloom: 0.4 });
        blit();
        if (Q.label === 'CIRCLE') { K.redCircle(540, 880, 330, 250, lt > hit ? seg(lt, hit, hit + 0.6) : 0); }
        else if (Q.pill) paper(540, 1560, 820, 250, 0.02, [[Q.pill, 52, null, 100], [Q.date || '', 40, K.P.red, 180]], eob(seg(lt, 0.1, 0.4)));
        if (Q.label && Q.label !== 'CIRCLE') K.dateStamp(Q.label, Q.date || '', clamp(lt / 1.4), 80, 260);
        else if (Q.pill) K.dateStamp(Q.pill, Q.date || '', clamp(lt / 1.4), 80, 260);
      } });
      cue(st, 'whoosh', { gain: 0.5 }); cue(st + 0.2, 'tock', { gain: 0.35 }); cue(st + hit, 'slide', { dur: 0.6, gain: 0.4 });
      return;
    }

    if (Q.archetype === 'dossier' || Q.archetype === 'outro') {
      add({ id, at: st, note: Q.note || 'case file slams down, UNSOLVED stamp', draw(lt, d, t, blit) {
        cam.position.set(0.1, 0.12, 6.4); cam.lookAt(0, 0.1, 0); render(CW.scene, V3(0, 0, 0), { bloom: 0.4, aperture: 0.01, maxblur: 0.014, exposure: 0.9 });
        blit();
        const slam = eob(seg(lt, 0, 0.42)), stamp = lt > hit ? seg(lt, hit, hit + 0.25) : 0;
        K.caseFile(540, lerp(1560, 880, slam), 1.3, Q.label || Q.pill || 'CASE NO. 71-305', stamp, -0.04);
        if (Q.pill) K.dateStamp(Q.pill, Q.date || '', lt > hit ? 1 : clamp(lt / 1.2) * 0.6, 250, 560);
        if (Q.archetype === 'outro') { const g = ctx.createRadialGradient(540, 900, 260, 540, 960, 1200); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.72)'); ctx.fillStyle = g; ctx.fillRect(0, 0, 1080, 1920); }
      } });
      cue(st, 'whoosh', { gain: 0.6 }); cue(st + 0.38, 'thud', { gain: 0.5 }); cue(st + hit, 'slam', { gain: 0.85 });
      return;
    }

    // default: corridor — the subject walks up the dark corridor toward camera
    add({ id, at: st, note: Q.note || 'subject walks up the corridor toward us', draw(lt, d, t, blit) {
      hide(subject); hide(witness); show(COR.scene, subject); COR.update(t);
      const walkK = eio(clamp(lt / d)), stop = lt > hit;
      subject.group.rotation.y = 0; subject.group.position.set(lerp(-0.25, 0.25, walkK), 0, lerp(-7.4, -2.9, walkK));
      if (!stop) subject.walk(lt * 5.2, 0.8); else { subject.pose({ head: [2, 6 * Math.sin(lt * 1.6), 0], shL: [6, 0, 7], shR: [6, 0, 7], spine: [2, 0, 0] }); subject.hips.position.y = 0.93; }
      cam.position.copy(lerpV(V3(0.3, 1.6, 1.6), V3(0.12, 1.48, 0.2), eio(clamp(lt / d)))); cam.lookAt(0, 1.2, -6); render(COR.scene, subject.group.position.clone().add(V3(0, 1.2, 0)));
      blit(); if (Q.pill) K.dateStamp(Q.pill, Q.date || '', clamp(lt / 1.3), 80, 280);
      if (lt > hit) { const g = ctx.createRadialGradient(540, 860, 300, 540, 960, 1250); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.55)'); ctx.fillStyle = g; ctx.fillRect(0, 0, 1080, 1920); }
    } });
    cue(st, 'whoosh', { gain: 0.5 }); if (Q.pill) cue(st + 0.4, 'tock', { gain: 0.35 }); cue(st + hit, 'thud', { gain: 0.35 });
  });

  return { shots: S, cues: CUES };
}
`;
}
