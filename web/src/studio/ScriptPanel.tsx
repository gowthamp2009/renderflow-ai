// Script panel: project name, sample scripts, file import and the narration editor (one line = one shot).
import { useMemo, useRef, useState } from 'react';
import type { StyleInfo } from '../lib/types';
import type { SampleScript } from '../lib/samples';
import { Icon } from '../components/Icon';
import { scriptStats, splitIntoLines } from '../lib/format';

const MAX_IMPORT_BYTES = 512 * 1024;

/** Clean an imported text file: strips SRT/VTT cue numbers and timestamp lines, BOM, markdown headings markers. */
export function cleanImportedText(raw: string, fileName: string): string {
  let text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const ext = fileName.toLowerCase().split('.').pop() || '';
  if (ext === 'srt' || ext === 'vtt' || /-->/.test(text)) {
    text = text.split('\n').filter((l) => !/^\s*\d+\s*$/.test(l) && !/-->/.test(l) && !/^WEBVTT/i.test(l)).join('\n');
  } else if (ext === 'md' || ext === 'markdown') {
    text = text.split('\n').map((l) => l.replace(/^#{1,6}\s+/, '').replace(/^>\s?/, '').replace(/[*_`]{2,}/g, '').trim()).filter((l) => l && !/^[-=]{3,}$/.test(l)).join('\n');
  }
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

export default function ScriptPanel({ name, onName, script, onScript, style, samples, locked, onEnsureProject, projectId }: {
  name: string; onName: (v: string) => void;
  script: string; onScript: (v: string) => void;
  style: StyleInfo | null; samples: SampleScript[];
  locked: boolean;
  onEnsureProject?: () => Promise<string | null>;
  projectId?: string | null;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [importNote, setImportNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const stats = useMemo(() => scriptStats(script), [script]);
  const parsed = useMemo(() => splitIntoLines(script), [script]);
  const rawBlocks = useMemo(() => script.split(/\n+/).map((l) => l.trim()).filter(Boolean).length, [script]);
  const splitHappened = parsed.length > rawBlocks;

  const onFile = async (file: File | null | undefined) => {
    if (!file) return;
    setImportNote(null);
    if (file.size > MAX_IMPORT_BYTES) { setImportNote({ tone: 'bad', text: `File is ${(file.size / 1024).toFixed(0)} KB — the limit is ${MAX_IMPORT_BYTES / 1024} KB.` }); return; }
    try {
      const text = cleanImportedText(await file.text(), file.name);
      if (!text) { setImportNote({ tone: 'bad', text: 'No narration text found in that file.' }); return; }
      onScript(text.slice(0, 20000));
      if (!name.trim() || name.trim() === 'Untitled project') onName(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 80));
      setImportNote({ tone: 'ok', text: `Imported ${file.name} · ${text.slice(0, 20000).length.toLocaleString()} characters.` });
    } catch (e) {
      setImportNote({ tone: 'bad', text: `Could not read that file: ${(e as Error).message || 'unknown error'}` });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const applySample = (s: SampleScript) => {
    onScript(s.text);
    onName(s.title);
    setImportNote(null);
  };

  return (
    <section className="card script-card" aria-label="Script">
      <div className="card-head">
        <div className="card-title"><span className="step-badge">1</span><h3>Your script</h3>
          {projectId && <code className="proj-id" title={`Project ${projectId}`}>{projectId}</code>}
        </div>
        <div className="card-head-actions">
          <input ref={fileRef} type="file" accept=".txt,.md,.markdown,.srt,.vtt,text/plain" className="sr-only" tabIndex={-1}
            onChange={(e) => onFile(e.target.files?.[0])} />
          <button type="button" className="btn btn-sm btn-ghost" disabled={locked} onClick={() => fileRef.current?.click()} title="Import a .txt, .md, .srt or .vtt file (one sentence per line works best)">
            <Icon name="upload" size={14} /> Import file
          </button>
          <button type="button" className="btn btn-sm btn-ghost btn-danger-ghost" disabled={locked || !script} onClick={() => { onScript(''); setImportNote(null); }} title="Clear the script">
            Clear
          </button>
        </div>
      </div>

      <label className="field">
        <span className="field-label">Project name</span>
        <input className="input input-title" type="text" value={name} maxLength={80} disabled={locked} placeholder="e.g. Why Does Your Stomach Growl?"
          onChange={(e) => onName(e.target.value)} />
      </label>

      <label className="field">
        <span className="field-label">Narration <em>· one line = one shot · up to 80 shots</em></span>
        <textarea className="textarea script-input" value={script} disabled={locked} rows={12} maxLength={20000} spellCheck={false}
          placeholder={'Write one narration line per shot.\n\nWhat happens if you hold your breath for ten minutes?\nAt first your diaphragm starts to spasm, which is your body’s alarm telling you to breathe.'}
          onChange={(e) => onScript(e.target.value)} aria-describedby="script-hint" />
      </label>
      <div id="script-hint" className="script-hint">
        Short lines make punchy shots. Lines longer than 110 characters are split at sentence or clause boundaries by the engine — the Studio shows exactly how many shots the script will become.
      </div>

      <div className="script-stats" aria-live="polite">
        <span><strong>{stats.lines}</strong> shots</span>
        <span><strong>{stats.words}</strong> words</span>
        <span>≈ <strong>{stats.approxSec}s</strong> spoken</span>
        {style && <span className="muted">{style.name} · {style.durationHint[0]}–{style.durationHint[1]} s typical</span>}
      </div>
      {splitHappened && (
        <div className="notice notice-info compact"><Icon name="alert" size={14} /> {rawBlocks} long line{rawBlocks === 1 ? '' : 's'} will be split into {parsed.length} shots to keep captions readable.</div>
      )}
      {parsed.length > 0 && (
        <details className="shots-preview">
          <summary><Icon name="film" size={14} /> Preview parsed shots <span className="muted">({parsed.length})</span></summary>
          <ol className="shots-ol">
            {parsed.map((l, i) => <li key={i}><span>{String(i + 1).padStart(2, '0')}</span><p>{l}</p></li>)}
          </ol>
        </details>
      )}

      {samples.length > 0 && (
        <div className="samples">
          <div className="samples-head"><Icon name="spark" size={13} /> Sample scripts</div>
          <div className="chips">
            {samples.map((s) => (
              <button key={s.title} type="button" className="chip chip-btn" disabled={locked} onClick={() => applySample(s)} title="Load this handwritten sample script">{s.title}</button>
            ))}
          </div>
        </div>
      )}
      {importNote && (
        <div className={`inline-note ${importNote.tone}`} role="status">
          <Icon name={importNote.tone === 'ok' ? 'check' : 'alert'} size={14} /> {importNote.text}
        </div>
      )}
      {!projectId && (
        <p className="muted small script-save-hint"><Icon name="folder" size={12} /> Your draft stays local until you analyse, plan or generate — then it is saved to History automatically.</p>
      )}
    </section>
  );
}
