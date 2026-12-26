// Local history: every saved project with playback thumbnail, reopen, duplicate, source export, delete.
import type { ProjectSummary, StyleInfo } from '../lib/types';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/ui';
import { timeAgo } from '../lib/format';

const STATUS_TONE: Record<string, string> = { ready: 'good', rendering: 'info', failed: 'bad', cancelled: 'warn', draft: 'neutral' };

export default function HistoryPanel({ projects, styles, currentId, loading, busyId, onRefresh, onOpen, onDuplicate, onDelete, onNew }: {
  projects: ProjectSummary[];
  styles: StyleInfo[];
  currentId: string | null;
  loading: boolean;
  busyId: string | null;
  onRefresh: () => void;
  onOpen: (p: ProjectSummary) => void;
  onDuplicate: (p: ProjectSummary) => void;
  onDelete: (p: ProjectSummary) => void;
  onNew: () => void;
}) {
  const styleName = (id: string) => styles.find((s) => s.id === id)?.name || id;
  return (
    <section className="card history-card" aria-label="Project history">
      <div className="card-head">
        <div className="card-title"><h3>History</h3><span className="muted small">{projects.length} project{projects.length === 1 ? '' : 's'} on this machine</span></div>
        <div className="card-head-actions">
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRefresh} disabled={loading} title="Reload the project list"><Icon name="refresh" size={14} /> Refresh</button>
          <button type="button" className="btn btn-sm btn-accent" onClick={onNew}><Icon name="plus" size={14} /> New</button>
        </div>
      </div>

      {loading && projects.length === 0 && <div className="hist-empty"><Spinner size={16} /> Loading history…</div>}
      {!loading && projects.length === 0 && (
        <div className="empty-state compact">
          <div className="empty-ico"><Icon name="folder" size={22} /></div>
          <h4>No saved projects yet</h4>
          <p>Analyse, plan or generate once and your project is saved here for playback, reopening and export.</p>
        </div>
      )}

      <div className="hist-list">
        {projects.map((p) => (
          <article key={p.id} className={`hist-item${p.id === currentId ? ' is-current' : ''}`}>
            <button type="button" className="hist-thumb" onClick={() => onOpen(p)} aria-label={`Open ${p.name}`}
              style={!p.posterUrl ? { background: 'linear-gradient(150deg, #2a2f3d, #161a23)' } : undefined}>
              {p.posterUrl ? <img src={p.posterUrl} alt="" loading="lazy" /> : <Icon name="film" size={20} />}
              {p.posterUrl && <span className="hist-play"><Icon name="play" size={14} /></span>}
            </button>
            <div className="hist-main">
              <button type="button" className="hist-name" onClick={() => onOpen(p)} title={p.name}>{p.name}</button>
              <div className="hist-meta">
                <span>{styleName(p.style)}</span>
                <span>{p.aspect} · {p.resolution}</span>
                {p.lineCount > 0 && <span>{p.lineCount} lines</span>}
                <span>{p.renderCount} render{p.renderCount === 1 ? '' : 's'}</span>
              </div>
              <div className="hist-meta2">
                <span className={`badge badge-${STATUS_TONE[p.status] || 'neutral'}`}>{p.status}</span>
                {p.duration ? <span>{p.duration.toFixed(1)} s</span> : null}
                <span title={new Date(p.updatedAt).toLocaleString()}>{timeAgo(p.updatedAt)}</span>
                {p.id === currentId && <span className="badge badge-accent">open</span>}
              </div>
            </div>
            <div className="hist-actions">
              <button type="button" className="icon-btn icon-btn-sm" onClick={() => onDuplicate(p)} disabled={busyId === p.id + ':dup'} title="Duplicate project (script, style, config and storyboard)" aria-label={`Duplicate ${p.name}`}>
                {busyId === p.id + ':dup' ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Icon name="copy" size={15} />}
              </button>
              <a className="icon-btn icon-btn-sm" href={`/api/projects/${p.id}/export.zip`} title="Export runnable source bundle (ZIP)" aria-label={`Export source of ${p.name}`}>
                <Icon name="download" size={15} />
              </a>
              <button type="button" className="icon-btn icon-btn-sm danger" onClick={() => onDelete(p)} disabled={busyId === p.id + ':del'} title="Delete project and its files" aria-label={`Delete ${p.name}`}>
                {busyId === p.id + ':del' ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Icon name="trash" size={15} />}
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
