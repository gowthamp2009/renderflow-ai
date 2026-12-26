// Stick Story compiler: emits src/shots.js for the original flat illustrated Stick Story engine.
// Uses only the style's own kit (livingRoom, kitchen, hallway, person, stepCard, bottle, flashlight...).
import { cleanWord, cleanBig, cleanText, header } from './_util.js';

export const archetypes = {
  room: 'Hero in the living room reacts to the situation. Uses: pill (short top label <= 22 chars), keyword (word that triggers the reaction), label (optional tiny caption), prop ("phone"|"bottle"|"can"|"flashlight"|"backpack"|null).',
  kitchen: 'Kitchen scene: hero next to the fridge and counter. Uses: pill (top label), keyword (word when the hero reacts), prop.',
  step: 'Gold numbered STEP CARD pops on with the hero demonstrating. Uses: big (step number 1-9), label (step title <= 20 chars), keyword (word where the prop/reaction lands), prop.',
  night: 'Night room: warm lamp on, then the lights go out on keyword and the hero gets scared. Uses: pill (e.g. "9:00 P.M."), keyword (word where darkness hits), label.',
  warning: 'Danger beat: red flash + big red cross, hero scared. Uses: label (warning text <= 20 chars), pill (short label), keyword.',
  rule: 'Big rule card: up to three navy pills stacked with two people and bottles. Uses: pill, pill2, label (three lines <= 20 chars each), keyword.',
  day: 'Bright morning after: hero relaxed/happy, big green check pops. Uses: pill (e.g. "DAY 3"), keyword (word when the check pops).',
  hallway: 'Hallway with two doors; hero stands between them choosing. Uses: label (door A <= 4 chars), label2 (door B <= 4 chars), pill, keyword.',
  outro: 'Close-out: hero waves/happy to camera, green check or thumbs up. Uses: pill (final sign-off <= 22 chars).',
};

export function generateShotsJs({ title, scenes, options = {} }) {
  const plan = scenes.map((s, i) => ({
    line: Number.isInteger(s.line) ? s.line : i, archetype: String(s.archetype || 'room'),
    note: cleanText(s.note || '', 140, { upper: false }),
    pill: cleanWord(s.pill || '', 24), pill2: cleanWord(s.pill2 || '', 24), label: cleanWord(s.label || '', 22), label2: cleanWord(s.label2 || '', 6),
    big: cleanBig(s.big || ''), keyword: cleanWord(s.keyword || '', 16),
    prop: ['phone', 'bottle', 'can', 'flashlight', 'backpack'].includes(s.prop) ? s.prop : '',
  }));
  const INT = Number(options.intensity ?? 1).toFixed(2);
  return `${header('stick-story', title, 'Stick Story')}import { ctx, W, H, clamp, lerp, seg, eo, eio, eob, rr, circle, ell, line } from './core/lib.js';
import { L, Wd, T } from './core/timing.js';
import * as K from './core/kit.js';
const { P, GROUND } = K;

// Scene plan (one scene per narration line).
const PLAN = ${JSON.stringify(plan, null, 1)};
const INTENSITY = ${INT};

export function buildShots() {
  const S = [], CUES = [], add = (o) => (S.push(o), o), cue = (t, type, o = {}) => CUES.push({ t: +t.toFixed(3), type, ...o });
  const cut = (i) => (i === 0 ? 0 : L(i) - 0.08);
  const blink = (t) => ((t % 3.1) < 0.12 ? 1 : 0);
  /** seconds from shot start when word w is spoken, clamped inside the shot; falls back to frac*d */
  const at = (w, i, st, d, frac = 0.5) => {
    if (!w) return d * frac;
    const first = String(w).split(' ')[0];
    try { return clamp(Wd(first, i) - st - 0.05, 0.12, Math.max(0.2, d - 0.15)); } catch { return d * frac; }
  };
  const HOLD = {
    phone: (x, y) => K.phone(x + 12, y - 40, 0.55, true),
    bottle: (x, y) => K.bottle(x + 14, y + 78, 0.8),
    can: (x, y) => K.can(x + 10, y + 62, 0.8),
    flashlight: (x, y) => K.flashlight(x + 10, y, 1.15, true, -0.05),
    backpack: (x, y) => K.backpack(x, y + 90, 0.7),
  };

  PLAN.forEach((Q, i) => {
    const st = cut(i), d = (i < T.lines.length - 1 ? (L(i + 1) - 0.08) : T.dur) - st, id = 'S' + String(i + 1).padStart(2, '0');
    const hit = at(Q.keyword, i, st, d, 0.42);

    if (Q.archetype === 'step') {
      const num = parseInt(Q.big, 10) || 1, n = ((num - 1 + 9) % 9) + 1;
      add({ id, at: st, cam: [480, 1080], zoom: 0.09 * INTENSITY, note: Q.note || 'gold step card + hero demonstrates', draw(lt, d, t) {
        K.livingRoom({ night: true, lampOn: lt > hit }); if (lt <= hit) { ctx.fillStyle = 'rgba(5,8,18,0.42)'; ctx.fillRect(-300, -300, W + 600, H + 600); }
        const on = lt > hit, hold = Q.prop && HOLD[Q.prop];
        if (Q.prop === 'flashlight' || on) {
          K.person({ glow: true, x: 470, y: GROUND, h: 840, mood: on ? 'determined' : 'worried', look: [0.6, 0], blink: blink(t), arms: { L: [-6, 14], R: on ? [62, 12] : [-8, 20] }, hold: on ? hold : undefined });
        } else {
          K.person({ glow: true, x: 470, y: GROUND, h: 840, mood: 'worried', look: [0.5, 0], blink: blink(t), arms: { L: [-6, 14], R: [20, 20] }, hold });
        }
        K.stepCard(n, Q.label || 'BE READY', 540, 330, eob(seg(lt, 0.05, 0.3)));
        if (on) { K.check(850, 760, eob(seg(lt, hit, hit + 0.25)) * 0.9); }
      } });
      cue(st, 'whoosh'); cue(st + 0.05, 'pop'); if (Q.prop === 'flashlight') cue(st + hit, 'tock'); else if (Q.prop) cue(st + hit, 'pop', { gain: 0.6 }); else cue(st + hit, 'boing', { gain: 0.45 });
      return;
    }

    if (Q.archetype === 'night') {
      add({ id, at: st, cam: [540, 1040], zoom: 0.1 * INTENSITY, note: Q.note || 'lamp on, then BLACKOUT', draw(lt, d, t) {
        const off = lt > hit;
        K.livingRoom({ night: true, lampOn: !off });
        if (off) { ctx.fillStyle = 'rgba(5,8,18,0.6)'; ctx.fillRect(-300, -300, W + 600, H + 600); }
        K.person({ glow: true, x: 520, y: GROUND, h: 840, mood: off ? 'scared' : 'calm', look: off ? [Math.sin(lt * 4), -0.3] : [0.5, 0], blink: off ? 0 : blink(t), arms: off ? { L: [-30, 40], R: [-30, 40] } : undefined });
        if (Q.pill) K.counterPill(Q.pill, 540, 300, eob(seg(lt, 0.02, 0.26)));
        K.cinemaBars(off ? eo(seg(lt, hit, hit + 0.3)) : 0);
      } });
      cue(st, 'whoosh'); cue(st + hit, 'thud'); cue(st + hit + 0.05, 'whoosh', { gain: 0.6 });
      return;
    }

    if (Q.archetype === 'kitchen') {
      add({ id, at: st, cam: [400, 1090], zoom: 0.06 * INTENSITY, note: Q.note || 'kitchen beat', draw(lt, d, t) {
        K.kitchen({ night: true }); ctx.fillStyle = 'rgba(5,8,18,0.32)'; ctx.fillRect(-300, -300, W + 600, H + 600);
        const on = lt > hit;
        K.person({ glow: true, x: 590, y: GROUND, h: 840, dir: -1, mood: on ? 'happy' : 'calm', look: [-1, 0], blink: blink(t), arms: { L: [-6, 12], R: on ? [55 + Math.sin(lt * 8) * 10, 20] : [20, 16] }, hold: on && HOLD[Q.prop] });
        if (Q.pill) K.counterPill(Q.pill, 330, 560, eob(seg(lt, 0.05, 0.3)));
        if (Q.label) K.counterPill(Q.label, 330, 440, lt > hit ? eob(seg(lt, hit, hit + 0.25)) : 0);
        if (on) K.check(170, 900, eob(seg(lt, hit + 0.25, hit + 0.5)));
      } });
      cue(st, 'whoosh'); if (Q.pill) cue(st + 0.08, 'pop', { gain: 0.5 }); cue(st + hit, 'pop'); cue(st + hit + 0.25, 'sparkle', { dur: 0.6, gain: 0.5 });
      return;
    }

    if (Q.archetype === 'warning') {
      add({ id, at: st, cam: [540, 1020], zoom: 0.14 * INTENSITY, note: Q.note || 'danger warning', draw(lt, d, t) {
        K.livingRoom({ night: true, lampOn: true });
        ctx.save(); ctx.globalAlpha = 0.22 + 0.12 * Math.sin(lt * 9); ctx.fillStyle = P.red; ctx.fillRect(-300, -300, W + 600, H + 600); ctx.restore();
        K.person({ glow: true, x: 540, y: GROUND, h: 860, mood: 'scared', look: [Math.sin(lt * 5), 0], arms: { L: [120, 40], R: [120, 40] } });
        const k = eob(seg(lt, 0.05, 0.32)); K.cross(720, 700, k * 1.35);
        if (Q.label) K.counterPill(Q.label, 400, 330, eob(seg(lt, 0.12, 0.37)));
        if (Q.pill) K.counterPill(Q.pill, 540, 500, eob(seg(lt, hit, hit + 0.25)));
      } });
      cue(st, 'whoosh'); cue(st + 0.1, 'slam'); cue(st + 0.2, 'alarm', { dur: 1.2, gain: 0.6 });
      return;
    }

    if (Q.archetype === 'rule') {
      add({ id, at: st, cam: [540, 1000], zoom: 0.1 * INTENSITY, note: Q.note || 'big rule card: stacked pills', draw(lt, d, t) {
        ctx.fillStyle = P.wall; ctx.fillRect(-300, -300, W + 600, H + 600);
        K.windowPane(600, 360, 360, 420, false);
        if (Q.label) K.counterPill(Q.label, 540, 520, eob(seg(lt, 0.1, 0.35)) * 1.35);
        if (Q.pill) K.counterPill(Q.pill, 540, 710, eob(seg(lt, hit * 0.6, hit * 0.6 + 0.25)) * 1.15);
        if (Q.pill2) K.counterPill(Q.pill2, 540, 870, lt > hit ? eob(seg(lt, hit, hit + 0.25)) * 1.15 : 0);
        K.person({ x: 290, y: 1560, h: 640, mood: 'happy', look: [1, -0.5] }); K.person({ x: 810, y: 1560, h: 590, mood: 'happy', dir: -1, look: [-1, -0.5], cap: P.red });
        for (let k = 0; k < 2; k++) K.bottle(460 + k * 170, 1550, 1.25);
      } });
      cue(st, 'whoosh'); cue(st + 0.1, 'pop'); cue(st + hit * 0.6, 'pop'); cue(st + hit, 'pop');
      return;
    }

    if (Q.archetype === 'day') {
      add({ id, at: st, cam: [540, 1000], zoom: 0.1 * INTENSITY, note: Q.note || 'morning after: hero relaxed, big check', draw(lt, d, t) {
        K.livingRoom({ lampOn: true });
        K.person({ x: 470, y: GROUND, h: 860, mood: 'happy', look: [0, 0], blink: blink(t), arms: { L: [-20, 30], R: [130 + Math.sin(lt * 7) * 12, 50] } });
        if (Q.pill) K.counterPill(Q.pill, 540, 310, eob(seg(lt, 0.05, 0.3)));
        K.check(820, 760, eob(seg(lt, hit, hit + 0.25)) * 1.25);
      } });
      cue(st, 'whoosh'); cue(st + 0.08, 'pop', { gain: 0.5 }); cue(st + hit, 'sparkle', { dur: 0.9 });
      return;
    }

    if (Q.archetype === 'hallway') {
      add({ id, at: st, cam: [540, 1000], zoom: 0.08 * INTENSITY, note: Q.note || 'hallway: two doors, pick one', draw(lt, d, t) {
        K.hallway({ a: Q.label || '4A', b: Q.label2 || '4B', openA: lt > hit ? eob(seg(lt, hit, hit + 0.4)) * 0.7 : 0, night: false });
        K.person({ x: 540, y: GROUND, h: 800, mood: lt > hit ? 'happy' : 'worried', look: [Math.sin(lt * 2.2) * 0.9, -0.2], blink: blink(t), arms: { L: [-6, 12], R: lt > hit ? [70, 20] : [14, 16] } });
        if (Q.pill) K.counterPill(Q.pill, 540, 300, eob(seg(lt, 0.08, 0.33)));
      } });
      cue(st, 'whoosh'); cue(st + 0.08, 'pop', { gain: 0.5 }); cue(st + hit, 'tock');
      return;
    }

    if (Q.archetype === 'outro') {
      add({ id, at: st, cam: [540, 1000], zoom: 0.09 * INTENSITY, note: Q.note || 'hero waves, big check', draw(lt, d, t) {
        K.livingRoom({ night: lt < hit, lampOn: true });
        const wave = 0.5 + 0.5 * Math.sin(lt * 9);
        K.person({ glow: lt < hit, x: 540, y: GROUND, h: 880, mood: 'happy', look: [0, 0], blink: blink(t), arms: { L: [-10, 20], R: [135 + wave * 18, 40] } });
        if (lt > hit) { K.check(830, 700, eob(seg(lt, hit, hit + 0.3)) * 1.25); }
        if (Q.pill) K.counterPill(Q.pill, 540, 300, eob(seg(lt, 0.08, 0.33)));
      } });
      cue(st, 'whoosh'); if (Q.pill) cue(st + 0.08, 'pop', { gain: 0.5 }); cue(st + hit, 'sparkle', { dur: 0.9 });
      return;
    }

    // default: room
    add({ id, at: st, cam: [540, 1080], zoom: 0.07 * INTENSITY, note: Q.note || 'hero in the living room reacts', draw(lt, d, t) {
      K.livingRoom({ night: true, lampOn: true });
      const on = lt > hit, hold = Q.prop && HOLD[Q.prop];
      K.person({ glow: true, x: 520, y: GROUND, h: 840, mood: on ? 'worried' : 'calm', look: on ? [0.5, -0.4] : [0.5, 0], blink: on ? 0 : blink(t), arms: on ? { L: [-20, 30], R: [70, 30] } : { L: [-6, 14], R: [40, 30] }, hold: on ? hold : hold });
      if (Q.pill) K.counterPill(Q.pill, 540, 310, eob(seg(lt, 0.05, 0.3)));
      if (on) { ctx.save(); ctx.globalAlpha = 0.18 * (0.5 + 0.5 * Math.sin(lt * 8)); ctx.fillStyle = P.navy; ctx.fillRect(-300, -300, W + 600, H + 600); ctx.restore(); }
    } });
    cue(st, 'whoosh'); if (Q.pill) cue(st + 0.08, 'pop', { gain: 0.5 }); cue(st + hit, 'boing', { gain: 0.45 });
  });

  return { shots: S, cues: CUES };
}
`;
}
