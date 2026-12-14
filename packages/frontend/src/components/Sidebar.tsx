import React from 'react';
import {
  Server,
  Terminal,
  Share2,
  Package,
  Layers,
  Settings,
  Users,
  FolderTree,
  Globe2,
  Bot,
} from 'lucide-react';
import type { ServerSoftwareType } from '@craft-sphere/shared';
import { useTheme } from '../context/ThemeContext';
import iconSvg from '../assets/icon.svg';

export type NavTab =
  | 'overview'
  | 'console'
  | 'friends'
  | 'mods'
  | 'bots'
  | 'software'
  | 'options'
  | 'players'
  | 'files'
  | 'worlds';

export interface NavItemDef {
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItemDef[] = [
  { id: 'overview', label: 'Сервер', shortLabel: 'Сервер', icon: Server },
  { id: 'console', label: 'Консоль', shortLabel: 'Консоль', icon: Terminal },
  { id: 'friends', label: 'Игра с друзьями', shortLabel: 'Друзья', icon: Share2 },
  { id: 'bots', label: 'Боты и Фермы', shortLabel: 'Боты', icon: Bot },
  { id: 'mods', label: 'Моды и Плагины', shortLabel: 'Моды', icon: Package },
  { id: 'software', label: 'Ядра и Версии', shortLabel: 'Ядра', icon: Layers },
  { id: 'options', label: 'Настройки', shortLabel: 'Настройки', icon: Settings },
  { id: 'players', label: 'Игроки', shortLabel: 'Игроки', icon: Users },
  { id: 'files', label: 'Файлы', shortLabel: 'Файлы', icon: FolderTree },
  { id: 'worlds', label: 'Миры и Бэкапы', shortLabel: 'Миры', icon: Globe2 },
];

interface SidebarProps {
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  serverStatus: string;
  software: ServerSoftwareType;
  version: string;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  onSelectTab,
  serverStatus,
  software,
  version,
}) => {
  const { layout } = useTheme();

  // Swiss Split-Studio: навигация перенесена в верхнюю индексную полосу Header
  if (layout === 'split') {
    return null;
  }

  // Swiss Modular Bento (Default): читаемая левая панель с полными названиями страниц
  if (layout === 'bento') {
    return (
      <aside
        style={{
          backgroundColor: 'var(--bg-sidebar)',
          borderColor: 'var(--border-subtle)',
        }}
        className="w-[205px] border-r flex flex-col h-screen select-none shrink-0 z-40"
      >
        {/* Brand Mark */}
        <div
          style={{ WebkitAppRegion: 'drag', borderColor: 'var(--border-subtle)' } as any}
          className="h-14 w-full px-3.5 flex items-center gap-2.5 border-b shrink-0"
          title="CraftSphere"
        >
          <div
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
            className="w-8 h-8 rounded-md border flex items-center justify-center p-1 overflow-hidden shrink-0"
          >
            <img src={iconSvg} alt="CraftSphere" className="w-full h-full object-contain" />
          </div>
          <span className="font-bold text-sm text-[var(--text-primary)] tracking-tight truncate">
            CraftSphere
          </span>
        </div>

        {/* Full-Label Navigation */}
        <nav className="flex-1 w-full py-2.5 px-2.5 flex flex-col gap-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = currentTab === item.id;
            const isConsoleLive = item.id === 'console' && serverStatus === 'online';

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                title={item.label}
                style={{
                  backgroundColor: isActive ? 'var(--accent-soft)' : 'transparent',
                  borderColor: isActive ? 'var(--accent)' : 'transparent',
                  color: isActive ? 'var(--accent)' : 'var(--text-secondary)',
                }}
                className="relative w-full h-9 px-2.5 rounded-md border flex items-center justify-between gap-2 transition-colors hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] text-xs font-medium"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </div>
                {isConsoleLive && (
                  <span
                    style={{ backgroundColor: 'var(--accent)' }}
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Compact Status Indicator */}
        <div
          style={{ borderColor: 'var(--border-subtle)' }}
          className="w-full px-3.5 py-3 border-t flex items-center justify-between gap-2 shrink-0"
          title={`${software.toUpperCase()} ${version} • ${serverStatus}`}
        >
          <span className="text-[11px] font-mono uppercase text-[var(--text-muted)] truncate tabular-nums">
            {software} {version}
          </span>
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              serverStatus === 'online'
                ? 'bg-[#10b981]'
                : serverStatus === 'starting'
                ? 'bg-[#f59e0b]'
                : serverStatus === 'stopping'
                ? 'bg-[#ef4444]'
                : 'bg-zinc-500'
            }`}
          />
        </div>
      </aside>
    );
  }

  // Swiss Asymmetric Grid: индексная панель 220px слева
  return (
    <aside
      style={{
        backgroundColor: 'var(--bg-sidebar)',
        borderColor: 'var(--border-subtle)',
      }}
      className="w-[220px] border-r flex flex-col h-screen select-none shrink-0 min-w-0"
    >
      {/* Brand Header */}
      <div
        style={{ WebkitAppRegion: 'drag', borderColor: 'var(--border-subtle)' } as any}
        className="h-14 flex items-center px-4 border-b gap-2.5 min-w-0 shrink-0"
      >
        <div
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
          className="w-8 h-8 rounded-md border flex items-center justify-center p-1 shrink-0 overflow-hidden"
        >
          <img src={iconSvg} alt="CraftSphere Logo" className="w-full h-full object-contain" />
        </div>
        <div className="min-w-0">
          <div className="font-bold text-[var(--text-primary)] text-sm tracking-tight flex items-center gap-1.5 truncate">
            <span>CraftSphere</span>
          </div>
          <p className="text-[10px] font-mono text-[var(--text-muted)] leading-none truncate mt-0.5 uppercase tracking-wider">
            Swiss Studio
          </p>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-2.5 py-3 space-y-0.5 overflow-y-auto min-w-0">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = currentTab === item.id;
          const isConsoleLive = item.id === 'console' && serverStatus === 'online';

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
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-md border text-xs font-medium transition-colors hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] min-w-0"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </div>

              {isConsoleLive && (
                <span
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded shrink-0"
                >
                  Live
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Core Status */}
      <div
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-panel)' }}
        className="p-3 border-t min-w-0 shrink-0"
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <span className="block text-[9px] font-mono uppercase text-[var(--text-muted)] tracking-wider">
              Ядро
            </span>
            <span className="block text-xs font-mono font-semibold text-[var(--text-primary)] truncate uppercase tabular-nums">
              {software} {version}
            </span>
          </div>
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              serverStatus === 'online'
                ? 'bg-[#10b981]'
                : serverStatus === 'starting'
                ? 'bg-[#f59e0b]'
                : serverStatus === 'stopping'
                ? 'bg-[#ef4444]'
                : 'bg-zinc-500'
            }`}
          />
        </div>
      </div>
    </aside>
  );
};
