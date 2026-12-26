// One-command dev loop: boots the zero-dependency API/render server and the Vite dev server together.
//   node tools/dev.mjs            server on :8787, web on :5173 (or next free port)
// Ctrl+C stops both. If port 8787 is already taken by a running RenderFlow server, it is reused.
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const IS_WIN = process.platform === 'win32';
const API_PORT = +(process.env.PORT || 8787);

function ping(url) {
  return new Promise((resolve) => {
    const req = fetch(url, { signal: AbortSignal.timeout(1200) }).then((r) => resolve(r.ok)).catch(() => resolve(false));
    return req;
  });
}
function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
    s.on('error', () => resolve(false));
  });
}
async function waitFor(url, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await ping(url)) return true; await new Promise((r) => setTimeout(r, 300)); }
  return false;
}

const children = [];
function launch(label, cmd, args, opts = {}) {
  const child = spawn(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], shell: IS_WIN && /\.cmd$/i.test(cmd), ...opts });
  const prefix = `[${label}] `;
  const pipe = (stream, out) => { let buf = ''; stream.on('data', (d) => { buf += d; const parts = buf.split(/\r?\n/); buf = parts.pop() || ''; for (const l of parts) if (l.trim()) out.write(prefix + l + '\n'); }); };
  pipe(child.stdout, process.stdout); pipe(child.stderr, process.stderr);
  child.on('exit', (code) => console.log(`${prefix}exited (${code})`));
  children.push(child);
  return child;
}

let stopping = false;
function stopAll() {
  if (stopping) return; stopping = true;
  for (const c of children) { try { if (IS_WIN && c.pid) spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' }); else c.kill('SIGTERM'); } catch { /* ignore */ } }
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGINT', stopAll); process.on('SIGTERM', stopAll);

if (!(await import('node:fs')).existsSync(path.join(WEB, 'node_modules'))) {
  console.error('web/node_modules is missing — run `npm --prefix web install` first.');
  process.exit(1);
}

if (await ping(`http://127.0.0.1:${API_PORT}/api/health`)) {
  console.log(`[server] already running on :${API_PORT} — reusing it`);
} else if (await portOpen(API_PORT)) {
  console.error(`Port ${API_PORT} is in use by another process. Free it or run with PORT=<other> (and update web/vite.config.ts proxy).`);
  process.exit(1);
} else {
  launch('server', process.execPath, ['server/src/index.js'], { env: { ...process.env, PORT: String(API_PORT) } });
  if (!(await waitFor(`http://127.0.0.1:${API_PORT}/api/health`, 15000))) { console.error('Server did not become healthy'); stopAll(); }
}

console.log(`\n  RenderFlow AI dev\n  · app (Vite):  http://localhost:5173  (port printed below)\n  · API:         http://127.0.0.1:${API_PORT}/api/health\n  · Ctrl+C stops everything launched here\n`);
const vite = launch('web', IS_WIN ? 'npm.cmd' : 'npm', ['run', 'dev', '--', '--host', '127.0.0.1'], { cwd: WEB });
vite.on('exit', stopAll);
