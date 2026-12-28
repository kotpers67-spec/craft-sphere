import { app, BrowserWindow, shell, ipcMain, session } from 'electron';
import path from 'path';
import fs from 'fs';
import { pathToFileURL } from 'url';
import { BackendProcessManager, type BackendLifecycleStatus } from './backend-manager';
import { TrayManager } from './tray-manager';
import { registerIpcHandlers, validateExternalHttpUrl } from './ipc-handlers';
import { byeDpiManager } from './byedpi-manager';
import {
  registerProtocolClient,
  findDeepLinkUrl,
  parseDeepLink,
  type DeepLinkPayload,
} from './deep-link';

const DEV_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);

function findFrontendHtmlPath(): string | null {
  const resourcesPath = process.resourcesPath || '';
  const candidates: string[] = [];
  if (resourcesPath) {
    candidates.push(
      path.resolve(resourcesPath, 'app.asar/frontend/dist/index.html'),
      path.resolve(resourcesPath, 'app.asar/packages/frontend/dist/index.html'),
      path.resolve(resourcesPath, 'app/frontend/dist/index.html'),
      path.resolve(resourcesPath, 'app/packages/frontend/dist/index.html')
    );
  }
  candidates.push(
    path.resolve(__dirname, '../frontend/dist/index.html'),
    path.resolve(__dirname, '../../frontend/dist/index.html'),
    path.resolve(__dirname, '../../../packages/frontend/dist/index.html')
  );
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function findAppIconPath(): string | undefined {
  const resourcesPath = process.resourcesPath || '';
  const candidates: string[] = [];
  if (resourcesPath) {
    candidates.push(
      path.resolve(resourcesPath, 'assets/icon.ico'),
      path.resolve(resourcesPath, 'app.asar.unpacked/assets/icon.ico'),
      path.resolve(resourcesPath, 'app/assets/icon.ico'),
      path.resolve(resourcesPath, 'assets/icon.png'),
      path.resolve(resourcesPath, 'app.asar.unpacked/assets/icon.png'),
      path.resolve(resourcesPath, 'app/assets/icon.png')
    );
  }
  candidates.push(
    path.resolve(__dirname, '../../../assets/icon.ico'),
    path.resolve(__dirname, '../../assets/icon.ico'),
    path.resolve(__dirname, '../../../assets/icon.png'),
    path.resolve(__dirname, '../../assets/icon.png')
  );
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

function stripUrlQueryAndHash(rawUrl: string): string {
  const qIdx = rawUrl.indexOf('?');
  const hIdx = rawUrl.indexOf('#');
  let end = rawUrl.length;
  if (qIdx >= 0 && qIdx < end) end = qIdx;
  if (hIdx >= 0 && hIdx < end) end = hIdx;
  return rawUrl.slice(0, end);
}

class CraftSphereDesktopApp {
  private mainWindow: BrowserWindow | null = null;
  private backendManager: BackendProcessManager;
  private trayManager: TrayManager;
  private unregisterIpc: (() => void) | null = null;
  private isQuitting: boolean = false;
  private pendingDeepLink: DeepLinkPayload | null = null;
  private rendererReady: boolean = false;
  private cspInstalled: boolean = false;
  private readonly isDev: boolean;
  private readonly isHeadless: boolean;
  private readonly prodFrontendPath: string | null;
  private readonly prodFrontendFileUrl: string | null;
  private readonly appIconPath: string | undefined;

  constructor() {
    this.prodFrontendPath = findFrontendHtmlPath();
    this.prodFrontendFileUrl = this.prodFrontendPath
      ? pathToFileURL(path.resolve(this.prodFrontendPath)).href
      : null;
    this.appIconPath = findAppIconPath();
    this.isDev = process.env.NODE_ENV === 'development' && !this.prodFrontendPath;
    this.isHeadless =
      process.argv.includes('--headless') ||
      process.argv.includes('--no-gui') ||
      process.argv.includes('-headless') ||
      process.argv.includes('-no-gui') ||
      process.env.HEADLESS === '1';

    this.backendManager = new BackendProcessManager(this.isDev, (status) => {
      this.emitServerStatus(status);
    });
    this.trayManager = new TrayManager(
      () => this.mainWindow,
      () => this.backendManager.gracefulStop(),
      () => this.createWindow(),
      this.appIconPath
    );
  }

  private emitServerStatus(status: BackendLifecycleStatus): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      try {
        this.mainWindow.webContents.send('server:status-changed', status);
      } catch {}
    }
  }

  private isAllowedAppUrl(rawUrl: string): boolean {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const base = stripUrlQueryAndHash(rawUrl);

    // Основной prod origin — локальный Fastify (устраняет Origin: null при CORS/WS)
    const backendBase = this.backendManager.getBaseUrl();
    if (base === backendBase || base.startsWith(`${backendBase}/`)) {
      return true;
    }

    // Fallback: только точный локальный frontend/dist/index.html
    if (this.prodFrontendFileUrl) {
      const a = base.toLowerCase();
      const b = this.prodFrontendFileUrl.toLowerCase();
      if (a === b) return true;
    }

    // В режиме разработки разрешаем только Vite dev server
    if (this.isDev) {
      try {
        const parsed = new URL(rawUrl);
        if (DEV_ORIGINS.has(parsed.origin)) return true;
      } catch {}
    }

    return false;
  }

  private installStrictCsp(): void {
    if (this.cspInstalled) return;
    this.cspInstalled = true;

    const backendPort = this.backendManager.getPort();
    const connectSources = [
      "'self'",
      `http://127.0.0.1:${backendPort}`,
      `http://localhost:${backendPort}`,
      `ws://127.0.0.1:${backendPort}`,
      `ws://localhost:${backendPort}`,
      'https://craftsphere-render-relay.onrender.com',
      'wss://craftsphere-render-relay.onrender.com',
      'https://api.modrinth.com',
      'https://fonts.googleapis.com',
      'https://fonts.gstatic.com',
      ...(this.isDev
        ? [
            'http://localhost:5173',
            'http://127.0.0.1:5173',
            'ws://localhost:5173',
            'ws://127.0.0.1:5173',
          ]
        : []),
    ].join(' ');

    const scriptSrc = this.isDev ? "'self' 'unsafe-inline'" : "'self'";

    const cspValue = [
      "default-src 'self'",
      `script-src ${scriptSrc}`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      `connect-src ${connectSources}`,
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "worker-src 'self' blob:",
    ].join('; ');

    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      if (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') {
        callback({});
        return;
      }

      if (!this.isAllowedAppUrl(details.url)) {
        callback({});
        return;
      }

      const headers: Record<string, string | string[]> = {};
      if (details.responseHeaders) {
        for (const [k, v] of Object.entries(details.responseHeaders)) {
          if (k.toLowerCase() !== 'content-security-policy') {
            headers[k] = v;
          }
        }
      }
      headers['Content-Security-Policy'] = [cspValue];

      callback({ responseHeaders: headers });
    });
  }

  private flushPendingDeepLink(): void {
    if (!this.pendingDeepLink || !this.rendererReady) return;
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return;

    const payload = this.pendingDeepLink;
    this.pendingDeepLink = null;
    this.mainWindow.webContents.send('deep-link:navigate', payload);
  }

  public async init(): Promise<void> {
    registerProtocolClient(app);

    const gotLock = app.requestSingleInstanceLock();
    if (!gotLock) {
      app.quit();
      return;
    }

    const initialDeepLinkUrl = findDeepLinkUrl(process.argv);
    if (initialDeepLinkUrl) {
      this.pendingDeepLink = parseDeepLink(initialDeepLinkUrl);
      console.log('[CraftSphere] Запуск с Deep Link аргументом:', this.pendingDeepLink);
    }

    app.on('second-instance', (_event, argv) => {
      if (!this.isHeadless) {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
          if (!this.mainWindow.isVisible()) this.mainWindow.show();
          if (this.mainWindow.isMinimized()) this.mainWindow.restore();
          this.mainWindow.focus();
        } else {
          void this.createWindow();
        }
      }

      const deepLinkUrl = findDeepLinkUrl(argv);
      if (deepLinkUrl) {
        this.handleDeepLinkUrl(deepLinkUrl);
      }
    });

    app.on('open-url', (event, url) => {
      event.preventDefault();
      this.handleDeepLinkUrl(url);
    });

    await app.whenReady();

    this.installStrictCsp();

    this.unregisterIpc = registerIpcHandlers(
      () => this.mainWindow,
      undefined,
      undefined,
      {
        getAuthToken: () => this.backendManager.getAuthToken(),
        isAllowedSenderUrl: (url) => this.isAllowedAppUrl(url),
      }
    );

    ipcMain.handle('app:get-pending-deep-link', (event) => {
      const senderUrl = event?.senderFrame?.url || '';
      if (!senderUrl || !this.isAllowedAppUrl(senderUrl)) return null;
      this.rendererReady = true;
      const link = this.pendingDeepLink;
      this.pendingDeepLink = null;
      return link;
    });

    ipcMain.handle('app:renderer-ready', (event) => {
      const senderUrl = event?.senderFrame?.url || '';
      if (!senderUrl || !this.isAllowedAppUrl(senderUrl)) return;
      this.rendererReady = true;
      this.flushPendingDeepLink();
    });

    this.trayManager.initialize();

    // Стартуем бэкенд заранее, чтобы в prod отдать UI через http://127.0.0.1:3001/ без Origin: null
    const backendStartPromise = this.backendManager.start().catch((err) => {
      console.error('[CraftSphere] Ошибка старта бэкенда:', err);
    });

    if (!this.isHeadless) {
      await this.createWindow();
    } else {
      console.log('[CraftSphere] Запуск в фоновом режиме (--headless) без графического окна.');
      await backendStartPromise;
    }

    byeDpiManager.start().catch((err) => {
      console.warn('[ByeDPI] Автозапуск не удался:', err);
    });

    this.setupLifecycleHooks();
  }

  private handleDeepLinkUrl(rawUrl: string): void {
    const payload = parseDeepLink(rawUrl);
    console.log('[CraftSphere] Получен Deep Link переход:', payload);

    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (!this.mainWindow.isVisible()) this.mainWindow.show();
      if (this.mainWindow.isMinimized()) this.mainWindow.restore();
      this.mainWindow.focus();

      if (this.rendererReady && !this.mainWindow.webContents.isLoading()) {
        this.mainWindow.webContents.send('deep-link:navigate', payload);
      } else {
        this.pendingDeepLink = payload;
      }
    } else {
      this.pendingDeepLink = payload;
      if (!this.isHeadless) {
        void this.createWindow();
      }
    }
  }

  private async createWindow(): Promise<void> {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.show();
      this.mainWindow.focus();
      return;
    }

    this.rendererReady = false;

    this.mainWindow = new BrowserWindow({
      width: 1366,
      height: 860,
      minWidth: 1024,
      minHeight: 680,
      show: true,
      backgroundColor: '#0a0b0c',
      title: 'CraftSphere — Minecraft Server Studio',
      titleBarStyle: 'hidden',
      icon: this.appIconPath,
      titleBarOverlay: {
        color: '#0d0f12',
        symbolColor: '#e2e8f0',
        height: 38,
      },
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        experimentalFeatures: false,
      },
    });

    this.mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      const safeUrl = validateExternalHttpUrl(url);
      if (safeUrl) {
        void shell.openExternal(safeUrl);
      }
      return { action: 'deny' };
    });

    this.mainWindow.webContents.on('will-navigate', (event, url) => {
      if (!this.isAllowedAppUrl(url)) {
        event.preventDefault();
        const safeUrl = validateExternalHttpUrl(url);
        if (safeUrl) {
          void shell.openExternal(safeUrl);
        }
      }
    });

    this.mainWindow.webContents.on('did-start-loading', () => {
      this.rendererReady = false;
    });

    this.mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
      console.error('[CraftSphere] Сбой загрузки интерфейса:', errorCode, errorDescription);
    });

    this.mainWindow.on('close', (event) => {
      if (!this.isQuitting) {
        event.preventDefault();
        this.mainWindow?.hide();
      }
    });

    this.mainWindow.on('closed', () => {
      this.mainWindow = null;
      this.rendererReady = false;
    });

    await this.loadFrontend();
  }

  private async loadFrontend(): Promise<void> {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return;

    if (this.isDev) {
      const devUrl = 'http://localhost:5173';
      try {
        console.log('[CraftSphere] Подключение к Vite Dev Server:', devUrl);
        await this.mainWindow.loadURL(devUrl);
        this.mainWindow.show();
        this.mainWindow.focus();
      } catch {
        console.warn('[CraftSphere] Повторная попытка подключения к dev серверу...');
        setTimeout(() => {
          if (this.mainWindow && !this.mainWindow.isDestroyed()) {
            this.mainWindow.loadURL(devUrl).catch(() => {});
          }
        }, 1500);
      }
      return;
    }

    // Prod: ждём Fastify и грузим http://127.0.0.1:3001/, чтобы Origin не был null (CORS/WS security)
    const readiness = await this.backendManager.waitForReady(15000);
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return;

    if (readiness === 'frontend') {
      const appUrl = `${this.backendManager.getBaseUrl()}/`;
      console.log('[CraftSphere] Загрузка веб-интерфейса с локального backend (same-origin):', appUrl);
      await this.mainWindow.loadURL(appUrl);
      this.mainWindow.show();
      this.mainWindow.focus();
      return;
    }

    if (this.prodFrontendPath) {
      console.warn(
        '[CraftSphere] Backend не отдал frontend/dist HTML вовремя — fallback на loadFile:',
        this.prodFrontendPath
      );
      await this.mainWindow.loadFile(this.prodFrontendPath);
      this.mainWindow.show();
      this.mainWindow.focus();
      return;
    }

    console.error('[CraftSphere] Файл интерфейса не найден ни по одному из путей!');
  }

  private setupLifecycleHooks(): void {
    app.on('before-quit', async (event) => {
      if (!this.isQuitting) {
        event.preventDefault();
        this.isQuitting = true;

        try {
          await this.backendManager.gracefulStop();
          await byeDpiManager.stop();
        } finally {
          this.trayManager.destroy();
          if (this.unregisterIpc) {
            this.unregisterIpc();
            this.unregisterIpc = null;
          }
          ipcMain.removeHandler('app:get-pending-deep-link');
          ipcMain.removeHandler('app:renderer-ready');
          app.exit(0);
        }
      }
    });

    app.on('window-all-closed', () => {
      // Оставляем работать в фоне / трее
    });

    app.on('activate', () => {
      if (this.mainWindow === null) {
        void this.createWindow();
      } else {
        this.trayManager.showWindow();
      }
    });
  }
}

const craftSphereApp = new CraftSphereDesktopApp();
craftSphereApp.init().catch((err) => {
  console.error('[CraftSphere Fatal] Сбой инициализации Electron:', err);
});
