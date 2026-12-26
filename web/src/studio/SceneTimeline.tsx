// Scene timeline: real per-shot durations parsed from the engine's validated shot list, real thumbnails cut from the
// exported film, and style-native cut markers. Clicking a shot opens a preview of the rendered video at that moment.
import { useState } from 'react';
import type { RenderInfo, Scene, ShotTiming, StyleInfo } from '../lib/types';
import { Icon } from '../components/Icon';
import { Modal } from '../components/ui';
import { fmtSecs } from '../lib/format';

export default function SceneTimeline({ scenes, shots, render, style }: {
  scenes: Scene[]; shots: ShotTiming[]; render: RenderInfo | null; style: StyleInfo;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const timed = shots.length > 0 && shots.length === scenes.length;
  const total = timed ? shots[shots.length - 1].end : 0;
  const activeShot = open !== null && timed ? shots[open] : null;
  const activeScene = open !== null ? scenes[open] : null;
  const canPreview = !!render && timed;

  if (!scenes.length) return null;

  return (
    <div className="timeline-wrap">
      <div className="timeline-head">
        <div>
          <strong>Scene timeline</strong>{' '}
          {timed ? (
            <span className="muted small">{scenes.length} shots · {fmtSecs(total)} total · timings from the engine’s validated shot list</span>
          ) : (
            <span className="muted small">Timings appear here after the first validated build.</span>
          )}
        </div>
        <span className="chip" title="Each style uses the engine's own beat-synced cuts between shots; RenderFlow does not replace them.">
          <Icon name="film" size={12} /> Style-native cuts
        </span>
      </div>

      {timed ? (
        <div className="timeline-scroll" role="list" aria-label="Scene timeline">
          {scenes.map((sc, i) => {
            const sh = shots[i];
            const thumb = render ? `/media/exports/thumbs/${render.id}/${i}.jpg` : null;
            return (
              <div className="timeline-item" role="listitem" key={i}>
                {i > 0 && <span className="timeline-cut" title="Style-native beat cut (engine default)"><i /></span>}
                <button type="button" className={`tl-card${canPreview ? ' is-playable' : ''}`} disabled={!canPreview}
                  onClick={() => canPreview && setOpen(i)}
                  title={canPreview ? 'Preview this shot in the rendered film' : 'Render a video to preview shots'}>
                  <div className="tl-thumb" style={{ background: `linear-gradient(160deg, ${style.palette[i % style.palette.length]}, ${style.palette[(i + 3) % style.palette.length]})` }}>
                    {thumb && <img src={thumb} alt="" loading="lazy" onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }} />}
                    <span className="tl-index">{String(i + 1).padStart(2, '0')}</span>
                    {canPreview && <span className="tl-play"><Icon name="play" size={13} /></span>}
                  </div>
                  <div className="tl-info">
                    <span className="tl-dur">{sh.duration.toFixed(2)} s</span>
                    <span className="tl-time">{sh.start.toFixed(2)} → {sh.end.toFixed(2)}</span>
                    <span className="tl-arch">{sc.archetype}</span>
                    {sc.pill && <span className="tl-pill">{sc.pill}</span>}
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="timeline-empty">
          <Icon name="clock" size={15} /> {scenes.length} planned shots · open the Studio’s Generate to validate the scene code and record real durations.
        </div>
      )}

      <Modal open={open !== null} onClose={() => setOpen(null)} title={
        <span>Shot {open !== null ? open + 1 : ''} · <span className="muted">{activeScene?.archetype} · {activeShot ? `${activeShot.start.toFixed(2)}–${activeShot.end.toFixed(2)} s` : ''}</span></span>
      }>
        {render && activeShot && open !== null && (
          <div className="shot-preview">
            <video key={`${render.id}-${open}`} className="shot-video" src={render.videoUrl} poster={render.posterUrl || undefined} controls autoPlay muted playsInline
              onLoadedMetadata={(e) => { try { e.currentTarget.currentTime = Math.max(0, activeShot.start + 0.02); } catch { /* ignore */ } }} />
            <div className="shot-preview-info">
              <div className="chips"><span className="chip">Shot {open + 1}/{scenes.length}</span>{activeScene?.archetype && <span className="chip">{activeScene.archetype}</span>}<span className="chip">cut in · {activeShot.start.toFixed(2)} s</span><span className="chip">cut out · {activeShot.end.toFixed(2)} s</span></div>
              {activeScene?.text && <blockquote className="quote">{activeScene.text}</blockquote>}
              <dl className="dna-list">
                {activeScene?.pill && <div><dt>Top label</dt><dd>{activeScene.pill}</dd></div>}
                {activeScene?.label && <div><dt>Label</dt><dd>{activeScene.label}</dd></div>}
                {activeScene?.keyword && <div><dt>Beat keyword</dt><dd>{activeScene.keyword}</dd></div>}
                {activeScene?.note && <div><dt>Direction</dt><dd>{activeScene.note}</dd></div>}
              </dl>
              <p className="muted small">Preview plays the verified export (<code>{render.id}</code>) from this shot’s start time.</p>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
