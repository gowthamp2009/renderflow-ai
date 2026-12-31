// RenderFlow AI desktop app (Windows): Electron shell around the local server.
// Starts server/src/index.js as a child Node process (ELECTRON_RUN_AS_NODE),
// then shows the Studio UI in a native window. No cloud, no account.
const { app, BrowserWindow, dialog, shell, Menu } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');

const APP_NAME = 'RenderFlow AI';
let serverProcess = null;
let mainWindow = null;
let serverPort = null;
let serverReady = false;

// Keep the user data folder stable and matching the product name (README/docs).
app.setName(APP_NAME);
const USER_DATA_DIR = path.join(app.getPath('appData'), APP_NAME);
app.setPath('userData', USER_DATA_DIR);

function resolveAppRoot() {
  const fromAppPath = app.getAppPath();
  if (fs.existsSync(path.join(fromAppPath, 'server', 'src', 'index.js'))) return fromAppPath;
  return path.resolve(__dirname, '..');
}

const APP_ROOT = resolveAppRoot();
const DATA_DIR = process.env.RENDERFLOW_DATA
  || (app.isPackaged ? path.join(USER_DATA_DIR, 'data') : path.join(APP_ROOT, 'data'));
const SERVER_ENTRY = path.join(APP_ROOT, 'server', 'src', 'index.js');
const ICON_PATH = path.join(APP_ROOT, 'desktop', 'build', 'icon.ico');

function seedExamples() {
  const src = path.join(APP_ROOT, 'data', 'examples');
  const dest = path.join(DATA_DIR, 'examples');
  try {
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(src)) {
      const from = path.join(src, name);
      const to = path.join(dest, name);
      if (!fs.existsSync(to) && fs.statSync(from).isFile()) fs.copyFileSync(from, to);
    }
  } catch { /* examples are optional */ }
}

async function healthOk(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch { return false; }
}

function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', () => resolve(8787));
  });
}

async function waitForHealth(port, timeoutMs = 30000, proc = null) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc && proc.exitCode !== null) return false;
    if (await healthOk(port)) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function startServer(port) {
  const logPath = path.join(DATA_DIR, 'server-electron.log');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const logStream = fs.createWriteStream(logPath, { flags: 'a' });
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    PORT: String(port),
    HOST: '127.0.0.1',
    RENDERFLOW_DATA: DATA_DIR,
  };
  serverProcess = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: APP_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  serverProcess.stdout.pipe(logStream);
  serverProcess.stderr.pipe(logStream);
  serverProcess.on('exit', (code) => {
    if (!serverReady) return; // startup failure is reported by bootstrap()
    if (mainWindow && !mainWindow.isDestroyed()) {
      dialog.showErrorBox(`${APP_NAME} server stopped`, `The local RenderFlow server exited (code ${code}).\nLog: ${logPath}`);
    }
  });
  return serverProcess;
}

function stopServer() {
  if (serverProcess && !serverProcess.killed) {
    try { serverProcess.kill(); } catch { /* ignore */ }
    serverProcess = null;
  }
}

function createSplash(win) {
  const html = `<!doctype html><meta charset="utf-8"><style>
    html,body{margin:0;height:100%;background:#0b0e13;color:#e8ecf3;font-family:Segoe UI,system-ui,sans-serif}
    .wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px}
    .spin{width:44px;height:44px;border-radius:50%;border:4px solid #263041;border-top-color:#ff8a3d;animation:s 1s linear infinite}
    @keyframes s{to{transform:rotate(360deg)}}
    h1{font-size:22px;margin:0} p{margin:0;color:#8b96a8;font-size:14px}
  </style><div class="wrap"><div class="spin"></div><h1>Starting RenderFlow AI</h1><p>Launching the local server on this machine\u2026</p></div>`;
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

async function bootstrap() {
  seedExamples();
  // Always run our own server on a free localhost port, even if another RenderFlow server (e.g. the LAN server
  // started by start-lan.cmd for the Android app) is already listening on 8787. That keeps this app's own
  // server and data (%APPDATA%\RenderFlow AI\data) separate from the repo's data folder.
  serverPort = await freePort();
  const proc = startServer(serverPort);
  const ok = await waitForHealth(serverPort, 30000, proc);
  if (!ok) {
    const logPath = path.join(DATA_DIR, 'server-electron.log');
    dialog.showErrorBox(`${APP_NAME} failed to start`, `The local server did not respond in time.\nLog: ${logPath}`);
    app.quit();
    return;
  }
  serverReady = true;
  const url = `http://127.0.0.1:${serverPort}/`;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.loadURL(url);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: APP_NAME,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    backgroundColor: '#0b0e13',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  Menu.setApplicationMenu(null);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  createSplash(mainWindow);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.includes('127.0.0.1')) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${serverPort}`) && !url.startsWith('data:')) {
      event.preventDefault();
      shell.openExternal(url).catch(() => {});
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    createWindow();
    await bootstrap();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('before-quit', () => { stopServer(); });
  app.on('window-all-closed', () => {
    app.quit();
  });
}
