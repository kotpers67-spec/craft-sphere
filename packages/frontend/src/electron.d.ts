export interface ElectronAPI {
  readonly platform: string;
  getAppVersion: () => Promise<string>;
  minimize: () => Promise<void>;
  maximize: () => Promise<void>;
  close: () => Promise<void>;
  minimizeToTray: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  pickJarFile: (defaultTitle?: string) => Promise<string | null>;
  pickFolder: (defaultTitle?: string) => Promise<string | null>;
  selectFolder: (defaultTitle?: string) => Promise<string | null>;
  selectTLauncherExecutable?: (defaultTitle?: string) => Promise<string | null>;
  openFolderInExplorer: (targetPath: string) => Promise<boolean>;
  openExternalUrl: (url: string) => Promise<boolean>;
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
  toggleByeDpi?: (enable?: boolean) => Promise<boolean>;
  isByeDpiActive?: () => Promise<boolean>;
  onServerStatusChange: (callback: (status: string) => void) => () => void;
  getPendingDeepLink?: () => Promise<any>;
  onDeepLinkNavigate?: (callback: (payload: any) => void) => () => void;
  onDeepLinkJoin?: (callback: (payload: any) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
    craftSphere?: ElectronAPI;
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
