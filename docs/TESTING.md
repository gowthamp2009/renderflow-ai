# RenderFlow AI — Testing & Verification

This document separates what was **actually verified on the final build** from what was **not** (or only verified earlier in development). Nothing in the "verified" section is simulated: every render listed here was produced by the real Chrome/ffmpeg/Python pipeline and checked from its output file.

Reference machine for all runs: **AMD Ryzen 3 7320U (8 threads), 7.2 GB RAM, integrated Radeon graphics, Windows 11, Node 26.15.0, Chrome (system), ffmpeg/ffprobe 9.1, Python 3.11.18**.

---

## 1. How to reproduce

The server must be running on `http://127.0.0.1:8787` first (`npm run build && npm start`, or `npm run dev`).

| Command | What it needs | What it does | Typical time on this machine |
| --- | --- | --- | --- |
| `npm run setup` | – | Read-only environment doctor (Node, `node:sqlite`, engine, examples, web deps/dist, Chrome, ffmpeg, Python, data dir, previews, AI providers). | ~2 s |
| `npm run build` | `web/node_modules` | TypeScript check + Vite production build into `web/dist`. | < 1 s |
| `npm test` (= `node tools/test-api.mjs`) | Running server; Chrome, ffmpeg, engine | 31 live API checks; creates its own Inside Out project, runs one real 720×1280 render (voice off, draft, local planner), deletes everything it created. | ~1 min in the final run (render job 39 s; earlier runs 48–62 s) |
| `npm run test:ui` (= `node tools/ui-test.mjs`) | Running server + **Playwright-core** (not a project dependency) + system Chrome | 75 browser checks: landing (desktop / lite / mobile), full Studio flow with two real 1080×1920 renders, history. Leaves one project behind (see §2.4). | 3.5–8 min (final run ~3 min 31 s) |
| `node tools/build-media-assets.mjs` | Chrome, ffmpeg, engine | Rebuilds the six landing preview clips into `data/examples/`. | ~3 min |
| `node tools/smoke.mjs "<style>" [flags]` | Chrome, ffmpeg, engine (Python for voice) | CLI smoke job for one style without the web UI. Development tool; not re-run in the final pass. | 1–5 min per style |
| `node tools/test-ai.mjs` | Running server, configured AI provider | Development script that creates "Why Does Your Stomach Growl?", calls `/analyze` and `/plan` with `provider: auto`, prints the result and project id. It does **not** render by itself. | seconds–minutes (provider dependent) |

### Running the UI test

`playwright-core` is deliberately not a project dependency. Point the test at any install:

```powershell
# once, in any scratch folder
npm i --prefix C:\temp\pw playwright-core

$env:PLAYWRIGHT_CORE = 'C:\temp\pw\node_modules\playwright-core'   # or leave it unset if playwright-core is resolvable
$env:BASE = 'http://127.0.0.1:8787'                                 # default
$env:UI_SHOTS = 'D:\skydive\data\ui-shots'                          # default
node tools/ui-test.mjs
```

It launches the system Chrome (`C:/Program Files/Google/Chrome/Application/chrome.exe` if present, otherwise `channel: 'chrome'`; override with `CHROME`). It fails fast if Playwright-core cannot be loaded. The harness prints one `PASS`/`FAIL` line per check and a summary; screenshots and `ui-results.json` are written to `UI_SHOTS`.

What the UI test leaves behind: the project it created for the desktop Studio flow (finished, 2 verified renders), because the final section reloads and reopens it. It deletes its own duplicate project and its mobile-flow project. Delete the remaining test project from the Studio History (or `DELETE /api/projects/<id>`) if you want a clean history.

---

## 2. Verified on the final build

### 2.1 Environment doctor — PASS

Run after the final code changes; full output archived in [setup-check.log](setup-check.log).

- Node.js ≥ 22.12 — v26.15.0
- `node:sqlite` — available in-memory
- Engine `engine/faceless-shorts` — present
- Six style examples — 6/6 (`deep-dive`, `night-file`, `inside-out`, `stick-story`, `paper-atlas`, `tall-tale`)
- `web/node_modules` — installed; `web/dist` production build — present
- Chrome — `C:/Program Files/Google/Chrome/Application/chrome.exe`
- ffmpeg 9.1 / ffprobe 9.1
- Python 3.11.18 in `~/.faceless-shorts/venv` with `kokoro_onnx`, `faster_whisper`, `numpy`, `scipy`
- Data directory writable — `D:\skydive\data`
- Landing style previews — 6/6 built
- AI providers — FreeLLMAPI (local router, auto-discovered) and Ollama (URL only) configured
- Only optional warning: no `.env` file (defaults are used). `.env.example` exists as the documented template.

### 2.2 Production web build — PASS

`npm run build` in `web/` (tsc `--noEmit` + Vite 8) succeeds; bundle sizes from the final build:

| Asset | Size | Gzip |
| --- | --- | --- |
| `index-*.js` (app shell, landing minus lazy chunks) | 268.47 kB | 83.76 kB |
| `StudioPage-*.js` (lazy) | 86.58 kB | 24.68 kB |
| `Hero3D-*.js` (lazy Three.js wrapper) | 7.19 kB | 3.32 kB |
| `three.module-*.js` (lazy) | 752.99 kB | 189.81 kB |
| `gsap-*.js` (lazy) | 70.35 kB | 27.49 kB |
| `ScrollTrigger-*.js` (lazy) | 42.81 kB | 17.52 kB |
| `lenis-*.js` (lazy) | 24.47 kB | 6.91 kB |
| CSS | 72.44 kB | 14.78 kB |

### 2.3 HTTP API integration test — 31/31 PASS

`node tools/test-api.mjs` against the final server (after the last `server/src/index.js` change), full output in [test-api-last-run.log](test-api-last-run.log).
The run creates its own Inside Out project, renders it, and deletes it again. It uses the **local planner** and **voice off**, 9:16, 720p, 30 fps, balanced + `draft: true`.

| Area | Checks that passed (actual output excerpt from this run) |
| --- | --- |
| Discovery & schema | `health ok — node v26.15.0, chrome true`; `six styles with archetypes — deep-dive:10 night-file:6 inside-out:8 stick-story:9 paper-atlas:10 tall-tale:10`; `config schema`; `providers listed, no raw keys — freellmapi:on:122 ollama:on:0 openrouter:off:0 gemini:off:0 groq:off:0 openai:off:0 openai-compatible:off:0`; `routing picks models` (FreeLLMAPI `auto` for analyze/storyboard, `qwen3.5-397b` for codegen/repair) |
| Project lifecycle | `create project — prj_6d1a41e3bc`; `config normalized — 9:16 1080p` (input `aspect: "720p"` coerced to defaults 9:16 + 1080p); `update config` (draft=true, voice=false) |
| Local AI-free planning | `local plan — hook,xray,inside`; `storyboard edit saved`; `local analyze — API Test Inside Out`; `not AI-claimed analysis` (`engine: local`, `ai: false`) |
| Job & queue | `generate accepted — job_659bf0d01efc`; `second concurrent job blocked per project — status 409`; `job finished done — done in 39s; err=` |
| Live streaming | `SSE delivered job + log events — job events 19, initial logs 6, ended=true` |
| Real render & verification | `all stage artifacts verified — 9 checks`; `voice-off runs are captions-only + silent (honest warnings) — voice=false`; `render verify report stored — {"codec":"h264","width":720,"height":1280,"fps":30,"frames":446}` |
| Export serving | `project shows ready + render — /media/exports/rnd_1909752761.mp4`; `video served with range — status 206, bytes 0-1023/2899383`; `poster served — 106036 bytes` |
| Source bundle | `source bundle zip returned — 5.22 MB` (checks HTTP 200, size and the `PK` header) |
| History operations | `duplicate project`; `delete duplicate`; `retry completed job is rejected — status 409`; `delete render version`; `project falls back after render delete — status=draft`; `delete project` |
| Validation & security | `invalid style rejected — Unknown style "not-a-style"` (400); `media path traversal blocked — status 404` |

Also checked manually on the final server: `GET /api/providers/openai-compatible/models` (unconfigured) → HTTP 200 `{ ok: false, error: "Add a base URL first", count: 0 }`; `GET /api/providers/nope/models` → HTTP 404; `GET /api/providers/freellmapi/models` while the local router briefly refused connections → HTTP 200 with `stale: true`, the real 122-model cache and `error: "Cannot reach 127.0.0.1:31415 (ECONNREFUSED)…"`.

### 2.4 Browser UI test (Playwright + system Chrome) — 75/75 PASS

`node tools/ui-test.mjs` against the final server and production build, 24 Dec 2026 06:54:07–06:57:38 local (3 min 31 s; results timestamp `2026-12-24T01:27:38.607Z`). Log: [ui-test-last-run.log](ui-test-last-run.log); per-check data: [ui-test-results.json](ui-test-results.json) (75 entries, all `ok: true`); 14 screenshots: [screenshots/](screenshots/).

- **Landing (desktop 1440×900, headless Chrome with WebGL enabled):** 6 style cards each with a real `<video>` preview (`/examples/<style>.mp4`, all six at 540×960, `readyState 4`, poster `/examples/<style>.jpg`), hovering plays the clip, 24 recommended-use-case chips, fullscreen preview modal plays the real video and closes on Escape, WebGL hero canvas `646×580` with a live GL context, all 39 scroll-reveal elements become visible, providers live panel renders `on=2 pickRows=4`, **no console errors, page errors or failed requests**.
- **Lite mode (`?lite=1`):** 6 cards, 0 canvases / no 3D hero, static poster collage (3 real posters, 0 videos), 0 hidden reveals, no console errors.
- **Mobile landing (390×844):** no horizontal overflow (`sw=390`), burger menu opens, cards stack in one column, no console errors.
- **Studio flow (desktop):** sample script loads (388 chars), style picker switches to Inside Out with live config summary, new draft stays local until the first server action and then creates real project `prj_c0548f8499`, providers modal lists all 7 providers (2 connected) without leaking raw keys, AI engine switches to the deterministic local planner, 16:9 selection persists and reveals the background option, reset restores 9:16 · balanced · 30 fps.
- **Real render #1 (`job_72deec76c4c5` → `rnd_91289a1f90`):** 1080×1920, 30 fps, 26.00 s, 5.57 MB, **9/9 quality checks passed**, finished in **104 s** (voice on, music bed, SFX on, 5 scenes). During the job the harness observed SSE log lines growing to 71, progress values `18% → 38% → 45% → 53% → 60% → 67% → 73% → 80% → 87% → 88% → 92% → 100%`, a visible ETA, and the editor textarea disabled. The browser decoded the exported MP4 (`1080×1920`, duration 26 s, `readyState 4`).
- **Timeline & shot preview:** 5 real segments `3.46 s, 5.64 s, 4.12 s, 4.50 s, 8.28 s` (engine shot timings stored on the storyboard), real per-shot thumbnails extracted from the exported MP4 (`/media/exports/thumbs/<render>/<i>.jpg`, server also checked: HTTP 200 `image/jpeg`, 11,142 bytes), clicking a segment seeks the exported film to that shot's start.
- **Checkpoint resume:** "Re-render last" produced a second verified render `rnd_d3d5c3e2cf` in **59 s**, with stages `analyze`, `storyboard`, `voice`, `codegen`, `validate`, `mix` reported as skipped (reused from the checkpoint) while prepare / capture / post / verify ran again. Two versions are listed with download + source ZIP links.
- **Reload, history & server checks:** reloading `/studio/<id>` restores project, storyboard, both renders and job log; duplicate → delete works; deleting a render falls back to the remaining version; reopening from history restores the render; server-side verify report, shot timings and thumbnail extraction all returned real data.
- **Studio mobile (390×844):** `?style=stick-story` deep link preselects Stick Story, the three columns stack vertically, creating a project + local plan works (6 scenes, `prj_c34afed075`), no console errors; the harness deleted its mobile project itself.

**Provider-outage handling observed during this run.** The local FreeLLMAPI router at `127.0.0.1:31415` was refusing connections during the final UI run. `GET /api/providers/freellmapi/models` answered HTTP 200 with the cached real 122-model list, `stale: true`, and the honest error `Cannot reach 127.0.0.1:31415 (ECONNREFUSED). Is the service running?`; the landing panel showed the 4 per-task routing rows and the browser logged no console errors. Separately probed with a headless browser where **all** configured providers fail discovery (`ok:false, count:0`): the landing fell back to "Auto-selection preview · routing snapshot" with 4 `.pick-row` rows (`auto` for analyze/storyboard, `qwen3.5-397b` for code/repair) and zero console errors; the probe was temporary and is not archived.

The harness leaves its desktop project behind after the final reload/history checks; `prj_c0548f8499` was deleted from the Studio after the evidence was collected, so the workspace's only remaining project is the real-AI demo described in §2.5.

### 2.5 Real AI provider run — development evidence kept in `data/`

The workspace keeps one project created during development with `tools/test-ai.mjs` and finished in the Studio: **`prj_704707722d` "Why Does Your Stomach Growl?"** (Inside Out), render **`rnd_c6e277d544`**. It was produced before the final `apiProviderModels` graceful-failure change, but that change does not touch the pipeline, renderer or verifier. Facts from `data/renderflow.db`, `checkpoint.json` and `data/exports/`:

- Storyboard: 5 scenes (`hook`, `xray`, `inside`, `warning`, `myth`); `scenesMeta` records provider `freellmapi`, model `qwen/qwen3.8-27b`, `plannedByAI: 5` (`source: "manual"` — saved from the Studio).
- Analysis: FreeLLMAPI returned **HTTP 429** ("3 keys are paused by provider free limits…"); the pipeline logged the real error and fell back to the deterministic local analyst (`analysisMeta.engine: "local"`, `error` preserved). The final job `result.warnings` contains the exact warning: `"AI analysis unavailable (Rate limited (429): …); used the deterministic local analyst."`
- Job `job_be3197a47b90` (`generate`, options `provider: auto, resume: false`): `done` in **202 s** (3 min 22 s) including real Kokoro voice + Whisper timing (`voice: true`, 72 words, 26.00 s clock), 15 audio cues/mix, codegen `CHECK OK`, capture of 780 frames in 45 s, post, verification.
- Output `data/exports/rnd_c6e277d544.mp4`: 720×1280, H.264 `yuv420p` `tv` range, 30/1 fps, 26.000 s, 4,844,788 bytes, AAC stereo 48 kHz; poster `rnd_c6e277d544.jpg` 113 kB. Independent `ffprobe` confirms these values. Verify report: **9/9 checks passed**, mean audio −18.0 dB, all 9 check names/details stored in the `renders.verify_report` column.
- An earlier development job on the same project (`job_a700dfe6d530`) was cancelled by a server restart and recorded as `"Server restarted while this job was active. Finished stages are checkpointed — retry to resume."` — real evidence of the stale-job reconciliation, not a user-cancel test.

This single project demonstrates both sides of the AI layer: a real FreeLLMAPI storyboard succeeded, and a real 429 was handled by an honest, recorded fallback.

### 2.6 Six styles: real previews verified in the browser; full renders verified in development

- **Landing previews (verified in the final browser run):** all six `<video>` elements loaded real MP4s from `/examples/<style>.mp4` with 540×960 metadata (`readyState 4`), each card pointed its `poster` at the matching `/examples/<style>.jpg`, and hovering played the clip. `data/examples/index.json` records how each was made: untouched bundled engine example → `tools/capture.mjs` → downscaled 540 px silent MP4:

| Style | Excerpt | Duration | Bytes | Capture quality | Capture time |
| --- | --- | --- | --- | --- | --- |
| Inside Out | 0.25–6.21 s | 5.97 s | 391,476 | full | 14.4 s |
| Stick Story | 0.20–6.59 s | 6.40 s | 176,930 | full | 23.5 s |
| Paper Atlas | 0.25–5.91 s | 5.67 s | 182,773 | full | 15.1 s |
| Deep Dive 3D | 0.20–6.50 s | 6.30 s | 307,821 | preview (`res=0.75`, no AA, 1024 shadow) | 37.6 s |
| Night File 3D | 0.45–7.41 s | 6.97 s | 430,535 | preview (`res=0.75`, no AA, 1024 shadow) | 43.5 s |
| Tall Tale 3D | 0.15–5.64 s | 5.50 s | 496,152 | preview (`res=0.75`, no AA, 1024 shadow) | 45.5 s |

- **Full Studio renders in the final automated tests:** Inside Out only (9:16, 720p voice-off via API test; 9:16 1080p voice-on via UI test, two render versions).
- **Full pipeline runs for the other five styles:** performed during development with `tools/smoke.mjs` (each style compiled, validated with `CHECK OK`, rendered, post-processed and passed the checks; 3D styles used Lite quality). Those test projects were removed during cleanup and **their logs were not archived** — they are reported here as development evidence, not as final-pass automated evidence. The preview captures above and the six style compilers' `CHECK OK` passes from development are consistent with them, and three of the six clips exercise the 3D styles' real capture path.

---

## 3. NOT verified (or only partly verified)

Read this before relying on a feature in production.

| Area | Status | What is missing / what was actually seen |
| --- | --- | --- |
| Paid / keyed AI providers (OpenRouter, Google Gemini, Groq, OpenAI, custom OpenAI-compatible) | **Not verified live** | No keys or local OpenAI-compatible server were available. Their definitions, status reporting (disconnected), masked-key storage and OpenAI/Gemini request code exist and were type-checked; `test`/`discover`/`chat` against real endpoints were not exercised. Only FreeLLMAPI was live; Ollama was configured but not running, so Ollama live model discovery/chat is also unverified. |
| FreeLLMAPI chat during the final test run | **Not exercised by automated tests** | The UI and API suites use `Local planner`; the real AI call evidence is the development demo project (§2.5). During the final runs the local FreeLLMAPI router was intermittently reachable (122 models discovered at one point, connection refused at another), which is why the UI now handles discovery failures gracefully (verified via the models API + browser run, see §2.4/§2.6). |
| AI code-repair branch and deterministic fallback after a failed validation | **Not triggered in final tests** | All six generators passed `capture.mjs check` on the first attempt in observed runs, so neither the single AI repair nor the fallback-plan branch ran in the final suites. A validator rejection path exists with a recorded `renders/check-failure.log` and the bounded error after repair attempts, but it was never exercised end-to-end. |
| Cancel button mid-render | **Not verified end-to-end** | The server logic (DB flag, process-tree kill, cancelled status, checkpoint retention) and the UI button exist. The final UI test never presses Cancel, and the API test does not cancel an active job. Stale-job reconciliation at boot is evidenced historically (§2.5) and implemented in `reconcileStaleJobs()`. |
| Retry of a failed/cancelled job (UI or API) | **Not verified** | API test only confirms retrying a *completed* job is rejected with 409. Resume-from-checkpoint *is* verified through the "Re-render last" path (second render in UI test, ~1 min, reusing voice/code/capture). |
| 16:9 and 1:1 exports; backgrounds `black` / `cream` / `blur` | **Not verified in the final pass** | UI test selects 16:9 only to confirm persistence/background option, then resets to 9:16 before rendering. The ffmpeg compose filters are implemented but not covered by a final render/verify result. |
| 3D styles full Studio jobs (Deep Dive, Night File, Tall Tale); Balanced vs Performance vs Lite; SwiftShader toggle | **Not verified in final automated tests** | Only development smoke runs (3D in Lite) and the 3D preview captures. The Quality select and software-GL toggle are wired to env/QS parameters but not exercised by the final suites. |
| 24 fps, 720p/1080p variants other than those rendered, alternate voices/speeds, music moods (`tension`, `bounce`, `none`), SFX off, subtitles off, animation intensity, captions-off query | **Not verified in the final pass** | Only default settings plus the API test's `voice:false, draft:true, 720p, 30 fps` and the UI test's `1080p, 30 fps, voice on, bed music, sfx on` were rendered. `normalizeConfig` coercion is covered by the API test for aspects/resolutions only. |
| Voice-off exports in the browser | **Not verified** | Covered at the API/render/verify level only (`audio.voice=false`, honest warnings, 9/9 checks). |
| Source ZIP contents | **Partly verified** | Endpoint returns a 5.22 MB `PK` archive with HTTP 200. The archive was not extracted, inspected or re-rendered in tests. |
| Retry / Regenerate buttons | **Not verified in the UI** | "Re-render last" is verified in the UI; "Regenerate" and "Retry" were not clicked by the final UI test (regenerate endpoint code path shares the job starter; not exercised). |
| File import of `.txt` scripts and project rename | **Not verified** | UI features exist; final tests type/paste scripts and keep the default name. |
| `npm run dev` (Vite dev server + proxy + HMR) | **Not verified in final pass** | Automated tests ran against the production build served by `node server/src/index.js` on :8787. The dev runner/proxy was used earlier in development, not re-tested at the end. |
| Non-Chrome browsers (Firefox, Safari, Edge), macOS, Linux | **Not verified** | Only Chrome on Windows 11 was tested. Path discovery for Chrome/Edge and macOS/Linux is best-effort. |
| True ~2 GB RAM hardware | **Not verifiable here** | Reference machine has 7.2 GB. Lite landing mode (`?lite=1`) was tested in the browser (no canvas, static poster collage, no GSAP/Lenis). The low-power heuristic uses `deviceMemory`, core count, save-data, screen size and the server's free-memory flag; memory pressure on a real 2 GB device was not measured. |
| Tablet widths (e.g. 768–1024 px) | **Not screenshot-tested** | Desktop 1440×900 and mobile 390×844 were tested; intermediate breakpoints exist in CSS but were only inspected in code. |
| Long scripts (> ~10 lines / > 60 s) and engine limits | **Not tested** | API tests use 3 lines, the UI test 5 lines. Very long inputs may hit engine timing/performance limits that are not validated. |
| Non-English scripts / voices other than the listed Kokoro English voices | **Not tested** | The voice list is style-specific and English-oriented. |
| Subjective video/audio quality, factual accuracy of AI analysis | **Not evaluated** | Checks are mechanical (format, timing, decode, levels, render errors). No human quality review was recorded beyond viewing screenshots/exports. |
| Android app on a real phone/tablet (Studio client and Offline mode) | **Not verified on Android hardware** | No Android device or emulator was available. The APK is verified statically (`apksigner verify`, `aapt2 dump badging`, asset/zip listing, Java sources compiled by the build). Offline mode's JavaScript renderer was verified in desktop Chrome (see §2.7), but WebView WebCodecs H.264/AAC encoding, `TextToSpeech.synthesizeToFile` WAV output, MediaStore saving and the Share sheet were not run on Android itself. |
| Multi-user / authentication / LAN exposure | **Out of scope** | Local single-user server bound to `127.0.0.1`; no auth layer. |

### 2.7 Android Offline mode renderer (v1.1.0) — verified in desktop Chrome; APK statically verified

The Android app (`android/`) gained **Offline mode**: `android/assets/offline.html` + `offline.js` + vendored `mp4-muxer` render a captioned 9:16 MP4 entirely on the phone (phone TextToSpeech → WAV via the Java bridge → WebCodecs H.264 + AAC → MP4 → MediaStore `Downloads/RenderFlow/`). Because no Android device was available, the renderer was exercised in headless Chrome 159 through the Chrome DevTools Protocol, in three configurations:

| Check | Result |
| --- | --- |
| Mock-TTS path (`offline.html?mock=1`), 720×1280, 4 lines | PASS — 10.47 s, 1.81 MB. ffprobe: H.264 High yuv420p 720×1280 30/30 fps 314 frames + AAC-LC 48 kHz stereo; `ffmpeg -f null -` decode exit 0; mean volume −21.0 dB. Frames extracted at 2 s / 5 s / end show captions, progress bar, particles and end card. |
| Mock-TTS path, 1080×1920, 2 lines, Forest theme | PASS — 5.78 s, 1.59 MB. ffprobe: H.264 High 1080×1920 30 fps + AAC-LC 48 kHz stereo; decode exit 0. |
| Cancel during a 12-line render | PASS — state returns to idle, progress hidden, no result card. |
| Android bridge path (injected `RenderFlowNative` test double: real WAV bytes chunked via `__rfTtsChunk` at 65 536-char chunks, `offlineBegin/offlineChunk/offlineEnd`, `shareLast`) | PASS — 3 lines, 3 `ttsSpeak` calls, MP4 8.37 s, 1.46 MB, H.264 High 720×1280 30 fps + AAC-LC 48 kHz stereo, decode exit 0; save path `Downloads/RenderFlow/…`; Share button calls `shareLast()`. |
| TTS engine failure mid-render | PASS — render stops with the engine's message in the error box, nothing saved, result card hidden, script kept. |
| Missing WebCodecs / missing TTS engine | PASS — feature chips show failures, render button disabled, message explains what to update (no fake video is produced). |

**Not verified:** the same flows on a physical Android device/WebView (see §3) — in particular whether the installed Android System WebView provides H.264/AAC `VideoEncoder`/`AudioEncoder` and what sample rate/format the phone's `TextToSpeech.synthesizeToFile` writes (the JS WAV parser handles RIFF PCM 8/16/24/32-bit and float32 at any rate up to 96 kHz and resamples to 48 kHz, but it was tested with synthetic WAVs, not phone TTS output).

---

## 4. Timings observed on the reference machine

| Operation | Time |
| --- | --- |
| `npm run setup` | ~2 s |
| `npm run build` (tsc + Vite) | 0.6–0.8 s |
| Landing preview capture per style | 14.4–45.5 s (2D 14–24 s; 3D 38–46 s at preview quality) |
| API test whole run | ~1 min (final run; its 26 s 720×1280 voice-off draft Inside Out job: 39 s; earlier runs 48–62 s) |
| Demo project render (26 s, 720×1280, voice + music + SFX, draft, balanced) | 202 s total (capture 45 s for 780 frames; ~3.4 min) |
| UI test whole run | 3 min 31 s (final run; earlier runs 5–8 min when FreeLLMAPI replied and 3D/cached state differed) |
| UI test first job (26 s, 1080×1920, voice + music + SFX, Inside Out) | 104 s (final run; earlier runs 111–130 s) |
| UI test "Re-render last" (checkpoint resume) | 59 s (final run; earlier run 67 s) |
| Earlier development Tall Tale 3D (Lite) full job | ~3–5 min (capture ~110 s) |

---

## 5. Evidence index

| File / location | Contents |
| --- | --- |
| [setup-check.log](setup-check.log) | Final `node tools/setup.mjs` output. |
| [test-api-last-run.log](test-api-last-run.log) | Final `node tools/test-api.mjs` output (31/31). |
| [ui-test-last-run.log](ui-test-last-run.log), [ui-test-results.json](ui-test-results.json) | Final `tools/ui-test.mjs` output + per-check JSON (75/75). |
| [screenshots/](screenshots/) | 14 PNG screenshots captured by the final UI run: landing hero, styles grid, preview modal, lite mode, mobile landing/menu/styles, studio job running, studio result, shot preview, providers modal, two versions, history, mobile studio + storyboard. |
| `data/renderflow.db` → `projects`, `renders`, `jobs`, `job_logs` | SQLite state; only the kept real-AI demo project remains (the UI-test project was deleted after evidence capture). |
| `data/exports/rnd_c6e277d544.mp4` / `.jpg` | Kept verified 720×1280 demo render (26.00 s, 4.62 MB). |
| `data/projects/prj_704707722d/` | Runnable engine project for the demo: generated `src/shots.js`, `script.json`, `data/narration.wav`, `words.json`, `mix.wav`, `checkpoint.json`, `renders/verify.json`. |
| `data/examples/index.json` | Provenance for the six landing preview clips (source, excerpt window, size, capture time, audio:false). |
