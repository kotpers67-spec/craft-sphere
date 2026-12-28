export type ServerLifecycleStatus =
  | 'starting'
  | 'online'
  | 'restarting'
  | 'stopping'
  | 'offline'
  | 'error';

export interface DeepLinkPayload {
  raw?: string;
  action?: string;
  code?: string;
  path?: string;
  params?: Record<string, string>;
}

export interface ElectronAPI {
  readonly platform: string;
  getAppVersion: () => Promise<string>;
  getAuthToken: () => Promise<string | null>;
  notifyRendererReady: () => Promise<void>;
  minimize: () => Promise<void>;
  maximize: () => Promise<void>;
  close: () => Promise<void>;
  minimizeToTray: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  pickJarFile: (defaultTitle?: string) => Promise<string | null>;
  pickFolder: (defaultTitle?: string) => Promise<string | null>;
  selectFolder: (defaultTitle?: string) => Promise<string | null>;
  openDirectory: (defaultTitle?: string) => Promise<string | null>;
  selectTLauncherExecutable: (defaultTitle?: string) => Promise<string | null>;
  openFolderInExplorer: (targetPath: string) => Promise<boolean>;
  openExternalUrl: (url: string) => Promise<boolean>;
  openExternal: (url: string) => Promise<boolean>;
  copyToClipboard: (text: string) => Promise<boolean>;
  notify: (title: string, body: string) => Promise<void>;
  getLocalMods: () => Promise<string[]>;
  syncModFile: (fileName: string, downloadUrl: string) => Promise<boolean>;
  launchMinecraft: (options?: {
    customPath?: string;
    serverAddress?: string;
  }) => Promise<{
    success: boolean;
    launchedPath?: string;
    copiedAddress?: boolean;
    error?: string;
    message?: string;
  }>;
  toggleByeDpi: (enable?: boolean) => Promise<boolean>;
  isByeDpiActive: () => Promise<boolean>;
  onServerStatusChange: (callback: (status: ServerLifecycleStatus | string) => void) => () => void;
  getPendingDeepLink: () => Promise<DeepLinkPayload | null>;
  onDeepLinkNavigate: (callback: (payload: DeepLinkPayload) => void) => () => void;
  onDeepLinkJoin: (callback: (payload: DeepLinkPayload) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: Partial<ElectronAPI>;
    craftSphere?: Partial<ElectronAPI>;
  }
}

declare module '*.svg' {
  const content: string;
  export default content;
}

declare module '*.png' {
  const content: string;
  export default content;
}
