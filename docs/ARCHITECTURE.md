# RenderFlow AI — Architecture

This document describes how RenderFlow AI is put together, why the pieces are shaped the way they are, and where the sharp edges are. It reflects the code as shipped in this repository.

---

## 1. Design principles

1. **Reuse the original engine, don't re-implement it.** `engine/faceless-shorts` is bundled untouched. Every render runs the real style example project (Three.js scenes, canvas drawing, `tools/capture.mjs`, Kokoro voice, Whisper word timings, procedural music/SFX) in a per-project copy. RenderFlow supplies the script, storyboard, generated `src/shots.js`, config and post-processing/verification around it.
2. **Zero-cost first, zero fake.** Free local paths exist for every stage: deterministic analyst/planner, local Kokoro TTS, local Whisper, local music synthesis, local Chromium capture, local ffmpeg. AI is an enhancement with honest, visible fallback. A render is only marked `ready` / "Verified" after the actual file passes the real checks.
3. **Zero server dependencies.** The backend uses only Node built-ins (`http`, `node:sqlite`, `child_process`, `fetch`, `crypto`, `fs`). `server/package.json` does not exist; there is nothing to `npm install` on the server side.
4. **One heavy thing at a time.** Jobs run through a single in-process queue (`pump()` in `pipeline/runner.js`), so at most one Chrome/ffmpeg/Python capture runs at a time regardless of how many projects exist. This keeps a low-end laptop responsive and avoids GPU/CPU thrash.
5. **Everything is observable.** Stage state, logs, ETA, errors, warnings, verification checks and the provenance of AI vs local stages are stored in SQLite and streamed to the browser via SSE. The timeline distinguishes planned shots from rendered shots with real timings.

---

## 2. System topology

```
┌──────────────────────────── Browser ────────────────────────────┐
│  React 19 + Vite SPA (web/dist)                                 │
│  /            Landing: Three.js hero (lazy), style cards,       │
│               GSAP ScrollTrigger + Lenis (lazy)                 │
│  /studio/:id  Studio: script → style → analysis/storyboard →    │
│               config → engine → job (SSE) → timeline/result     │
└───────────────┬─────────────────────────────────────────────────┘
                │ HTTP + SSE on 127.0.0.1:8787 (same origin in prod; Vite proxies in dev)
┌───────────────▼──────────────────── Node server (server/src) ───┐
│  index.js      REST API, SSE hub, static SPA, /media & /examples│
│  db.js         node:sqlite (WAL): projects, renders, jobs, logs,│
│                provider_credentials, settings                    │
│  styles.js     Style metadata + voices + read-only style DNA    │
│  generators/   Per-style archetype → src/shots.js compilers     │
│  providers.js  7 AI provider slots, discovery, scoring, routing │
│  pipeline/     runner (queue, stages, checkpoints, cancel)      │
│                script / analyze / storyboard / ai / scaffold    │
│                media (voice, capture, mix, ffmpeg, verify,      │
│                thumbs) / options / export (zip)                 │
└──────┬───────────────────────┬───────────────────────┬──────────┘
       │ spawn                 │ spawn                 │ spawn
┌──────▼────────┐     ┌────────▼─────────┐    ┌────────▼─────────┐
│ headless      │     │ Python venv      │    │ ffmpeg / ffprobe │
│ Chrome        │     │ scripts/voice.py │    │ compose, probe,  │
│ tools/capture │     │ scripts/words.py │    │ decode, posters, │
│ .mjs          │     │ (Kokoro, Whisper)│    │ thumbs           │
└───────────────┘     └──────────────────┘    └──────────────────┘
```

Runtime data (`DATA_DIR`, default `D:\skydive\data`, override `RENDERFLOW_DATA`):

```
renderflow.db (+ -wal/-shm)    SQLite state
projects/<projectId>/          copy of engine style example + generated src/shots.js + data/ + renders/ + checkpoint.json
exports/<renderId>.mp4|.jpg    archived verified film and poster
exports/thumbs/<renderId>/     per-shot JPEG thumbnails (mid-shot)
examples/<style>.mp4|.jpg      landing preview clips built by tools/build-media-assets.mjs
examples/index.json            provenance for those clips
tmp/                           scratch (preview builds, test artifacts)
```

---

## 3. Data model (SQLite, `server/src/db.js`)

| Table | Key columns | Purpose |
| --- | --- | --- |
| `projects` | `id`, `name`, `style`, `script`, `config` (JSON), `status`, `storyboard` (JSON), `duration`, `video_path`, `poster_path`, `zip_path`, timestamps | One row per Studio project. `config` and `storyboard` are JSON blobs normalised by `pipeline/options.js` and `storyboard.js`. Paths are relative to `DATA_DIR`. |
| `renders` | `id`, `project_id`, `job_id`, `video_path`, `poster_path`, `duration`, `width`, `height`, `fps`, `size`, `verified`, `verify_report` (JSON), `created_at` | Every finished render attempt. Verified outputs point to `exports/<id>.mp4|.jpg`; a failed verification is archived with `verified=0` for transparency and the job still fails. |
| `jobs` | `id`, `project_id`, `kind`, `status`, `stage`, `progress`, `stages` (JSON array), `result` (JSON), `error`, `options` (JSON), `cancel_requested`, timestamps | Render jobs. `kind` ∈ `generate`, `rerender`, `regenerate`. Status: `queued` → `running` → `done` / `failed` / `cancelled` (orphaned `queued`/`running` become `cancelled` at boot). |
| `job_logs` | `id` (autoincrement), `job_id`, `ts`, `level`, `line` | Streaming log lines (capped in API responses, 4000 max). |
| `provider_credentials` | `provider`, `api_key`, `base_url`, timestamps | User-entered provider secrets. Never returned unmasked. Environment variables/discovery take precedence in `resolveProvider`. |
| `settings` | `key`, `value` | Only `allowPaidModels` today (default off). |

Project `status`: `draft` (no verified render), `rendering` (job active), `ready` (latest render verified), `failed`, `cancelled`. Deleting the current render falls back to the next newest verified render or `draft`; deleting a project removes its folder, render archives, thumbnails and rows (cancelling an active job first, waiting briefly, then removing the folder even if a child lingers).

---

## 4. The pipeline (`server/src/pipeline/runner.js`)

### 4.1 Jobs and the queue

- `createJob({ project, kind, options })` → 409 with the busy job id if the project already has a `queued`/`running` job. Otherwise it inserts the row, pushes the id onto the FIFO `queue`, and `pump()` starts it when the single runner slot is free.
- `STAGE_DEFS` (10 weighted stages, sum = 100):

| # | Stage | Weight | Notes |
| --- | --- | --- | --- |
| 1 | `prepare` | 3 | `splitIntoLines` + `normalizeScript`, base hash. |
| 2 | `analyze` | 6 | AI or local analyst. |
| 3 | `storyboard` | 8 | Manual (saved), AI plan, or local plan; validated against style archetypes. |
| 4 | `voice` | 14 | Kokoro + Whisper, or caption-clock estimate when narration is off. |
| 5 | `codegen` | 7 | Per-style compiler emits `src/shots.js`. |
| 6 | `validate` | 7 | `capture.mjs check`, bounded repair, deterministic fallback. |
| 7 | `audio` | 5 | Style cues + procedural mix, or silent track. |
| 8 | `render` | 34 | Headless Chrome capture via `tools/capture.mjs video`. |
| 9 | `post` | 9 | ffmpeg compose/transcode, poster extraction. |
| 10 | `verify` | 7 | Nine automated checks; archive + thumbnails. |

- Progress is computed from stage weights (`calcProgress`), ETA from elapsed time and progress (`jobView`), and every stage transition publishes an SSE `job` event; `log()` persists a log line and publishes an SSE `log` event on `job:<id>`.
- **Cancel** (`cancelJob`): sets `cancel_requested=1` in DB, marks the in-memory control flag and kills the current child tree (`taskkill /pid <pid> /T /F` on Windows). Cancellation is checked between stages (`begin`, `shouldCancel`), inside `runProcess` and is passed down as `shouldCancel` to the capture/ffmpeg/voice steps. A cancelled job ends as `cancelled` with finished stages kept in `checkpoint.json`; **Retry** starts a new job for the same project with `resume: true`.
- **Server restart**: `reconcileStaleJobs()` runs at boot and marks orphaned active jobs `cancelled` ("Server restarted while this job was active… retry to resume") so the queue is never blocked by ghosts.
- **Retry** endpoint only accepts `failed` or `cancelled` jobs (409 otherwise) and creates a new job with `options.resume = true`.

### 4.2 Checkpoints and resume

`data/projects/<id>/checkpoint.json` stores:

| Field | Meaning |
| --- | --- |
| `baseHash` | Hash of style, normalised script lines/title, voice settings. If it changes, `resume` is refused with a clear error: re-render only reuses the same script/voice. |
| `audioHash`, `timingDone`, `voiceUsed` | Voice/timing artifacts. |
| `storyboardDone`, `analysisDone` | Plan reuse. |
| `shotKey`, `codegenDone`, `validated`, `repairedFor` | Generated code identity and validation result. |
| `cuesKey`, `mixKey` | Audio cue/mix reuse. |
| `renderKey`, `renderSeconds` | Raw capture reuse. |

**Job kinds**

- `generate` (Studio "Generate video"): analysis + storyboard are reused if saved and current (`baseHash` matches and storyboard is not stale), otherwise planned; voice, codegen, validate, audio, render, post, verify run. If a previous `checkpoint.json` matches all hashes, finished stages are skipped automatically.
- `rerender` (Studio "Re-render last"): `resume: true`. Requires a matching `baseHash`; reuses voice/timing and the validated `shots.js` if unchanged; audio/render/post/verify are reused only when their keys match — so changing only resolution/aspect/fps/background re-runs post/verify (and skips capture when `renderKey` is unchanged).
- `regenerate` (Studio "Regenerate"): fresh plan, `resume: false`, `freshPlan: true` — ignores the saved storyboard and re-plans from the script with the selected AI/local engine.

A manually edited storyboard saved in the Studio (`PUT /api/projects/:id/storyboard`, `scenesMeta.source = "manual"`) is used by `generate` when its base hash still matches; if the script or style was changed afterwards, `GET` reports the storyboard as stale and the pipeline re-plans rather than silently using outdated beats.

### 4.3 Script handling (`script.js`)

- Text is split into non-empty lines (one line = one shot). Trailing punctuation is kept for narration; captions use the engine's own word rules.
- `normalizeScript` produces `{ title, lines: [{ id, text, ... }], voice, speed, music, subtitles }`; style-specific music and voice values are coerced to what the style actually supports (`effectiveMusic`).
- Empty scripts are rejected before a project is created; UI stats (lines, words, estimated narration time) are computed client-side for feedback only — the authoritative clock comes from Kokoro/Whisper on the server.

### 4.4 AI analysis & storyboard (`analyze.js`, `storyboard.js`, `ai.js`)

- `runAI(task, messages, { provider, model, ... })` resolves a provider/model via `providers.js`, calls an OpenAI-compatible chat endpoint with a timeout, and extracts JSON (`extractJson`). Results are labelled `{ ok, content, provider, model, engine, fallback, error }`; **fallback is explicit** — `engine: 'local'` is stored and shown.
- **Analyze** asks for `{ topic, summary, hook, keyFacts[], keywords[], questions[], styleFit, estimatedSeconds }`; on any failure or when `provider === 'local'`, `localAnalysis` produces deterministic output from the script text (counts, capitalized terms, first line as hook, etc.).
- **Storyboard** asks the model for one scene per line, using the style's archetypes (ids, required/optional fields, when to use). `sanitizeScene` + `validateStoryboard` enforce: one scene per line (count may be padded/truncated to match), known archetype id, string fields truncated, keyword presence rules, ids unique. `fallbackPlan` builds a deterministic, varied archetype sequence per style when no AI is available. Any AI response that fails validation is discarded and replaced with the local plan, recording `fallbackReason`.
- **Poster/storyboard provenance** is stored in `storyboard.scenesMeta` / `analysisMeta`: `source` (`manual`, `ai`, `local`, `local-fallback`, …), `provider`, `model`, `latencyMs`, `error`, `at`.
- Model context includes the user's script; like any LLM feature, prompt injection from the script content can only influence the model's JSON suggestions, which are then validated/sanitized server-side. It cannot cause code execution by itself.

### 4.5 Code generation (`generators/`)

Each style has an archetype-aware compiler (`deep-dive.js`, `night-file.js`, `inside-out.js`, `stick-story.js`, `paper-atlas.js`, `tall-tale.js`) with shared helpers in `_util.js`. Given the validated scenes, style, title and intensity, it emits a complete ES module `src/shots.js` exporting `buildShots` in the exact import/return shape the bundled engine's example project expects. The engine's untouched `index.html`, `src/core/*` and style-specific modules do the actual drawing; `shots.js` only choreographs existing building blocks (archetype kits) with scene text, emphasis, dates, numbers, step cards, etc.

- This hybrid — AI plans content, compilers emit code — was chosen over free-form LLM code because it reliably passes the engine's validation across six very different styles on small local models, and because a broken module can be repaired deterministically.
- Compiler output is still **untrusted until validated**: it is written to the project, then `node tools/capture.mjs check` runs it in headless Chrome.

### 4.6 Validation, bounded repair (`runner.js` §validate)

1. Write `src/shots.js` (safe write: existing file replaced only after content is produced).
2. Run the engine's `node tools/capture.mjs check` (a headless Chrome run sampling the film every 0.25 s, failing on any page/runtime error). Output must contain `CHECK OK`.
3. If it fails, **one** AI repair attempt: the failing output + module constraints are sent to the `repair` task; the reply is accepted only if it contains `export function buildShots` and `return { shots`, is syntax-checked with `node --check`, then re-validated with `capture.mjs check`. An accepted repair is kept as `src/shots.repaired.js` and tied to `repairedFor` in the checkpoint.
4. If it still fails, a **deterministic fallback plan** (`fallbackPlan` → compiler → `capture.mjs check`) is tried once. If that passes, the job continues with the fallback scenes (labelled local) and a warning.
5. If both fail, the job fails with `Code validation failed after bounded repair` and the engine log tail; the failure output is logged and the job stops — nothing is rendered or claimed as verified.

This bounds repair to 1 AI attempt + 1 local attempt. In practice the compilers pass `CHECK OK` first time in all tested runs; the AI-repair and fallback branches are implemented but were only exercised in development unit/smoke scenarios, not by the final test suites (see [TESTING.md](TESTING.md)).

### 4.7 Media stages (`media.js`)

- **Voice/timing** (`buildTiming`): with narration on, runs the style example's voice pipeline using the Python venv (Kokoro TTS per line with selected voice/speed → narration.wav, Whisper word alignment → words.json/lines.json); with narration off it writes estimated line timings for captions and no narration audio. Errors produce warnings and fall back to estimates when possible rather than fabricated speech.
- **Capture** (`runCapture`): spawns `node tools/capture.mjs <mode>` inside the project folder with a small environment built by `captureEnv()`: `FPS` (the effective fps: the chosen 24/30, capped at 24 in Lite quality), `QS` (query string for the page: `&res=0.75&aa=0&shadow=1024` for Performance, `&res=0.6&aa=0&shadow=1024` for Lite, `&nocaps=1` when captions are off; Balanced passes none) and `SOFTWARE_GL=1` when the software-GL toggle is on (the engine's capture then launches Chrome with `--use-angle=swiftshader`). Draft mode adds `--draft` to the video capture. Each capture line is streamed to the job log, parsed for progress, and re-published as stage progress; timeouts are enforced by `runProcess` (`CAPTURE_TIMEOUT`).
- **Mix** (`runMix`): generates style sound cues via `capture.mjs cues` and mixes music + SFX + narration into `data/mix.wav` with ffmpeg; silent/short-circuited when narration, music and SFX are all off.
- **Post** (`postProcess`): ffmpeg transcodes the captured film to limited-range `yuv420p` H.264 (`-color_range tv`) at the requested target size and effective fps.
  - `9:16` — scale/pad the vertical frame to the target (720×1280 or 1080×1920), preserving the full frame.
  - `16:9` / `1:1` — the **uncropped** vertical film is scaled into the centre; the background is either a blurred, filled copy of the video (`blur`), solid black, or cream. This deliberately avoids cropping the vertical captions.
  - Audio is encoded AAC 48 kHz stereo; when there is no audio at all, an explicit silent track decision is recorded and verification expects audio only when narration/music/SFX is enabled.
  - Poster frame extracted with ffmpeg at ~35% of the duration.
- **Verify** (`verifyVideo`): 9 checks, each `{ name, ok, detail }`; report saved to `renders/verify.json` and the DB:
  1. file written (size > 0)
  2. video stream present
  3. codec H.264 + `yuv420p`
  4. resolution equals expected
  5. fps matches expected (tolerance)
  6. duration matches the narration timing clock (tolerance; expected clock from voice/estimate)
  7. audio stream present
  8. ffmpeg full decode (`-v error -f null -`) reports no decoder errors
  9. audio level > −45 dB mean when audio is expected; when narration, music and SFX are all off the check passes with the detail "sound optional in current settings" (the render carries explicit silent/captions-only warnings, and `result.audio` records what audio was actually used)
- On failure, the job fails with the failing checks in the error; files are archived with `verified=0` for inspection. On success, MP4 + poster are copied to `exports/`, per-shot thumbnails are extracted at real engine shot timings, the render row is inserted, the project is marked `ready`, and the job `result` records dimensions, duration, fps, size, audio decisions, repair/storyboard provenance, full verify report, warnings and `renderSeconds`.

### 4.8 Shot timings & timeline

The engine's capture produces per-shot start/end times (`parseShotTimings`). When the storyboard has the same number of shots, RenderFlow uses those real times to extract one mid-shot JPEG per scene (`extractShotThumbs`) and exposes them with the project. Before any successful render, the timeline shows the planned shots with their text and explicitly says timings appear after the first build — it never invents durations or thumbnails.

---

## 5. AI provider layer (`server/src/providers.js`)

Provider definitions (`PROVIDER_DEFS`) are static metadata; **models are never hard-coded**. `discoverModels(id)` calls each provider's real `/models` endpoint (OpenAI-compatible list for FreeLLMAPI, Ollama, OpenRouter, Groq, OpenAI, custom base URL; Gemini's `v1beta/models` endpoint), with a 10-minute in-memory cache. Failures are never turned into fake lists: `GET /api/providers/:id/models` catches discovery errors and answers HTTP 200 with honest data — either `{ ok: false, error, count: 0 }` or, if a real list was cached earlier, `{ ok: true, stale: true, error, models }` — so the Providers dialog shows the actual error (or a "showing cached models" note), the browser console stays clean, and the landing page tries every configured provider before falling back to the per-task routing snapshot (which shows the local planner for any task without a reachable free model). The `Refresh`/`Discover models` actions bypass the 10-minute cache; the pipeline's `selectModelForTask` can reuse a cached list and will fail over to the next provider or the local planner if a call is rejected at run time.

- **FreeLLMAPI** is auto-discovered from the local OpenCode configuration (a loopback provider entry); `FREELLMAPI_API_KEY` overrides. On the reference machine it exposed 122 models.
- **Ollama** needs only a URL; **OpenRouter/Gemini/Groq** use free-tier keys; **OpenAI** is flagged paid; **OpenAI-compatible** accepts a custom base URL.
- **Credentials**: API key + base URL are stored in `provider_credentials`; `providerStatus()` returns only `{ id, label, connected, keyHint (masked), baseURL, source, paid, note }`. Keys from env win over DB; DB wins over auto-discovery for FreeLLMAPI.
- **Model scoring** (`recommendModels` / `selectModelForTask`): classifies free vs paid (OpenRouter `:free`, price fields, known patterns), context window and capability hints, and per-task preferences (`analyze` and `storyboard` favour general/reasoning models; `codegen`/`repair` favour code-capable models); paid models are filtered unless `settings.allowPaidModels` is on. `Auto` selects per task from connected providers, preferring local/free providers in cost order.
- **Routing snapshot** (`GET /api/routing`) is computed live and shown on the landing page and in the Studio engine bar, so the user sees which provider/model each task would use.
- **Call path**: `runAI` builds an OpenAI-style `POST {baseURL}/chat/completions` (or Gemini's `generateContent` shape) with task max tokens/temperature from `TASK_DEFAULTS`, 100–150 s timeout, and parses JSON or raw text. Every failure returns `{ ok: false, error }` so pipeline stages can log it and fall back locally; the UI banner and persisted metadata state when fallback happened.

---

## 6. REST API (`server/src/index.js`)

All JSON; errors are `{ error: message }` with proper status codes via `HttpError`. IDs are validated against the DB before use; path-like IDs never reach the filesystem.

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | App version, Node, tool paths (python/chrome/ffmpeg), CPU/RAM info, style ids, preview example URLs + `index.json` provenance. |
| `GET /api/styles` | Six styles with metadata: archetypes (id, label, fields, hints), example video/poster URLs, voices, music options, read-only style DNA, use cases, limits. |
| `GET /api/config/schema` | Editable option schema (aspects, resolutions, fps, intensity, backgrounds, qualities, audio, flags) + stage definitions for the UI. |
| `GET /api/providers` | Masked provider statuses, current routing for the four tasks, `allowPaidModels`. |
| `GET /api/providers/:id` | One provider's status + cached model list. |
| `POST /api/providers/:id/credentials` | Save `{ apiKey, baseURL }` (server-side only). |
| `DELETE /api/providers/:id/credentials` | Remove stored credentials. |
| `POST /api/providers/:id/test` | Live connection test. |
| `GET /api/providers/:id/models[?refresh=1]` | Live model discovery (cached 10 min; refresh bypasses). Discovery failures are returned as HTTP 200 data, not a broken 5xx call: `{ ok:false, error, count:0 }` when nothing is cached, or `{ ok:true, stale:true, error, models }` with the last real cached list. |
| `GET /api/routing` | Per-task model routing recommendation across connected providers. |
| `GET /api/settings`, `PUT /api/settings` | `{ allowPaidModels }`. |
| `GET /api/projects` | History list: id, name, style, status, script stats, config summary, latest render/poster, render count, timestamps. |
| `POST /api/projects` | Create project `{ name?, style, script?, config? }`; validates style and normalises config. |
| `GET /api/projects/:id` | Full project incl. storyboard, analysis meta, renders (with verify reports/thumb URLs), active job, checkpoint summary. |
| `PUT /api/projects/:id` | Patch name/script/config/style; style change resets incompatible config and drops the old storyboard; script/config change keeps storyboard but flags staleness. |
| `DELETE /api/projects/:id` | Delete project dir, render archives, thumbs, DB rows (cancels/wait briefly if active). |
| `POST /api/projects/:id/analyze` | Run analysis now (`{ provider, model }`), store `analysis` + `analysisMeta`. |
| `POST /api/projects/:id/plan` | Plan storyboard now with AI or `{ mode: 'fallback' }` for the deterministic local plan. |
| `PUT /api/projects/:id/storyboard` | Save manual scene edits (`{ scenes[] }`, validated/sanitized, marked `manual`). |
| `POST /api/projects/:id/generate` | Start a job `{ kind: generate|regenerate|rerender, provider, model, config?, resume? }`; 409 with `jobId` if busy. |
| `POST /api/projects/:id/duplicate` | Copy project (fresh scaffold; storyboard copied; no renders). |
| `GET /api/projects/:id/renders` | Render versions newest first. |
| `GET /api/projects/:id/export.zip` | Source bundle ZIP (engine project sources + config/script/storyboard + latest export video/poster/verify report). |
| `GET /api/jobs?projectId=` | Recent jobs (30 for a project, 40 otherwise). |
| `GET /api/jobs/:id[?afterLog=n]` | Job with stage state, progress, ETA, result/error, logs. |
| `GET /api/jobs/:id/stream` | SSE stream (`job`, `log`, `logs` events); initial snapshot then live updates. |
| `POST /api/jobs/:id/cancel` | Request cancellation (DB flag + child kill). |
| `POST /api/jobs/:id/retry` | Retry a failed/cancelled job with `resume: true`; 409 for queued/running/done. |
| `DELETE /api/renders/:id` | Delete one render version and its archive/thumbs; project falls back to previous render or `draft`. |

**Static & media**

- `/media/exports/<file>` and `/media/exports/thumbs/<renderId>/<n>.jpg` serve from `DATA_DIR/exports`; `/examples/<file>` serves from `DATA_DIR/examples`. All use `serveFile` with HTTP Range (206) support, `Accept-Ranges`, `Content-Length`, MIME types, `Cache-Control`, and safe path resolution (`base` + relative check rejecting `..` and absolute paths). `/api/...` never falls through to the SPA.
- SPA: any other GET that accepts HTML is served `web/dist/index.html` (client-side router handles `/studio` and `/studio/:id`); missing assets get 404. `web/dist` lives at the repo root; the server reports `webDist: false` and shows a helpful HTML message if not built.

---

## 7. Frontend (`web/src`)

- **Stack**: React 19 + TypeScript + Vite 8. Routing is a tiny hash-free history router (`lib/router.ts`); no router dependency.
- **Code splitting**: `StudioPage` and `Hero3D` are `React.lazy`; GSAP + ScrollTrigger and Lenis are dynamic `import()`s only on the landing page when not lite. Vendor chunks: three (~753 kB), gsap (~70 kB), app (~267 kB), StudioPage (~86 kB) — see build output.
- **Landing (`landing/Landing.tsx`)**: nav, 3D/staged hero (`Hero3D` uses the six preview `<video>` files as `VideoTexture`s on floating panels with pointer parallax; disposed fully on unmount), scroll-reveal storytelling (GSAP ScrollTrigger; Lenis), style grid, fullscreen preview modal, 14-step workflow, three performance-mode cards, 9-check engine facts, live AI providers/routing section from the API, use-case chips, footer. `isLite` comes from `?lite=1`, stored preference, `prefers-reduced-motion`, a low-power heuristic, or missing WebGL; lite renders a static poster collage (`is-static-hero`) and skips GSAP/Lenis/Three entirely. A "Lite" toggle in the nav persists the choice.
- **Studio (`studio/Studio.tsx` + panels)**: a local draft stays at `/studio` until the first server action; then autosave (debounced 900 ms) pushes name/script/config and the URL becomes `/studio/<id>`. Components: `ScriptEditor` (stats, file import, samples), `StylePicker`, `AnalysisPanel`, `StoryboardPanel` (per-scene editing, archetype fields, beat keyword hint), `ConfigPanel` (schema-driven), `AiEngineBar` (engine/provider/model + routing summary), `ProviderModal` (masked credentials, test, discover, allow-paid toggle), `JobPanel` (stage checklist, progress bar, ETA, logs, Cancel, Retry, overall progress), `ResultPanel` (video, verification checklist, downloads, versions), `SceneTimeline` (pre-render honest empty state or real per-shot durations + thumbnails + click-to-open-at-shot), `HistoryPanel` (recent projects, open/duplicate/download/delete).
- **State & streaming**: `lib/useJob.ts` opens an `EventSource` for the active job, merges `job`/`log` events, falls back to polling and reconnects; when a project is opened with an active job it attaches to it. `lib/api.ts` is a typed `fetch` wrapper with error extraction.
- **Design system**: `styles.css` (tokens, landing) and `studio.css` (workspace). Dark palette, glass panels, restrained gradients, tabular numerals for stats, 44px touch targets; responsive breakpoints collapse the Studio grid and landing cards to one column at ≤ 900/760/620 px, with the mobile nav menu opaque and the Studio header compact (icon-only save indicator at ≤ 620 px).

---

## 8. Security & robustness notes

| Concern | Handling |
| --- | --- |
| Network exposure | Defaults to `127.0.0.1`; no auth by design for a local single-user tool. Do not bind to a LAN/public interface without a reverse proxy that authenticates. |
| Secrets | Provider keys live server-side (SQLite `provider_credentials` or env). API responses only expose a masked hint (`fre•••••6a7e`) and `source`. Keys are never embedded in the SPA or logs. |
| Untrusted inputs | Request bodies are limited to 3 MB of JSON (`readBody`, HTTP 413 beyond that; malformed JSON → 400); IDs are looked up in SQLite; style ids are validated against the six-style registry; config is normalised/coerced server-side; script text is inserted into engine text fields through generators that escape quotes/HTML-sensitive characters, and in the browser it is rendered by React (auto-escaped). |
| Path traversal | All `/media` and `/examples` file requests resolve under a fixed base and reject paths whose relative resolution starts with `..` or is absolute (covered by API test). ZIP paths are generated from known project ids, not user paths. |
| AI output | Analysis/storyboard JSON is parsed and sanitised by `validateStoryboard` (known archetype ids, bounded fields, one scene per line). AI repair code is accepted only with required exports, passes `node --check`, then must pass the real headless-Chrome `capture.mjs check` before it is used. A failed repair falls back to a deterministic compiled plan. |
| Prompt injection | Script content is sent to the LLM as storyboard context; the worst case is a bad-but-valid scene plan, which the user can edit or regenerate locally. There is no tool execution from model output. |
| Process control | Every child runs with a timeout; cancel kills the whole process tree; one job at a time; stale jobs reconciled on boot. |
| Verification honesty | The 9 checks inspect the actual output file with ffprobe/ffmpeg. If verification fails, the job fails and the UI never shows "Verified"; a failed sample is archived with `verified=0`. Audio-free renders explicitly warn that the export is silent. |
| Data cleanup | Deleting a project/render removes DB rows and archive files, including thumbnails; temporary scaffold previews live under `data/tmp`. |

---

## 9. Trade-offs & why

- **Compiler-based scene code vs LLM-written code**: reliability and safety on small/free models across six distinct Three.js/Canvas grammars; AI still drives the intellectual core (analysis + scene planning) and one bounded repair. Cost: a scene can only use archetypes the style's compiler supports (documented in the Studio).
- **Vertical-first composition**: the original engine is vertical 9:16. 16:9 and 1:1 are composed in post over blurred/solid backgrounds rather than re-laying-out scenes — captions stay intact and every style works unchanged.
- **Single queue vs parallel renders**: protects low-end machines and keeps timing/ETA meaningful; multiple projects queue up.
- **Node built-ins vs Express/Fastify**: zero server dependencies, instant startup, tiny footprint; the cost is a hand-written router and SSE hub (~30 KB of straightforward code).
- **Preview clips are excerpts**: full example films would be tens of MB; 5–7 s silent 540-px clips keep the landing under ~2 MB of media while still being real renders.
