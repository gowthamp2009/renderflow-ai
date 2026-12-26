# RenderFlow AI — Setup & Operations

This guide covers everything needed to run RenderFlow AI on a local machine. It was written and verified on Windows 11 (PowerShell) with Node 26.15, Chrome, ffmpeg 9.1 and Python 3.11; other platforms follow the same steps but were not tested.

---

## 1. Prerequisites

| Component | Version / location | Why | How to check |
| --- | --- | --- | --- |
| Node.js | ≥ 22.12 (built-in `node:sqlite`, `fetch`) | Server, tools, engine capture | `node -v` |
| Web dependencies | `web/node_modules` | Vite 8, React 19, TypeScript, Three.js, GSAP, Lenis | `test -d web/node_modules` |
| Google Chrome (or Edge) | any recent | Headless frame capture | `node tools/setup.mjs` |
| ffmpeg + ffprobe | 6+ (9.1 used here) on `PATH` | Mix, compose, probe, verify | `ffmpeg -version` |
| Python venv | `~/.faceless-shorts/venv` with `kokoro-onnx`, `faster-whisper`, `numpy`, `scipy` | Local voice-over + word timings | `node tools/setup.mjs` |
| Rendering engine | `engine/faceless-shorts` (bundled) | The six styles, capture, mix, voice scripts | `node tools/setup.mjs` |

The Python environment and models come from the original faceless-shorts skill setup (`scripts/setup.sh` in the skill; it installs Kokoro-82M, Whisper small.en and the Python packages, roughly 1 GB). If you already used faceless-shorts on this machine nothing else is needed. **Without Python/voice models the app still runs**: choose "Narration off" in the Studio and renders are captions-only with honest warnings.

### Install web dependencies

```powershell
cd D:\skydive
npm --prefix web install
```

The server itself has **zero npm dependencies** — only Node built-ins.

### Environment doctor

```powershell
npm run setup            # human-readable report
node tools/setup.mjs --json
```

`setup` is read-only. It verifies Node, `node:sqlite`, the engine and its six example projects, `web/node_modules`, `web/dist`, Chrome, ffmpeg/ffprobe, the Python venv and its modules, data-directory writability, preview assets and whether any AI provider is configured. It prints a suggested fix for anything missing.

---

## 2. Running

### Development (two servers, HMR)

```powershell
npm run dev
```

- API + render server: `http://127.0.0.1:8787`
- Web app (Vite, proxies `/api`, `/media`, `/examples` to 8787): `http://localhost:5173`

`tools/dev.mjs` reuses an already-running API on 8787 if one is healthy; Ctrl+C stops the processes it launched. If 8787 is taken by something else, set `PORT=8788` and update the proxy target in `web/vite.config.ts`.

### Production-style (single port)

```powershell
npm run build            # tsc -b && vite build → web/dist
npm start                # node server/src/index.js → http://127.0.0.1:8787
```

The server serves the built SPA (`web/dist`, with history fallback for non-file paths and `Accept: text/html`), `/api/*`, `/media/*` (archived renders, posters, thumbnails) and `/examples/*` (landing preview clips) — all from port 8787 with HTTP Range support.

To keep the server running detached on Windows:

```powershell
$p = Start-Process node -ArgumentList 'server/src/index.js' -WorkingDirectory 'D:\skydive' -WindowStyle Hidden `
  -RedirectStandardOutput 'D:\skydive\data\server.out.log' -RedirectStandardError 'D:\skydive\data\server.err.log' -PassThru
Set-Content 'D:\skydive\data\server.pid' $p.Id
# stop later:
Stop-Process -Id (Get-Content 'D:\skydive\data\server.pid') -Force
```

> The bound dev server in the delivered workspace was started this way. If the machine restarts, start it again with the command above — SQLite recovers automatically and interrupted jobs are marked cancelled so they can be retried (resuming from checkpoints).

### npm scripts

| Script | What it does |
| --- | --- |
| `npm run setup` | Environment doctor (read-only). |
| `npm run dev` | API server + Vite dev server together. |
| `npm run dev:server` / `npm run dev:web` | Either half alone. |
| `npm run build` | Type-check and build `web/dist`. |
| `npm start` | Production server on `:8787` (expects `web/dist`). |
| `npm test` | `node tools/test-api.mjs` against a **running** server (31 checks, ~1 min, creates and deletes its own project, does one real 720p render). Override URL: `node tools/test-api.mjs http://127.0.0.1:8787`. |
| `npm run test:ui` | `node tools/ui-test.mjs` — 75 checks in Playwright-core + system Chrome (~3.5–8 min; creates one project and two real 1080×1920 renders; see below). |
| `npm run assets` | Rebuild landing preview clips into `data/examples/` (needs Chrome + engine). |

---

## 3. Configuration (optional `.env`)

Copy `.env.example` to `.env` and uncomment what you need. `.env` is loaded without overriding variables that are already set in the environment.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | HTTP bind address. Keep `127.0.0.1` unless you add your own auth proxy. |
| `RENDERFLOW_DATA` | `<repo>/data` | SQLite DB, projects, exports, previews. |
| `RENDERFLOW_DEBUG` | off | Verbose server logging. |
| `FACELESS_SKILL_DIR` | `<repo>/engine/faceless-shorts` | Engine location. |
| `FACELESS_HOME` | `~/.faceless-shorts` | Python venv + models directory. |
| `RENDERFLOW_PYTHON` | venv python, then `python`/`python3` | Interpreter for voice/words. |
| `CHROME` | auto-detected Chrome/Edge | Headless browser used by capture. |
| `FFMPEG` / `FFPROBE` | from `PATH` | ffmpeg binaries. |
| `FREELLMAPI_API_KEY` | auto-discovered from OpenCode config | Local FreeLLMAPI router key. |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | Local Ollama endpoint (URL only, no key required). |
| `OPENROUTER_API_KEY` | – | OpenRouter key. |
| `GEMINI_API_KEY` / `GOOGLE_API_KEY` | – | Google Gemini key. |
| `GROQ_API_KEY` | – | Groq key. |
| `OPENAI_API_KEY` | – | OpenAI key (paid provider — still requires enabling paid models). |
| `OPENAI_COMPATIBLE_BASE_URL` / `OPENAI_COMPATIBLE_API_KEY` | – | Any OpenAI-compatible server (LM Studio, llama.cpp, vLLM, …). |

Keys can equally be entered in the Studio's **Providers** dialog; they are stored in `data/renderflow.db` and never returned to the browser in full.

---

## 4. AI providers

Open **Providers** in the Studio header (or `/studio` → "AI engine" bar → Providers).

1. **FreeLLMAPI (local router)** — if the local OpenCode configuration contains a running loopback FreeLLMAPI provider, RenderFlow picks up its endpoint and key automatically (source shown as "auto-discovered"). With it, script analysis and storyboard planning use real models (e.g. `qwen3.5-397b`, `qwen/qwen3.8-27b` were discovered here) at no cost. Verify with **Discover models** or **Test connection**.
2. **Ollama** — run Ollama locally; its endpoint is pre-filled. Click **Discover models** to list what you have pulled. Select it in the AI engine bar to use it explicitly.
3. **OpenRouter / Gemini / Groq** — paste a free key, press **Save**, then **Test connection** / **Discover models**. Free models are preferred and ranked per task. On Gemini, free-tier models are listed with `?` recommendations.
4. **OpenAI** — marked *paid*; its models are hidden from routing unless you enable **Allow paid models** in the Providers dialog (off by default and stored server-side in `settings`).
5. **OpenAI-compatible (custom)** — enter base URL (e.g. `http://127.0.0.1:1234/v1` for LM Studio) and optional key.

**Engine choices in the Studio**

- **Auto** — uses the best connected provider per task. If nothing usable is connected it silently (but visibly, in the banner) uses the deterministic local planner.
- **A specific provider** — optionally pin a model or keep *Auto - recommended for each task*. The model list is a live `/models` call, cached for 10 minutes.
- **Local planner** — no network, no AI. Deterministic analysis, storyboard and code selection. This is what the automated UI/API tests use.

Rate limits and outages (for example FreeLLMAPI returning HTTP 429) never fail a job blindly: the pipeline logs the real error, uses the local analyst/planner for that stage, and marks the result as local/fallback in job metadata, storyboard meta and UI notices.

---

## 5. Landing preview assets

Six real silent excerpts live in `data/examples/` (`<style>.mp4`, `<style>.jpg`, `index.json`). They were produced by:

```powershell
npm run assets
# or, for a subset / different excerpt:
node tools/build-media-assets.mjs --only inside-out,stick-story --duration 6 --start 0.25
```

For each style the script copies the untouched example project from `engine/faceless-shorts/styles/<style>/example` into `data/tmp/preview-<style>`, captures a short clip with the engine's `tools/capture.mjs` (3D styles use `res=0.75&aa=0&shadow=1024`), downscales it to 540 px wide with ffmpeg and removes the audio track. `index.json` records source, excerpt window, dimensions, duration, bytes, `audio:false`, capture time and how long the capture took. If a preview is missing the landing page falls back to a gradient card and says "Preview clip not rendered yet - run npm run assets" — it never shows a fake clip.

Runtime for all six: roughly 3 minutes on the reference machine (3D styles dominate: 38–46 s each).

---

## 6. Data directory, backup and reset

```
data/
├─ renderflow.db (+ -wal/-shm)   SQLite: projects, renders, jobs, job_logs, providers, settings
├─ projects/<projectId>/         runnable engine project: src/shots.js, script.json, data/, renders/, checkpoint.json
├─ exports/<renderId>.mp4|.jpg   archived verified films + posters (also exported in source ZIPs)
├─ exports/thumbs/<renderId>/    per-shot JPEG thumbnails extracted from the exported MP4
├─ examples/                     landing previews + index.json
└─ tmp/                          scratch (preview capture, API test artifacts)
```

- **Backup:** stop the server (or use SQLite backup) and copy `data/`.
- **Reset everything:** stop the server and delete `data/renderflow.db*`, `data/projects/*`, `data/exports/*` (keep `data/examples/` to avoid re-running `npm run assets`).
- Deleting a project from the UI (or `DELETE /api/projects/:id`) removes its folder, its render files, thumbnails and DB rows.
- Deleting a render version removes its archive files; if it was the current render, the project falls back to the next newest version or to `draft`.

---

## 7. Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `ECONNREFUSED 127.0.0.1:8787` | Server is not running. `npm start` (after `npm run build`) or restart the detached process (section 2). |
| `web/node_modules is missing` from `npm run dev` | `npm --prefix web install`. |
| Setup says Python audio modules missing | The voice environment is absent. Voice-off still works; otherwise install faceless-shorts' Python requirements into `~/.faceless-shorts/venv` (or point `RENDERFLOW_PYTHON` to a suitable interpreter). |
| Job fails at "Voice-over & word timing", or warnings about captions-only | Python/Kokoro/Whisper failed. The job continues caption-only when possible and lists warnings on the render; re-run with Narration off to make that explicit. |
| AI banner: "Rate limited (429)" or "storyboard unavailable" | Provider throttled or unreachable; the job used the local planner. Retry later or pick another provider/model in the AI engine bar. |
| 3D style renders very slowly | Expected on integrated GPUs. Use quality **lite** (or **Performance**) in Render settings, or pick a 2D style (Inside Out, Stick Story, Paper Atlas). |
| 3D WebGL fails or shows garbage | Enable the **Force software WebGL (SwiftShader)** switch in Render settings; it is much slower but CPU-only. |
| "Job is already active for this project" (HTTP 409) | One job per project. Attach to the running job (the Studio does this automatically) or cancel it first. |
| Job cancelled with "Server restarted…" | Start the job again with **Retry**; finished stages are reused from `checkpoint.json`. |
| "Code validation failed after bounded repair" | The engine's `node tools/capture.mjs check` rejected even the deterministic fallback plan. Details are in the job log and `data/projects/<id>/renders/check-failure.log`. |
| `The script or voice settings changed since the last generate` | **Re-render last** only resumes when the style, script and narration settings are unchanged since the last build. Use **Generate video** (or **Regenerate**) instead. |
| Landing has no 3D hero | Lite mode, reduced motion, low-power heuristic or no WebGL. Toggle "Lite off" or open `/?` without `?lite=1`. |
| `npm run test:ui` cannot find playwright-core | It is intentionally not a dependency. `npm i --prefix C:\temp\pw playwright-core`, then `$env:PLAYWRIGHT_CORE='C:\temp\pw\node_modules\playwright-core'; npm run test:ui` (system Chrome is used). |
| UI test fails on a timeout while the machine is busy | Rendering and Chrome compete for the same cores/RAM. Close other heavy apps and rerun; the test waits up to 7 minutes for a render. |
