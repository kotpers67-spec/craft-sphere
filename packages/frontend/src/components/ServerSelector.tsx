import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Server,
  Plus,
  ChevronDown,
  Check,
  X,
  Layers,
  Sparkles,
  Trash2,
  FolderInput,
} from 'lucide-react';
import type { ServerProfile, ServerSoftwareType, ServerCoreVersion } from '@craft-sphere/shared';
import { api } from '../services/api';

interface ServerSelectorProps {
  servers: ServerProfile[];
  currentServerId: string;
  onSelectServer: (id: string) => void;
  onCreateServer: (name: string, software: ServerSoftwareType, version: string) => Promise<void>;
  onDeleteServer?: (id: string) => Promise<void>;
  onOpenImport?: () => void;
}

export const ServerSelector: React.FC<ServerSelectorProps> = ({
  servers,
  currentServerId,
  onSelectServer,
  onCreateServer,
  onDeleteServer,
  onOpenImport,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newServerName, setNewServerName] = useState('Мой новый сервер');
  const [newSoftware, setNewSoftware] = useState<ServerSoftwareType>('paper');
  const [newVersion, setNewVersion] = useState('1.21.4');
  const [availableVersions, setAvailableVersions] = useState<ServerCoreVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [creating, setCreating] = useState(false);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const currentServer = servers.find((s) => s.id === currentServerId) || servers[0] || {
    id: 'default',
    name: 'Основной сервер',
    software: 'paper',
    version: '1.20.4',
    port: 25565,
    autoStart: false,
    isCurrent: true,
  };

  const updateCoords = useCallback(() => {
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setCoords({
        top: rect.bottom + 8,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 300)),
      });
    }
  }, []);

  // Handle click outside and Escape key for dropdown
  useEffect(() => {
    if (!isOpen) return;

    updateCoords();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        dropdownRef.current &&
        !dropdownRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    const handleResizeOrScroll = () => {
      updateCoords();
    };

    document.addEventListener('mousedown', handleClickOutside, true);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResizeOrScroll);
    window.addEventListener('scroll', handleResizeOrScroll, true);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside, true);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResizeOrScroll);
      window.removeEventListener('scroll', handleResizeOrScroll, true);
    };
  }, [isOpen, updateCoords]);

  // Handle Escape key for modal
  useEffect(() => {
    if (!isModalOpen) return;

    const handleModalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsModalOpen(false);
      }
    };

    document.addEventListener('keydown', handleModalKeyDown);
    return () => {
      document.removeEventListener('keydown', handleModalKeyDown);
    };
  }, [isModalOpen]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newServerName.trim()) return;
    setCreating(true);
    try {
      await onCreateServer(newServerName.trim(), newSoftware, newVersion);
      setIsModalOpen(false);
      setNewServerName('Сервер с друзьями');
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isOpen) {
      updateCoords();
    }
    setIsOpen((prev) => !prev);
  };

  // Load all available versions for selected core when modal opens or software changes
  useEffect(() => {
    if (!isModalOpen) return;
    let active = true;
    setLoadingVersions(true);
    api
      .getAvailableCores(newSoftware)
      .then((list) => {
        if (!active) return;
        setAvailableVersions(list);
        if (list.length > 0 && !list.some((v) => v.gameVersion === newVersion)) {
          setNewVersion(list[0].gameVersion);
        }
      })
      .finally(() => {
        if (active) setLoadingVersions(false);
      });
    return () => {
      active = false;
    };
  }, [isModalOpen, newSoftware]);

  return (
    <div className="relative w-full min-w-0">
      {/* Selector Trigger Button */}
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-subtle)',
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg border hover:border-[var(--border-medium)] transition-all text-left select-none min-w-0 overflow-hidden"
      >
        <div
          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          className="w-6 h-6 rounded-md flex items-center justify-center shrink-0"
        >
          <Server className="w-3.5 h-3.5" />
        </div>
        <div className="flex flex-col min-w-0 flex-1 overflow-hidden">
          <span className="text-[10px] text-[var(--text-muted)] uppercase font-semibold leading-none truncate">
            Сервер
          </span>
          <span className="text-xs font-bold text-[var(--text-primary)] truncate leading-tight mt-0.5">
            {currentServer.name}
          </span>
        </div>
        <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
      </button>

      {/* Dropdown Menu via Portal to body: guaranteed on top of all UI */}
      {isOpen &&
        createPortal(
          <>
            {/* Scrim / Backdrop */}
            <div
              className="fixed inset-0 z-[9998] bg-black/20"
              onClick={() => setIsOpen(false)}
            />

            {/* Dropdown Container */}
            <div
              ref={dropdownRef}
              style={{
                position: 'fixed',
                top: `${coords.top}px`,
                left: `${coords.left}px`,
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-medium)',
                color: 'var(--text-primary)',
                WebkitAppRegion: 'no-drag',
              } as any}
              className="w-72 backdrop-blur-xl border rounded-2xl shadow-2xl z-[9999] overflow-hidden divide-y divide-[var(--border-subtle)] animate-in fade-in duration-150 select-none"
            >
              <div
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                className="p-3 flex items-center justify-between border-b"
              >
                <span className="text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                  Мои серверы ({servers.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    setIsModalOpen(true);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium text-[11px] transition-all shadow-sm"
                >
                  <Plus className="w-3 h-3" />
                  <span>Создать</span>
                </button>
              </div>

              <div className="max-h-60 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                {servers.map((srv) => {
                  const isSelected = srv.id === currentServerId;
                  return (
                    <div
                      key={srv.id}
                      className={`p-3 flex items-center justify-between hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors ${
                        isSelected ? 'bg-blue-500/10' : ''
                      }`}
                      onClick={() => {
                        onSelectServer(srv.id);
                        setIsOpen(false);
                      }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                        <div className="flex flex-col min-w-0">
                          <span className="text-xs font-bold text-[var(--text-primary)] truncate">{srv.name}</span>
                          <span className="text-[10px] text-[var(--text-muted)] font-mono">
                            {srv.software.toUpperCase()} {srv.version} • :{srv.port}
                          </span>
                          {srv.description && (
                            <span className="text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                              {srv.description}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isSelected && <Check className="w-4 h-4 text-blue-400" />}
                        {servers.length > 1 && onDeleteServer && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (window.confirm(`Удалить сервер "${srv.name}"?`)) {
                                onDeleteServer(srv.id);
                              }
                            }}
                            className="p-1 text-slate-500 hover:text-rose-400 transition-colors"
                            title="Удалить сервер"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </>,
          document.body
        )}

      {/* Modal Create Server via Portal */}
      {isModalOpen &&
        createPortal(
          <div className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
            <form
              onSubmit={handleCreate}
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-medium)',
                color: 'var(--text-primary)',
              }}
              className="border rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
            >
              <div style={{ borderColor: 'var(--border-subtle)' }} className="flex items-center justify-between pb-2 border-b">
                <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <Server className="w-4 h-4 text-blue-500" />
                  Создать новый Minecraft сервер
                </h3>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-[var(--text-secondary)] font-semibold mb-1">Название сервера</label>
                  <input
                    type="text"
                    value={newServerName}
                    onChange={(e) => setNewServerName(e.target.value)}
                    placeholder="Например: Выживание с модами"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-medium)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full border focus:border-blue-500 rounded-lg px-3 py-2 font-medium focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[var(--text-secondary)] font-semibold mb-1">Ядро сервера (Движок)</label>
                  <select
                    value={newSoftware}
                    onChange={(e) => setNewSoftware(e.target.value as ServerSoftwareType)}
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-medium)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full border focus:border-[var(--accent)] rounded-lg px-3 py-2 focus:outline-none"
                  >
                    <option value="paper">PaperMC — быстрое ядро с плагинами</option>
                    <option value="purpur">Purpur — расширенная настройка механик</option>
                    <option value="folia">Folia — многопоточный сервер для больших миров</option>
                    <option value="fabric">Fabric — лёгкий загрузчик модов</option>
                    <option value="forge">Minecraft Forge — классические модпаки</option>
                    <option value="neoforge">NeoForge — современный движок модов</option>
                    <option value="vanilla">Vanilla — официальный чистый Minecraft</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[var(--text-secondary)] font-semibold mb-1">
                    Версия Minecraft {loadingVersions ? '(загрузка...)' : `(${availableVersions.length})`}
                  </label>
                  <select
                    value={newVersion}
                    onChange={(e) => setNewVersion(e.target.value)}
                    disabled={loadingVersions}
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-medium)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full border focus:border-[var(--accent)] rounded-lg px-3 py-2 font-mono focus:outline-none"
                  >
                    {(availableVersions.length > 0
                      ? availableVersions
                      : [{ id: newVersion, name: newVersion, software: newSoftware, gameVersion: newVersion }]
                    ).map((v) => (
                      <option key={v.id} value={v.gameVersion}>
                        {v.gameVersion}
                      </option>
                    ))}
                  </select>
                </div>

                {onOpenImport && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsModalOpen(false);
                      onOpenImport();
                    }}
                    style={{ borderColor: 'var(--border-medium)', color: 'var(--text-secondary)' }}
                    className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-dashed hover:border-[var(--accent)] hover:text-[var(--text-primary)] text-xs font-medium transition-colors"
                  >
                    <FolderInput className="w-4 h-4 text-[var(--accent)]" />
                    <span>Выбрать готовую папку с сервером</span>
                  </button>
                )}
              </div>

              <div style={{ borderColor: 'var(--border-subtle)' }} className="flex items-center justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                  className="px-4 py-2 rounded-lg hover:bg-[var(--bg-subtle-hover)] text-xs font-semibold"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold shadow-md shadow-blue-500/20"
                >
                  {creating ? 'Создание...' : 'Создать сервер'}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
};
