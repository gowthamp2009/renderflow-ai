// Six real style cards for the Studio: poster previews, engine badges and honest notes when switching styles.
import type { CSSProperties } from 'react';
import type { StyleInfo } from '../lib/types';
import { Icon } from '../components/Icon';

export default function StylePicker({ styles, value, onChange, disabled }: {
  styles: StyleInfo[]; value: string; onChange: (id: string) => void; disabled: boolean;
}) {
  const current = styles.find((s) => s.id === value);
  return (
    <section className="card style-pick-card" aria-label="Style selection">
      <div className="card-head">
        <div className="card-title"><span className="step-badge">2</span><h3>Choose a style</h3>
          <span className="muted small">Six original engines · typography &amp; cuts stay original</span>
        </div>
      </div>
      <div className="style-pick-grid" role="radiogroup" aria-label="Video style">
        {styles.map((s) => {
          const on = s.id === value;
          return (
            <button key={s.id} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(s.id)}
              className={`style-pick${on ? ' is-on' : ''}`} title={`${s.name} — ${s.tagline}`}
              style={{ '--accent': s.accent, '--accent2': s.accent2 } as CSSProperties}>
              <span className="sp-thumb" style={{ background: `linear-gradient(155deg, ${s.palette[0]}, ${s.palette[2] || s.accent} 62%, ${s.palette[5] || s.accent2})` }}>
                {s.preview?.poster && <img src={s.preview.poster} alt="" loading="lazy" />}
                <span className={`sp-engine engine-${s.engine}`}>{s.engine === '3d' ? '3D' : '2D'}</span>
                {on && <span className="sp-check"><Icon name="check" size={12} strokeWidth={2.8} /></span>}
              </span>
              <span className="sp-name">{s.name}</span>
              <span className="sp-tag">{s.tagline}</span>
            </button>
          );
        })}
      </div>
      {current && (
        <div className="style-dna-read">
          <div className="dna-item"><span>Typography</span><strong>{current.typography}</strong></div>
          <div className="dna-item"><span>Transitions</span><strong>Style-native beat cuts (engine default)</strong></div>
          <div className="dna-item"><span>Native format</span><strong>9:16 vertical · {current.fps} fps engine</strong></div>
          <div className="dna-item"><span>Recommended for</span><strong>{current.useCases.join(' · ')}</strong></div>
        </div>
      )}
    </section>
  );
}
