import React, { useEffect, useState, useCallback, useRef, Suspense, lazy } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Sidebar, type NavTab } from './components/Sidebar';
import { Header } from './components/Header';
import { ToastProvider, useToast } from './components/Toast';
import { ThemeProvider } from './context/ThemeContext';
import { OverviewPage } from './pages/OverviewPage';
import { CommandPalette } from './components/CommandPalette';
import { PresetEffectsOverlay } from './components/PresetEffectsOverlay';
import { api } from './services/api';
import { friendsService } from './services/friendsService';
import { copyToClipboard } from './utils/clipboard';
import type { ServerFullState, ServerSoftwareType, ServerProfile } from '@craft-sphere/shared';

const ConsolePage = lazy(() =>
  import('./pages/ConsolePage').then((m) => ({ default: m.ConsolePage }))
);
const FriendsTunnelPage = lazy(() =>
  import('./pages/FriendsTunnelPage').then((m) => ({ default: m.FriendsTunnelPage }))
);
const ModsPluginsPage = lazy(() =>
  import('./pages/ModsPluginsPage').then((m) => ({ default: m.ModsPluginsPage }))
);
const BotsPage = lazy(() =>
  import('./pages/BotsPage').then((m) => ({ default: m.BotsPage }))
);
const SoftwarePage = lazy(() =>
  import('./pages/SoftwarePage').then((m) => ({ default: m.SoftwarePage }))
);
const OptionsPage = lazy(() =>
  import('./pages/OptionsPage').then((m) => ({ default: m.OptionsPage }))
);
const PlayersPage = lazy(() =>
  import('./pages/PlayersPage').then((m) => ({ default: m.PlayersPage }))
);
const FilesPage = lazy(() =>
  import('./pages/FilesPage').then((m) => ({ default: m.FilesPage }))
);
const WorldsBackupsPage = lazy(() =>
  import('./pages/WorldsBackupsPage').then((m) => ({ default: m.WorldsBackupsPage }))
);
const ImportServerModal = lazy(() =>
  import('./components/ImportServerModal').then((m) => ({ default: m.ImportServerModal }))
);
const JoinRoomModal = lazy(() =>
  import('./components/JoinRoomModal').then((m) => ({ default: m.JoinRoomModal }))
);
const QuickSetupWizard = lazy(() =>
  import('./components/QuickSetupWizard').then((m) => ({ default: m.QuickSetupWizard }))
);
const WelcomeOnboardingModal = lazy(() =>
  import('./components/WelcomeOnboardingModal').then((m) => ({ default: m.WelcomeOnboardingModal }))
);

const PageFallback: React.FC = () => (
  <div className="swiss-card p-8 flex items-center justify-center text-xs font-mono text-[var(--text-muted)]">
    Загрузка раздела…
  </div>
);

const AppContent: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<NavTab>('overview');
  const [state, setState] = useState<ServerFullState | null>(null);
  const [recentLogs, setRecentLogs] = useState<string[]>([]);
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState<string>('');
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isJoinRoomOpen, setIsJoinRoomOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [isWelcomeOpen, setIsWelcomeOpen] = useState<boolean>(() => {
    return !localStorage.getItem('craftsphere_onboarding_done');
  });
  const [deepLinkCode, setDeepLinkCode] = useState('');

  // Multi-server state with persistent localStorage
  const [servers, setServers] = useState<ServerProfile[]>(() => {
    try {
      const saved = localStorage.getItem('craftsphere_servers_v2');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [
      {
        id: 'srv-1',
        name: 'Основной сервер',
        software: 'paper',
        version: '1.21.4',
        port: 25565,
        autoStart: localStorage.getItem('craftsphere_autostart') === 'true',
      },
    ];
  });
  const [currentServerId, setCurrentServerId] = useState<string>(() => {
    return localStorage.getItem('craftsphere_current_server_id') || 'srv-1';
  });

  // Load initial settings & servers after warming auth token
  useEffect(() => {
    let active = true;
    api.getAuthToken().finally(() => {
      if (!active) return;
      api.getServers().then((backendServers) => {
        if (!active || !backendServers || backendServers.length === 0) return;
        setServers(backendServers);
        const cur = backendServers.find((s: any) => s.isCurrent) || backendServers[0];
        if (cur?.id) setCurrentServerId(cur.id);
      }).catch(() => {});
      api.getAppSettings().then((settings) => {
        if (!active) return;
        if (typeof settings?.discordWebhookUrl === 'string') {
          setDiscordWebhookUrl(settings.discordWebhookUrl);
        }
      }).catch(() => {});
    });
    return () => {
      active = false;
    };
  }, []);

  // Shared authenticated WS listener for live Overview logs, status, and metrics
  useEffect(() => {
    const unsub = api.subscribeWsEvents((payload: any) => {
      if (payload?.type === 'log' && typeof payload.message === 'string') {
        setRecentLogs((prev) => [...prev.slice(-29), payload.message]);
      } else if (payload?.type === 'status' && typeof payload.status === 'string') {
        setState((prev) => (prev ? { ...prev, status: payload.status } : prev));
      } else if (payload?.type === 'metrics' && payload.data) {
        setState((prev) =>
          prev
            ? {
                ...prev,
                status: payload.status || prev.status,
                playerCount:
                  typeof payload.playerCount === 'number' ? payload.playerCount : prev.playerCount,
                metrics: {
                  ...prev.metrics,
                  ...payload.data,
                },
              }
            : prev
        );
      }
    });
    return unsub;
  }, []);

  const updateToast = useToast();
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const settings = await api.getAppSettings();
        if (settings.autoUpdate === false) return;
        const upd = await api.checkAppUpdate();
        if (upd.updateAvailable && upd.latestVersion) {
          updateToast.info(
            `Доступно обновление v${upd.latestVersion}`,
            'Откройте Настройки, чтобы скачать и установить новую версию CraftSphere.'
          );
        }
      } catch {}
    }, 3000);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('craftsphere_servers_v2', JSON.stringify(servers));
    } catch {}
  }, [servers]);

  useEffect(() => {
    try {
      localStorage.setItem('craftsphere_current_server_id', currentServerId);
    } catch {}
  }, [currentServerId]);

  // Global Ctrl+K / Cmd+K listener for Command Palette
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  const toast = useToast();
  const autoStartedRef = useRef(false);

  const syncState = useCallback(async () => {
    try {
      const data = await api.getServerState();
      setState(data);
      if (data.software && data.version) {
        setServers((prev) =>
          prev.map((s) =>
            s.id === (data.currentServerId || currentServerId)
              ? {
                  ...s,
                  software: data.software,
                  version: data.version,
                }
              : s
          )
        );
      }
    } catch {}
  }, [currentServerId]);

  const prevStatusRef = React.useRef<string>(state?.status || 'offline');

  useEffect(() => {
    const prev = prevStatusRef.current;
    const curr = state?.status || 'offline';
    if (prev !== curr) {
      if (prev === 'starting' && curr === 'online') {
        toast.success('Сервер запущен', 'Готов принимать игроков!');
      } else if (prev === 'starting' && curr === 'offline') {
        toast.error(
          'Сервер не запустился',
          state?.lastError?.title || 'Процесс Java завершился с ошибкой'
        );
      } else if (prev === 'stopping' && curr === 'offline') {
        toast.info('Сервер остановлен', 'Процесс Java завершён штатно');
      }
      prevStatusRef.current = curr;
    }
  }, [state?.status, state?.lastError, toast]);

  useEffect(() => {
    syncState();
    const intervalMs = state?.status === 'starting' || state?.status === 'stopping' ? 1000 : 2500;
    const interval = setInterval(syncState, intervalMs);
    return () => clearInterval(interval);
  }, [syncState, state?.status]);

  // Auto-start check on startup
  useEffect(() => {
    const shouldAutoStart = localStorage.getItem('craftsphere_autostart') === 'true';
    if (shouldAutoStart && !autoStartedRef.current) {
      autoStartedRef.current = true;
      toast.info('Автозапуск сервера', 'Запуск сервера согласно сохранённым настройкам...');
      api
        .startServer()
        .then(() => syncState())
        .catch((err: any) => {
          toast.error('Ошибка автозапуска', err?.message || 'Не удалось запустить сервер');
        });
    }
  }, [syncState, toast]);

  // Deep Link handling (craft-sphere://join/CODE, craft-sphere://room/CODE)
  useEffect(() => {
    const handleDeepLink = (payload: any) => {
      if (!payload) return;
      if (payload.code && (payload.action === 'join' || payload.action === 'room' || !payload.action)) {
        const cleanCode = String(payload.code).trim().toUpperCase();
        if (cleanCode) {
          setDeepLinkCode(cleanCode);
          setIsJoinRoomOpen(true);
          toast.info('Приглашение в комнату', `Открытие комнаты ${cleanCode}...`);
        }
      } else if (payload.action === 'server') {
        if (payload.params?.cmd === 'start' || payload.path === '/server/start') {
          api.startServer().then(() => syncState());
        }
      }
    };

    const electronAPI = window.craftSphere || window.electronAPI;
    const unsub = electronAPI?.onDeepLinkNavigate ? electronAPI.onDeepLinkNavigate(handleDeepLink) : undefined;
    if (electronAPI?.notifyRendererReady) {
      Promise.resolve(electronAPI.notifyRendererReady()).catch(() => {});
    }
    if (electronAPI?.getPendingDeepLink) {
      electronAPI.getPendingDeepLink().then(handleDeepLink).catch(() => {});
    }
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, [syncState, toast]);

  const handleSaveWebhook = useCallback((url: string) => {
    setDiscordWebhookUrl(url);
    api.saveAppSettings({ discordWebhookUrl: url }).catch(() => {});
  }, []);

  const handleStart = async () => {
    toast.info('Запуск сервера', 'Инициализация ядра Minecraft...');
    try {
      const res = await api.startServer();
      await syncState();
      if (!res.success) {
        toast.error('Не удалось запустить сервер', res.message);
      }
    } catch (err: any) {
      toast.error('Не удалось запустить сервер', err?.message || 'Ошибка соединения с бэкендом');
    }
  };

  const handleStop = async () => {
    toast.warning('Остановка сервера', 'Сохранение чанков и игрового мира...');
    try {
      const res = await api.stopServer();
      await syncState();
      if (!res.success) {
        toast.warning('Остановка', res.message);
      }
    } catch (err: any) {
      toast.error('Ошибка остановки', err?.message || 'Не удалось остановить сервер');
    }
  };

  const handleRestart = async () => {
    toast.warning('Перезагрузка', 'Перезапуск контейнера сервера...');
    try {
      await api.restartServer();
      await syncState();
    } catch (err: any) {
      toast.error('Ошибка перезапуска', err?.message || 'Не удалось перезапустить сервер');
    }
  };

  const handleKill = async () => {
    toast.error('Принудительное завершение', 'Процесс завершён аварийно (SIGKILL)');
    try {
      await api.killServer();
      await syncState();
    } catch (err: any) {
      toast.error('Ошибка завершения', err?.message || 'Не удалось завершить процесс');
    }
  };

  const handleCoreChanged = (software: ServerSoftwareType, version: string) => {
    toast.success('Ядро переключено', `Установлено ${software.toUpperCase()} ${version}`);
    setServers((prev) =>
      prev.map((s) => (s.id === currentServerId ? { ...s, software, version } : s))
    );
    syncState();
  };

  const handleSelectServer = async (id: string) => {
    const res = await api.switchServer(id);
    if (!res.success) {
      toast.error('Не удалось переключить сервер', res.message || 'Остановите текущий сервер перед переключением.');
      return;
    }
    setCurrentServerId(id);
    setServers((prev) => prev.map((s) => ({ ...s, isCurrent: s.id === id })));
    await syncState();
    const target = servers.find((s) => s.id === id);
    if (target) {
      toast.info('Сервер переключён', `Выбран сервер «${target.name}» (${target.software} ${target.version})`);
    }
  };

  const handleCreateServer = async (name: string, software: ServerSoftwareType, version: string) => {
    const res = await api.createServer(name, software, version);
    if (!res.success || !res.server) {
      toast.error('Не удалось создать сервер', res.message || 'Ошибка создания профиля');
      return;
    }
    setServers((prev) => [...prev.map((s) => ({ ...s, isCurrent: false })), res.server]);
    setCurrentServerId(res.server.id);
    await syncState();
    toast.success('Сервер создан!', `Сервер «${name}» готов к настройке и запуску.`);
  };

  const handleDeleteServer = async (id: string) => {
    if (servers.length <= 1) {
      toast.warning('Запрещено', 'Нельзя удалить единственный оставшийся сервер.');
      return;
    }
    const res = await api.deleteServer(id);
    if (!res.success) {
      toast.error('Не удалось удалить сервер', res.message || 'Ошибка удаления');
      return;
    }
    const nextList = res.servers || servers.filter((s) => s.id !== id);
    setServers(nextList);
    const cur = nextList.find((s: any) => s.isCurrent) || nextList[0];
    if (cur?.id) setCurrentServerId(cur.id);
    await syncState();
    toast.info('Сервер удалён', 'Профиль сервера очищен.');
  };

  if (!state) {
    return (
      <div className="h-screen w-screen swiss-ambient-bg flex items-center justify-center text-[var(--text-muted)] text-xs font-mono">
        Загрузка CraftSphere Engine...
      </div>
    );
  }

  const serverAddress =
    state.tunnel?.enabled && state.tunnel?.isOnline && (state.tunnel?.address || state.tunnel?.publicAddress)
      ? (state.tunnel.address || state.tunnel.publicAddress)!
      : state.port === 25565
      ? '127.0.0.1'
      : `127.0.0.1:${state.port}`;

  const handleCopyAddress = async () => {
    const ok = await copyToClipboard(serverAddress);
    if (ok) {
      toast.success('Адрес скопирован', serverAddress);
    } else {
      toast.error('Ошибка копирования', 'Не удалось скопировать адрес');
    }
  };

  const handlePlayMinecraft = async () => {
    await copyToClipboard(serverAddress);
    const electronApi = window.craftSphere || window.electronAPI;
    const customPath = localStorage.getItem('craftsphere_tlauncher_path') || undefined;
    if (electronApi?.launchMinecraft) {
      const res = await electronApi.launchMinecraft({ customPath, serverAddress });
      if (res.success) {
        toast.success('TLauncher запущен', `Адрес ${serverAddress} скопирован в буфер обмена`);
      } else {
        toast.warning('Адрес скопирован', res.message || `Адрес ${serverAddress} в буфере обмена. Откройте TLauncher вручную.`);
      }
    } else {
      toast.success('Адрес скопирован', `${serverAddress} скопирован в буфер обмена`);
    }
  };

  return (
    <div className="flex h-screen w-screen swiss-ambient-bg overflow-hidden font-sans">
      <Sidebar
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        serverStatus={state.status}
        software={state.software}
        version={state.version}
      />

      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        <Header
          status={state.status}
          serverAddress={serverAddress}
          servers={servers}
          currentServerId={currentServerId}
          currentTab={currentTab}
          onSelectTab={setCurrentTab}
          onSelectServer={handleSelectServer}
          onCreateServer={handleCreateServer}
          onDeleteServer={handleDeleteServer}
          onStart={handleStart}
          onStop={handleStop}
          onRestart={handleRestart}
          onKill={handleKill}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
          onOpenWizard={() => setIsWizardOpen(true)}
          onOpenImport={() => setIsImportModalOpen(true)}
          onOpenJoinRoom={() => setIsJoinRoomOpen(true)}
          onPlayMinecraft={handlePlayMinecraft}
        />

        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <AnimatePresence mode="wait">
            <motion.div
              key={currentTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.14, ease: 'easeOut' }}
              className="max-w-7xl mx-auto"
            >
              <Suspense fallback={<PageFallback />}>
                {currentTab === 'overview' && (
                  <OverviewPage
                    state={state}
                    recentLogs={recentLogs}
                    onNavigate={setCurrentTab}
                    onStart={handleStart}
                    onStop={handleStop}
                    onPlayMinecraft={handlePlayMinecraft}
                  />
                )}
                {currentTab === 'console' && <ConsolePage status={state.status} />}
                {currentTab === 'friends' && (
                  <FriendsTunnelPage
                    tunnel={state.tunnel}
                    gameVersion={state.version}
                    serverStatus={state.status}
                    serverTps={state.metrics?.tps ?? null}
                    discordWebhookUrl={discordWebhookUrl}
                    onSaveWebhook={handleSaveWebhook}
                  />
                )}
                {currentTab === 'bots' && (
                  <BotsPage
                    serverVersion={state.version}
                    serverPort={state.port}
                    onlineMode={Boolean(state.onlineMode)}
                  />
                )}
                {currentTab === 'mods' && (
                  <ModsPluginsPage
                    serverSoftware={state.software}
                    serverVersion={state.version}
                    serverStatus={state.status}
                  />
                )}
                {currentTab === 'software' && (
                  <SoftwarePage
                    currentSoftware={state.software}
                    currentVersion={state.version}
                    onCoreChanged={handleCoreChanged}
                  />
                )}
                {currentTab === 'options' && <OptionsPage />}
                {currentTab === 'players' && <PlayersPage serverStatus={state.status} />}
                {currentTab === 'files' && <FilesPage />}
                {currentTab === 'worlds' && <WorldsBackupsPage />}
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        currentTab={currentTab}
        serverStatus={state.status}
        serverAddress={serverAddress}
        onSelectTab={setCurrentTab}
        onStart={handleStart}
        onStop={handleStop}
        onRestart={handleRestart}
        onKill={handleKill}
        onOpenWizard={() => setIsWizardOpen(true)}
        onCopyAddress={handleCopyAddress}
        onOpenJoinRoom={() => setIsJoinRoomOpen(true)}
      />

      {isWizardOpen && (
        <Suspense fallback={null}>
          <QuickSetupWizard
            isOpen={isWizardOpen}
            onClose={() => setIsWizardOpen(false)}
            currentSoftware={state.software}
            currentVersion={state.version}
            currentPort={state.port}
            onOpenImport={() => setIsImportModalOpen(true)}
            onComplete={({ software, version, port }) => {
              setServers((prev) =>
                prev.map((s) =>
                  s.id === currentServerId ? { ...s, software, version, port } : s
                )
              );
              syncState();
            }}
          />
        </Suspense>
      )}

      {isImportModalOpen && (
        <Suspense fallback={null}>
          <ImportServerModal
            isOpen={isImportModalOpen}
            onClose={() => setIsImportModalOpen(false)}
            onImportSuccess={(newServer) => {
              setServers((prev) => {
                const exists = prev.some((s) => s.id === newServer.id);
                if (exists) return prev.map((s) => (s.id === newServer.id ? newServer : s));
                return [...prev, newServer];
              });
              setCurrentServerId(newServer.id);
              setCurrentTab('overview');
              api.getServerState().then((s) => setState(s)).catch(() => {});
            }}
          />
        </Suspense>
      )}

      {isJoinRoomOpen && (
        <Suspense fallback={null}>
          <JoinRoomModal
            isOpen={isJoinRoomOpen}
            onClose={() => {
              setIsJoinRoomOpen(false);
              setDeepLinkCode('');
            }}
            defaultRelayUrl={friendsService.getRelayUrl()}
            initialCode={deepLinkCode}
          />
        </Suspense>
      )}

      {isWelcomeOpen && (
        <Suspense fallback={null}>
          <WelcomeOnboardingModal
            isOpen={isWelcomeOpen}
            onClose={() => setIsWelcomeOpen(false)}
            onCreateFirstServer={handleCreateServer}
            onOpenImport={() => setIsImportModalOpen(true)}
          />
        </Suspense>
      )}
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <ToastProvider>
        <PresetEffectsOverlay />
        <AppContent />
      </ToastProvider>
    </ThemeProvider>
  );
};

export default App;
