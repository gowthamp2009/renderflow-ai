// Follows a render job through the server's SSE stream (with a REST snapshot first so no logs are missed).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { JobInfo, JobLog } from './types';

const TERMINAL = new Set(['done', 'failed', 'cancelled']);

export function useJob(onFinished: (job: JobInfo) => void, onLog?: (log: JobLog) => void) {
  const [job, setJob] = useState<JobInfo | null>(null);
  const [logs, setLogs] = useState<JobLog[]>([]);
  const [connected, setConnected] = useState(false);
  const esRef = useRef<EventSource | null>(null);
  const jobIdRef = useRef<string | null>(null);
  const terminalRef = useRef(false);
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;
  const onLogRef = useRef(onLog);
  onLogRef.current = onLog;

  const close = useCallback(() => {
    if (esRef.current) { esRef.current.close(); esRef.current = null; }
    setConnected(false);
  }, []);

  const attach = useCallback(async (jobId: string) => {
    close();
    jobIdRef.current = jobId;
    terminalRef.current = false;
    setLogs([]);
    // Initial snapshot (also covers browsers where EventSource is unavailable).
    try {
      const r = await api.getJob(jobId);
      if (jobIdRef.current !== jobId || terminalRef.current) return;
      setJob(r.job);
      setLogs(r.job.logs || []);
      if (TERMINAL.has(r.job.status)) {
        terminalRef.current = true;
        finishedRef.current(r.job);
        return;
      }
    } catch { /* the stream below may still connect */ }
    if (jobIdRef.current !== jobId) return;
    let es: EventSource;
    try { es = new EventSource(api.jobStreamUrl(jobId)); } catch { return; }
    esRef.current = es;
    es.addEventListener('open', () => setConnected(true));
    es.addEventListener('job', (ev) => {
      if (jobIdRef.current !== jobId) return;
      try {
        const j = JSON.parse((ev as MessageEvent).data) as JobInfo;
        setJob((prev) => ({ ...(prev || {}), ...j }));
        if (TERMINAL.has(j.status)) {
          terminalRef.current = true;
          close();
          finishedRef.current(j);
        }
      } catch { /* ignore malformed event */ }
    });
    es.addEventListener('logs', (ev) => {
      if (jobIdRef.current !== jobId) return;
      try { setLogs(JSON.parse((ev as MessageEvent).data) as JobLog[]); } catch { /* ignore */ }
    });
    es.addEventListener('log', (ev) => {
      if (jobIdRef.current !== jobId) return;
      try {
        const l = JSON.parse((ev as MessageEvent).data) as JobLog;
        setLogs((prev) => [...prev.slice(-2500), l]);
        onLogRef.current?.(l);
      } catch { /* ignore */ }
    });
    es.onerror = () => setConnected(false);
  }, [close]);

  const clear = useCallback(() => {
    close();
    jobIdRef.current = null;
    terminalRef.current = false;
    setJob(null);
    setLogs([]);
  }, [close]);

  useEffect(() => () => { close(); jobIdRef.current = null; }, [close]);

  return { job, logs, connected, attach, clear };
}
