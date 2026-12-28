import React, { useState, useEffect, useRef } from 'react';
import {
  Layers,
  Check,
  AlertTriangle,
  Flame,
  Zap,
  Box,
  Puzzle,
  Download,
  Search,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../components/Toast';
import type { ServerCoreVersion, ServerSoftwareType } from '@craft-sphere/shared';

interface SoftwarePageProps {
  currentSoftware: ServerSoftwareType;
  currentVersion: string;
  onCoreChanged: (software: ServerSoftwareType, version: string) => void;
}

export const SoftwarePage: React.FC<SoftwarePageProps> = ({
  currentSoftware,
  currentVersion,
  onCoreChanged,
}) => {
  const toast = useToast();
  const versionsReqIdRef = useRef(0);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [selectedSoftware, setSelectedSoftware] = useState<ServerSoftwareType>(currentSoftware);
  const [selectedVersion, setSelectedVersion] = useState<string>(currentVersion);
  const [availableVersions, setAvailableVersions] = useState<ServerCoreVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [eraFilter, setEraFilter] = useState<string>('all');
  const [installing, setInstalling] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number>(0);
  const [downloadSpeed, setDownloadSpeed] = useState<number>(0);
  const [showConfirm, setShowConfirm] = useState(false);

  const softwareList: {
    id: ServerSoftwareType;
    name: string;
    description: string;
    tag: string;
    icon: any;
    recommended?: boolean;
    color: string;
  }[] = [
    {
      id: 'paper',
      name: 'PaperMC',
      description: 'Самое популярное и оптимизированное ядро для серверов. Поддержка плагинов Spigot/Paper, стабильный 20 TPS.',
      tag: 'Плагины + Скорость',
      icon: Zap,
      recommended: true,
      color: 'text-blue-400 bg-blue-500/10 border-blue-500/30',
    },
    {
      id: 'purpur',
      name: 'Purpur',
      description: 'Форк Paper с сотнями дополнительных настроек механик игры, полетов на мобах и тонкой оптимизации.',
      tag: 'Тонкая настройка',
      icon: Flame,
      color: 'text-purple-400 bg-purple-500/10 border-purple-500/30',
    },
    {
      id: 'folia',
      name: 'Folia',
      description: 'Официальный форк PaperMC с региональной многопоточностью для серверов с большим онлайном.',
      tag: 'Многопоточность',
      icon: Layers,
      color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
    },
    {
      id: 'fabric',
      name: 'Fabric Loader',
      description: 'Современный модульный загрузчик модов. Идеален для модов на оптимизацию (Lithium, Sodium) и новых фич.',
      tag: 'Моды Fabric',
      icon: Puzzle,
      color: 'text-sky-400 bg-sky-500/10 border-sky-500/30',
    },
    {
      id: 'forge',
      name: 'Minecraft Forge',
      description: 'Традиционный загрузчик модов для классических тяжелых технических и магических сборок.',
      tag: 'Моды Forge',
      icon: Layers,
      color: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
    },
    {
      id: 'neoforge',
      name: 'NeoForge',
      description: 'Современный форк Forge от оригинальных создателей. Быстрая загрузка и поддержка новых версий 1.20+.',
      tag: 'Новый Forge',
      icon: Layers,
      color: 'text-orange-400 bg-orange-500/10 border-orange-500/30',
    },
    {
      id: 'vanilla',
      name: 'Vanilla Official',
      description: 'Оригинальный чистый сервер от разработчиков Mojang без модификаций и плагинов.',
      tag: 'Чистый Mojang',
      icon: Box,
      color: 'text-slate-400 bg-slate-500/10 border-slate-500/30',
    },
  ];

  const eras = [
    { id: 'all', label: 'Все версии' },
    { id: '1.21', label: '1.21+ / 26' },
    { id: '1.20', label: '1.20.x' },
    { id: '1.19', label: '1.19.x' },
    { id: '1.18', label: '1.18.x' },
    { id: '1.17', label: '1.17.x' },
    { id: '1.16', label: '1.16.x' },
    { id: '1.15-1.13', label: '1.15 – 1.13' },
    { id: '1.12', label: '1.12.x' },
    { id: 'legacy', label: '1.8 – 1.7' },
  ];

  const fetchVersions = async (software: ServerSoftwareType) => {
    const reqId = ++versionsReqIdRef.current;
    setLoadingVersions(true);
    try {
      const cores = await api.getAvailableCores(software);
      if (reqId !== versionsReqIdRef.current) return;
      setAvailableVersions(cores);
      if (cores.length > 0 && !cores.some((c) => c.gameVersion === selectedVersion)) {
        setSelectedVersion(cores[0].gameVersion);
      }
    } catch {
      if (reqId === versionsReqIdRef.current) {
        toast.error('Ошибка загрузки версий', `Не удалось получить список версий ${software}`);
      }
    } finally {
      if (reqId === versionsReqIdRef.current) {
        setLoadingVersions(false);
      }
    }
  };

  useEffect(() => {
    fetchVersions(selectedSoftware);
  }, [selectedSoftware]);

  useEffect(() => {
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, []);

  const filteredVersions = availableVersions.filter((v) => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      return v.gameVersion.toLowerCase().includes(q);
    }

    if (eraFilter === 'all') return true;
    if (eraFilter === '1.21') return v.gameVersion.startsWith('1.21') || v.gameVersion.startsWith('26');
    if (eraFilter === '1.20') return v.gameVersion.startsWith('1.20');
    if (eraFilter === '1.19') return v.gameVersion.startsWith('1.19');
    if (eraFilter === '1.18') return v.gameVersion.startsWith('1.18');
    if (eraFilter === '1.17') return v.gameVersion.startsWith('1.17');
    if (eraFilter === '1.16') return v.gameVersion.startsWith('1.16');
    if (eraFilter === '1.15-1.13') return ['1.15', '1.14', '1.13'].some((sub) => v.gameVersion.startsWith(sub));
    if (eraFilter === '1.12') return v.gameVersion.startsWith('1.12');
    if (eraFilter === 'legacy') {
      return ['1.11', '1.10', '1.9', '1.8', '1.7'].some((sub) => v.gameVersion.startsWith(sub));
    }
    return true;
  });

  const handleApply = async () => {
    setInstalling(true);
    setDownloadPercent(0);
    setDownloadSpeed(0);
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const prog = await api.getDownloadProgress();
        if (typeof prog?.percent === 'number') {
          setDownloadPercent(prog.percent);
          setDownloadSpeed(prog.speedMb || 0);
        }
      } catch {}
    }, 250);
    try {
      const ok = await api.switchCore(selectedSoftware, selectedVersion);
      if (!ok) {
        throw new Error('Не удалось установить выбранное ядро');
      }
      setDownloadPercent(100);
      onCoreChanged(selectedSoftware, selectedVersion);
      setShowConfirm(false);
    } catch (err: any) {
      toast.error('Ошибка установки ядра', err?.message || 'Не удалось скачать или применить ядро');
    } finally {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      setInstalling(false);
    }
  };

  const selectedCoreObj = softwareList.find((s) => s.id === selectedSoftware);

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h2 className="text-xl font-bold text-[var(--text-primary)] tracking-tight flex items-center gap-2">
          <Layers className="w-5 h-5 text-blue-500" />
          <span>Выбор ядра и версии сервера (Software)</span>
        </h2>
        <p className="text-xs text-[var(--text-muted)] mt-1">
          Выберите серверный движок и любую версию Minecraft от классических 1.7.10/1.8.8 до новейших 1.21.x
        </p>
      </div>

      {/* Grid of Software Cores */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {softwareList.map((item) => {
          const Icon = item.icon;
          const isSelected = selectedSoftware === item.id;
          const isCurrentActive = currentSoftware === item.id;

          return (
            <div
              key={item.id}
              onClick={() => setSelectedSoftware(item.id)}
              style={{
                backgroundColor: isSelected ? 'var(--bg-card-hover)' : 'var(--bg-card)',
                borderColor: isSelected ? '#3b82f6' : 'var(--border-subtle)',
              }}
              className={`cursor-pointer rounded-xl p-5 border transition-all flex flex-col justify-between ${
                isSelected ? 'ring-1 ring-blue-500/40 shadow-lg shadow-blue-500/10' : 'hover:border-[var(--border-medium)]'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between">
                  <div className={`p-2.5 rounded-lg border ${item.color}`}>
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    {item.recommended && (
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-blue-500/20 text-blue-500 border border-blue-500/30 flex items-center gap-1">
                        <Sparkles className="w-2.5 h-2.5" />
                        Топ
                      </span>
                    )}
                    {isCurrentActive && (
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-sky-500/20 text-sky-500 border border-sky-500/30">
                        Текущее
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <h3 className="font-bold text-[var(--text-primary)] text-base">{item.name}</h3>
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">{item.tag}</span>
                  <p className="text-xs text-[var(--text-secondary)] mt-2 leading-relaxed">{item.description}</p>
                </div>
              </div>

              <div style={{ borderColor: 'var(--border-subtle)' }} className="pt-4 mt-3 border-t flex items-center justify-between">
                <span className="text-[11px] text-[var(--text-muted)]">
                  {isSelected ? 'Выбрано' : 'Нажмите для выбора'}
                </span>
                {isSelected && <Check className="w-4 h-4 text-blue-500" />}
              </div>
            </div>
          );
        })}
      </div>

      {/* Version Selector & Filters */}
      <div
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        className="border rounded-xl p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
              <span>Доступные версии для {selectedCoreObj?.name}</span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-500 border border-blue-500/30">
                {loadingVersions ? 'Загрузка...' : `${availableVersions.length} версий`}
              </span>
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Выберите версию игры или найдите нужную через поиск
            </p>
          </div>

          <div className="flex items-center gap-2">
            {/* Quick Search */}
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск версии (1.16.5, 1.12)..."
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-medium)',
                  color: 'var(--text-primary)',
                }}
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border text-xs placeholder:text-[var(--text-muted)] focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Refresh */}
            <button
              onClick={() => fetchVersions(selectedSoftware)}
              disabled={loadingVersions}
              title="Обновить список версий"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              className="p-1.5 rounded-lg border hover:text-[var(--text-primary)] hover:border-[var(--border-medium)] transition-all disabled:opacity-40"
            >
              <RefreshCw className={`w-4 h-4 ${loadingVersions ? 'animate-spin text-blue-500' : ''}`} />
            </button>
          </div>
        </div>

        {/* Era Filter Chips */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {eras.map((era) => {
            const isActive = eraFilter === era.id;
            return (
              <button
                key={era.id}
                onClick={() => setEraFilter(era.id)}
                style={
                  isActive
                    ? undefined
                    : {
                        backgroundColor: 'var(--bg-panel)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }
                }
                className={`px-3 py-1 rounded-md text-[11px] font-medium transition-all ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/30 font-semibold'
                    : 'hover:bg-[var(--bg-card-hover)] border'
                }`}
              >
                {era.label}
              </button>
            );
          })}
        </div>

        {/* Version List Cards */}
        {loadingVersions ? (
          <div className="py-12 flex flex-col items-center justify-center text-[var(--text-muted)] space-y-2">
            <RefreshCw className="w-6 h-6 animate-spin text-blue-500" />
            <span className="text-xs">Запрос всех релизов из официального API...</span>
          </div>
        ) : filteredVersions.length === 0 ? (
          <div
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-medium)' }}
            className="py-8 text-center text-xs text-[var(--text-muted)] rounded-lg border border-dashed"
          >
            Версии не найдены по запросу "{searchQuery}". Попробуйте очистить фильтр.
          </div>
        ) : (
          <div className="max-h-64 overflow-y-auto pr-2">
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
              {filteredVersions.map((ver) => {
                const isSelected = selectedVersion === ver.gameVersion;
                return (
                  <button
                    key={ver.id || ver.gameVersion}
                    onClick={() => setSelectedVersion(ver.gameVersion)}
                    style={
                      isSelected
                        ? undefined
                        : {
                            backgroundColor: 'var(--bg-panel)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }
                    }
                    className={`min-w-0 px-2 py-2 rounded-lg text-xs font-mono font-medium transition-all border flex items-center justify-center gap-1.5 ${
                      isSelected
                        ? 'bg-blue-600 text-white border-blue-400 shadow-md shadow-blue-500/30 font-bold'
                        : 'hover:border-[var(--border-medium)] hover:bg-[var(--bg-card-hover)]'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3 text-white shrink-0" />}
                    <span className="truncate">{ver.gameVersion}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Change Banner */}
        <div style={{ borderColor: 'var(--border-subtle)' }} className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-amber-500/10 text-amber-500 border border-amber-500/20 shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Смена ядра на <span className="text-[var(--text-primary)] font-bold uppercase">{selectedSoftware} {selectedVersion}</span>{' '}
              автоматически сохранит старый мир перед обновлением.
            </p>
          </div>

          <button
            onClick={() => setShowConfirm(true)}
            disabled={installing || (selectedSoftware === currentSoftware && selectedVersion === currentVersion)}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-40 text-white font-semibold text-xs transition-all flex items-center justify-center gap-2 shadow-md shadow-blue-500/20 shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>{installing ? 'Установка...' : `Установить ${selectedSoftware.toUpperCase()} ${selectedVersion}`}</span>
          </button>
        </div>
      </div>

      {/* Confirmation Modal */}
      {showConfirm && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-medium)' }}
            className="border rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-[var(--text-primary)]">Подтверждение смены ядра</h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Вы уверены, что хотите переключить сервер на{' '}
              <span className="text-blue-500 font-bold uppercase">
                {selectedSoftware} {selectedVersion}
              </span>
              ? Мы автоматически создадим резервную копию вашего текущего мира.
            </p>
            {installing && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-[var(--text-secondary)]">Загрузка ядра...</span>
                  <span className="text-blue-500 font-bold tabular-nums">
                    {downloadPercent}% {downloadSpeed > 0 ? `(${downloadSpeed} МБ/с)` : ''}
                  </span>
                </div>
                <div style={{ backgroundColor: 'var(--bg-subtle)' }} className="w-full h-2 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all duration-150"
                    style={{ width: `${Math.min(100, Math.max(2, downloadPercent))}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => setShowConfirm(false)}
                disabled={installing}
                style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                className="px-4 py-2 rounded-lg hover:bg-[var(--bg-subtle-hover)] text-xs font-semibold disabled:opacity-40"
              >
                Отмена
              </button>
              <button
                onClick={handleApply}
                disabled={installing}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-xs font-semibold shadow-md shadow-blue-500/20 disabled:opacity-50 flex items-center gap-1.5"
              >
                {installing && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                <span>{installing ? `Загрузка ${downloadPercent}%` : 'Подтвердить и скачать'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
