// Deep Dive 3D compiler: emits buildShots(E) for the original 3D body/science engine.
// Reuses sets.js (kitchen, xrayStage, insides, vessel, xrayMaterial), Human poses and look2d overlays.
import { cleanWord, cleanText, header } from './_util.js';

export const archetypes = {
  hook: 'Face close-up in the warm kitchen: the hero takes a big inhale and holds it, wide eyes. Optional pill (short text <= 20 chars).',
  kitchen: 'Medium orbit of the hero standing in the sunlit kitchen. Uses: pill (counter or short label <= 20 chars), keyword (word where the hero reacts), label (optional small label).',
  xray: 'Glowing cyan 3D x-ray of the torso with skeleton and organs; camera pushes in. Uses: label (organ/target tag <= 16 chars, e.g. "LUNGS: FULL"), pill (optional), keyword (word where the label pops).',
  blood: 'Macro fly-through of a blood vessel with bright red blood cells. Uses: pill (short label <= 20 chars, e.g. "OXYGEN ✓").',
  inside: 'Inside the blood vessel: grey CO2 bubbles fill the stream and the cells darken. Uses: pill (short label <= 18 chars, e.g. "CO₂ ↑").',
  alarm: 'X-ray torso turns from cyan to pulsing red like an alarm. Uses: pill (short alarm label <= 20 chars, e.g. "CO₂ ALARM"), label (optional).',
  heart: 'X-ray heart close-up beating slower and slower. Uses: pill (short label <= 20 chars, e.g. "HEART RATE ↓").',
  blackout: 'Face close-up: eyes close, head drops, the frame fades to black. Uses: pill (optional short text).',
  warning: 'Back in the kitchen the hero looks straight at the camera; a big red warning triangle pops. Uses: pill (short warning label <= 20 chars).',
  outro: 'Closing beat: hero in the kitchen turns to camera and smiles/waves with a final pill. Uses: pill (short sign-off <= 22 chars).',
};

export function generateShotsJs({ title, scenes, options = {} }) {
  const plan = scenes.map((s, i) => ({
    line: Number.isInteger(s.line) ? s.line : i, archetype: String(s.archetype || 'kitchen'),
    note: cleanText(s.note || '', 140, { upper: false }),
    pill: cleanWord(s.pill || '', 24), label: cleanWord(s.label || '', 22), keyword: cleanWord(s.keyword || '', 16),
  }));
  const INT = Number(options.intensity ?? 1).toFixed(2);
  return `${header('deep-dive', title, 'Deep Dive 3D')}import * as THREE from 'three';
import { ctx, W, H, clamp, lerp, seg, eo, eio, eob } from './core/lib.js';
import { L, Wd, T } from './core/timing.js';
import { camera } from './core/engine.js';
import { Human } from './core/human.js';
import * as SETS from './core/sets.js';
import { label, pill, warning, blackout } from './core/look2d.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const lerpV = (a, b, k) => a.clone().lerp(b, k);
const PLAN = ${JSON.stringify(plan, null, 1)};
const INTENSITY = ${INT};

export function buildShots(E) {
  const S = [], CUES = [], add = (o) => (S.push(o), o), cue = (t, type, o = {}) => CUES.push({ t: +t.toFixed(3), type, ...o });
  const cut = (i) => (i === 0 ? 0 : L(i) - 0.08);
  const at = (w, i, st, d, frac = 0.5) => { if (!w) return d * frac; try { return clamp(Wd(String(w).split(' ')[0], i) - st - 0.05, 0.15, Math.max(0.25, d - 0.15)); } catch { return d * frac; } };
  const cam = camera(30);
  const KLOOK = { aperture: 0.003, maxblur: 0.01, bloom: 0.2 }, XLOOK = { aperture: 0.0015, bloom: 0.55, bloomThreshold: 0.4, vignette: 0.45 }, VLOOK = { aperture: 0.005, maxblur: 0.012, bloom: 0.6, bloomThreshold: 0.5, focus: 3.2 };

  // ── the world (untouched original sets) ───────────────────────────────
  const K = SETS.kitchen(E), hero = new Human({}); hero.group.position.set(0.1, 0, -0.6); K.scene.add(hero.group);
  const X = SETS.xrayStage(E), xh = new Human({}), xmat = SETS.xrayMaterial(); xh.setBodyMaterial(xmat); const I = SETS.insides(); xh.spine.add(I.group); X.scene.add(xh.group);
  const VS = SETS.vessel(E);
  const CYAN = new THREE.Color('#4FD1E8'), RED = new THREE.Color('#FF3B3B');
  const chest = (h, k) => h.parts[0].scale.set(1 + 0.03 * k, 1 + 0.012 * k, 1 + 0.08 * k);
  const lungs = (k) => I.lungs.forEach((l) => l.scale.set(1 + 0.12 * k, 1 + 0.1 * k, 1 + 0.12 * k));
  const reset = () => { hero.pose({}); chest(hero, 0); xh.pose({}); chest(xh, 0); lungs(0); I.heart.scale.setScalar(1); xmat.uniforms.uCol.value.copy(CYAN); hero.group.position.set(0.1, 0, -0.6); };
  const kitchenRender = (focus, extra = {}) => E.render(K.scene, cam, { ...KLOOK, focus, ...extra });
  const FACE = V3(0.1, 1.68, -0.6);

  PLAN.forEach((Q, i) => {
    const st = cut(i), d = (i < T.lines.length - 1 ? (L(i + 1) - 0.08) : T.dur) - st, id = 'S' + String(i + 1).padStart(2, '0');
    const hit = at(Q.keyword, i, st, d, 0.45);

    if (Q.archetype === 'hook') {
      add({ id, at: st, note: Q.note || 'face close-up: big inhale, then hold', draw(lt, d, t, blit) {
        reset(); const k = eo(seg(lt, 0.1, Math.min(1.1, d * 0.55)));
        hero.pose({ head: [-8 * k + 6 * seg(lt, 1.1, 1.6), 4, 0], spine: [-3 * k, 0, 0], lid: lerp(0, -0.35, k), look: [0, -4 * k], shL: [5, 0, 6 + 4 * k], shR: [5, 0, 6 + 4 * k] }); chest(hero, k);
        cam.position.copy(lerpV(V3(0.42, 1.72, 0.45), V3(0.3, 1.7, 0.12), eio(clamp(lt / d)))); cam.lookAt(FACE); kitchenRender(cam.position.distanceTo(FACE)); blit();
        if (Q.pill) pill(Q.pill, 540, 330, eob(seg(lt, 0.2, 0.45)), '#FFD43B', 'rgba(12,14,20,0.8)', 62);
      } });
      cue(st + 0.12, 'inhale', { dur: 1.0 }); if (Q.pill) cue(st + 0.25, 'pop', { gain: 0.5 });
      return;
    }

    if (Q.archetype === 'xray') {
      add({ id, at: st, note: Q.note || 'x-ray torso, lungs full', draw(lt, d, t, blit) {
        reset(); lungs(1 + Math.sin(lt * 3) * 0.05); chest(xh, 1); xh.pose({ head: [4, -6, 0], ...(lt > hit ? { shL: [10, 0, 14], shR: [10, 0, 14] } : {}) });
        cam.position.copy(lerpV(V3(0.55, 1.5, 1.6), V3(0.3, 1.42, 1.1), eio(clamp(lt / d)))); cam.lookAt(0, 1.33, 0); E.render(X.scene, cam, { ...XLOOK, focus: cam.position.distanceTo(V3(0, 1.33, 0)) }); blit();
        if (Q.label) { const [lx, ly] = (() => { const v = V3(0.1, 1.42, 0.05).project(cam); return [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H]; })(); label(Q.label, 760, 560, lx, ly, eob(seg(lt, 0.15, 0.4))); }
        if (Q.pill) pill(Q.pill, 540, 330, eob(seg(lt, 0.2, 0.45)), '#9FE8FF', 'rgba(12,14,20,0.8)', 62);
      } });
      cue(st, 'whoosh'); cue(st + 0.2, 'pop', { gain: 0.5 });
      return;
    }

    if (Q.archetype === 'blood') {
      add({ id, at: st, note: Q.note || 'blood vessel fly-through, bright red cells', draw(lt, d, t, blit) {
        VS.update(t, -lt * 1.6, 0, 0); cam.position.set(0, 0, -lt * 1.6); cam.lookAt(0.15, -0.08, -lt * 1.6 - 5); E.render(VS.scene, cam, VLOOK); blit();
        if (Q.pill) pill(Q.pill, 540, 330, eob(seg(lt, 0.12, 0.38)), '#7CF29A');
      } });
      cue(st, 'whoosh'); cue(st, 'slide', { dur: Math.min(2, d), gain: 0.5 }); if (Q.pill) cue(st + 0.15, 'pop', { gain: 0.5 });
      return;
    }

    if (Q.archetype === 'inside') {
      add({ id, at: st, note: Q.note || 'CO2 bubbles fill the vessel, cells darken', draw(lt, d, t, blit) {
        const k = eio(clamp(lt / d)); VS.update(t, -lt * 1.2, 0.15 + 0.85 * k, 0.45 * k);
        cam.position.set(Math.sin(lt) * 0.1, 0, -lt * 1.2); cam.lookAt(0.1, -0.05, -lt * 1.2 - 5); E.render(VS.scene, cam, VLOOK); blit();
        if (Q.pill) pill(Q.pill, 540, 330, eob(seg(lt, 0.1, 0.35)) * (1 + 0.05 * Math.sin(lt * 8)), '#C9D6DD');
      } });
      cue(st, 'whoosh'); cue(st + 0.1, 'bubbles', { dur: Math.min(2.6, d), gain: 0.7 }); if (Q.pill) cue(st + 0.15, 'pop', { gain: 0.45 });
      return;
    }

    if (Q.archetype === 'alarm') {
      add({ id, at: st, note: Q.note || 'x-ray body pulses red: alarm', draw(lt, d, t, blit) {
        reset(); chest(xh, 1); lungs(1); const p = 0.5 + 0.5 * Math.sin(lt * 7); xmat.uniforms.uCol.value.copy(CYAN).lerp(RED, clamp(lt / 0.8) * (0.55 + 0.45 * p));
        xh.pose({ head: [-4, 10 * Math.sin(lt * 1.3), 0], spine: [0, 0, Math.sin(lt * 9) * 1.2], lid: -0.4, ...(lt > hit ? { shL: [14, 0, 20], shR: [14, 0, 20] } : {}) });
        cam.position.copy(lerpV(V3(-0.4, 1.6, 1.9), V3(-0.15, 1.6, 1.25), eio(clamp(lt / d)))); cam.lookAt(0, 1.45, 0); E.render(X.scene, cam, { ...XLOOK, bloom: 0.75, focus: cam.position.distanceTo(V3(0, 1.45, 0)) }); blit();
        if (Q.pill) pill(Q.pill, 540, 1180, eob(seg(lt, 0.15, 0.4)) * (1 + 0.04 * Math.sin(lt * 8)), '#FF5A5A', 'rgba(12,14,20,0.84)', 66);
        if (Q.label) pill(Q.label, 540, 330, eob(seg(lt, 0.2, 0.45)), '#FFFFFF', 'rgba(12,14,20,0.7)', 50);
      } });
      cue(st, 'whoosh'); cue(st + 0.15, 'alarm', { dur: Math.min(2.6, d), gain: 0.75 }); cue(st + 0.15, 'sizzle', { dur: Math.min(2, d), gain: 0.45 });
      return;
    }

    if (Q.archetype === 'heart') {
      const beats = []; let bt = 0.15, gap = 0.5; while (bt < d) { beats.push(bt); bt += gap; gap = Math.min(1.05, gap * 1.18); }
      const pulse = (lt) => beats.reduce((a, b) => Math.max(a, lt >= b ? Math.exp(-(lt - b) * 9) : 0), 0);
      add({ id, at: st, note: Q.note || 'heart close-up, beats slow down', draw(lt, d, t, blit) {
        reset(); chest(xh, 1); lungs(1); const p = pulse(lt); I.heart.scale.setScalar(1 + p * 0.16); I.heart.material.emissiveIntensity = 0.18 + p * 0.8;
        const H0 = V3(0.025, 1.41, 0.07); cam.position.copy(lerpV(V3(0.25, 1.48, 0.62), V3(0.12, 1.44, 0.42), eio(clamp(lt / d)))); cam.lookAt(H0); E.render(X.scene, cam, { ...XLOOK, bloom: 0.6, focus: cam.position.distanceTo(H0), aperture: 0.004 }); blit();
        if (Q.pill) pill(Q.pill, 540, 330, eob(seg(lt, 0.15, 0.4)), '#FF8A8A');
      } });
      cue(st, 'whoosh'); beats.forEach((b) => cue(st + b, 'heartbeat', { gain: 0.8 })); if (Q.pill) cue(st + 0.15, 'pop', { gain: 0.45 });
      return;
    }

    if (Q.archetype === 'blackout') {
      add({ id, at: st, note: Q.note || 'face: eyes close, head drops, blackout', draw(lt, d, t, blit) {
        reset(); const k = eio(seg(lt, hit - 0.3, d)); chest(hero, 1 - k * 0.5);
        hero.pose({ head: [12 * k, -4, 6 * k], spine: [5 * k, 0, 2 * k], lid: lerp(-0.1, 1.05, k), look: [0, 6 * k] });
        cam.position.copy(lerpV(V3(-0.25, 1.7, 0.2), V3(-0.18, 1.62, 0.0), eio(clamp(lt / d)))); cam.up.set(Math.sin(k * 0.12), 1, 0); cam.lookAt(V3(0.1, 1.64 - 0.05 * k, -0.6)); kitchenRender(0.75, { aperture: 0.004 }); cam.up.set(0, 1, 0); blit();
        if (Q.pill) pill(Q.pill, 540, 340, eob(seg(lt, 0.12, 0.37)) * (1 - 0.4 * k), '#FFFFFF', 'rgba(12,14,20,0.8)', 60);
        blackout(seg(lt, hit, d));
      } });
      cue(st + hit, 'slide', { dur: Math.min(1.2, Math.max(0.4, d - hit)), gain: 0.5 });
      return;
    }

    if (Q.archetype === 'warning') {
      add({ id, at: st, note: Q.note || 'hero looks at camera, warning sign', draw(lt, d, t, blit) {
        reset(); hero.pose({ head: [-2, 0, 0], lid: 0.05, look: [0, 0], ...(lt > hit ? { shR: [40, 0, 30], elR: 60 } : {}) }); chest(hero, 0.3);
        cam.position.copy(lerpV(V3(0.0, 1.62, 0.9), V3(0.05, 1.64, 0.55), eio(clamp(lt / d)))); cam.lookAt(0.1, 1.6, -0.6); kitchenRender(cam.position.distanceTo(FACE)); blit();
        warning(540, 1120, eob(seg(lt, 0.2, 0.5)) * 0.95 * (1 + 0.04 * Math.sin(lt * 7)));
        if (Q.pill) pill(Q.pill, 540, 330, eob(seg(lt, 0.15, 0.4)), '#FFD43B', 'rgba(12,14,20,0.82)', 60);
      } });
      cue(st, 'whoosh'); cue(st + 0.2, 'slam', { gain: 0.7 }); if (Q.pill) cue(st + 0.15, 'pop', { gain: 0.5 });
      return;
    }

    if (Q.archetype === 'outro') {
      add({ id, at: st, note: Q.note || 'hero smiles and waves at camera', draw(lt, d, t, blit) {
        reset(); const w = 0.5 + 0.5 * Math.sin(lt * 7.5); hero.pose({ head: [-2, 3 * Math.sin(lt * 1.4), 2], lid: lt > hit && lt < hit + 0.2 ? 0.9 : 0.02, look: [0, 0], shR: [lerp(20, 118, eio(seg(lt, 0.1, 0.5))) + 8 * w, 0, 34 + 10 * w], elR: 62, shL: [6, 0, 8] });
        cam.position.copy(lerpV(V3(-0.15, 1.64, 1.15), V3(0.02, 1.62, 0.62), eio(clamp(lt / d)))); cam.lookAt(0.1, 1.58, -0.6); kitchenRender(cam.position.distanceTo(FACE)); blit();
        if (Q.pill) pill(Q.pill, 540, 330, eob(seg(lt, 0.12, 0.4)), '#FFD43B', 'rgba(12,14,20,0.84)', 60);
      } });
      cue(st, 'whoosh'); if (Q.pill) cue(st + 0.15, 'pop', { gain: 0.5 }); cue(st + hit, 'sparkle', { dur: 0.9, gain: 0.5 });
      return;
    }

    // default: kitchen medium orbit
    add({ id, at: st, note: Q.note || 'medium orbit in the kitchen', draw(lt, d, t, blit) {
      reset(); const on = lt > hit;
      hero.pose({ head: [2, -6 + Math.sin(lt * 2) * 3, 0], lid: on ? -0.35 : -0.12, look: [6, 0], ...(on ? { shR: [70 + 10 * Math.sin(lt * 8), 0, 24], elR: 40, shL: [8, 0, 10] } : { shL: [5, 0, 7], shR: [5, 0, 7] }) }); chest(hero, on ? 0.8 : 0.3); hero.group.position.y = Math.sin(lt * 3) * 0.003;
      const a = lerp(0.55, 0.2, eio(clamp(lt / d))); cam.position.set(0.1 + Math.sin(a) * 2.1, 1.45, -0.6 + Math.cos(a) * 2.1); cam.lookAt(0.1, 1.25, -0.6); kitchenRender(2.1); blit();
      if (Q.pill) pill(Q.pill, 540, 1180, eob(seg(lt, 0.05, 0.3)) * (on ? 1 + 0.05 * Math.sin(lt * 8) : 1), on ? '#FFD43B' : '#FFFFFF', 'rgba(12,14,20,0.8)', 68);
      if (Q.label) pill(Q.label, 540, 330, eob(seg(lt, 0.15, 0.4)), '#9FE8FF', 'rgba(12,14,20,0.74)', 50);
    } });
    cue(st, 'whoosh'); if (Q.pill) cue(st + 0.08, 'pop', { gain: 0.55 }); cue(st + hit, 'boing', { gain: 0.4 });
  });

  return { shots: S, cues: CUES };
}
`;
}
