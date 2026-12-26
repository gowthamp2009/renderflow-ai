// Provider connections dialog: real credential management, live model discovery and connection tests.
// Full keys are only ever sent to the server; the UI only displays masked hints.
import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import type { ModelsResponse, ProviderStatus, ProvidersResponse, TestResult } from '../lib/types';
import { Modal, Spinner, Toggle } from '../components/ui';
import { Icon } from '../components/Icon';

interface Draft { apiKey: string; baseURL: string }
interface PickInfo { count: number; fetchedAt: string | null; cached: boolean; top: { task: string; model: string }[] }

const TASK_LABEL: Record<string, string> = { analyze: 'analysis', storyboard: 'storyboard', codegen: 'code', repair: 'repair' };

export default function ProviderModal({ open, onClose, providers, allowPaid, onChange }: {
  open: boolean; onClose: () => void; providers: ProvidersResponse; allowPaid: boolean; onChange: (next: ProvidersResponse) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [cardError, setCardError] = useState<Record<string, string>>({});
  const [tests, setTests] = useState<Record<string, TestResult>>({});
  const [picks, setPicks] = useState<Record<string, PickInfo>>({});
  const [paid, setPaid] = useState(allowPaid);
  const [settingsBusy, setSettingsBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const next: Record<string, Draft> = {};
    for (const p of providers.providers) next[p.id] = { apiKey: '', baseURL: p.baseURL || '' };
    setDrafts(next);
    setCardError({}); setTests({}); setPicks({}); setPaid(allowPaid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const refresh = async (): Promise<ProvidersResponse | null> => {
    try { const r = await api.providers(); onChange(r); return r; } catch { return null; }
  };

  const patchDraft = (id: string, patch: Partial<Draft>) => setDrafts((d) => { const base: Draft = d[id] || { apiKey: '', baseURL: '' }; return { ...d, [id]: { ...base, ...patch } }; });
  const setErr = (id: string, msg: string) => setCardError((e) => ({ ...e, [id]: msg }));

  const discover = async (id: string, refreshModels = false): Promise<void> => {
    setBusy(id + ':discover'); setErr(id, '');
    try {
      const m: ModelsResponse = await api.providerModels(id, refreshModels);
      if (m.count <= 0) {
        // Discovery reports upstream problems as data (ok:false + error) instead of a broken HTTP call.
        setPicks((p) => { const next = { ...p }; delete next[id]; return next; });
        setErr(id, m.error || 'No models discovered. Check that the service is running and the credentials are valid.');
        await refresh();
        return;
      }
      const top: PickInfo['top'] = [];
      for (const task of ['analyze', 'storyboard', 'codegen', 'repair']) {
        const best = m.recommendations?.[task]?.[0];
        if (best) top.push({ task, model: best.id });
      }
      setPicks((p) => ({ ...p, [id]: { count: m.count, fetchedAt: m.fetchedAt, cached: m.cached, top } }));
      if (m.stale && m.error) setErr(id, `Live discovery failed (${m.error}); showing ${m.count} cached models from ${m.fetchedAt ? new Date(m.fetchedAt).toLocaleString() : 'the last successful check'}.`);
      await refresh();
    } catch (e) {
      setErr(id, e instanceof ApiError ? e.message : 'Model discovery failed');
    } finally { setBusy(null); }
  };

  const save = async (id: string, p: ProviderStatus) => {
    const d = drafts[id] || { apiKey: '', baseURL: '' };
    setBusy(id + ':save'); setErr(id, '');
    try {
      const body: { apiKey?: string; baseURL?: string } = { baseURL: d.baseURL.trim() };
      if (d.apiKey.trim()) body.apiKey = d.apiKey.trim();
      const r = await api.saveCredentials(id, body);
      patchDraft(id, { apiKey: '', baseURL: r.provider.baseURL || '' });
      setTests((t) => { const c = { ...t }; delete c[id]; return c; });
      await refresh();
      // Auto-discover the model list right after connecting so the Studio selectors are populated immediately.
      if (r.provider.configured) await discover(id, true);
    } catch (e) {
      setErr(id, e instanceof ApiError ? e.message : 'Could not save credentials');
    } finally { setBusy(null); }
  };

  const clear = async (id: string) => {
    setBusy(id + ':clear'); setErr(id, '');
    try {
      const r = await api.clearCredentials(id);
      patchDraft(id, { apiKey: '', baseURL: r.provider.baseURL || '' });
      setPicks((p) => { const c = { ...p }; delete c[id]; return c; });
      setTests((t) => { const c = { ...t }; delete c[id]; return c; });
      await refresh();
    } catch (e) {
      setErr(id, e instanceof ApiError ? e.message : 'Could not clear credentials');
    } finally { setBusy(null); }
  };

  const test = async (id: string) => {
    setBusy(id + ':test'); setErr(id, '');
    try {
      const r = await api.testProvider(id);
      setTests((t) => ({ ...t, [id]: r.result }));
      await refresh();
    } catch (e) {
      setErr(id, e instanceof ApiError ? e.message : 'Connection test failed');
    } finally { setBusy(null); }
  };

  const togglePaid = async (v: boolean) => {
    setSettingsBusy(true);
    try {
      await api.setSettings({ allowPaidModels: v });
      setPaid(v);
      await refresh();
    } catch (e) {
      setErr('settings', e instanceof ApiError ? e.message : 'Could not update settings');
    } finally { setSettingsBusy(false); }
  };

  const configuredCount = providers.providers.filter((p) => p.configured).length;

  return (
    <Modal open={open} onClose={onClose} wide title={<span>AI providers <span className="muted">· {configuredCount} connected</span></span>}>
      <div className="prov-intro">
        <p>Connect any free or local AI provider. Keys are stored on this machine’s server (<code>data/renderflow.db</code>) or read from environment variables — the browser only ever sees a masked hint. Without any provider, RenderFlow still works using its deterministic local planner.</p>
        {cardError.settings && <div className="inline-error" role="alert"><Icon name="alert" size={14} /> {cardError.settings}</div>}
      </div>

      <div className="prov-list">
        {providers.providers.map((p) => {
          const d = drafts[p.id] || { apiKey: '', baseURL: p.baseURL || '' };
          const pk = picks[p.id];
          const tr = tests[p.id];
          const anyBusy = busy !== null;
          const keySourceLabel = p.keySource === 'env' ? 'from environment' : p.keySource === 'opencode' ? 'auto-discovered locally' : p.keySource === 'saved' ? 'saved on server' : p.keySource === 'url-only' ? 'URL only, no key' : 'not set';
          return (
            <div className={`prov-card${p.configured ? ' is-on' : ''}`} key={p.id}>
              <div className="prov-head">
                <div className="prov-title">
                  <span className={`live-dot${p.configured ? ' on' : ''}`} />
                  <strong>{p.displayName || p.name}</strong>
                  {p.local && <span className="chip chip-info">local</span>}
                  {p.paid && <span className="chip chip-warn">paid</span>}
                  {p.configured
                    ? <span className="badge badge-good">{p.modelCount ? `${p.modelCount} models discovered` : 'connected'}{p.modelsFetchedAt ? ` · ${new Date(p.modelsFetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
                    : <span className="badge badge-neutral">not connected</span>}
                </div>
                <div className="prov-links">
                  {p.keyUrl && <a className="link-btn" href={p.keyUrl} target="_blank" rel="noreferrer noopener">Get a free key <Icon name="external" size={12} /></a>}
                  {p.docs && <a className="link-btn" href={p.docs} target="_blank" rel="noreferrer noopener">Docs <Icon name="external" size={12} /></a>}
                </div>
              </div>
              <p className="prov-note">{p.note}</p>
              {p.id === 'freellmapi' && p.keySource === 'opencode' && (
                <p className="prov-note prov-auto"><Icon name="spark" size={13} /> Auto-discovered from your local OpenCode configuration. No setup needed on this machine.</p>
              )}
              <p className="prov-meta">
                {p.hasKey ? <>Saved key: <code>{p.keyMasked || '••••'}</code> ({keySourceLabel})</> : <>No key saved ({keySourceLabel})</>}
                {p.baseURL && <> · Endpoint <code>{p.baseURL}</code></>}
              </p>
              <div className="prov-form">
                <label className="field">
                  <span className="field-label">API key {p.id === 'ollama' || p.id === 'openai-compatible' ? <em>· optional</em> : null}</span>
                  <input className="input" type="password" autoComplete="off" spellCheck={false}
                    placeholder={p.hasKey ? `Leave blank to keep ${p.keyMasked || 'saved key'}` : 'Paste your API key'}
                    value={d.apiKey} onChange={(e) => patchDraft(p.id, { apiKey: e.target.value })} disabled={anyBusy} />
                </label>
                <label className="field">
                  <span className="field-label">Base URL <em>· {p.kind === 'gemini' ? 'Gemini API' : 'OpenAI-compatible endpoint'}</em></span>
                  <input className="input" type="url" spellCheck={false} placeholder={p.kind === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://…/v1'}
                    value={d.baseURL} onChange={(e) => patchDraft(p.id, { baseURL: e.target.value })} disabled={anyBusy} />
                </label>
              </div>
              <div className="prov-actions">
                <button type="button" className="btn btn-sm btn-primary" onClick={() => save(p.id, p)} disabled={anyBusy}>
                  {busy === p.id + ':save' ? <Spinner size={14} /> : <Icon name="key" size={14} />} Save
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setErr(p.id, ''); discover(p.id, true).catch(() => undefined); }} disabled={anyBusy || !p.configured} title={p.configured ? 'Fetch the live model list from this provider' : 'Connect the provider first'}>
                  {busy === p.id + ':discover' ? <Spinner size={14} /> : <Icon name="refresh" size={14} />} Discover models
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => test(p.id)} disabled={anyBusy || !p.configured}>
                  {busy === p.id + ':test' ? <Spinner size={14} /> : <Icon name="zap" size={14} />} Test connection
                </button>
                {(p.hasKey || p.keySource === 'saved') && (
                  <button type="button" className="btn btn-sm btn-danger-ghost" onClick={() => clear(p.id)} disabled={anyBusy}>
                    {busy === p.id + ':clear' ? <Spinner size={14} /> : <Icon name="trash" size={14} />} Clear saved
                  </button>
                )}
              </div>
              {cardError[p.id] && <div className="inline-error" role="alert"><Icon name="alert" size={14} /> {cardError[p.id]}</div>}
              {tr && (
                <div className={`test-result ${tr.ok ? 'ok' : 'bad'}`} role="status">
                  <strong>{tr.ok ? 'Connection OK' : 'Connection problem'}</strong>
                  <span>
                    {tr.models && (tr.models.ok ? `model list: ${tr.models.count} models` : `models: ${tr.models.error}`)}
                    {tr.chat && (tr.chat.ok ? ` · chat reply via ${tr.chat.model}: “${tr.chat.reply}”` : ` · chat: ${tr.chat.error || 'failed'}`)}
                    {!tr.models && !tr.chat && (tr.error || '')}
                  </span>
                </div>
              )}
              {pk && (
                <div className="pick-info">
                  <div><Icon name="check" size={13} /> <strong>{pk.count}</strong> models discovered {pk.cached ? '(cached)' : '(live)'}{pk.fetchedAt ? ` · ${new Date(pk.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</div>
                  {pk.top.length > 0 && <div className="pick-info-top">{pk.top.map((t) => <span key={t.task}><em>{TASK_LABEL[t.task] || t.task}</em> <code>{t.model}</code></span>)}</div>}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="prov-settings">
        <Toggle checked={paid} disabled={settingsBusy} onChange={togglePaid}
          label="Allow paid models"
          hint="Off by default: paid models are hidden and rejected, so a run can never spend money by accident. Free models are always preferred." />
      </div>
    </Modal>
  );
}
