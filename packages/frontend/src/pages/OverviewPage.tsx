import React, { useState, useEffect, useRef } from 'react';
import {
  Cpu,
  HardDrive,
  Activity,
  Users,
  Terminal,
  ShieldCheck,
  ChevronRight,
  Copy,
  Check,
  Gamepad2,
  Play,
  Square,
  Download,
} from 'lucide-react';
import { MetricCard } from '../components/MetricCard';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import { copyToClipboard } from '../utils/clipboard';
import { api } from '../services/api';
import type { ServerFullState } from '@craft-sphere/shared';

interface OverviewPageProps {
  state: ServerFullState;
  recentLogs?: string[];
  onNavigate: (tab: any) => void;
  onStart: () => void;
  onStop: () => void;
  onPlayMinecraft?: () => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  state,
  recentLogs = [],
  onNavigate,
  onStart,
  onStop,
  onPlayMinecraft,
}) => {
  const isOnline = state.status === 'online';
  const memUsed = state.metrics?.memoryUsedMb ?? 0;
  const memMax = state.metrics?.memoryMaxMb ?? 4096;
  const cpuPct = state.metrics?.cpuUsagePercent ?? 0;
  const rawTps = state.metrics?.tps as number | null | undefined;
  const hasRealTps = typeof rawTps === 'number' && Number.isFinite(rawTps) && rawTps > 0;
  const tpsVal = hasRealTps ? rawTps : 0;
  const memPercent = memMax ? Math.round((memUsed / memMax) * 100) : 0;
  const toast = useToast();
  const javaPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (javaPollRef.current) clearInterval(javaPollRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const [copiedAddr, setCopiedAddr] = useState(false);
  const [onlineMode, setOnlineMode] = useState<boolean>(state.onlineMode ?? false);
  const [isUpdatingMode, setIsUpdatingMode] = useState(false);
  const [javaStatus, setJavaStatus] = useState<{
    requiredVersion: number;
    found: boolean;
    compatible: boolean;
    detectedVersion: number;
  } | null>(null);
  const [installingJava, setInstallingJava] = useState(false);
  const [javaProgress, setJavaProgress] = useState<{ percent: number; message: string }>({
    percent: 0,
    message: '',
  });

  useEffect(() => {
    let active = true;
    api
      .getJavaStatus(state.version)
      .then((res) => {
        if (active) setJavaStatus(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [state.version]);

  const handleInstallJava = async (targetVer: number) => {
    if (installingJava) return;
    setInstallingJava(true);
    setJavaProgress({ percent: 0, message: `Подготовка загрузки Java ${targetVer}...` });
    if (javaPollRef.current) clearInterval(javaPollRef.current);
    javaPollRef.current = setInterval(async () => {
      try {
        const p = await api.getJavaInstallProgress();
        setJavaProgress({ percent: p.percent, message: p.message });
      } catch {}
    }, 350);

    try {
      const res = await api.installJava(targetVer);
      if (javaPollRef.current) {
        clearInterval(javaPollRef.current);
        javaPollRef.current = null;
      }
      if (res.success) {
        setJavaProgress({ percent: 100, message: res.message });
        toast.success(`Java ${targetVer} установлена`, 'Теперь можно запускать сервер!');
        const updated = await api.getJavaStatus(state.version);
        setJavaStatus(updated);
      } else {
        toast.error(`Ошибка установки Java ${targetVer}`, res.message);
      }
    } catch (err: any) {
      if (javaPollRef.current) {
        clearInterval(javaPollRef.current);
        javaPollRef.current = null;
      }
      toast.error('Ошибка установки Java', err?.message || 'Сбой загрузки');
    } finally {
      setInstallingJava(false);
    }
  };

  useEffect(() => {
    if (state.onlineMode !== undefined) {
      setOnlineMode(state.onlineMode);
    }
  }, [state.onlineMode]);

  const port = state.port || 25565;
  const primaryAddress =
    state.tunnel?.enabled && state.tunnel?.isOnline && state.tunnel?.publicAddress
      ? state.tunnel.publicAddress
      : port === 25565
      ? '127.0.0.1'
      : `127.0.0.1:${port}`;

  const handleCopyAddress = async () => {
    const ok = await copyToClipboard(primaryAddress);
    if (ok) {
      setCopiedAddr(true);
      toast.success('Адрес скопирован', primaryAddress);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedAddr(false), 2000);
    } else {
      toast.error('Ошибка копирования', 'Выделите адрес вручную');
    }
  };

  const handleToggleOnlineMode = async (enabled: boolean) => {
    if (isUpdatingMode || onlineMode === enabled) return;
    setIsUpdatingMode(true);
    try {
      await api.setOnlineMode(enabled);
      setOnlineMode(enabled);
      toast.success(
        enabled ? 'Режим: Лицензия Mojang' : 'Режим: Все лаунчеры (TLauncher)',
        enabled
          ? 'Вход только с официальным аккаунтом'
          : 'Доступ открыт для любых лаунчеров'
      );
    } catch {
      toast.error('Ошибка сохранения', 'Не удалось обновить online-mode');
    } finally {
      setIsUpdatingMode(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Row 1: Clean Hero Server Control */}
      <div className="swiss-card p-5 md:p-6 flex flex-col gap-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-xl font-bold text-[var(--text-primary)] tracking-tight truncate">
                Панель управления сервером
              </h2>
              <StatusBadge status={state.status} />
            </div>
            <p className="text-xs text-[var(--text-secondary)] max-w-xl truncate">
              {(state.motd || 'CraftSphere Minecraft Server').replace(/§[0-9a-fk-or]/g, '')}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {onPlayMinecraft && (
              <button
                type="button"
                onClick={onPlayMinecraft}
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  borderColor: 'var(--accent)',
                  color: 'var(--text-primary)',
                }}
                className="px-3.5 py-2 rounded-md border font-semibold text-xs transition-opacity hover:opacity-90 flex items-center gap-1.5"
                title={`Скопировать ${primaryAddress} и открыть TLauncher`}
              >
                <Gamepad2 style={{ color: 'var(--accent)' }} className="w-3.5 h-3.5" />
                <span>Играть (TLauncher)</span>
              </button>
            )}

            {state.status === 'offline' ? (
              <button
                type="button"
                onClick={onStart}
                style={{ backgroundColor: 'var(--accent)' }}
                className="px-4 py-2 rounded-md hover:opacity-90 text-white font-semibold text-xs transition-opacity flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Запустить</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                {state.status === 'starting' && (
                  <span className="px-3 py-2 rounded-md bg-[#f59e0b]/15 border border-[#f59e0b]/30 text-[#f59e0b] font-semibold text-xs animate-pulse">
                    Запуск...
                  </span>
                )}
                <button
                  type="button"
                  onClick={onStop}
                  className="px-4 py-2 rounded-md bg-[#ef4444]/15 hover:bg-[#ef4444]/25 border border-[#ef4444]/30 text-[#ef4444] font-semibold text-xs transition-colors flex items-center gap-1.5"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>{state.status === 'stopping' ? 'Завершить принудительно' : 'Остановить'}</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Hairline Metadata Strip */}
        <div
          style={{ borderColor: 'var(--border-subtle)' }}
          className="pt-3.5 border-t flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-mono"
        >
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)]">ЯДРО:</span>
            <span style={{ color: 'var(--accent)' }} className="font-semibold uppercase">
              {state.software} {state.version}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)]">ПОРТ:</span>
            <span className="text-[var(--text-primary)] tabular-nums">{port}</span>
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[var(--text-muted)]">АДРЕС:</span>
            <button
              type="button"
              onClick={handleCopyAddress}
              className="inline-flex items-center gap-1.5 text-[var(--text-primary)] hover:opacity-80 tabular-nums truncate"
              title="Нажмите, чтобы скопировать адрес"
            >
              <span>{primaryAddress}</span>
              {copiedAddr ? (
                <Check className="w-3.5 h-3.5 text-[#10b981] shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Java Runtime Check Banner if missing or incompatible */}
      {javaStatus && !javaStatus.compatible && (
        <div className="p-4 rounded-xl border border-[#f59e0b]/40 bg-[#f59e0b]/10 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-bold text-[#f59e0b]">
                Требуется Java {javaStatus.requiredVersion} для Minecraft {state.version}
              </h3>
              <p className="text-xs text-[var(--text-primary)]">
                {javaStatus.found
                  ? `Обнаружена несовместимая Java ${javaStatus.detectedVersion}. Скачайте Java ${javaStatus.requiredVersion}, чтобы сервер запустился без ошибок.`
                  : `В системе не найдена Java ${javaStatus.requiredVersion}.`}
              </p>
            </div>
            <button
              type="button"
              disabled={installingJava}
              onClick={() => handleInstallJava(javaStatus.requiredVersion)}
              className="px-4 py-2 rounded-md bg-[#f59e0b] hover:opacity-90 disabled:opacity-60 text-black font-semibold text-xs flex items-center gap-1.5 shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {installingJava
                  ? `Установка ${javaProgress.percent}%`
                  : `Скачать Java ${javaStatus.requiredVersion}`}
              </span>
            </button>
          </div>
          {installingJava && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-mono text-[#f59e0b]">
                <span>{javaProgress.message || 'Загрузка...'}</span>
                <span>{javaProgress.percent}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-black/30 overflow-hidden">
                <div
                  className="h-full bg-[#f59e0b] transition-all duration-200"
                  style={{ width: `${javaProgress.percent}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Error Diagnostic Card if server failed to start */}
      {state.status === 'offline' && state.lastError && (
        <div className="p-4 md:p-5 rounded-xl border border-[#ef4444]/40 bg-[#ef4444]/10 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h3 className="text-sm font-bold text-[#ef4444]">
                Ошибка запуска: {state.lastError.title}
              </h3>
              <p className="text-xs text-[var(--text-primary)]">{state.lastError.message}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {state.lastError.missingJavaVersion && (
                <button
                  type="button"
                  disabled={installingJava}
                  onClick={() => handleInstallJava(state.lastError!.missingJavaVersion!)}
                  className="px-3 py-1.5 rounded-md bg-[#f59e0b] hover:opacity-90 disabled:opacity-60 text-black text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {installingJava
                      ? `${javaProgress.percent}%`
                      : `Скачать Java ${state.lastError.missingJavaVersion}`}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('console')}
                className="px-3 py-1.5 rounded-md bg-[#ef4444]/20 hover:bg-[#ef4444]/30 text-[#ef4444] text-xs font-semibold"
              >
                Открыть консоль
              </button>
            </div>
          </div>

          {state.lastError.solutions.length > 0 && (
            <div className="space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Способы решения:
              </span>
              <ol className="list-decimal list-inside space-y-1 text-xs text-[var(--text-primary)]">
                {state.lastError.solutions.map((sol, idx) => (
                  <li key={idx}>{sol}</li>
                ))}
              </ol>
            </div>
          )}

          {state.lastError.logTail && state.lastError.logTail.length > 0 && (
            <pre className="p-2.5 rounded-lg bg-black/50 border border-white/10 text-[11px] font-mono text-rose-200 overflow-x-auto max-h-36">
              {state.lastError.logTail.join('\n')}
            </pre>
          )}
        </div>
      )}

      {/* Row 2: 4 Telemetry Metric Cells */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Нагрузка CPU"
          value={`${cpuPct.toFixed(1)}%`}
          icon={Cpu}
          percent={cpuPct}
          color={cpuPct > 80 ? 'rose' : 'blue'}
        />

        <MetricCard
          label="Оперативная память"
          value={`${memUsed} МБ`}
          subValue={`/ ${memMax} МБ`}
          icon={HardDrive}
          percent={memPercent}
          color={memPercent > 85 ? 'amber' : 'blue'}
        />

        <MetricCard
          label="Тикрейт (TPS)"
          value={hasRealTps ? tpsVal.toFixed(1) : '—'}
          subValue={hasRealTps ? (tpsVal >= 19.5 ? 'Стабильно' : 'Просадки') : isOnline ? 'Замер…' : 'Офлайн'}
          icon={Activity}
          percent={hasRealTps ? (tpsVal / 20) * 100 : 0}
          color={!hasRealTps ? 'blue' : tpsVal >= 18 ? 'emerald' : 'rose'}
        />

        <MetricCard
          label="Игроки онлайн"
          value={`${state.playerCount}`}
          subValue={`/ ${state.maxPlayers} слотов`}
          icon={Users}
          percent={state.maxPlayers ? (state.playerCount / state.maxPlayers) * 100 : 0}
          color="blue"
        />
      </div>

      {/* Row 3: Console Preview & Auth Mode */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 swiss-card p-5 flex flex-col justify-between min-w-0">
          <div
            style={{ borderColor: 'var(--border-subtle)' }}
            className="flex items-center justify-between pb-3 border-b mb-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <Terminal style={{ color: 'var(--accent)' }} className="w-4 h-4" />
              <span>Журнал сервера</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('console')}
              style={{ color: 'var(--accent)' }}
              className="text-xs hover:underline flex items-center gap-1 font-medium"
            >
              <span>Открыть терминал</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            className="border rounded-md p-3 font-mono text-xs space-y-1 overflow-x-auto max-h-44 overflow-y-auto min-h-[120px] tabular-nums"
          >
            {recentLogs.length > 0 ? (
              recentLogs.slice(-12).map((line, i) => (
                <p
                  key={`${i}-${line.slice(0, 16)}`}
                  className={
                    /ERROR|FATAL|Exception/i.test(line)
                      ? 'text-rose-500 break-words'
                      : /WARN/i.test(line)
                      ? 'text-amber-500 break-words'
                      : 'text-[var(--text-secondary)] break-words'
                  }
                >
                  {line}
                </p>
              ))
            ) : isOnline ? (
              <div className="h-full flex flex-col items-center justify-center text-[var(--text-muted)] py-5 text-center">
                <Terminal className="w-6 h-6 mb-2 opacity-50" />
                <p>Ожидание новых строк из потока консоли…</p>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-[var(--text-muted)] py-5 text-center">
                <Terminal className="w-6 h-6 mb-2 opacity-50" />
                <p>Сервер остановлен. Запустите сервер для просмотра логов.</p>
              </div>
            )}
          </div>
        </div>

        <div className="swiss-card p-5 flex flex-col justify-between gap-3 min-w-0">
          <div
            style={{ borderColor: 'var(--border-subtle)' }}
            className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)] pb-3 border-b"
          >
            <ShieldCheck style={{ color: 'var(--accent)' }} className="w-4 h-4" />
            <span>Режим входа игроков</span>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              disabled={isUpdatingMode}
              onClick={() => handleToggleOnlineMode(false)}
              style={{
                backgroundColor: !onlineMode ? 'var(--accent-soft)' : 'var(--bg-panel)',
                borderColor: !onlineMode ? 'var(--accent)' : 'var(--border-subtle)',
              }}
              className="w-full p-3 rounded-md border text-left flex items-center justify-between gap-3 transition-colors min-w-0"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  Все лаунчеры (TLauncher)
                </div>
                <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                  online-mode=false
                </div>
              </div>
              <span
                style={{ backgroundColor: !onlineMode ? 'var(--accent)' : undefined }}
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  onlineMode ? 'bg-zinc-500/40' : ''
                }`}
              />
            </button>

            <button
              type="button"
              disabled={isUpdatingMode}
              onClick={() => handleToggleOnlineMode(true)}
              style={{
                backgroundColor: onlineMode ? 'var(--accent-soft)' : 'var(--bg-panel)',
                borderColor: onlineMode ? 'var(--accent)' : 'var(--border-subtle)',
              }}
              className="w-full p-3 rounded-md border text-left flex items-center justify-between gap-3 transition-colors min-w-0"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  Лицензия Mojang
                </div>
                <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                  online-mode=true
                </div>
              </div>
              <span
                style={{ backgroundColor: onlineMode ? 'var(--accent)' : undefined }}
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  !onlineMode ? 'bg-zinc-500/40' : ''
                }`}
              />
            </button>
          </div>

          <div className="text-[11px] font-mono text-[var(--text-muted)] flex items-center justify-between pt-1">
            <span>Аптайм</span>
            <span className="tabular-nums text-[var(--text-primary)]">
              {Math.floor((state.metrics.uptimeSeconds || 0) / 60)} мин
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
