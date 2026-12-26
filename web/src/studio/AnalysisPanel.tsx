// Script analysis panel: AI or deterministic local breakdown of the narration (topic, hook, facts, keywords, beats).
import type { Analysis, AnalysisMeta } from '../lib/types';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/ui';
import { timeAgo } from '../lib/format';

export default function AnalysisPanel({ analysis, meta, analyzing, onAnalyze, canAnalyze, locked, warnings }: {
  analysis: Analysis | null; meta: AnalysisMeta | null;
  analyzing: boolean; onAnalyze: () => void; canAnalyze: boolean; locked: boolean;
  warnings: string[];
}) {
  return (
    <section className="card analysis-card" aria-label="Script analysis">
      <div className="card-head">
        <div className="card-title">
          <span className="step-badge step-ai"><Icon name="zap" size={12} /></span>
          <h3>Script analysis</h3>
          {meta && (meta.ai
            ? <span className="badge badge-good" title={`${meta.provider || ''} / ${meta.model || ''}${meta.latencyMs ? ` · ${(meta.latencyMs / 1000).toFixed(1)} s` : ''}`}>AI · {meta.model || meta.engine}</span>
            : <span className="badge badge-neutral" title={meta.error || 'Deterministic local analyst'}>Local analysis · no AI</span>
          )}
        </div>
        <div className="card-head-actions">
          {meta?.at && <span className="muted small" title={new Date(meta.at).toLocaleString()}>{timeAgo(meta.at)}</span>}
          <button type="button" className="btn btn-sm btn-ghost" onClick={onAnalyze} disabled={locked || !canAnalyze || analyzing} title="Identify the topic, hook, tone, key facts and beats in your script">
            {analyzing ? <Spinner size={14} /> : <Icon name="zap" size={14} />} {analysis ? 'Re-analyse' : 'Analyse script'}
          </button>
        </div>
      </div>

      {warnings.length > 0 && (
        <ul className="notice notice-warn notice-list-only">{warnings.map((w, i) => <li key={i}><Icon name="alert" size={14} /> {w}</li>)}</ul>
      )}

      {!analysis && !analyzing && (
        <div className="empty-state compact">
          <div className="empty-ico"><Icon name="zap" size={22} /></div>
          <h4>Understand the script first</h4>
          <p>Analysis pulls out the topic, hook, tone, key facts, keywords, the questions your script answers and the story beats. The AI storyboard planner uses it — and you can read it before spending a render.</p>
        </div>
      )}

      {analyzing && !analysis && (
        <div className="analysis-wait"><Spinner size={18} /><div><strong>Analysing your script…</strong><span>Asking the selected AI engine for topic, hook, facts and beats. If it is unreachable, a deterministic local analysis is used and labelled honestly.</span></div></div>
      )}

      {analysis && (
        <div className={`analysis-body${analyzing ? ' is-busy' : ''}`}>
          <div className="an-grid">
            <div className="an-cell">
              <span className="an-label">Topic</span>
              <strong>{analysis.topic}</strong>
            </div>
            <div className="an-cell">
              <span className="an-label">Tone</span>
              <span className="chips"><span className="chip chip-accent">{analysis.tone || 'neutral'}</span></span>
            </div>
            {typeof analysis.estimatedDurationSec === 'number' && (
              <div className="an-cell">
                <span className="an-label">Est. narration</span>
                <strong>{Math.round(analysis.estimatedDurationSec)} s</strong>
              </div>
            )}
            {analysis.styleFit && (
              <div className="an-cell">
                <span className="an-label">Style fit</span>
                <span>{analysis.styleFit}</span>
              </div>
            )}
          </div>
          {analysis.hook && (
            <div className="an-hook"><span className="an-label">Hook</span><blockquote>“{analysis.hook}”</blockquote></div>
          )}
          {analysis.summary && <p className="an-summary">{analysis.summary}</p>}
          <div className="an-cols">
            {analysis.keyFacts?.length > 0 && (
              <div className="an-block">
                <h4><Icon name="check" size={13} /> Key facts <span className="muted">· only from your script</span></h4>
                <ul className="an-facts">{analysis.keyFacts.map((f, i) => <li key={i}>{f}</li>)}</ul>
              </div>
            )}
            <div className="an-stack">
              {analysis.keywords?.length > 0 && (
                <div className="an-block">
                  <h4>Keywords</h4>
                  <div className="chips">{analysis.keywords.map((k, i) => <span className="chip" key={i}>{k}</span>)}</div>
                </div>
              )}
              {analysis.questions?.length > 0 && (
                <div className="an-block">
                  <h4>Questions answered</h4>
                  <div className="chips">{analysis.questions.map((k, i) => <span className="chip chip-info" key={i}>{k}</span>)}</div>
                </div>
              )}
              {(analysis.beats || []).length > 0 && (
                <div className="an-block">
                  <h4>Story beats</h4>
                  <ol className="an-beats">{(analysis.beats || []).map((k, i) => <li key={i}>{k}</li>)}</ol>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
