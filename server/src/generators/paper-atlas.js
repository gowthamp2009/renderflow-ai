// Paper Atlas compiler: emits src/shots.js for the original cut-paper history engine.
// Uses only the style's own kit (parchment, map, hall, harbor, figure, ribbon, seal, timeline, slip, cut).
import { cleanWord, cleanBig, cleanText, header } from './_util.js';

export const archetypes = {
  night: 'Night establishing shot: cut-paper skyline of timber houses, a gold ribbon with the date/year. Uses: pill (date or year <= 16 chars, e.g. "1666"), label (place name <= 18 chars), keyword (word where a small flame starts), big (optional seed 1-9).',
  fire: 'A street of houses with paper flames leaping roof to roof. Uses: pill (optional top ribbon), keyword (word where the fire jumps), label (optional place slip).',
  day: 'Daylight parchment page: sun, new brick/stone houses rising from below. Uses: pill (ribbon headline <= 16 chars, e.g. "REBUILT"), label (optional place slip).',
  map: 'Sea-and-land map on parchment with a crimson dashed route drawing on. Uses: label, label2 (two map labels <= 12 chars each), pill (optional gold ribbon), highlight (0-2 island index), keyword (route reaches its end).',
  timeline: 'Map or parchment with a horizontal timeline of 3-5 years, crimson marker moving. Uses: pill (comma-separated years, e.g. "1665, 1666, 1667, 1668"), label (place slip), keyword (word where the active marker jumps).',
  ribbon: 'Stone hall with a paper figure of a ruler/merchant/etc and a big gold date ribbon. Uses: pill (ribbon text <= 12 chars), label (figure caption slip), label2 (second slip), role ("king"|"queen"|"sailor"|"scholar"|"guard"|"merchant"|"worker"), keyword (second slip pops).',
  harbor: 'Parchment harbor: layered paper waves, a ship, a pier, with a ribbon. Uses: pill (ribbon headline), label (slip), keyword (ship moment).',
  figure: 'Single large paper figure on parchment with caption slips. Uses: label (caption), role, pill (optional ribbon), keyword (word when the slip pops).',
  seal: 'Closing beat: the hall at dusk with a big crimson wax seal and gold ribbon stamping on. Uses: big (single initial letter), pill (ribbon text <= 18 chars), label (small closing slip), keyword (word when the seal slams).',
  outro: 'Daylight parchment page: rising sun, wax seal stamp and a final gold ribbon. Uses: big (single initial letter), pill (closing ribbon text <= 20 chars), label (closing slip).',
};

export function generateShotsJs({ title, scenes, options = {} }) {
  const plan = scenes.map((s, i) => ({
    line: Number.isInteger(s.line) ? s.line : i, archetype: String(s.archetype || 'night'),
    note: cleanText(s.note || '', 140, { upper: false }),
    pill: cleanWord(s.pill || '', 30), label: cleanWord(s.label || '', 22), label2: cleanWord(s.label2 || '', 22),
    big: cleanBig(s.big || 'R'), keyword: cleanWord(s.keyword || '', 16),
    role: ['king', 'queen', 'sailor', 'scholar', 'guard', 'merchant', 'worker'].includes(s.role) ? s.role : 'merchant',
    highlight: Number.isInteger(s.highlight) && s.highlight >= 0 && s.highlight <= 2 ? s.highlight : null,
  }));
  const INT = Number(options.intensity ?? 1).toFixed(2);
  return `${header('paper-atlas', title, 'Paper Atlas')}import { ctx, W, H, TAU, clamp, lerp, seg, eo, eio, eob, rnd, rr, circle, ell, line } from './core/lib.js';
import { L, Wd, T } from './core/timing.js';
import * as K from './core/kit.js';
const { P, cut, P_rr, P_poly, P_circ } = K;

// Scene plan (one scene per narration line).
const PLAN = ${JSON.stringify(plan, null, 1)};
const INTENSITY = ${INT};

const NIGHT = '#2F3550';
function nightPage(seed) { K.parchment(seed); ctx.save(); ctx.globalAlpha = 0.86; ctx.fillStyle = NIGHT; ctx.fillRect(-300, -300, W + 600, H + 600); ctx.restore(); for (let i = 0; i < 30; i++) circle(rnd(i + seed) * W, rnd(i + 40 + seed) * 900, 3 + rnd(i) * 3, '#E9DCBC'); }
/** a timber house: x = centre, y = ground, w, h; win 0..1 */
function house(x, y, w, h, wall = '#B68A5C', roof = '#7A4B33', win = 0) {
  cut(P_rr(x - w / 2, y - h, w, h, 4), wall, { shadow: 0.7, edge: 5 });
  cut(P_poly([[x - w / 2 - 18, y - h + 4], [x, y - h - w * 0.55], [x + w / 2 + 18, y - h + 4]]), roof, { shadow: 0.6, edge: 5 });
  ctx.strokeStyle = 'rgba(62,44,30,0.55)'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x - w / 2, y - h * 0.5); ctx.lineTo(x + w / 2, y - h * 0.5); ctx.moveTo(x, y - h); ctx.lineTo(x, y); ctx.stroke();
  for (const dx of [-0.25, 0.25]) { rr(x + dx * w - 22, y - h * 0.82, 44, 54, 4); ctx.fillStyle = win ? \`rgba(242,190,90,\${0.4 + 0.6 * win})\` : '#3E2C1E'; ctx.fill(); }
}
function flame(x, y, s, t, seed = 0) {
  if (s <= 0) return; ctx.save(); ctx.translate(x, y); ctx.scale(s, s * (1 + 0.08 * Math.sin(t * 9 + seed)));
  const f = (w, h, c) => cut(() => { ctx.beginPath(); ctx.moveTo(-w, 0); ctx.quadraticCurveTo(-w * 1.1, -h * 0.5, -w * 0.2 + Math.sin(t * 6 + seed) * 8, -h); ctx.quadraticCurveTo(w * 0.2, -h * 0.55, w * 0.5, -h * 0.75 + Math.sin(t * 7 + seed) * 6); ctx.quadraticCurveTo(w * 1.1, -h * 0.4, w, 0); ctx.closePath(); }, c, { shadow: 0.4, edge: 3 });
  f(70, 190, P.crimson); f(50, 140, '#E0782E'); f(28, 90, '#F2C14E'); ctx.restore();
}
function smoke(x, y, s, a = 1) { ctx.save(); ctx.globalAlpha = a; ctx.translate(x, y); ctx.scale(s, s); cut(() => { ctx.beginPath(); for (const [dx, dy, r] of [[-60, 0, 60], [0, -30, 75], [60, 0, 58], [0, 25, 60]]) { ctx.moveTo(dx + r, dy); ctx.arc(dx, dy, r, 0, TAU); } }, '#8F8578', { shadow: 0.4, edge: 4 }); ctx.restore(); }
const years = (s) => String(s || '').split(/[,\\/|]/).map((x) => x.trim()).filter(Boolean).slice(0, 5);

export function buildShots() {
  const S = [], CUES = [], add = (o) => (S.push(o), o), cue = (t, type, o = {}) => CUES.push({ t: +t.toFixed(3), type, ...o });
  const cut_ = (i) => (i === 0 ? 0 : L(i) - 0.08);
  const at = (w, i, st, d, frac = 0.5) => { if (!w) return d * frac; try { return clamp(Wd(String(w).split(' ')[0], i) - st - 0.05, 0.15, Math.max(0.25, d - 0.15)); } catch { return d * frac; } };

  PLAN.forEach((Q, i) => {
    const st = cut_(i), d = (i < T.lines.length - 1 ? (L(i + 1) - 0.08) : T.dur) - st, id = 'S' + String(i + 1).padStart(2, '0');
    const hit = at(Q.keyword, i, st, d, 0.45), seed = (parseInt(Q.big, 10) || (i + 1));

    if (Q.archetype === 'fire') {
      add({ id, at: st, cam: [540, 1000], zoom: 0.1 * INTENSITY, note: Q.note || 'fire leaps from house to house', draw(lt, d, t) {
        nightPage(4 + i); ctx.save(); ctx.globalAlpha = 0.35 * clamp(lt / 0.8); ctx.fillStyle = '#E0782E'; ctx.fillRect(-300, -300, W + 600, 1500); ctx.restore();
        const n = 6;
        for (let k = 0; k < n; k++) {
          const x = 60 + k * 195, h = 330 + (k % 3) * 50, yy = 1460;
          house(x, yy, 180, h, k % 2 ? '#8C6B4E' : '#A37A55', k % 2 ? '#5E3B28' : '#6E4430', 0.85);
          const p = k <= 2 ? 1 : seg(lt, hit + (k - 3) * 0.22, hit + (k - 3) * 0.22 + 0.3);
          flame(x, yy - h - 60, eob(p) * 0.95, t, k);
        }
        cut(P_rr(-300, 1460, W + 600, 800, 0), '#4A3A2E', { shadow: 0, edge: 0 });
        if (Q.pill) K.ribbon(Q.pill, 540, 330, eob(seg(lt, 0.05, 0.4)), 84);
        if (Q.label) K.slip(Q.label, 540, 1330, eob(seg(lt, 0.15, 0.4)), -0.02, 46);
      } });
      cue(st, 'whoosh'); for (let k = 0; k < 5; k++) cue(st + hit * 0.5 + k * 0.2, 'pop', { gain: 0.4 }); cue(st, 'sizzle', { dur: Math.min(2.4, d), gain: 0.6 });
      return;
    }

    if (Q.archetype === 'map') {
      add({ id, at: st, cam: [540, 940], zoom: 0.07 * INTENSITY, note: Q.note || 'map with crimson route', draw(lt, d, t) {
        const p = eio(clamp(lt / Math.max(0.8, hit + 0.9)));
        const labels = [[Q.label || 'OLD PORT', 420, 600], [Q.label2 || 'NEW HARBOR', 720, 1000]];
        const m = K.map({ highlight: Q.highlight, route: p, labels, seed: 3 + i });
        if (Q.pill) K.ribbon(Q.pill, 540, 300, eob(seg(lt, 0.05, 0.4)), 92);
        const head = m.route[Math.min(m.route.length - 1, Math.floor(p * (m.route.length - 1)))];
        if (p > 0.02) circle(head[0], head[1], 18 + 4 * Math.sin(lt * 8), P.crimson);
        K.compass(900, 1340, 0.55);
      } });
      cue(st, 'whoosh'); cue(st, 'slide', { dur: Math.min(1.6, d * 0.5), gain: 0.5 }); if (Q.pill) cue(st + 0.1, 'pop', { gain: 0.5 });
      return;
    }

    if (Q.archetype === 'timeline') {
      const ys = years(Q.pill); const Y = ys.length >= 2 ? ys : ['YEAR 1', 'YEAR 2', 'YEAR 3', 'YEAR 4'];
      add({ id, at: st, cam: [540, 940], zoom: 0.07 * INTENSITY, note: Q.note || 'timeline + map', draw(lt, d, t) {
        const p = eio(clamp(lt / Math.max(0.8, d * 0.9)));
        K.map({ highlight: 1, route: clamp((lt - 0.3) / Math.max(0.6, d * 0.6)), labels: [[Q.label || 'THE CAPITAL', 420, 600], [Q.label2 || 'THE FRONTIER', 720, 1000]], seed: 9 + i });
        if (Q.pill) K.ribbon(Q.pill, 540, 300, eob(seg(lt, 0.05, 0.4)), 78);
        K.timeline(Y, 150, 1560, 780, p, Math.min(Y.length - 1, Math.floor(p * Y.length * 0.999)));
      } });
      cue(st, 'whoosh'); cue(st, 'sizzle', { dur: Math.min(2, d), gain: 0.45 }); if (Q.pill) cue(st + 0.1, 'pop', { gain: 0.5 });
      return;
    }

    if (Q.archetype === 'ribbon') {
      add({ id, at: st, cam: [540, 1000], zoom: 0.09 * INTENSITY, note: Q.note || 'hall, figure, gold date ribbon', draw(lt, d, t) {
        K.hall();
        ctx.save(); ctx.globalAlpha = 0.18; ctx.fillStyle = NIGHT; ctx.fillRect(-300, -300, W + 600, H + 600); ctx.restore();
        K.figure({ x: 540, y: 1470, h: 760, role: Q.role, arm: lt > hit ? 60 + Math.sin(lt * 7) * 18 : 10 });
        K.ribbon(Q.pill || '1666', 540, 320, eob(seg(lt, 0.05, 0.4)), 110);
        K.slip(Q.label || 'THE RULER', 540, 1660, eob(seg(lt, 0.15, 0.4)), -0.03, 50);
        if (Q.label2) K.slip(Q.label2, 540, 1560, lt > hit ? eob(seg(lt, hit, hit + 0.3)) : 0, 0.035, 44);
      } });
      cue(st, 'whoosh'); cue(st + 0.1, 'pop', { gain: 0.5 }); if (Q.label2) cue(st + hit, 'boing', { gain: 0.5 });
      return;
    }

    if (Q.archetype === 'harbor') {
      add({ id, at: st, cam: [540, 980], zoom: 0.07 * INTENSITY, note: Q.note || 'harbor, ship, ribbon', draw(lt, d, t) {
        K.harbor(t, lerp(260, 620, eio(clamp(lt / d))));
        if (Q.pill) K.ribbon(Q.pill, 540, 300, eob(seg(lt, 0.05, 0.4)), 96);
        if (Q.label) K.slip(Q.label, 540, 1720, eob(seg(lt, hit * 0.6, hit * 0.6 + 0.35)), -0.02, 50);
      } });
      cue(st, 'whoosh'); cue(st, 'slide', { dur: Math.min(2, d), gain: 0.45 }); if (Q.pill) cue(st + 0.12, 'pop', { gain: 0.5 });
      return;
    }

    if (Q.archetype === 'figure') {
      add({ id, at: st, cam: [540, 980], zoom: 0.1 * INTENSITY, note: Q.note || 'large paper figure with caption slip', draw(lt, d, t) {
        K.parchment(i + 5);
        cut(P_rr(-300, 1380, W + 600, 800, 0), '#C9B58A', { shadow: 0, edge: 0 });
        K.figure({ x: 540, y: 1500, h: 900, role: Q.role, arm: lt > hit ? 70 + Math.sin(lt * 6) * 15 : 15, walk: lt * 4 });
        if (Q.pill) K.ribbon(Q.pill, 540, 320, eob(seg(lt, 0.05, 0.4)), 92);
        K.slip(Q.label || 'HISTORY', 540, 1640, lt > hit ? eob(seg(lt, hit, hit + 0.35)) : 0, -0.025, 56);
      } });
      cue(st, 'whoosh'); if (Q.pill) cue(st + 0.1, 'pop', { gain: 0.5 }); cue(st + hit, 'pop');
      return;
    }

    if (Q.archetype === 'seal') {
      add({ id, at: st, cam: [540, 1000], zoom: 0.12 * INTENSITY, note: Q.note || 'wax seal slams on', draw(lt, d, t) {
        nightPage(10 + i); cut(P_rr(-300, 1420, W + 600, 800, 0), '#4A3A2E', { shadow: 0, edge: 0 });
        K.hall(); ctx.save(); ctx.globalAlpha = 0.55; ctx.fillStyle = NIGHT; ctx.fillRect(-300, -300, W + 600, H + 600); ctx.restore();
        K.seal(540, 760, lerp(2.4, 1.3, eob(seg(lt, hit, hit + 0.22))), Q.big || 'R');
        K.ribbon(Q.pill || 'THE END', 540, 320, eob(seg(lt, 0.08, 0.42)), 100);
        if (Q.label) K.slip(Q.label, 540, 1560, eob(seg(lt, 0.2, 0.5)), 0.02, 50);
      } });
      cue(st, 'whoosh'); cue(st + hit, 'slam'); cue(st + hit + 0.08, 'thud', { gain: 0.5 }); if (Q.pill) cue(st + 0.1, 'pop', { gain: 0.5 });
      return;
    }

    if (Q.archetype === 'outro' || Q.archetype === 'day') {
      const isOutro = Q.archetype === 'outro';
      add({ id, at: st, cam: [540, 960], zoom: 0.07 * INTENSITY, note: Q.note || (isOutro ? 'closing parchment page with seal and ribbon' : 'daylight page: new houses rise'), draw(lt, d, t) {
        K.parchment(9 + i); ctx.fillStyle = P.sky; ctx.fillRect(-300, -300, W + 600, 1460);
        cut(P_circ(840, 400, 100), '#EFC66A', { shadow: 0.4, edge: 5 });
        if (isOutro) {
          cut(P_rr(-300, 1420, W + 600, 800, 0), P.sepia, { shadow: 0, edge: 0 });
          K.ribbon(Q.pill || 'THE END', 540, 330, eob(seg(lt, 0.08, 0.45)), 96);
          K.seal(540, 860, lerp(0.2, 1.45, eob(seg(lt, hit, hit + 0.28))), Q.big || 'F');
          if (Q.label) K.slip(Q.label, 540, 1300, lt > hit ? eob(seg(lt, hit, hit + 0.35)) : 0, -0.02, 50);
        } else {
          for (let k = 0; k < 5; k++) { const p = eob(seg(lt, 0.15 + k * 0.14, 0.5 + k * 0.14)); if (p <= 0) continue; ctx.save(); ctx.translate(0, (1 - p) * 520); house(120 + k * 210, 1440, 190, 380 + (k % 2) * 70, k % 2 ? '#B9A98C' : '#A8503E', k % 2 ? '#7E8B5A' : '#5E3B28', 0.3); ctx.restore(); }
          cut(P_rr(-300, 1440, W + 600, 800, 0), P.sepia, { shadow: 0, edge: 0 });
          if (Q.pill) K.ribbon(Q.pill, 540, 340, eob(seg(lt, hit, hit + 0.42)), 92);
          if (Q.label) K.slip(Q.label, 540, 1640, eob(seg(lt, 0.2, 0.5)), -0.02, 48);
        }
      } });
      cue(st, 'whoosh'); if (!isOutro) { for (let k = 0; k < 4; k++) cue(st + 0.2 + k * 0.14, 'thud', { gain: 0.32 }); cue(st + hit, 'sparkle', { dur: 0.9 }); } else { cue(st + 0.1, 'pop', { gain: 0.5 }); cue(st + hit, 'slam', { gain: 0.7 }); cue(st + hit + 0.4, 'sparkle', { dur: 0.9 }); }
      return;
    }

    // default: night skyline with a date ribbon
    add({ id, at: st, cam: [540, 920], zoom: 0.07 * INTENSITY, note: Q.note || 'night skyline, date ribbon, one glowing window', draw(lt, d, t) {
      nightPage(seed); const ROW = [[100, 0], [300, 1], [500, 0], [700, 1], [900, 0]];
      ROW.forEach(([x, k], j) => house(x, 1430, 185, 300 + k * 70, k ? '#8C6B4E' : '#A37A55', k ? '#5E3B28' : '#6E4430', j === 2 ? 0.6 + 0.4 * Math.sin(t * 6) : 0));
      cut(P_rr(-300, 1430, W + 600, 800, 0), '#4A3A2E', { shadow: 0, edge: 0 });
      K.ribbon(Q.pill || '1666', 540, 330, eob(seg(lt, 0.06, 0.42)), 112);
      if (Q.label) K.label(Q.label, 540, 520, 44);
      if (lt > hit) flame(500, 1330, eob(seg(lt, hit, hit + 0.4)) * 0.8, t, i);
    } });
    cue(st, 'whoosh'); cue(st + 0.1, 'pop', { gain: 0.55 }); if (Q.keyword) cue(st + hit, 'sizzle', { dur: 1, gain: 0.45 });
  });

  return { shots: S, cues: CUES };
}
`;
}
