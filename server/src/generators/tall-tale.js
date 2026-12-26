// Tall Tale 3D compiler: emits buildShots(E) for the original 3D storybook world with 2D cut-out characters.
// Reuses the style's own world (mainStreet, interior, meadow), props (house, train, platformScale, signpost...)
// and Toon cut-outs; every shot moves the camera, blits the 3D frame and adds optional 2D ribbons.
import { cleanWord, cleanText, header } from './_util.js';

export const archetypes = {
  street: 'Wide crane down the sunny small-town main street; a family walks past the shop fronts toward the camera. Uses: pill (optional storybook ribbon title <= 22 chars, e.g. "1914 · IDAHO"), keyword (word for the sound sting).',
  counter: 'Inside the shop/office: May stands on a big platform scale on the counter while the clerk behind it reacts on the keyword; parents watch proudly. Uses: pill (optional ribbon title <= 22 chars), keyword (word where the clerk gasps / reacts).',
  scale: 'Closer angle on May standing on the brass platform scale, the needle swings up; clerk sweats. Uses: big (the weight number 1-60, e.g. "48.5"), pill (optional ribbon text <= 22 chars, default "<weight> LBS"), keyword (word where the needle lands).',
  porch: 'A cozy pastel house in the meadow: someone steps out on the porch and waves; the door opens on the keyword. Uses: pill (optional ribbon title <= 22 chars), keyword (word where the door opens).',
  home: 'Front yard of the farmhouse: the family stands together talking, the kid jumps excitedly on the keyword. Uses: pill (optional ribbon title <= 22 chars), keyword (word where the kid jumps).',
  signpost: 'A wooden crossroads signpost in the meadow; the camera tilts up past the two arrow signs and flies off toward the hills. Uses: label (right arrow text <= 18 chars, e.g. "LEWISTON 73 MI"), label2 (left arrow text <= 16 chars, e.g. "GRANGEVILLE"), pill (optional ribbon title <= 22 chars).',
  train: 'A steam locomotive pulling a green U.S. MAIL car rolls across the meadow. Uses: pill (optional ribbon title <= 22 chars), keyword (unused sting).',
  mailcar: 'Inside the wooden mail car: May sits on a mail sack, a friendly clerk sorts letters and tips their cap on the keyword; the countryside scrolls past the window. Uses: pill (optional ribbon title <= 22 chars), keyword (word where the clerk tips the cap).',
  office: 'The Postmaster General\'s wood-panelled office: the boss behind the desk brings down a rubber stamp on the keyword and a big NOTICE card slaps onto the screen. Uses: label (poster headline <= 14 chars, e.g. "NO PEOPLE"), pill (poster second line <= 16 chars, e.g. "MAY BE SENT"), pill2 (optional ribbon title), keyword (word where the stamp slams and the card pops).',
  outro: 'Wide closing shot at the pastel house: the whole cast waves at the camera; gold ribbon with the sign-off and drifting confetti. Uses: pill (final sign-off <= 24 chars), keyword (word for the sparkle sting).',
};

export function generateShotsJs({ title, scenes, options = {} }) {
  const plan = scenes.map((s, i) => ({
    line: Number.isInteger(s.line) ? s.line : i, archetype: String(s.archetype || 'street'),
    note: cleanText(s.note || '', 140, { upper: false }),
    pill: cleanWord(s.pill || '', 28), pill2: cleanWord(s.pill2 || '', 28),
    label: cleanWord(s.label || '', 24), label2: cleanWord(s.label2 || '', 20),
    big: String(cleanWord(String(s.big ?? ''), 6)).replace(/[^0-9.]/g, ''),
    keyword: cleanWord(s.keyword || '', 16),
  }));
  const INT = Number(options.intensity ?? 1).toFixed(2);
  const sp = plan.find((p) => p.archetype === 'signpost') || {};
  const arms = JSON.stringify([[sp.label || 'LEWISTON 73 MI', 'r'], [sp.label2 || 'GRANGEVILLE', 'l']]);

  return `${header('tall-tale', title, 'Tall Tale 3D')}import * as THREE from 'three';
import { ctx, W, H, clamp, lerp, seg, eo, eio, eob } from './core/lib.js';
import { L, Wd, T } from './core/timing.js';
import { camera } from './core/engine.js';
import * as WD from './core/world.js';
import * as PR from './core/props.js';
import { Toon, PROPS } from './core/toon.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const mix = (a, b, k) => a.clone().lerp(b, k);
const talk = (t, on = 1) => (on ? 0.25 + 0.75 * Math.abs(Math.sin(t * 13)) * (0.6 + 0.4 * Math.sin(t * 5.3)) : 0);
const blink = (t, off = 0) => (((t + off) % 3.3) < 0.12 ? 1 : 0);

// the cast (original characters, Tall Tale recipe)
const LOOK = {
  may: { body: '#7FC8E8', hat: 'bow', hatCol: '#D8343F', hairCol: '#7A4A2E', kid: true, neck: 'collar', pattern: 'stamps', stamps: 0 },
  dad: { body: '#6FA35A', pattern: 'overalls', patCol: '#3E5FA8', hat: 'boater', hatCol: '#E8C77A', band: '#B5372E', extra: ['mustache'] },
  mom: { body: '#B98ACF', hat: 'bun', hatCol: '#7A4A2E', pattern: 'apron' },
  clerk: { body: '#4FB3A9', hat: 'visor', hatCol: '#2F8F5B', neck: 'collar', pattern: 'vest', patCol: '#2B5E73', extra: ['pencil'] },
  grandma: { body: '#E58A6A', hat: 'bun', hatCol: '#D9D9E2', pattern: 'apron', patCol: '#FFF4E0', extra: ['glasses', 'blush'] },
  cousin: { body: '#3E5FA8', hat: 'mailcap', hatCol: '#2E4E8A', neck: 'tie', neckCol: '#E2B33C' },
  boss: { body: '#4A4560', hat: 'tophat', hatCol: '#2A2638', neck: 'bowtie', neckCol: '#D8343F', dots: 1, pattern: 'vest', patCol: '#2A2638', extra: ['monocle', 'mustache'] },
};
const person = (k, opts) => new Toon({ ...LOOK[k], extra: [...(LOOK[k].extra || [])] }, opts);

// Scene plan (one scene per narration line).
const PLAN = ${JSON.stringify(plan, null, 1)};
const SIGNS = ${arms};
const INTENSITY = ${INT};

/** 2D storybook ribbon (gold banner with ink outline) */
function ribbon(text, y = 330, sc = 1, col = '#F2C230') {
  if (!text || sc <= 0) return;
  ctx.save(); ctx.translate(540, y); ctx.scale(sc, sc); ctx.rotate(-0.018);
  let size = 62; ctx.font = \`900 \${size}px Inter\`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  while (ctx.measureText(text).width > 800 && size > 28) { size -= 2; ctx.font = \`900 \${size}px Inter\`; }
  const tw = ctx.measureText(text).width, bw = Math.min(980, tw + 120), bh = size + 64;
  ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.roundRect(-bw / 2 + 10, -bh / 2 + 12, bw, bh, 18); ctx.fill();
  ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 18); ctx.fill();
  ctx.lineWidth = 8; ctx.strokeStyle = '#1F1C33'; ctx.stroke();
  ctx.fillStyle = '#1F1C33'; [-1, 1].forEach((s) => { ctx.beginPath(); ctx.arc(s * (bw / 2 - 30), 0, 9, 0, 7); ctx.fill(); });
  ctx.fillStyle = '#1F1C33'; ctx.fillText(text, 0, 5);
  ctx.restore();
}
/** 2D paper notice card */
function noticeCard(headline, sub, pop) {
  if (pop <= 0) return;
  const k = clamp(pop), e = eo(k);
  ctx.save(); ctx.translate(540, 640); ctx.rotate(lerp(-0.4, -0.04, e)); const s = lerp(1.7, 1, e); ctx.scale(s, s); ctx.globalAlpha = Math.min(1, k * 2.2);
  ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(-240, -280, 520, 600);
  ctx.fillStyle = '#F4EBD6'; ctx.fillRect(-260, -300, 520, 600); ctx.strokeStyle = '#1F1C33'; ctx.lineWidth = 8; ctx.strokeRect(-240, -280, 480, 560);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#1F1C33'; ctx.font = '900 88px Inter'; ctx.fillText('NOTICE', 0, -190);
  ctx.fillStyle = '#B5372E'; ctx.fillRect(-160, -125, 320, 10);
  let hs = 62; ctx.font = \`900 \${hs}px Inter\`; while (ctx.measureText(headline).width > 420 && hs > 30) { hs -= 3; ctx.font = \`900 \${hs}px Inter\`; }
  ctx.fillText(headline, 0, -40);
  let ss = 46; ctx.font = \`800 \${ss}px Inter\`; while (ctx.measureText(sub).width > 420 && ss > 24) { ss -= 2; ctx.font = \`800 \${ss}px Inter\`; }
  ctx.fillText(sub, 0, 56);
  ctx.font = '800 28px Inter'; ctx.fillText('POSTMASTER GENERAL', 0, 190);
  ctx.restore();
}
/** scrolling countryside texture for the mail car window */
function countryView() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, 256); sky.addColorStop(0, '#63A9EC'); sky.addColorStop(0.62, '#CBEAF8'); sky.addColorStop(0.63, '#7FCB5A'); sky.addColorStop(1, '#4E9A3C');
  g.fillStyle = sky; g.fillRect(0, 0, 512, 256);
  g.fillStyle = 'rgba(255,255,255,0.9)'; [[80, 56, 34], [150, 44, 26], [330, 70, 40], [420, 50, 28]].forEach(([x, y, r]) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.arc(x + r, y + 6, r * 0.8, 0, 7); g.fill(); });
  g.fillStyle = '#3E8A4A'; for (let i = 0; i < 9; i++) { g.beginPath(); g.arc(20 + i * 60, 166, 22, 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; return t;
}

export function buildShots(E) {
  const S = [], CUES = [], add = (o) => (S.push(o), o), cue = (t, type, o = {}) => CUES.push({ t: +t.toFixed(3), type, ...o });
  const cut = (i) => (i === 0 ? 0 : L(i) - 0.06);
  const cam = camera(36);
  const LOOKS = { street: { bloom: 0.15, aperture: 0.0012, maxblur: 0.008 }, room: { bloom: 0.3, aperture: 0.001, maxblur: 0.008 }, field: { bloom: 0.25, aperture: 0.001, maxblur: 0.007 } };
  const shoot = (scene, people, from, to, at, at2, k, look, focus) => {
    if (cam.fov !== (look.fov || 36)) { cam.fov = look.fov || 36; cam.updateProjectionMatrix(); }
    cam.position.copy(mix(from, to, k)); cam.lookAt(at2 ? mix(at, at2, k) : at);
    people.forEach((p) => p.face(cam));
    E.render(scene, cam, { ...look, aperture: (look.aperture ?? 0.001) * INTENSITY, focus: focus ?? cam.position.distanceTo(at2 ? mix(at, at2, k) : at) });
  };
  const at = (w, i, st, d, frac = 0.5) => { if (!w) return d * frac; try { return clamp(Wd(String(w).split(' ')[0], i) - st - 0.05, 0.15, Math.max(0.25, d - 0.15)); } catch { return d * frac; } };

  // ── sets (original world builders) ────────────────────────────────────
  const SHOP_ORDER = [['BAKERY', '#C9603F', 'brick', '#D8343F'], ['GENERAL STORE', '#6FA3B8', 'wood', null], ['BARBER', '#E3C16F', 'wood', '#3C6FB6'], ['GRAND HOTEL', '#9E4A3A', 'brick', null],
    ['TAILOR', '#B98ACF', 'wood', '#2E4E3F'], ['POST OFFICE', '#7FA36A', 'wood', '#2E4E8A'], ['HARDWARE', '#B5553C', 'brick', '#F2C230'], ['CAFE', '#E58A6A', 'wood', '#2E4E3F'],
    ['BANK', '#C7B79A', 'brick', null], ['PHARMACY', '#5FA39A', 'wood', '#D8343F'], ['SHOES', '#D9A34A', 'wood', null], ['THEATER', '#A3485A', 'brick', '#F2C230']];
  const ST = WD.mainStreet(E, { shops: SHOP_ORDER });
  const PO = ST.buildings.find((b) => b.name === 'POST OFFICE'), POz = PO ? PO.z : -18;
  const stDad = person('dad'), stMom = person('mom'), stMay = person('may', { height: 1.4 }), stMan = person('cousin');
  [stDad, stMom, stMay, stMan].forEach((p) => ST.scene.add(p.group));
  const streetPeople = () => [...ST.people, stDad, stMom, stMay, stMan];

  // shop interior: counter on the right, scale + crate + parcel on it
  const IN = WD.interior(E, { wall: '#2F6B5A', motif: '#3B7D69', ceiling: '#5A3A2A', signText: 'PARCEL POST', picture: true });
  { const cb = PR.cubbies(2.6, 2.2); cb.position.set(-2.4, 0.95, -6.75); IN.scene.add(cb);
    const sb = WD.signBoard('U.S. POST OFFICE', { w: 3.0, h: 0.5, bg: '#2E4E8A', fg: '#F2E6CF' }); sb.position.set(0, 3.55, -6.86); IN.scene.add(sb);
    [[-3.3, -4.6], [-3.2, -3.9], [-3.4, -3.2]].forEach(([x, z], i) => { const s = PR.mailSack(0.9 + i * 0.1); s.position.set(x, 0, z); IN.scene.add(s); });
    [[-3.3, -1.8, 0], [-3.1, -1.3, 0.32]].forEach(([x, z, y], i) => { const p = PR.parcel(0.6, 0.4, 0.5); p.position.set(x, y, z); p.rotation.y = i; IN.scene.add(p); }); }
  const scale = PR.platformScale(); scale.position.set(2.7, 1.18, -2.0); IN.scene.add(scale);
  const chicks = PR.chickCrate(6); chicks.position.set(2.7, 1.18, -3.6); chicks.rotation.y = -0.5; chicks.visible = false; IN.scene.add(chicks);
  const inClerk = person('clerk'), inMay = person('may', { height: 1.4 }), inDad = person('dad'), inMom = person('mom');
  inClerk.at(3.55, 0, -2.5);
  [inClerk, inMay, inDad, inMom].forEach((p) => IN.scene.add(p.group));
  const inPeople = [inClerk, inMay, inDad, inMom];
  const counterScene = () => { inMay.at(2.7, 1.26, -1.95); inDad.at(1.65, 0, -2.75); inMom.at(1.0, 0, -3.4); [inMay, inDad, inMom, inClerk].forEach((p) => (p.group.visible = true)); scale.visible = true; chicks.visible = false; };

  // the countryside: farmhouse (home) and the pastel house, a crossroads signpost
  const MD = WD.meadow(E, { fenceOn: false }); MD.sun.key.position.set(9, 14, 8); MD.sun.key.target.position.set(5, 0, -6);
  Object.assign(MD.sun.key.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22 }); MD.sun.key.shadow.camera.updateProjectionMatrix();
  const home = PR.house({ wall: '#F2E6CF', roof: '#B5553C', door: '#3C6FB6' }); home.position.set(0, 0, -6); MD.scene.add(home);
  const gma = PR.house({ wall: '#F2C9D6', roof: '#3E5FA8', door: '#D8343F', trim: '#FFFFFF' }); gma.position.set(12, 0, -9); gma.rotation.y = -0.35; MD.scene.add(gma);
  const post = PR.signpost(SIGNS); post.position.set(5.5, 0, 2.5); MD.scene.add(post);
  { const f = WD.fence(10); f.position.set(-12, 0, -1); MD.scene.add(f); const f2 = WD.fence(8); f2.position.set(15, 0, -2); MD.scene.add(f2); }
  const mdDad = person('dad'), mdMom = person('mom'), mdMay = person('may', { height: 1.4 }), mdGma = person('grandma'), mdCousin = person('cousin');
  [mdDad, mdMom, mdMay, mdGma, mdCousin].forEach((p) => MD.scene.add(p.group));
  const gmaFront = (dx, dz) => gma.localToWorld(V3(dx, 0, dz));
  const mdPeople = [mdDad, mdMom, mdMay, mdGma, mdCousin];

  // the railway: a second meadow with tracks and the steam train
  const TR = WD.meadow(E, { fenceOn: false, treesOn: false }); TR.sun.key.position.set(6, 12, 10); TR.sun.key.target.position.set(0, 0, -12);
  const rl = PR.rails(400); rl.position.set(0, 0, -12); TR.scene.add(rl); const tr = PR.train(); tr.position.set(0, 0, -12); TR.scene.add(tr);
  { const p = WD.pole(6); for (let x = -60; x < 80; x += 14) { const q = p.clone(); q.position.set(x, 0, -15); TR.scene.add(q); } }

  // the mail car (inside): sorting counter on the right, cubbies on the left, the meadow rolling past the window
  const MC = WD.interior(E, { w: 4.4, depth: 8, h: 3.4, wall: '#7A5236', motif: '#86603F', floor: '#8A5A36', ceiling: '#3A2A20', signText: null, picture: false, litter: false, view: countryView() });
  MC.window.material.map.repeat.set(0.62, 1);
  { const cb = PR.cubbies(3.4, 1.6); cb.position.set(-2.0, 1.0, -4.2); cb.rotation.y = Math.PI / 2; MC.scene.add(cb);
    [[-1.3, -5.6, 1], [-0.7, -6.2, 0.9], [-1.5, -6.4, 1.1], [0.2, -6.5, 0.95]].forEach(([x, z, s]) => { const m = PR.mailSack(s); m.position.set(x, 0, z); MC.scene.add(m); }); }
  const mcMay = person('may', { height: 1.4 }), mcCousin = person('cousin'); [mcMay, mcCousin].forEach((p) => MC.scene.add(p.group));
  mcMay.restyle({ stamps: 6 });
  const seat = PR.mailSack(1.15); seat.position.set(-0.75, 0, -3.95); MC.scene.add(seat);

  // the Postmaster General's wood-panelled office
  const OF = WD.interior(E, { w: 7, depth: 6, wall: '#2E4E8A', motif: '#3A5E9C', ceiling: '#2A2638', floor: '#7A3E24', signText: null, counterOn: false, litter: false });
  const dk = PR.desk(2.4); dk.position.set(0.4, 0, -3.2); OF.scene.add(dk);
  const notice = PR.poster(['NOTICE', '!NO PEOPLE', 'MAY BE SENT', 'BY MAIL', 'POSTMASTER GENERAL'], { w: 1.3, h: 1.7 }); notice.position.set(-2.4, 2.1, -5.87); OF.scene.add(notice);
  { const fl = WD.signBoard('POSTMASTER GENERAL', { w: 2.4, h: 0.4, bg: '#2A2638', fg: '#E2B33C' }); fl.position.set(0, 3.55, -5.88); OF.scene.add(fl);
    const p = PR.parcel(0.4, 0.15, 0.3); p.position.set(1.2, 0.88, -3.1); OF.scene.add(p); }
  const ofBoss = person('boss'); ofBoss.at(0.4, 0, -3.95); OF.scene.add(ofBoss.group);

  PLAN.forEach((Q, i) => {
    const st = cut(i), d = (i < T.lines.length - 1 ? (L(i + 1) - 0.06) : T.dur) - st, id = 'S' + String(i + 1).padStart(2, '0');
    const hit = at(Q.keyword, i, st, d, 0.45);

    if (Q.archetype === 'counter') {
      add({ id, at: st, note: Q.note || 'post-office counter: May on the scale, clerk reacts', draw(lt, d, t, blit) {
        const kk = eio(clamp(lt / d)), on = lt > hit; counterScene(); scale.set(48.5); gma.door.rotation.y = 0;
        inClerk.set({ mood: on ? 'shock' : 'neutral', armL: on ? [30, -20] : [20, 10], armR: on ? [40, -30] : [20, 10], sweat: on ? 1 : 0, look: [-0.6, 0] });
        inMay.set({ mood: 'proud', armL: [20, 10], armR: [20, 10], blink: blink(t) });
        inDad.set({ mood: 'happy', talk: talk(t, on ? 0 : 1), armR: on ? [60, -60] : [30, -20], blink: blink(t, 1) }); inMom.set({ mood: 'happy', armL: [40, -90] });
        shoot(IN.scene, inPeople, V3(-0.4, 1.9, 1.6), V3(0.1, 1.85, 0.9), V3(2.4, 1.85, -2.2), null, kk, LOOKS.room);
        blit(); ribbon(Q.pill || '', 330, eob(seg(lt, 0.08, 0.4)));
      } });
      cue(st, 'whoosh'); cue(st + 0.08, 'pop', { gain: 0.5 }); cue(st + hit, 'boing', { gain: 0.55 });
      return;
    }

    if (Q.archetype === 'scale') {
      const w = clamp(parseFloat(Q.big) || 48.5, 1, 60), land = Math.max(0.5, hit + 0.3);
      add({ id, at: st, note: Q.note || 'scale: May weighs in, needle swings', draw(lt, d, t, blit) {
        const kk = eio(clamp(lt / d)), a = clamp(lt / land); counterScene(); inDad.group.visible = inMom.group.visible = false;
        scale.set(w * eob(a) + Math.sin(lt * 22) * (1 - clamp((lt - 0.1) / land)) * 1.6);
        inMay.set({ mood: lt > land ? 'smug' : 'happy', armL: [30, 10], armR: [30, 10], blink: blink(t), bob: Math.abs(Math.sin(t * 9)) * 3 });
        inClerk.set({ mood: lt > land ? 'shock' : 'neutral', armR: [40, -60], armL: [20, 10], sweat: lt > land ? 1 : 0, look: [-0.6, 0.6] });
        shoot(IN.scene, inPeople, V3(1.3, 1.95, 0.7), V3(1.7, 1.9, -0.1), V3(2.7, 1.9, -2.15), null, kk, LOOKS.room);
        blit(); ribbon(Q.pill || (w + ' LBS'), 330, eob(seg(lt, 0.08, 0.4)), lt > land ? '#F2C230' : '#F4EBD6');
        if (lt > land) ribbon('MAX 50 LBS', 460, eob(seg(lt, land, land + 0.25)) * 0.8, '#D8343F');
      } });
      cue(st, 'whoosh'); cue(st + 0.05, 'slide', { dur: Math.min(1.2, land), gain: 0.6 }); cue(st + land, 'ding', { gain: 0.8 });
      return;
    }

    if (Q.archetype === 'porch') {
      add({ id, at: st, note: Q.note || 'house: someone waves from the porch, door opens', draw(lt, d, t, blit) {
        const kk = eio(clamp(lt / d)), open = eo(seg(lt, hit, hit + 0.4)), a = gmaFront(0.8, 3.0);
        [mdDad, mdMom, mdMay, mdCousin].forEach((p) => (p.group.visible = false)); mdGma.group.visible = true;
        gma.door.rotation.y = -open * 1.5;
        mdGma.group.position.copy(gmaFront(0.95, 3.35)); mdGma.set({ mood: 'happy', armR: [145 + Math.sin(t * 9) * 18, 10], blink: blink(t) });
        shoot(MD.scene, mdPeople, gmaFront(1.4, 9.5).setY(1.8), gmaFront(1.0, 7.0).setY(1.6), a.clone().setY(2.0), a.clone().setY(1.6), kk, LOOKS.field);
        blit(); ribbon(Q.pill || '', 330, eob(seg(lt, 0.08, 0.4)));
      } });
      cue(st, 'whoosh', { gain: 0.6 }); if (Q.pill) cue(st + 0.1, 'pop', { gain: 0.5 }); cue(st + hit, 'ding', { gain: 0.6 });
      return;
    }

    if (Q.archetype === 'home') {
      add({ id, at: st, note: Q.note || 'front yard: family together, kid jumps', draw(lt, d, t, blit) {
        const kk = eio(clamp(lt / d)), jump = lt > hit; mdDad.at(-0.8, 0, -1.0); mdMom.at(0.8, 0, -1.1); mdMay.at(0.05, 0, -0.7);
        mdDad.group.visible = mdMom.group.visible = mdMay.group.visible = true; mdGma.group.visible = mdCousin.group.visible = false; gma.door.rotation.y = 0;
        mdDad.set({ mood: 'happy', armL: [20, 10], blink: blink(t) });
        mdMom.set({ mood: 'happy', talk: talk(t, 1), armR: [lerp(30, 130 + Math.sin(t * 8) * 16, jump ? 1 : 0.2), -30], look: [-0.6, 0.3], blink: blink(t, 1.2) });
        mdMay.set({ mood: 'happy', armL: [140, 20], armR: [140, 20], legs: jump || Math.sin(t * 8) > 0.3 ? 'jump' : 'stand', look: [0, -0.4], blink: blink(t, 0.5) });
        shoot(MD.scene, mdPeople, V3(-1.0, 1.7, 4.6), V3(-0.3, 1.5, 3.6), V3(0, 1.3, -1), null, kk, { ...LOOKS.field, fov: 52 });
        blit(); ribbon(Q.pill || '', 330, eob(seg(lt, 0.08, 0.4)));
      } });
      cue(st, 'whoosh'); if (Q.pill) cue(st + 0.1, 'pop', { gain: 0.5 }); cue(st + hit, 'boing', { gain: 0.55 });
      return;
    }

    if (Q.archetype === 'signpost') {
      add({ id, at: st, note: Q.note || 'crossroads signpost tilt up, then off toward the hills', draw(lt, d, t, blit) {
        const kk = eio(clamp(lt / d)); [mdDad, mdMom, mdMay, mdGma, mdCousin].forEach((p) => (p.group.visible = false)); gma.door.rotation.y = 0;
        shoot(MD.scene, mdPeople, V3(3.4, 2.3, 5.6), V3(4.1, 4.7, 3.2), V3(5.5, 2.3, 2.5), V3(40, 3.5, -60), kk, { ...LOOKS.field, fov: 42 }, 4);
        blit(); ribbon(Q.pill || '', 330, eob(seg(lt, 0.08, 0.4)));
      } });
      cue(st, 'whoosh'); cue(st + 0.1, 'slide', { dur: Math.min(1.6, d * 0.5), gain: 0.5 });
      return;
    }

    if (Q.archetype === 'train') {
      add({ id, at: st, note: Q.note || 'steam train with the U.S. MAIL car crosses the meadow', draw(lt, d, t, blit) {
        const kk = eio(clamp(lt / d)), x = -10 + lt * 5.5; tr.position.x = x; tr.update(t);
        shoot(TR.scene, [], V3(x + 8, 1.6, -3.2), V3(x + 6.2, 2.6, -5.0), V3(x + 0.5, 2.0, -12), V3(x - 1.2, 2.0, -12), kk, { ...LOOKS.field, aperture: 0.0005, fov: 48 }, 11);
        blit(); ribbon(Q.pill || '', 330, eob(seg(lt, 0.08, 0.4)));
      } });
      cue(st, 'whoosh'); cue(st + 0.05, 'chug', { dur: Math.min(d, 6), gain: 0.85 });
      return;
    }

    if (Q.archetype === 'mailcar') {
      add({ id, at: st, note: Q.note || 'inside the mail car: May on a mail sack, clerk tips cap', draw(lt, d, t, blit) {
        const kk = eio(clamp(lt / d)), tip = eo(seg(lt, hit, hit + 0.3)); MC.window.material.map.offset.x = (t * 0.25) % 1;
        mcMay.at(-0.55, 0, -3.15); mcCousin.at(0.12, 0, -3.95); mcMay.group.visible = mcCousin.group.visible = true;
        mcMay.set({ mood: 'happy', legs: 'sit', armL: [40, -30], armR: [40, -30], look: [0.6, 0], blink: blink(t), bob: Math.abs(Math.sin(t * 9)) * 4 });
        mcCousin.set({ mood: tip > 0.2 ? 'proud' : 'neutral', armL: [lerp(30, 150, tip), lerp(-60, 10, tip)], armR: [40, -80], holdR: PROPS.letters, look: [-0.6, 0], v: 'l' });
        shoot(MC.scene, [mcMay, mcCousin], V3(-0.3, 1.35, -0.7), V3(-0.2, 1.25, -1.1), V3(-0.2, 1.0, -3.6), null, kk, { ...LOOKS.room, fov: 54 });
        blit(); ribbon(Q.pill || '', 330, eob(seg(lt, 0.08, 0.4)));
      } });
      cue(st, 'whoosh'); cue(st + 0.05, 'chug', { dur: Math.min(d, 6), gain: 0.5 }); cue(st + hit, 'pop', { gain: 0.6 });
      return;
    }

    if (Q.archetype === 'office') {
      add({ id, at: st, note: Q.note || 'office: boss slams the stamp, NOTICE card pops', draw(lt, d, t, blit) {
        const kk = eio(clamp(lt / d)), sw = clamp(lt / Math.max(0.3, hit)), pop = (lt - hit) / 0.22;
        ofBoss.at(0.4, 0, -3.95); notice.visible = false;
        ofBoss.set({ mood: lt > hit ? 'angry' : 'neutral', armR: [lerp(40, 140, eo(sw)) - clamp(pop) * 110, -20], holdR: PROPS.rubberStamp, armL: [20, 10], v: 'rs', lean: lt > hit ? 4 : 0 });
        shoot(OF.scene, [ofBoss], V3(0.6, 1.7, 0.4), V3(0.5, 1.65, -0.5), V3(0.4, 1.45, -4), null, kk, LOOKS.room);
        blit(); noticeCard((Q.label || 'NO PEOPLE').toUpperCase(), (Q.pill || 'MAY BE SENT').toUpperCase(), pop);
        if (Q.pill2) ribbon(Q.pill2, 300, eob(seg(lt, 0.08, 0.4)));
      } });
      cue(st, 'whoosh'); cue(st + hit, 'stamp', { gain: 1 }); cue(st + hit + 0.05, 'slam', { gain: 0.6 });
      return;
    }

    if (Q.archetype === 'outro') {
      add({ id, at: st, note: Q.note || 'closing: the whole cast waves at the camera', draw(lt, d, t, blit) {
        const kk = eio(clamp(lt / d)), wave = Math.sin(t * 8), on = lt > hit;
        mdDad.group.position.copy(gmaFront(2.3, 5.2)); mdMom.group.position.copy(gmaFront(-0.5, 5.1)); mdMay.group.position.copy(gmaFront(1.35, 4.75)).setY(0.0); mdCousin.group.position.copy(gmaFront(3.3, 5.5)); mdGma.group.position.copy(gmaFront(0.95, 3.35));
        mdDad.group.visible = mdMom.group.visible = mdMay.group.visible = mdGma.group.visible = mdCousin.group.visible = true; gma.door.rotation.y = 0;
        mdDad.set({ mood: 'happy', armR: [145 + wave * 16, 10], blink: blink(t) });
        mdMom.set({ mood: 'happy', armL: [145 - wave * 16, 10], blink: blink(t, 1) });
        mdMay.set({ mood: 'happy', armL: [145 + wave * 18, 10], armR: [145 - wave * 18, 10], legs: on || wave > 0.2 ? 'jump' : 'stand', bob: on ? -10 * Math.abs(wave) : 0 });
        mdCousin.set({ mood: 'happy', armR: [145 + wave * 14, 10], blink: blink(t, 2) });
        mdGma.set({ mood: 'laugh', armR: [145 + wave * 18, 10], armL: [30, 10], blink: blink(t, 0.6) });
        shoot(MD.scene, mdPeople, gmaFront(1.3, 11.8).setY(2.3), gmaFront(1.3, 9.8).setY(2.7), gmaFront(1.2, 4.4).setY(1.5), null, kk, { ...LOOKS.field, fov: 46 });
        blit(); ribbon(Q.pill || 'THE END', 330, eob(seg(lt, 0.08, 0.42)), '#F2C230');
        for (let j = 0; j < 14; j++) { const px = (j * 197 + lt * (40 + (j % 4) * 18)) % 1160 - 40, py = 760 + ((j * 311) % 1050) - ((lt * (50 + (j % 5) * 14)) % 400); ctx.save(); ctx.translate(px, py); ctx.rotate(lt * 2 + j); ctx.fillStyle = ['#F2C230', '#D8343F', '#3C6FB6', '#F4EBD6'][j % 4]; ctx.globalAlpha = on ? 0.95 : 0.55; ctx.fillRect(-9, -15, 18, 30); ctx.restore(); }
      } });
      cue(st, 'whoosh'); cue(st + 0.1, 'pop', { gain: 0.5 }); cue(st + hit, 'sparkle', { dur: 1.2, gain: 0.6 });
      return;
    }

    // default: street crane
    add({ id, at: st, note: Q.note || 'main street crane down toward the post office, family walks', draw(lt, d, t, blit) {
      const kk = eio(clamp(lt / d)), z = POz;
      stMan.group.visible = false; [stDad, stMom, stMay].forEach((p) => (p.group.visible = true));
      stDad.at(-5.0, 0.18, z - 3.2 + kk * 1.6); stMom.at(-4.6, 0.18, z - 2.4 + kk * 1.6); stMay.at(-4.8, 0.18, z - 2.8 + kk * 1.6);
      [stDad, stMom].forEach((p, j) => p.set({ legs: 'walk', phase: t * 7 + j * 2, mood: 'happy', blink: blink(t, j) }));
      stMay.set({ legs: 'walk', phase: t * 9, mood: 'happy', armL: [40, 20], blink: blink(t, 1.3) });
      shoot(ST.scene, streetPeople(), V3(0.5, 6.0, z - 22), V3(-2.3, 1.7, z - 6.4), V3(-2.5, 3.0, z), V3(-4.8, 1.25, z - 1.5), kk, { ...LOOKS.street, fov: 44 });
      blit(); ribbon(Q.pill || '', 330, eob(seg(lt, 0.08, 0.4)));
    } });
    cue(st, 'whoosh', { gain: 0.6 }); if (Q.pill) cue(st + 0.1, 'pop', { gain: 0.5 });
  });

  return { shots: S, cues: CUES };
}
`;
}
