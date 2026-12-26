// RenderFlow AI — browser UI test (Playwright-core + system Chrome).
// Covers the landing page (desktop / lite / mobile + fullscreen preview) and a real Studio flow:
// style pick → local plan → storyboard edit → config change/reset → providers → Generate (SSE) →
// verified export → timeline + shot preview → re-render (resume) → history duplicate/delete/open, at desktop + mobile sizes.
//
// Requirements: a running server (npm start) and Playwright-core. It is NOT a project dependency — point at any install:
//   PowerShell:  $env:PLAYWRIGHT_CORE='C:\path\to\node_modules\playwright-core'; node tools/ui-test.mjs
//   or install it once in a scratch dir:  npm i --prefix C:\temp\pw playwright-core
// Options: BASE (default http://127.0.0.1:8787), CHROME (default: system Chrome), UI_SHOTS (default data/ui-shots).
// The test creates a throwaway project, renders a ~26 s 1080×1920 Inside Out film twice (first run + checkpoint resume)
// and deletes its own duplicate + mobile test projects. Runtime: ~6–10 min on the reference machine.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core'));
} catch (e) {
  console.error('playwright-core not found. Install it in a scratch folder and set PLAYWRIGHT_CORE to its path.\n', e.message);
  process.exit(2);
}

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const CHROME = process.env.CHROME || (fs.existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '');
const OUT = process.env.UI_SHOTS ? path.resolve(process.env.UI_SHOTS) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'ui-shots');
fs.mkdirSync(OUT, { recursive: true });

const results = [];
function ok(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail: String(detail).slice(0, 400) });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`);
  return !!cond;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, timeout = 15000, every = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const v = await fn(); if (v) return v; } catch { /* retry */ }
    await sleep(every);
  }
  return null;
}
const api = async (p, init) => { const r = await fetch(BASE + p, init); const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };

function track(page, bag) {
  page.on('console', (m) => { if (m.type() === 'error') bag.console.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => bag.pageErrors.push(String(e.message || e).slice(0, 300)));
  page.on('requestfailed', (r) => { const f = r.failure()?.errorText || ''; if (!/ERR_ABORTED|NS_BINDING_ABORTED/i.test(f)) bag.failed.push(`${r.method()} ${r.url().slice(0, 140)} ${f}`); });
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon\.ico/.test(r.url())) bag.bad.push(`${r.status()} ${r.url().slice(0, 140)}`); });
}
function newBag() { return { console: [], pageErrors: [], failed: [], bad: [] }; }
const bagClear = (b) => { b.console.length = 0; b.pageErrors.length = 0; b.failed.length = 0; b.bad.length = 0; };
const bagText = (b) => [...b.pageErrors, ...b.console, ...b.failed, ...b.bad].slice(0, 4).join(' | ');

const browser = await chromium.launch({
  ...(CHROME ? { executablePath: CHROME } : { channel: 'chrome' }), headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--window-size=1440,900'],
});

// ============================================================================
// A. Landing — desktop
// ============================================================================
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage(); const bag = newBag(); track(page, bag);
  console.log('\n— Landing (desktop 1440×900) —');
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h1', { timeout: 15000 });
  const heroTitle = await waitUntil(async () => { const t = await page.locator('h1').first().innerText(); return /Write\.\s*Generate\./.test(t) && /Animate\.\s*Render\./.test(t) ? t : null; }, 10000, 150);
  ok('landing h1 renders', !!heroTitle, (heroTitle || await page.locator('h1').first().innerText()).replace(/\s+/g, ' '));
  await page.waitForSelector('.style-card:not(.skeleton)', { state: 'attached', timeout: 15000 });
  ok('six style cards', (await page.locator('.style-card').count()) === 6, `${await page.locator('.style-card').count()} cards`);
  // 3D hero readiness (async dynamic import of Three.js)
  const hero3d = await waitUntil(() => page.locator('.hero3d.is-ready canvas').count(), 30000, 400);
  ok('hero 3D canvas becomes ready', !!hero3d, hero3d ? 'hero3d.is-ready + canvas' : 'not ready within 30s');
  if (hero3d) {
    const ci = await page.evaluate(() => { const c = document.querySelector('.hero3d canvas'); return c ? { w: c.width, h: c.height, webgl: !!(c.getContext('webgl2') || c.getContext('webgl')) } : null; });
    ok('hero canvas has size + GL context', !!ci && ci.w > 50 && ci.h > 50, JSON.stringify(ci));
  }
  await sleep(1500);
  const cards = await page.evaluate(() => [...document.querySelectorAll('.style-card')].map((c) => {
    const v = c.querySelector('video'); const h3 = c.querySelector('h3');
    return { name: h3?.textContent, src: v?.getAttribute('src') || '', poster: v?.getAttribute('poster') || '', ready: v?.readyState ?? -1, w: v?.videoWidth ?? 0, h: v?.videoHeight ?? 0, err: v?.error?.code ?? null };
  }));
  ok('every style card has a real video preview', cards.every((c) => c.src.startsWith('/examples/') && c.src.endsWith('.mp4') && c.poster.endsWith('.jpg')), cards.map((c) => `${c.name}:${c.src.split('/').pop()}:${c.ready}/${c.w}x${c.h}`).join(' · '));
  ok('all six preview videos loaded metadata (540×960)', cards.every((c) => c.ready >= 1 && c.w === 540 && c.h === 960 && c.err === null), cards.map((c) => `${c.name}:${c.w}x${c.h}:rs${c.ready}`).join(' · '));
  // hover plays
  await page.locator('.style-card').first().scrollIntoViewIfNeeded();
  await sleep(1300);
  await page.locator('.style-card').first().hover();
  await sleep(1200);
  const playing = await page.evaluate(() => { const v = document.querySelector('.style-card video'); return v ? { paused: v.paused, t: v.currentTime } : null; });
  ok('hovering a style card plays its preview', !!playing && playing.paused === false && playing.t > 0.05, JSON.stringify(playing));
  await page.mouse.move(5, 5);

  // workflow / providers / modes facts
  const facts = await page.evaluate(() => ({
    steps: document.querySelectorAll('.workflow-step').length,
    modeCards: document.querySelectorAll('.mode-card').length,
    provOn: document.querySelectorAll('.provider-chip.on').length,
    pickRows: document.querySelectorAll('.pick-row').length,
    sectionIds: [...document.querySelectorAll('section[id]')].map((s) => s.id),
    revealTotal: document.querySelectorAll('[data-reveal]').length,
    useCases: document.querySelectorAll('.style-card .chips .chip').length,
  }));
  ok('14-step workflow is listed', facts.steps === 14, `steps=${facts.steps}`);
  ok('performance modes section (3 cards)', facts.modeCards === 3, `modes=${facts.modeCards}`);
  ok('live AI providers + per-task routing rendered', facts.provOn >= 1 && facts.pickRows >= 1, `on=${facts.provOn} pickRows=${facts.pickRows}`);
  ok('style cards list recommended use cases', facts.useCases >= 12, `${facts.useCases} chips`);

  // scroll through whole page so every [data-reveal] element is revealed
  const docH = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < docH; y += 600) { await page.evaluate((yy) => window.scrollTo(0, yy), y); await sleep(90); }
  await sleep(900);
  const hiddenReveals = await page.evaluate(() => [...document.querySelectorAll('[data-reveal]')].filter((el) => { const cs = getComputedStyle(el); return cs.display !== 'none' && (cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.9); }).length);
  ok('scroll reveals make all sections visible', hiddenReveals === 0, `${hiddenReveals} still transparent of ${facts.revealTotal} reveal elements`);
  await page.evaluate(() => window.scrollTo(0, 0)); await sleep(500);
  await page.screenshot({ path: path.join(OUT, 'landing-hero-desktop.png') });
  await page.locator('#styles').scrollIntoViewIfNeeded(); await sleep(700);
  await page.screenshot({ path: path.join(OUT, 'landing-styles-desktop.png') });

  // fullscreen preview modal
  const playBtn = page.locator('[aria-label="Open fullscreen preview of Inside Out"]');
  await playBtn.scrollIntoViewIfNeeded(); await playBtn.click();
  await page.waitForSelector('.modal .preview-player video', { timeout: 8000 });
  const modal = await page.evaluate(() => { const m = document.querySelector('.modal'); const v = m?.querySelector('.preview-player video'); return { title: m?.querySelector('.modal-title')?.textContent || '', src: v?.getAttribute('src') || '', dna: m?.querySelectorAll('.dna-list dt').length || 0, dds: [...(m?.querySelectorAll('.dna-list dd') || [])].map((d) => d.textContent.trim()).slice(0, 3) }; });
  ok('fullscreen preview opens with the real style video', /Inside Out/.test(modal.title) && modal.src === '/examples/inside-out.mp4', `${modal.title.trim()} · ${modal.src}`);
  ok('preview modal shows style DNA details', modal.dna >= 4 && modal.dds.length >= 3, `dt=${modal.dna} · ${modal.dds.join(' | ')}`);
  await sleep(1400);
  ok('preview video is playing inside the modal', await page.evaluate(() => { const v = document.querySelector('.modal .preview-player video'); return !!v && v.readyState >= 2 && v.currentTime > 0.05; }), await page.evaluate(() => { const v = document.querySelector('.modal .preview-player video'); return v ? `t=${v.currentTime.toFixed(2)} ready=${v.readyState}` : 'none'; }));
  await page.screenshot({ path: path.join(OUT, 'landing-preview-modal.png') });
  await page.keyboard.press('Escape'); await sleep(300);
  ok('Escape closes the preview modal', (await page.locator('.modal').count()) === 0);

  // overflow check at desktop
  const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  ok('no horizontal overflow (desktop)', overflow.sw <= overflow.iw + 1, JSON.stringify(overflow));
  ok('landing: no console/page errors or failed requests', bag.console.length + bag.pageErrors.length + bag.failed.length + bag.bad.length === 0, bagText(bag));
  await bagClear(bag);

  // "Use style" CTA should deep-link into Studio with ?style=
  await page.locator('.style-card').first().locator('button:has-text("Use style")').click();
  await page.waitForURL(/\/studio\?style=/, { timeout: 8000 });
  ok('“Use style” navigates to /studio?style=<id>', /\/studio\?style=deep-dive/.test(page.url()), page.url());
  await ctx.close();
}

// ============================================================================
// B. Landing — Lite mode (no WebGL / no motion libs)
// ============================================================================
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage(); const bag = newBag(); track(page, bag);
  console.log('\n— Landing (lite mode ?lite=1) —');
  await page.goto(BASE + '/?lite=1', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.style-card:not(.skeleton)', { state: 'attached', timeout: 15000 });
  await sleep(1500);
  const lite = await page.evaluate(() => ({
    cards: document.querySelectorAll('.style-card').length,
    canvases: document.querySelectorAll('canvas').length,
    hero3d: document.querySelectorAll('.hero3d').length,
    staticCollage: !!document.querySelector('.hero-collage.is-static'),
    collageVideos: document.querySelectorAll('.hero-collage video').length,
    collageImgs: [...document.querySelectorAll('.hero-collage .collage-card img')].filter((i) => i.complete && i.naturalWidth > 0).length,
    revealHidden: [...document.querySelectorAll('[data-reveal]')].filter((el) => parseFloat(getComputedStyle(el).opacity) < 0.9).length,
  }));
  ok('lite: six style cards still render', lite.cards === 6, JSON.stringify(lite));
  ok('lite: 3D hero is skipped (no canvas, no WebGL request)', lite.canvases === 0 && lite.hero3d === 0 && lite.staticCollage, `canvases=${lite.canvases} hero3d=${lite.hero3d} static=${lite.staticCollage}`);
  ok('lite: static poster collage is shown instead (3 real posters, no video)', lite.collageImgs === 3 && lite.collageVideos === 0, `imgs=${lite.collageImgs} videos=${lite.collageVideos}`);
  ok('lite: content visible without scroll animations', lite.revealHidden === 0, `hidden=${lite.revealHidden}`);
  ok('lite: no console/page errors', bag.console.length + bag.pageErrors.length + bag.failed.length + bag.bad.length === 0, bagText(bag));
  await page.screenshot({ path: path.join(OUT, 'landing-lite.png') });
  await ctx.close();
}

// ============================================================================
// C. Landing — Mobile 390×844
// ============================================================================
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage(); const bag = newBag(); track(page, bag);
  console.log('\n— Landing (mobile 390×844) —');
  await page.goto(BASE + '/?lite=1', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.style-card:not(.skeleton)', { state: 'attached', timeout: 15000 });
  await sleep(800);
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, burger: !!document.querySelector('.nav-burger') && getComputedStyle(document.querySelector('.nav-burger')).display !== 'none', cards: document.querySelectorAll('.style-card').length }));
  ok('mobile: no horizontal overflow', m.sw <= m.iw + 1, JSON.stringify(m));
  ok('mobile: burger menu visible, cards render', m.burger && m.cards === 6, JSON.stringify(m));
  await page.locator('.nav-burger').click(); await sleep(250);
  const open = await page.evaluate(() => { const n = document.querySelector('.nav-links'); const r = n?.getBoundingClientRect(); return { cls: n?.className, vis: !!r && r.width > 100 && r.height > 100, sw: document.documentElement.scrollWidth, iw: window.innerWidth }; });
  ok('mobile: burger opens nav menu', open.vis && open.sw <= open.iw + 1, JSON.stringify(open));
  await page.screenshot({ path: path.join(OUT, 'landing-mobile-menu.png') });
  await page.locator('.nav-burger').click();
  await page.locator('#styles').scrollIntoViewIfNeeded(); await sleep(500);
  const cols = await page.evaluate(() => [...document.querySelectorAll('.style-card')].slice(0, 3).map((c) => Math.round(c.getBoundingClientRect().left)));
  ok('mobile: style cards stack in one column', new Set(cols).size === 1, JSON.stringify(cols));
  await page.screenshot({ path: path.join(OUT, 'landing-mobile-styles.png') });
  ok('mobile: no console/page errors', bag.console.length + bag.pageErrors.length + bag.failed.length + bag.bad.length === 0, bagText(bag));
  await ctx.close();
}

// ============================================================================
// D. Studio — end-to-end
// ============================================================================
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage(); const bag = newBag(); track(page, bag);
  const shot = async (n) => page.screenshot({ path: path.join(OUT, n), fullPage: false });
  console.log('\n— Studio (desktop 1440×1000) —');
  await page.goto(BASE + '/studio', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h1:has-text("Studio")', { timeout: 20000 });
  await page.waitForSelector('textarea.script-input:not([disabled])', { timeout: 20000 });
  ok('studio boots with styles/config/providers', (await page.locator('.style-pick').count()) === 6 && (await page.locator('.config-card').count()) === 1, `${await page.locator('.style-pick').count()} styles`);

  // choose style
  await page.locator('.style-pick:has-text("Inside Out")').click();
  await page.waitForSelector('.style-pick.is-on:has-text("Inside Out")', { timeout: 5000 });
  const sum0 = (await page.locator('.cfg-summary').innerText()).replace(/\s+/g, ' ');
  ok('style picker switches style + config summary (9:16 · 1080×1920)', /9:16/.test(sum0) && /1080×1920/.test(sum0) && /Inside Out/.test(await page.locator('.style-pick.is-on').innerText()), sum0);
  ok('voice select lists only options matching server schema', await page.evaluate(() => { const sel = [...document.querySelectorAll('.config-card select')].find((s) => [...s.options].some((o) => /am_|af_/.test(o.value))); return sel ? sel.options.length >= 2 : false; }), await page.evaluate(() => { const sel = [...document.querySelectorAll('.config-card select')].find((s) => [...s.options].some((o) => /am_|af_/.test(o.value))); return sel ? [...sel.options].map((o) => o.value).join(',') : 'no voice select'; }));

  // sample script: stays a local draft until the first server action
  const sampleBtn = page.locator('.samples .chip-btn').first();
  await sampleBtn.click();
  const scriptVal = await page.locator('textarea.script-input').inputValue();
  ok('sample script fills the editor', scriptVal.split(/\n+/).filter((l) => l.trim()).length >= 3, `${scriptVal.length} chars`);
  const draftState = await page.evaluate(() => ({ url: location.pathname, crumb: document.querySelector('.crumb-project')?.textContent || '', save: document.querySelector('.save-ind')?.textContent || '' }));
  ok('new draft stays local until a server action (no junk projects)', draftState.url === '/studio' && /draft/i.test(draftState.crumb) && /local/i.test(draftState.save), JSON.stringify(draftState));

  // local plan (deterministic, no network) -> creates the project on first server action
  await page.locator('.sb-card button:has-text("Local plan")').first().click();
  await page.waitForSelector('.scene-card', { timeout: 20000 });
  await page.waitForURL(/\/studio\/prj_[a-z0-9]+$/, { timeout: 15000 });
  const pid = page.url().split('/').pop();
  ok('first server action creates a real project (URL /studio/<id>)', /^prj_[a-z0-9]+$/.test(pid), pid);
  await page.waitForFunction(() => /Saved|All changes saved/.test(document.querySelector('.save-ind')?.textContent || ''), null, { timeout: 10000 });
  let pj = (await api(`/api/projects/${pid}`)).project;
  ok('project saved with script + style inside-out + local plan', pj && pj.style === 'inside-out' && pj.script === scriptVal && pj.storyboard.scenes.length >= 2, `${pj?.style} · ${pj?.script?.length} chars · ${pj?.storyboard?.scenes?.length} scenes · save=${await page.locator('.save-ind').innerText()}`);
  const sceneCount = await page.locator('.scene-card').count();
  const tlBefore = { cards: await page.locator('.timeline-card .tl-card').count(), empty: await page.locator('.timeline-card .timeline-empty').count() };
  ok('local plan builds storyboard scenes', sceneCount >= 2, `${sceneCount} scenes`);
  const preNote = [await page.locator('.timeline-head').innerText().catch(() => ''), await page.locator('.timeline-empty').innerText().catch(() => '')].join(' ').replace(/\s+/g, ' ');
  ok('timeline is honest before a render (planned shots listed, no fake thumbnails/timings)', tlBefore.cards === 0 && tlBefore.empty === 1 && /Timings appear here after the first validated build/i.test(preNote) && preNote.includes(`${sceneCount} planned shots`), preNote.slice(0, 210));

  // edit a storyboard field -> debounced PUT
  const firstNonKw = page.locator('.scene-card').first().locator('.scene-fields .field:not(.field-kw) input.input').first();
  const prevVal = await firstNonKw.inputValue();
  await firstNonKw.fill('UI CHECK 01');
  // storyboard autosave is debounced: wait for the server copy rather than trusting the indicator
  pj = await waitUntil(async () => { const r = await api(`/api/projects/${pid}`); const p = r.project; return p && p.storyboard?.scenes?.some((s) => Object.values(s).includes('UI CHECK 01')) && p.storyboard.scenesMeta?.source === 'manual' ? p : null; }, 10000, 300);
  await page.waitForFunction(() => /Saved/.test(document.querySelector('.sb-card .save-state')?.textContent || ''), null, { timeout: 10000 }).catch(() => {});
  ok('storyboard edit is persisted (PUT /api/storyboard)', !!pj && pj.storyboard.scenesMeta?.source === 'manual', pj ? `source=${pj.storyboard.scenesMeta?.source} prev="${prevVal}"` : 'not persisted within 10 s');
  // keyword validation hint
  const kw = page.locator('.scene-card').first().locator('.field-kw input').first();
  if (await kw.count()) {
    const oldKw = await kw.inputValue();
    await kw.fill('zzqqxx');
    await page.waitForSelector('.scene-card .field-kw.invalid', { timeout: 3000 }).catch(() => {});
    const hint = (await page.locator('.scene-card .field-kw .field-label').first().innerText()).replace(/\s+/g, ' ');
    ok('keyword-not-in-line explains it will be ignored', /not in line/i.test(hint), hint);
    await kw.fill(oldKw || 'body');
  }
  await page.waitForFunction(() => /Saved/.test(document.querySelector('.sb-card .save-state')?.textContent || 'Saved'), null, { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(900);

  // config: switch aspect 16:9 -> background selector appears -> persisted -> reset
  await page.locator('.config-card [role="radio"]:has-text("16:9")').click();
  await page.waitForSelector('.config-card .cfg-label:has-text("Background for 16:9")', { timeout: 3000 });
  pj = await waitUntil(async () => { const r = await api(`/api/projects/${pid}`); return r.project?.config?.aspect === '16:9' ? r.project : null; }, 10000, 300) || (await api(`/api/projects/${pid}`)).project;
  ok('aspect change (16:9) persists + reveals background option', pj.config.aspect === '16:9' && /16:9/.test(await page.locator('.cfg-summary').innerText()), `api aspect=${pj.config.aspect} · ${(await page.locator('.cfg-summary').innerText()).replace(/\s+/g, ' ')}`);
  await page.locator('.config-card button[title^="Reset settings"]').click();
  // autosave is debounced (~0.9 s): poll the API until the reset is persisted instead of guessing a delay
  const resetPj = await waitUntil(async () => { const r = await api(`/api/projects/${pid}`); return r.project?.config?.aspect === '9:16' ? r.project : null; }, 10000, 300);
  await page.waitForFunction(() => /Saved|All changes saved/.test(document.querySelector('.save-ind')?.textContent || ''), null, { timeout: 10000 });
  pj = resetPj || (await api(`/api/projects/${pid}`)).project;
  ok('reset restores style defaults (9:16 · balanced · 30 fps)', pj.config.aspect === '9:16' && pj.config.quality === 'balanced' && pj.config.fps === 30, `aspect=${pj.config.aspect} quality=${pj.config.quality} fps=${pj.config.fps} interface=${pj.config.interface ?? 'n/a'}`);

  // providers modal
  await page.locator('.studio-top button:has-text("Providers")').click();
  await page.waitForSelector('.modal .prov-card', { timeout: 8000 });
  const prov = await page.evaluate(() => { const m = document.querySelector('.modal'); const t = m.innerText; return { cards: m.querySelectorAll('.prov-card').length, on: m.querySelectorAll('.prov-card.is-on').length, hasFree: /FreeLLMAPI/i.test(t), leaks: /sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gsk_[A-Za-z0-9]{20,}/.test(t), masked: /•{2,}/.test(t), switches: m.querySelectorAll('[role="switch"]').length, title: m.querySelector('.modal-title')?.textContent || '' }; });
  ok('providers modal lists all 7 providers with live status', prov.cards === 7 && prov.on >= 1 && prov.hasFree, `${prov.cards} cards, ${prov.on} connected, title="${prov.title.replace(/\s+/g, ' ')}"`);
  ok('provider modal never reveals raw keys', !prov.leaks && prov.masked, `leaks=${prov.leaks} masked=${prov.masked}`);
  await shot('studio-providers-modal.png');
  await page.locator('.modal [aria-label="Close dialog"]').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 4000 });

  // engine -> local planner for a deterministic $0 UI render
  await page.locator('select[aria-label="AI provider"]').selectOption('local');
  await page.waitForTimeout(300);
  const engineSub = (await page.locator('.engine-bar-sub').innerText()).replace(/\s+/g, ' ');
  ok('AI engine selector switches to deterministic local planner', /local|no AI|deterministic/i.test(engineSub), engineSub.slice(0, 160));

  // generate
  console.log('  · starting render job…');
  await page.locator('.gen-main').click();
  await page.waitForSelector('.job-card .badge.status-running, .job-card .badge.status-queued', { timeout: 20000 });
  const lockedDuring = await page.locator('textarea.script-input').isDisabled();
  ok('editing is locked while a job is running', lockedDuring, `textarea disabled=${lockedDuring}`);
  const obs = { pcts: [], logs: 0, logsGrew: false, eta: false, last: '', shot: false };
  const pollT0 = Date.now();
  while (Date.now() - pollT0 < 480000) {
    const s = await page.evaluate(() => ({ n: document.querySelectorAll('.log-line').length, p: +(document.querySelector('.job-progress')?.getAttribute('aria-valuenow') || 0), eta: !!document.querySelector('.job-eta')?.textContent?.trim(), now: document.querySelector('.job-stage-now')?.textContent || '', status: document.querySelector('.job-card .badge')?.className || '', running: !!document.querySelector('.job-card .badge.status-running') }));
    if (!obs.pcts.length && !s.running) { await sleep(200); continue; }
    if (!obs.pcts.includes(s.p)) obs.pcts.push(s.p);
    if (s.n > obs.logs) { if (obs.logs > 0) obs.logsGrew = true; obs.logs = s.n; }
    if (s.eta) obs.eta = true;
    if (s.now) obs.last = `${s.now} · ${s.p}%`;
    if (!obs.shot && s.p >= 20 && s.running) { obs.shot = true; await shot('studio-job-running.png'); }
    if (/status-done|status-failed|status-cancelled/.test(s.status)) break;
    await sleep(600);
  }
  ok('SSE job stream drives live logs + stage panel', obs.logsGrew && obs.logs >= 3, `log lines=${obs.logs} grew=${obs.logsGrew} last="${obs.last}"`);
  ok('progress bar advances from real stage progress', obs.pcts.length >= 3 && obs.pcts[obs.pcts.length - 1] === 100, `observed progress values: ${obs.pcts.map((p) => `${p}%`).join(' → ')}`);
  ok('ETA is shown while rendering', obs.eta, `eta=${obs.eta}`);
  // wait for terminal state (poll API too)
  const finalJob = await waitUntil(async () => { const r = await api(`/api/projects/${pid}`); const j = r.project?.lastJob; return j && j.status !== 'running' && j.status !== 'queued' ? j : null; }, 420000, 2000);
  ok('render job completes', finalJob?.status === 'done', finalJob ? `${finalJob.id} ${finalJob.status} in ${((Date.parse(finalJob.finishedAt || 0) - Date.parse(finalJob.createdAt || 0)) / 1000).toFixed(0)}s` : 'timeout');
  await page.waitForSelector('.job-card .badge.status-done', { timeout: 20000 }).catch(() => {});
  await page.waitForSelector('.result-video', { timeout: 15000 });
  ok('UI shows Done + editor unlocked', !(await page.locator('textarea.script-input').isDisabled()) && (await page.locator('.job-card .badge.status-done').count()) === 1, (await page.locator('.job-card .status-done').innerText().catch(() => '')).trim());
  ok('result panel renders the real exported MP4', await page.evaluate(() => { const v = document.querySelector('.result-video'); return !!v && /^\/media\/exports\/rnd_[a-z0-9]+\.mp4$/.test(v.getAttribute('src') || '') && /^\/media\/exports\/rnd_[a-z0-9]+\.jpg$/.test(v.getAttribute('poster') || ''); }), await page.evaluate(() => `${document.querySelector('.result-video')?.getAttribute('src')} · ${document.querySelector('.result-video')?.getAttribute('poster')}`));
  const vm = await waitUntil(() => page.evaluate(() => { const v = document.querySelector('.result-video'); return v && v.readyState >= 1 && v.videoWidth ? { w: v.videoWidth, h: v.videoHeight, rs: v.readyState, dur: v.duration } : null; }), 20000, 500);
  ok('exported video decodes in the browser (1080×1920, has duration)', !!vm && vm.w === 1080 && vm.h === 1920 && vm.dur > 1, JSON.stringify(vm));
  const resUi = await page.evaluate(() => ({ verify: document.querySelector('.result-card .verify-sum')?.textContent?.replace(/\s+/g, ' ').trim() || '', badge: document.querySelector('.result-card .badge-good')?.textContent?.trim() || '', dl: document.querySelector('.result-card a[download$=".mp4"]')?.getAttribute('href') || '', zip: document.querySelector('.result-card a[href*="export.zip"]')?.getAttribute('href') || '', meta: document.querySelector('.result-meta')?.textContent?.replace(/\s+/g, ' ') || '' }));
  ok('quality verification rendered (9/9 passed)', /9\/9 checks passed/.test(resUi.verify) && /Verified/.test(resUi.badge), `${resUi.verify} · ${resUi.badge} · ${resUi.meta}`);
  ok('download + source ZIP links present', /^\/media\/exports\/rnd_.*\.mp4$/.test(resUi.dl) && resUi.zip === `/api/projects/${pid}/export.zip`, `${resUi.dl} · ${resUi.zip}`);
  pj = (await api(`/api/projects/${pid}`)).project;
  const r1 = pj.renders[0];
  ok('server: render verified with 9 stored checks', pj.renders.length === 1 && r1.verified && r1.verifyReport?.checks?.length === 9 && r1.verifyReport.checks.every((c) => c.ok), `${r1.id} ${r1.width}x${r1.height} ${r1.duration?.toFixed(2)}s ${(r1.size / 1048576).toFixed(2)}MB`);
  ok('server: storyboard carries engine shot timings', Array.isArray(pj.storyboard.shots) && pj.storyboard.shots.length === pj.storyboard.scenes.length && pj.storyboard.shots.every((s, i, a) => s.end > s.start && (i === 0 || s.start >= a[i - 1].start - 0.001)), JSON.stringify((pj.storyboard.shots || []).map((s) => [s.start, s.end])));
  const th = await fetch(`${BASE}/media/exports/thumbs/${r1.id}/0.jpg`);
  ok('server: scene thumbnail extracted from exported MP4', th.status === 200 && /image\/jpeg/.test(th.headers.get('content-type') || '') && (await th.arrayBuffer()).byteLength > 500, `${th.status} ${th.headers.get('content-type')} ${th.headers.get('content-length')} bytes`);
  await waitUntil(() => page.evaluate(() => document.querySelectorAll('.config-card .cfg-summary').length > 0), 5000);
  await sleep(600);
  // timeline with real timings + thumbs
  const tl = await page.evaluate(() => ({ n: document.querySelectorAll('.timeline-card .tl-card').length, durs: [...document.querySelectorAll('.timeline-card .tl-dur')].map((d) => d.textContent.trim()), thumbs: [...document.querySelectorAll('.timeline-card .tl-thumb img')].map((i) => i.getAttribute('src') || ''), playable: document.querySelectorAll('.timeline-card .tl-card.is-playable').length }));
  ok('timeline rebuilt with real per-shot durations', tl.n === sceneCount && tl.durs.length === sceneCount && new Set(tl.durs).size > 1 && tl.durs.every((d) => /\d+\.\d+\s*s/.test(d)), `${tl.n} segs · ${tl.durs.join(', ')}`);
  ok('timeline segments show real scene thumbnails', tl.thumbs.length === sceneCount && tl.thumbs.every((s) => s === `/media/exports/thumbs/${r1.id}/0.jpg` || /^\/media\/exports\/thumbs\/rnd_[a-z0-9]+\/\d+\.jpg$/.test(s) && s.includes(r1.id)), tl.thumbs.slice(0, 2).join(' · '));
  // per-shot preview seeking
  await page.locator('.timeline-card .tl-card.is-playable').first().scrollIntoViewIfNeeded();
  await page.locator('.timeline-card .tl-card.is-playable').first().click();
  await page.waitForSelector('.modal .shot-preview video', { timeout: 6000 });
  await sleep(1500);
  const sp = await page.evaluate(() => { const v = document.querySelector('.modal .shot-preview video'); const s = document.querySelector('.modal .shot-preview-info')?.textContent?.replace(/\s+/g, ' ') || ''; return { src: v?.getAttribute('src') || '', t: v?.currentTime ?? -1, rs: v?.readyState ?? -1, info: s.slice(0, 180) }; });
  const shot0 = pj.storyboard.shots[0];
  ok('clicking a timeline shot opens the exported film at that shot’s start time', sp.src.includes(r1.id) && sp.rs >= 1 && sp.t >= shot0.start - 0.15 && sp.t <= shot0.end + 0.05, `t=${sp.t.toFixed(2)} shot=[${shot0.start.toFixed(2)}, ${shot0.end.toFixed(2)}] · ${sp.info}`);
  await page.screenshot({ path: path.join(OUT, 'studio-shot-preview.png') });
  await page.keyboard.press('Escape'); await sleep(300);
  await page.locator('.result-card').scrollIntoViewIfNeeded(); await sleep(400);
  await page.screenshot({ path: path.join(OUT, 'studio-result.png') });

  // re-render last (checkpoint resume)
  console.log('  · starting re-render (resume)…');
  await page.locator('.gen-secondary button:has-text("Re-render last")').click();
  await page.waitForFunction(() => /status-running|status-queued|status-done/.test(document.querySelector('.job-card .badge')?.className || ''), null, { timeout: 15000 });
  const r2done = await waitUntil(async () => { const r = await api(`/api/projects/${pid}`); const p = r.project; return p && p.renders.length >= 2 && !p.activeJob && p.lastJob?.kind === 'rerender' && p.lastJob.status === 'done' ? p : null; }, 420000, 2000);
  ok('re-render resumes from checkpoints and produces a 2nd verified render', !!r2done && r2done.renders.length === 2 && r2done.renders.every((r) => r.verified), r2done ? `${r2done.renders.map((r) => r.id).join(', ')} · rerender ${((Date.parse(r2done.lastJob.finishedAt || 0) - Date.parse(r2done.lastJob.createdAt || 0)) / 1000).toFixed(0)}s · stages: ${r2done.lastJob.stages.map((s) => `${s.id}=${s.status}`).join(' ')}` : 'timeout');
  await page.waitForSelector('.render-versions .rv-item', { timeout: 10000 }).catch(() => {});
  const rv = await page.locator('.render-versions .rv-item').count();
  ok('export panel lists both render versions', rv === 2, `${rv} versions`);
  await shot('studio-two-versions.png');

  // reload deep link restores everything
  await page.goto(`${BASE}/studio/${pid}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.result-video', { timeout: 20000 });
  await page.waitForSelector('.scene-card', { timeout: 15000 });
  const restored = await page.evaluate(() => ({ url: location.pathname, scenes: document.querySelectorAll('.scene-card').length, verify: document.querySelector('.verify-sum')?.textContent?.replace(/\s+/g, ' ').trim() || '', job: document.querySelector('.job-card .job-sub')?.textContent?.replace(/\s+/g, ' ').trim() || '', editor: document.querySelector('textarea.script-input')?.value?.length || 0 }));
  ok('reloading /studio/<id> restores project, storyboard, renders, job log', restored.url === `/studio/${pid}` && restored.scenes >= 2 && /9\/9 checks passed/.test(restored.verify) && restored.editor > 20, JSON.stringify(restored).slice(0, 300));

  // duplicate from history
  const histDup = page.locator(`.hist-item.is-current button[title^="Duplicate project"]`);
  await histDup.scrollIntoViewIfNeeded();
  await histDup.click();
  const dupId = await waitUntil(() => { const m = /\/studio\/(prj_[a-z0-9]+)$/.exec(page.url()); return m && m[1] !== pid ? m[1] : null; }, 20000, 400);
  ok('duplicate creates + opens a copy project', !!dupId, dupId || page.url());
  const dupP = dupId ? (await api(`/api/projects/${dupId}`)).project : null;
  ok('duplicate keeps script/style/config but starts with no renders', !!dupP && dupP.style === 'inside-out' && dupP.script === scriptVal && dupP.renders.length === 0, dupP ? `${dupP.name} · ${dupP.script.length} chars · renders=${dupP.renders.length}` : 'missing');

  // delete duplicate via confirm modal
  await page.locator('.hist-item.is-current button[title^="Delete project"]').scrollIntoViewIfNeeded();
  await page.locator('.hist-item.is-current button[title^="Delete project"]').click();
  await page.waitForSelector('.modal .confirm-text', { timeout: 5000 });
  const cText = (await page.locator('.modal .confirm-text').innerText()).replace(/\s+/g, ' ');
  await page.locator('.modal .modal-foot button.btn-danger').click();
  await waitUntil(async () => page.url().endsWith('/studio') && (await api(`/api/projects/${dupId}`)).status === 404, 15000, 400);
  ok('delete confirm removes the project and resets to a new draft', /cannot be undone/i.test(cText) && page.url().endsWith('/studio') && (await api(`/api/projects/${dupId}`)).status === 404 && (await page.locator('textarea.script-input').inputValue()) === '', `confirm="${cText.slice(0, 80)}…" · url=${new URL(page.url()).pathname}`);

  // reopen original from history
  const histName = page.locator('.hist-name', { hasText: dupP?.name?.replace(/\s*\(copy\).*$/, '') || '' }).first();
  await page.waitForSelector('.hist-item', { timeout: 8000 });
  await page.locator('.hist-item:not(.is-current) .hist-name').first().click();
  await waitUntil(() => /\/studio\/prj_/.test(page.url()), 10000, 300);
  await page.waitForSelector('.result-video', { timeout: 15000 }).catch(() => {});
  const reopened = { url: page.url(), hasResult: (await page.locator('.result-video').count()) > 0 };
  ok('reopening a project from history restores its render', reopened.url === `${BASE}/studio/${pid}` && reopened.hasResult, JSON.stringify(reopened));
  await page.locator('.studio-history').scrollIntoViewIfNeeded(); await sleep(400);
  await shot('studio-history.png');

  // width sanity on studio at 1440
  const ov = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  ok('studio: no horizontal overflow at 1440', ov.sw <= ov.iw + 1, JSON.stringify(ov));
  ok('studio: no console/page errors or failed requests', bag.console.length + bag.pageErrors.length + bag.failed.length + bag.bad.length === 0, bagText(bag));
  await ctx.close();
}

// ============================================================================
// E. Studio — tablet/mobile layout (390×844, lite/reduced-motion)
// ============================================================================
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage(); const bag = newBag(); track(page, bag);
  console.log('\n— Studio (mobile 390×844) —');
  await page.goto(BASE + '/studio?style=stick-story', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h1:has-text("Studio")', { timeout: 20000 });
  await page.waitForSelector('textarea.script-input', { timeout: 15000 });
  await sleep(700);
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, style: document.querySelector('.style-pick.is-on .sp-name')?.textContent || '', cols: ['col-left', 'col-mid', 'col-right'].map((c) => Math.round(document.querySelector('.studio-col.' + c)?.getBoundingClientRect().left || -1)), cards: document.querySelectorAll('.style-pick').length }));
  ok('studio mobile: no horizontal overflow', m.sw <= m.iw + 1, JSON.stringify(m));
  ok('studio mobile: ?style= deep link preselects the style', m.style === 'Stick Story', m.style);
  ok('studio mobile: columns stack vertically', new Set(m.cols).size === 1 && m.cols[0] > 0, JSON.stringify(m.cols));
  await page.screenshot({ path: path.join(OUT, 'studio-mobile.png') });
  await page.locator('.script-card').scrollIntoViewIfNeeded(); await sleep(300);
  await page.locator('.samples .chip-btn').first().click();
  await page.locator('.sb-card').scrollIntoViewIfNeeded(); await sleep(300);
  await page.locator('.sb-card button:has-text("Local plan")').first().click();
  await page.waitForSelector('.scene-card', { timeout: 15000 });
  await page.waitForURL(/\/studio\/prj_/, { timeout: 15000 });
  ok('studio mobile: creating a project + local plan works', (await page.locator('.scene-card').count()) >= 2, `${await page.locator('.scene-card').count()} scenes · ${page.url().split('/').pop()}`);
  await page.screenshot({ path: path.join(OUT, 'studio-mobile-storyboard.png') });
  ok('studio mobile: no console/page errors', bag.console.length + bag.pageErrors.length + bag.failed.length + bag.bad.length === 0, bagText(bag));
  // clean up this throwaway project via API
  const mid = page.url().split('/').pop();
  const del = await fetch(`${BASE}/api/projects/${mid}`, { method: 'DELETE' });
  console.log(`  · cleanup mobile project ${mid}: HTTP ${del.status}`);
  await ctx.close();
}

await browser.close();
const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} UI checks passed${fails.length ? ` — FAILED: ${fails.map((f) => f.name).join(' ; ')}` : ''}`);
fs.writeFileSync(path.join(OUT, 'ui-results.json'), JSON.stringify({ at: new Date().toISOString(), base: BASE, results }, null, 2));
process.exit(fails.length ? 1 : 0);
