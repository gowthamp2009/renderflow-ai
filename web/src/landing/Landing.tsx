// Landing page: interactive 3D hero, six real style previews, scroll storytelling, live AI routing and engine facts.
import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense, type CSSProperties } from 'react';
import { api } from '../lib/api';
import type { HealthInfo, ModelsResponse, ProvidersResponse, StyleInfo } from '../lib/types';
import { Icon, Logo } from '../components/Icon';
import { Spinner } from '../components/ui';
import FullscreenPreview from '../components/FullscreenPreview';
import { isLiteRequested, looksLowPower, prefersReducedMotion, setLitePreference, timeAgo } from '../lib/format';
import { navigate } from '../lib/router';
import type { HeroPreview } from '../components/Hero3D';

const Hero3D = lazy(() => import('../components/Hero3D'));

const WORKFLOW: { n: number; title: string; text: string; who: 'You' | 'Engine' | 'AI' | 'Both'; icon: string }[] = [
  { n: 1, title: 'User Script', text: 'Paste or import your narration. One line becomes one shot, so pacing stays in your hands.', who: 'You', icon: 'text' },
  { n: 2, title: 'Style Selection', text: 'Pick one of six original faceless-shorts styles — 2D canvas or Three.js 3D, each with its own kit.', who: 'You', icon: 'layers' },
  { n: 3, title: 'API Authentication', text: 'Connect a free or local AI provider, or use the auto-discovered local router. Keys stay server-side.', who: 'You', icon: 'key' },
  { n: 4, title: 'Model Discovery', text: 'Each provider’s model list is fetched live and cached for ten minutes — nothing is hard-coded.', who: 'Engine', icon: 'globe' },
  { n: 5, title: 'Model Selection', text: 'Models are scored per task for reliability, context and cost. Unconnected providers are skipped honestly.', who: 'Engine', icon: 'sliders' },
  { n: 6, title: 'Script Analysis', text: 'Topic, hook, tone, key facts, keywords, questions and story beats — or a deterministic local analysis.', who: 'AI', icon: 'zap' },
  { n: 7, title: 'Storyboard Generation', text: 'Every narration line gets a shot archetype and the short on-screen labels that shot needs.', who: 'AI', icon: 'image' },
  { n: 8, title: 'Scene Planning', text: 'Edit any scene’s archetype, labels or keyword in the Studio. Edits are validated before they render.', who: 'You', icon: 'film' },
  { n: 9, title: 'Code Generation', text: 'The style’s own kit compiler emits the scene choreography module the original engine expects.', who: 'Engine', icon: 'cpu' },
  { n: 10, title: 'Code Validation', text: 'Headless Chrome draws the whole film as a check. Failures get one AI repair, then a deterministic local fallback.', who: 'Engine', icon: 'shield' },
  { n: 11, title: 'Preview & Timeline', text: 'Follow every stage live: progress, ETA, logs, and a scene timeline with real thumbnails and timings.', who: 'You', icon: 'play' },
  { n: 12, title: 'Rendering', text: 'Headless Chrome captures every frame, ffmpeg mixes voice, music and sound cues, then composes your aspect ratio.', who: 'Engine', icon: 'film' },
  { n: 13, title: 'Quality Verification', text: 'Nine automated checks run on the export: codec, pixel format, resolution, fps, duration, audio and a full decode.', who: 'Engine', icon: 'shield' },
  { n: 14, title: 'MP4 Export', text: 'Download the verified MP4 and poster, keep every version in history, or export the runnable source bundle as a ZIP.', who: 'Both', icon: 'download' },
];

const CHECKS = [
  ['File written', 'The export exists and is not suspiciously small.'],
  ['Video stream', 'A real video track is present in the container.'],
  ['Codec H.264 / yuv420p', 'Browser- and platform-friendly H.264 in limited-range 4:2:0.'],
  ['Resolution', 'Exact target size for 9:16, 16:9 or 1:1 at 720p or 1080p.'],
  ['Frame rate', 'Measured fps matches the requested fps (24 fps cap in Lite).'],
  ['Narration clock', 'Duration matches the actual voice/word-timing clock.'],
  ['Audio stream', 'A real audio track is present when sound is enabled.'],
  ['Full decode', 'ffmpeg decodes the entire file with zero decoder errors.'],
  ['Audio level', 'Mean volume is checked so silent or broken audio is caught.'],
];

const MODES = [
  { id: 'balanced', name: 'Balanced', tag: 'Default', text: 'Native 3D quality: full internal resolution, 4× MSAA and 2048 px shadows. Honest full-quality renders.' },
  { id: 'performance', name: 'Performance', tag: 'Midsize machines', text: '3D at 75% internal resolution, no MSAA and 1024 px shadows. Much lighter GPU load with the same export size.' },
  { id: 'lite', name: 'Lite', tag: 'Low-end / 2 GB target', text: '3D at 60% internal resolution, no MSAA, a 24 fps cap, lower capture concurrency and a lighter draft mode.' },
];

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'));
  } catch { return false; }
}

function useNow(intervalMs = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), intervalMs); return () => window.clearInterval(t); }, [intervalMs]);
  return now;
}

function StyleCard({ style, index, onPreview }: { style: StyleInfo; index: number; onPreview: (s: StyleInfo) => void }) {
  const vidRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [broken, setBroken] = useState(false);
  const video = style.preview?.video || null;
  const poster = style.preview?.poster || null;
  const touch = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;

  const enter = () => {
    if (!video) return;
    setPlaying(true);
    const v = vidRef.current;
    if (v) { v.currentTime = 0; v.play().catch(() => setPlaying(false)); }
  };
  const leave = () => {
    setPlaying(false);
    const v = vidRef.current;
    if (v) { v.pause(); }
  };

  return (
    <article className={`style-card${playing ? ' is-playing' : ''}`} data-reveal data-reveal-delay={String((index % 3) * 0.08)}
      style={{ '--accent': style.accent, '--accent2': style.accent2, '--text-on': style.textOn } as CSSProperties}>
      <div className="style-media" onMouseEnter={enter} onMouseLeave={leave}>
        {video && !broken ? (
          <video ref={vidRef} className="style-video" src={video} poster={poster || undefined} muted loop playsInline preload="metadata"
            onError={() => setBroken(true)} aria-label={`${style.name} rendered preview`} />
        ) : (
          <div className="style-fallback" style={{ background: `linear-gradient(160deg, ${style.palette[0]} 0%, ${style.palette[2] || style.accent} 58%, ${style.palette[5] || style.accent2} 100%)` }}>
            <span className="fallback-title" style={{ color: style.textOn }}>{style.name}</span>
            <small>{poster ? 'Poster preview' : 'Preview clip not rendered yet — run "npm run assets"'}</small>
          </div>
        )}
        {video && poster && broken && <img className="style-poster" src={poster} alt={`${style.name} poster frame`} loading="lazy" />}
        <div className="style-media-top">
          <span className={`chip engine-${style.engine}`}>{style.engine === '3d' ? 'Three.js 3D' : '2D canvas'}</span>
          <span className="chip chip-dark">{style.durationHint[0]}–{style.durationHint[1]} s</span>
        </div>
        <button type="button" className="style-play" onClick={() => onPreview(style)} aria-label={`Open fullscreen preview of ${style.name}`}>
          <Icon name={playing ? 'expand' : 'play'} size={20} />
        </button>
        <div className="style-media-bottom">
          <div className="style-palette" aria-hidden="true">{style.palette.slice(0, 6).map((c) => <i key={c} style={{ background: c }} />)}</div>
          <span className="style-hint">{video ? (touch ? 'Tap to play · tap to expand' : 'Hover to play · click to expand') : 'Preview pending'}</span>
        </div>
      </div>
      <div className="style-body">
        <div className="style-title-row">
          <h3>{style.name}</h3>
          <button type="button" className="link-btn" onClick={() => navigate(`/studio?style=${style.id}`)}>Use style <Icon name="arrow" size={14} /></button>
        </div>
        <p className="style-tag">{style.tagline}</p>
        <p className="style-desc">{style.description}</p>
        <div className="chips">{style.useCases.map((u) => <span className="chip" key={u}>{u}</span>)}</div>
      </div>
    </article>
  );
}

export default function Landing() {
  const [styles, setStyles] = useState<StyleInfo[]>([]);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [providers, setProviders] = useState<ProvidersResponse | null>(null);
  const [picks, setPicks] = useState<{ provider: string; label: string; count: number; models: ModelsResponse } | null>(null);
  const [picksNote, setPicksNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<StyleInfo | null>(null);
  const [lite, setLite] = useState<boolean>(() => isLiteRequested());
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const lowPower = useMemo(() => looksLowPower(null), []);
  const webgl = useMemo(() => webglAvailable(), []);
  const lenisRef = useRef<{ scrollTo: (t: Element | number, o?: Record<string, unknown>) => void; destroy: () => void } | null>(null);
  const now = useNow(30000);

  const load = useCallback(async () => {
    setLoading(true); setLoadError(null);
    const [st, he, pr] = await Promise.allSettled([api.styles(), api.health(), api.providers()]);
    if (st.status === 'fulfilled') setStyles(st.value.styles);
    if (he.status === 'fulfilled') setHealth(he.value);
    if (pr.status === 'fulfilled') setProviders(pr.value);
    if (st.status === 'rejected') setLoadError(st.reason?.message || 'Could not load styles from the server.');
    setLoading(false);
    // Real model discovery for the live AI panel. A configured provider can be temporarily unreachable
    // (e.g. a local router that is not running): try each configured provider, keep whichever returns real
    // models, and otherwise fall back to the per-task routing snapshot (which includes the local planner).
    if (pr.status === 'fulfilled') {
      const configured = pr.value.providers.filter((p) => p.configured && p.id !== 'local');
      const ordered = [...configured].sort((a, b) => Number(b.id === 'freellmapi') - Number(a.id === 'freellmapi'));
      let loaded = false;
      let note: string | null = null;
      for (const p of ordered) {
        const label = p.displayName || p.name;
        try {
          const m = await api.providerModels(p.id, false);
          if (m.count > 0) {
            setPicks({ provider: p.id, label, count: m.count, models: m });
            setPicksNote(m.error ? `Live discovery failed (${m.error}); showing cached models from the last successful check.` : null);
            loaded = true;
            break;
          }
          note = m.error ? `${label}: ${m.error}` : `${label}: no models discovered yet (is the service running?)`;
        } catch (e) {
          note = `${label}: ${e instanceof Error ? e.message : 'model discovery failed'}`;
        }
      }
      if (!loaded) { setPicks(null); setPicksNote(note); }
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Low-end adaptation: auto-enable the Lite landing/hero profile on constrained devices.
  useEffect(() => {
    if (!lite && (lowPower || (health?.system?.lowMemory ?? false))) {
      const auto = !sessionStorage.getItem('rf_lite_manual_off');
      if (auto) setLite(true);
    }
  }, [lowPower, health, lite]);

  const applyLite = (on: boolean) => {
    setLite(on);
    setLitePreference(on);
    try { if (!on) sessionStorage.setItem('rf_lite_manual_off', '1'); else sessionStorage.removeItem('rf_lite_manual_off'); } catch { /* ignore */ }
  };

  const ready = !loading;

  // Scroll storytelling: Lenis smooth scroll + GSAP ScrollTrigger reveals, lazily imported and fully cleaned up.
  useEffect(() => {
    if (!ready) return;
    if (reduced || lite) return; // reduced motion / lite: content is fully visible with zero motion libraries
    let cancelled = false;
    let cleanup = () => {};
    (async () => {
      try {
        const [gsapMod, stMod, lenisMod] = await Promise.all([import('gsap'), import('gsap/ScrollTrigger'), import('lenis')]);
        if (cancelled) return;
        const gsap = (gsapMod as unknown as { gsap?: typeof import('gsap').gsap; default?: typeof import('gsap').gsap }).gsap || (gsapMod as unknown as { default: typeof import('gsap').gsap }).default;
        const ScrollTrigger = (stMod as unknown as { ScrollTrigger?: typeof import('gsap/ScrollTrigger').ScrollTrigger }).ScrollTrigger || (stMod as unknown as { default: typeof import('gsap/ScrollTrigger').ScrollTrigger }).default;
        const Lenis = (lenisMod as unknown as { default: new (o?: Record<string, unknown>) => { on: (e: string, cb: () => void) => void; raf: (t: number) => void; destroy: () => void; scrollTo: (t: Element | number, o?: Record<string, unknown>) => void } }).default;
        gsap.registerPlugin(ScrollTrigger);

        const lenis = new Lenis({ duration: 1.05, smoothWheel: true, wheelMultiplier: 0.95 });
        lenisRef.current = lenis;
        lenis.on('scroll', ScrollTrigger.update);
        const raf = (time: number) => lenis.raf(time * 1000);
        gsap.ticker.add(raf);
        gsap.ticker.lagSmoothing(0);

        const els = gsap.utils.toArray<HTMLElement>('[data-reveal]');
        els.forEach((el) => {
          gsap.fromTo(el, { autoAlpha: 0, y: 34 }, {
            autoAlpha: 1, y: 0, duration: 0.85, ease: 'power3.out', delay: Number(el.dataset.revealDelay || 0),
            scrollTrigger: { trigger: el, start: 'top 92%', once: true },
          });
        });
        if (window.innerWidth > 960) {
          const copy = document.querySelector('.hero-copy');
          if (copy) gsap.to(copy, { y: -50, autoAlpha: 0.25, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: '70% top', scrub: true } });
        }
        const line = document.querySelector('.workflow-rail-fill');
        if (line) gsap.fromTo(line, { scaleY: 0 }, { scaleY: 1, ease: 'none', scrollTrigger: { trigger: '.workflow-list', start: 'top 75%', end: 'bottom 70%', scrub: true } });
        ScrollTrigger.refresh();

        cleanup = () => {
          gsap.ticker.remove(raf);
          try { lenis.destroy(); } catch { /* ignore */ }
          lenisRef.current = null;
          ScrollTrigger.getAll().forEach((t) => t.kill());
        };
      } catch (e) {
        console.warn('[landing] motion setup skipped:', e);
      }
    })();
    return () => { cancelled = true; cleanup(); };
  }, [ready, reduced, lite]);

  // Nav shadow on scroll
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  const scrollToId = useCallback((id: string) => {
    setMenuOpen(false);
    const el = document.getElementById(id);
    if (!el) return;
    if (lenisRef.current) lenisRef.current.scrollTo(el, { offset: -72, duration: 1.1 });
    else el.scrollIntoView({ behavior: reduced || lite ? 'auto' : 'smooth', block: 'start' });
  }, [reduced, lite]);

  const heroPreviews: HeroPreview[] = useMemo(() => styles.map((s) => ({
    id: s.id, name: s.name, video: s.preview?.video || null, poster: s.preview?.poster || null, accent: s.accent, accent2: s.accent2,
  })), [styles]);

  const useStaticHero = lite || reduced || lowPower || !webgl;
  const heroPanels = useMemo(() => {
    const order = ['inside-out', 'tall-tale', 'deep-dive'];
    const picked = order.map((id) => styles.find((s) => s.id === id)).filter(Boolean) as StyleInfo[];
    for (const s of styles) if (picked.length < 3 && !picked.includes(s)) picked.push(s);
    return picked.slice(0, 3);
  }, [styles]);

  const configuredProviders = (providers?.providers || []).filter((p) => p.configured);
  const sys = health?.system;

  return (
    <div className="landing">
      <header className={`nav${scrolled ? ' is-scrolled' : ''}`}>
        <div className="nav-inner">
          <a className="nav-brand" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); scrollToId('top'); }}><Logo /></a>
          <nav className={`nav-links${menuOpen ? ' is-open' : ''}`} aria-label="Main">
            <a href="#styles" onClick={(e) => { e.preventDefault(); scrollToId('styles'); }}>Styles</a>
            <a href="#workflow" onClick={(e) => { e.preventDefault(); scrollToId('workflow'); }}>Workflow</a>
            <a href="#ai" onClick={(e) => { e.preventDefault(); scrollToId('ai'); }}>AI routing</a>
            <a href="#engine" onClick={(e) => { e.preventDefault(); scrollToId('engine'); }}>Engine</a>
          </nav>
          <div className="nav-actions">
            <span className={`pref-pill${lite ? ' on' : ''}`} title="Lite mode skips the 3D hero, smooth scrolling and motion effects for low-end machines">
              <button type="button" onClick={() => applyLite(!lite)} aria-pressed={lite}>Lite {lite ? 'on' : 'off'}</button>
            </span>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/studio')}>Open Studio <Icon name="arrow" size={15} /></button>
            <button type="button" className="icon-btn nav-burger" aria-label="Toggle menu" onClick={() => setMenuOpen((v) => !v)}><Icon name={menuOpen ? 'close' : 'menu'} /></button>
          </div>
        </div>
      </header>

      <main>
        {/* ───────────────────────── HERO ───────────────────────── */}
        <section className="hero" id="top">
          <div className="hero-bg" aria-hidden="true"><div className="hero-orb orb-a" /><div className="hero-orb orb-b" /><div className="hero-grid-bg" /></div>
          <div className="container hero-grid">
            <div className="hero-copy">
              <div className="eyebrow" data-reveal><span className="pulse-dot" /> Zero-cost-first AI video engine</div>
              <h1 data-reveal data-reveal-delay="0.05">Write. <span className="grad">Generate.</span><br />Animate. Render.</h1>
              <p className="hero-sub" data-reveal data-reveal-delay="0.1">
                RenderFlow AI turns your script into an AI-planned, code-generated, quality-verified MP4 — using six original
                <em> faceless-shorts</em> styles, local AI voices and an engine you can run entirely on this machine.
              </p>
              <div className="hero-cta" data-reveal data-reveal-delay="0.15">
                <button type="button" className="btn btn-primary btn-lg" onClick={() => navigate('/studio')}><Icon name="wand" size={18} /> Open the Studio</button>
                <a className="btn btn-ghost btn-lg" href="#styles" onClick={(e) => { e.preventDefault(); scrollToId('styles'); }}>Explore the six styles <Icon name="chevron" size={16} /></a>
              </div>
              <ul className="hero-points" data-reveal data-reveal-delay="0.2">
                <li><Icon name="check" size={14} /> Headless Chrome renders real frames</li>
                <li><Icon name="check" size={14} /> Kokoro + Whisper word-timed captions</li>
                <li><Icon name="check" size={14} /> Every export passes 9 automated checks</li>
              </ul>
            </div>

            <div className={`hero-visual${useStaticHero ? ' is-static-hero' : ''}`} data-reveal data-reveal-delay="0.1">
              {useStaticHero ? (
                <div className={`hero-collage${reduced || lite ? ' is-static' : ''}`} aria-label="Style previews">
                  {heroPanels.map((s, i) => (
                    <button key={s.id} type="button" className={`collage-card collage-${i}`} onClick={() => setPreview(s)}
                      style={{ '--accent': s.accent, '--rot': i === 0 ? '-3deg' : i === 1 ? '3.5deg' : '0deg', background: `linear-gradient(165deg, ${s.palette[0]}, ${s.palette[2] || s.accent} 60%, ${s.palette[5] || s.accent2})` } as CSSProperties}
                      aria-label={`Preview ${s.name}`}>
                      {s.preview?.poster && <img src={s.preview.poster} alt="" loading="lazy" />}
                      <span className="collage-name" style={{ color: s.textOn }}>{s.name}</span>
                    </button>
                  ))}
                  <div className="collage-chip"><span className="pulse-dot" /> {lite ? 'Lite mode · lightweight hero' : 'Real style previews'}</div>
                </div>
              ) : (
                <Suspense fallback={<div className="hero-loading"><Spinner size={22} /> <span>Loading 3D hero…</span></div>}>
                  <Hero3D previews={heroPreviews} lowPower={lowPower} />
                </Suspense>
              )}
              <div className="hero-visual-caption">
                {useStaticHero ? 'Lightweight preview' : 'Live preview clips on a real-time WebGL stage'} · {styles.length || 6} original styles
              </div>
            </div>
          </div>

          <div className="container">
            <div className="stats-strip" data-reveal>
              <div className="stat"><strong>6</strong><span>original rendering styles on the untouched engine</span></div>
              <div className="stat"><strong>14</strong><span>stages from script to verified MP4</span></div>
              <div className="stat"><strong>9</strong><span>automated quality checks on every export</span></div>
              <div className="stat"><strong>$0</strong><span>local voice, local planner, local rendering</span></div>
            </div>
          </div>
        </section>

        {/* ───────────────────────── STYLES ───────────────────────── */}
        <section className="section styles-section" id="styles">
          <div className="container">
            <div className="section-head" data-reveal>
              <div className="eyebrow">The Styles</div>
              <h2>Six original styles.<br /><span className="grad-warm">Zero look-alikes.</span></h2>
              <p>Each style is the original <code>faceless-shorts</code> engine, kit and typography — untouched. RenderFlow plans the storyboard, compiles the scene code for the style’s own kit and renders it. Hover a card to play its real example clip.</p>
            </div>
            {loadError && (
              <div className="notice notice-bad" role="alert">
                <Icon name="alert" size={16} /> {loadError}
                <button type="button" className="link-btn" onClick={load}>Retry</button>
              </div>
            )}
            {loading ? (
              <div className="style-grid" aria-busy="true">
                {Array.from({ length: 6 }).map((_, i) => <div className="style-card skeleton" key={i}><div className="skeleton-media" /><div className="skeleton-body"><div className="skeleton-line w60" /><div className="skeleton-line" /><div className="skeleton-line w80" /></div></div>)}
              </div>
            ) : (
              <div className="style-grid">
                {styles.map((s, i) => <StyleCard key={s.id} style={s} index={i} onPreview={setPreview} />)}
              </div>
            )}
          </div>
        </section>

        {/* ───────────────────────── WORKFLOW ───────────────────────── */}
        <section className="section workflow-section" id="workflow">
          <div className="container">
            <div className="section-head" data-reveal>
              <div className="eyebrow">The Workflow</div>
              <h2>From a plain script to a <span className="grad">verified film.</span></h2>
              <p>Every stage is visible in the Studio as it happens — with real progress, logs, an ETA, retries that resume from checkpoints and an honest audit trail of what the AI actually did.</p>
            </div>
            <div className="workflow-grid">
              <div className="workflow-intro" data-reveal>
                <div className="workflow-rail" aria-hidden="true"><div className="workflow-rail-fill" /></div>
                <h3>One pipeline.<br />No hidden magic.</h3>
                <p>AI helps where language understanding matters: analysing the script, choosing shots and repairing code when needed. Deterministic code does the rest, so the same input gives the same film.</p>
                <ul className="workflow-facts">
                  <li><Icon name="shield" size={16} /> Bounded retries: one AI repair, then a deterministic local fallback.</li>
                  <li><Icon name="clock" size={16} /> Checkpoints let cancelled or failed runs resume without redoing finished work.</li>
                  <li><Icon name="cpu" size={16} /> One render at a time keeps memory predictable on modest machines.</li>
                </ul>
                <div className="workflow-legend">
                  <span className="chip who-You">You</span><span className="chip who-AI">AI</span><span className="chip who-Engine">Engine</span><span className="chip who-Both">You + Engine</span>
                </div>
              </div>
              <ol className="workflow-list">
                {WORKFLOW.map((w) => (
                  <li key={w.n} className="workflow-step" data-reveal>
                    <div className="step-num">{String(w.n).padStart(2, '0')}</div>
                    <div className="step-icon"><Icon name={w.icon} size={18} /></div>
                    <div className="step-body">
                      <div className="step-head"><h4>{w.title}</h4><span className={`chip who-${w.who}`}>{w.who}</span></div>
                      <p>{w.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* ───────────────────────── AI ROUTING ───────────────────────── */}
        <section className="section ai-section" id="ai">
          <div className="container ai-grid">
            <div className="ai-copy" data-reveal>
              <div className="eyebrow">Real AI · Zero-cost first</div>
              <h2>Bring a key, a local router,<br />or <span className="grad-warm">nothing at all.</span></h2>
              <p>RenderFlow talks to real OpenAI-compatible, Gemini and Ollama APIs — and auto-discovers a local FreeLLMAPI router from your OpenCode setup, server-side only. Models are discovered live, scored per task and chosen automatically. If no provider is reachable, it says so and uses the deterministic local planner.</p>
              <ul className="ai-points">
                <li><span className="li-ico"><Icon name="key" size={17} /></span><div><strong>Keys never reach the browser.</strong><span>Credentials are stored server-side; the UI only ever sees a masked hint.</span></div></li>
                <li><span className="li-ico"><Icon name="globe" size={17} /></span><div><strong>Dynamic model discovery.</strong><span>Live model lists with context, pricing and capability tags, cached for ten minutes.</span></div></li>
                <li><span className="li-ico"><Icon name="sliders" size={17} /></span><div><strong>Task-aware selection.</strong><span>Analysis, storyboard and repair each get the best free model, with honest fallbacks.</span></div></li>
                <li><span className="li-ico"><Icon name="robot" size={17} /></span><div><strong>Local planner, always available.</strong><span>A deterministic planner builds a valid storyboard and scene module with no network at all.</span></div></li>
              </ul>
              <button type="button" className="btn btn-ghost" onClick={() => navigate('/studio')}>Connect providers in the Studio <Icon name="arrow" size={15} /></button>
            </div>

            <div className="ai-panel" data-reveal data-reveal-delay="0.1">
              <div className="panel-head">
                <span className="panel-title"><span className={`live-dot${configuredProviders.length ? ' on' : ''}`} /> Live on this machine</span>
                {providers && <button type="button" className="link-btn" onClick={load}><Icon name="refresh" size={13} /> Refresh</button>}
              </div>
              {!providers ? (
                <div className="panel-empty">{loading ? 'Checking providers…' : 'Server not reachable'}</div>
              ) : (
                <>
                  <div className="provider-chips">
                    {providers.providers.map((p) => (
                      <span key={p.id} className={`provider-chip${p.configured ? ' on' : ''}`} title={p.configured ? `${p.baseURL}${p.keyMasked ? ' · key ' + p.keyMasked : ''}` : 'Not connected'}>
                        <i /> {p.displayName || p.name}
                        <em>{p.configured ? `${p.modelCount || '…'} models` : 'off'}</em>
                      </span>
                    ))}
                  </div>
                  {picks ? (
                    <div className="picks">
                      <div className="picks-head"><Icon name="spark" size={15} /> Auto-selection preview · {picks.label} <span className="muted">({picks.count} discovered · {picks.models.stale ? 'cached, live check failed' : picks.models.cached ? 'cached' : 'live'} {timeAgo(picks.models.fetchedAt, now)})</span></div>
                      {picksNote && <p className="muted small">{picksNote}</p>}
                      {(['analyze', 'storyboard', 'codegen', 'repair'] as const).map((task) => {
                        const m = picks.models.recommendations?.[task]?.[0];
                        return (
                          <div className="pick-row" key={task}>
                            <span className="pick-task">{task === 'codegen' ? 'code / repair' : task}</span>
                            {m ? <><code className="pick-model">{m.id}</code><span className="pick-why">{(m.reasons || []).slice(0, 3).join(' · ') || 'scored free model'}</span></> : <span className="pick-why">no suitable free model → local planner</span>}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="picks">
                      <div className="picks-head">
                        <Icon name={configuredProviders.length ? 'globe' : 'robot'} size={15} />
                        {configuredProviders.length ? 'Auto-selection preview · routing snapshot' : 'No AI provider connected yet'}
                      </div>
                      {configuredProviders.length > 0 && picksNote && <p className="muted small">Live model list unavailable ({picksNote}). Showing the current per-task routing; tasks without a reachable free model use the deterministic local planner.</p>}
                      {(['analyze', 'storyboard', 'codegen', 'repair'] as const).map((task) => {
                        const r = providers.routing?.[task];
                        const ai = r && r.engine === 'ai' && r.model;
                        return (
                          <div className="pick-row" key={task}>
                            <span className="pick-task">{task === 'codegen' ? 'code / repair' : task}</span>
                            {ai ? <><code className="pick-model">{r.model}</code><span className="pick-why">{r.provider} · scored free model from the last discovery</span></> : <><code className="pick-model">local planner</code><span className="pick-why">deterministic fallback · no reachable free model</span></>}
                          </div>
                        );
                      })}
                      {!configuredProviders.length && <p className="muted small">The Studio still works end-to-end: the deterministic local analyst and planner produce the analysis, storyboard and scene module. Open the Studio → Providers to connect FreeLLMAPI, Ollama, OpenRouter, Gemini, Groq or a custom endpoint.</p>}
                    </div>
                  )}
                  {health && (
                    <div className="sys-line">
                      <span><i className="ok-dot" /> {sys?.cores} threads · {((sys?.totalMemMB || 0) / 1024).toFixed(1)} GB RAM · {sys?.platform}/{sys?.arch}</span>
                      <span><i className={health.tools.chrome ? 'ok-dot' : 'bad-dot'} /> Chrome {health.tools.chrome ? 'ready' : 'missing'}</span>
                      <span><i className={health.tools.python?.ok ? 'ok-dot' : 'bad-dot'} /> Python voice stack {health.tools.python?.ok ? 'ready' : 'missing'}</span>
                      <span><i className={health.tools.ffmpeg ? 'ok-dot' : 'bad-dot'} /> ffmpeg</span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </section>

        {/* ───────────────────────── ENGINE / QUALITY ───────────────────────── */}
        <section className="section engine-section" id="engine">
          <div className="container">
            <div className="section-head" data-reveal>
              <div className="eyebrow">Built for real machines</div>
              <h2>Premium results, <span className="grad">modest hardware.</span></h2>
              <p>Rendering happens locally in headless Chrome with ffmpeg, so the page stays light and the heavy work is scheduled carefully: one render at a time, lazy-loaded 3D, adaptive quality and checkpoint resume.</p>
            </div>
            <div className="modes-grid">
              {MODES.map((m, i) => (
                <div className="mode-card" key={m.id} data-reveal data-reveal-delay={String(i * 0.07)}>
                  <div className="mode-top"><span className="mode-tag">{m.tag}</span><Icon name={m.id === 'balanced' ? 'spark' : m.id === 'performance' ? 'zap' : 'layers'} size={20} /></div>
                  <h3>{m.name}</h3>
                  <p>{m.text}</p>
                  <div className="mode-meter" aria-hidden="true"><span style={{ width: m.id === 'balanced' ? '100%' : m.id === 'performance' ? '68%' : '42%' }} /></div>
                  <span className="mode-meter-label">{m.id === 'balanced' ? 'Highest fidelity' : m.id === 'performance' ? 'Lighter GPU load' : 'Fits low-end machines'}</span>
                </div>
              ))}
            </div>
            <div className="engine-grid">
              <div className="checks-card" data-reveal>
                <div className="panel-head"><span className="panel-title"><Icon name="shield" size={17} /> Every export is verified</span><span className="chip chip-good">9 checks</span></div>
                <ul className="checks-list">
                  {CHECKS.map(([name, text]) => (
                    <li key={name}><span className="check-ico"><Icon name="check" size={13} /></span><div><strong>{name}</strong><span>{text}</span></div></li>
                  ))}
                </ul>
              </div>
              <div className="facts-card" data-reveal data-reveal-delay="0.08">
                <h3>Honest by design</h3>
                <ul className="facts-list">
                  <li><Icon name="check" size={15} /><div><strong>Real frames, real audio.</strong><span>No simulated progress. Stages report actual tool output from headless Chrome, ffmpeg and Python.</span></div></li>
                  <li><Icon name="check" size={15} /><div><strong>16:9 and 1:1 are composed, not cropped.</strong><span>The engine renders vertical 9:16 natively. Wider formats place the full vertical frame over a blurred copy of itself, or a black/cream background you choose.</span></div></li>
                  <li><Icon name="check" size={15} /><div><strong>No fake 4K.</strong><span>The bundled engines render at 1080×1920, so RenderFlow offers 720p and 1080p only.</span></div></li>
                  <li><Icon name="check" size={15} /><div><strong>Style DNA stays original.</strong><span>Typography, caption style, colour language and cut rhythm are fixed by each style and shown read-only in the Studio.</span></div></li>
                  <li><Icon name="check" size={15} /><div><strong>Demo scripts are real.</strong><span>Built-in sample scripts cover factual topics; AI helpers never invent facts outside your narration.</span></div></li>
                </ul>
                {health && (
                  <div className="hw-card">
                    <div className="hw-row"><span>Detected on this server</span><strong>{sys?.cpu?.replace(/\s+/g, ' ').slice(0, 42) || 'CPU'}</strong></div>
                    <div className="hw-stats">
                      <div><strong>{sys?.cores}</strong><span>threads</span></div>
                      <div><strong>{((sys?.totalMemMB || 0) / 1024).toFixed(1)}</strong><span>GB RAM</span></div>
                      <div><strong>{health.tools.chrome ? 'Yes' : 'No'}</strong><span>headless Chrome</span></div>
                      <div><strong>{health.tools.python?.ok ? 'Yes' : 'No'}</strong><span>voice stack</span></div>
                    </div>
                    <p className="muted small">Low-memory mode switches on automatically when under ~4.5 GB RAM. This page also adapts with Lite mode: no WebGL hero, no motion libraries, lighter assets.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ───────────────────────── CTA ───────────────────────── */}
        <section className="section cta-section">
          <div className="container">
            <div className="cta-band" data-reveal>
              <div className="cta-glow" aria-hidden="true" />
              <div className="eyebrow">Ready when you are</div>
              <h2>Your next short is one script away.</h2>
              <p>Write a few lines, choose a style, and watch RenderFlow plan it, generate the scene code, render the frames and verify the MP4 — right here on your machine.</p>
              <div className="cta-actions">
                <button type="button" className="btn btn-primary btn-lg" onClick={() => navigate('/studio')}><Icon name="wand" size={18} /> Open the Studio</button>
                <button type="button" className="btn btn-ghost btn-lg" onClick={() => scrollToId('styles')}>Browse styles</button>
              </div>
              <div className="cta-note">No account. No credits. No watermark. No uploads.</div>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="container footer-grid">
          <div className="footer-brand">
            <Logo />
            <p>Write. Generate. Animate. Render.<br />An AI video studio built on the original <code>faceless-shorts</code> engine.</p>
          </div>
          <div className="footer-col">
            <h5>Product</h5>
            <a href="#styles" onClick={(e) => { e.preventDefault(); scrollToId('styles'); }}>Six styles</a>
            <a href="#workflow" onClick={(e) => { e.preventDefault(); scrollToId('workflow'); }}>Workflow</a>
            <a href="#ai" onClick={(e) => { e.preventDefault(); scrollToId('ai'); }}>AI routing</a>
            <a href="#engine" onClick={(e) => { e.preventDefault(); scrollToId('engine'); }}>Quality &amp; verification</a>
            <a href="/studio" onClick={(e) => { e.preventDefault(); navigate('/studio'); }}>Studio</a>
          </div>
          <div className="footer-col">
            <h5>Engine</h5>
            <span>Headless Chrome frame capture</span>
            <span>ffmpeg composition &amp; audio</span>
            <span>Kokoro TTS + Whisper alignment</span>
            <span>Runs locally on this computer</span>
          </div>
          <div className="footer-col">
            <h5>This machine</h5>
            <span>{sys ? `${sys.cores} threads · ${((sys.totalMemMB || 0) / 1024).toFixed(1)} GB RAM` : 'Detecting hardware…'}</span>
            <span>Server v{health?.version || '1.0.0'} · Node {health?.node?.replace(/^v/, '') || '—'}</span>
            <span>{lite ? 'Lite landing mode' : 'Full landing mode'}</span>
            <span>Docs in <code>README.md</code> and <code>docs/</code></span>
          </div>
        </div>
        <div className="container footer-base">
          <span>© {new Date().getFullYear()} RenderFlow AI · Local-first AI video studio</span>
          <span>Built with the six original faceless-shorts styles</span>
        </div>
      </footer>

      <FullscreenPreview style={preview} onClose={() => setPreview(null)} />

      <button type="button" className="to-top" aria-label="Back to top" onClick={() => scrollToId('top')}><Icon name="chevron" size={18} style={{ transform: 'rotate(180deg)' }} /></button>
    </div>
  );
}
