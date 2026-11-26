import { app, BrowserWindow, dialog, ipcMain, shell, Notification, clipboard } from 'electron';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { byeDpiManager } from './byedpi-manager';

const execFileAsync = promisify(execFile);

export interface IpcHandlerRegistrar {
  handle: (channel: string, listener: (event: any, ...args: any[]) => any) => void;
  removeHandler?: (channel: string) => void;
}

export interface DialogHandlerProvider {
  showOpenDialog: (win: any, options: any) => Promise<{ canceled: boolean; filePaths: string[] }>;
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
  // 1. User-specified custom path (highest priority)
  if (customPath && isExistingFile(customPath)) {
    return path.normalize(customPath.trim());
  }

  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const userProfile = process.env.USERPROFILE || home;
  const progFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
  const progFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  // 2. TLauncher standard locations (strictly prioritized over official Mojang launcher)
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

  // 3. TLauncher discovery via Windows Registry
  const regTLauncher = await findTLauncherFromWindowsRegistry();
  if (regTLauncher) {
    return regTLauncher;
  }

  // 4. Fallback launchers AFTER TLauncher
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

export function registerIpcHandlers(
  getWindow: () => BrowserWindow | null,
  customIpc?: IpcHandlerRegistrar,
  customDialog?: DialogHandlerProvider
): () => void {
  const ipc = customIpc || ipcMain;
  const dlg = customDialog || dialog;

  ipc.handle('app:get-version', () => app.getVersion());

  ipc.handle('system:copy-to-clipboard', (_event, text: string) => {
    if (typeof text !== 'string') return false;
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

  ipc.handle('dialog:pick-jar', async (_event, defaultTitle?: string) => {
    const win = getWindow();
    if (!win) return null;

    const result = await dlg.showOpenDialog(win, {
      title: defaultTitle || 'Выберите JAR ядро сервера Minecraft',
      filters: [{ name: 'Minecraft Server Core (*.jar)', extensions: ['jar'] }],
      properties: ['openFile']
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  });

  ipc.handle('dialog:pick-folder', async (_event, defaultTitle?: string) => {
    const win = getWindow();
    if (!win) return null;

    const result = await dlg.showOpenDialog(win, {
      title: defaultTitle || 'Выберите папку сервера Minecraft',
      properties: ['openDirectory', 'createDirectory']
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  });

  ipc.handle('dialog:select-folder', async (_event, defaultTitle?: string) => {
    const win = getWindow();
    if (!win) return { canceled: true, filePaths: [] };

    const result = await dlg.showOpenDialog(win, {
      properties: ['openDirectory'],
      title: defaultTitle || 'Выберите папку с сервером Minecraft'
    });

    return {
      canceled: result.canceled,
      filePaths: result.filePaths
    };
  });

  ipc.handle('dialog:open-directory', async (_event, defaultTitle?: string) => {
    const win = getWindow();
    if (!win) return { canceled: true, filePaths: [] };

    const result = await dlg.showOpenDialog(win, {
      properties: ['openDirectory'],
      title: defaultTitle || 'Выберите папку с сервером Minecraft'
    });

    return {
      canceled: result.canceled,
      filePaths: result.filePaths
    };
  });

  ipc.handle('dialog:select-executable', async (_event, defaultTitle?: string) => {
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

  ipc.handle('system:open-folder', async (_event, targetPath: string) => {
    if (!targetPath || typeof targetPath !== 'string') return false;
    const normalized = path.normalize(targetPath);

    if (fs.existsSync(normalized)) {
      const stat = fs.statSync(normalized);
      if (stat.isDirectory()) {
        await shell.openPath(normalized);
      } else {
        shell.showItemInFolder(normalized);
      }
      return true;
    }
    return false;
  });

  ipc.handle('system:open-external', async (_event, targetUrl: string) => {
    if (!targetUrl || typeof targetUrl !== 'string') return false;
    try {
      let finalUrl = targetUrl.trim();
      if (!finalUrl.startsWith('http://') && !finalUrl.startsWith('https://')) {
        finalUrl = 'https://' + finalUrl;
      }
      const parsed = new URL(finalUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        await shell.openExternal(finalUrl);
        return true;
      }
    } catch {}
    return false;
  });

  ipc.handle('app:notify', (_event, { title, body }: { title: string; body: string }) => {
    if (Notification.isSupported()) {
      new Notification({ title, body }).show();
    }
  });

  // Minecraft Mod Sync & Launch Handlers
  ipc.handle('minecraft:get-local-mods', async () => {
    try {
      const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
      const modsDir = path.join(appData, '.minecraft', 'mods');
      if (!fs.existsSync(modsDir)) {
        return [];
      }
      const files = await fs.promises.readdir(modsDir);
      return files.filter((f) => f.toLowerCase().endsWith('.jar'));
    } catch {
      return [];
    }
  });

  ipc.handle('minecraft:sync-mod-file', async (_event, { fileName, downloadUrl }: { fileName: string; downloadUrl: string }) => {
    try {
      const parsedUrl = new URL(downloadUrl);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        console.error('[Minecraft Sync] Отклонён небезопасный URL:', downloadUrl);
        return false;
      }
      const safeName = path.basename(String(fileName || '').trim());
      if (!safeName || safeName === '.' || safeName === '..') {
        console.error('[Minecraft Sync] Некорректное имя файла:', fileName);
        return false;
      }

      const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
      const modsDir = path.join(appData, '.minecraft', 'mods');
      if (!fs.existsSync(modsDir)) {
        fs.mkdirSync(modsDir, { recursive: true });
      }
      const targetPath = path.join(modsDir, safeName);
      const res = await fetch(parsedUrl.toString());
      if (!res.ok) return false;
      const arrayBuffer = await res.arrayBuffer();
      await fs.promises.writeFile(targetPath, Buffer.from(arrayBuffer));
      return true;
    } catch (err) {
      console.error('[Minecraft Sync] Ошибка сохранения мода:', err);
      return false;
    }
  });

  ipc.handle(
    'minecraft:launch',
    async (_event, options?: LaunchMinecraftOptions): Promise<LaunchMinecraftResult> => {
      let copiedAddress = false;
      const serverAddr = typeof options?.serverAddress === 'string' ? options.serverAddress.trim() : '';

      if (serverAddr) {
        try {
          clipboard.writeText(serverAddr);
          copiedAddress = true;
        } catch {
          copiedAddress = false;
        }
      }

      try {
        const launcherPath = await findMinecraftLauncherPath(options?.customPath);
        if (launcherPath) {
          const isJar = launcherPath.toLowerCase().endsWith('.jar');
          const cmd = isJar ? 'java' : launcherPath;
          const args = isJar ? ['-jar', launcherPath] : [];

          const child = spawn(cmd, args, {
            cwd: path.dirname(launcherPath),
            detached: true,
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

  ipc.handle('app:toggleByeDpi', async (_event, enable) => {
    return await byeDpiManager.toggle(enable);
  });

  ipc.handle('app:isByeDpiActive', () => {
    return byeDpiManager.isActive();
  });

  return () => {
    const channels = [
      'app:get-version',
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
      'app:isByeDpiActive'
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
