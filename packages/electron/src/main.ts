import { app, BrowserWindow, shell, ipcMain, dialog, type IpcMainInvokeEvent } from 'electron';
import { NativeDiagnostics, trustedRendererUrl, type ChoiceStatus } from './native-diagnostics';
import path from 'path';
import fs from 'fs';
import { BackendProcessManager } from './backend-manager';
import { TrayManager } from './tray-manager';
import { registerIpcHandlers } from './ipc-handlers';
import { byeDpiManager } from './byedpi-manager';
import {
  registerProtocolClient,
  findDeepLinkUrl,
  parseDeepLink,
  type DeepLinkPayload,
} from './deep-link';

function findFrontendHtmlPath(): string | null {
  const candidates = [
    path.resolve(process.resourcesPath || '', 'app/frontend/dist/index.html'),
    path.resolve(process.resourcesPath || '', 'app/packages/frontend/dist/index.html'),
    path.resolve(__dirname, '../frontend/dist/index.html'),
    path.resolve(__dirname, '../../frontend/dist/index.html'),
    path.resolve(__dirname, '../../../packages/frontend/dist/index.html'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

class CraftSphereDesktopApp {
  private mainWindow: BrowserWindow | null = null;
  private backendManager: BackendProcessManager;
  private trayManager: TrayManager;
  private unregisterIpc: (() => void) | null = null;
  private isQuitting: boolean = false;
  private pendingDeepLink: DeepLinkPayload | null = null;
  private nativeDiagnostics: NativeDiagnostics | null = null;
  private diagnosticsFrontendPath: string | null = null;
  private readonly isDev: boolean;
  private readonly isHeadless: boolean;

  constructor() {
    const prodFrontend = findFrontendHtmlPath();
    this.isDev = process.env.NODE_ENV === 'development' && !prodFrontend;
    this.isHeadless =
      process.argv.includes('--headless') ||
      process.argv.includes('--no-gui') ||
      process.argv.includes('-headless') ||
      process.argv.includes('-no-gui') ||
      process.env.HEADLESS === '1';
    this.backendManager = new BackendProcessManager(this.isDev);
    this.trayManager = new TrayManager(
      () => this.mainWindow,
      () => this.backendManager.gracefulStop(),
      () => this.createWindow()
    );
  }

  public async init(): Promise<void> {
    // Регистрация URL-схемы craft-sphere:// для Deep Linking
    registerProtocolClient(app);

    const gotLock = app.requestSingleInstanceLock();
    if (!gotLock) {
      app.quit();
      return;
    }

    // Извлечение Deep Link при первичном запуске
    const initialDeepLinkUrl = findDeepLinkUrl(process.argv);
    if (initialDeepLinkUrl) {
      this.pendingDeepLink = parseDeepLink(initialDeepLinkUrl);
      console.log('[CraftSphere] Запуск с Deep Link аргументом:', this.pendingDeepLink);
    }

    app.on('second-instance', (_event, argv) => {
      if (this.mainWindow) {
        if (!this.mainWindow.isVisible()) this.mainWindow.show();
        if (this.mainWindow.isMinimized()) this.mainWindow.restore();
        this.mainWindow.focus();
      } else {
        this.createWindow();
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

    this.unregisterIpc = registerIpcHandlers(() => this.mainWindow);
    // Only the exact packaged index.html main frame may access the fixed diagnostics interface.
    const expected = findFrontendHtmlPath();
    if (app.isPackaged && !this.isDev && !this.isHeadless && process.platform === 'win32' && expected) {
      this.diagnosticsFrontendPath=expected;
      this.nativeDiagnostics=new NativeDiagnostics(app.getPath('userData'),app.getVersion());
    }
    const trusted=(event:IpcMainInvokeEvent)=>!!(this.mainWindow && !this.mainWindow.isDestroyed() &&
      this.diagnosticsFrontendPath && event.sender===this.mainWindow.webContents &&
      !!event.senderFrame && event.senderFrame===this.mainWindow.webContents.mainFrame &&
      trustedRendererUrl(event.senderFrame.url,this.diagnosticsFrontendPath));
    const unavailable:ChoiceStatus={available:false,allowed:null,saved:false};
    ipcMain.handle('diagnostics:status',(event)=>trusted(event)&&this.nativeDiagnostics?this.nativeDiagnostics.status():unavailable);
    ipcMain.handle('diagnostics:choose',async(event,allowed:unknown)=>{
      if(!trusted(event)||!this.nativeDiagnostics||!this.mainWindow)return unavailable;
      return this.nativeDiagnostics.choose(allowed,async()=>{
        const result=await dialog.showMessageBox(this.mainWindow!,{
          type:'question',title:'CraftSphere — диагностика',
          message:'Разрешить отправку необязательной диагностики?',
          detail:'На сервер диагностики HDB отправляется версия программы, Windows, случайный ID установки, запуск/активность и только категория ошибки. IP используется отдельно для защиты сервера. Личные данные, тексты ошибок, адреса и записи не отправляются. Вы можете отключить отправку в настройках.',
          buttons:['Разрешить','Нет, спасибо'],defaultId:1,cancelId:1,noLink:true
        });
        return result.response===0 && trusted(event);
      });
    });
    ipcMain.handle('diagnostics:event',(event,kind:unknown,code:unknown)=>trusted(event)&&this.nativeDiagnostics?this.nativeDiagnostics.event(kind,code):false);

    ipcMain.handle('app:get-pending-deep-link', () => {
      const link = this.pendingDeepLink;
      this.pendingDeepLink = null;
      return link;
    });

    this.trayManager.initialize();

    if (!this.isHeadless) {
      await this.createWindow();
    } else {
      console.log('[CraftSphere] Запуск в фоновом режиме (--headless) без графического окна.');
    }

    // Запускаем бэкенд в фоне без блокировки показа окна
    this.backendManager.start().catch((err) => {
      console.error('[CraftSphere] Ошибка старта бэкенда:', err);
    });

    // Запуск встроенного обхода DPI (ByeDPI) для обхода блокировок Render, Discord и модов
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

      if (this.mainWindow.webContents && !this.mainWindow.webContents.isLoading()) {
        this.mainWindow.webContents.send('deep-link:navigate', payload);
      } else {
        this.pendingDeepLink = payload;
      }
    } else {
      this.pendingDeepLink = payload;
      this.createWindow();
    }
  }

  private async createWindow(): Promise<void> {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.show();
      this.mainWindow.focus();
      return;
    }

    const icoCandidate = path.resolve(__dirname, '../../assets/icon.ico');
    const pngCandidate = path.resolve(__dirname, '../../assets/icon.png');
    const iconPath = fs.existsSync(icoCandidate) ? icoCandidate : (fs.existsSync(pngCandidate) ? pngCandidate : undefined);

    this.mainWindow = new BrowserWindow({
      width: 1366,
      height: 860,
      minWidth: 1024,
      minHeight: 680,
      show: true,
      backgroundColor: '#0a0b0c',
      title: 'CraftSphere — Minecraft Server Studio',
      titleBarStyle: 'hidden',
      icon: iconPath,
      titleBarOverlay: {
        color: '#0d0f12',
        symbolColor: '#e2e8f0',
        height: 38,
      },
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        webSecurity: true,
      },
    });

    this.mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http:') || url.startsWith('https:')) {
        shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    this.mainWindow.webContents.on('will-navigate', (event, url) => {
      const isAllowed =
        url.startsWith('file://') ||
        (this.isDev && url.startsWith('http://localhost:5173'));
      if (!isAllowed) {
        event.preventDefault();
        if (url.startsWith('http://') || url.startsWith('https://')) {
          shell.openExternal(url);
        }
      }
    });

    this.mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
      console.error('[CraftSphere] Сбой загрузки интерфейса:', errorCode, errorDescription);
    });

    this.mainWindow.webContents.on('did-finish-load', () => {
      if (this.pendingDeepLink && this.mainWindow && !this.mainWindow.isDestroyed()) {
        const payload = this.pendingDeepLink;
        setTimeout(() => {
          if (this.mainWindow && !this.mainWindow.isDestroyed()) {
            this.mainWindow.webContents.send('deep-link:navigate', payload);
          }
        }, 300);
      }
    });

    this.mainWindow.on('close', (event) => {
      if (!this.isQuitting) {
        event.preventDefault();
        this.mainWindow?.hide();
      }
    });

    await this.loadFrontend();
  }

  private async loadFrontend(): Promise<void> {
    if (!this.mainWindow) return;

    const prodPath = findFrontendHtmlPath();
    if (prodPath) {
      console.log('[CraftSphere] Загрузка локального веб-интерфейса:', prodPath);
      await this.mainWindow.loadFile(prodPath);
      this.mainWindow.show();
      this.mainWindow.focus();
      return;
    }

    if (this.isDev) {
      const devUrl = 'http://localhost:5173';
      try {
        console.log('[CraftSphere] Подключение к Vite Dev Server:', devUrl);
        await this.mainWindow.loadURL(devUrl);
        this.mainWindow.show();
        this.mainWindow.focus();
      } catch (err) {
        console.warn(`[CraftSphere] Повторная попытка подключения к dev серверу...`);
        setTimeout(() => {
          if (this.mainWindow && !this.mainWindow.isDestroyed()) {
            this.mainWindow.loadURL(devUrl).catch(() => {});
          }
        }, 1500);
      }
    } else {
      console.error('[CraftSphere] Файл интерфейса не найден ни по одному из путей!');
    }
  }

  private setupLifecycleHooks(): void {
    app.on('before-quit', async (event) => {
      if (!this.isQuitting) {
        event.preventDefault();
        this.isQuitting = true;
        this.nativeDiagnostics?.stop();

        try {
          await this.backendManager.gracefulStop();
          await byeDpiManager.stop();
        } finally {
          this.trayManager.destroy();
          if (this.unregisterIpc) {
            this.unregisterIpc();
            this.unregisterIpc = null;
          }
          app.exit(0);
        }
      }
    });

    app.on('window-all-closed', () => {
      // Оставляем работать в фоне / трее
    });

    app.on('activate', () => {
      if (this.mainWindow === null) {
        this.createWindow();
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
