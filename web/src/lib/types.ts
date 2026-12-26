// Shared API types mirrored from the RenderFlow server responses.

export type Engine = '2d' | '3d';
export type Aspect = '9:16' | '16:9' | '1:1';
export type Resolution = '720p' | '1080p';
export type Quality = 'balanced' | 'performance' | 'lite';

export interface Archetype { id: string; description: string }

export interface StyleInfo {
  id: string;
  name: string;
  engine: Engine;
  fps: number;
  renderFps?: number;
  durationHint: [number, number];
  tagline: string;
  description: string;
  longDescription: string;
  useCases: string[];
  keywords?: string[];
  palette: string[];
  accent: string;
  accent2: string;
  textOn: string;
  captionStyle: string;
  typography: string;
  aspect: string;
  voice: string;
  voices: string[];
  music: string;
  musicOptions?: string[];
  defaults: { speed: number; lead: number; outro: number; gap: number };
  shotArchetypes?: string[];
  archetypes?: Archetype[];
  preview?: { video: string; poster: string | null; [k: string]: unknown } | null;
}

export interface VoiceOption { id: string; label: string }

export interface SystemProfile {
  platform: string; arch: string; node: string; cpu: string; cores: number;
  totalMemMB: number; freeMemMB: number; lowMemory: boolean;
}

export interface HealthInfo {
  ok: boolean; app: string; version: string; time: string; node: string;
  dirs: { root: string; data: string; engine: string; webDist: boolean };
  tools: { python: { path: string; ok: boolean }; chrome: string | null; ffmpeg: string; ffprobe: string };
  system: SystemProfile;
  styles: string[];
  examples: Record<string, { video: string | null; poster: string | null }>;
  exampleIndex: Record<string, unknown>;
}

export interface Config {
  aspect: Aspect;
  resolution: Resolution;
  fps: number;
  intensity: number;
  background: 'blur' | 'black' | 'cream';
  subtitles: boolean;
  audio: { voice: boolean; voiceName: string; speed: number; music: 'bed' | 'tension' | 'none'; sfx: boolean };
  quality: Quality;
  draft: boolean;
  softwareGl: boolean;
  typography?: string;
  transition?: string;
}

export interface ConfigSchema {
  aspects: { id: Aspect; label: string; note: string }[];
  resolutions: { id: Resolution; label: string; note: string }[];
  fps: number[];
  intensity: { min: number; max: number; step: number; default: number };
  backgrounds: { id: 'blur' | 'black' | 'cream'; label: string; note: string }[];
  qualities: { id: Quality; label: string; note: string }[];
  softwareGl: { label: string; note: string };
  voices: VoiceOption[];
  music: { id: string; label: string; note: string }[];
  fixed: { typography: string; transition: string; fourK: string };
  styles: Record<string, {
    typography: string; transition: string; aspect: string; musicOptions: string[];
    voices: string[]; voice: string; music: string; defaults: StyleInfo['defaults']; durationHint: [number, number];
  }>;
}

export interface Analysis {
  topic: string;
  hook: string;
  tone: string;
  summary: string;
  keyFacts: string[];
  keywords: string[];
  questions: string[];
  beats?: string[];
  lineCount?: number;
  wordCount?: number;
  estimatedDurationSec?: number;
  styleFit?: string;
}

export interface AnalysisMeta {
  ai?: boolean; engine?: string; provider?: string; model?: string; latencyMs?: number; error?: string | null; at?: string;
}

export interface Scene {
  line: number;
  archetype: string;
  note: string;
  pill: string;
  pill2: string;
  label: string;
  label2: string;
  date: string;
  keyword: string;
  big?: string;
  role?: string;
  highlight?: number;
  prop?: string;
  text: string;
  archetypeDoc: string;
}

export interface ScenesMeta {
  source?: string; provider?: string; model?: string; latencyMs?: number; error?: string | null;
  stats?: { lines?: number; plannedByAI?: number; archetypesUsed?: string[] };
  at?: string; edited?: boolean; fallbackReason?: string;
}

export interface ShotTiming { index: number; shotId?: string; start: number; end: number; duration: number; note?: string }

export interface Storyboard {
  analysis: Analysis | null;
  analysisMeta: AnalysisMeta | null;
  scenes: Scene[];
  scenesMeta: ScenesMeta | null;
  shots?: ShotTiming[];
  shotsAt?: string | null;
  baseHash: string | null;
  currentHash: string | null;
  stale: boolean;
  lines: string[];
  lineCount: number;
  archetypes: Archetype[];
}

export interface VerifyCheck { name: string; ok: boolean; detail: string }
export interface VerifyReport {
  ok: boolean;
  checks: VerifyCheck[];
  probe?: { duration?: number; video?: { width?: number; height?: number; fps?: number; codec?: string; pix_fmt?: string }; audio?: { codec?: string; channels?: number; sample_rate?: number } | null };
  audioMeanDb?: number | null;
}

export interface RenderInfo {
  id: string; projectId: string; jobId: string | null;
  videoUrl: string; posterUrl: string | null; downloadUrl: string;
  duration: number; width: number; height: number; fps: number; size: number;
  verified: boolean; verifyReport: VerifyReport | null; createdAt: string;
}

export interface StageState {
  id: string; label: string; weight: number;
  status: 'pending' | 'running' | 'done' | 'skipped' | 'failed';
  progress: number; detail?: string; startedAt?: string; endedAt?: string;
}

export interface JobResult {
  renderId?: string; videoPath?: string; posterPath?: string | null;
  duration?: number; width?: number; height?: number; fps?: number; size?: number;
  aspect?: string; resolution?: string; background?: string; quality?: string; draft?: boolean;
  audio?: { voice?: boolean; music?: string; sfx?: boolean; subtitles?: boolean };
  repair?: { ai?: boolean; localFallback?: boolean };
  storyboard?: { source?: string; model?: string | null; scenes?: number };
  verify?: VerifyReport;
  warnings?: string[];
  renderSeconds?: number;
}

export interface JobLog { id?: number; ts?: string; level: 'info' | 'warn' | 'error' | 'success' | string; line: string }

export interface JobInfo {
  id: string; projectId: string; kind: 'generate' | 'rerender' | 'regenerate' | string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  stage: string; progress: number; etaSec: number | null;
  stages: StageState[];
  result?: JobResult | null; error?: string | null;
  options?: { provider?: string; model?: string; resume?: boolean; freshPlan?: boolean };
  cancelRequested?: boolean;
  createdAt: string; updatedAt?: string; finishedAt?: string | null;
  logs?: JobLog[];
}

export interface ProjectSummary {
  id: string; name: string; style: string; status: string; duration: number | null;
  videoUrl: string | null; posterUrl: string | null;
  aspect: string; resolution: string; quality: string; draft: boolean;
  lineCount: number; renderCount: number; createdAt: string; updatedAt: string;
}

export interface Project extends ProjectSummary {
  script: string;
  config: Config;
  configError?: string | null;
  storyboard: Storyboard;
  renders: RenderInfo[];
  jobs: JobInfo[];
  zipUrl: string | null;
  activeJob: JobInfo | null;
  lastJob: JobInfo | null;
}

export interface ModelInfo {
  id: string; name: string; provider: string;
  context: number | null; maxOutput: number | null; created?: number | string | null;
  pricing: { prompt: number | null; completion: number | null; unit: string } | null;
  tags: string[]; available: boolean; unavailableReason?: string | null;
  capabilities?: Record<string, unknown>;
  local: boolean; paid: boolean; free: boolean;
  score?: number; reasons?: string[];
}

export interface ProviderStatus {
  id: string; name: string; displayName?: string; kind: string; local: boolean; paid: boolean; keyRequired: boolean;
  configured: boolean; hasKey: boolean; keySource: string; keyMasked: string; baseURL: string;
  docs?: string; keyUrl?: string | null; note: string;
  modelCount: number; modelsFetchedAt: string | null;
}

export interface RoutingTask { engine: string; provider: string; model: string; maxTokens?: number; temperature?: number; label?: string; error?: string }
export type Routing = Record<string, RoutingTask>;

export interface ProvidersResponse { providers: ProviderStatus[]; routing: Routing; allowPaidModels: boolean }

export interface ModelsResponse {
  provider: string; count: number; fetchedAt: string | null; cached: boolean; allowPaidModels: boolean;
  models: ModelInfo[]; truncated: boolean; recommendations: Record<string, ModelInfo[]>;
  /** Discovery outcome: ok=false with count 0 when no live or cached list exists; stale=true when a cached list is returned because live discovery failed. */
  ok?: boolean; error?: string | null; stale?: boolean;
}

export interface TestResult {
  ok: boolean;
  models?: { ok: boolean; count?: number; error?: string };
  chat?: { ok: boolean; model?: string; reply?: string; error?: string };
  error?: string;
}

export interface AiChoice { provider: string; model: string }
