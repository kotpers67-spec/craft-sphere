import { app, BrowserWindow, Menu, nativeImage, NativeImage, Tray, shell } from 'electron';
import fs from 'fs';

export class TrayManager {
  private tray: Tray | null = null;

  constructor(
    private readonly getWindow: () => BrowserWindow | null,
    private readonly onStopServer: () => Promise<void>,
    private readonly onCreateWindow?: () => Promise<void>,
    private readonly iconPath?: string
  ) {}

  public initialize(): void {
    if (this.tray) return;

    const iconImage = this.loadTrayIcon();
    this.tray = new Tray(iconImage);
    this.tray.setToolTip('CraftSphere - Minecraft Server Studio');

    this.tray.on('click', () => {
      this.toggleWindowVisibility();
    });

    this.tray.on('double-click', () => {
      this.showWindow();
    });

    this.updateContextMenu();
  }

  public updateContextMenu(): void {
    if (!this.tray) return;

    const contextMenu = Menu.buildFromTemplate([
      { label: 'CraftSphere Platform', enabled: false },
      { type: 'separator' },
      {
        label: 'Открыть Web UI в браузере (127.0.0.1:3001)',
        click: () => {
          shell.openExternal('http://127.0.0.1:3001');
        },
      },
      {
        label: 'Показать графическое окно',
        click: () => {
          if (this.onCreateWindow && !this.getWindow()) {
            void this.onCreateWindow();
          } else {
            this.showWindow();
          }
        },
      },
      {
        label: 'Скрыть окно',
        click: () => this.hideWindow(),
      },
      { type: 'separator' },
      {
        label: 'Остановить сервер Minecraft',
        click: async () => {
          await this.onStopServer();
        },
      },
      {
        label: 'Выход',
        click: () => {
          app.quit();
        },
      },
    ]);

    this.tray.setContextMenu(contextMenu);
  }

  private toggleWindowVisibility(): void {
    const win = this.getWindow();
    if (!win) return;

    if (win.isVisible() && !win.isMinimized()) {
      win.hide();
    } else {
      this.showWindow();
    }
  }

  public showWindow(): void {
    const win = this.getWindow();
    if (!win) return;

    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  public hideWindow(): void {
    const win = this.getWindow();
    if (!win) return;
    win.hide();
  }

  public destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }

  private loadTrayIcon(): NativeImage {
    if (this.iconPath && fs.existsSync(this.iconPath)) {
      const img = nativeImage.createFromPath(this.iconPath);
      if (!img.isEmpty()) {
        return img.resize({ width: 16, height: 16 });
      }
    }
    return this.createDefaultIcon();
  }

  private createDefaultIcon(): NativeImage {
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAAERJREFUOE9jZKAQMFKon2HUAAYGhm+4FGE0' +
      'g6kF0DWDFIEwVjG4AbgUwhTB+DCbUG4gWTM2hTCb0DWDMkK3k5uK8AYGAFwzCC1e9e7OAAAAAElFTkSuQmCC';
    return nativeImage.createFromDataURL(`data:image/png;base64,${pngBase64}`);
  }
}
