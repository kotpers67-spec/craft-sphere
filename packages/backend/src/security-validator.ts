import path from 'node:path';
import net from 'node:net';
import fs from 'node:fs';
import dns from 'node:dns/promises';

/**
 * Разрешенные безопасные расширения для файлов Minecraft сервера
 */
export const ALLOWED_EXTENSIONS = new Set<string>(['.jar', '.zip']);

/**
 * Категорически запрещенные исполняемые расширения
 */
export const FORBIDDEN_EXTENSIONS = new Set<string>([
  '.exe', '.bat', '.cmd', '.sh', '.ps1', '.ps1xml', '.psm1', '.psd1',
  '.vbs', '.vbe', '.wsf', '.wsh', '.scr', '.pif', '.dll', '.so', '.dylib',
  '.msi', '.com', '.app', '.hta', '.cpl', '.bin', '.js', '.mjs', '.cjs',
  '.jse', '.py', '.lnk', '.reg', '.scf', '.inf', '.url'
]);

/**
 * Зарезервированные системные имена устройств Windows
 */
const WINDOWS_RESERVED_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

/**
 * Обрезает хвостовые точки и пробелы, как это делает файловая система Windows.
 */
export function stripTrailingDotsAndSpaces(name: string): string {
  return name.replace(/[.\s]+$/g, '');
}

/**
 * Проверяет, содержит ли имя файла запрещенное расширение (после нормализации хвостовых точек и пробелов).
 * Возвращает найденное запрещенное расширение или null.
 */
export function getForbiddenExtension(filename: string): string | null {
  if (!filename || typeof filename !== 'string') return '.invalid';
  const normalized = stripTrailingDotsAndSpaces(filename.trim()).toLowerCase();
  if (!normalized) return '.invalid';
  const ext = path.extname(normalized);
  if (ext && FORBIDDEN_EXTENSIONS.has(ext)) {
    return ext;
  }
  for (const forbiddenExt of FORBIDDEN_EXTENSIONS) {
    if (normalized.endsWith(forbiddenExt)) {
      return forbiddenExt;
    }
  }
  return null;
}

/**
 * Очищает имя файла от Path Traversal, запрещенных символов Windows/Linux и инъекций.
 */
export function sanitizeFileName(name: string): string {
  if (!name || typeof name !== 'string') {
    return `file_${Date.now()}.jar`;
  }

  // 1. Устранение null-байтов и управляющих символов (0x00 - 0x1F, 0x7F)
  let clean = name.replace(/[\0-\x1F\x7F]/g, '').trim();

  // 2. Извлечение только имени файла без путей
  clean = path.basename(clean);

  // 3. Удаление двоеточий, прямых и обратных слешей, запрещенных символов Windows (< > : " / \ | ? *)
  clean = clean.replace(/[<>:"/\\|?*]/g, '_');

  // 4. Устранение последовательностей '..' и ведущих/замыкающих точек и пробелов
  clean = clean.replace(/\.{2,}/g, '.');
  clean = clean.replace(/^[.\s]+|[.\s]+$/g, '');

  // 5. Проверка на зарезервированные устройства Windows
  if (WINDOWS_RESERVED_NAMES.test(clean) || clean.length === 0) {
    clean = `safe_${clean || Date.now()}`;
  }

  // 6. Ограничение длины имени файла (макс. 255 символов)
  if (clean.length > 255) {
    const ext = path.extname(clean);
    clean = clean.slice(0, 255 - ext.length) + ext;
  }

  return clean;
}

/**
 * Проверяет безопасность расширения файла.
 * Разрешены только: .jar, .zip (датапаки/ресурспаки).
 * Запрещены любые исполняемые файлы и двойные расширения (например, test.jar.exe, shell.bat.).
 */
export function isSafeExtension(filename: string): boolean {
  if (!filename || typeof filename !== 'string') return false;

  const trimmed = filename.trim();
  if (trimmed.includes('\0') || trimmed.includes(':')) return false;

  const lower = stripTrailingDotsAndSpaces(trimmed).toLowerCase();
  if (!lower) return false;

  if (getForbiddenExtension(lower) !== null) {
    return false;
  }

  const ext = path.extname(lower);
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return false;
  }

  return true;
}

/**
 * Проверяет, принадлежит ли IPv4 адрес к приватным или специальным диапазонам (SSRF защита).
 */
function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => parseInt(p, 10));
  if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) {
    return true; // Невалидный IP блокируем
  }

  const [b0, b1] = parts;

  // 127.0.0.0/8 (Loopback)
  if (b0 === 127) return true;

  // 10.0.0.0/8 (Private Network)
  if (b0 === 10) return true;

  // 172.16.0.0/12 (Private Network: 172.16.0.0 – 172.31.255.255)
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true;

  // 192.168.0.0/16 (Private Network)
  if (b0 === 192 && b1 === 168) return true;

  // 169.254.0.0/16 (Link-local / Cloud metadata: AWS, Azure, GCP, OpenStack)
  if (b0 === 169 && b1 === 254) return true;

  // 0.0.0.0/8 (Current network)
  if (b0 === 0) return true;

  // 100.64.0.0/10 (Carrier-grade NAT)
  if (b0 === 100 && b1 >= 64 && b1 <= 127) return true;

  // 224.0.0.0/4 (Multicast) и 240.0.0.0/4 (Reserved)
  if (b0 >= 224) return true;

  return false;
}

/**
 * Разворачивает сокращенный IPv6 адрес в 8 16-битных групп.
 */
function expandIPv6Groups(ipv6: string): number[] | null {
  let addr = ipv6.toLowerCase().split('%')[0];
  if (!addr) return null;

  // Если хвост в dotted-quad форме (например ::ffff:127.0.0.1), конвертируем последние 2 группы
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.includes('.')) {
    const tail = addr.slice(lastColon + 1);
    const octets = tail.split('.').map((p) => Number(p));
    if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return null;
    }
    const g6 = ((octets[0] << 8) | octets[1]).toString(16);
    const g7 = ((octets[2] << 8) | octets[3]).toString(16);
    addr = `${addr.slice(0, lastColon)}:${g6}:${g7}`;
  }

  const halves = addr.split('::');
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(':');
    const out: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      out.push(parseInt(part, 16));
    }
    return out;
  };

  const left = parseSide(halves[0]);
  if (!left) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSide(halves[1]);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

/**
 * Извлекает IPv4 из IPv4-mapped / IPv4-compatible IPv6 адреса (включая полную 8-групповую запись).
 */
function extractMappedIPv4(ipv6: string): string | null {
  const groups = expandIPv6Groups(ipv6);
  if (!groups) return null;
  const firstFiveZero = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0;
  if (firstFiveZero && (groups[5] === 0xffff || groups[5] === 0x0000)) {
    // Исключаем :: и ::1 (они обрабатываются отдельно)
    if (groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
      return null;
    }
    const hi = groups[6];
    const lo = groups[7];
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

function isPrivateIPv6(hostname: string): boolean {
  const groups = expandIPv6Groups(hostname);
  if (!groups) return true;
  const mappedV4 = extractMappedIPv4(hostname);
  if (mappedV4) {
    return isPrivateIPv4(mappedV4);
  }
  const allZero = groups.every((g) => g === 0);
  const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
  if (allZero || isLoopback) return true;
  const first = groups[0];
  // fe80::/10 link-local, fc00::/7 unique local, ff00::/8 multicast
  if ((first & 0xffc0) === 0xfe80) return true;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xff00) === 0xff00) return true;
  return false;
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === 'localhost.localdomain' ||
    hostname === 'ip6-localhost' ||
    hostname === 'ip6-loopback' ||
    hostname === 'loopback'
  );
}

/**
 * Валидация URL перед скачиванием мода/плагина.
 */
export function validateDownloadUrl(urlStr: string, allowLocalForTesting: boolean = false): boolean {
  if (!urlStr || typeof urlStr !== 'string') return false;

  let parsed: URL;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  const rawHost = parsed.hostname.toLowerCase().trim().replace(/\.+$/, '');
  const hostname = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  if (!hostname) return false;

  // Разрешен только HTTPS (или HTTP строго для локальных зеркал при тестировании)
  if (protocol !== 'https:') {
    if (protocol === 'http:' && allowLocalForTesting) {
      const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1';
      if (!isLocalHost) return false;
    } else {
      return false;
    }
  }

  // Запрет loopback-хостов (localhost, *.localhost, ip6-localhost и т.п.)
  if (isLoopbackHostname(hostname)) {
    return allowLocalForTesting && hostname === 'localhost';
  }

  // Запрет метаданных облачных провайдеров
  if (
    hostname === '169.254.169.254' ||
    hostname === 'instance-data' ||
    hostname === 'metadata.google.internal' ||
    hostname === 'metadata'
  ) {
    return false;
  }

  // Запрет внутренних доменных суффиксов
  if (
    hostname.endsWith('.internal') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.lan') ||
    hostname.endsWith('.home') ||
    hostname.endsWith('.corp')
  ) {
    return false;
  }

  // Проверка прямого IP-адреса
  const ipType = net.isIP(hostname);
  if (ipType === 4) {
    if (isPrivateIPv4(hostname)) {
      return allowLocalForTesting && hostname === '127.0.0.1';
    }
  } else if (ipType === 6) {
    if (isPrivateIPv6(hostname)) {
      return false;
    }
  }

  if (/^0x[0-9a-f]+$/i.test(hostname) || /^\d+$/.test(hostname)) {
    return false;
  }

  return true;
}

/**
 * Проверяет URL с DNS-разрешением хоста для защиты от DNS rebinding и SSRF через домены вида *.nip.io.
 */
export async function validateResolvedDownloadUrl(
  urlStr: string,
  allowLocalForTesting: boolean = false
): Promise<boolean> {
  if (!validateDownloadUrl(urlStr, allowLocalForTesting)) {
    return false;
  }
  const parsed = new URL(urlStr.trim());
  const rawHost = parsed.hostname.toLowerCase().trim().replace(/\.+$/, '');
  const hostname = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;

  if (net.isIP(hostname) !== 0) {
    return true;
  }
  if (allowLocalForTesting && hostname === 'localhost') {
    return true;
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) return false;
    for (const rec of records) {
      if (rec.family === 4) {
        if (isPrivateIPv4(rec.address)) {
          if (!(allowLocalForTesting && rec.address === '127.0.0.1')) return false;
        }
      } else if (rec.family === 6) {
        if (isPrivateIPv6(rec.address)) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

const ALLOWED_MOD_CDN_HOSTS = new Set<string>([
  'cdn.modrinth.com',
  'api.modrinth.com',
  'modrinth.com',
  'hangar.papermc.io',
  'hangarcdn.papermc.io',
  'api.spiget.org',
  'www.spigotmc.org',
  'spigotmc.org',
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'edge.forgecdn.net',
  'mediafilez.forgecdn.net',
  'api.curseforge.com',
  'api.polymart.org',
  'polymart.org',
]);

/**
 * Allowlist прямых ссылок для POST /api/mods/install.
 */
export function isAllowedModDownloadUrl(urlStr: string): boolean {
  if (!validateDownloadUrl(urlStr, false)) return false;
  try {
    const u = new URL(urlStr.trim());
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_MOD_CDN_HOSTS.has(host) || host.endsWith('.githubusercontent.com') || host.endsWith('.forgecdn.net');
  } catch {
    return false;
  }
}

/**
 * Проверяет и гарантирует, что целевой путь сохранения файла строго
 * локализован внутри разрешенной директории (server/plugins или server/mods).
 */
export function ensureSafeTargetPath(serverDir: string, subFolder: 'plugins' | 'mods', fileName: string): string {
  const safeName = sanitizeFileName(fileName);
  if (!isSafeExtension(safeName)) {
    throw new Error(`Недопустимое расширение файла: ${safeName}. Разрешены только .jar и .zip`);
  }

  const allowedBaseDir = path.resolve(serverDir, subFolder);
  const resolvedTarget = path.resolve(allowedBaseDir, safeName);

  const rel = path.relative(allowedBaseDir, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel) || rel.includes('/') || rel.includes('\\')) {
    throw new Error(`Попытка Path Traversal заблокирована: ${fileName}`);
  }

  return resolvedTarget;
}

const FORBIDDEN_WINDOWS_SYSTEM_DIRS = [
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'recovery',
  'system volume information',
  'boot',
  '$recycle.bin',
  'msocache',
  'perflogs',
  'config.msi',
];

const FORBIDDEN_POSIX_SYSTEM_DIRS = [
  '/bin', '/boot', '/dev', '/etc', '/lib', '/lib32', '/lib64',
  '/lost+found', '/proc', '/root', '/run', '/sbin', '/sys', '/usr', '/var'
];

function isSameOrSubDir(parent: string, child: string): boolean {
  const normParent = path.resolve(parent).toLowerCase();
  const normChild = path.resolve(child).toLowerCase();
  if (normParent === normChild) return true;
  const rel = path.relative(normParent, normChild);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function validateServerImportPath(targetDir: string): string {
  if (!targetDir || typeof targetDir !== 'string' || targetDir.trim().length === 0) {
    throw new Error('Путь к директории не указан.');
  }

  const rawPath = targetDir.trim();

  if (/[\0-\x1F\x7F]/.test(rawPath)) {
    throw new Error('Доступ запрещен: обнаружены недопустимые управляющие символы или null-byte.');
  }

  if (rawPath.startsWith('\\\\') || rawPath.startsWith('//') || /^[\\/]{2,}/.test(rawPath)) {
    throw new Error('Доступ запрещен: использование сетевых UNC-путей запрещено.');
  }

  if (!path.isAbsolute(rawPath)) {
    throw new Error('Доступ запрещен: путь должен быть абсолютным, относительные пути запрещены.');
  }

  const segments = rawPath.split(/[\\/]/).map((s) => s.trim());
  if (segments.includes('..') || segments.includes('.')) {
    throw new Error('Доступ запрещен: обнаружена попытка Path Traversal (сегменты .. или . запрещены).');
  }

  const normalized = path.normalize(rawPath);

  const parsed = path.parse(normalized);
  const isDriveRoot =
    parsed.root.toLowerCase() === normalized.toLowerCase() ||
    /^[a-zA-Z]:[\\/]*$/.test(normalized) ||
    normalized === '/' ||
    normalized === '\\';

  if (isDriveRoot) {
    throw new Error(`Доступ запрещен: выбор корня диска (${normalized}) запрещен в целях безопасности.`);
  }

  const isWindows = process.platform === 'win32' || /^[a-zA-Z]:/.test(normalized);

  if (isWindows) {
    const envDirs = [
      process.env.SystemRoot,
      process.env.windir,
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      process.env.ProgramData,
      process.env.SystemDrive ? `${process.env.SystemDrive}\\Windows` : undefined,
      process.env.SystemDrive ? `${process.env.SystemDrive}\\Program Files` : undefined,
    ].filter(Boolean) as string[];

    for (const envDir of envDirs) {
      if (isSameOrSubDir(envDir, normalized)) {
        throw new Error(`Доступ запрещен: выбор системной директории (${normalized}) запрещен.`);
      }
    }

    const driveMatch = normalized.match(/^([a-zA-Z]:)[\\/](.*)$/);
    if (driveMatch) {
      const driveLetter = driveMatch[1];
      const rest = driveMatch[2];
      const topFolder = rest.split(/[\\/]/)[0]?.toLowerCase();
      if (topFolder && FORBIDDEN_WINDOWS_SYSTEM_DIRS.includes(topFolder)) {
        throw new Error(`Доступ запрещен: выбор системной директории (${topFolder}) на диске ${driveLetter} запрещен.`);
      }
    }
  } else {
    for (const posixDir of FORBIDDEN_POSIX_SYSTEM_DIRS) {
      if (isSameOrSubDir(posixDir, normalized)) {
        throw new Error(`Доступ запрещен: выбор системной директории (${posixDir}) запрещен.`);
      }
    }
  }

  if (!fs.existsSync(normalized)) {
    throw new Error(`Указанная директория не существует: ${targetDir}`);
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(normalized);
  } catch (err: any) {
    throw new Error(`Ошибка доступа к пути: ${err?.message || targetDir}`);
  }

  if (!stat.isDirectory()) {
    throw new Error(`Указанный путь не является директорией: ${targetDir}`);
  }

  let realTargetDir: string;
  try {
    realTargetDir = fs.realpathSync(normalized);
  } catch (err: any) {
    throw new Error(`Не удалось разрешить реальный путь: ${err?.message || targetDir}`);
  }

  const realParsed = path.parse(realTargetDir);
  const realIsDriveRoot =
    realParsed.root.toLowerCase() === realTargetDir.toLowerCase() ||
    /^[a-zA-Z]:[\\/]*$/.test(realTargetDir) ||
    realTargetDir === '/' ||
    realTargetDir === '\\';

  if (realIsDriveRoot) {
    throw new Error('Доступ запрещен: символическая ссылка указывает на корень диска.');
  }

  if (isWindows) {
    const driveMatch = realTargetDir.match(/^([a-zA-Z]:)[\\/](.*)$/);
    if (driveMatch) {
      const topFolder = driveMatch[2].split(/[\\/]/)[0]?.toLowerCase();
      if (topFolder && FORBIDDEN_WINDOWS_SYSTEM_DIRS.includes(topFolder)) {
        throw new Error(`Доступ запрещен: путь или ссылка ведет в системную папку Windows (${topFolder}).`);
      }
    }
  } else {
    for (const posixDir of FORBIDDEN_POSIX_SYSTEM_DIRS) {
      if (isSameOrSubDir(posixDir, realTargetDir)) {
        throw new Error(`Доступ запрещен: символическая ссылка указывает в системную директорию (${posixDir}).`);
      }
    }
  }

  try {
    fs.accessSync(realTargetDir, fs.constants.R_OK);
  } catch {
    throw new Error(`Доступ запрещен: нет прав на чтение директории: ${targetDir}`);
  }

  return realTargetDir;
}
