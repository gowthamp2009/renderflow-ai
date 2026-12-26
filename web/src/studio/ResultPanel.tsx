// Export panel: plays the selected verified render, lists the real verification checks and offers downloads.
import type { RenderInfo } from '../lib/types';
import { Icon } from '../components/Icon';
import { fmtBytes, fmtDate, timeAgo } from '../lib/format';

export default function ResultPanel({ render, renders, onSelect, onDelete, deletingId, zipUrl, onExportZip, exporting, projectId }: {
  render: RenderInfo | null;
  renders: RenderInfo[];
  onSelect: (r: RenderInfo) => void;
  onDelete: (r: RenderInfo) => void;
  deletingId?: string | null;
  zipUrl: string;
  onExportZip: () => void;
  exporting?: boolean;
  projectId: string | null;
}) {
  return (
    <section className="card result-card" aria-label="Export and verification">
      <div className="card-head">
        <div className="card-title"><span className="step-badge">6</span><h3>Export</h3>
          {render && (render.verified
            ? <span className="badge badge-good"><Icon name="shield" size={12} /> Verified</span>
            : <span className="badge badge-bad"><Icon name="alert" size={12} /> Unverified</span>)}
        </div>
        {render && <span className="muted small">{timeAgo(render.createdAt)}</span>}
      </div>

      {!render && (
        <div className="empty-state compact">
          <div className="empty-ico"><Icon name="download" size={22} /></div>
          <h4>No export yet</h4>
          <p>When a render passes verification, the playable MP4, its poster and the full check report appear here — and stay in History.</p>
        </div>
      )}

      {render && (
        <>
          <div className="result-player">
            <video key={render.id} className="result-video" style={{ aspectRatio: `${render.width} / ${render.height}` }}
              src={render.videoUrl} poster={render.posterUrl || undefined} controls playsInline preload="metadata"
              aria-label="Rendered video" />
          </div>
          <div className="result-meta">
            <span><strong>{render.width}×{render.height}</strong></span>
            <span>{render.fps} fps</span>
            <span>{render.duration.toFixed(2)} s</span>
            <span>{fmtBytes(render.size)}</span>
          </div>
          <div className="result-id"><code>{render.id}</code><span title={fmtDate(render.createdAt)}>{fmtDate(render.createdAt)}</span></div>

          <div className="result-actions">
            <a className="btn btn-sm btn-primary" href={render.videoUrl} download={`renderflow-${render.id}.mp4`}><Icon name="download" size={15} /> Download MP4</a>
            {render.posterUrl && <a className="btn btn-sm btn-ghost" href={render.posterUrl} download={`renderflow-${render.id}.jpg`}><Icon name="image" size={15} /> Poster</a>}
            {projectId && (
              <a className="btn btn-sm btn-ghost" href={zipUrl} onClick={onExportZip} title="ZIP of the runnable style project: source, generated shots.js, data and the exported film">
                {exporting ? <span className="spinner" style={{ width: 13, height: 13 }} /> : <Icon name="folder" size={15} />} Source ZIP
              </a>
            )}
          </div>

          {render.verifyReport && (
            <details className="verify-details" open={!render.verifyReport.ok}>
              <summary>
                <span className={`verify-sum${render.verifyReport.ok ? ' ok' : ' bad'}`}>
                  <Icon name={render.verifyReport.ok ? 'shield' : 'alert'} size={15} />
                  Quality verification · {render.verifyReport.checks.filter((c) => c.ok).length}/{render.verifyReport.checks.length} checks {render.verifyReport.ok ? 'passed' : '— failed'}
                </span>
                <Icon name="chevron" size={14} />
              </summary>
              <ul className="verify-list">
                {render.verifyReport.checks.map((c) => (
                  <li key={c.name} className={c.ok ? 'ok' : 'bad'}>
                    <span className="v-ico"><Icon name={c.ok ? 'check' : 'x'} size={12} strokeWidth={2.6} /></span>
                    <div><strong>{c.ok ? 'PASS' : 'FAIL'} {c.name}</strong><span>{c.detail}</span></div>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {renders.length > 1 && (
            <div className="render-versions">
              <h4>Render versions <span className="muted">· {renders.length}</span></h4>
              <div className="rv-list">
                {renders.map((r) => (
                  <div key={r.id} className={`rv-item${r.id === render.id ? ' is-active' : ''}`}>
                    <button type="button" className="rv-pick" onClick={() => onSelect(r)} title={`${r.width}×${r.height} · ${fmtBytes(r.size)} · ${fmtDate(r.createdAt)}`}>
                      <span className={`rv-dot${r.verified ? ' ok' : ' bad'}`} />
                      <span className="rv-name"><code>{r.id}</code></span>
                      <span className="rv-meta">{r.width}×{r.height} · {r.duration.toFixed(1)} s</span>
                    </button>
                    <button type="button" className="icon-btn icon-btn-sm" onClick={() => onDelete(r)} disabled={deletingId === r.id} aria-label={`Delete render ${r.id}`} title="Delete this render version (removes its MP4, poster and thumbnails)">
                      {deletingId === r.id ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Icon name="trash" size={14} />}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {renders.length === 1 && (
            <button type="button" className="link-btn rv-delete-single" onClick={() => onDelete(render)} disabled={deletingId === render.id} title="Delete this render version">
              <Icon name="trash" size={12} /> Delete this version
            </button>
          )}
        </>
      )}
    </section>
  );
}
