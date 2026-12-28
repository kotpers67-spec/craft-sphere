import React, { useState, useRef, useEffect } from 'react';
import {
  Play,
  Square,
  RotateCw,
  Skull,
  Copy,
  Check,
  LogIn,
  Search,
  FolderInput,
  Wand2,
  Gamepad2,
} from 'lucide-react';
import { StatusBadge } from './StatusBadge';
import { ServerSelector } from './ServerSelector';
import { ThemeSelector } from './ThemeSelector';
import { NAV_ITEMS, type NavTab } from './Sidebar';
import { useTheme } from '../context/ThemeContext';
import { useToast } from './Toast';
import type { ServerStatus, ServerProfile, ServerSoftwareType } from '@craft-sphere/shared';
import { copyToClipboard } from '../utils/clipboard';
import iconSvg from '../assets/icon.svg';

interface HeaderProps {
  status: ServerStatus;
  serverAddress: string;
  servers: ServerProfile[];
  currentServerId: string;
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onSelectServer: (id: string) => void;
  onCreateServer: (name: string, software: ServerSoftwareType, version: string) => Promise<void>;
  onDeleteServer?: (id: string) => Promise<void>;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onKill: () => void;
  onOpenCommandPalette: () => void;
  onOpenWizard: () => void;
  onOpenImport?: () => void;
  onOpenJoinRoom?: () => void;
  onPlayMinecraft?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  status,
  serverAddress,
  servers,
  currentServerId,
  currentTab,
  onSelectTab,
  onSelectServer,
  onCreateServer,
  onDeleteServer,
  onStart,
  onStop,
  onRestart,
  onKill,
  onOpenCommandPalette,
  onOpenWizard,
  onOpenImport,
  onOpenJoinRoom,
  onPlayMinecraft,
}) => {
  const { layout } = useTheme();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useToast();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const copyAddress = async () => {
    const ok = await copyToClipboard(serverAddress);
    if (ok) {
      setCopied(true);
      toast.success('Адрес скопирован', serverAddress);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error('Ошибка копирования', 'Не удалось скопировать адрес');
    }
  };

  const isOnline = status === 'online';
  const isStarting = status === 'starting';
  const isStopping = status === 'stopping';
  const isOffline = status === 'offline';

  return (
    <div className="shrink-0 z-30">
      <header
        style={{
          WebkitAppRegion: 'drag',
          backgroundColor: 'var(--bg-header)',
          borderColor: 'var(--border-subtle)',
        } as any}
        className="relative min-h-14 h-14 py-2 border-b px-3 pr-[148px] flex items-center justify-between gap-2 select-none min-w-0"
      >
        {/* Left: Brand (split only) + Server Switcher + Status + Address */}
        <div
          style={{ WebkitAppRegion: 'no-drag' } as any}
          className="flex items-center gap-2 min-w-0 shrink"
        >
          {layout === 'split' && (
            <div
              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
              className="w-8 h-8 rounded-md border flex items-center justify-center p-1 shrink-0 overflow-hidden"
              title="CraftSphere"
            >
              <img src={iconSvg} alt="CraftSphere" className="w-full h-full object-contain" />
            </div>
          )}

          <div className="w-[132px] xl:w-[165px] min-w-[100px] shrink overflow-hidden">
            <ServerSelector
              servers={servers}
              currentServerId={currentServerId}
              onSelectServer={onSelectServer}
              onCreateServer={onCreateServer}
              onDeleteServer={onDeleteServer}
              onOpenImport={onOpenImport}
            />
          </div>

          <div className="shrink-0 relative z-10">
            <StatusBadge status={status} size="sm" />
          </div>

          <button
            type="button"
            onClick={copyAddress}
            title={`Скопировать адрес: ${serverAddress}`}
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            className="hidden 2xl:flex items-center gap-1.5 px-2.5 py-1 rounded-md border hover:text-[var(--text-primary)] transition-colors min-w-0 max-w-[190px]"
          >
            <span className="text-[11px] font-mono tabular-nums truncate">{serverAddress}</span>
            {copied ? (
              <Check style={{ color: 'var(--accent)' }} className="w-3 h-3 shrink-0" />
            ) : (
              <Copy className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
            )}
          </button>
        </div>

        {/* Center: Ctrl+K Command Palette Trigger Bar */}
        <div
          style={{ WebkitAppRegion: 'no-drag' } as any}
          className="flex-1 flex justify-center min-w-[36px] px-0.5"
        >
          <button
            type="button"
            onClick={onOpenCommandPalette}
            title="Команды и страницы (Ctrl+K)"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
            className="w-8 xl:w-full xl:max-w-md h-8 px-0 xl:px-2.5 rounded-md border hover:border-[var(--border-medium)] flex items-center justify-center xl:justify-between gap-2 text-xs transition-colors shrink-0 xl:shrink min-w-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Search style={{ color: 'var(--accent)' }} className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline truncate">Команды и страницы…</span>
            </div>
            <kbd
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="hidden 2xl:inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-mono tabular-nums shrink-0"
            >
              Ctrl+K
            </kbd>
          </button>
        </div>

        {/* Right: Quick Controls (Protected by pr-[148px] for Electron window buttons) */}
        <div
          style={{ WebkitAppRegion: 'no-drag' } as any}
          className="flex items-center flex-nowrap gap-1.5 min-w-0 shrink-0"
        >
          {onOpenImport && (
            <button
              type="button"
              onClick={onOpenImport}
              title="Импортировать готовую папку сервера"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="hidden 2xl:inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md border hover:text-[var(--text-primary)] text-xs font-medium whitespace-nowrap transition-colors shrink-0"
            >
              <FolderInput style={{ color: 'var(--accent)' }} className="w-3.5 h-3.5 shrink-0" />
              <span>Импорт</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenWizard}
            title="Мастер быстрой настройки"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            className="hidden xl:inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md border hover:text-[var(--text-primary)] text-xs font-medium whitespace-nowrap transition-colors shrink-0"
          >
            <Wand2 style={{ color: 'var(--accent)' }} className="w-3.5 h-3.5 shrink-0" />
            <span>Мастер</span>
          </button>

          {onOpenJoinRoom && (
            <button
              type="button"
              onClick={onOpenJoinRoom}
              title="Войти в комнату друга по коду"
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--accent)',
                color: 'var(--text-primary)',
              }}
              className="inline-flex items-center justify-center gap-1.5 h-8 w-8 xl:w-auto px-0 xl:px-2.5 rounded-md border text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-90 shrink-0"
            >
              <LogIn style={{ color: 'var(--accent)' }} className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">Войти</span>
            </button>
          )}

          {onPlayMinecraft && (
            <button
              type="button"
              onClick={onPlayMinecraft}
              title={`Скопировать ${serverAddress} и открыть TLauncher`}
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--accent)',
                color: 'var(--text-primary)',
              }}
              className="inline-flex items-center justify-center gap-1.5 h-8 w-8 xl:w-auto px-0 xl:px-2.5 rounded-md border text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-90 shrink-0"
            >
              <Gamepad2 style={{ color: 'var(--accent)' }} className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">Играть</span>
            </button>
          )}

          <ThemeSelector />

          {isOffline && (
            <button
              type="button"
              onClick={onStart}
              style={{ backgroundColor: 'var(--accent)' }}
              className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 xl:px-3 rounded-md hover:opacity-90 text-white font-semibold text-xs whitespace-nowrap transition-opacity shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>Запустить</span>
            </button>
          )}

          {(isOnline || isStarting) && (
            <>
              <button
                type="button"
                onClick={onRestart}
                disabled={isStarting}
                title="Перезагрузить сервер"
                className="inline-flex items-center justify-center gap-1.5 h-8 px-2 xl:px-3 rounded-md bg-[#f59e0b]/10 hover:bg-[#f59e0b]/20 border border-[#f59e0b]/30 text-[#f59e0b] text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50 shrink-0"
              >
                <RotateCw className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">Рестарт</span>
              </button>
              <button
                type="button"
                onClick={onStop}
                disabled={isStopping}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 xl:px-3 rounded-md bg-[#ef4444]/15 hover:bg-[#ef4444]/25 border border-[#ef4444]/30 text-[#ef4444] font-semibold text-xs whitespace-nowrap transition-colors shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>Стоп</span>
              </button>
            </>
          )}

          {isStopping && (
            <button
              type="button"
              onClick={onKill}
              title="Принудительно завершить процесс (SIGKILL)"
              className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md bg-[#ef4444] hover:bg-red-600 text-white font-semibold text-xs whitespace-nowrap transition-colors shrink-0"
            >
              <Skull className="w-3.5 h-3.5 shrink-0" />
              <span>Kill</span>
            </button>
          )}
        </div>
      </header>

      {/* Swiss Split-Studio Top Index Tabs (no left sidebar) */}
      {layout === 'split' && (
        <nav
          style={{
            backgroundColor: 'var(--bg-sidebar)',
            borderColor: 'var(--border-subtle)',
          }}
          className="border-b px-4 h-10 flex items-center gap-1 overflow-x-auto select-none"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = currentTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                style={{
                  backgroundColor: isActive ? 'var(--accent-soft)' : 'transparent',
                  borderColor: isActive ? 'var(--accent)' : 'transparent',
                  color: isActive ? 'var(--accent)' : 'var(--text-secondary)',
                }}
                className="px-2.5 py-1 rounded-md border text-xs font-medium flex items-center gap-1.5 shrink-0 hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
};
