// Child-process helper with cancellation (kills the whole process tree on Windows).
import { spawn } from 'node:child_process';

export class CancelledError extends Error {
  constructor(msg = 'Cancelled by user') { super(msg); this.name = 'CancelledError'; this.cancelled = true; }
}

export function runProcess(cmd, args, { cwd, env, timeoutMs = 20 * 60 * 1000, onStdout, onStderr, onSpawn } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd, env: { ...process.env, ...(env || {}) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String(e?.message || e), error: String(e?.message || e), timedOut: false, spawnError: true });
      return;
    }
    try { onSpawn?.(child); } catch { /* ignore */ }
    const ctl = { child, killed: false, kill() { if (this.killed) return; this.killed = true; try { child.kill(); } catch { /* ignore */ } if (process.platform === 'win32' && child.pid) { try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* ignore */ } } } };
    let stdout = '', stderr = '', done = false;
    let timer = null;
    const finish = (r) => {
      if (done) return; done = true; if (timer) clearTimeout(timer);
      if (r.timedOut || ctl.killed) ctl.kill();
      resolve({ stdout, stderr, timedOut: !!r.timedOut, code: r.code ?? -1, killed: ctl.killed });
    };
    child.stdout?.on('data', (d) => { const s = d.toString('utf8'); stdout += s; if (stdout.length > 2_000_000) stdout = stdout.slice(-1_000_000); try { onStdout?.(s, stdout); } catch { /* ignore */ } });
    child.stderr?.on('data', (d) => { const s = d.toString('utf8'); stderr += s; if (stderr.length > 400_000) stderr = stderr.slice(-200_000); try { onStderr?.(s, stderr); } catch { /* ignore */ } });
    child.on('error', (e) => { stderr += String(e?.message || e); finish({ code: -1 }); });
    child.on('close', (code) => finish({ code }));
    if (timeoutMs) timer = setTimeout(() => finish({ code: -1, timedOut: true }), timeoutMs);
  });
}

/** Split streaming text into lines while keeping a remainder buffer (handles \r progress updates). */
export function lineSplitter(onLine) {
  let buf = '';
  return {
    push(chunk) {
      buf += chunk;
      const parts = buf.split(/[\r\n]+/);
      buf = parts.pop() ?? '';
      for (const p of parts) if (p.trim()) onLine(p.trim());
    },
    flush() { if (buf.trim()) onLine(buf.trim()); buf = ''; },
  };
}
