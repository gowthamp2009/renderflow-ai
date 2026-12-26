// The Studio: local-first draft -> saved project -> AI analysis/plan -> storyboard edit -> config -> render job -> verified export.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import type {
  Analysis, AnalysisMeta, Config, ConfigSchema, HealthInfo, JobInfo, ModelsResponse, Project, ProjectSummary,
  ProvidersResponse, RenderInfo, Scene, ScenesMeta, StyleInfo,
} from '../lib/types';
import { configForStyle, defaultConfig, splitIntoLines } from '../lib/format';
import { SAMPLES } from '../lib/samples';
import { navigate } from '../lib/router';
import { useJob } from '../lib/useJob';
import { Icon, Logo } from '../components/Icon';
import { Modal, Spinner } from '../components/ui';
import ScriptPanel from './ScriptPanel';
import StylePicker from './StylePicker';
import AnalysisPanel from './AnalysisPanel';
import AiEngineBar from './AiEngineBar';
import StoryboardPanel from './StoryboardPanel';
import ConfigPanel from './ConfigPanel';
import JobPanel from './JobPanel';
import ResultPanel from './ResultPanel';
import HistoryPanel from './HistoryPanel';
import SceneTimeline from './SceneTimeline';
import ProviderModal from './ProviderModal';

const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error)?.message || 'Something went wrong');
const snapOf = (name: string, script: string, style: string, config: Config) =>
  JSON.stringify({ name: name.trim() || 'Untitled project', script, style, config });

function GenerateCard({ hasScript, hasScenes, stale, locked, starting, hasProject, hasRenders, configuredAi, style, onGenerate, onRerender, onRegenerate }: {
  hasScript: boolean; hasScenes: boolean; stale: boolean; locked: boolean; starting: string | null;
  hasProject: boolean; hasRenders: boolean; configuredAi: number; style: StyleInfo | null;
  onGenerate: () => void; onRerender: () => void; onRegenerate: () => void;
}) {
  const can = hasScript && !locked;
  return (
    <section className="card gen-card" aria-label="Generate video">
      <div className="card-head">
        <div className="card-title"><span className="step-badge step-go"><Icon name="play" size={11} /></span><h3>Generate</h3></div>
        <span className="chip chip-good">$0 · local render</span>
      </div>
      <button type="button" className="btn btn-primary btn-lg btn-block gen-main" onClick={onGenerate} disabled={!can} title={!hasScript ? 'Write or load a script first' : 'Plan (if needed), compile scene code, validate, render and verify'}>
        {starting === 'generate' ? <Spinner size={18} /> : <Icon name="wand" size={18} />} Generate video
      </button>
      <div className="gen-secondary">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRerender} disabled={!can || !hasProject || !hasRenders} title="Resume from the last checkpoint — reuses analysis, voice, storyboard and scene code. Refuses if the script or style changed.">
          {starting === 'rerender' ? <Spinner size={14} /> : <Icon name="refresh" size={14} />} Re-render last
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRegenerate} disabled={!can || !hasProject} title="Throw away the saved plan and generate a fresh storyboard + render">
          {starting === 'regenerate' ? <Spinner size={14} /> : <Icon name="spark" size={14} />} Regenerate
        </button>
      </div>
      <div className="gen-hint">
        {!hasScript ? (
          <span><Icon name="text" size={13} /> Write a script to enable generation.</span>
        ) : hasScenes && !stale ? (
          <span><Icon name="check" size={13} /> Uses your current storyboard and settings{style ? ` (${style.name})` : ''}. Edits are saved before rendering starts.</span>
        ) : hasScenes && stale ? (
          <span><Icon name="alert" size={13} /> Your script changed since the storyboard was planned — Generate re-plans first.</span>
        ) : (
          <span><Icon name="spark" size={13} /> No storyboard yet — Generate plans it automatically, then compiles, validates, renders and verifies.</span>
        )}
      </div>
      <div className="gen-facts">
        <span><strong>Re-render</strong> reuses checkpoints (fastest).</span>
        <span><strong>Generate</strong> refreshes timing + validation.</span>
        <span><strong>Regenerate</strong> makes a fresh plan.</span>
        <span><strong>Engine</strong> {configuredAi > 0 ? `${configuredAi} AI provider${configuredAi === 1 ? '' : 's'} connected` : 'no AI provider connected — deterministic local planner'}.</span>
      </div>
    </section>
  );
}

function Studio({ initialProjectId, initialStyle }: { initialProjectId: string | null; initialStyle: string | null }) {
  // meta
  const [styles, setStyles] = useState<StyleInfo[]>([]);
  const [schema, setSchema] = useState<ConfigSchema | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [providers, setProviders] = useState<ProvidersResponse | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);

  // draft
  const [draftReady, setDraftReady] = useState(false);
  const [name, setName] = useState('');
  const [script, setScript] = useState('');
  const [styleId, setStyleId] = useState('');
  const [config, setConfig] = useState<Config | null>(null);

  // saved project + storyboard
  const [project, setProject] = useState<Project | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [scenesMeta, setScenesMeta] = useState<ScenesMeta | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysisMeta, setAnalysisMeta] = useState<AnalysisMeta | null>(null);
  const [selectedRenderId, setSelectedRenderId] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // save state
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [scenesSave, setScenesSave] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [scenesError, setScenesError] = useState<string | null>(null);

  // actions
  const [analyzing, setAnalyzing] = useState(false);
  const [planning, setPlanning] = useState<null | 'plan' | 'local'>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: 'info' | 'warn' | 'good' | 'bad'; text: string } | null>(null);
  const [analyzeWarn, setAnalyzeWarn] = useState<string[]>([]);
  const [planWarn, setPlanWarn] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<{ title: string; text: string; label: string; run: () => Promise<void> } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [provOpen, setProvOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [loadingProject, setLoadingProject] = useState(false);

  // engine selection
  const [engineProvider, setEngineProvider] = useState('auto');
  const [engineModel, setEngineModel] = useState('auto');
  const [modelData, setModelData] = useState<ModelsResponse | null>(null);
  const [modelLoading, setModelLoading] = useState(false);

  // refs
  const projectIdRef = useRef<string | null>(null);
  const lockedRef = useRef(false);
  const routeInitRef = useRef(true);
  const draftRef = useRef<{ name: string; script: string; style: string; config: Config | null }>({ name, script, style: styleId, config });
  const scenesRef = useRef<Scene[]>([]);
  const scenesDirtyRef = useRef(false);
  const editSeqRef = useRef(0);
  const savedSnapRef = useRef('');
  const saveTimerRef = useRef<number | null>(null);
  const sceneTimerRef = useRef<number | null>(null);
  const jobIdRef = useRef<string | null>(null);
  const stylesRef = useRef<StyleInfo[]>([]);
  const schemaRef = useRef<ConfigSchema | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const initRef = useRef(false);

  draftRef.current = { name, script, style: styleId, config };
  stylesRef.current = styles;
  schemaRef.current = schema;

  const style = useMemo(() => styles.find((s) => s.id === styleId) || null, [styles, styleId]);
  const parsedLines = useMemo(() => splitIntoLines(script), [script]);
  const archetypes = useMemo(() => {
    const fromProject = project && project.style === styleId ? project.storyboard.archetypes : [];
    return fromProject && fromProject.length ? fromProject : (style?.archetypes || []);
  }, [project, styleId, style]);

  // ---------------- history ----------------
  const refreshHistory = useCallback(async () => {
    try {
      const r = await api.listProjects();
      setProjects(r.projects);
    } catch { /* history refresh is best-effort */ }
    finally { setHistoryLoading(false); }
  }, []);

  // ---------------- project state helpers ----------------
  const applyProject = useCallback((p: Project, opts: { syncDraft?: boolean; forceScenes?: boolean; skipStoryboard?: boolean } = {}) => {
    setProject(p);
    if (opts.syncDraft) {
      setProjectId(p.id); projectIdRef.current = p.id;
      setName(p.name); setScript(p.script); setStyleId(p.style); setConfig(p.config);
      draftRef.current = { name: p.name, script: p.script, style: p.style, config: p.config };
      savedSnapRef.current = snapOf(p.name, p.script, p.style, p.config);
      scenesDirtyRef.current = false; editSeqRef.current++;
      setScenesSave('idle'); setScenesError(null); setSaveState('idle'); setSaveError(null);
    }
    if (!opts.skipStoryboard) {
      const sb = p.storyboard;
      setAnalysis(sb.analysis || null); setAnalysisMeta(sb.analysisMeta || null); setScenesMeta(sb.scenesMeta || null);
      if (opts.forceScenes) {
        scenesDirtyRef.current = false; scenesRef.current = sb.scenes; setScenes(sb.scenes);
      } else if (!scenesDirtyRef.current) {
        scenesRef.current = sb.scenes; setScenes(sb.scenes);
      }
    }
  }, []);

  // ---------------- job stream ----------------
  const handleJobFinished = useCallback(async (j: JobInfo) => {
    try {
      if (j.projectId === projectIdRef.current) {
        const r = await api.getProject(j.projectId);
        applyProject(r.project);
        setSelectedRenderId(null);
      }
    } catch { /* job panel still shows the outcome */ }
    refreshHistory();
  }, [applyProject, refreshHistory]);

  const { job, logs, connected, attach, clear } = useJob(handleJobFinished);

  const attachJob = useCallback((id: string) => {
    if (jobIdRef.current === id) return;
    jobIdRef.current = id;
    setSelectedRenderId(null);
    attach(id);
  }, [attach]);

  const activeJob = !!job && (job.status === 'queued' || job.status === 'running');
  const locked = activeJob || starting !== null || (!!project?.activeJob && !job);
  lockedRef.current = locked;

  // ---------------- save flushing ----------------
  const flushDraft = useCallback(async (): Promise<boolean> => {
    if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
    const pid = projectIdRef.current;
    const d = draftRef.current;
    if (!pid || !d.config) return true;
    const snap = snapOf(d.name, d.script, d.style, d.config);
    if (snap === savedSnapRef.current) return true;
    try {
      const r = await api.updateProject(pid, { name: d.name.trim() || 'Untitled project', script: d.script, style: d.style, config: d.config });
      if (projectIdRef.current !== pid) return true;
      savedSnapRef.current = snap;
      applyProject(r.project);
      const cur = draftRef.current;
      if (cur.config && snapOf(cur.name, cur.script, cur.style, cur.config) === snap) setSaveState('saved');
      setSaveError(null);
      return true;
    } catch (e) {
      setSaveState('error'); setSaveError(errMsg(e));
      return false;
    }
  }, [applyProject]);

  const flushStoryboard = useCallback(async (): Promise<boolean> => {
    if (sceneTimerRef.current) { clearTimeout(sceneTimerRef.current); sceneTimerRef.current = null; }
    const pid = projectIdRef.current;
    if (!pid || !scenesDirtyRef.current) return true;
    try {
      const r = await api.saveStoryboard(pid, scenesRef.current);
      if (projectIdRef.current !== pid) return true;
      scenesDirtyRef.current = false; editSeqRef.current++;
      scenesRef.current = r.storyboard.scenes; setScenes(r.storyboard.scenes);
      setScenesMeta(r.storyboard.scenesMeta || null);
      setProject(r.project);
      setScenesSave('saved'); setScenesError(null);
      return true;
    } catch (e) {
      setScenesSave('error'); setScenesError(errMsg(e));
      return false;
    }
  }, []);

  // ---------------- autosave existing project draft ----------------
  useEffect(() => {
    if (!draftReady || !projectId || !config || lockedRef.current) return;
    const snap = snapOf(name, script, styleId, config);
    if (snap === savedSnapRef.current) return;
    setSaveState('saving'); setSaveError(null);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => { saveTimerRef.current = null; void flushDraft(); }, 900);
    return () => { if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, script, styleId, config, projectId, draftReady, flushDraft]);

  // "Saved" tick fades back to idle
  useEffect(() => {
    if (saveState !== 'saved') return;
    const t = window.setTimeout(() => setSaveState((s) => (s === 'saved' ? 'idle' : s)), 2600);
    return () => window.clearTimeout(t);
  }, [saveState]);

  // ---------------- loading a project ----------------
  const loadProject = useCallback(async (id: string): Promise<boolean> => {
    setLoadingProject(true);
    try {
      const { project: p } = await api.getProject(id);
      jobIdRef.current = null; clear();
      if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
      if (sceneTimerRef.current) { clearTimeout(sceneTimerRef.current); sceneTimerRef.current = null; }
      applyProject(p, { syncDraft: true });
      setSelectedRenderId(null);
      setActionError(null); setNote(null); setAnalyzeWarn([]); setPlanWarn([]); setConfirm(null);
      if (p.activeJob) attachJob(p.activeJob.id); else if (p.lastJob) attachJob(p.lastJob.id);
      return true;
    } catch (e) {
      setActionError(errMsg(e));
      return false;
    } finally { setLoadingProject(false); }
  }, [applyProject, attachJob, clear]);

  const resetToNewDraft = useCallback(() => {
    if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
    if (sceneTimerRef.current) { clearTimeout(sceneTimerRef.current); sceneTimerRef.current = null; }
    jobIdRef.current = null; clear();
    projectIdRef.current = null;
    savedSnapRef.current = '';
    scenesDirtyRef.current = false; editSeqRef.current++;
    scenesRef.current = [];
    setProject(null); setProjectId(null);
    setName(''); setScript(''); setScenes([]); setScenesMeta(null); setAnalysis(null); setAnalysisMeta(null);
    setSelectedRenderId(null); setActionError(null); setNote(null); setAnalyzeWarn([]); setPlanWarn([]);
    setSaveState('idle'); setSaveError(null); setScenesSave('idle'); setScenesError(null); setConfirm(null);
    setScenesSave('idle');
    const st = stylesRef.current.find((s) => s.id === draftRef.current.style) || stylesRef.current[0];
    if (st) setConfig(defaultConfig(st, schemaRef.current));
  }, [clear]);

  // ---------------- initial load ----------------
  const init = useCallback(async () => {
    setMetaError(null); setDraftReady(false);
    const [stR, scR, prR, heR] = await Promise.allSettled([api.styles(), api.configSchema(), api.providers(), api.health()]);
    if (stR.status !== 'fulfilled') { setMetaError(errMsg(stR.reason)); return; }
    const st = stR.value;
    setStyles(st.styles);
    const sch = scR.status === 'fulfilled' ? scR.value.schema : null;
    setSchema(sch); schemaRef.current = sch; stylesRef.current = st.styles;
    if (prR.status === 'fulfilled') setProviders(prR.value);
    if (heR.status === 'fulfilled') setHealth(heR.value);

    if (initialProjectId) {
      try {
        const { project: p } = await api.getProject(initialProjectId);
        applyProject(p, { syncDraft: true });
        if (p.activeJob) attachJob(p.activeJob.id); else if (p.lastJob) attachJob(p.lastJob.id);
        setDraftReady(true);
        return;
      } catch (e) {
        projectIdRef.current = null;
        setActionError(`Could not open project ${initialProjectId}: ${errMsg(e)}`);
      }
    }
    const sf = st.styles.find((s) => s.id === initialStyle) || st.styles[0];
    if (sf) {
      setStyleId(sf.id);
      setConfig(defaultConfig(sf, sch));
    }
    setDraftReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (initRef.current) return;
    initRef.current = true;
    void init();
    void refreshHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Browser back/forward between /studio and /studio/<id>
  useEffect(() => {
    if (!draftReady) return;
    if (routeInitRef.current) { routeInitRef.current = false; return; }
    const routeId = initialProjectId;
    if (routeId === projectIdRef.current) return;
    if (routeId === null) {
      resetToNewDraft();
    } else {
      void (async () => {
        await flushDraft(); await flushStoryboard();
        if (projectIdRef.current !== routeId) await loadProject(routeId);
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialProjectId, draftReady]);

  // ---------------- engine/model discovery ----------------
  useEffect(() => {
    if (!providers) return;
    if (engineProvider === 'auto' || engineProvider === 'local') { setModelData(null); setModelLoading(false); return; }
    const p = providers.providers.find((x) => x.id === engineProvider);
    if (!p?.configured) {
      setEngineProvider('auto'); setEngineModel('auto'); setModelData(null);
      return;
    }
    let cancelled = false;
    setModelLoading(true);
    api.providerModels(engineProvider, false).then((m) => { if (!cancelled) { setModelData(m); setModelLoading(false); } })
      .catch(() => { if (!cancelled) { setModelData(null); setModelLoading(false); } });
    return () => { cancelled = true; };
  }, [engineProvider, providers]);

  const refreshModels = useCallback(async () => {
    if (engineProvider === 'auto' || engineProvider === 'local') return;
    setModelLoading(true);
    try { setModelData(await api.providerModels(engineProvider, true)); } catch (e) { setEngineModel('auto'); setActionError(errMsg(e)); }
    finally { setModelLoading(false); }
  }, [engineProvider]);

  // ---------------- project creation ----------------
  const ensureProject = useCallback(async (): Promise<string | null> => {
    const cur = draftRef.current;
    if (!cur.config) return null;
    if (projectIdRef.current) {
      const okD = await flushDraft();
      const okS = okD ? await flushStoryboard() : false;
      if (!okD || !okS) { setActionError('Could not save your latest edits — fix the error above and try again.'); return null; }
      return projectIdRef.current;
    }
    if (!cur.script.trim()) { setActionError('Write a narration script first.'); return null; }
    try {
      const r = await api.createProject({
        name: cur.name.trim() || 'Untitled project', style: cur.style, script: cur.script, config: cur.config,
      });
      const p = r.project;
      savedSnapRef.current = snapOf(cur.name, cur.script, cur.style, cur.config);
      projectIdRef.current = p.id;
      applyProject(p, { skipStoryboard: true });
      setProjectId(p.id);
      navigate(`/studio/${p.id}`, { replace: true });
      void refreshHistory();
      return p.id;
    } catch (e) {
      setActionError(errMsg(e));
      return null;
    }
  }, [applyProject, flushDraft, flushStoryboard, refreshHistory]);

  // ---------------- actions ----------------
  const doAnalyze = useCallback(async () => {
    if (!draftRef.current.script.trim()) { setActionError('Write a narration script first.'); return; }
    setAnalyzing(true); setActionError(null); setAnalyzeWarn([]); setNote(null);
    try {
      const id = await ensureProject();
      if (!id) return;
      const r = await api.analyze(id, { provider: engineProvider, model: engineModel });
      applyProject(r.project, { skipStoryboard: true });
      setAnalysis(r.analysis); setAnalysisMeta(r.meta); setAnalyzeWarn(r.warnings || []);
      setNote({ tone: r.meta.ai ? 'good' : 'warn', text: r.meta.ai ? `Analysis written by ${r.meta.model || r.meta.engine}.` : 'AI analysis was not available — a deterministic local analysis is shown instead.' });
    } catch (e) { setActionError(errMsg(e)); }
    finally { setAnalyzing(false); }
  }, [applyProject, engineModel, engineProvider, ensureProject]);

  const doPlan = useCallback(async (mode: 'plan' | 'local') => {
    if (!draftRef.current.script.trim()) { setActionError('Write a narration script first.'); return; }
    setPlanning(mode); setActionError(null); setPlanWarn([]); setAnalyzeWarn([]); setNote(null);
    try {
      const id = await ensureProject();
      if (!id) return;
      const useLocal = mode === 'local' || engineProvider === 'local' || engineModel === 'local';
      const r = useLocal ? await api.plan(id, { mode: 'fallback' }) : await api.plan(id, { provider: engineProvider, model: engineModel });
      applyProject(r.project, { forceScenes: true });
      setPlanWarn(r.warnings || []);
      const meta = r.project.storyboard.scenesMeta;
      setNote({
        tone: meta?.source === 'ai' ? 'good' : 'warn',
        text: meta?.source === 'ai'
          ? `Storyboard planned by ${meta.model || 'AI'}${meta.latencyMs ? ` in ${(meta.latencyMs / 1000).toFixed(1)} s` : ''} · ${r.storyboard.scenes.length} shots. Review or edit it, then generate.`
          : `Local planner built ${r.storyboard.scenes.length} shots deterministically (no AI call). Review or edit it, then generate.`,
      });
      setScenesSave('idle');
    } catch (e) { setActionError(errMsg(e)); }
    finally { setPlanning(null); }
  }, [applyProject, engineModel, engineProvider, ensureProject]);

  const startJob = useCallback(async (kind: 'generate' | 'rerender' | 'regenerate') => {
    if (!draftRef.current.script.trim()) { setActionError('Write a narration script first.'); return; }
    if (!draftRef.current.config) return;
    setStarting(kind); setActionError(null); setNote(null); setAnalyzeWarn([]); setPlanWarn([]);
    try {
      const id = await ensureProject();
      if (!id) return;
      const r = await api.generate(id, { kind, config: draftRef.current.config, provider: engineProvider, model: engineModel });
      applyProject(r.project);
      jobIdRef.current = r.job.id;
      setSelectedRenderId(null);
      attach(r.job.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.data?.jobId) {
        attachJob(String(e.data.jobId));
        setNote({ tone: 'warn', text: e.message });
      } else setActionError(errMsg(e));
    } finally { setStarting(null); }
  }, [applyProject, attach, attachJob, engineModel, engineProvider, ensureProject]);

  const doCancel = useCallback(async () => {
    if (!job) return;
    try { await api.cancelJob(job.id); } catch (e) { setActionError(errMsg(e)); }
  }, [job]);

  const doRetry = useCallback(async () => {
    if (!job) return;
    setActionError(null);
    try {
      const r = await api.retryJob(job.id);
      jobIdRef.current = r.job.id;
      attach(r.job.id);
      setNote({ tone: 'info', text: `Retrying from checkpoint as job ${r.job.id} — finished stages are reused.` });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.data?.jobId) { jobIdRef.current = String(e.data.jobId); attach(String(e.data.jobId)); }
      else setActionError(errMsg(e));
    }
  }, [attach, job]);

  // ---------------- draft edits ----------------
  const changeStyle = useCallback((nextId: string) => {
    const ns = stylesRef.current.find((s) => s.id === nextId);
    if (!ns || nextId === draftRef.current.style) return;
    if (sceneTimerRef.current) { clearTimeout(sceneTimerRef.current); sceneTimerRef.current = null; }
    scenesDirtyRef.current = false; editSeqRef.current++; scenesRef.current = [];
    setScenes([]); setScenesMeta(null); setAnalysis(null); setAnalysisMeta(null); setScenesSave('idle'); setScenesError(null);
    setPlanWarn([]); setAnalyzeWarn([]);
    setStyleId(nextId);
    setConfig((c) => (c ? configForStyle(c, ns, schemaRef.current) : defaultConfig(ns, schemaRef.current)));
    setNote({ tone: 'info', text: `Switched to ${ns.name}. The storyboard and analysis were cleared because shot types, voice and typography are style-specific.` });
  }, []);

  const changeConfig = useCallback((patch: Partial<Config>) => {
    setConfig((c) => (c ? { ...c, ...patch } : c));
  }, []);

  const resetConfig = useCallback(() => {
    const st = stylesRef.current.find((s) => s.id === draftRef.current.style);
    if (st) { setConfig(defaultConfig(st, schemaRef.current)); setNote({ tone: 'info', text: `Settings reset to ${st.name} defaults.` }); }
  }, []);

  const onStoryboardChange = useCallback((next: Scene[]) => {
    scenesRef.current = next; scenesDirtyRef.current = true;
    const seq = ++editSeqRef.current;
    setScenes(next);
    const pid = projectIdRef.current;
    if (!pid) return;
    setScenesSave('saving'); setScenesError(null);
    if (sceneTimerRef.current) clearTimeout(sceneTimerRef.current);
    sceneTimerRef.current = window.setTimeout(async () => {
      sceneTimerRef.current = null;
      const cur = projectIdRef.current;
      if (!cur || !scenesDirtyRef.current) return;
      try {
        const r = await api.saveStoryboard(cur, scenesRef.current);
        if (cur !== projectIdRef.current) return;
        if (editSeqRef.current === seq) {
          scenesDirtyRef.current = false;
          scenesRef.current = r.storyboard.scenes; setScenes(r.storyboard.scenes);
          setScenesMeta(r.storyboard.scenesMeta || null);
          setProject(r.project);
          setScenesSave('saved'); setScenesError(null);
        }
      } catch (e) {
        if (cur === projectIdRef.current && editSeqRef.current === seq) { setScenesSave('error'); setScenesError(errMsg(e)); }
      }
    }, 700);
  }, []);

  // ---------------- history actions ----------------
  const openProject = useCallback(async (id: string) => {
    if (id === projectIdRef.current) return;
    setActionError(null); setNote(null); setAnalyzeWarn([]); setPlanWarn([]);
    await flushDraft(); await flushStoryboard();
    const ok = await loadProject(id);
    if (ok) navigate(`/studio/${id}`);
  }, [flushDraft, flushStoryboard, loadProject]);

  const newProject = useCallback(async () => {
    await flushDraft(); await flushStoryboard();
    resetToNewDraft();
    navigate('/studio');
  }, [flushDraft, flushStoryboard, resetToNewDraft]);

  const duplicateProject = useCallback(async (p: ProjectSummary) => {
    setBusyId(p.id + ':dup');
    try {
      const r = await api.duplicateProject(p.id);
      await refreshHistory();
      await flushDraft(); await flushStoryboard();
      const ok = await loadProject(r.project.id);
      if (ok) { navigate(`/studio/${r.project.id}`); setNote({ tone: 'good', text: `Duplicated as “${r.project.name}”.` }); }
    } catch (e) { setActionError(errMsg(e)); }
    finally { setBusyId(null); }
  }, [flushDraft, flushStoryboard, loadProject, refreshHistory]);

  const deleteProject = useCallback((p: ProjectSummary) => {
    setConfirm({
      title: `Delete “${p.name}”?`, label: 'Delete project',
      text: `This permanently removes the project, its saved storyboard, ${p.renderCount} render${p.renderCount === 1 ? '' : 's'} (MP4, poster, thumbnails) and job logs from this machine. This cannot be undone.`,
      run: async () => {
        setBusyId(p.id + ':del');
        try {
          await api.deleteProject(p.id);
          if (p.id === projectIdRef.current) { resetToNewDraft(); navigate('/studio'); }
          await refreshHistory();
        } catch (e) { setActionError(errMsg(e)); }
        finally { setBusyId(null); }
      },
    });
  }, [navigate, refreshHistory, resetToNewDraft]);

  const deleteRender = useCallback((r: RenderInfo) => {
    const pid = projectIdRef.current;
    if (!pid) return;
    setConfirm({
      title: `Delete render ${r.id}?`, label: 'Delete render',
      text: `The MP4 (${(r.size / 1048576).toFixed(2)} MB), its poster and scene thumbnails will be removed. Source files and other versions stay.`,
      run: async () => {
        setBusyId(r.id + ':del');
        try {
          await api.deleteRender(r.id);
          const fresh = await api.getProject(pid);
          applyProject(fresh.project);
          setSelectedRenderId((cur) => (cur === r.id ? null : cur));
          await refreshHistory();
        } catch (e) { setActionError(errMsg(e)); }
        finally { setBusyId(null); }
      },
    });
  }, [applyProject, refreshHistory]);

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try { await confirm.run(); setConfirm(null); } finally { setConfirmBusy(false); }
  };

  const onExportZip = useCallback(() => {
    setExporting(true);
    window.setTimeout(() => setExporting(false), 1600);
  }, []);

  // ---------------- derived render values ----------------
  const renders = project?.renders || [];
  const selectedRender = renders.find((r) => r.id === selectedRenderId) || renders[0] || null;
  const configuredAi = (providers?.providers || []).filter((p) => p.configured).length;
  const zipUrl = projectId ? api.exportZipUrl(projectId) : '#';

  const bannerWarn = [...planWarn, ...analyzeWarn];

  // ---------------- render ----------------
  if (!draftReady && !metaError) {
    return (
      <div className="studio-page">
        <div className="studio-loading"><Spinner size={26} /><strong>Loading Studio…</strong><span>Loading styles, configuration schema and AI providers…</span></div>
      </div>
    );
  }

  if (metaError) {
    return (
      <div className="studio-page">
        <div className="studio-loading studio-error">
          <div className="empty-ico"><Icon name="alert" size={24} /></div>
          <strong>The Studio could not start</strong>
          <span>{metaError}</span>
          <button type="button" className="btn btn-primary" onClick={() => { void init(); }}><Icon name="refresh" size={15} /> Try again</button>
        </div>
      </div>
    );
  }

  return (
    <div className="studio-page">
      <header className="studio-top">
        <div className="studio-top-inner">
          <div className="studio-top-left">
            <a className="studio-brand" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} aria-label="RenderFlow AI home"><Logo /></a>
            <span className="crumb-sep">/</span>
            <span className="crumb-here">Studio</span>
            {project ? <span className="crumb-project" title={`Project ${project.id}`}>{project.name}</span> : <span className="crumb-project is-draft">new draft · not saved yet</span>}
          </div>
          <div className="studio-top-right">
            <span className={`save-ind save-${saveState}${scenesSave !== 'idle' && scenesSave !== 'saved' ? ' has-scene' : ''}`} title={saveError || scenesError || 'Draft edits are saved automatically'}>
              {saveState === 'saving' || scenesSave === 'saving' ? <><Spinner size={12} /> Saving…</>
                : saveState === 'error' || scenesSave === 'error' ? <><Icon name="alert" size={13} /> Save failed</>
                  : saveState === 'saved' || scenesSave === 'saved' ? <><Icon name="check" size={13} /> Saved</>
                    : <><Icon name="check" size={13} /> {projectId ? 'All changes saved' : 'Draft · local'}</>}
            </span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setProvOpen(true)} title="AI providers and models">
              <Icon name="key" size={14} /> Providers <span className={`engine-count${configuredAi ? ' on' : ''}`}>{configuredAi}</span>
            </button>
            <button type="button" className="btn btn-sm btn-accent" onClick={() => { void newProject(); }} disabled={locked}><Icon name="plus" size={14} /> New project</button>
          </div>
        </div>
      </header>

      <main className="studio-main">
        <div className="studio-intro">
          <div>
            <h1>Studio</h1>
            <p>Write a script, pick a style and let the engine plan, compile, render and verify your film. Nothing leaves this machine except the AI prompts you choose to send.</p>
          </div>
          {loadingProject && <span className="muted"><Spinner size={14} /> Opening project…</span>}
        </div>

        {config && (
          <AiEngineBar
            providers={providers}
            engineProvider={engineProvider} engineModel={engineModel}
            onProvider={(p) => { setEngineProvider(p); setEngineModel('auto'); }}
            onModel={setEngineModel}
            modelData={modelData} modelLoading={modelLoading} onRefreshModels={() => { void refreshModels(); }}
            onOpenProviders={() => setProvOpen(true)}
            disabled={locked}
            routingKey={providers?.routing?.analyze?.model || undefined}
          />
        )}

        {actionError && (
          <div className="studio-banner is-bad" role="alert">
            <Icon name="alert" size={16} /><span>{actionError}</span>
            <button type="button" className="icon-btn icon-btn-sm" onClick={() => setActionError(null)} aria-label="Dismiss error"><Icon name="close" size={14} /></button>
          </div>
        )}
        {note && (
          <div className={`studio-banner is-${note.tone}`} role="status">
            <Icon name={note.tone === 'good' ? 'check' : note.tone === 'info' ? 'spark' : 'alert'} size={16} /><span>{note.text}</span>
            <button type="button" className="icon-btn icon-btn-sm" onClick={() => setNote(null)} aria-label="Dismiss message"><Icon name="close" size={14} /></button>
          </div>
        )}
        {bannerWarn.length > 0 && (
          <div className="studio-banner is-warn" role="status">
            <Icon name="alert" size={16} />
            <div>{bannerWarn.map((w, i) => <div key={i}>{w}</div>)}</div>
            <button type="button" className="icon-btn icon-btn-sm" onClick={() => { setPlanWarn([]); setAnalyzeWarn([]); }} aria-label="Dismiss warning"><Icon name="close" size={14} /></button>
          </div>
        )}

        {config && (
          <div className="studio-grid">
            {/* LEFT — script, style, analysis */}
            <div className="studio-col col-left">
              <ScriptPanel
                name={name} onName={setName} script={script} onScript={setScript}
                style={style} samples={SAMPLES[styleId] || []} locked={locked}
                onEnsureProject={() => ensureProject()} projectId={projectId}
              />
              <StylePicker styles={styles} value={styleId} onChange={changeStyle} disabled={locked} />
              <AnalysisPanel
                analysis={analysis} meta={analysisMeta} analyzing={analyzing} onAnalyze={() => { void doAnalyze(); }}
                canAnalyze={!!script.trim()} locked={locked} warnings={analyzeWarn}
              />
            </div>

            {/* MIDDLE — storyboard + timeline */}
            <div className="studio-col col-mid">
              {style && (
                <StoryboardPanel
                  style={style} scenes={scenes} lines={parsedLines} archetypes={archetypes}
                  meta={scenesMeta} stale={!!project?.storyboard?.stale} locked={locked}
                  planning={planning} hasScript={!!script.trim()}
                  onPlan={() => { void doPlan('plan'); }} onLocalPlan={() => { void doPlan('local'); }}
                  onChange={onStoryboardChange} saveState={scenesSave} saveError={scenesError}
                />
              )}
              {scenes.length > 0 && style && (
                <section className="card timeline-card">
                  <SceneTimeline scenes={scenes} shots={project?.storyboard.shots || []} render={selectedRender} style={style} />
                </section>
              )}
            </div>

            {/* RIGHT — generate, config, job, result */}
            <div className="studio-col col-right">
              <GenerateCard
                hasScript={!!script.trim()} hasScenes={scenes.length > 0} stale={!!project?.storyboard?.stale}
                locked={locked} starting={starting} hasProject={!!projectId}
                hasRenders={renders.length > 0} configuredAi={configuredAi} style={style}
                onGenerate={() => { void startJob('generate'); }}
                onRerender={() => { void startJob('rerender'); }}
                onRegenerate={() => { void startJob('regenerate'); }}
              />
              <JobPanel job={job} logs={logs} connected={connected} onCancel={() => { void doCancel(); }} onRetry={() => { void doRetry(); }}
                onAttachResult={() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
              <div ref={resultRef}>
                <ResultPanel
                  render={selectedRender} renders={renders} onSelect={(r) => setSelectedRenderId(r.id)}
                  onDelete={deleteRender} deletingId={busyId?.endsWith(':del') ? busyId.replace(':del', '') : null}
                  zipUrl={zipUrl} onExportZip={onExportZip} exporting={exporting} projectId={projectId}
                />
              </div>
              {style && (
                <ConfigPanel
                  config={config} schema={schema} style={style}
                  onChange={changeConfig} locked={locked} onReset={resetConfig}
                />
              )}
            </div>
          </div>
        )}

        <div className="studio-history">
          <HistoryPanel
            projects={projects} styles={styles} currentId={projectId} loading={historyLoading} busyId={busyId}
            onRefresh={() => { void refreshHistory(); }} onNew={() => { void newProject(); }}
            onOpen={(p) => { void openProject(p.id); }} onDuplicate={(p) => { void duplicateProject(p); }}
            onDelete={deleteProject}
          />
        </div>
      </main>

      <ProviderModal
        open={provOpen} onClose={() => setProvOpen(false)} providers={providers || { providers: [], routing: {}, allowPaidModels: false }}
        allowPaid={!!providers?.allowPaidModels}
        onChange={(next) => {
          setProviders(next);
          if (engineProvider !== 'auto' && engineProvider !== 'local' && !next.providers.find((p) => p.id === engineProvider)?.configured) {
            setEngineProvider('auto'); setEngineModel('auto');
          }
        }}
      />

      <Modal
        open={!!confirm} onClose={() => { if (!confirmBusy) setConfirm(null); }} title={confirm?.title || ''}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)} disabled={confirmBusy}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={() => { void runConfirm(); }} disabled={confirmBusy}>
              {confirmBusy ? <Spinner size={14} /> : <Icon name="trash" size={14} />} {confirm?.label || 'Confirm'}
            </button>
          </>
        }
      >
        <p className="confirm-text">{confirm?.text}</p>
      </Modal>
    </div>
  );
}

export default Studio;
