// Fullscreen style preview: plays the real rendered example clip with the style's details and CTA.
import type { StyleInfo } from '../lib/types';
import { Modal } from './ui';
import { Icon } from './Icon';
import { navigate } from '../lib/router';

export default function FullscreenPreview({ style, onClose }: { style: StyleInfo | null; onClose: () => void }) {
  if (!style) return null;
  const video = style.preview?.video || null;
  const poster = style.preview?.poster || null;
  return (
    <Modal open={!!style} onClose={onClose} wide title={<span className="preview-title"><span className="dot" style={{ background: style.accent }} /> {style.name} <span className="muted">— fullscreen preview</span></span>}>
      <div className="preview-grid">
        <div className="preview-player">
          {video ? (
            <video key={style.id} src={video} poster={poster || undefined} controls autoPlay playsInline loop muted={false} aria-label={`${style.name} preview video`} />
          ) : (
            <div className="style-fallback" style={{ background: `linear-gradient(160deg, ${style.palette[0]} 0%, ${style.palette[2] || style.accent} 60%, ${style.palette[5] || style.accent2} 100%)` }}>
              <span>{style.name}</span>
              <small>Preview clip not rendered yet. Run <code>npm run assets</code> to render the six example clips, or open the Studio to generate a full film with this style.</small>
            </div>
          )}
          <div className="preview-caption">Real engine example clip rendered with the original {style.name} style{style.preview?.note ? ` · ${String(style.preview.note)}` : ''}.</div>
        </div>
        <aside className="preview-info">
          <p className="style-tag">{style.tagline}</p>
          <p className="style-desc">{style.longDescription}</p>
          <h4>Recommended for</h4>
          <div className="chips">{style.useCases.map((u) => <span className="chip" key={u}>{u}</span>)}</div>
          <h4>Style DNA <span className="muted">· fixed by the original engine</span></h4>
          <dl className="dna-list">
            <div><dt>Engine</dt><dd>{style.engine === '3d' ? 'Three.js 3D (headless Chrome + WebGL)' : '2D canvas'}</dd></div>
            <div><dt>Captions</dt><dd>{style.captionStyle}</dd></div>
            <div><dt>Typography</dt><dd>{style.typography}</dd></div>
            <div><dt>Typical length</dt><dd>{style.durationHint[0]}–{style.durationHint[1]} s · vertical 9:16 native</dd></div>
            <div><dt>Default voice</dt><dd>{style.voice} (Kokoro local TTS)</dd></div>
          </dl>
          <div className="dna-dots" aria-label="Style palette">{style.palette.map((c) => <i key={c} style={{ background: c }} title={c} />)}</div>
          <button type="button" className="btn btn-primary btn-block" onClick={() => { onClose(); navigate(`/studio?style=${style.id}`); }}>
            <Icon name="wand" size={17} /> Use {style.name} in the Studio
          </button>
        </aside>
      </div>
    </Modal>
  );
}
