// Live job panel: real stage progress, ETA, cancel/retry and the SSE log stream.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { JobInfo, JobLog, StageState } from '../lib/types';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/ui';
import { fmtSecs, timeAgo } from '../lib/format';

const KIND_LABEL: Record<string, string> = { generate: 'Generate', rerender: 'Re-render', regenerate: 'Regenerate' };
const STATUS_LABEL: Record<string, string> = { queued: 'Queued', running: 'Rendering', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };

function StageIcon({ status }: { status: string }) {
  if (status === 'running') return <Spinner size={13} />;
  if (status === 'done') return <span className="st-ico st-done"><Icon name="check" size={11} strokeWidth={2.6} /></span>;
  if (status === 'skipped') return <span className="st-ico st-skip" title="Reused from checkpoint">↷</span>;
  if (status === 'failed') return <span className="st-ico st-fail"><Icon name="x" size={11} strokeWidth={2.6} /></span>;
  return <span className="st-ico st-pending" />;
}

export default function JobPanel({ job, logs, connected, onCancel, onRetry, onAttachResult }: {
  job: JobInfo | null;
  logs: JobLog[];
  connected: boolean;
  onCancel: () => void;
  onRetry: () => void;
  onAttachResult?: () => void;
}) {
  const active = !!job && (job.status === 'queued' || job.status === 'running');
  const logRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [showAllStages, setShowAllStages] = useState(false);

  // Auto-scroll the log viewer to the newest line unless the user scrolled up to read history.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el && autoScroll) el.scrollTop = el.scrollHeight;
  }, [logs, autoScroll, job?.id]);

  useEffect(() => { setAutoScroll(true); }, [job?.id]);

  const onLogScroll = () => {
    const el = logRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
    if (nearBottom !== autoScroll) setAutoScroll(nearBottom);
  };

  const stages = job?.stages || [];
  const runningStage = stages.find((s) => s.status === 'running');
  const startedAt = stages.find((s) => s.startedAt)?.startedAt || job?.createdAt;
  const elapsed = active && startedAt ? Math.max(0, Math.round((Date.now() - Date.parse(startedAt)) / 1000)) : null;

  return (
    <section className="card job-card" aria-label="Render job">
      <div className="card-head">
        <div className="card-title"><span className="step-badge">5</span><h3>Render</h3>
          {job && <span className={`badge status-${job.status}`}><i className={`live-dot${active ? ' on' : ''}${job.status === 'running' ? ' pulse' : ''}`} /> {STATUS_LABEL[job.status] || job.status}</span>}
        </div>
        {job && (
          <div className="card-head-actions">
            {active && (
              <button type="button" className="btn btn-sm btn-danger-ghost" onClick={onCancel} disabled={!!job.cancelRequested}>
                {job.cancelRequested ? <><Spinner size={13} /> Cancelling…</> : <><Icon name="stop" size={13} /> Cancel</>}
              </button>
            )}
            {(job.status === 'failed' || job.status === 'cancelled') && (
              <button type="button" className="btn btn-sm btn-primary" onClick={onRetry} title="Start a new job that resumes from the last finished checkpoint stage"><Icon name="refresh" size={14} /> Retry</button>
            )}
          </div>
        )}
      </div>

      {!job && (
        <div className="empty-state compact">
          <div className="empty-ico"><Icon name="film" size={22} /></div>
          <h4>Nothing rendered yet</h4>
          <p>Generate a video to watch the real pipeline here: every stage, live logs, ETA, cancellation and checkpoint resume.</p>
        </div>
      )}

      {job && (
        <>
          <div className="job-sub">
            <code>{job.id}</code>
            <span>{KIND_LABEL[job.kind] || job.kind}{job.options?.resume ? ' · resume' : ''}</span>
            {job.finishedAt && <span title={new Date(job.finishedAt).toLocaleString()}>finished {timeAgo(job.finishedAt)}</span>}
            {active && !connected && <span className="muted"><Spinner size={11} /> connecting…</span>}
          </div>

          <div className="job-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress)} aria-label="Render progress">
            <div className={`job-progress-fill${active ? ' is-active' : ''}${job.status === 'failed' ? ' is-failed' : ''}`} style={{ width: `${Math.max(job.status === 'done' ? 100 : 0, Math.min(100, job.progress))}%` }} />
          </div>
          <div className="job-progress-meta">
            <span className="job-pct">{Math.round(job.status === 'done' ? 100 : job.progress)}%</span>
            {runningStage && <span className="job-stage-now">Stage {Math.max(0, stages.findIndex((s) => s.id === runningStage.id)) + 1}/{stages.length} · {runningStage.label}</span>}
            {job.status === 'done' && <span>All stages finished{job.result?.renderSeconds ? ` · render ${job.result.renderSeconds} s` : ''}</span>}
            {job.status === 'failed' && <span>Stopped at {job.stage}</span>}
            {job.status === 'cancelled' && <span>Stopped — finished stages are checkpointed</span>}
            <span className="job-eta">
              {active && job.etaSec !== null && job.etaSec !== undefined && <span title="Estimated from progress so far">ETA ≈ {fmtSecs(job.etaSec)}</span>}
              {active && elapsed !== null && <span> · elapsed {fmtSecs(elapsed)}</span>}
            </span>
          </div>

          {job.error && (
            <div className={`inline-error${job.status === 'cancelled' ? ' warn' : ''}`} role="alert">
              <Icon name={job.status === 'cancelled' ? 'clock' : 'alert'} size={15} />
              <div>
                <strong>{job.status === 'cancelled' ? 'Job cancelled' : 'Job failed'}</strong>
                <span>{job.error}</span>
                {(job.status === 'failed' || job.status === 'cancelled') && <span className="muted">Retry resumes from the last finished stage without redoing completed work.</span>}
              </div>
            </div>
          )}

          <div className={`stage-list${showAllStages ? '' : ' is-compact'}`}>
            {stages.map((s, idx) => {
              if (!showAllStages && idx > lastVisibleIndex(stages)) return null;
              return (
                <div key={s.id} className={`stage-row is-${s.status}`}>
                  <StageIcon status={s.status} />
                  <div className="stage-main">
                    <div className="stage-top"><span className="stage-label">{s.label}</span>
                      {s.status === 'running' && s.progress > 0 && <span className="stage-pct">{Math.round(s.progress * 100)}%</span>}
                      {s.status === 'skipped' && <span className="stage-tag">reused</span>}
                    </div>
                    {(s.detail || (s.status === 'running' && s.progress > 0)) && (
                      <div className="stage-detail">
                        {s.detail}
                      </div>
                    )}
                    {s.status === 'running' && <div className="stage-bar"><span style={{ width: `${Math.max(4, Math.round(s.progress * 100))}%` }} /></div>}
                  </div>
                </div>
              );
            })}
          </div>
          {stages.length > 4 && (
            <button type="button" className="link-btn stage-toggle" onClick={() => setShowAllStages((v) => !v)}>
              {showAllStages ? 'Show fewer stages' : `Show all ${stages.length} stages`}
            </button>
          )}

          {job.status === 'done' && job.result?.warnings && job.result.warnings.length > 0 && (
            <div className="notice notice-warn">
              <Icon name="alert" size={15} />
              <ul className="notice-list">{job.result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </div>
          )}
          {job.status === 'done' && onAttachResult && (
            <button type="button" className="link-btn" onClick={onAttachResult}><Icon name="play" size={13} /> Show this render in the Export panel</button>
          )}

          <div className="log-head">
            <span><Icon name="text" size={13} /> Live log <em>{logs.length} lines</em></span>
            {!autoScroll && <button type="button" className="link-btn" onClick={() => { setAutoScroll(true); const el = logRef.current; if (el) el.scrollTop = el.scrollHeight; }}>Jump to latest ↓</button>}
          </div>
          <div className="log-view" ref={logRef} onScroll={onLogScroll} tabIndex={0} aria-label="Job log output">
            {logs.length === 0 ? <div className="log-empty">Waiting for log output…</div> : logs.map((l, i) => (
              <div key={l.id ?? i} className={`log-line log-${l.level || 'info'}`}>
                {l.ts && <span className="log-ts">{new Date(l.ts).toLocaleTimeString([], { hour12: false })}</span>}
                <span className="log-msg">{l.line}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function lastVisibleIndex(stages: StageState[]): number {
  for (let i = stages.length - 1; i >= 0; i--) {
    const st = stages[i].status;
    if (st === 'running' || st === 'failed' || st === 'done' || st === 'skipped') return Math.min(stages.length - 1, i + 1);
  }
  return Math.min(stages.length - 1, 2);
}
