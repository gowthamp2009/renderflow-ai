// Thin typed client for the RenderFlow server REST + SSE API.
import type {
  AiChoice, Analysis, AnalysisMeta, Config, ConfigSchema, HealthInfo, JobInfo, JobLog, ModelsResponse, Project,
  ProjectSummary, ProvidersResponse, RenderInfo, Routing, Scene, Storyboard, StyleInfo, TestResult, VoiceOption,
} from './types';

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError('Cannot reach the RenderFlow server. Is it running? Start it with "npm start" (port 8787).', 0);
  }
  const ct = res.headers.get('content-type') || '';
  let data: unknown = null;
  if (ct.includes('json')) {
    try { data = await res.json(); } catch { data = null; }
  } else {
    try { data = await res.text(); } catch { data = null; }
  }
  if (!res.ok) {
    const obj = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
    const msg = typeof obj.error === 'string' && obj.error ? obj.error : `Request failed (${res.status})`;
    throw new ApiError(msg, res.status, obj);
  }
  return data as T;
}

export const api = {
  // meta
  health: () => request<HealthInfo>('GET', '/api/health'),
  styles: () => request<{ styles: StyleInfo[]; voices: VoiceOption[]; stageDefs: { id: string; label: string }[] }>('GET', '/api/styles'),
  configSchema: () => request<{ schema: ConfigSchema; stageDefs: { id: string; label: string }[] }>('GET', '/api/config/schema'),

  // providers
  providers: () => request<ProvidersResponse>('GET', '/api/providers'),
  routing: () => request<{ tasks: Routing; allowPaidModels: boolean }>('GET', '/api/routing'),
  providerModels: (id: string, refresh = false) =>
    request<ModelsResponse>('GET', `/api/providers/${encodeURIComponent(id)}/models${refresh ? '?refresh=1' : ''}`),
  saveCredentials: (id: string, creds: { apiKey?: string; baseURL?: string }) =>
    request<{ provider: ProvidersResponse['providers'][number] }>('POST', `/api/providers/${encodeURIComponent(id)}/credentials`, creds),
  clearCredentials: (id: string) =>
    request<{ provider: ProvidersResponse['providers'][number] }>('DELETE', `/api/providers/${encodeURIComponent(id)}/credentials`),
  testProvider: (id: string) =>
    request<{ result: TestResult; provider: ProvidersResponse['providers'][number] }>('POST', `/api/providers/${encodeURIComponent(id)}/test`, {}),
  setSettings: (patch: { allowPaidModels?: boolean }) => request<{ settings: { allowPaidModels: boolean } }>('PUT', '/api/settings', patch),

  // projects
  listProjects: () => request<{ projects: ProjectSummary[] }>('GET', '/api/projects'),
  createProject: (input: { name: string; style: string; script: string; config: Config }) =>
    request<{ project: Project }>('POST', '/api/projects', input),
  getProject: (id: string) => request<{ project: Project }>('GET', `/api/projects/${encodeURIComponent(id)}`),
  updateProject: (id: string, patch: { name?: string; script?: string; style?: string; config?: Config }) =>
    request<{ project: Project }>('PUT', `/api/projects/${encodeURIComponent(id)}`, patch),
  deleteProject: (id: string) => request<{ deleted: string }>('DELETE', `/api/projects/${encodeURIComponent(id)}`),
  duplicateProject: (id: string) =>
    request<{ project: Project }>('POST', `/api/projects/${encodeURIComponent(id)}/duplicate`, {}),

  // studio flow
  analyze: (id: string, choice: AiChoice) =>
    request<{ analysis: Analysis; meta: AnalysisMeta; warnings: string[]; project: Project }>('POST', `/api/projects/${encodeURIComponent(id)}/analyze`, choice),
  plan: (id: string, choice: AiChoice | { mode: 'fallback' }) =>
    request<{ storyboard: Storyboard; project: Project; warnings: string[] }>('POST', `/api/projects/${encodeURIComponent(id)}/plan`, choice),
  saveStoryboard: (id: string, scenes: Scene[], extra?: (s: Scene) => Record<string, unknown>) =>
    request<{ storyboard: Storyboard; project: Project }>('PUT', `/api/projects/${encodeURIComponent(id)}/storyboard`, { scenes: extra ? scenes.map(extra) : scenes }),
  generate: (id: string, input: { kind: 'generate' | 'regenerate' | 'rerender'; config: Config; provider: string; model: string; resume?: boolean }) =>
    request<{ job: JobInfo; project: Project }>('POST', `/api/projects/${encodeURIComponent(id)}/generate`, input),
  exportZipUrl: (id: string) => `/api/projects/${encodeURIComponent(id)}/export.zip`,

  // renders
  listRenders: (id: string) => request<{ renders: RenderInfo[] }>('GET', `/api/projects/${encodeURIComponent(id)}/renders`),
  deleteRender: (rid: string) => request<{ deleted: string }>('DELETE', `/api/renders/${encodeURIComponent(rid)}`),

  // jobs
  getJob: (id: string, afterLog = 0) => request<{ job: JobInfo & { logs?: JobLog[] } }>('GET', `/api/jobs/${encodeURIComponent(id)}${afterLog ? `?afterLog=${afterLog}` : ''}`),
  cancelJob: (id: string) => request<{ job: JobInfo }>('POST', `/api/jobs/${encodeURIComponent(id)}/cancel`, {}),
  retryJob: (id: string) => request<{ job: JobInfo; retriedFrom: string }>('POST', `/api/jobs/${encodeURIComponent(id)}/retry`, {}),
  jobStreamUrl: (id: string) => `/api/jobs/${encodeURIComponent(id)}/stream`,
};
