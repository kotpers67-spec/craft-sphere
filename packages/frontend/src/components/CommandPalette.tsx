import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Server,
  Terminal,
  Share2,
  Bot,
  Package,
  Layers,
  Settings,
  Users,
  FolderTree,
  Globe2,
  Play,
  Square,
  RotateCw,
  Skull,
  Wand2,
  Copy,
  LogIn,
  Palette,
  LayoutGrid,
  Check,
  CornerDownLeft,
  X,
} from 'lucide-react';
import { useTheme, THEMES, LAYOUTS, type ThemeId, type LayoutId } from '../context/ThemeContext';
import type { NavTab } from './Sidebar';
import type { ServerStatus } from '@craft-sphere/shared';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  currentTab: NavTab;
  serverStatus: ServerStatus;
  serverAddress: string;
  onSelectTab: (tab: NavTab) => void;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onKill: () => void;
  onOpenWizard: () => void;
  onCopyAddress: () => void;
  onOpenJoinRoom: () => void;
}

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  active?: boolean;
  accent?: 'emerald' | 'amber' | 'crimson' | 'cobalt';
  shortcut?: string;
  execute: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  currentTab,
  serverStatus,
  serverAddress,
  onSelectTab,
  onStart,
  onStop,
  onRestart,
  onKill,
  onOpenWizard,
  onCopyAddress,
  onOpenJoinRoom,
}) => {
  const { theme, setTheme, layout, setLayout } = useTheme();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isOpen]);

  const commands = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      // Серверные действия
      ...(serverStatus === 'offline'
        ? [
            {
              id: 'srv-start',
              group: 'Сервер',
              label: 'Запустить сервер',
              hint: 'Старт ядра Minecraft',
              keywords: 'start launch run запустить старт сервер',
              icon: Play,
              accent: 'emerald' as const,
              execute: () => onStart(),
            },
          ]
        : [
            {
              id: 'srv-restart',
              group: 'Сервер',
              label: 'Перезагрузить сервер',
              hint: 'Штатный рестарт',
              keywords: 'restart reboot перезагрузить рестарт',
              icon: RotateCw,
              accent: 'amber' as const,
              execute: () => onRestart(),
            },
            {
              id: 'srv-stop',
              group: 'Сервер',
              label: 'Остановить сервер',
              hint: 'Сохранение мира и выход',
              keywords: 'stop halt остановить выключить сервер',
              icon: Square,
              accent: 'crimson' as const,
              execute: () => onStop(),
            },
            ...(serverStatus === 'stopping'
              ? [
                  {
                    id: 'srv-kill',
                    group: 'Сервер',
                    label: 'Принудительно завершить процесс',
                    hint: 'SIGKILL',
                    keywords: 'kill sigkill убить принудительно',
                    icon: Skull,
                    accent: 'crimson' as const,
                    execute: () => onKill(),
                  },
                ]
              : []),
          ]),
      {
        id: 'action-wizard',
        group: 'Быстрые действия',
        label: 'Мастер быстрой настройки (3 шага)',
        hint: 'Ядро, порт, RAM, EULA, доступ',
        keywords: 'wizard setup quick мастер настройка 3 шага',
        icon: Wand2,
        accent: 'cobalt',
        execute: () => onOpenWizard(),
      },
      {
        id: 'action-copy-ip',
        group: 'Быстрые действия',
        label: 'Скопировать адрес сервера',
        hint: serverAddress,
        keywords: 'copy address ip адрес скопировать',
        icon: Copy,
        execute: () => onCopyAddress(),
      },
      {
        id: 'action-join-room',
        group: 'Быстрые действия',
        label: 'Войти в комнату по коду',
        hint: 'Подключиться к другу',
        keywords: 'join room code войти комната код',
        icon: LogIn,
        accent: 'emerald',
        execute: () => onOpenJoinRoom(),
      },

      // Навигация по страницам
      {
        id: 'nav-overview',
        group: 'Навигация',
        label: 'Обзор сервера',
        hint: 'Dashboard & Telemetry',
        keywords: 'overview server обзор сервер главная',
        icon: Server,
        active: currentTab === 'overview',
        shortcut: '01',
        execute: () => onSelectTab('overview'),
      },
      {
        id: 'nav-console',
        group: 'Навигация',
        label: 'Консоль сервера',
        hint: 'Live Logs & RCON',
        keywords: 'console logs terminal консоль логи терминал',
        icon: Terminal,
        active: currentTab === 'console',
        shortcut: '02',
        execute: () => onSelectTab('console'),
      },
      {
        id: 'nav-friends',
        group: 'Навигация',
        label: 'Игра с друзьями',
        hint: 'P2P Room & Render Relay',
        keywords: 'friends p2p tunnel playit друзья комната туннель',
        icon: Share2,
        active: currentTab === 'friends',
        shortcut: '03',
        execute: () => onSelectTab('friends'),
      },
      {
        id: 'nav-bots',
        group: 'Навигация',
        label: 'Боты и фермы',
        hint: 'Rust Chunk Loaders',
        keywords: 'bots chunk loader фермы боты чанки',
        icon: Bot,
        active: currentTab === 'bots',
        shortcut: '04',
        execute: () => onSelectTab('bots'),
      },
      {
        id: 'nav-mods',
        group: 'Навигация',
        label: 'Моды и плагины',
        hint: 'Modrinth & Hangar',
        keywords: 'mods plugins моды плагины каталог',
        icon: Package,
        active: currentTab === 'mods',
        shortcut: '05',
        execute: () => onSelectTab('mods'),
      },
      {
        id: 'nav-software',
        group: 'Навигация',
        label: 'Ядра и версии',
        hint: 'Paper, Purpur, Fabric, Vanilla',
        keywords: 'software cores version ядро версия paper purpur fabric',
        icon: Layers,
        active: currentTab === 'software',
        shortcut: '06',
        execute: () => onSelectTab('software'),
      },
      {
        id: 'nav-options',
        group: 'Навигация',
        label: 'Настройки сервера',
        hint: 'server.properties, макет и темы',
        keywords: 'options settings properties настройки тема макет',
        icon: Settings,
        active: currentTab === 'options',
        shortcut: '07',
        execute: () => onSelectTab('options'),
      },
      {
        id: 'nav-players',
        group: 'Навигация',
        label: 'Игроки',
        hint: 'OP, Whitelist, Bans',
        keywords: 'players ops whitelist ban игроки бан',
        icon: Users,
        active: currentTab === 'players',
        shortcut: '08',
        execute: () => onSelectTab('players'),
      },
      {
        id: 'nav-files',
        group: 'Навигация',
        label: 'Файлы',
        hint: 'Config & File Explorer',
        keywords: 'files explorer конфиги файлы',
        icon: FolderTree,
        active: currentTab === 'files',
        shortcut: '09',
        execute: () => onSelectTab('files'),
      },
      {
        id: 'nav-worlds',
        group: 'Навигация',
        label: 'Миры и бэкапы',
        hint: 'World Snapshots',
        keywords: 'worlds backups миры бэкапы резервные копии',
        icon: Globe2,
        active: currentTab === 'worlds',
        shortcut: '10',
        execute: () => onSelectTab('worlds'),
      },

      // Переключение макета
      ...LAYOUTS.map((l) => ({
        id: `layout-${l.id}`,
        group: 'Макет (Layout)',
        label: `Макет: ${l.name}`,
        hint: l.description,
        keywords: `layout макет сетка ${l.id} ${l.name} ${l.shortName}`,
        icon: LayoutGrid,
        active: layout === l.id,
        execute: () => setLayout(l.id as LayoutId),
      })),

      // Переключение темы
      ...THEMES.map((t) => ({
        id: `theme-${t.id}`,
        group: 'Тема оформления',
        label: `Тема: ${t.name}`,
        hint: t.category,
        keywords: `theme тема ${t.id} ${t.name} ${t.category}`,
        icon: Palette,
        active: theme === t.id,
        execute: () => setTheme(t.id as ThemeId),
      })),
    ];

    return items;
  }, [
    currentTab,
    serverStatus,
    serverAddress,
    layout,
    theme,
    onStart,
    onStop,
    onRestart,
    onKill,
    onOpenWizard,
    onCopyAddress,
    onOpenJoinRoom,
    onSelectTab,
    setLayout,
    setTheme,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) ||
        (cmd.hint && cmd.hint.toLowerCase().includes(q)) ||
        cmd.group.toLowerCase().includes(q) ||
        cmd.keywords.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const target = filtered[selectedIndex];
        if (target) {
          target.execute();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, filtered, selectedIndex, onClose]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-cmd-index="${selectedIndex}"]`) as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (!isOpen) return null;

  // Группируем отфильтрованные команды с сохранением плоских индексов
  const grouped: Array<{ group: string; items: Array<CommandItem & { flatIndex: number }> }> = [];
  filtered.forEach((item, idx) => {
    let grp = grouped.find((g) => g.group === item.group);
    if (!grp) {
      grp = { group: item.group, items: [] };
      grouped.push(grp);
    }
    grp.items.push({ ...item, flatIndex: idx });
  });

  const getAccentIconColor = (accent?: CommandItem['accent'], isSelected?: boolean) => {
    if (accent === 'emerald') return 'text-[#10b981]';
    if (accent === 'amber') return 'text-[#f59e0b]';
    if (accent === 'crimson') return 'text-[#ef4444]';
    if (accent === 'cobalt' || isSelected) return 'text-[#3b82f6]';
    return 'text-[var(--text-muted)]';
  };

  return (
    <div
      className="fixed inset-0 z-[10000] bg-black/60 flex items-start justify-center pt-[10vh] px-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-medium)',
          color: 'var(--text-primary)',
        }}
        className="w-full max-w-2xl rounded-lg border shadow-2xl overflow-hidden flex flex-col max-h-[75vh]"
      >
        {/* Search Input Row */}
        <div
          style={{ borderColor: 'var(--border-subtle)' }}
          className="flex items-center gap-3 px-4 py-3 border-b"
        >
          <Search className="w-4 h-4 text-[#3b82f6] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Введите команду, страницу, тему или макет…"
            style={{ color: 'var(--text-primary)' }}
            className="flex-1 bg-transparent text-sm placeholder:text-[var(--text-muted)] focus:outline-none min-w-0"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors shrink-0"
            title="Закрыть (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results List */}
        <div ref={listRef} className="flex-1 overflow-y-auto p-2 space-y-3">
          {grouped.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)] font-mono">
              Ничего не найдено по запросу «{query}»
            </div>
          ) : (
            grouped.map((grp) => (
              <div key={grp.group} className="space-y-1">
                <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  {grp.group}
                </div>
                {grp.items.map((item) => {
                  const Icon = item.icon;
                  const isSelected = item.flatIndex === selectedIndex;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-cmd-index={item.flatIndex}
                      onMouseEnter={() => setSelectedIndex(item.flatIndex)}
                      onClick={() => {
                        item.execute();
                        onClose();
                      }}
                      style={{
                        backgroundColor: isSelected ? 'var(--bg-subtle-hover)' : 'transparent',
                        borderColor: isSelected ? 'var(--border-medium)' : 'transparent',
                      }}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-md border text-left transition-colors min-w-0"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <Icon className={`w-4 h-4 shrink-0 ${getAccentIconColor(item.accent, isSelected)}`} />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                            {item.label}
                          </div>
                          {item.hint && (
                            <div className="text-[11px] text-[var(--text-muted)] truncate">
                              {item.hint}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {item.active && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#3b82f6]/15 text-[#3b82f6] border border-[#3b82f6]/30">
                            <Check className="w-3 h-3" />
                            <span>Активно</span>
                          </span>
                        )}
                        {item.shortcut && (
                          <span className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
                            {item.shortcut}
                          </span>
                        )}
                        {isSelected && (
                          <CornerDownLeft className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer Hints */}
        <div
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-panel)' }}
          className="px-4 py-2 border-t flex items-center justify-between text-[11px] font-mono text-[var(--text-muted)]"
        >
          <div className="flex items-center gap-4">
            <span>↑↓ навигация</span>
            <span>Enter выполнить</span>
            <span>Esc закрыть</span>
          </div>
          <span className="tabular-nums">{filtered.length} команд</span>
        </div>
      </div>
    </div>
  );
};
