import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawn, execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const APP_VERSION = rootPkg.version;
const SFX_MAGIC = 'CSFX1500';
const installerDir = path.join(root, 'packages', 'installer');

function findRcedit() {
  const candidates = [
    path.join(root, 'scripts', 'bin', 'rcedit-x64.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'hermes', 'hermes-agent', 'apps', 'desktop', 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign', '165995127', 'rcedit-x64.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign', '231205591', 'rcedit-x64.exe'),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('error', reject);
    rs.on('data', (chunk) => hash.update(chunk));
    rs.on('end', () => resolve(hash.digest()));
  });
}

async function verifyAssetChecksums() {
  const csPath = path.join(root, 'assets', 'bin', 'checksums.json');
  if (!fs.existsSync(csPath)) return;
  const manifest = JSON.parse(fs.readFileSync(csPath, 'utf8'));
  const files = manifest.files || {};

  // Strictly verify external official binaries (playit.exe, ciadpi.exe)
  for (const name of ['playit.exe', 'ciadpi.exe']) {
    const full = path.join(root, 'assets', 'bin', name);
    if (!fs.existsSync(full)) {
      throw new Error(`Отсутствует обязательный бинарник assets/bin/${name}`);
    }
    const meta = files[name];
    if (meta && meta.sha256) {
      const actual = (await sha256File(full)).toString('hex');
      if (actual !== meta.sha256) {
        throw new Error(`SHA-256 mismatch для assets/bin/${name}: ${actual} != ${meta.sha256}`);
      }
      console.log(`  ✓ SHA-256 OK: ${name} (${actual.slice(0, 12)}…)`);
    }
  }

  // Refresh craft-sphere-cli.exe hash if rebuilt by fix-rust
  const cliPath = path.join(root, 'assets', 'bin', 'craft-sphere-cli.exe');
  if (fs.existsSync(cliPath)) {
    const stat = fs.statSync(cliPath);
    const cliHex = (await sha256File(cliPath)).toString('hex');
    files['craft-sphere-cli.exe'] = {
      version: APP_VERSION,
      source: 'local:packages/rust-core',
      size: stat.size,
      sha256: cliHex,
    };
    manifest.files = files;
    manifest.updatedAt = new Date().toISOString();
    fs.writeFileSync(csPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log(`  ✓ checksums.json обновлён для craft-sphere-cli.exe (${cliHex.slice(0, 12)}…)`);
  }
}

async function createTarZstStream(sourceDir, outFile) {
  // Stream GNU tar directly from System32 tar.exe into Node 26 native zstd compressor (zero full-RAM buffer!)
  const tarExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  if (!fs.existsSync(tarExe)) {
    throw new Error(`tar.exe не найден: ${tarExe}`);
  }
  const tarProc = spawn(tarExe, ['--format=ustar', '-cf', '-', '-C', sourceDir, '.'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let tarErr = '';
  tarProc.stderr.on('data', (d) => {
    tarErr += d.toString();
  });

  const zstd = zlib.createZstdCompress({
    params: {
      [zlib.constants.ZSTD_c_compressionLevel]: 15,
    },
  });
  const hash = crypto.createHash('sha256');
  const outStream = fs.createWriteStream(outFile);
  let payloadLen = 0n;

  zstd.on('data', (chunk) => {
    hash.update(chunk);
    payloadLen += BigInt(chunk.length);
  });

  const pipePromise = pipeline(tarProc.stdout, zstd, outStream);
  const exitPromise = new Promise((resolve, reject) => {
    tarProc.on('error', reject);
    tarProc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`tar.exe exited with code ${code}: ${tarErr}`));
    });
  });

  await Promise.all([pipePromise, exitPromise]);
  return { payloadLen, sha256: hash.digest() };
}

async function main() {
  console.log(`[Installer] Building CraftSphere Setup v${APP_VERSION} (${SFX_MAGIC})...`);
  await verifyAssetChecksums();

  const cargoBin = fs.existsSync('C:\\Users\\kotpe\\.cargo\\bin\\cargo.exe')
    ? 'C:\\Users\\kotpe\\.cargo\\bin\\cargo.exe'
    : 'cargo';
  const env = { ...process.env };
  env.PATH = `C:\\Users\\kotpe\\.cargo\\bin;C:\\Users\\kotpe\\mingw-binutils\\mingw64\\bin;${env.PATH || ''}`;

  console.log('[Installer] Building Rust SFX stub + CraftSphere-Uninstall.exe...');
  execFileSync(cargoBin, ['build', '--release', '--bins'], {
    cwd: installerDir,
    stdio: 'inherit',
    env,
  });

  const stubExe = path.join(installerDir, 'target', 'release', 'craftsphere-installer.exe');
  const uninstallerExe = path.join(installerDir, 'target', 'release', 'CraftSphere-Uninstall.exe');
  if (!fs.existsSync(stubExe)) throw new Error(`Не найден stub: ${stubExe}`);
  if (!fs.existsSync(uninstallerExe)) throw new Error(`Не найден uninstaller: ${uninstallerExe}`);

  const iconIco = path.join(root, 'assets', 'icon.ico');
  const rceditPath = findRcedit();
  if (rceditPath && fs.existsSync(iconIco)) {
    console.log('[Installer] Embedding icon & VersionInfo via rcedit-x64...');
    for (const [bin, desc] of [
      [stubExe, `CraftSphere ${APP_VERSION} Setup`],
      [uninstallerExe, `CraftSphere ${APP_VERSION} Uninstaller`],
    ]) {
      execFileSync(rceditPath, [
        bin,
        '--set-icon', iconIco,
        '--set-version-string', 'ProductName', 'CraftSphere',
        '--set-version-string', 'FileDescription', desc,
        '--set-version-string', 'CompanyName', 'CraftSphere Team',
        '--set-file-version', APP_VERSION,
        '--set-product-version', APP_VERSION,
      ], { stdio: 'inherit' });
    }
  } else {
    console.warn('[Installer] WARNING: rcedit-x64.exe не найден.');
  }

  const releaseSrc = path.join(root, 'release', 'CraftSphere-win32-x64');
  if (!fs.existsSync(releaseSrc)) {
    throw new Error(`Не найдена папка релиза: ${releaseSrc}. Сначала запустите scripts/bundle-exe.mjs`);
  }

  // Copy freshly built & icon-patched CraftSphere-Uninstall.exe into release dir
  fs.copyFileSync(uninstallerExe, path.join(releaseSrc, 'CraftSphere-Uninstall.exe'));

  // Make sure CraftSphere.exe has icon & VersionInfo
  const appExe = path.join(releaseSrc, 'CraftSphere.exe');
  if (rceditPath && fs.existsSync(iconIco) && fs.existsSync(appExe)) {
    execFileSync(rceditPath, [
      appExe,
      '--set-icon', iconIco,
      '--set-version-string', 'ProductName', 'CraftSphere',
      '--set-version-string', 'FileDescription', 'CraftSphere Studio',
      '--set-version-string', 'CompanyName', 'CraftSphere Team',
      '--set-file-version', APP_VERSION,
      '--set-product-version', APP_VERSION,
    ], { stdio: 'inherit' });
  }

  // Ensure no obsolete RadminVPN.exe inside releaseSrc
  const oldRadmin = path.join(releaseSrc, 'installers', 'RadminVPN.exe');
  if (fs.existsSync(oldRadmin)) {
    fs.unlinkSync(oldRadmin);
    const instDir = path.dirname(oldRadmin);
    if (fs.readdirSync(instDir).length === 0) fs.rmdirSync(instDir);
  }

  // Remove old CraftSphere-Setup-1.4.0.exe / 1.4.1.exe
  for (const f of fs.readdirSync(path.join(root, 'release'))) {
    if (/^CraftSphere-Setup-1\.4\.\d+\.exe$/i.test(f)) {
      fs.unlinkSync(path.join(root, 'release', f));
      console.log(`  ✓ Удалён устаревший ${f}`);
    }
  }

  // Stream tar + zstd payload (zero full-archive RAM usage)
  const payloadFile = path.join(root, 'release', 'craftsphere-payload.tar.zst');
  if (fs.existsSync(payloadFile)) fs.unlinkSync(payloadFile);

  console.log('[Installer] Streaming TAR + ZSTD (level 15)...');
  const t0 = Date.now();
  const { payloadLen, sha256 } = await createTarZstStream(releaseSrc, payloadFile);
  const packSec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`  ✓ Payload: ${(Number(payloadLen) / 1048576).toFixed(2)} МиБ за ${packSec}с (sha256=${sha256.toString('hex').slice(0, 16)}…)`);

  const outSetup = path.join(root, 'release', `CraftSphere-Setup-${APP_VERSION}.exe`);
  const tmpSetup = outSetup + '.tmp';
  if (fs.existsSync(tmpSetup)) fs.unlinkSync(tmpSetup);

  const outStream = fs.createWriteStream(tmpSetup);
  await pipeline(fs.createReadStream(stubExe), outStream, { end: false });
  await pipeline(fs.createReadStream(payloadFile), outStream, { end: false });

  // 48-byte trailer: [u64 payloadLen LE][32B sha256][8B CSFX1500]
  const trailer = Buffer.alloc(48);
  trailer.writeBigUInt64LE(payloadLen, 0);
  sha256.copy(trailer, 8);
  Buffer.from(SFX_MAGIC, 'ascii').copy(trailer, 40);

  await new Promise((resolve, reject) => {
    outStream.write(trailer, (err) => {
      if (err) reject(err);
      else outStream.end(resolve);
    });
  });

  if (fs.existsSync(outSetup)) fs.unlinkSync(outSetup);
  fs.renameSync(tmpSetup, outSetup);
  fs.unlinkSync(payloadFile);

  const setupSize = fs.statSync(outSetup).size;
  const setupSha = (await sha256File(outSetup)).toString('hex');
  console.log(`\n======================================================`);
  console.log(`✓ Сборка установщика завершена:`);
  console.log(`  Файл:   ${outSetup}`);
  console.log(`  Размер: ${(setupSize / 1048576).toFixed(2)} МиБ (${setupSize} Б)`);
  console.log(`  SHA256: ${setupSha}`);
  console.log(`  Format: ${SFX_MAGIC} (tar+zstd, 48B trailer)`);
  console.log(`======================================================\n`);
}

main().catch((err) => {
  console.error('❌ Ошибка build-installer.mjs:', err);
  process.exit(1);
});
