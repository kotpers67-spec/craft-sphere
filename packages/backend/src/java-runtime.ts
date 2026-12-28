import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';

const execFileAsync = promisify(execFile);
const JAVA_CACHE_TTL_MS = 5 * 60 * 1000;
const USER_AGENT = 'CraftSphere/1.5.0';
const JAVA_BIN_NAME = process.platform === 'win32' ? 'java.exe' : 'java';

const javaResolveCache = new Map<RequiredJavaVersion, { expiresAt: number; result: { path: string; detectedVersion: number; found: boolean; compatible: boolean } }>();

export function invalidateJavaCache(): void {
  javaResolveCache.clear();
}

export type RequiredJavaVersion = 8 | 17 | 21;

export interface JavaInstallProgress {
  version: number;
  percent: number;
  status: 'idle' | 'downloading' | 'extracting' | 'completed' | 'error';
  message: string;
}

let currentJavaInstallProgress: JavaInstallProgress = {
  version: 0,
  percent: 0,
  status: 'idle',
  message: '',
};

export function getJavaInstallProgress(): JavaInstallProgress {
  return currentJavaInstallProgress;
}

function getManagedRuntimeRoot(): string {
  const baseDir = process.env.CRAFTSPHERE_DATA_DIR
    ? path.resolve(process.env.CRAFTSPHERE_DATA_DIR)
    : process.cwd();
  return path.resolve(baseDir, 'runtime');
}

function findManagedJavaExe(targetVersion: number): string | null {
  const versionDir = path.join(getManagedRuntimeRoot(), `java-${targetVersion}`);
  if (!fs.existsSync(versionDir)) return null;
  const directExe = path.join(versionDir, 'bin', JAVA_BIN_NAME);
  if (fs.existsSync(directExe)) return directExe;
  try {
    const entries = fs.readdirSync(versionDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const nestedExe = path.join(versionDir, entry.name, 'bin', JAVA_BIN_NAME);
      if (fs.existsSync(nestedExe)) return nestedExe;
    }
  } catch {}
  return null;
}

const activeInstalls = new Map<RequiredJavaVersion, Promise<{ success: boolean; path?: string; message: string }>>();

export async function installJavaRuntime(
  version: RequiredJavaVersion
): Promise<{ success: boolean; path?: string; message: string }> {
  const inflight = activeInstalls.get(version);
  if (inflight) {
    return inflight;
  }

  const job = installJavaRuntimeInternal(version).finally(() => {
    activeInstalls.delete(version);
  });
  activeInstalls.set(version, job);
  return job;
}

async function downloadWithCurl(
  url: string,
  zipPath: string,
  version: RequiredJavaVersion
): Promise<void> {
  const expectedApproxBytes = 46 * 1024 * 1024;
  let timer: NodeJS.Timeout | null = null;

  try {
    timer = setInterval(() => {
      try {
        if (fs.existsSync(zipPath)) {
          const size = fs.statSync(zipPath).size;
          const pct = Math.min(95, Math.max(5, Math.round((size / expectedApproxBytes) * 95)));
          currentJavaInstallProgress = {
            version,
            percent: pct,
            status: 'downloading',
            message: `Скачивание Java ${version} (curl): ${pct}%`,
          };
        }
      } catch {}
    }, 400);

    await execFileAsync(
      'curl.exe',
      [
        '-fL',
        '--retry', '2',
        '--connect-timeout', '20',
        '--max-time', '300',
        '-A', USER_AGENT,
        '-o', zipPath,
        url,
      ],
      { timeout: 310_000 }
    );
  } finally {
    if (timer) clearInterval(timer);
  }
}

async function fetchAdoptiumMetadata(version: RequiredJavaVersion): Promise<{ url: string; sha256?: string }> {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
  const osName = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
  const fallbackUrl = `https://api.adoptium.net/v3/binary/latest/${version}/ga/${osName}/${arch}/jre/hotspot/normal/eclipse`;
  try {
    const metaUrl = `https://api.adoptium.net/v3/assets/latest/${version}/hotspot?architecture=${arch}&image_type=jre&os=${osName}&vendor=eclipse`;
    const res = await fetch(metaUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const data = (await res.json()) as any[];
      const pkg = data?.[0]?.binary?.package;
      if (pkg?.link && typeof pkg.link === 'string') {
        return {
          url: pkg.link,
          sha256: typeof pkg.checksum === 'string' ? pkg.checksum.toLowerCase() : undefined,
        };
      }
    }
  } catch {}
  return { url: fallbackUrl };
}

async function verifySha256(filePath: string, expectedSha256: string): Promise<boolean> {
  const hash = crypto.createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const s = fs.createReadStream(filePath);
    s.on('data', (chunk) => hash.update(chunk));
    s.on('end', () => resolve());
    s.on('error', reject);
  });
  return hash.digest('hex').toLowerCase() === expectedSha256.toLowerCase();
}

async function downloadJavaArchive(
  url: string,
  zipPath: string,
  version: RequiredJavaVersion
): Promise<void> {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status}`);
    }

    const totalBytes = parseInt(res.headers.get('content-length') || '0', 10);
    let downloaded = 0;

    const tracker = new Transform({
      transform(chunk, _enc, cb) {
        downloaded += chunk.length;
        const pct = totalBytes > 0 ? Math.min(95, Math.round((downloaded / totalBytes) * 95)) : 50;
        currentJavaInstallProgress = {
          version,
          percent: pct,
          status: 'downloading',
          message: `Скачивание Java ${version}: ${pct}%`,
        };
        cb(null, chunk);
      },
    });

    await pipeline(Readable.fromWeb(res.body as any), tracker, fs.createWriteStream(zipPath));
  } catch (fetchErr: any) {
    try {
      if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    } catch {}
    currentJavaInstallProgress = {
      version,
      percent: 5,
      status: 'downloading',
      message: `Резервное скачивание Java ${version} через curl...`,
    };
    if (process.platform === 'win32') {
      await downloadWithCurl(url, zipPath, version);
    } else {
      throw fetchErr;
    }
  }

  if (!fs.existsSync(zipPath) || fs.statSync(zipPath).size < 10 * 1024 * 1024) {
    throw new Error(`Скачанный архив Java ${version} повреждён или пуст`);
  }
}

async function installJavaRuntimeInternal(
  version: RequiredJavaVersion
): Promise<{ success: boolean; path?: string; message: string }> {
  const targetDir = path.join(getManagedRuntimeRoot(), `java-${version}`);
  const existing = findManagedJavaExe(version);
  if (existing) {
    currentJavaInstallProgress = {
      version,
      percent: 100,
      status: 'completed',
      message: `Java ${version} уже установлена`,
    };
    return { success: true, path: existing, message: `Java ${version} уже установлена.` };
  }

  const { url, sha256 } = await fetchAdoptiumMetadata(version);

  currentJavaInstallProgress = {
    version,
    percent: 0,
    status: 'downloading',
    message: `Подключение к Eclipse Adoptium (Java ${version})...`,
  };

  const zipPath = path.join(targetDir, `temurin-jre-${version}.zip`);
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    await downloadJavaArchive(url, zipPath, version);

    if (sha256) {
      const valid = await verifySha256(zipPath, sha256);
      if (!valid) {
        throw new Error(`Контрольная сумма SHA-256 архива Java ${version} не совпала`);
      }
    }

    currentJavaInstallProgress = {
      version,
      percent: 96,
      status: 'extracting',
      message: `Распаковка Java ${version}...`,
    };

    if (process.platform === 'win32') {
      await execFileAsync('tar', ['-xf', zipPath, '-C', targetDir], { timeout: 120000 });
    } else {
      await execFileAsync('unzip', ['-q', '-o', zipPath, '-d', targetDir], { timeout: 120000 });
    }

    try {
      fs.unlinkSync(zipPath);
    } catch {}

    const javaExe = findManagedJavaExe(version);
    if (!javaExe) {
      throw new Error(`Не найден bin/${JAVA_BIN_NAME} после распаковки Java ${version}`);
    }

    invalidateJavaCache();
    currentJavaInstallProgress = {
      version,
      percent: 100,
      status: 'completed',
      message: `Java ${version} успешно установлена!`,
    };
    return { success: true, path: javaExe, message: `Java ${version} успешно установлена.` };
  } catch (err: any) {
    try {
      if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    } catch {}
    currentJavaInstallProgress = {
      version,
      percent: 0,
      status: 'error',
      message: err?.message || `Ошибка установки Java ${version}`,
    };
    return { success: false, message: currentJavaInstallProgress.message };
  }
}

export function getRequiredJavaVersion(gameVersion: string): RequiredJavaVersion {
  const clean = (gameVersion || '').trim();
  const match = clean.match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) {
    return 21;
  }
  const major = parseInt(match[1], 10);
  const minor = parseInt(match[2], 10);
  const patch = match[3] ? parseInt(match[3], 10) : 0;

  if (major === 1 && minor <= 16) {
    return 8; // <= 1.16.5
  }
  if (major === 1 && (minor < 20 || (minor === 20 && patch <= 4))) {
    return 17; // 1.17 - 1.20.4
  }
  return 21; // 1.20.5+ и 1.21+
}

export interface AdaptiveMemoryRecommendation {
  totalSystemMb: number;
  freeSystemMb: number;
  recommendedMb: number;
  minMb: number;
  maxMb: number;
  recommendedFlag: string;
  availableCpuCores: number;
}

export function getAdaptiveMemoryRecommendation(): AdaptiveMemoryRecommendation {
  const totalMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMb = Math.round(os.freemem() / (1024 * 1024));
  const cpuCores = os.cpus().length || 4;

  // Оставляем операционной системе минимум 2.5 ГБ
  const safeAvailableMb = Math.max(1024, totalMb - 2560);
  
  // Рекомендуемая память: половина безопасной памяти, но не менее 2 ГБ и не более 12 ГБ
  let recommendedMb = Math.min(safeAvailableMb, Math.max(2048, Math.round(safeAvailableMb * 0.6 / 1024) * 1024));
  if (recommendedMb < 2048) recommendedMb = 2048;

  const minMb = 1024;
  const maxMb = Math.max(2048, safeAvailableMb);

  const recommendedFlag = `${Math.round(recommendedMb / 1024)}G`;

  return {
    totalSystemMb: totalMb,
    freeSystemMb: freeMb,
    recommendedMb,
    minMb,
    maxMb,
    recommendedFlag,
    availableCpuCores: cpuCores,
  };
}

export function parseMemoryMb(memory: string | number | undefined): number {
  const raw = String(memory ?? '4G').trim().toUpperCase();
  const match = raw.match(/^(\d+(?:\.\d+)?)\s*(G|GB|M|MB)?$/);
  if (!match) return 4096;
  const num = parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0) return 4096;
  const unit = match[2] || (num <= 64 ? 'G' : 'M');
  return unit.startsWith('G') ? Math.round(num * 1024) : Math.round(num);
}

export function generateAikarFlags(memory: string, javaVersion: number, cpuThreads?: number): string[] {
  const maxMb = parseMemoryMb(memory);
  const normalizedXmx = `${maxMb}M`;
  const initialXms = maxMb >= 2048 ? '1024M' : '512M';

  const flags = [
    `-Xms${initialXms}`,
    `-Xmx${normalizedXmx}`,
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:G1NewSizePercent=30',
    '-XX:G1MaxNewSizePercent=40',
    '-XX:G1ReservePercent=20',
    '-XX:G1HeapWastePercent=5',
    '-XX:G1MixedGCCountTarget=4',
    '-XX:InitiatingHeapOccupancyPercent=15',
    '-XX:G1MixedGCLiveThresholdPercent=90',
    '-XX:G1RSetUpdatingPauseTimePercent=5',
    '-XX:SurvivorRatio=32',
    '-XX:+PerfDisableSharedMem',
    '-XX:MaxTenuringThreshold=1',
    '-Dusing.aikars.flags=https://mcflags.emc.gs',
    '-Daikars.new.flags=true',
    ...(javaVersion >= 17 ? ['-XX:+UseStringDeduplication'] : []),
  ];

  // Ограничение потоков и ядер процессора если задано
  if (cpuThreads && cpuThreads > 0) {
    flags.push(`-XX:ActiveProcessorCount=${cpuThreads}`);
    const parallelGc = Math.max(1, Math.min(cpuThreads, 4));
    flags.push(`-XX:ParallelGCThreads=${parallelGc}`);
    flags.push(`-XX:ConcGCThreads=${Math.max(1, Math.floor(parallelGc / 2))}`);
  }

  return flags;
}

export function resolveJavaExecutable(targetVersion: RequiredJavaVersion): { path: string; detectedVersion: number; found: boolean; compatible: boolean } {
  const cached = javaResolveCache.get(targetVersion);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const save = (res: { path: string; detectedVersion: number; found: boolean; compatible: boolean }) => {
    javaResolveCache.set(targetVersion, { expiresAt: Date.now() + JAVA_CACHE_TTL_MS, result: res });
    return res;
  };

  const candidates: string[] = [];

  // 0. Локально скачанная CraftSphere Java (runtime/java-{8,17,21})
  const managedExe = findManagedJavaExe(targetVersion);
  if (managedExe) {
    candidates.push(managedExe);
  }

  // 1. Специфичные переменные окружения
  if (process.env[`JAVA_HOME_${targetVersion}`]) {
    candidates.push(path.join(process.env[`JAVA_HOME_${targetVersion}`]!, 'bin', JAVA_BIN_NAME));
  }
  if (process.env.JAVA_HOME) {
    candidates.push(path.join(process.env.JAVA_HOME, 'bin', JAVA_BIN_NAME));
  }

  // 2. Стандартные каталоги установки Java на Windows / Linux / macOS
  if (process.platform === 'win32') {
    const programDirs = [
      process.env['ProgramFiles'],
      process.env['ProgramFiles(x86)'],
      'C:\\Program Files',
      'C:\\Program Files (x86)',
    ].filter(Boolean) as string[];

    const vendors = ['Eclipse Adoptium', 'Java', 'BellSoft', 'Zulu', 'Amazon Corretto', 'Microsoft'];
    for (const pDir of programDirs) {
      for (const vendor of vendors) {
        const vendorDir = path.join(pDir, vendor);
        if (fs.existsSync(vendorDir)) {
          try {
            const entries = fs.readdirSync(vendorDir);
            for (const entry of entries) {
              const javaExe = path.join(vendorDir, entry, 'bin', JAVA_BIN_NAME);
              if (fs.existsSync(javaExe)) {
                candidates.push(javaExe);
              }
            }
          } catch {}
        }
      }
    }
  } else {
    for (const root of ['/usr/lib/jvm', '/Library/Java/JavaVirtualMachines']) {
      if (fs.existsSync(root)) {
        try {
          for (const entry of fs.readdirSync(root)) {
            const direct = path.join(root, entry, 'bin', JAVA_BIN_NAME);
            const macHome = path.join(root, entry, 'Contents', 'Home', 'bin', JAVA_BIN_NAME);
            if (fs.existsSync(direct)) candidates.push(direct);
            if (fs.existsSync(macHome)) candidates.push(macHome);
          }
        } catch {}
      }
    }
  }

  // 3. Системный java из PATH
  candidates.push('java');

  let bestIncompatible: { path: string; detectedVersion: number } | null = null;
  for (const cand of candidates) {
    if (cand !== 'java' && !fs.existsSync(cand)) continue;
    try {
      const releasePath = cand !== 'java' ? path.resolve(path.dirname(cand), '..', 'release') : '';
      let verNum = 0;

      if (releasePath && fs.existsSync(releasePath)) {
        const releaseContent = fs.readFileSync(releasePath, 'utf8');
        const match = releaseContent.match(/JAVA_VERSION="?(?:1\.)?(\d+)/);
        if (match) verNum = parseInt(match[1], 10);
      }

      if (!verNum) {
        const proc = spawnSync(cand, ['-version'], { encoding: 'utf8', timeout: 3000, shell: false });
        const output = (proc.stdout || '') + (proc.stderr || '');
        const match = output.match(/(?:version|openjdk version)\s+"(?:1\.)?(\d+)/i);
        if (match) verNum = parseInt(match[1], 10);
      }

      if (verNum === targetVersion) {
        return save({ path: cand, detectedVersion: verNum, found: true, compatible: true });
      }
      if (verNum > 0 && !bestIncompatible) {
        bestIncompatible = { path: cand, detectedVersion: verNum };
      }
    } catch {}
  }

  if (bestIncompatible) {
    return save({
      path: bestIncompatible.path,
      detectedVersion: bestIncompatible.detectedVersion,
      found: true,
      compatible: false,
    });
  }

  return save({ path: 'java', detectedVersion: 0, found: false, compatible: false });
}
