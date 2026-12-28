import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';
import type { DeepLinkPayload } from './deep-link';

export type ServerLifecycleStatus =
  | 'starting'
  | 'online'
  | 'restarting'
  | 'stopping'
  | 'offline'
  | 'error';

export interface CraftSphereElectronAPI {
  readonly platform: NodeJS.Platform;
  getAppVersion(): Promise<string>;
  getAuthToken(): Promise<string | null>;
  notifyRendererReady(): Promise<void>;
  minimize(): Promise<void>;
  maximize(): Promise<void>;
  close(): Promise<void>;
  minimizeToTray(): Promise<void>;
  isMaximized(): Promise<boolean>;
  pickJarFile(defaultTitle?: string): Promise<string | null>;
  pickFolder(defaultTitle?: string): Promise<string | null>;
  selectFolder(defaultTitle?: string): Promise<string | null>;
  openDirectory(defaultTitle?: string): Promise<string | null>;
  selectTLauncherExecutable(defaultTitle?: string): Promise<string | null>;
  openFolderInExplorer(targetPath: string): Promise<boolean>;
  openExternalUrl(url: string): Promise<boolean>;
  openExternal(url: string): Promise<boolean>;
  copyToClipboard(text: string): Promise<boolean>;
  notify(title: string, body: string): Promise<void>;
  getLocalMods(): Promise<string[]>;
  syncModFile(fileName: string, downloadUrl: string): Promise<boolean>;
  launchMinecraft(options?: {
    customPath?: string;
    serverAddress?: string;
  }): Promise<{
    success: boolean;
    launchedPath?: string;
    copiedAddress?: boolean;
    error?: string;
    message?: string;
  }>;
  toggleByeDpi(enable?: boolean): Promise<boolean>;
  isByeDpiActive(): Promise<boolean>;
  onServerStatusChange(callback: (status: ServerLifecycleStatus | string) => void): () => void;
  getPendingDeepLink(): Promise<DeepLinkPayload | null>;
  onDeepLinkNavigate(callback: (payload: DeepLinkPayload) => void): () => void;
  onDeepLinkJoin(callback: (payload: DeepLinkPayload) => void): () => void;
}

const openExternalImpl = (url: string): Promise<boolean> => {
  return ipcRenderer.invoke('system:open-external', url);
};

const electronAPI: CraftSphereElectronAPI = {
  platform: process.platform,

  getAppVersion: (): Promise<string> => {
    return ipcRenderer.invoke('app:get-version');
  },

  getAuthToken: (): Promise<string | null> => {
    return ipcRenderer.invoke('app:get-auth-token');
  },

  notifyRendererReady: (): Promise<void> => {
    return ipcRenderer.invoke('app:renderer-ready');
  },

  minimize: (): Promise<void> => {
    return ipcRenderer.invoke('window:minimize');
  },

  maximize: (): Promise<void> => {
    return ipcRenderer.invoke('window:maximize');
  },

  close: (): Promise<void> => {
    return ipcRenderer.invoke('window:close');
  },

  minimizeToTray: (): Promise<void> => {
    return ipcRenderer.invoke('window:minimize-to-tray');
  },

  isMaximized: (): Promise<boolean> => {
    return ipcRenderer.invoke('window:is-maximized');
  },

  pickJarFile: (defaultTitle?: string): Promise<string | null> => {
    return ipcRenderer.invoke('dialog:pick-jar', defaultTitle);
  },

  pickFolder: (defaultTitle?: string): Promise<string | null> => {
    return ipcRenderer.invoke('dialog:pick-folder', defaultTitle);
  },

  selectFolder: (defaultTitle?: string): Promise<string | null> => {
    return ipcRenderer.invoke('dialog:select-folder', defaultTitle);
  },

  openDirectory: (defaultTitle?: string): Promise<string | null> => {
    return ipcRenderer.invoke('dialog:open-directory', defaultTitle);
  },

  selectTLauncherExecutable: (defaultTitle?: string): Promise<string | null> => {
    return ipcRenderer.invoke('dialog:select-executable', defaultTitle);
  },

  openFolderInExplorer: (targetPath: string): Promise<boolean> => {
    return ipcRenderer.invoke('system:open-folder', targetPath);
  },

  openExternalUrl: openExternalImpl,

  openExternal: openExternalImpl,

  copyToClipboard: (text: string): Promise<boolean> => {
    return ipcRenderer.invoke('system:copy-to-clipboard', text);
  },

  notify: (title: string, body: string): Promise<void> => {
    return ipcRenderer.invoke('app:notify', { title, body });
  },

  getLocalMods: (): Promise<string[]> => {
    return ipcRenderer.invoke('minecraft:get-local-mods');
  },

  syncModFile: (fileName: string, downloadUrl: string): Promise<boolean> => {
    return ipcRenderer.invoke('minecraft:sync-mod-file', { fileName, downloadUrl });
  },

  launchMinecraft: (options?: {
    customPath?: string;
    serverAddress?: string;
  }): Promise<{
    success: boolean;
    launchedPath?: string;
    copiedAddress?: boolean;
    error?: string;
    message?: string;
  }> => {
    return ipcRenderer.invoke('minecraft:launch', options);
  },

  toggleByeDpi: (enable?: boolean): Promise<boolean> => {
    return ipcRenderer.invoke('app:toggleByeDpi', enable);
  },

  isByeDpiActive: (): Promise<boolean> => {
    return ipcRenderer.invoke('app:isByeDpiActive');
  },

  onServerStatusChange: (callback: (status: ServerLifecycleStatus | string) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, status: ServerLifecycleStatus | string) => callback(status);
    ipcRenderer.on('server:status-changed', handler);
    return () => {
      ipcRenderer.removeListener('server:status-changed', handler);
    };
  },

  getPendingDeepLink: (): Promise<DeepLinkPayload | null> => {
    return ipcRenderer.invoke('app:get-pending-deep-link');
  },

  onDeepLinkNavigate: (callback: (payload: DeepLinkPayload) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: DeepLinkPayload) => callback(payload);
    ipcRenderer.on('deep-link:navigate', handler);
    return () => {
      ipcRenderer.removeListener('deep-link:navigate', handler);
    };
  },

  onDeepLinkJoin: (callback: (payload: DeepLinkPayload) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, payload: DeepLinkPayload) => {
      if (payload && (payload.action === 'join' || payload.action === 'room' || Boolean(payload.code))) {
        callback(payload);
      }
    };
    ipcRenderer.on('deep-link:navigate', handler);
    return () => {
      ipcRenderer.removeListener('deep-link:navigate', handler);
    };
  },
};

contextBridge.exposeInMainWorld('craftSphere', electronAPI);
contextBridge.exposeInMainWorld('electronAPI', electronAPI);
