import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';

const execFileAsync = promisify(execFile);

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
  const directExe = path.join(versionDir, 'bin', 'java.exe');
  if (fs.existsSync(directExe)) return directExe;
  try {
    const entries = fs.readdirSync(versionDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const nestedExe = path.join(versionDir, entry.name, 'bin', 'java.exe');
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
        '-A', 'CraftSphere/1.4.0',
        '-o', zipPath,
        url,
      ],
      { timeout: 310_000 }
    );
  } finally {
    if (timer) clearInterval(timer);
  }
}

async function downloadJavaArchive(
  url: string,
  zipPath: string,
  version: RequiredJavaVersion
): Promise<void> {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'CraftSphere/1.4.0' },
      signal: AbortSignal.timeout(30_000),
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

  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
  const osName = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
  const url = `https://api.adoptium.net/v3/binary/latest/${version}/ga/${osName}/${arch}/jre/hotspot/normal/eclipse`;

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
      throw new Error(`Не найден bin/java.exe после распаковки Java ${version}`);
    }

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
  const parts = gameVersion.split('.').map((p) => parseInt(p, 10) || 0);
  const major = parts[0] || 1;
  const minor = parts[1] || 0;
  const patch = parts[2] || 0;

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

export function generateAikarFlags(memory: string, javaVersion: number, cpuThreads?: number): string[] {
  const raw = String(memory || '4G').trim().toUpperCase();
  const maxMb = raw.endsWith('G') ? (parseInt(raw, 10) || 4) * 1024 : (parseInt(raw, 10) || 4096);
  const initialXms = maxMb >= 2048 ? '1G' : '512M';

  const flags = [
    `-Xms${initialXms}`,
    `-Xmx${memory}`,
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

export function resolveJavaExecutable(targetVersion: RequiredJavaVersion): { path: string; detectedVersion: number; found: boolean } {
  const candidates: string[] = [];

  // 0. Локально скачанная CraftSphere Java (runtime/java-{8,17,21})
  const managedExe = findManagedJavaExe(targetVersion);
  if (managedExe) {
    candidates.push(managedExe);
  }

  // 1. Специфичные переменные окружения
  if (process.env[`JAVA_HOME_${targetVersion}`]) {
    candidates.push(path.join(process.env[`JAVA_HOME_${targetVersion}`]!, 'bin', 'java.exe'));
  }
  if (process.env.JAVA_HOME) {
    candidates.push(path.join(process.env.JAVA_HOME, 'bin', 'java.exe'));
  }

  // 2. Стандартные каталоги установки Java на Windows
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
            const javaExe = path.join(vendorDir, entry, 'bin', 'java.exe');
            if (fs.existsSync(javaExe)) {
              candidates.push(javaExe);
            }
          }
        } catch {}
      }
    }
  }

  // 3. Системный java из PATH
  candidates.push('java');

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
        return { path: cand, detectedVersion: verNum, found: true };
      }
    } catch {}
  }

  // Fallback: проверяем доступность любой Java в PATH и её реальную версию
  try {
    const proc = spawnSync('java', ['-version'], { encoding: 'utf8', timeout: 3000, shell: false });
    if (!proc.error && proc.status === 0) {
      const output = (proc.stdout || '') + (proc.stderr || '');
      const match = output.match(/(?:version|openjdk version)\s+"(?:1\.)?(\d+)/i);
      const fallbackVer = match ? parseInt(match[1], 10) : targetVersion;
      return { path: 'java', detectedVersion: fallbackVer, found: true };
    }
  } catch {}

  return { path: 'java', detectedVersion: 0, found: false };
}
