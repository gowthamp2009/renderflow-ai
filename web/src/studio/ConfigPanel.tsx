// Render configuration: aspect, resolution, fps, quality, audio, subtitles and read-only style DNA.
import { useMemo } from 'react';
import type { Aspect, Config, ConfigSchema, Resolution, StyleInfo } from '../lib/types';
import { Icon } from '../components/Icon';
import { Segmented, Toggle } from '../components/ui';
import { defaultConfig } from '../lib/format';

const FPS_LABEL: Record<number, string> = { 24: '24 fps', 30: '30 fps' };

export function targetDims(aspect: string, resolution: string): { w: number; h: number } {
  // 720p / 1080p name the short side: 9:16 → 720×1280 / 1080×1920, 16:9 → 1280×720 / 1920×1080, 1:1 → 720×720 / 1080×1080.
  const side = resolution === '1080p' ? 1080 : 720;
  if (aspect === '16:9') return { w: Math.round(side * 16 / 9), h: side };
  if (aspect === '1:1') return { w: side, h: side };
  return { w: side, h: Math.round(side * 16 / 9) };
}

export default function ConfigPanel({ config, schema, style, onChange, locked, onReset }: {
  config: Config; schema: ConfigSchema | null; style: StyleInfo | null;
  onChange: (patch: Partial<Config>) => void;
  locked: boolean;
  onReset: () => void;
}) {
  const s = style && schema ? schema.styles[style.id] : null;
  const dims = targetDims(config.aspect, config.resolution);
  const is3d = style?.engine === '3d';
  const liteCapped = is3d && config.quality === 'lite' && config.fps > 24;
  const effFps = is3d && config.quality === 'lite' ? Math.min(config.fps, 24) : config.fps;

  const musicOptions = useMemo(() => {
    const allowed = s?.musicOptions || ['bed', 'tension', 'none'];
    return (schema?.music || []).filter((m) => allowed.includes(m.id));
  }, [schema, s]);

  const voiceOptions = useMemo(() => {
    const all = schema?.voices || [];
    const preferred = new Set(s?.voices || style?.voices || []);
    const allowed = all.filter((v) => preferred.size === 0 || preferred.has(v.id));
    return allowed.length ? allowed : all;
  }, [schema, s, style]);

  const setAudio = (patch: Partial<Config['audio']>) => onChange({ audio: { ...config.audio, ...patch } });

  return (
    <section className="card config-card" aria-label="Render settings">
      <div className="card-head">
        <div className="card-title"><span className="step-badge">4</span><h3>Render settings</h3></div>
        <div className="card-head-actions">
          <button type="button" className="btn btn-sm btn-ghost" onClick={onReset} disabled={locked || !style} title="Reset settings to this style’s defaults">
            <Icon name="refresh" size={14} /> Reset
          </button>
        </div>
      </div>

      <div className="cfg-summary" title="What this configuration exports">
        <Icon name="film" size={15} />
        <span><strong>{config.aspect}</strong> · {dims.w}×{dims.h} · {effFps} fps{is3d ? ` · ${config.quality}` : ''}{config.draft ? ' · draft' : ''} · voice {config.audio.voice ? 'on' : 'off'}</span>
      </div>

      <div className="cfg-grid">
        <div className="cfg-field cfg-wide">
          <span className="cfg-label">Aspect ratio</span>
          <Segmented<Aspect> label="Aspect ratio" disabled={locked} value={config.aspect} onChange={(aspect) => onChange({ aspect })}
            options={[
              { id: '9:16', label: '9:16 · Vertical', title: 'Native engine format — direct render' },
              { id: '16:9', label: '16:9 · Landscape', title: 'Full vertical film composed over a background (never cropped)' },
              { id: '1:1', label: '1:1 · Square', title: 'Full vertical film composed over a background (never cropped)' },
            ]} />
          <span className="cfg-note">{schema?.aspects.find((a) => a.id === config.aspect)?.note || 'Native vertical format is 9:16.'}</span>
        </div>

        <div className="cfg-field">
          <span className="cfg-label">Resolution</span>
          <Segmented<Resolution> label="Resolution" disabled={locked} value={config.resolution} onChange={(resolution) => onChange({ resolution })}
            options={(schema?.resolutions || [{ id: '720p', label: '720p', note: '' }, { id: '1080p', label: '1080p', note: '' }]).map((r) => ({ id: r.id as Resolution, label: r.label, title: r.note }))} />
          <span className="cfg-note">720p or 1080p only — the bundled engines top out at 1080×1920, so there is no fake 4K.</span>
        </div>

        <div className="cfg-field">
          <span className="cfg-label">Frame rate</span>
          <Segmented<number> label="Frame rate" disabled={locked} value={config.fps} onChange={(fps) => onChange({ fps })}
            options={(schema?.fps || [24, 30]).map((f) => ({ id: f, label: FPS_LABEL[f] || `${f} fps` }))} />
          <span className="cfg-note">{liteCapped ? 'Lite caps this 3D style at 24 fps during capture (config kept at 30 fps for later).' : is3d ? '3D capture runs at the chosen frame rate.' : `2D styles render their own frames; export is written at ${config.fps} fps.`}</span>
        </div>

        {is3d && (
          <div className="cfg-field cfg-wide">
            <span className="cfg-label">3D quality mode</span>
            <Segmented<Config['quality']> label="3D quality mode" disabled={locked} value={config.quality} onChange={(quality) => onChange({ quality })}
              options={(schema?.qualities || [{ id: 'balanced', label: 'Balanced', note: '' }, { id: 'performance', label: 'Performance', note: '' }, { id: 'lite', label: 'Lite', note: '' }]).map((q) => ({ id: q.id as Config['quality'], label: q.label, title: q.note }))} />
            <span className="cfg-note">{schema?.qualities.find((q) => q.id === config.quality)?.note}</span>
          </div>
        )}

        <div className="cfg-field cfg-wide">
          <span className="cfg-label">Animation intensity <em>· {config.intensity.toFixed(2)}×</em></span>
          <input className="range" type="range" min={schema?.intensity.min ?? 0.3} max={schema?.intensity.max ?? 1.5} step={schema?.intensity.step ?? 0.05}
            value={config.intensity} disabled={locked} onChange={(e) => onChange({ intensity: Number(e.target.value) })} aria-label="Animation intensity" />
          <div className="range-ends"><span>Calmer · 0.3×</span><span>Default 1.0×</span><span>Livelier · 1.5×</span></div>
        </div>

        {config.aspect !== '9:16' && (
          <div className="cfg-field cfg-wide">
            <span className="cfg-label">Background for {config.aspect}</span>
            <Segmented<Config['background']> label="Background" disabled={locked} value={config.background} onChange={(background) => onChange({ background })}
              options={(schema?.backgrounds || [{ id: 'blur', label: 'Blurred film', note: '' }, { id: 'black', label: 'Cinema black', note: '' }, { id: 'cream', label: 'Paper cream', note: '' }]).map((b) => ({ id: b.id as Config['background'], label: b.label, title: b.note }))} />
            <span className="cfg-note">{schema?.backgrounds.find((b) => b.id === config.background)?.note} The vertical film is never cropped.</span>
          </div>
        )}
      </div>

      <div className="cfg-divider"><span><Icon name="volume" size={14} /> Sound &amp; text</span></div>

      <div className="cfg-audio">
        <Toggle checked={config.audio.voice} disabled={locked} onChange={(voice) => setAudio({ voice })} label="AI narration (Kokoro, local)"
          hint="Runs locally in Python. Words are aligned with Whisper for beat-synced captions. Off = silent film with estimated timing." />
        {config.audio.voice && (
          <div className="cfg-sub">
            <label className="field">
              <span className="field-label">Voice</span>
              <select className="select" value={config.audio.voiceName} disabled={locked} onChange={(e) => setAudio({ voiceName: e.target.value })}>
                {voiceOptions.map((v) => <option key={v.id} value={v.id}>{v.label}{s?.voices?.includes(v.id) ? ' ★' : ''}</option>)}
              </select>
            </label>
            <div className="field">
              <span className="field-label">Speaking speed <em>· {config.audio.speed.toFixed(2)}×</em></span>
              <input className="range" type="range" min={0.7} max={1.4} step={0.05} value={config.audio.speed} disabled={locked}
                onChange={(e) => setAudio({ speed: Number(e.target.value) })} aria-label="Speaking speed" />
              <div className="range-ends"><span>0.70×</span><span>1.00×</span><span>1.40×</span></div>
            </div>
          </div>
        )}
        <Toggle checked={config.audio.music !== 'none'} disabled={locked} onChange={(on) => setAudio({ music: (on ? (musicOptions.find((m) => m.id !== 'none')?.id || 'bed') : 'none') as Config['audio']['music'] })}
          label="Procedural music bed" hint="Synthesised locally by the original mix script — no licensed tracks. Volume is mixed under the narration." />
        {config.audio.music !== 'none' && (
          <div className="cfg-sub">
            <label className="field">
              <span className="field-label">Music mood <em>· style-recommended first</em></span>
              <select className="select" value={config.audio.music} disabled={locked} onChange={(e) => setAudio({ music: e.target.value as Config['audio']['music'] })}>
                {musicOptions.filter((m) => m.id !== 'none').map((m) => <option key={m.id} value={m.id}>{m.label}{s?.music === m.id ? ' ★' : ''}</option>)}
              </select>
            </label>
          </div>
        )}
        <Toggle checked={config.audio.sfx} disabled={locked} onChange={(sfx) => setAudio({ sfx })} label="Sound effects & stingers"
          hint="Whooshes, impacts and transitions generated procedurally to match the style." />
        <Toggle checked={config.subtitles} disabled={locked} onChange={(subtitles) => onChange({ subtitles })} label="Word-synced captions"
          hint="Burned-in karaoke captions timed to the spoken words (or to the estimated clock when narration is off)." />
      </div>

      <div className="cfg-divider"><span><Icon name="sliders" size={14} /> Capture &amp; output</span></div>
      <div className="cfg-toggles">
        <Toggle checked={config.draft} disabled={locked} onChange={(draft) => onChange({ draft })} label="Fast draft mode" hint="Shorter simplified capture for quick previews. Great before committing to a full-quality render." />
        {is3d && (
          <Toggle checked={config.softwareGl} disabled={locked} onChange={(softwareGl) => onChange({ softwareGl })}
            label={schema?.softwareGl.label || 'Force software WebGL (SwiftShader)'} hint={schema?.softwareGl.note} />
        )}
      </div>

      {style && s && (
        <div className="cfg-dna">
          <div className="cfg-dna-head"><Icon name="shield" size={13} /> Style DNA · read-only, preserved from the original {style.name} engine</div>
          <dl className="dna-grid">
            <div><dt>Typography</dt><dd>{s.typography}</dd></div>
            <div><dt>Transitions</dt><dd>Style-native beat cuts (engine default)</dd></div>
            <div><dt>Caption style</dt><dd>{style.captionStyle}</dd></div>
            <div><dt>Native canvas</dt><dd>9:16 vertical · {style.fps} fps engine</dd></div>
            <div><dt>4K export</dt><dd>Not offered — 1080×1920 is the engine’s native maximum, so 4K would be fake.</dd></div>
          </dl>
        </div>
      )}
    </section>
  );
}

export { defaultConfig };
