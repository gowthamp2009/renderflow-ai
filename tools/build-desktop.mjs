// Builds the RenderFlow AI Windows desktop installer: `npm run desktop:dist`.
//
// Why this script exists: electron-builder's own executable editing (rcedit) extracts a
// macOS symlink-containing archive from the signing tools, which fails on Windows machines
// without symlink/Developer-Mode privileges. So we build in two steps:
//   1. `electron-builder --win dir` -> release/win-unpacked (signAndEditExecutable=false)
//   2. apply the RenderFlow icon + version info to the app exe with rcedit
//   3. `electron-builder --win nsis --prepackaged release/win-unpacked` -> installer
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const APP_NAME = pkg.build?.productName || pkg.productName || 'RenderFlow AI';
const VERSION = pkg.version;
const RELEASE = path.join(ROOT, 'release');
const UNPACKED = path.join(RELEASE, 'win-unpacked');
const EXE = path.join(UNPACKED, `${APP_NAME}.exe`);
const ICON = path.join(ROOT, 'desktop', 'build', 'icon.ico');
const skipWeb = process.argv.includes('--skip-web');

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    console.error(`Command failed with exit code ${r.status}`);
    process.exit(r.status ?? 1);
  }
}

function findRcedit() {
  if (!isWin) return null;
  const cache = path.join(process.env.LOCALAPPDATA || os.homedir(), 'electron-builder', 'Cache', 'winCodeSign');
  if (fs.existsSync(cache)) {
    for (const dir of fs.readdirSync(cache)) {
      for (const name of ['rcedit-x64.exe', 'rcedit.exe']) {
        const p = path.join(cache, dir, name);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return null;
}

async function downloadRcedit() {
  const dir = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'electron-builder', 'Cache', 'rcedit');
  const dest = path.join(dir, 'rcedit-x64.exe');
  if (fs.existsSync(dest)) return dest;
  fs.mkdirSync(dir, { recursive: true });
  const url = 'https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe';
  console.log(`Downloading rcedit from ${url} ...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`rcedit download failed: HTTP ${res.status}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

async function main() {
  if (!isWin) {
    console.error('The desktop installer build is Windows-only (NSIS, x64).');
    process.exit(1);
  }

  if (!skipWeb) run(isWin ? 'npm.cmd' : 'npm', ['run', 'build'], { shell: isWin });

  fs.rmSync(RELEASE, { recursive: true, force: true });

  // 1. Unpacked app folder (no signing/editing by electron-builder).
  run(process.execPath, [path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js'), '--win', 'dir']);

  // 2. Icon + version info on the app executable.
  if (!fs.existsSync(EXE)) throw new Error(`Expected app executable not found: ${EXE}`);
  let rcedit = findRcedit();
  if (!rcedit) {
    try { rcedit = await downloadRcedit(); } catch (e) { console.warn(`Could not obtain rcedit (${e.message}); app exe keeps the default icon.`); }
  }
  if (rcedit) {
    run(rcedit, [
      EXE,
      '--set-icon', ICON,
      '--set-file-version', VERSION,
      '--set-product-version', VERSION,
      '--set-version-string', 'ProductName', APP_NAME,
      '--set-version-string', 'FileDescription', `${APP_NAME} — Write. Generate. Animate. Render.`,
      '--set-version-string', 'CompanyName', pkg.author || 'RenderFlow AI',
      '--set-version-string', 'LegalCopyright', pkg.build?.copyright || '',
    ]);
  }

  // 3. Installer from the prepared app folder (reuses the rcedit'd exe and app icon).
  const builderCli = path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js');
  run(process.execPath, [builderCli, '--win', 'nsis', '--prepackaged', UNPACKED]);

  // 4. Tidy + report.
  for (const name of fs.readdirSync(RELEASE)) {
    if (name.endsWith('.blockmap') || name === 'builder-debug.yml' || name === 'latest.yml') {
      fs.rmSync(path.join(RELEASE, name), { force: true });
    }
  }
  const installer = path.join(RELEASE, `${APP_NAME} Setup ${VERSION}.exe`);
  if (!fs.existsSync(installer)) throw new Error(`Installer not found at ${installer}`);
  const mb = (fs.statSync(installer).size / 1024 / 1024).toFixed(1);
  console.log(`\nBuilt installer: ${installer} (${mb} MB)`);
  console.log(`Portable folder: ${UNPACKED}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
