# RenderFlow AI

**Write. Generate. Animate. Render.**

RenderFlow AI turns a narration script into an AI-planned, code-generated, rendered and quality-verified MP4 — using the six original **faceless-shorts** styles, local AI voices and a rendering engine that runs entirely on your own machine. Zero-cost first: every stage has a free local path, and paid AI providers stay hidden unless you explicitly enable them.

![Landing page — interactive 3D hero](docs/screenshots/landing-hero-desktop.png)

| Studio — live render job | Studio — verified export |
| --- | --- |
| ![Studio job running](docs/screenshots/studio-job-running.png) | ![Studio result](docs/screenshots/studio-result.png) |

> Screenshots in `docs/screenshots/` were captured by the automated browser test (`tools/ui-test.mjs`) against a production build on this machine.

---

## Quick start

```powershell
# 1. Check your machine (read-only doctor: Node, Chrome, ffmpeg, Python venv, engine, data dir, AI providers)
npm run setup

# 2a. Development: API on :8787 + Vite dev server with HMR on :5173
npm run dev

# 2b. Production-style: build the web app, then serve UI + API from one port
npm run build
npm start            # http://127.0.0.1:8787
```

`npm run setup` **checks** the environment, it does not install anything. What it expects:

| Requirement | Notes |
| --- | --- |
| Node.js ≥ 22.12 | Built-in `node:sqlite`, `fetch`, `http` — the server has **zero npm dependencies**. Developed on Node 26.15. |
| `web/node_modules` | Vite 8 + React 19 + TypeScript + Three.js 0.188 + GSAP 3.15 + Lenis 1.3. Install with `npm --prefix web install`. |
| Google Chrome / Chromium | Headless frame capture by the bundled engine. Detected automatically or set `CHROME`. |
| `ffmpeg` + `ffprobe` | Encode, compose, probe and verify exports (developed with ffmpeg 9.1). |
| Python 3.10+ venv at `~/.faceless-shorts/venv` | `kokoro-onnx`, `faster-whisper`, `numpy`, `scipy` for the local voice-over and word timings. Without it, voice-off (captions-only) renders still work. |
| `engine/faceless-shorts` | The bundled, unmodified faceless-shorts engine (six styles + their example projects). |

Optional: copy `.env.example` to `.env` to override paths/ports or provide AI keys through environment variables. Everything is optional; see [docs/SETUP.md](docs/SETUP.md).

The delivered workspace includes:
- real preview clips for all six styles in `data/examples/` (rendered from the bundled engine examples by `npm run assets`),
- one finished demo project (`Why Does Your Stomach Growl?`, Inside Out, 720×1280, 26.00 s, 9/9 checks) visible in the Studio history.

---

## The six styles (unchanged from faceless-shorts)

All six styles are served from metadata in `server/src/styles.js` and rendered by the **original engine** in `engine/faceless-shorts`. RenderFlow does not re-implement or replace the styles — the landing cards play real clips captured from each style's bundled example project, and the Studio compiles your storyboard into the same `src/shots.js` choreography format each style already uses.

| Style | Engine | Native length | Default voice | Character |
| --- | --- | --- | --- | --- |
| **Deep Dive 3D** | Three.js 3D | 30–45 s | `am_michael` | Flagship 3D "what happens if" explainer. |
| **Night File 3D** | Three.js 3D | 30–45 s | `am_onyx` | Unsolved mysteries and true crime in dark 3D. |
| **Inside Out** | 2D canvas | 25–40 s | `am_michael` | Flat 2D x-ray explainers with punchy captions. |
| **Stick Story** | 2D canvas | 30–45 s | `am_puck` | Stick-figure survival steps with gold step cards. |
| **Paper Atlas** | 2D canvas | 30–45 s | `bm_george` | History told in cut paper, maps and gold date ribbons. |
| **Tall Tale 3D** | Three.js 3D | 40–60 s | `am_michael` | Funny true stories: 2D cartoon people in a sunny 3D world. |

Per-style **style DNA** (typography, caption style, transitions, native format) is shown read-only on the landing page and in the Studio, because it is fixed by the original engine — only the documented knobs below are editable.

| Styles grid — real preview videos | Fullscreen preview + style DNA |
| --- | --- |
| ![Styles grid](docs/screenshots/landing-styles-desktop.png) | ![Preview modal](docs/screenshots/landing-preview-modal.png) |

---

## What you get

### Landing page (`/`)
- **Interactive 3D hero** — a real-time Three.js stage (`Hero3D`, lazily loaded) playing the six preview clips on floating glass panels with mouse/pointer parallax.
- **Scroll storytelling** — GSAP ScrollTrigger reveals + Lenis smooth scrolling, both imported lazily and fully cleaned up.
- **Six interactive style cards** — real `<video>` previews (hover to play, fullscreen preview modal with playback, style DNA and "Use style" deep link `/studio?style=<id>`), plus recommended use cases, hard limits and native format per style.
- **Live engine facts** — the 14-step workflow, the 9 automated quality checks, live AI provider status and per-task model routing read from the server's provider and routing APIs (never hard-coded success claims; when a configured provider is unreachable the panel falls back to the routing snapshot and names the unreachable service).
- **Performance modes & low-end support** — Lite/Balanced/Performance, `?lite=1` or the "Lite" pill skips WebGL, GSAP and Lenis entirely, swaps in a static poster collage; reduced-motion and low-memory devices are detected automatically.

### Studio (`/studio`, `/studio/<projectId>`)
1. **Your script** — editor with line-per-shot parsing, live line/word/speech-time stats, file import (`.txt`, converted client-side), sample scripts, project title. A new draft stays local until the first server action; after that every edit autosaves.
2. **Style** — the same six styles as selectable cards, with native format, engine, voice list and read-only style DNA.
3. **Storyboard** — **Plan with AI** or **Local plan** (deterministic, offline). Each shot can be edited: archetype, pill/label/date/number fields, beat keyword (with a live "not in line → ignored" hint), and direction note. Saved automatically.
4. **Analysis** — AI or local script analysis: topic, key facts, hook, keywords, questions answered, estimated narration time and style fit.
5. **Config** — aspect ratio, resolution, frame rate, animation intensity, background, narration on/off + voice + speaking speed, music mood, sound effects, captions, fast draft mode, 3D quality mode and software GL toggle. Changing a style resets style-specific values; **Reset** restores style defaults.
6. **AI engine bar** — `Auto`, a specific connected provider + discovered model, or the deterministic **Local planner**. Models are discovered live per provider; routing is shown per task.
7. **Generate / Re-render last / Regenerate** — with real SSE-driven progress, per-stage checklist, ETA, logs, **Cancel**, and **Retry** for failed/cancelled jobs. Editing is locked while a job is running.
8. **Scene timeline** — planned shots before the first render (honestly labelled, no fake thumbnails); after a render it shows real per-shot durations from the engine's timing, an extracted thumbnail for every shot, and clicking a shot opens the exported film at that shot's start time.
9. **Export & verification** — inline player for the exported MP4 (served with HTTP Range), resolution/fps/duration/size, the 9-check verification report, `Download MP4`, `Poster`, `Source ZIP`, and version history (delete older versions).
10. **History** — every local project with poster thumbnail, style, format, lines, renders and status; reopen, duplicate, download, delete (with confirmation).

| Providers dialog (masked keys, live discovery) | Shot preview from the verified export |
| --- | --- |
| ![Providers](docs/screenshots/studio-providers-modal.png) | ![Shot preview](docs/screenshots/studio-shot-preview.png) |

Mobile (390×844): landing nav collapses to a burger menu; the Studio stacks into one column.

| Landing on mobile | Studio on mobile |
| --- | --- |
| ![Mobile landing](docs/screenshots/landing-mobile-styles.png) | ![Mobile studio](docs/screenshots/studio-mobile.png) |

---

## Pipeline: from script to verified MP4

The landing page describes the product as **14 workflow steps**. Internally the render job is tracked as **10 weighted stages** with SSE progress, logs, ETA and checkpoints:

| # | Stage | What actually happens |
| --- | --- | --- |
| 1 | `prepare` | Normalise script → lines (one per shot), title, style, config. |
| 2 | `analyze` | AI script analysis (selected provider/model) or deterministic local analyst. Recorded honestly as `local` when no AI was used. |
| 3 | `storyboard` | AI scene plan (validated against the style's archetypes) or local plan; a saved Studio storyboard is used when it matches the current script (hash). |
| 4 | `voice` | Local Kokoro TTS + Whisper word timings via the engine's `scripts/voice.py` / `words.py`. Voice-off renders use the caption clock and say so in warnings. |
| 5 | `codegen` | The style's **archetype compiler** (`server/src/generators/<style>.js`) emits a complete `src/shots.js` for the original engine. |
| 6 | `validate` | Headless Chrome runs the engine's `node tools/capture.mjs check`; only `CHECK OK` passes. Bounded repair: **1 AI repair attempt**, then a **deterministic fallback plan**; if that still fails the job fails with a clear error and keeps `renders/check-failure.log`. |
| 7 | `audio` | Style-native sound cues + procedural music mix (`mix.wav`), or silence when everything is off. |
| 8 | `render` | The untouched engine captures frames (3D quality modes / draft / fps / intensity applied). |
| 9 | `post` | ffmpeg composes the target aspect and resolution: native 9:16, or 16:9/1:1 with the uncropped vertical frame over a blurred/solid background. Output is always limited-range `yuv420p` H.264 (`-color_range tv`) at the configured size/fps. |
| 10 | `verify` | 9 automated checks (below). Failing checks fail the job — no false "Done". |

Every successful render is archived as `data/exports/<renderId>.mp4` + `.jpg`, with per-shot thumbnails in `data/exports/thumbs/<renderId>/`, and its verification report stored in SQLite.

### The 9 quality checks
1. File written (size > 0)
2. Video stream present
3. Codec H.264 / `yuv420p`
4. Resolution matches the requested target (720p/1080p × 9:16, 16:9 or 1:1)
5. Frame rate matches the request
6. Duration matches the narration timing clock (± tolerance)
7. Audio stream present
8. Full decode with no decoder errors
9. Audio level above −45 dB mean when audio is enabled (a silent render passes this check only when narration, music and SFX are all switched off, and the export and UI say the film is silent)

### Checkpoints & resume
Each project keeps `checkpoint.json` with content hashes for the base inputs, audio, storyboard, generated code, validation, cues, mix and render. **Re-render last** (`rerender`, `resume: true`) reuses every stage whose hash still matches and refuses to run if the script or style changed since the last render; **Regenerate** plans freshly from the current script; **Retry** resumes from the first unfinished stage. One active job per project (HTTP 409 with the existing job id). Jobs orphaned by a server restart are marked cancelled on boot with a message explaining that finished stages are checkpointed and retry resumes.

---

## AI providers & routing

Seven provider slots, all optional, all server-side (`server/src/providers.js`):

| Provider | Cost | Credential |
| --- | --- | --- |
| FreeLLMAPI (local router) | free/local | Auto-discovered from the local OpenCode configuration when present (`FREELLMAPI_API_KEY` override). 122 models were discovered on this machine. |
| Ollama (local models) | free/local | URL only (`OLLAMA_HOST`, default `http://127.0.0.1:11434`). |
| OpenRouter | free models by default | `OPENROUTER_API_KEY` |
| Google Gemini | free tier | `GEMINI_API_KEY` / `GOOGLE_API_KEY` |
| Groq | free tier | `GROQ_API_KEY` |
| OpenAI | **paid — hidden unless "allow paid models" is enabled** | `OPENAI_API_KEY` |
| OpenAI-compatible (custom) | any | `OPENAI_COMPATIBLE_BASE_URL` (+ optional key) for LM Studio, llama.cpp, vLLM, etc. |

- **Keys never reach the browser.** `/api/providers` returns only a masked hint (e.g. `fre•••••6a7e`), the endpoint and status. Keys can be stored in SQLite through the Providers dialog or supplied via environment variables; environment variables win over discovery.
- **Dynamic model discovery** with a 10-minute cache; per-provider "Discover models" and "Test connection" buttons; model lists are real responses from the provider. If a provider is temporarily unreachable (for example the local FreeLLMAPI router is not running), the UI does not crash or console-error: the Providers dialog shows the actual error, the landing page falls back to the routing snapshot with the local planner for unreachable tasks, and the Studio engine bar says "Model discovery failed for …" with the reason.
- **Model selection** scores discovered models per task (`analyze`, `storyboard`, `codegen`, `repair`) for free/paid status, context, capability and task fit; paid models are filtered out unless explicitly allowed. `Auto` routes each task to the best connected free model; FreeLLMAPI's own router can also be selected.
- **Honest fallback.** If a provider errors, is rate-limited (FreeLLMAPI occasionally returns 429) or no provider is connected, the pipeline logs the real error, falls back to the local analyst/planner, records the fallback in the job metadata and shows it in the UI. `Local planner` never touches the network.
- **What uses AI today:** script analysis, storyboard/scene planning, and the single bounded code-repair attempt. Scene code itself is emitted by the per-style archetype compilers so it always targets the original engine's grammar.

---

## Config reference

| Setting | Values | Notes |
| --- | --- | --- |
| Aspect ratio | `9:16`, `16:9`, `1:1` | 9:16 is the native engine frame. 16:9 / 1:1 compose the uncropped vertical frame over a background. |
| Resolution | `720p`, `1080p` | Names the short side: 9:16 → 720×1280 / 1080×1920; 16:9 → 1280×720 / 1920×1080; 1:1 → 720×720 / 1080×1080. **No 4K** — 1080p is the engine's native maximum and the UI says so. |
| Frame rate | `24`, `30` | Passed to the engine's frame capture (`FPS`); the export is encoded at the effective fps. Lite quality caps the effective fps at 24. |
| Animation intensity | `0.3`–`1.5` (step `0.05`) | Passed to the style compiler. |
| Background (16:9 / 1:1) | `blur`, `black`, `cream` | Blurred copy of the frame or solid fill around the uncropped 9:16 film. |
| Narration | on/off, voice (style's allowed Kokoro voices), speed `0.7`–`1.4` | Off = captions only, silent export, warnings explain it. |
| Music | style-specific options (`bed`, `tension`, `bounce`, `none`) | Procedural, synthesised locally — no licensed tracks. |
| Sound effects | on/off | Style-native stingers generated locally. |
| Subtitles | on/off | Word-synced captions from Whisper timings (or estimated clock when voice is off). |
| Fast draft mode | on/off | Shorter simplified capture for quick previews. |
| 3D quality mode | `balanced`, `performance`, `lite` | 2D styles ignore it. `balanced` = native resolution, AA on, full shadow map. `performance` = 0.75 render scale, no AA. `lite` = 0.6 render scale, no AA, 1024 shadow map, 24 fps cap (shown as "fps capped" in the summary) — for low-end GPUs. |
| Software GL | toggle | Forces SwiftShader for 3D styles when the GPU/driver is problematic — much slower. |
| Style DNA (read-only) | typography, transitions, caption style, native canvas | Fixed by the original engine. |

All values are normalised server-side (`server/src/pipeline/options.js`); invalid aspects, resolutions, voices or music options are rejected or coerced (e.g. `aspect: "720p"` becomes `9:16` + `1080p`).

---

## Performance & low-end behaviour

Target: usable on a low-end laptop (~2 GB free RAM headroom; the development machine is an AMD Ryzen 3 7320U / 7.2 GB RAM with integrated Radeon graphics).

- **Landing:** Three.js, GSAP/ScrollTrigger and Lenis are dynamically imported only when needed. `?lite=1` / the Lite pill (persisted in `localStorage`), reduced-motion preference, a low-power heuristic (save-data, `deviceMemory ≤ 2`, ≤ 2 logical cores, small screens, or low-memory server info) or missing WebGL skip them; the hero becomes a static poster collage of real poster frames. When active, the 3D hero caps pixel ratio at 1.6× (1× on low power), throttles to 30 fps and pauses rendering when scrolled out of view (`IntersectionObserver`), and disposes every texture/geometry/renderer on unmount. Preview cards use `preload="metadata"` and play only on hover; the full clips are 176–496 KB.
- **Rendering:** strictly one render at a time; the heavy work happens in headless Chrome and ffmpeg child processes that are killed as a tree on cancel. Lite quality reduces capture resolution and fps. The Studio polls history/providers lazily and keeps only the latest job stream open.
- **Responsive:** 3-column → 2-column → 1-column Studio grid; landing tested at 1440×900 and 390×844; no horizontal overflow at either size.

Observed timings on the reference machine (8 threads, integrated GPU):

| Operation | Time |
| --- | --- |
| 6 s preview clip (2D styles) | 14–23 s |
| 6 s preview clip (3D styles at 0.75 scale) | 38–45 s |
| Inside Out full job, 1080×1920, 5 shots, 26 s, voice + music | 39–130 s (first build 104–130 s in observed runs; resumed re-render 59–67 s) |
| Inside Out full job, 720×1280 | 39–62 s |
| Tall Tale 3D, lite, full job | ~3–5 min |

---

## Repository layout

```
D:\skydive
├─ server/src/            Zero-dependency Node server
│  ├─ index.js            HTTP API, SSE, Range-capable media/static, SPA fallback
│  ├─ db.js               node:sqlite schema + repositories (projects, renders, jobs, settings, providers)
│  ├─ providers.js        Provider registry, discovery, scoring, routing, chat/test
│  ├─ styles.js           Style metadata, voices, read-only style DNA
│  ├─ generators/         One archetype→shots.js compiler per style (+ local fallback planner)
│  └─ pipeline/           script, ai, analyze, storyboard, media (voice/mix/ffmpeg), options, scaffold, runner, export, zip
├─ web/src/               Vite + React 19 + TypeScript
│  ├─ landing/            Landing page, style cards, workflow, AI routing, engine facts
│  ├─ components/         Hero3D (Three.js), FullscreenPreview, icons, primitives (Modal, Segmented, Spinner)
│  ├─ studio/             Studio controller + Script, StylePicker, Analysis, Storyboard, Config, AiEngineBar,
│  │                      JobPanel, ResultPanel, SceneTimeline, HistoryPanel, ProviderModal
│  ├─ lib/                API client, types, formatting, hash router, SSE job hook, samples
│  └─ styles.css / studio.css   Design tokens + all styling (dark, Apple/Linear/Vercel-inspired)
├─ engine/faceless-shorts Bundled original rendering engine (styles, examples, tools, scripts)
├─ tools/                 setup doctor, dev launcher, preview asset builder, API test, UI test, smoke, AI test
├─ data/                  Runtime data (gitignored): SQLite DB, projects/, exports/, examples/, tmp/
├─ docs/                  SETUP.md, ARCHITECTURE.md, TESTING.md, screenshots/, last test logs
└─ package.json           Scripts: dev, dev:server, dev:web, build, start, test, test:ui, setup, assets
```

---

## Testing at a glance

| Suite | Result (final build, 2026-12-24) | Evidence |
| --- | --- | --- |
| Environment doctor `node tools/setup.mjs` | All required items OK; 1 optional (no `.env`) | [docs/setup-check.log](docs/setup-check.log) |
| Production build `npm run build` | Success (tsc + Vite) | – |
| HTTP API integration `node tools/test-api.mjs` | **31 / 31 passed** | [docs/test-api-last-run.log](docs/test-api-last-run.log) |
| Browser UI test `node tools/ui-test.mjs` (Playwright-core + system Chrome) | **75 / 75 passed** | [docs/ui-test-last-run.log](docs/ui-test-last-run.log), [docs/ui-test-results.json](docs/ui-test-results.json) |
| Real AI provider run (FreeLLMAPI) | 5-scene AI storyboard, generated + rendered 9/9 checks (demo project kept in `data/`) | described in [docs/TESTING.md](docs/TESTING.md) |
| One manual/engine render per style | Done during development via `tools/smoke.mjs` (all six styles compiled, validated and rendered; 3D in Lite); development logs were not archived | [docs/TESTING.md](docs/TESTING.md) |

Full matrix — including what was **not** verified — is in [docs/TESTING.md](docs/TESTING.md). Please read it before relying on a feature in production.

---

## Honest limitations

- **Landing previews are silent excerpts** (≈5.5–7 s, 540×960, no audio) captured from the bundled engine example projects at reduced 3D quality; they are real renders, not concept art, but they are not full-length finished films. Rebuild them with `npm run assets`.
- **No 4K export.** 1080p is the native ceiling of the engine. There is no fake 4K option.
- **Scene code generation is compiler-based.** AI handles analysis, storyboard and one bounded repair; the actual `shots.js` is produced by per-style archetype compilers. Free-form AI-written scene code is not attempted.
- **3D rendering is slow on integrated GPUs** (3–5 min for a 40–60 s Tall Tale in lite mode). 2D styles are much faster.
- **FreeLLMAPI is a shared local router** and can be rate-limited (HTTP 429); when it is, the Studio falls back to local analysis/planning and says so instead of pretending AI succeeded.
- **Windows-first paths.** Default discovery targets Windows Chrome/Edge paths and `~/.faceless-shorts/venv/Scripts/python.exe`; macOS/Linux paths are attempted but were not tested here.
- **Single-user local tool.** The server binds `127.0.0.1` by default and has no authentication — do not expose it to a network without putting an authenticating proxy in front.
- **Not verified in the final pass:** cancel-from-the-UI mid-render (cancellation and retry logic exist and are covered by code paths, but the final browser test does not press Cancel), ZIP download content (the endpoint is checked for status/size; the archive is not unzipped and re-rendered in the test), server-restart recovery of an in-flight job (implemented in `reconcileStaleJobs`), and real speech/music output of 3D styles beyond the development smoke runs.

---

## Windows Desktop App

RenderFlow AI also ships as a native Windows application (Electron shell around the same local server — no browser needed):

- **Run in dev:** `npm run desktop` (launches the Electron window against the repo server/UI).
- **Build the installer:** `npm run desktop:dist` — produces `release/RenderFlow AI Setup <version>.exe` (NSIS installer, x64; also leaves a portable `release/win-unpacked/RenderFlow AI.exe`). The script builds the web UI, packages the app, applies the RenderFlow icon/version info with `rcedit`, then builds the installer from that folder.
- The app always starts its own `server/src/index.js` as a child process on a free localhost port and shows the Studio in its own window — separate from any LAN server started with `start-lan.cmd` on port 8787. Electron 45 bundles Node 24, which provides the `node:sqlite` module the server requires. Installed-app data (projects, exports, DB) lives under `%APPDATA%\RenderFlow AI\data`; the bundled example clips are seeded there on first launch.
- Rendering still uses the machine-local tools from setup (Python venv with Kokoro/Whisper, Chrome/Edge, ffmpeg) — run `npm run setup` once on a new machine, as with the web version. See `docs/SETUP.md`.
- Note: `signAndEditExecutable` is disabled in the build config because some Windows setups cannot create the symlinks electron-builder's code-signing tools need; `tools/build-desktop.mjs` applies the app icon with `rcedit` and the installer/uninstaller icons come from `nsis.installerIcon` / `nsis.uninstallerIcon`.

## Android App

RenderFlow AI also has an Android app (`android/`, package `ai.renderflow.app`) with two modes — it works **without a PC** in Offline mode, and it can act as a portable Studio client for the full engine on your PC:

### Offline mode (no PC, no server, no internet)

Open the app (first launch shows **Use on this phone — Offline mode**; later via overflow menu → **Offline mode (on phone)**), type a script (one line = one spoken sentence + on-screen caption), pick a theme, narration speed, 720p or 1080p and optional music bed, then tap **Render video on this phone**.

- **Narration:** the phone's own Android TextToSpeech engine reads each line. The app saves each utterance as WAV (`TextToSpeech.synthesizeToFile`), streams the audio to the renderer and mixes it with a synthesized chord-pad + arpeggio music bed.
- **Video:** an animated 9:16 canvas (720×1280 or 1080×1920, 30 fps) draws a themed gradient scene with floating particles, kinetic word-highlighted captions, line counter, progress bar and an end card. Frames are encoded to H.264 and audio to AAC with WebCodecs inside the app's WebView, then muxed into an MP4 by the bundled [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) (MIT).
- **Output:** saved to `Downloads/RenderFlow/RenderFlow-Offline-<timestamp>.mp4` on Android 10+ (MediaStore, no storage permission needed); on Android 7–9 it goes to `Downloads/RenderFlow/` when storage permission is granted, otherwise the app's external files folder. The result card previews the video and offers **Share**.
- **Requirements:** Android 7.0+ with a recent **Android System WebView** (WebCodecs H.264/AAC encoding) and an installed text-to-speech engine (e.g. Google Speech Services with an offline English voice). If the WebView or TTS engine is missing, the page says exactly what to update — it never fakes a render.
- **Scope, honestly:** Offline mode produces a real, captioned "talking-card" video rendered entirely on the phone. The full RenderFlow engine (Kokoro voices, Whisper word sync, AI storyboards, headless-Chrome 3D scenes, ffmpeg verification) is too large to run in an APK and still runs on the PC. Use Studio mode below for those videos.

### Studio mode (full engine on your PC)

In Studio mode the rendering engine itself (Python/Kokoro/Whisper, Chrome/Edge, ffmpeg) stays on your PC, and the Android app connects to a RenderFlow server running on the same Wi-Fi:

1. On the PC, in the repo, start the server reachable on your local network: double-click `start-lan.cmd` (or run `$env:HOST='0.0.0.0'; npm start`). It prints your PC's Wi-Fi address and keeps running while you use the phone app. Allow Node.js through Windows Firewall if prompted. The desktop app is a single-PC shell and does not open LAN access by itself.
2. Build or download the APK: `npm run android:dist` produces `release/RenderFlow-AI-<version>.apk` (requires a JDK 17+ and Android SDK build-tools/platform, or let the script bootstrap a portable toolchain with `--bootstrap`). Prebuilt APKs are attached to the GitHub Releases.
3. Install the APK on the phone/tablet, enter your PC's Wi-Fi address (`http://<PC-IP>:8787`) on the setup screen (or pick it later from the overflow menu → **Server settings**), and the Studio opens in the app. The address is remembered.

The app supports file uploads (script text/images from the device), export downloads (saved to `Downloads/RenderFlow/` on Android 10+), back-button navigation, and a friendly "can't reach server" screen with retry and a shortcut to Offline mode. It needs no account and no internet connection beyond your own Wi-Fi (or none at all in Offline mode).

## Documentation

- [docs/SETUP.md](docs/SETUP.md) — prerequisites, environment variables, running in dev/prod, AI provider setup, rebuilding previews, troubleshooting.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — system design, data model, pipeline internals, API reference, security notes.
- [docs/TESTING.md](docs/TESTING.md) — test suites, how to run them, verified vs unverified functionality, evidence and timings.

## Credits

Built on the original **faceless-shorts** rendering engine (styles, shot grammar, capture tools, voice scripts). Inter font and the Kokoro / Whisper models are installed by that engine under their own licenses (SIL OFL 1.1, Apache-2.0, MIT).
