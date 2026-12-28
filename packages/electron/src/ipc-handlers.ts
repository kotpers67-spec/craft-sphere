import { app, BrowserWindow, dialog, ipcMain, shell, Notification, clipboard } from 'electron';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { byeDpiManager } from './byedpi-manager';

const execFileAsync = promisify(execFile);

const MAX_MOD_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 МиБ
const MAX_MOD_REDIRECTS = 5;
const MOD_DOWNLOAD_TIMEOUT_MS = 60_000;

const ALLOWED_MOD_EXACT_HOSTS = new Set([
  'cdn.modrinth.com',
  'modrinth.com',
  'api.modrinth.com',
  'hangar.papermc.io',
  'hangarcdn.papermc.io',
  'api.spiget.org',
  'cdn.spiget.org',
  'github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
  'curseforge.com',
  'www.curseforge.com',
  'api.curseforge.com',
  'cdn.curseforge.com',
  'edge.forgecdn.net',
  'mediafilez.forgecdn.net',
]);

const RESERVED_WINDOWS_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

const BLOCKED_LAUNCHER_BASENAMES = new Set([
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'wscript.exe',
  'cscript.exe',
  'mshta.exe',
  'rundll32.exe',
  'regsvr32.exe',
  'certutil.exe',
  'bitsadmin.exe',
  'explorer.exe',
  'reg.exe',
  'regedit.exe',
  'msiexec.exe',
  'schtasks.exe',
  'net.exe',
  'sc.exe',
  'bash.exe',
  'sh.exe',
  'wt.exe',
  'conhost.exe',
  'taskkill.exe',
  'control.exe',
  'mmc.exe',
  'curl.exe',
  'wget.exe',
  'python.exe',
  'node.exe',
]);

export interface IpcHandlerRegistrar {
  handle: (channel: string, listener: (event: any, ...args: any[]) => any) => void;
  removeHandler?: (channel: string) => void;
}

export interface DialogHandlerProvider {
  showOpenDialog: (win: any, options: any) => Promise<{ canceled: boolean; filePaths: string[] }>;
}

export interface RegisterIpcOptions {
  getAuthToken?: () => string | null;
  isAllowedSenderUrl?: (url: string) => boolean;
}

export interface LaunchMinecraftOptions {
  customPath?: string;
  serverAddress?: string;
}

export interface LaunchMinecraftResult {
  success: boolean;
  launchedPath?: string;
  copiedAddress?: boolean;
  error?: string;
  message?: string;
}

export function handleSelectFolderDialogResult(
  result: { canceled: boolean; filePaths: string[] } | null | undefined
): string | null {
  if (!result || result.canceled || !Array.isArray(result.filePaths) || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0];
}

function isUncOrDevicePath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  return /^[\\/]{2}/.test(trimmed);
}

function hasControlCharsOrNull(value: string): boolean {
  return /[\x00-\x1f\x7f]/.test(value);
}

export function validateExternalHttpUrl(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || hasControlCharsOrNull(trimmed)) return null;

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    // Добавляем https:// только для похожих на домен строк, не для произвольных схем
    if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:[/:?#]|$)/.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return null;
    }
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isAllowedModDownloadUrl(rawUrl: string): URL | null {
  if (!rawUrl || typeof rawUrl !== 'string' || hasControlCharsOrNull(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!ALLOWED_MOD_EXACT_HOSTS.has(host)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function sanitizeModFileName(rawName: string): string | null {
  if (typeof rawName !== 'string') return null;
  if (!rawName || rawName.length > 200) return null;
  if (/^\s|\s$/.test(rawName) || /[.\s]$/.test(rawName)) return null;
  const name = rawName;
  if (hasControlCharsOrNull(name)) return null;
  if (name.includes('/') || name.includes('\\') || name.includes(':') || name.includes('..')) {
    return null;
  }
  if (/[*?"<>|]/.test(name)) return null;
  if (name !== path.basename(name)) return null;

  const ext = path.extname(name).toLowerCase();
  if (ext !== '.jar' && ext !== '.zip') return null;

  const stem = name.slice(0, name.indexOf('.')).toUpperCase();
  if (RESERVED_WINDOWS_NAMES.has(stem)) return null;

  return name;
}

function hasValidZipMagic(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  const isLocalHeader = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  const isEmptyArchive = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x05 && buf[3] === 0x06;
  return isLocalHeader || isEmptyArchive;
}

function hasWindowsPeMagic(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(2);
    const bytesRead = fs.readSync(fd, buf, 0, 2, 0);
    return bytesRead === 2 && buf[0] === 0x4d && buf[1] === 0x5a; // MZ
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function isInsideDirectory(targetPath: string, parentDir: string): boolean {
  const normTarget = path.resolve(targetPath).toLowerCase();
  const normParent = path.resolve(parentDir).toLowerCase();
  return normTarget === normParent || normTarget.startsWith(normParent + path.sep);
}

export function validateCustomLauncherPath(rawCustomPath: string): { valid: boolean; path?: string; error?: string } {
  if (typeof rawCustomPath !== 'string') {
    return { valid: false, error: 'Путь к лаунчеру должен быть строкой.' };
  }
  const trimmed = rawCustomPath.trim();
  if (!trimmed) {
    return { valid: false, error: 'Указан пустой путь к лаунчеру.' };
  }
  if (hasControlCharsOrNull(trimmed) || trimmed.startsWith('-')) {
    return { valid: false, error: 'Путь к лаунчеру содержит недопустимые символы.' };
  }
  if (isUncOrDevicePath(trimmed)) {
    return { valid: false, error: 'Сетевые (UNC) и системные пути запрещены.' };
  }

  let resolved: string;
  let realPath: string;
  try {
    resolved = path.resolve(trimmed);
    if (isUncOrDevicePath(resolved)) {
      return { valid: false, error: 'Сетевые (UNC) пути запрещены.' };
    }
    if (!fs.existsSync(resolved)) {
      return { valid: false, error: 'Указанный файл лаунчера не найден.' };
    }
    realPath = fs.realpathSync(resolved);
    if (isUncOrDevicePath(realPath)) {
      return { valid: false, error: 'Символическая ссылка ведёт на сетевой (UNC) путь.' };
    }
    if (!fs.statSync(realPath).isFile()) {
      return { valid: false, error: 'Указанный путь не является файлом.' };
    }
  } catch {
    return { valid: false, error: 'Не удалось проверить файл лаунчера.' };
  }

  const baseName = path.basename(realPath);
  const lowerBase = baseName.toLowerCase();

  if (process.platform === 'win32') {
    if (!/^[a-zA-Z0-9._()\s-]+\.exe$/i.test(baseName)) {
      return { valid: false, error: 'Разрешён только локальный исполняемый файл .exe с безопасным именем.' };
    }
    if (BLOCKED_LAUNCHER_BASENAMES.has(lowerBase)) {
      return { valid: false, error: 'Запуск системных утилит и интерпретаторов запрещён.' };
    }
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    if (isInsideDirectory(realPath, systemRoot)) {
      return { valid: false, error: 'Запуск исполняемых файлов из директории Windows запрещён.' };
    }
    if (!hasWindowsPeMagic(realPath)) {
      return { valid: false, error: 'Указанный файл не является корректным исполняемым файлом Windows (PE).' };
    }
  } else {
    if (!/\.(jar|appimage)$/i.test(baseName) || !/^[a-zA-Z0-9._()\s-]+$/.test(baseName)) {
      return { valid: false, error: 'Разрешены только файлы лаунчера .jar или .AppImage.' };
    }
  }

  return { valid: true, path: realPath };
}

function isExistingFile(filePath: string | undefined | null): filePath is string {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    const normalized = path.normalize(filePath.trim());
    return Boolean(normalized) && fs.existsSync(normalized) && fs.statSync(normalized).isFile();
  } catch {
    return false;
  }
}

function extractExecutableFromRegValue(rawValue: string): string[] {
  const cleaned = rawValue.replace(/^"|"$/g, '').trim();
  const withoutIconIndex = cleaned.replace(/,\d+$/, '').replace(/^"|"$/g, '').trim();
  const candidates: string[] = [];

  if (!withoutIconIndex) return candidates;

  if (withoutIconIndex.toLowerCase().endsWith('.exe')) {
    candidates.push(withoutIconIndex);
    const dir = path.dirname(withoutIconIndex);
    candidates.push(path.join(dir, 'TLauncher.exe'), path.join(dir, 'tlauncher.exe'));
    const parentDir = path.dirname(dir);
    candidates.push(path.join(parentDir, 'TLauncher.exe'), path.join(parentDir, 'tlauncher.exe'));
  } else {
    candidates.push(
      path.join(withoutIconIndex, 'TLauncher.exe'),
      path.join(withoutIconIndex, 'tlauncher.exe')
    );
  }
  return candidates;
}

async function findTLauncherFromWindowsRegistry(): Promise<string | null> {
  if (process.platform !== 'win32') return null;

  const regKeys = [
    'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TLauncher',
    'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TLauncher',
    'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TLauncher',
    'HKCU\\Software\\TLauncher',
    'HKCU\\Software\\JavaSoft\\Prefs\\org\\tlauncher',
  ];

  for (const key of regKeys) {
    try {
      const { stdout } = await execFileAsync('reg', ['query', key], { timeout: 1500 });
      const lines = stdout.split(/\r?\n/);
      for (const line of lines) {
        const match = line.match(/^\s*\S+\s+REG_\S+\s+(.+)$/i);
        if (!match || !match[1]) continue;
        const rawVal = match[1].trim();
        for (const candidate of extractExecutableFromRegValue(rawVal)) {
          if (isExistingFile(candidate) && path.basename(candidate).toLowerCase().includes('tlauncher')) {
            return path.normalize(candidate);
          }
        }
      }
    } catch {
      // Key absent or inaccessible — continue
    }
  }

  return null;
}

export async function findMinecraftLauncherPath(customPath?: string): Promise<string | null> {
  if (customPath && customPath.trim()) {
    const validated = validateCustomLauncherPath(customPath);
    return validated.valid && validated.path ? validated.path : null;
  }

  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const userProfile = process.env.USERPROFILE || home;
  const progFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
  const progFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  const tlauncherCandidates = [
    path.join(localAppData, 'Programs', 'TLauncher', 'TLauncher.exe'),
    path.join(appData, '.tlauncher', 'tlauncher.exe'),
    path.join(appData, '.minecraft', 'TLauncher.exe'),
    path.join(userProfile, 'Desktop', 'TLauncher.exe'),
    path.join(userProfile, 'OneDrive', 'Desktop', 'TLauncher.exe'),
    path.join(userProfile, 'OneDrive', 'Рабочий стол', 'TLauncher.exe'),
  ];

  for (const candidate of tlauncherCandidates) {
    if (isExistingFile(candidate)) {
      return path.normalize(candidate);
    }
  }

  const regTLauncher = await findTLauncherFromWindowsRegistry();
  if (regTLauncher) {
    return regTLauncher;
  }

  const fallbackLaunchers = [
    path.join(localAppData, 'Programs', 'Modrinth App', 'Modrinth App.exe'),
    path.join(appData, 'PrismLauncher', 'PrismLauncher.exe'),
    path.join(appData, '.minecraft', 'launcher.exe'),
    path.join(localAppData, 'Programs', 'launcher', 'Minecraft.exe'),
    path.join(progFiles, 'Minecraft Launcher', 'MinecraftLauncher.exe'),
    path.join(progFilesX86, 'Minecraft Launcher', 'MinecraftLauncher.exe'),
  ];

  for (const candidate of fallbackLaunchers) {
    if (isExistingFile(candidate)) {
      return path.normalize(candidate);
    }
  }

  return null;
}

async function downloadModBufferWithAllowlist(initialUrl: string): Promise<Buffer | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MOD_DOWNLOAD_TIMEOUT_MS);

  try {
    let currentUrl = isAllowedModDownloadUrl(initialUrl);
    if (!currentUrl) {
      console.error('[Minecraft Sync] Домен не входит в allowlist или не HTTPS:', initialUrl);
      return null;
    }

    for (let hops = 0; hops <= MAX_MOD_REDIRECTS; hops++) {
      const res = await fetch(currentUrl.toString(), {
        redirect: 'manual',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hops === MAX_MOD_REDIRECTS) {
          console.error('[Minecraft Sync] Слишком много редиректов или пустой Location.');
          return null;
        }
        const resolvedRedirect = new URL(location, currentUrl).toString();
        const allowedNext = isAllowedModDownloadUrl(resolvedRedirect);
        if (!allowedNext) {
          console.error('[Minecraft Sync] Редирект отклонён (не в allowlist):', resolvedRedirect);
          return null;
        }
        currentUrl = allowedNext;
        continue;
      }

      if (!res.ok) {
        return null;
      }

      const contentLengthHeader = res.headers.get('content-length');
      if (contentLengthHeader) {
        const declaredSize = Number(contentLengthHeader);
        if (Number.isFinite(declaredSize) && declaredSize > MAX_MOD_FILE_SIZE_BYTES) {
          console.error('[Minecraft Sync] Файл превышает лимит размера:', declaredSize);
          return null;
        }
      }

      if (!res.body) {
        const arr = await res.arrayBuffer();
        if (arr.byteLength > MAX_MOD_FILE_SIZE_BYTES) return null;
        return Buffer.from(arr);
      }

      const reader = res.body.getReader();
      const chunks: Buffer[] = [];
      let totalBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_MOD_FILE_SIZE_BYTES) {
          await reader.cancel().catch(() => {});
          console.error('[Minecraft Sync] Загрузка прервана: превышен лимит 100 МиБ.');
          return null;
        }
        chunks.push(Buffer.from(value));
      }

      return Buffer.concat(chunks, totalBytes);
    }

    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export function registerIpcHandlers(
  getWindow: () => BrowserWindow | null,
  customIpc?: IpcHandlerRegistrar,
  customDialog?: DialogHandlerProvider,
  options?: RegisterIpcOptions
): () => void {
  const ipc = customIpc || ipcMain;
  const dlg = customDialog || dialog;

  const isTrusted = (event: any): boolean => {
    if (!options?.isAllowedSenderUrl) return true;
    const win = getWindow();
    if (event?.sender && win && event.sender !== win.webContents) {
      return false;
    }
    const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || '';
    if (!senderUrl) return false;
    return options.isAllowedSenderUrl(senderUrl);
  };

  ipc.handle('app:get-version', () => app.getVersion());

  ipc.handle('app:get-auth-token', (event) => {
    if (!isTrusted(event)) {
      console.warn('[IPC Security] Отклонён запрос токена от недоверенного отправителя.');
      return null;
    }
    return options?.getAuthToken?.() ?? null;
  });

  ipc.handle('system:copy-to-clipboard', (event, text: string) => {
    if (!isTrusted(event) || typeof text !== 'string') return false;
    try {
      clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  });

  ipc.handle('window:minimize', () => {
    getWindow()?.minimize();
  });

  ipc.handle('window:maximize', () => {
    const win = getWindow();
    if (!win) return;
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  });

  ipc.handle('window:close', () => {
    getWindow()?.close();
  });

  ipc.handle('window:minimize-to-tray', () => {
    getWindow()?.hide();
  });

  ipc.handle('window:is-maximized', () => {
    return getWindow()?.isMaximized() ?? false;
  });

  ipc.handle('dialog:pick-jar', async (event, defaultTitle?: string) => {
    if (!isTrusted(event)) return null;
    const win = getWindow();
    if (!win) return null;

    const result = await dlg.showOpenDialog(win, {
      title: defaultTitle || 'Выберите JAR ядро сервера Minecraft',
      filters: [{ name: 'Minecraft Server Core (*.jar)', extensions: ['jar'] }],
      properties: ['openFile'],
    });

    return handleSelectFolderDialogResult(result);
  });

  ipc.handle('dialog:pick-folder', async (event, defaultTitle?: string) => {
    if (!isTrusted(event)) return null;
    const win = getWindow();
    if (!win) return null;

    const result = await dlg.showOpenDialog(win, {
      title: defaultTitle || 'Выберите папку сервера Minecraft',
      properties: ['openDirectory', 'createDirectory'],
    });

    return handleSelectFolderDialogResult(result);
  });

  ipc.handle('dialog:select-folder', async (event, defaultTitle?: string): Promise<string | null> => {
    if (!isTrusted(event)) return null;
    const win = getWindow();
    if (!win) return null;

    const result = await dlg.showOpenDialog(win, {
      properties: ['openDirectory'],
      title: defaultTitle || 'Выберите папку с сервером Minecraft',
    });

    return handleSelectFolderDialogResult(result);
  });

  ipc.handle('dialog:open-directory', async (event, defaultTitle?: string): Promise<string | null> => {
    if (!isTrusted(event)) return null;
    const win = getWindow();
    if (!win) return null;

    const result = await dlg.showOpenDialog(win, {
      properties: ['openDirectory'],
      title: defaultTitle || 'Выберите папку с сервером Minecraft',
    });

    return handleSelectFolderDialogResult(result);
  });

  ipc.handle('dialog:select-executable', async (event, defaultTitle?: string) => {
    if (!isTrusted(event)) return null;
    const win = getWindow();
    if (!win) return null;

    const result = await dlg.showOpenDialog(win, {
      title: defaultTitle || 'Выберите исполняемый файл TLauncher',
      filters:
        process.platform === 'win32'
          ? [
              { name: 'Исполняемые файлы (*.exe)', extensions: ['exe'] },
              { name: 'Все файлы (*.*)', extensions: ['*'] },
            ]
          : [
              { name: 'Исполняемые файлы (*.jar, *.AppImage)', extensions: ['jar', 'AppImage'] },
              { name: 'Все файлы (*)', extensions: ['*'] },
            ],
      properties: ['openFile'],
    });

    return handleSelectFolderDialogResult(result);
  });

  ipc.handle('system:open-folder', async (event, targetPath: string) => {
    if (!isTrusted(event) || !targetPath || typeof targetPath !== 'string') return false;
    const trimmed = targetPath.trim();
    if (!trimmed || hasControlCharsOrNull(trimmed)) return false;
    if (isUncOrDevicePath(trimmed)) {
      console.warn('[IPC Security] Отклонён UNC/сетевой путь в system:open-folder:', trimmed);
      return false;
    }

    try {
      const resolved = path.resolve(trimmed);
      if (isUncOrDevicePath(resolved) || !fs.existsSync(resolved)) {
        return false;
      }
      const realPath = fs.realpathSync(resolved);
      if (isUncOrDevicePath(realPath)) {
        console.warn('[IPC Security] Ссылка ведёт на UNC-путь, отклонено:', realPath);
        return false;
      }

      const stat = fs.statSync(realPath);
      if (stat.isDirectory()) {
        const errMessage = await shell.openPath(realPath);
        return errMessage === '';
      }
      if (stat.isFile()) {
        shell.showItemInFolder(realPath);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  });

  ipc.handle('system:open-external', async (event, targetUrl: string) => {
    if (!isTrusted(event)) return false;
    const safeUrl = validateExternalHttpUrl(targetUrl);
    if (!safeUrl) return false;
    try {
      await shell.openExternal(safeUrl);
      return true;
    } catch {
      return false;
    }
  });

  ipc.handle('app:notify', (event, payload: { title: string; body: string }) => {
    if (!isTrusted(event) || !payload || typeof payload !== 'object') return;
    const title = typeof payload.title === 'string' ? payload.title.slice(0, 120) : 'CraftSphere';
    const body = typeof payload.body === 'string' ? payload.body.slice(0, 500) : '';
    if (Notification.isSupported()) {
      new Notification({ title, body }).show();
    }
  });

  ipc.handle('minecraft:get-local-mods', async (event) => {
    if (!isTrusted(event)) return [];
    try {
      const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
      const modsDir = path.join(appData, '.minecraft', 'mods');
      if (!fs.existsSync(modsDir)) {
        return [];
      }
      const files = await fs.promises.readdir(modsDir);
      return files.filter((f) => {
        const lower = f.toLowerCase();
        return lower.endsWith('.jar') || lower.endsWith('.zip');
      });
    } catch {
      return [];
    }
  });

  ipc.handle(
    'minecraft:sync-mod-file',
    async (event, payload: { fileName: string; downloadUrl: string }) => {
      if (!isTrusted(event)) return false;
      if (!payload || typeof payload !== 'object') return false;

      const safeName = sanitizeModFileName(payload.fileName);
      if (!safeName) {
        console.error('[Minecraft Sync] Отклонено небезопасное имя файла:', payload.fileName);
        return false;
      }

      try {
        const fileBuffer = await downloadModBufferWithAllowlist(payload.downloadUrl);
        if (!fileBuffer || !hasValidZipMagic(fileBuffer)) {
          console.error('[Minecraft Sync] Файл не прошёл проверку allowlist/размера/ZIP magic:', safeName);
          return false;
        }

        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        const modsDir = path.resolve(appData, '.minecraft', 'mods');
        if (!fs.existsSync(modsDir)) {
          fs.mkdirSync(modsDir, { recursive: true });
        }

        const targetPath = path.resolve(modsDir, safeName);
        if (path.dirname(targetPath) !== modsDir || !targetPath.startsWith(modsDir + path.sep)) {
          console.error('[Minecraft Sync] Попытка path traversal отклонена:', safeName);
          return false;
        }

        const tempPath = path.join(modsDir, `.cs-tmp-${crypto.randomBytes(8).toString('hex')}.part`);
        try {
          await fs.promises.writeFile(tempPath, fileBuffer);
          await fs.promises.rename(tempPath, targetPath);
        } catch (writeErr) {
          await fs.promises.unlink(tempPath).catch(() => {});
          throw writeErr;
        }

        return true;
      } catch (err) {
        console.error('[Minecraft Sync] Ошибка сохранения мода:', err);
        return false;
      }
    }
  );

  ipc.handle(
    'minecraft:launch',
    async (event, options?: LaunchMinecraftOptions): Promise<LaunchMinecraftResult> => {
      if (!isTrusted(event)) {
        return {
          success: false,
          error: 'Недоверенный источник IPC-вызова.',
          message: 'Недоверенный источник IPC-вызова.',
        };
      }

      let copiedAddress = false;
      const rawAddr = typeof options?.serverAddress === 'string' ? options.serverAddress : '';
      const serverAddr = rawAddr.replace(/[\r\n\x00-\x1f]/g, '').trim().slice(0, 255);

      if (serverAddr) {
        try {
          clipboard.writeText(serverAddr);
          copiedAddress = true;
        } catch {
          copiedAddress = false;
        }
      }

      try {
        const customPath = typeof options?.customPath === 'string' ? options.customPath.trim() : '';
        let launcherPath: string | null = null;

        if (customPath) {
          const check = validateCustomLauncherPath(customPath);
          if (!check.valid || !check.path) {
            const errorMsg = check.error || 'Указан недопустимый путь к лаунчеру.';
            return {
              success: false,
              copiedAddress,
              error: errorMsg,
              message: errorMsg,
            };
          }
          launcherPath = check.path;
        } else {
          launcherPath = await findMinecraftLauncherPath();
        }

        if (launcherPath) {
          const isJar = launcherPath.toLowerCase().endsWith('.jar');
          const cmd = isJar ? 'java' : launcherPath;
          const args = isJar ? ['-jar', launcherPath] : [];

          const child = spawn(cmd, args, {
            cwd: path.dirname(launcherPath),
            detached: true,
            shell: false,
            stdio: 'ignore',
          });
          child.on('error', (err) => {
            console.error('[Minecraft Launch] Ошибка запуска процесса лаунчера:', err);
          });
          child.unref();

          return {
            success: true,
            launchedPath: launcherPath,
            copiedAddress,
            message: `Запущен лаунчер: ${path.basename(launcherPath)}`,
          };
        }

        const errorMsg =
          'TLauncher или лаунчер Minecraft не найден. Укажите путь к TLauncher.exe в настройках.';
        return {
          success: false,
          copiedAddress,
          error: errorMsg,
          message: errorMsg,
        };
      } catch (err: any) {
        const errorMsg = err?.message || 'Не удалось запустить лаунчер';
        return {
          success: false,
          copiedAddress,
          error: errorMsg,
          message: errorMsg,
        };
      }
    }
  );

  ipc.handle('app:toggleByeDpi', async (event, enable?: boolean) => {
    if (!isTrusted(event)) return false;
    return await byeDpiManager.toggle(typeof enable === 'boolean' ? enable : undefined);
  });

  ipc.handle('app:isByeDpiActive', (event) => {
    if (!isTrusted(event)) return false;
    return byeDpiManager.isActive();
  });

  return () => {
    const channels = [
      'app:get-version',
      'app:get-auth-token',
      'window:minimize',
      'window:maximize',
      'window:close',
      'window:minimize-to-tray',
      'window:is-maximized',
      'dialog:pick-jar',
      'dialog:pick-folder',
      'dialog:select-folder',
      'dialog:open-directory',
      'dialog:select-executable',
      'system:open-folder',
      'system:open-external',
      'system:copy-to-clipboard',
      'app:notify',
      'minecraft:get-local-mods',
      'minecraft:sync-mod-file',
      'minecraft:launch',
      'app:toggleByeDpi',
      'app:isByeDpiActive',
    ];
    for (const channel of channels) {
      if (ipc.removeHandler) {
        ipc.removeHandler(channel);
      } else if (ipcMain && typeof ipcMain.removeHandler === 'function') {
        ipcMain.removeHandler(channel);
      }
    }
  };
}
