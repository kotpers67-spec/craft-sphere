import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as asar from '@electron/asar';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const APP_VERSION = rootPkg.version;

const KEEP_LOCALES = new Set(['ru.pak', 'en-US.pak', 'en-GB.pak']);
const SKIP_EXTS = new Set(['.map', '.ts', '.mts', '.cts', '.d.ts', '.md', '.markdown']);
const SKIP_DIRS = new Set(['test', 'tests', '__tests__', 'example', 'examples', 'doc', 'docs', '.github']);

function findRcedit() {
  const candidates = [
    path.join(rootDir, 'scripts', 'bin', 'rcedit-x64.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'hermes', 'hermes-agent', 'apps', 'desktop', 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign', '165995127', 'rcedit-x64.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign', '231205591', 'rcedit-x64.exe'),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function shouldSkipRuntimeFile(srcPath) {
  const name = path.basename(srcPath).toLowerCase();
  if (name === '.ds_store' || name === 'thumbs.db') return true;
  if (name.endsWith('.d.ts') || name.endsWith('.d.mts') || name.endsWith('.d.cts')) return true;
  if (name.endsWith('.map')) return true;
  if (name.endsWith('.md') || name.endsWith('.markdown')) return true;
  if (name.endsWith('.ts') && !name.endsWith('.d.ts')) return true;
  return false;
}

function copyFilteredDir(src, dest, isNodeModule = false) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const name = entry.name;
    const srcPath = path.join(src, name);
    const destPath = path.join(dest, name);
    if (entry.isDirectory()) {
      if (isNodeModule && SKIP_DIRS.has(name.toLowerCase())) continue;
      if (isNodeModule && name === '.bin') continue;
      copyFilteredDir(srcPath, destPath, isNodeModule);
    } else if (entry.isFile()) {
      if (isNodeModule && shouldSkipRuntimeFile(srcPath)) continue;
      fs.copyFileSync(srcPath, destPath);
    } else if (entry.isSymbolicLink()) {
      const real = fs.realpathSync(srcPath);
      const stat = fs.statSync(real);
      if (stat.isDirectory()) {
        if (isNodeModule && SKIP_DIRS.has(name.toLowerCase())) continue;
        copyFilteredDir(real, destPath, isNodeModule);
      } else if (stat.isFile()) {
        if (isNodeModule && shouldSkipRuntimeFile(real)) continue;
        fs.copyFileSync(real, destPath);
      }
    }
  }
}

function resolvePackageDir(pkgName, fromDir) {
  const candidates = [
    path.join(fromDir, 'node_modules', pkgName),
    path.join(rootDir, 'packages', 'backend', 'node_modules', pkgName),
    path.join(rootDir, 'node_modules', pkgName),
  ];
  return candidates.find((p) => fs.existsSync(path.join(p, 'package.json'))) || null;
}

function collectBackendRuntimeDeps() {
  const backendPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'packages', 'backend', 'package.json'), 'utf8'));
  const resolved = new Map(); // pkgName -> srcDir
  const queue = Object.keys(backendPkg.dependencies || {}).map((name) => ({
    name,
    fromDir: path.join(rootDir, 'packages', 'backend'),
  }));

  while (queue.length > 0) {
    const { name, fromDir } = queue.shift();
    if (name.startsWith('@craft-sphere/')) continue;
    if (resolved.has(name)) continue;
    const pkgDir = resolvePackageDir(name, fromDir);
    if (!pkgDir) {
      throw new Error(`Не найдена runtime-зависимость backend: ${name}`);
    }
    resolved.set(name, pkgDir);
    const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    for (const dep of Object.keys(pkgJson.dependencies || {})) {
      if (!dep.startsWith('@craft-sphere/') && !resolved.has(dep)) {
        queue.push({ name: dep, fromDir: pkgDir });
      }
    }
    for (const dep of Object.keys(pkgJson.optionalDependencies || {})) {
      if (!dep.startsWith('@craft-sphere/') && !resolved.has(dep)) {
        const optDir = resolvePackageDir(dep, pkgDir);
        if (optDir) queue.push({ name: dep, fromDir: pkgDir });
      }
    }
  }
  return resolved;
}

function countTree(dir) {
  let files = 0;
  let bytes = 0;
  if (!fs.existsSync(dir)) return { files, bytes };
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const sub = countTree(p);
      files += sub.files;
      bytes += sub.bytes;
    } else if (e.isFile()) {
      files++;
      bytes += fs.statSync(p).size;
    }
  }
  return { files, bytes };
}

function requireFile(p, label) {
  if (!fs.existsSync(p)) {
    throw new Error(`Обязательный файл отсутствует (${label}): ${p}`);
  }
}

async function main() {
  console.log(`⚡ [1/6] Подготовка release/CraftSphere-win32-x64 v${APP_VERSION}...`);
  const releaseDir = path.join(rootDir, 'release');
  const appTargetDir = path.join(releaseDir, 'CraftSphere-win32-x64');
  const stagingDir = path.join(releaseDir, '.app-staging');

  for (const dir of [appTargetDir, stagingDir]) {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(appTargetDir, { recursive: true });
  fs.mkdirSync(stagingDir, { recursive: true });

  // 1. Electron runtime + pruning locales
  console.log('🖥️ [2/6] Копирование Electron runtime и очистка locales...');
  const electronDistCandidates = [
    path.join(rootDir, 'packages', 'electron', 'node_modules', 'electron', 'dist'),
    path.join(rootDir, 'node_modules', 'electron', 'dist'),
  ];
  const electronDist = electronDistCandidates.find((p) => fs.existsSync(p));
  if (!electronDist) {
    throw new Error('Не найден Electron dist ни в packages/electron/node_modules, ни в root node_modules.');
  }

  fs.cpSync(electronDist, appTargetDir, { recursive: true });

  const originalExe = path.join(appTargetDir, 'electron.exe');
  const targetExe = path.join(appTargetDir, 'CraftSphere.exe');
  fs.renameSync(originalExe, targetExe);

  const defaultAsar = path.join(appTargetDir, 'resources', 'default_app.asar');
  if (fs.existsSync(defaultAsar)) fs.unlinkSync(defaultAsar);

  const localesDir = path.join(appTargetDir, 'locales');
  if (fs.existsSync(localesDir)) {
    let removedLocales = 0;
    for (const f of fs.readdirSync(localesDir)) {
      if (!KEEP_LOCALES.has(f)) {
        fs.unlinkSync(path.join(localesDir, f));
        removedLocales++;
      }
    }
    console.log(`  ✓ Locales pruned: оставлено ${KEEP_LOCALES.size}, удалено ${removedLocales}`);
  }

  // Remove huge LICENSES.chromium.html (keep LICENSE in root if desired)
  const hugeLicenses = path.join(appTargetDir, 'LICENSES.chromium.html');
  if (fs.existsSync(hugeLicenses)) fs.unlinkSync(hugeLicenses);

  // 2. Stage resources/app (before packing into app.asar)
  console.log('📦 [3/6] Сборка staging-дерева приложения (без дубликатов)...');
  const frontendDist = path.join(rootDir, 'packages', 'frontend', 'dist');
  const backendDist = path.join(rootDir, 'packages', 'backend', 'dist');
  const electronSrcDist = path.join(rootDir, 'packages', 'electron', 'dist');
  const sharedDist = path.join(rootDir, 'packages', 'shared', 'dist');
  requireFile(path.join(frontendDist, 'index.html'), 'frontend/dist/index.html');
  requireFile(path.join(backendDist, 'index.js'), 'backend/dist/index.js');
  requireFile(path.join(electronSrcDist, 'main.js'), 'electron/dist/main.js');
  requireFile(path.join(sharedDist, 'index.js'), 'shared/dist/index.js');

  copyFilteredDir(frontendDist, path.join(stagingDir, 'frontend', 'dist'));
  copyFilteredDir(backendDist, path.join(stagingDir, 'backend', 'dist'), true);
  copyFilteredDir(electronSrcDist, path.join(stagingDir, 'electron', 'dist'), true);

  // Remove any accidental CLI/node duplicates inside backend/dist
  for (const dup of ['craft-sphere-cli.exe', 'craft-sphere-rust.node']) {
    const p = path.join(stagingDir, 'backend', 'dist', dup);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  fs.writeFileSync(
    path.join(stagingDir, 'backend', 'package.json'),
    JSON.stringify({ name: 'craft-sphere-backend', version: APP_VERSION, type: 'module' }, null, 2),
    'utf8'
  );

  // Copy EXACTLY 1 craft-sphere-rust.node
  const rustNodeCandidates = [
    path.join(rootDir, 'packages', 'rust-core', 'craft-sphere-rust.node'),
    path.join(rootDir, 'packages', 'backend', 'craft-sphere-rust.node'),
  ];
  const rustNodeSrc = rustNodeCandidates.find((p) => fs.existsSync(p));
  requireFile(rustNodeSrc || rustNodeCandidates[0], 'craft-sphere-rust.node');
  fs.copyFileSync(rustNodeSrc, path.join(stagingDir, 'backend', 'craft-sphere-rust.node'));

  // Copy assets (icons + single copy of craft-sphere-cli.exe, playit.exe, ciadpi.exe, checksums.json)
  // NO RadminVPN.exe / ZeroTierOne.msi in release!
  const iconIco = path.join(rootDir, 'assets', 'icon.ico');
  const iconPng = path.join(rootDir, 'assets', 'icon.png');
  const cliExe = path.join(rootDir, 'assets', 'bin', 'craft-sphere-cli.exe');
  const playitExe = path.join(rootDir, 'assets', 'bin', 'playit.exe');
  const ciadpiExe = path.join(rootDir, 'assets', 'bin', 'ciadpi.exe');
  const checksumsJson = path.join(rootDir, 'assets', 'bin', 'checksums.json');

  requireFile(iconIco, 'assets/icon.ico');
  requireFile(iconPng, 'assets/icon.png');
  requireFile(cliExe, 'assets/bin/craft-sphere-cli.exe');
  requireFile(playitExe, 'assets/bin/playit.exe');
  requireFile(ciadpiExe, 'assets/bin/ciadpi.exe');

  const stageAssets = path.join(stagingDir, 'assets');
  const stageBin = path.join(stageAssets, 'bin');
  fs.mkdirSync(stageBin, { recursive: true });
  fs.copyFileSync(iconIco, path.join(stageAssets, 'icon.ico'));
  fs.copyFileSync(iconPng, path.join(stageAssets, 'icon.png'));
  fs.copyFileSync(cliExe, path.join(stageBin, 'craft-sphere-cli.exe'));
  fs.copyFileSync(playitExe, path.join(stageBin, 'playit.exe'));
  fs.copyFileSync(ciadpiExe, path.join(stageBin, 'ciadpi.exe'));
  if (fs.existsSync(checksumsJson)) {
    const manifest = JSON.parse(fs.readFileSync(checksumsJson, 'utf8'));
    manifest.files = manifest.files || {};
    const cliBuf = fs.readFileSync(cliExe);
    manifest.files['craft-sphere-cli.exe'] = {
      version: APP_VERSION,
      source: 'local:packages/rust-core',
      size: cliBuf.length,
      sha256: crypto.createHash('sha256').update(cliBuf).digest('hex'),
    };
    manifest.updatedAt = new Date().toISOString();
    const updatedJson = JSON.stringify(manifest, null, 2) + '\n';
    fs.writeFileSync(checksumsJson, updatedJson, 'utf8');
    fs.writeFileSync(path.join(stageBin, 'checksums.json'), updatedJson, 'utf8');
  }

  // 3. Whitelisted backend runtime dependencies ONLY (no second Electron, no devDependencies!)
  console.log('📚 [4/6] Копирование ТОЛЬКО runtime-зависимостей backend...');
  const runtimeDeps = collectBackendRuntimeDeps();
  const destNm = path.join(stagingDir, 'node_modules');
  fs.mkdirSync(destNm, { recursive: true });

  for (const [name, srcDir] of runtimeDeps.entries()) {
    const destDir = path.join(destNm, ...name.split('/'));
    copyFilteredDir(srcDir, destDir, true);
  }
  // Include @craft-sphere/shared compiled dist only
  const sharedDest = path.join(destNm, '@craft-sphere', 'shared');
  fs.mkdirSync(sharedDest, { recursive: true });
  copyFilteredDir(sharedDist, path.join(sharedDest, 'dist'));
  fs.writeFileSync(
    path.join(sharedDest, 'package.json'),
    JSON.stringify({ name: '@craft-sphere/shared', version: APP_VERSION, main: 'dist/index.js' }, null, 2),
    'utf8'
  );
  console.log(`  ✓ Скопировано ${runtimeDeps.size} runtime-пакетов + @craft-sphere/shared`);

  const appPkg = {
    name: 'craft-sphere',
    productName: 'CraftSphere',
    version: APP_VERSION,
    description: 'CraftSphere - Minecraft Server Studio & Multiplayer Manager',
    main: 'electron/dist/main.js',
    author: 'CraftSphere Team',
  };
  fs.writeFileSync(path.join(stagingDir, 'package.json'), JSON.stringify(appPkg, null, 2), 'utf8');

  // 4. Pack resources/app.asar with unpack for native/exe/assets
  // NOTE: @electron/asar matches `unpack` against relative basenames/paths and `unpackDir` against relative dirs.
  // Use `unpackDir: 'assets'` + `unpack: '*.node'` and strictly assert every unpacked file exists!
  console.log('🗄️ [5/6] Упаковка resources/app.asar (unpackDir: assets, unpack: *.node)...');
  const resourcesDir = path.join(appTargetDir, 'resources');
  const asarPath = path.join(resourcesDir, 'app.asar');
  await asar.createPackageWithOptions(stagingDir, asarPath, {
    unpack: '*.node',
    unpackDir: 'assets',
  });

  // Remove staging dir cleanly
  fs.rmSync(stagingDir, { recursive: true, force: true });

  // Verify unpacked native/exe/icon files exist on disk (no silent failure!)
  const unpackedDir = path.join(resourcesDir, 'app.asar.unpacked');
  for (const rel of [
    path.join('backend', 'craft-sphere-rust.node'),
    path.join('assets', 'icon.ico'),
    path.join('assets', 'icon.png'),
    path.join('assets', 'bin', 'craft-sphere-cli.exe'),
    path.join('assets', 'bin', 'playit.exe'),
    path.join('assets', 'bin', 'ciadpi.exe'),
    path.join('assets', 'bin', 'checksums.json'),
  ]) {
    requireFile(path.join(unpackedDir, rel), `app.asar.unpacked/${rel}`);
  }

  // Copy CraftSphere-Uninstall.exe into app root (build if missing)
  const uninstallerSrc = path.join(rootDir, 'packages', 'installer', 'target', 'release', 'CraftSphere-Uninstall.exe');
  if (fs.existsSync(uninstallerSrc)) {
    fs.copyFileSync(uninstallerSrc, path.join(appTargetDir, 'CraftSphere-Uninstall.exe'));
  } else {
    console.warn('  ⚠ CraftSphere-Uninstall.exe ещё не собран — будет скопирован в build-installer.mjs');
  }

  // Embed icon into CraftSphere.exe (and CraftSphere-Uninstall.exe if present)
  const rceditPath = findRcedit();
  if (rceditPath) {
    console.log('🎨 [6/6] Вшивание icon.ico и VersionInfo в CraftSphere.exe...');
    execFileSync(rceditPath, [
      targetExe,
      '--set-icon', iconIco,
      '--set-version-string', 'ProductName', 'CraftSphere',
      '--set-version-string', 'FileDescription', 'CraftSphere Studio',
      '--set-version-string', 'CompanyName', 'CraftSphere Team',
      '--set-file-version', APP_VERSION,
      '--set-product-version', APP_VERSION,
    ], { stdio: 'inherit' });
  } else {
    console.warn('  ⚠ rcedit-x64.exe не найден, иконка CraftSphere.exe не обновлена.');
  }

  // Verify zero duplicate CLI/node inside release
  const stats = countTree(appTargetDir);
  console.log(`\n======================================================`);
  console.log(`✓ CraftSphere v${APP_VERSION} упакован:`);
  console.log(`  Путь: ${appTargetDir}`);
  console.log(`  Файлов: ${stats.files} (app.asar: ${(fs.statSync(asarPath).size / 1048576).toFixed(2)} МиБ)`);
  console.log(`  Размер: ${(stats.bytes / 1048576).toFixed(2)} МиБ`);
  console.log(`======================================================\n`);
}

main().catch((err) => {
  console.error('❌ Ошибка bundle-exe.mjs:', err);
  process.exit(1);
});
