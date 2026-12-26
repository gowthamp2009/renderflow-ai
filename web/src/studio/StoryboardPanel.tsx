// Storyboard panel: one editable shot card per narration line (AI-planned, locally planned or hand-edited).
import { useMemo } from 'react';
import type { Archetype, Scene, ScenesMeta, StyleInfo } from '../lib/types';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/ui';
import { keywordInLine } from '../lib/format';

interface FieldDef {
  key: string;
  label: string;
  max?: number;
  options?: string[];
  placeholder?: string;
  hint?: string;
}

function fieldDefs(styleId: string): FieldDef[] {
  const kw: FieldDef = { key: 'keyword', label: 'Beat keyword', max: 16, placeholder: 'one word' };
  switch (styleId) {
    case 'deep-dive':
      return [
        { key: 'pill', label: 'Pill label', max: 20, placeholder: 'e.g. HOLDING BREATH' },
        { key: 'label', label: 'Organ / target tag', max: 16, placeholder: 'e.g. LUNGS: FULL' },
        kw,
      ];
    case 'night-file':
      return [
        { key: 'pill', label: 'Typewriter line 1', max: 22, placeholder: 'e.g. NOV 24, 1971' },
        { key: 'date', label: 'Red line 2', max: 26, placeholder: 'e.g. PORTLAND → SEATTLE' },
        { key: 'label', label: 'Label (heading / stamp / "circle")', max: 22, placeholder: 'e.g. UNSOLVED' },
        { key: 'pill2', label: 'Document line 2 (insert shots)', max: 18, placeholder: 'optional' },
        kw,
      ];
    case 'inside-out':
      return [
        { key: 'pill', label: 'Main pill label', max: 20, placeholder: 'e.g. STOMACH RUMBLE' },
        { key: 'label', label: 'Small label / card text', max: 20, placeholder: 'e.g. GAS + LIQUID' },
        { key: 'big', label: 'Big number / short text', max: 8, placeholder: 'e.g. 7' },
        { key: 'pill2', label: 'Second pill (fact shots)', max: 22, placeholder: 'optional' },
        kw,
      ];
    case 'stick-story':
      return [
        { key: 'pill', label: 'Label / sign-off', max: 22, placeholder: 'e.g. DAY 3' },
        { key: 'label', label: 'Step title / card text', max: 20, placeholder: 'e.g. FILL CONTAINERS' },
        { key: 'big', label: 'Step number / big text', max: 8, placeholder: 'e.g. 1' },
        { key: 'prop', label: 'Prop', options: ['', 'phone', 'bottle', 'can', 'flashlight', 'backpack'] },
        { key: 'label2', label: 'Door B text (hallway shot)', max: 20, placeholder: 'optional' },
        { key: 'pill2', label: 'Second pill (rule card)', max: 22, placeholder: 'optional' },
        kw,
      ];
    case 'paper-atlas':
      return [
        { key: 'pill', label: 'Gold ribbon / year(s)', max: 26, placeholder: 'e.g. 1666 or 1665, 1666, 1667' },
        { key: 'label', label: 'Caption slip / map label A', max: 22, placeholder: 'e.g. PUDDING LANE' },
        { key: 'label2', label: 'Map label B / second slip', max: 20, placeholder: 'optional' },
        { key: 'big', label: 'Initial letter / seed 1–9', max: 8, placeholder: 'e.g. L' },
        { key: 'role', label: 'Paper figure', options: ['', 'king', 'queen', 'sailor', 'scholar', 'guard', 'merchant', 'worker'] },
        { key: 'highlight', label: 'Map highlight island', options: ['', '0', '1', '2'] },
        kw,
      ];
    case 'tall-tale':
      return [
        { key: 'pill', label: 'Storybook ribbon / sign-off', max: 22, placeholder: 'e.g. IDAHO, 1914' },
        { key: 'label', label: 'Sign / poster headline', max: 22, placeholder: 'e.g. NO PEOPLE' },
        { key: 'label2', label: 'Left arrow / second label', max: 20, placeholder: 'optional' },
        { key: 'pill2', label: 'Poster second line', max: 24, placeholder: 'e.g. MAY BE SENT' },
        { key: 'big', label: 'Weight number (scale shot)', max: 8, placeholder: 'e.g. 48.5' },
        kw,
      ];
    default:
      return [
        { key: 'pill', label: 'Top pill label', max: 20 },
        { key: 'label', label: 'Small label', max: 20 },
        kw,
      ];
  }
}

function sourceBadge(meta: ScenesMeta | null): { text: string; tone: 'good' | 'neutral' | 'warn'; title?: string } | null {
  if (!meta?.source) return null;
  if (meta.source === 'ai') return { text: `AI-planned${meta.model ? ` · ${meta.model}` : ''}`, tone: 'good', title: `${meta.provider || 'AI'} / ${meta.model || 'model'}${meta.latencyMs ? ` · ${(meta.latencyMs / 1000).toFixed(1)} s` : ''}` };
  if (meta.source === 'local') return { text: 'Local planner · no AI', tone: 'neutral', title: meta.fallbackReason || 'Deterministic local planner' };
  if (meta.source === 'manual') return { text: 'Edited in Studio', tone: 'neutral', title: meta.model ? `Originally from ${meta.model}` : undefined };
  return { text: meta.source, tone: 'neutral' };
}

export default function StoryboardPanel({ style, scenes, lines, archetypes, meta, stale, locked, planning, hasScript, onPlan, onLocalPlan, onChange, saveState, saveError }: {
  style: StyleInfo;
  scenes: Scene[];
  lines: string[];
  archetypes: Archetype[];
  meta: ScenesMeta | null;
  stale: boolean;
  locked: boolean;
  planning: null | 'plan' | 'local';
  hasScript: boolean;
  onPlan: () => void;
  onLocalPlan: () => void;
  onChange: (next: Scene[]) => void;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  saveError: string | null;
}) {
  const fields = useMemo(() => fieldDefs(style.id), [style.id]);
  const archList = archetypes.length ? archetypes : (style.archetypes || []);
  const badge = sourceBadge(meta);
  const docFor = (id: string) => archList.find((a) => a.id === id)?.description || '';

  const setField = (i: number, key: string, raw: string) => {
    let value: string | number | undefined = raw;
    if (key === 'highlight') value = raw === '' ? undefined : Number(raw);
    const next = scenes.map((s, k) => (k === i ? { ...s, [key]: value } : s));
    onChange(next);
  };

  const setArchetype = (i: number, archetype: string) => {
    const doc = docFor(archetype);
    onChange(scenes.map((s, k) => (k === i ? { ...s, archetype, archetypeDoc: doc } : s)));
  };

  return (
    <section className="card sb-card" aria-label="Storyboard">
      <div className="card-head">
        <div className="card-title"><span className="step-badge">3</span><h3>Storyboard</h3>
          {badge && <span className={`badge badge-${badge.tone}`} title={badge.title}>{badge.text}</span>}
        </div>
        <div className="card-head-actions">
          {scenes.length > 0 && !locked && (
            <span className={`save-state save-${saveState}`} title={saveError || undefined}>
              {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? 'Save failed' : ''}
            </span>
          )}
          <button type="button" className="btn btn-sm btn-ghost" onClick={onLocalPlan} disabled={locked || !hasScript || planning !== null} title="Build a deterministic storyboard with no AI call">
            {planning === 'local' ? <Spinner size={14} /> : <Icon name="sliders" size={15} />} Local plan
          </button>
          <button type="button" className="btn btn-sm btn-accent" onClick={onPlan} disabled={locked || !hasScript || planning !== null} title="Plan or re-plan every shot with the selected AI engine">
            {planning === 'plan' ? <Spinner size={14} /> : <Icon name="spark" size={15} />} {scenes.length ? 'Re-plan with AI' : 'Plan with AI'}
          </button>
        </div>
      </div>

      {!hasScript && (
        <div className="empty-state">
          <div className="empty-ico"><Icon name="text" size={22} /></div>
          <h4>Start with a script</h4>
          <p>Write one narration line per shot on the left (or import a <code>.txt</code> / <code>.md</code> file). Then plan a storyboard and generate your video.</p>
        </div>
      )}

      {hasScript && scenes.length === 0 && (
        <div className="empty-state">
          <div className="empty-ico"><Icon name="film" size={22} /></div>
          <h4>No storyboard yet</h4>
          <p><strong>Plan with AI</strong> asks your selected model to match each of your {lines.length} lines to one of <strong>{style.name}</strong>’s {archList.length} shot types and write the on-screen labels. <strong>Local plan</strong> spreads the style’s shot types deterministically — no network needed.</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-accent" onClick={onPlan} disabled={planning !== null}>{planning === 'plan' ? <Spinner size={15} /> : <Icon name="spark" size={16} />} Plan with AI</button>
            <button type="button" className="btn btn-ghost" onClick={onLocalPlan} disabled={planning !== null}>{planning === 'local' ? <Spinner size={15} /> : <Icon name="sliders" size={16} />} Local plan</button>
          </div>
          <p className="muted small">You can also skip planning and press <strong>Generate video</strong> — RenderFlow will plan automatically with your selected engine.</p>
        </div>
      )}

      {scenes.length > 0 && (
        <>
          <div className="sb-meta">
            <span><strong>{scenes.length}</strong> shots</span>
            {meta?.stats?.plannedByAI ? <span><strong>{meta.stats.plannedByAI}</strong> planned by AI</span> : null}
            {meta?.stats?.archetypesUsed?.length ? <span><strong>{meta.stats.archetypesUsed.length}</strong> shot types used</span> : null}
            {stale && <span className="sb-stale"><Icon name="alert" size={13} /> Script changed since this plan was saved</span>}
            {meta?.error && meta.source !== 'ai' && <span className="sb-note" title={meta.error}>AI note: {meta.error.slice(0, 90)}{meta.error.length > 90 ? '…' : ''}</span>}
          </div>
          {locked && <div className="notice notice-info"><Icon name="clock" size={15} /> Rendering in progress — editing is locked until the job finishes or is cancelled.</div>}
          <div className="scene-list">
            {scenes.map((sc, i) => {
              const lineText = lines[i] ?? sc.text ?? '';
              const kwOk = keywordInLine(sc.keyword || '', lineText);
              const doc = docFor(sc.archetype) || sc.archetypeDoc || '';
              return (
                <article className={`scene-card${locked ? ' is-locked' : ''}`} key={i}>
                  <div className="scene-head">
                    <span className="scene-num">{String(i + 1).padStart(2, '0')}</span>
                    <label className="scene-arch-wrap">
                      <span className="sr-only">Shot {i + 1} archetype</span>
                      <select className="select scene-arch" value={sc.archetype} disabled={locked} onChange={(e) => setArchetype(i, e.target.value)}>
                        {archList.some((a) => a.id === sc.archetype) ? null : <option value={sc.archetype}>{sc.archetype}</option>}
                        {archList.map((a) => <option key={a.id} value={a.id}>{a.id}</option>)}
                      </select>
                    </label>
                    <span className="scene-arche">{sc.archetype}</span>
                  </div>
                  {doc && <p className="scene-doc">{doc}</p>}
                  <blockquote className="scene-text"><span className="line-tag">Line {i + 1}</span>{lineText || <em className="muted">(no narration text)</em>}</blockquote>
                  <div className="scene-fields">
                    {fields.map((f) => {
                      const val = sc[f.key as keyof Scene];
                      if (f.options) {
                        return (
                          <label className={`field${f.key === 'keyword' ? ' field-kw' : ''}`} key={f.key}>
                            <span className="field-label">{f.label}</span>
                            <select className="select" disabled={locked} value={val === undefined || val === null ? '' : String(val)} onChange={(e) => setField(i, f.key, e.target.value)}>
                              {f.options.map((o) => <option key={o} value={o}>{o === '' ? '— none —' : o}</option>)}
                            </select>
                          </label>
                        );
                      }
                      const isKw = f.key === 'keyword';
                      return (
                        <label className={`field${isKw ? ' field-kw' : ''}${isKw && !kwOk ? ' invalid' : ''}`} key={f.key}>
                          <span className="field-label">{f.label}{isKw && !kwOk && <em> · not in line → ignored</em>}</span>
                          <input className="input" type="text" disabled={locked} value={val === undefined || val === null ? '' : String(val)} maxLength={f.max} placeholder={f.placeholder}
                            onChange={(e) => setField(i, f.key, e.target.value)} spellCheck={false} />
                        </label>
                      );
                    })}
                  </div>
                  <label className="field field-wide">
                    <span className="field-label">Note / direction <em>· max 140 chars</em></span>
                    <input className="input" type="text" disabled={locked} value={sc.note || ''} maxLength={140} placeholder="Short direction for this shot"
                      onChange={(e) => setField(i, 'note', e.target.value)} />
                  </label>
                </article>
              );
            })}
          </div>
        </>
      )}
      {saveError && <div className="inline-error" role="alert"><Icon name="alert" size={14} /> {saveError}</div>}
    </section>
  );
}
