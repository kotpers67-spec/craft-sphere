import React, { useEffect, useState } from 'react';
import {
  X,
  Check,
  ChevronRight,
  ChevronLeft,
  Layers,
  Sliders,
  Globe,
  Play,
  RefreshCw,
  Zap,
  Flame,
  Puzzle,
  Box,
  ShieldCheck,
  Radio,
  Wifi,
  AlertCircle,
  FolderInput,
  Search,
} from 'lucide-react';
import { api } from '../services/api';
import { useToast } from './Toast';
import type { ServerCoreVersion, ServerSoftwareType, TunnelType } from '@craft-sphere/shared';

export type WizardCore = 'paper' | 'purpur' | 'folia' | 'fabric' | 'forge' | 'neoforge' | 'vanilla';
export type WizardAccessMode = 'playit' | 'upnp' | 'zerotier' | 'lan';

interface QuickSetupWizardProps {
  isOpen: boolean;
  onClose: () => void;
  currentSoftware: ServerSoftwareType;
  currentVersion: string;
  currentPort: number;
  onComplete: (result: { software: ServerSoftwareType; version: string; port: number; started: boolean }) => void;
  onOpenImport?: () => void;
}

const CORE_OPTIONS: Array<{
  id: WizardCore;
  name: string;
  tag: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'paper',
    name: 'PaperMC',
    tag: 'Плагины',
    description: 'Высокая производительность, 20 TPS, поддержка плагинов Spigot/Paper.',
    icon: Zap,
  },
  {
    id: 'purpur',
    name: 'Purpur',
    tag: 'Расширенный',
    description: 'Форк Paper с тонкими настройками механик и оптимизацией мира.',
    icon: Flame,
  },
  {
    id: 'folia',
    name: 'Folia',
    tag: 'Многопоточный',
    description: 'Региональная многопоточность PaperMC для больших серверов.',
    icon: Layers,
  },
  {
    id: 'fabric',
    name: 'Fabric',
    tag: 'Моды',
    description: 'Лёгкий модульный загрузчик модов (Lithium, Sodium, Voice).',
    icon: Puzzle,
  },
  {
    id: 'forge',
    name: 'Forge',
    tag: 'Моды',
    description: 'Классический загрузчик для крупных техно- и RPG-сборок.',
    icon: Box,
  },
  {
    id: 'neoforge',
    name: 'NeoForge',
    tag: 'Моды',
    description: 'Современный форк Forge для новых версий Minecraft.',
    icon: Flame,
  },
  {
    id: 'vanilla',
    name: 'Vanilla',
    tag: 'Официальный',
    description: 'Чистый сервер Mojang без плагинов и модификаций.',
    icon: Box,
  },
];

const RAM_PRESETS = [2048, 4096, 6144, 8192];

export const QuickSetupWizard: React.FC<QuickSetupWizardProps> = ({
  isOpen,
  onClose,
  currentSoftware,
  currentVersion,
  currentPort,
  onComplete,
  onOpenImport,
}) => {
  const toast = useToast();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [versionQuery, setVersionQuery] = useState('');

  // Step 1: Core & Version
  const validCores: WizardCore[] = ['paper', 'purpur', 'folia', 'fabric', 'forge', 'neoforge', 'vanilla'];
  const initialCore: WizardCore = validCores.includes(currentSoftware as WizardCore)
    ? (currentSoftware as WizardCore)
    : 'paper';
  const [core, setCore] = useState<WizardCore>(initialCore);
  const [version, setVersion] = useState<string>(currentVersion || '1.20.4');
  const [versions, setVersions] = useState<ServerCoreVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  // Step 2: Port, RAM, EULA
  const [port, setPort] = useState<number>(currentPort || 25565);
  const [ramMb, setRamMb] = useState<number>(() => {
    const saved = Number(localStorage.getItem('craftsphere_ram_mb'));
    return Number.isFinite(saved) && saved >= 1024 ? saved : 4096;
  });
  const [maxRamMb, setMaxRamMb] = useState<number>(12288);
  const [recommendedRamMb, setRecommendedRamMb] = useState<number>(4096);
  const [autoAcceptEula, setAutoAcceptEula] = useState<boolean>(true);

  // Step 3: Access Mode & Execution
  const [accessMode, setAccessMode] = useState<WizardAccessMode>('playit');
  const [applying, setApplying] = useState(false);
  const [applyStage, setApplyStage] = useState<string>('');
  const [downloadPercent, setDownloadPercent] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setErrorMsg(null);
    setApplyStage('');
    setPort(currentPort || 25565);

    api.getSystemResources().then((res) => {
      if (res.maxMb) setMaxRamMb(Math.max(4096, res.maxMb));
      if (res.recommendedMb) {
        setRecommendedRamMb(res.recommendedMb);
        if (!localStorage.getItem('craftsphere_ram_mb')) {
          setRamMb(res.recommendedMb);
        }
      }
    }).catch(() => {});
  }, [isOpen, currentPort]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoadingVersions(true);
    api
      .getAvailableCores(core)
      .then((list) => {
        if (!active) return;
        setVersions(list);
        if (list.length > 0 && !list.some((v) => v.gameVersion === version)) {
          setVersion(list[0].gameVersion);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingVersions(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, core]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, applying, onClose]);

  if (!isOpen) return null;

  const handleFinish = async (shouldLaunch: boolean) => {
    setApplying(true);
    setErrorMsg(null);

    try {
      // 1. Установка ядра и версии с live-прогрессом (%)
      setDownloadPercent(0);
      setApplyStage(`Загрузка ядра ${core.toUpperCase()} ${version}...`);
      const poll = setInterval(async () => {
        try {
          const prog = await api.getDownloadProgress();
          if (typeof prog?.percent === 'number') {
            setDownloadPercent(prog.percent);
          }
        } catch {}
      }, 250);
      let installed = false;
      try {
        installed = await api.installSoftware(core, version);
      } finally {
        clearInterval(poll);
      }
      setDownloadPercent(100);
      if (!installed) {
        throw new Error('Не удалось установить выбранное ядро сервера.');
      }

      // 2. Сохранение памяти в конфиг сервера (backend) и server.properties (порт)
      setApplyStage(`Сохранение параметров порта (${port}) и памяти (${ramMb} МБ)...`);
      const memRes = await api.setServerMemory(Number(ramMb) || 4096);
      if (!memRes.success) {
        throw new Error(memRes.message || 'Не удалось сохранить объём оперативной памяти (RAM) на сервере.');
      }
      localStorage.setItem('craftsphere_ram_mb', String(memRes.maxMemoryMb || ramMb));
      await api.saveProperties({
        'server-port': Number(port) || 25565,
        'online-mode': false,
      });

      // 3. Авто-принятие EULA
      if (autoAcceptEula) {
        setApplyStage('Применение соглашения Mojang EULA (eula=true)...');
        await api.saveFile(
          'eula.txt',
          `# Accepted via CraftSphere Quick Setup\n# ${new Date().toISOString()}\neula=true\n`
        );
      }

      // 4. Настройка режима доступа (Playit / UPnP / ZeroTier / LAN)
      setApplyStage('Настройка сетевого доступа...');
      const tunnelType: TunnelType = accessMode;
      await api.updateTunnelConfig({
        enabled: true,
        type: tunnelType,
        port: Number(port) || 25565,
      });

      // 5. Запуск сервера при выборе "Применить и запустить"
      if (shouldLaunch) {
        setApplyStage('Запуск сервера Minecraft...');
        await api.startServer();
        toast.success(
          'Сервер настроен и запускается',
          `${core.toUpperCase()} ${version} • Порт ${port} • ${ramMb} МБ RAM`
        );
      } else {
        toast.success(
          'Настройка завершена',
          `Установлено ${core.toUpperCase()} ${version}, порт ${port}`
        );
      }

      onComplete({
        software: core,
        version,
        port: Number(port) || 25565,
        started: shouldLaunch,
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Ошибка при применении конфигурации.');
    } finally {
      setApplying(false);
      setApplyStage('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10000] bg-black/65 flex items-center justify-center p-4"
      onClick={() => !applying && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-medium)',
          color: 'var(--text-primary)',
        }}
        className="w-full max-w-2xl rounded-lg border shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div
          style={{ borderColor: 'var(--border-subtle)' }}
          className="px-6 py-4 border-b flex items-center justify-between gap-4"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-[#3b82f6]/15 text-[#3b82f6] border border-[#3b82f6]/30 tabular-nums">
                Шаг {step} из 3
              </span>
              <h2 className="text-base font-bold text-[var(--text-primary)] truncate">
                Мастер быстрой настройки сервера
              </h2>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              {step === 1 && 'Выберите серверное ядро и целевую версию Minecraft'}
              {step === 2 && 'Настройте порт, объём оперативной памяти и принятие EULA'}
              {step === 3 && 'Выберите режим доступа для игроков и запустите сервер'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors disabled:opacity-40 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-Step Swiss Progress Bar */}
        <div
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-panel)' }}
          className="grid grid-cols-3 border-b text-[11px] font-mono"
        >
          {[
            { num: 1, title: 'Ядро и версия', icon: Layers },
            { num: 2, title: 'Порт, RAM, EULA', icon: Sliders },
            { num: 3, title: 'Доступ и запуск', icon: Globe },
          ].map((s) => {
            const Icon = s.icon;
            const isCurrent = step === s.num;
            const isDone = step > s.num;
            return (
              <button
                key={s.num}
                type="button"
                disabled={applying || s.num > step}
                onClick={() => setStep(s.num as 1 | 2 | 3)}
                style={{ borderColor: 'var(--border-subtle)' }}
                className={`px-4 py-2.5 flex items-center gap-2 border-r last:border-r-0 transition-colors min-w-0 ${
                  isCurrent
                    ? 'text-[#3b82f6] font-semibold bg-[#3b82f6]/10'
                    : isDone
                    ? 'text-[#10b981]'
                    : 'text-[var(--text-muted)] opacity-70'
                }`}
              >
                {isDone ? (
                  <Check className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{s.title}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {errorMsg && (
            <div className="p-3 rounded-md border border-[#ef4444]/30 bg-[#ef4444]/10 text-[#ef4444] text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* STEP 1 */}
          {step === 1 && (
            <div className="space-y-5">
              {onOpenImport && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenImport();
                  }}
                  style={{ borderColor: 'var(--border-medium)', backgroundColor: 'var(--bg-panel)' }}
                  className="w-full p-3 rounded-lg border border-dashed hover:border-[var(--accent)] flex items-center justify-between gap-3 text-xs transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FolderInput style={{ color: 'var(--accent)' }} className="w-4 h-4 shrink-0" />
                    <span className="font-semibold text-[var(--text-primary)] truncate">
                      Уже есть готовая папка с сервером? Импортировать
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                </button>
              )}

              <div>
                <label className="block text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)] mb-2">
                  Серверное ядро
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {CORE_OPTIONS.map((item) => {
                    const Icon = item.icon;
                    const selected = core === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setCore(item.id)}
                        style={{
                          backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-panel)',
                          borderColor: selected ? '#3b82f6' : 'var(--border-subtle)',
                        }}
                        className="p-3.5 rounded-lg border text-left transition-colors flex flex-col gap-1.5 min-w-0"
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <div className="flex items-center gap-2 min-w-0">
                            <Icon className={`w-4 h-4 shrink-0 ${selected ? 'text-[#3b82f6]' : 'text-[var(--text-muted)]'}`} />
                            <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                              {item.name}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)] shrink-0">
                            {item.tag}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-snug">
                          {item.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                    Версия Minecraft
                  </label>
                  <div className="flex items-center gap-2">
                    {loadingVersions && (
                      <span style={{ color: 'var(--accent)' }} className="text-[11px] font-mono flex items-center gap-1">
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        Загрузка...
                      </span>
                    )}
                    <div className="relative">
                      <Search className="w-3 h-3 text-[var(--text-muted)] absolute left-2 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={versionQuery}
                        onChange={(e) => setVersionQuery(e.target.value)}
                        placeholder="Поиск версии..."
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                        className="pl-6 pr-2 py-1 rounded border text-[11px] font-mono w-32 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 max-h-44 overflow-y-auto pr-1">
                  {(versions.length > 0
                    ? versions
                    : ['1.21.4', '1.21.1', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2'].map((v) => ({
                        id: `${core}-${v}`,
                        gameVersion: v,
                        name: v,
                        software: core,
                      }))
                  )
                    .filter((v) => !versionQuery.trim() || v.gameVersion.toLowerCase().includes(versionQuery.trim().toLowerCase()))
                    .map((v) => {
                      const selected = version === v.gameVersion;
                      return (
                        <button
                          key={v.gameVersion}
                          type="button"
                          onClick={() => setVersion(v.gameVersion)}
                          style={{
                            backgroundColor: selected ? 'var(--accent)' : 'var(--bg-panel)',
                            borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                            color: selected ? '#ffffff' : 'var(--text-primary)',
                          }}
                          className="px-2.5 py-2 rounded-md border font-mono text-xs font-medium tabular-nums truncate transition-colors"
                        >
                          {v.gameVersion}
                        </button>
                      );
                    })}
                </div>
              </div>
            </div>
          )}

          {/* STEP 2 */}
          {step === 2 && (
            <div className="space-y-5">
              {/* Port */}
              <div
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                className="p-4 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[var(--text-primary)]">Порт сервера (server-port)</div>
                  <p className="text-xs text-[var(--text-muted)]">По умолчанию Minecraft использует порт 25565</p>
                </div>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(Number(e.target.value) || 25565)}
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-medium)',
                    color: 'var(--text-primary)',
                  }}
                  className="w-28 px-3 py-2 rounded-md border font-mono text-sm text-center tabular-nums focus:outline-none focus:border-[#3b82f6] shrink-0"
                />
              </div>

              {/* RAM (MB) */}
              <div
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                className="p-4 rounded-lg border space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--text-primary)]">Оперативная память (RAM)</div>
                    <p className="text-xs text-[var(--text-muted)]">
                      Рекомендовано для вашей системы: <span className="font-mono tabular-nums">{recommendedRamMb} МБ</span>
                    </p>
                  </div>
                  <div className="text-base font-mono font-bold text-[#3b82f6] tabular-nums shrink-0">
                    {ramMb} МБ
                  </div>
                </div>

                <input
                  type="range"
                  min={1024}
                  max={maxRamMb}
                  step={512}
                  value={ramMb}
                  onChange={(e) => setRamMb(Number(e.target.value))}
                  className="w-full accent-[#3b82f6] cursor-pointer"
                />

                <div className="flex flex-wrap gap-2">
                  {RAM_PRESETS.filter((p) => p <= maxRamMb).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRamMb(preset)}
                      style={{
                        backgroundColor: ramMb === preset ? 'var(--accent-soft)' : 'var(--bg-card)',
                        borderColor: ramMb === preset ? '#3b82f6' : 'var(--border-subtle)',
                      }}
                      className="px-3 py-1 rounded-md border font-mono text-xs tabular-nums text-[var(--text-primary)]"
                    >
                      {preset} МБ
                    </button>
                  ))}
                </div>
              </div>

              {/* Auto-Accept EULA */}
              <button
                type="button"
                onClick={() => setAutoAcceptEula(!autoAcceptEula)}
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                className="w-full p-4 rounded-lg border flex items-center justify-between gap-4 text-left"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <ShieldCheck className={`w-5 h-5 shrink-0 mt-0.5 ${autoAcceptEula ? 'text-[#10b981]' : 'text-[var(--text-muted)]'}`} />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--text-primary)]">
                      Автоматически принять Mojang EULA
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      Записывает <code className="font-mono">eula=true</code> в <code className="font-mono">eula.txt</code> перед первым стартом
                    </p>
                  </div>
                </div>

                <div
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                    autoAcceptEula ? 'bg-[#10b981]' : 'bg-zinc-600'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white transition-transform ${
                      autoAcceptEula ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </div>
              </button>
            </div>
          )}

          {/* STEP 3 */}
          {step === 3 && (
            <div className="space-y-4">
              <label className="block text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                Режим сетевого доступа
              </label>

              <div className="space-y-2.5">
                {[
                  {
                    id: 'playit' as WizardAccessMode,
                    title: 'Playit.gg Туннель',
                    badge: 'Без белого IP',
                    desc: 'Внешний адрес .playit.gg без настройки роутера (потребуется привязка в браузере).',
                    icon: Globe,
                  },
                  {
                    id: 'upnp' as WizardAccessMode,
                    title: 'UPnP (Автопроброс роутера)',
                    badge: `:${port}`,
                    desc: 'Автоматический проброс порта на роутере по протоколу SSDP/IGD.',
                    icon: Radio,
                  },
                  {
                    id: 'zerotier' as WizardAccessMode,
                    title: 'ZeroTier L2',
                    badge: 'Виртуальная сеть',
                    desc: 'Прямая L2-сеть между друзьями через локальный клиент ZeroTier One.',
                    icon: ShieldCheck,
                  },
                  {
                    id: 'lan' as WizardAccessMode,
                    title: 'LAN / Direct IP',
                    badge: `:${port}`,
                    desc: 'Локальная сеть Wi-Fi / Ethernet или прямой внешний IP.',
                    icon: Wifi,
                  },
                ].map((opt) => {
                  const Icon = opt.icon;
                  const selected = accessMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAccessMode(opt.id)}
                      style={{
                        backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-panel)',
                        borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                      }}
                      className="w-full p-4 rounded-lg border text-left flex items-start gap-3.5 transition-colors min-w-0"
                    >
                      <Icon
                        style={{ color: selected ? 'var(--accent)' : undefined }}
                        className={`w-5 h-5 shrink-0 mt-0.5 ${selected ? '' : 'text-[var(--text-muted)]'}`}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                            {opt.title}
                          </span>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)] shrink-0 tabular-nums">
                            {opt.badge}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] mt-1">{opt.desc}</p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Summary Strip */}
              <div
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                className="p-3.5 rounded-lg border flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-mono"
              >
                <span>
                  Ядро: <strong className="text-[var(--text-primary)] uppercase">{core} {version}</strong>
                </span>
                <span className="tabular-nums">
                  Порт: <strong className="text-[var(--text-primary)]">{port}</strong>
                </span>
                <span className="tabular-nums">
                  RAM: <strong className="text-[var(--text-primary)]">{ramMb} МБ</strong>
                </span>
                <span>
                  EULA: <strong className={autoAcceptEula ? 'text-[#10b981]' : 'text-[#f59e0b]'}>{autoAcceptEula ? 'TRUE' : 'SKIP'}</strong>
                </span>
              </div>

              {applying && applyStage && (
                <div
                  style={{ borderColor: 'var(--accent)', backgroundColor: 'var(--accent-soft)' }}
                  className="p-3 rounded-md border text-xs font-mono space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <RefreshCw style={{ color: 'var(--accent)' }} className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span className="truncate text-[var(--text-primary)]">{applyStage}</span>
                    </div>
                    <span style={{ color: 'var(--accent)' }} className="font-bold tabular-nums shrink-0">
                      {downloadPercent}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-black/25 overflow-hidden">
                    <div
                      style={{ backgroundColor: 'var(--accent)', width: `${Math.min(100, Math.max(2, downloadPercent))}%` }}
                      className="h-full transition-all duration-150"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-panel)' }}
          className="px-6 py-3.5 border-t flex items-center justify-between gap-3"
        >
          <button
            type="button"
            disabled={applying || step === 1}
            onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : s))}
            style={{ borderColor: 'var(--border-subtle)' }}
            className="px-3.5 py-2 rounded-md border text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 flex items-center gap-1.5"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Назад</span>
          </button>

          <div className="flex items-center gap-2">
            {step < 3 ? (
              <button
                type="button"
                onClick={() => setStep((s) => ((s + 1) as 1 | 2 | 3))}
                className="px-4 py-2 rounded-md bg-[#3b82f6] hover:bg-[#2563eb] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <span>Далее</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => handleFinish(false)}
                  style={{ borderColor: 'var(--border-medium)' }}
                  className="px-3.5 py-2 rounded-md border text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 transition-colors"
                >
                  Применить
                </button>
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => handleFinish(true)}
                  className="px-4 py-2 rounded-md bg-[#10b981] hover:bg-[#059669] text-white text-xs font-semibold disabled:opacity-50 flex items-center gap-1.5 transition-colors"
                >
                  {applying ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  <span>{applying ? 'Применение...' : 'Применить и запустить'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
