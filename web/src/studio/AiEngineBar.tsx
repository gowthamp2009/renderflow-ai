// AI engine bar: pick Auto, a connected provider + discovered model, or the deterministic local planner.
import type { ModelsResponse, ProvidersResponse } from '../lib/types';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/ui';
import { timeAgo } from '../lib/format';

export default function AiEngineBar({ providers, engineProvider, engineModel, onProvider, onModel, modelData, modelLoading, onRefreshModels, onOpenProviders, disabled, routingKey }: {
  providers: ProvidersResponse | null;
  engineProvider: string; engineModel: string;
  onProvider: (p: string) => void; onModel: (m: string) => void;
  modelData: ModelsResponse | null; modelLoading: boolean;
  onRefreshModels: () => void; onOpenProviders: () => void;
  disabled?: boolean;
  routingKey?: string;
}) {
  const configured = (providers?.providers || []).filter((p) => p.configured);
  const local = engineProvider === 'local';
  const auto = engineProvider === 'auto';
  const routing = providers?.routing || {};
  const rec = routing[engineProvider === 'auto' || local ? 'analyze' : 'analyze'];
  const models = modelData?.models || [];
  const recIds = new Set(Object.values(modelData?.recommendations || {}).flat().map((m) => m.id));

  const autoSummary = auto ? (['analyze', 'storyboard', 'codegen', 'repair'] as const).map((t) => {
    const r = routing[t];
    if (!r || r.engine === 'local' || !r.model) return null;
    return `${t === 'codegen' ? 'code / repair' : t}: ${r.model}`;
  }).filter(Boolean) : [];

  return (
    <section className="engine-bar" aria-label="AI engine">
      <div className="engine-bar-main">
        <span className="engine-ico"><Icon name="spark" size={17} /></span>
        <div className="engine-pick">
          <label className="engine-field">
            <span>AI engine</span>
            <select className="select" value={engineProvider} disabled={disabled} onChange={(e) => { onProvider(e.target.value); onModel('auto'); }} aria-label="AI provider">
              <option value="auto">Auto — best connected{routingKey ? ` (${routingKey})` : ''}</option>
              {configured.map((p) => <option key={p.id} value={p.id}>{p.displayName || p.name}{p.paid ? ' · paid' : ''}</option>)}
              <option value="local">Local planner — no AI, no network</option>
            </select>
          </label>
          {!auto && !local && (
            <label className="engine-field engine-model">
              <span>Model</span>
              <select className="select" value={engineModel} disabled={disabled || modelLoading} onChange={(e) => onModel(e.target.value)} aria-label="AI model">
                <option value="auto">Auto — recommended for each task</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{recIds.has(m.id) ? '★ ' : ''}{m.id}{m.free ? ' · free' : m.paid ? ' · paid' : ''}</option>
                ))}
                {models.length === 0 && <option value="auto" disabled>No models discovered yet</option>}
              </select>
            </label>
          )}
        </div>
        <div className="engine-bar-actions">
          {!auto && !local && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={onRefreshModels} disabled={disabled || modelLoading} title="Refresh the model list for this provider">
              {modelLoading ? <Spinner size={13} /> : <Icon name="refresh" size={14} />} Models
            </button>
          )}
          <button type="button" className="btn btn-sm btn-ghost" onClick={onOpenProviders} title="Manage AI providers and credentials">
            <Icon name="key" size={14} /> Providers <span className={`engine-count${configured.length ? ' on' : ''}`}>{configured.length}</span>
          </button>
        </div>
      </div>
      <div className="engine-bar-sub">
        {local ? (
          <span><Icon name="robot" size={13} /> Local planner selected: analysis, storyboard and code generation are deterministic — no network, no AI calls.</span>
        ) : auto ? (
          configured.length === 0 ? (
            <span><Icon name="robot" size={13} /> No AI provider connected — Auto uses the deterministic local planner. <button type="button" className="link-btn" onClick={onOpenProviders}>Connect a provider</button> for AI analysis and storyboards.</span>
          ) : autoSummary.length > 0 ? (
            <span><Icon name="spark" size={13} /> Live routing: {autoSummary.join(' · ')}</span>
          ) : (
            <span><Icon name="globe" size={13} /> Auto picks the best free model per task from live model discovery{routing.analyze?.provider ? ` (${routing.analyze.provider})` : ''}.</span>
          )
        ) : modelLoading ? (
          <span><Spinner size={12} /> Discovering models for {engineProvider}…</span>
        ) : modelData?.error && models.length === 0 ? (
          <span><Icon name="alert" size={13} /> Model discovery failed for {engineProvider}: {modelData.error} <button type="button" className="link-btn" onClick={onRefreshModels}>Try again</button> or pick Auto.</span>
        ) : modelData && models.length > 0 ? (
          <>
            <span><Icon name="globe" size={13} /> {models.length} models {modelData.stale ? '(cached · live check failed)' : modelData.cached ? '(cached)' : '(live)'} {modelData.fetchedAt ? timeAgo(modelData.fetchedAt) : ''} · auto-selection uses the highest-scored free model for each task.</span>
            {modelData.stale && modelData.error && <span className="engine-err"> · live check: {modelData.error}</span>}
          </>
        ) : (
          <span><Icon name="alert" size={13} /> No models discovered for {engineProvider} yet. <button type="button" className="link-btn" onClick={onRefreshModels}>Try discovery</button> or pick Auto.</span>
        )}
        {!auto && !local && rec?.error && <span className="engine-err"> · routing note: {rec.error}</span>}
      </div>
    </section>
  );
}
