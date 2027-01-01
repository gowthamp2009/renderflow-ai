// Builds the RenderFlow AI Android APK: on-phone Offline mode (phone TTS + WebCodecs MP4 renderer)
// plus the WebView Studio client for the RenderFlow server on your PC.
//
// Usage:  node tools/build-android.mjs [--toolchain <dir>] [--bootstrap] [--out <apk>]
//
// Needs a JDK 17+ and Android SDK build-tools + platform (android-35). No Gradle required:
// aapt2 compiles resources, javac compiles MainActivity, d8 builds classes.dex, zipalign
// aligns, apksigner signs. If you don't have the SDK, `--bootstrap` downloads a portable
// JDK 17 + Android command-line tools into the toolchain folder (default:
// %LOCALAPPDATA%\renderflow-android) and accepts the SDK licenses for you.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const ANDROID = path.join(ROOT, 'android');
const BUILD = path.join(ANDROID, 'build');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = pkg.version || '1.0.1';
const [vMaj = 1, vMin = 0, vPatch = 1] = VERSION.split('.').map((n) => parseInt(n, 10) || 0);
const VERSION_CODE = String(vMaj * 10000 + vMin * 100 + vPatch);

const args = process.argv.slice(2);
const argVal = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const toolchainArg = argVal('--toolchain') || process.env.RENDERFLOW_ANDROID_TOOLCHAIN || null;
const toolchainDir = toolchainArg ? path.resolve(toolchainArg) : path.join(process.env.LOCALAPPDATA || os.homedir(), 'renderflow-android');
const bootstrap = args.includes('--bootstrap');
const outArg = argVal('--out');

function exe(dir, name) { return path.join(dir, isWin ? `${name}.exe` : name); }
function bat(dir, name) { return path.join(dir, isWin ? `${name}.bat` : name); }

function findFile(root, rel, maxDepth = 4) {
  // breadth-first search for a relative file path below root
  let frontier = [root];
  for (let d = 0; d <= maxDepth && frontier.length; d++) {
    const next = [];
    for (const dir of frontier) {
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isFile() && e.name.toLowerCase() === rel.toLowerCase()) return p;
        if (e.isDirectory()) next.push(p);
      }
    }
    frontier = next;
  }
  return null;
}

function findDir(root, rel, maxDepth = 4) {
  let frontier = [root];
  for (let d = 0; d <= maxDepth && frontier.length; d++) {
    const next = [];
    for (const dir of frontier) {
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const p = path.join(dir, e.name);
        if (e.name.toLowerCase() === rel.toLowerCase()) return p;
        next.push(p);
      }
    }
    frontier = next;
  }
  return null;
}

function run(cmd, cmdArgs, opts = {}) {
  console.log(`> ${path.basename(cmd)} ${cmdArgs.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit', ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} exited with code ${r.status}`);
  return r;
}

async function download(url, dest) {
  console.log(`Downloading ${url} ...`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log(`  saved ${dest} (${(fs.statSync(dest).size / 1024 / 1024).toFixed(1)} MB)`);
}

function extractZip(zip, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  if (isWin) {
    const r = spawnSync('tar', ['-xf', zip, '-C', destDir], { stdio: 'inherit' });
    if (r.status === 0) return;
    run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`]);
  } else {
    run('unzip', ['-oq', zip, '-d', destDir]);
  }
}

function resolveSdk() {
  return process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME || findDir(toolchainDir, 'sdk', 1) || path.join(toolchainDir, 'sdk');
}

function findBuildTools(sdk) {
  const btRoot = path.join(sdk, 'build-tools');
  if (!fs.existsSync(btRoot)) return null;
  const versions = fs.readdirSync(btRoot).filter((v) => fs.existsSync(path.join(btRoot, v, 'aapt2.exe')) || fs.existsSync(path.join(btRoot, v, 'aapt2')));
  if (!versions.length) return null;
  versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return path.join(btRoot, versions[versions.length - 1]);
}

function findJar(buildTools, name) {
  for (const p of [path.join(buildTools, 'lib', name), path.join(buildTools, name), path.join(buildTools, '..', 'framework', name)]) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(`${name} not found under ${buildTools}`);
}

function findPlatformJar(sdk) {
  const pRoot = path.join(sdk, 'platforms');
  if (!fs.existsSync(pRoot)) return null;
  const levels = fs.readdirSync(pRoot).map((v) => ({ v, n: parseInt((v.match(/(\d+)/) || [])[1] || '0', 10) })).filter((x) => fs.existsSync(path.join(pRoot, x.v, 'android.jar')));
  if (!levels.length) return null;
  levels.sort((a, b) => a.n - b.n);
  return path.join(pRoot, levels[levels.length - 1].v, 'android.jar');
}

async function bootstrapToolchain() {
  console.log(`Bootstrapping portable Android toolchain in ${toolchainDir} ...`);
  fs.mkdirSync(toolchainDir, { recursive: true });

  // JDK 17 (Temurin)
  let jdkHome = findDir(toolchainDir, 'bin', 2);
  if (!findFile(path.join(toolchainDir, 'jdk'), 'javac.exe', 3) && !findFile(path.join(toolchainDir, 'jdk'), 'javac', 3)) {
    const zip = path.join(toolchainDir, 'jdk17.zip');
    if (!fs.existsSync(zip)) await download('https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse', zip);
    const dest = path.join(toolchainDir, 'jdk');
    extractZip(zip, dest);
    fs.rmSync(zip, { force: true });
  }

  // Android SDK
  const sdk = path.join(toolchainDir, 'sdk');
  if (!findBuildTools(sdk) || !findPlatformJar(sdk)) {
    const cmdlineRoot = path.join(sdk, 'cmdline-tools', 'latest');
    if (!fs.existsSync(path.join(cmdlineRoot, 'bin', 'sdkmanager.bat'))) {
      const zip = path.join(toolchainDir, 'cmdline-tools.zip');
      if (!fs.existsSync(zip)) await download('https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip', zip);
      const tmp = path.join(toolchainDir, 'cmdline-tmp');
      fs.rmSync(tmp, { recursive: true, force: true });
      extractZip(zip, tmp);
      const inner = findDir(tmp, 'cmdline-tools') || tmp;
      fs.mkdirSync(path.dirname(cmdlineRoot), { recursive: true });
      fs.rmSync(cmdlineRoot, { recursive: true, force: true });
      fs.renameSync(inner, cmdlineRoot);
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.rmSync(zip, { force: true });
    }
    const env = toolEnv(toolchainDir, sdk);
    const sdkmanager = path.join(cmdlineRoot, 'bin', 'sdkmanager.bat');
    const qq = (s) => `"${String(s)}"`;
    const sdkLine = (a) => '"' + qq(sdkmanager) + ' ' + a.map(qq).join(' ') + '"';
    runCmdLine(sdkLine(['--sdk_root=' + sdk, '--licenses']), { input: 'y\n'.repeat(40), env });
    runCmdLine(sdkLine(['--sdk_root=' + sdk, 'platforms;android-35', 'build-tools;35.0.0']), { input: 'y\n'.repeat(40), env });
  }
}

function runCmdLine(cmdLine, opts = {}) {
  console.log(`> ${cmdLine}`);
  const r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine], {
    cwd: ROOT, stdio: ['pipe', 'inherit', 'inherit'], windowsVerbatimArguments: true, ...opts,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`Command exited with code ${r.status}: ${cmdLine.slice(0, 120)}`);
  return r;
}

function findJdk() {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME);
  const inToolchain = findFile(path.join(toolchainDir, 'jdk'), isWin ? 'javac.exe' : 'javac', 4);
  if (inToolchain) candidates.push(path.resolve(path.dirname(inToolchain), '..'));
  for (const c of candidates) if (c && fs.existsSync(exe(path.join(c, 'bin'), 'javac'))) return c;
  return null;
}

function toolEnv(jdkHome, sdk) {
  const env = { ...process.env };
  if (jdkHome) {
    env.JAVA_HOME = jdkHome;
    env.PATH = `${path.join(jdkHome, 'bin')}${path.delimiter}${env.PATH || ''}`;
  }
  if (sdk) {
    env.ANDROID_SDK_ROOT = sdk;
    env.ANDROID_HOME = sdk;
  }
  return env;
}

async function main() {
  if (!isWin) console.warn('Note: this build script targets Windows hosts (the APK itself runs on any Android device).');

  let jdkHome = findJdk();
  let sdk = resolveSdk();
  if ((!jdkHome || !findBuildTools(sdk) || !findPlatformJar(sdk)) && bootstrap) {
    await bootstrapToolchain();
    jdkHome = findJdk();
    sdk = resolveSdk();
  }
  if (!jdkHome) throw new Error(`No JDK found. Install JDK 17+ and set JAVA_HOME, pass --toolchain <dir>, or run with --bootstrap (searched ${toolchainDir}).`);
  const env = toolEnv(jdkHome, sdk);
  // Resolve again with env (supports SDK set through ANDROID_SDK_ROOT/ANDROID_HOME).
  sdk = sdk && fs.existsSync(sdk) ? sdk : resolveSdk();
  const buildTools = findBuildTools(sdk);
  const androidJar = findPlatformJar(sdk);
  if (!buildTools || !androidJar) {
    throw new Error(`Android SDK build-tools + platform not found under ${sdk}. Install "platforms;android-35" and "build-tools;35.0.0" with sdkmanager, or run with --bootstrap.`);
  }
  console.log(`JDK: ${jdkHome}`);
  console.log(`Android SDK: ${sdk}`);
  console.log(`Build tools: ${path.basename(buildTools)} | platform jar: ${path.basename(path.dirname(androidJar))}`);

  fs.rmSync(BUILD, { recursive: true, force: true });
  fs.mkdirSync(BUILD, { recursive: true });
  const resZip = path.join(BUILD, 'res.zip');
  const classesDir = path.join(BUILD, 'classes');
  const dexDir = path.join(BUILD, 'dex');
  fs.mkdirSync(classesDir, { recursive: true });
  fs.mkdirSync(dexDir, { recursive: true });

  // 1. Compile resources.
  run(exe(buildTools, 'aapt2'), ['compile', '--dir', path.join(ANDROID, 'res'), '-o', resZip], { env });

  // 2. Compile Java.
  const srcDir = path.join(ANDROID, 'src');
  const javaFiles = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.java')) javaFiles.push(p);
    }
  })(srcDir);
  run(exe(path.join(jdkHome, 'bin'), 'javac'), [
    '-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options',
    '-bootclasspath', androidJar, '-classpath', androidJar,
    '-d', classesDir, ...javaFiles,
  ], { env });

  // 3. Dex (call d8.jar directly through java, avoiding .bat quoting issues with spaces in paths).
  const classFiles = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.class')) classFiles.push(p);
    }
  })(classesDir);
  const javaExe = exe(path.join(jdkHome, 'bin'), 'java');
  const d8Jar = findJar(buildTools, 'd8.jar');
  const apksignerJar = findJar(buildTools, 'apksigner.jar');
  run(javaExe, ['-Xmx1024M', '-cp', d8Jar, 'com.android.tools.r8.D8', '--release', '--lib', androidJar, '--min-api', '24', '--output', dexDir, ...classFiles], { env });

  // 4. Link resources + assets into a base APK.
  const baseApk = path.join(BUILD, 'base.apk');
  run(exe(buildTools, 'aapt2'), [
    'link', '-o', baseApk,
    '-I', androidJar,
    '--manifest', path.join(ANDROID, 'AndroidManifest.xml'),
    '-R', resZip,
    '-A', path.join(ANDROID, 'assets'),
    '--min-sdk-version', '24', '--target-sdk-version', '34',
    '--version-code', VERSION_CODE, '--version-name', VERSION,
    '--auto-add-overlay',
  ], { env });

  // 5. Add classes.dex (jar can update a zip in place).
  run(exe(path.join(jdkHome, 'bin'), 'jar'), ['--update', '--file', baseApk, '-C', dexDir, 'classes.dex'], { env });

  // 6. Align.
  const alignedApk = path.join(BUILD, 'aligned.apk');
  run(exe(buildTools, 'zipalign'), ['-f', '4', baseApk, alignedApk], { env });

  // 7. Sign (debug keystore by default; override with RENDERFLOW_KEYSTORE / _KEY_ALIAS / _STORE_PASS / _KEY_PASS).
  //    The default keystore lives outside android/build so rebuilds keep the same signature (in-place app updates).
  const keystore = process.env.RENDERFLOW_KEYSTORE || path.join(toolchainDir, 'renderflow-debug.keystore');
  const ksPass = process.env.RENDERFLOW_STORE_PASS || 'android';
  const keyAlias = process.env.RENDERFLOW_KEY_ALIAS || 'renderflow';
  const keyPass = process.env.RENDERFLOW_KEY_PASS || ksPass;
  if (!fs.existsSync(keystore)) {
    run(exe(path.join(jdkHome, 'bin'), 'keytool'), [
      '-genkeypair', '-keystore', keystore, '-storepass', ksPass, '-keypass', keyPass,
      '-alias', keyAlias, '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
      '-dname', 'CN=RenderFlow AI, OU=Team Titans, O=SNS College of Technology, L=Coimbatore, C=IN',
    ], { env });
  }
  const unsignedName = `RenderFlow-AI-${VERSION}.apk`;
  const outPath = path.resolve(outArg || path.join(ROOT, 'release', unsignedName));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  run(javaExe, [
    '-Xmx1024M', '-jar', apksignerJar,
    'sign', '--ks', keystore, '--ks-pass', `pass:${ksPass}`, '--key-pass', `pass:${keyPass}`,
    '--ks-key-alias', keyAlias, '--out', outPath, alignedApk,
  ], { env });

  // 8. Verify + report.
  run(javaExe, ['-jar', apksignerJar, 'verify', '--verbose', outPath], { env });
  const badging = spawnSync(exe(buildTools, 'aapt2'), ['dump', 'badging', outPath], { env, encoding: 'utf8' });
  if (badging.status === 0) {
    const lines = badging.stdout.split(/\r?\n/).filter((l) => /^(package|application-label|sdkVersion|targetSdkVersion|uses-permission)/.test(l));
    console.log(lines.join('\n'));
  }
  console.log(`\nBuilt APK: ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(0)} KB)`);
  console.log(`Install with: adb install -r "${outPath}"  (or copy to the phone and open it)`);
}

main().catch((e) => { console.error(`\nBuild failed: ${e.message}`); process.exit(1); });
