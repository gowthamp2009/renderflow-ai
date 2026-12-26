// Inside Out compiler: emits a complete src/shots.js for the original flat-2D Inside Out engine.
// Every scene uses only the style's own kit (src/core/kit.js) and palette.
import { cleanBig, cleanSmall, cleanWord, cleanText, header } from './_util.js';

export const archetypes = {
  hook: 'Hero in the flat room reacts to the question. Uses: pill (short top label), keyword (reaction word).',
  xray: 'X-ray cutaway of the hero; a small marker travels mouth → stomach. Uses: label (organ/target tag, <= 12 chars), pill.',
  inside: 'Macro view inside the stomach: acid, bubbles, a big pill label. Uses: pill, keyword.',
  calendar: 'Tear-off calendar card that drops in, then a red X slams on the keyword. Uses: big (<= 4 chars, e.g. 7), small (<= 9 chars, e.g. YEARS), cross (bool).',
  myth: 'Hero points at a card while a big red X busts it. Uses: label (2–4 words on the card), pill, keyword.',
  warning: 'Big red danger triangle + alarm. Uses: pill (short warning), label (top line), mode ("xray" to draw it over the x-ray).',
  fact: 'Hero points while up to two fact pills pop in. Uses: pill, pill2, label.',
  outro: 'Close-up hero smiles at camera and waves; final pill pops. Uses: pill.',
};

export function generateShotsJs({ title, scenes, options = {} }) {
  const plan = scenes.map((s) => ({
    line: s.line, archetype: s.archetype, note: s.note || '',
    label: cleanWord(s.label || '', 20), pill: cleanWord(s.pill || '', 22), pill2: cleanWord(s.pill2 || '', 22),
    big: cleanBig(s.big || '1'), small: cleanSmall(s.small || 'DAYS'), keyword: cleanWord(s.keyword || '', 16),
    mode: s.mode === 'xray' || s.mode === 'XRAY' ? 'xray' : '', cross: s.cross !== false,
  }));
  return `${header('inside-out', title, 'Inside Out')}import { ctx, C, W, H, clamp, lerp, seg, eo, eio, eob, rr, circle, ell, line, bigText } from './core/lib.js';
import { L, Wd, T } from './core/timing.js';
import * as K from './core/kit.js';

// Scene plan (one scene per narration line): archetype + on-screen text + notes.
const PLAN = ${JSON.stringify(plan, null, 1)};
const INTENSITY = ${Number(options.intensity ?? 1).toFixed(2)};

export function buildShots() {
  const S = [], CUES = [];
  const add = (o) => (S.push(o), o);
  const cue = (t, type, o = {}) => CUES.push({ t: +t.toFixed(3), type, ...o });
  const cut = (i) => (i === 0 ? 0 : L(i) - 0.08);
  const word = (w, line, fallback = 0.4) => { try { return Wd(w, line); } catch { return L(line) + fallback; } };

  PLAN.forEach((P, i) => {
    const st = cut(i), id = 'S' + String(i + 1).padStart(2, '0');
    const A = P.archetype;

    if (A === 'xray') {
      const arrive = clamp((word(String(P.keyword || P.label || 'body').split(' ')[0], i, 0.8) - st + 0.25) / 1.6, 0.35, 0.85) * (T.lines[i].end - st);
      add({ id, at: st, cam: [540, 980], zoom: 0.1 * INTENSITY, note: P.note || 'x-ray cutaway, marker travels into the stomach', draw(lt, d, t) {
        K.xray(t);
        const [gx, gy] = K.foodAt(eio(seg(lt, 0.15, arrive)));
        const pulse = lt > arrive ? Math.max(0, Math.sin((lt - arrive) * 8)) * Math.exp(-(lt - arrive) * 1.5) : 0;
        K.man({ x: 540, y: 1120, s: 1.5, xray: true, mouth: lt > arrive ? 'o' : 'flat', eyes: lt > arrive ? 'wide' : 'n', brow: lt > arrive ? 1 : 0.3, inside: [gx, gy, lt * 2], pulse });
        if (P.pill) K.pill(P.pill, 540, 300, 58, C.ink, C.white, eob(seg(lt, 0.1, 0.35)));
        if (P.label) K.tag(P.label, 810, 620, 512, 1075, 50, eob(seg(lt, arrive, arrive + 0.3)));
      } });
      cue(st, 'whoosh'); cue(st + 0.2, 'slide', { dur: Math.max(0.3, arrive - 0.2) }); cue(st + arrive, 'plop');
      return;
    }

    if (A === 'inside') {
      const hit = Math.max(0.15, word(String(P.keyword || P.label || 'inside').split(' ')[0], i, 0.7) - st);
      add({ id, at: st, cam: [540, 900], zoom: 0.12 * INTENSITY, note: P.note || 'inside the stomach: acid bubbles', draw(lt, d, t) {
        K.insideStomach(t, 1);
        const bob = Math.sin(lt * 2.4) * 18;
        K.gum(540, 820 + bob, 3.2, Math.sin(lt * 1.7) * 0.12);
        if (lt > hit) {
          ctx.save(); ctx.globalAlpha = clamp((lt - hit) * 4);
          for (let k = 0; k < 10; k++) {
            const an = k / 10 * Math.PI * 2 + lt, r1 = 190 + Math.sin(lt * 12 + k) * 12;
            ctx.strokeStyle = C.yellow; ctx.lineWidth = 10; ctx.lineCap = 'round'; ctx.beginPath();
            ctx.moveTo(540 + Math.cos(an) * r1, 820 + bob + Math.sin(an) * r1 * 0.7);
            ctx.lineTo(540 + Math.cos(an) * (r1 + 50), 820 + bob + Math.sin(an) * (r1 + 50) * 0.7); ctx.stroke();
          }
          ctx.restore();
        }
        K.pill(P.pill || 'INSIDE', 540, 340, 62, C.ink, C.yellow, eob(seg(lt, 0.1, 0.35)));
      } });
      cue(st, 'whoosh'); cue(st, 'bubbles', { dur: Math.max(0.6, T.lines[i].end - st) }); cue(st + hit, 'sizzle', { dur: 1.0, gain: 0.8 });
      return;
    }

    if (A === 'calendar') {
      const st2 = Math.max(0.25, word(String(P.keyword || 'time').split(' ')[0], i, 0.75) - st);
      add({ id, at: st, cam: [540, 860], zoom: 0.08 * INTENSITY, note: P.note || 'calendar card drops, red X on the keyword', draw(lt, d, t) {
        ctx.fillStyle = C.bg; ctx.fillRect(-300, -300, W + 600, H + 600);
        K.calendar(540, lerp(-420, 780, eob(seg(lt, 0, 0.45))), 1, P.big, P.small);
        if (P.cross && lt > st2) K.redX(540, 780, lerp(2.1, 1, eo(seg(lt, st2, st2 + 0.2))), 1);
      } });
      cue(st, 'whoosh'); cue(st + 0.38, 'thud'); if (P.cross) cue(st + st2 + 0.08, 'slam');
      return;
    }

    if (A === 'myth') {
      const slam = Math.max(0.2, word(String(P.keyword || 'myth').split(' ')[0], i, 0.6) - st);
      add({ id, at: st, cam: [540, 900], zoom: 0.1 * INTENSITY, note: P.note || 'card gets busted with a red X', draw(lt, d, t) {
        ctx.fillStyle = C.bg; ctx.fillRect(-300, -300, W + 600, H + 600);
        ctx.fillStyle = C.floor; ctx.fillRect(-300, 1560, W + 600, 700);
        const pop = eob(seg(lt, 0.05, 0.35));
        ctx.save(); ctx.translate(690, 790); ctx.scale(pop, pop); ctx.rotate(-0.04);
        rr(-230, -200, 460, 400, 36); ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 10; ctx.strokeStyle = C.ink; ctx.stroke();
        ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '900 96px Inter';
        const words = String(P.label || 'MYTH').split(' ').slice(0, 2);
        words.forEach((w, k) => ctx.fillText(w, 0, words.length === 1 ? 6 : -46 + k * 96));
        ctx.restore();
        K.man({ x: 300, y: 1210, s: 1.42, arm: K.armPose(K.ARM.down, K.ARM.point, eio(seg(lt, 0.1, 0.45))), eyes: lt > slam ? 'wide' : 'n', mouth: lt > slam ? 'o' : 'smirk', brow: lt > slam ? 0.9 : 0.2, look: 0.7 });
        if (lt > slam) K.redX(690, 790, lerp(2.1, 1, eo(seg(lt, slam, slam + 0.22))), 1);
        if (P.pill) K.pill(P.pill, 540, 310, 56, C.ink, C.white, eob(seg(lt, 0.15, 0.4)));
      } });
      cue(st, 'whoosh'); cue(st + 0.1, 'pop', { gain: 0.6 }); cue(st + slam + 0.08, 'slam');
      return;
    }

    if (A === 'warning') {
      add({ id, at: st, cam: [540, 880], zoom: 0.14 * INTENSITY, note: P.note || 'red danger warning', draw(lt, d, t) {
        if (P.mode === 'xray') { K.xray(t); K.man({ x: 540, y: 1160, s: 1.45, xray: true, eyes: 'wide', mouth: 'o', brow: 1, pulse: 0.5 + 0.5 * Math.sin(lt * 7) }); }
        else {
          K.room();
          K.man({ x: 540, y: 1210, s: 1.45, eyes: 'wide', mouth: 'o', brow: 1, arm: K.armPose(K.ARM.down, K.ARM.wave, 0.6 * (0.5 + 0.5 * Math.sin(lt * 10))) });
        }
        const k = eob(seg(lt, 0.08, 0.38));
        K.warning(540, 700, 1.9 * k);
        ctx.save(); ctx.globalAlpha = 0.16 * (0.5 + 0.5 * Math.sin(lt * 9)); ctx.fillStyle = C.red; ctx.fillRect(-300, -300, W + 600, H + 600); ctx.restore();
        if (P.label) bigText(P.label, 540, 330, 74, C.white, 0, eob(seg(lt, 0.2, 0.45)));
      } });
      cue(st, 'whoosh'); cue(st + 0.15, 'alarm', { dur: 1.6, gain: 0.8 }); cue(st + 0.3, 'slam', { gain: 0.6 });
      return;
    }

    if (A === 'fact') {
      add({ id, at: st, cam: [500, 880], zoom: 0.08 * INTENSITY, note: P.note || 'hero points while facts pop in', draw(lt, d, t) {
        K.room();
        K.man({ x: 320, y: 1210, s: 1.42, arm: K.armPose(K.ARM.down, K.ARM.point, eio(seg(lt, 0.05, 0.4))), eyes: 'n', mouth: lt > d * 0.55 ? 'smile' : 'flat', brow: 0.5, look: 0.7 });
        if (P.pill) K.pill(P.pill, 720, 640, 56, C.ink, C.yellow, eob(seg(lt, 0.25, 0.5)));
        if (P.pill2) K.pill(P.pill2, 720, 790, 56, C.white, C.ink, eob(seg(lt, Math.min(d * 0.5, 0.9), Math.min(d * 0.5, 0.9) + 0.25)));
        if (P.label) K.pill(P.label, 720, 490, 46, C.cyan, C.ink, eob(seg(lt, 0.1, 0.35)));
        K.burst(350, 500, 1.1, seg(lt, 0.1, 0.25) * (1 - seg(lt, 0.35, 0.7)));
      } });
      cue(st, 'whoosh'); cue(st + 0.25, 'pop', { gain: 0.6 }); if (P.pill2) cue(st + Math.min(d * 0.5, 0.9), 'pop', { gain: 0.5 });
      return;
    }

    if (A === 'outro') {
      add({ id, at: st, cam: [540, 960], zoom: 0.09 * INTENSITY, note: P.note || 'close-up hero waves to camera', draw(lt, d, t) {
        K.room();
        const wv = 0.5 + 0.5 * Math.sin(lt * 9);
        K.man({ x: 540, y: 1230, s: 1.85, arm: K.armPose(K.ARM.down, K.ARM.wave, eio(seg(lt, 0.1, 0.4))), armL: K.ARM.hip, eyes: lt > 0.25 && lt < 0.42 ? 'closed' : 'n', mouth: 'grin', brow: 0.7, look: 0, finger: null });
        if (P.pill) K.pill(P.pill, 540, 320, 60, C.yellow, C.ink, eob(seg(lt, 0.15, 0.4)));
        K.burst(540, 1180, 1.4, Math.max(0, 1 - Math.abs(wv - 0.5) * 2) * 0.8 * seg(lt, 0.15, 0.3));
      } });
      cue(st, 'whoosh'); cue(st + 0.15, 'sparkle', { dur: 0.9, gain: 0.6 });
      return;
    }

    // default: hook — hero in the room reacts to the question
    {
      const react = Math.max(0.25, word(String(P.keyword || 'wait').split(' ')[0], i, d0(i)) - st);
      add({ id, at: st, cam: [540, 880], zoom: 0.08 * INTENSITY, note: P.note || 'hook: hero in the room reacts', draw(lt, d, t) {
        K.room();
        const r = lt > react;
        K.man({ x: 540, y: 1200, s: 1.62, arm: K.armPose(K.ARM.down, K.ARM.wave, 0.65 * (0.5 + 0.5 * Math.sin(lt * 7)) * (1 - seg(lt, 0.3, 0.8))), eyes: r ? 'wide' : 'n', mouth: r ? 'o' : 'smile', brow: r ? 0.9 : 0.35, look: 0, holding: null });
        if (P.pill) K.pill(P.pill, 540, 320, 60, C.ink, C.yellow, eob(seg(lt, 0.12, 0.38)));
        if (r) K.shockLines(540, 560, 300, clamp((lt - react) * 4) * (1 - seg(lt, react + 0.4, react + 0.9)));
      } });
      cue(st, 'whoosh'); cue(st + 0.12, 'pop', { gain: 0.6 }); cue(st + react, 'boing', { gain: 0.5 });
    }
  });

  function d0(i) { try { return clamp((Wd('what', i) - L(i)) / Math.max(0.3, T.lines[i].end - L(i)), 0.2, 0.7); } catch { return 0.4; } }

  return { shots: S, cues: CUES };
}
`;
}
