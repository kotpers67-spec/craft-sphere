import React, { useState, useEffect, useRef } from 'react';
import { Bot, Navigation, Power, Eye, Plus, RefreshCw, CheckCircle2, AlertCircle, Monitor, Lock } from 'lucide-react';
import { getApiBase } from '../services/api';
import { BotPovModal } from '../components/BotPovModal';

interface BotInfo {
  id: string;
  username: string;
  host: string;
  port: number;
  x: number;
  y: number;
  z: number;
  dimension: string;
  connected: boolean;
  state: 'connecting' | 'online' | 'idle' | 'disconnected';
  locked?: boolean;
  uptimeSecs: number;
  chunksLoaded: number;
  createdAt: number;
}

interface BotsPageProps {
  serverVersion?: string;
  serverPort?: number;
}

export const BotsPage: React.FC<BotsPageProps> = ({
  serverVersion = '—',
  serverPort = 25565,
}) => {
  const [bots, setBots] = useState<BotInfo[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Форма спавна (без никнейма и без пресетов — идентификатор назначается бэкендом)
  const [spawnX, setSpawnX] = useState<number>(0);
  const [spawnY, setSpawnY] = useState<number>(64);
  const [spawnZ, setSpawnZ] = useState<number>(0);
  const [dimension, setDimension] = useState<string>('overworld');
  const [spawning, setSpawning] = useState<boolean>(false);

  // Телепортация и POV-экран бота
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [povBotId, setPovBotId] = useState<string | null>(null);
  const selectedBotIdRef = useRef<string | null>(null);
  selectedBotIdRef.current = selectedBotId;
  const [tpX, setTpX] = useState<number>(0);
  const [tpY, setTpY] = useState<number>(64);
  const [tpZ, setTpZ] = useState<number>(0);
  const [teleporting, setTeleporting] = useState<boolean>(false);

  const fetchBots = async () => {
    try {
      setError(null);
      const res = await fetch(`${getApiBase()}/bots`);
      const data = await res.json();
      if (data.success && Array.isArray(data.bots)) {
        setBots(data.bots);
        if (!selectedBotIdRef.current && data.bots.length > 0) {
          setSelectedBotId(data.bots[0].id);
          setTpX(data.bots[0].x ?? 0);
          setTpY(data.bots[0].y ?? 64);
          setTpZ(data.bots[0].z ?? 0);
        }
      }
    } catch {
      setError('Не удалось получить список ботов с сервера');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBots();
    const interval = setInterval(fetchBots, 3000);
    return () => clearInterval(interval);
  }, []);

  const handleSpawn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSpawning(true);
    setError(null);
    try {
      const res = await fetch(`${getApiBase()}/bots/spawn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          x: Number(spawnX),
          y: Number(spawnY),
          z: Number(spawnZ),
          dimension,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Ошибка запуска бота');
      }
      await fetchBots();
    } catch (err: any) {
      setError(err?.message || 'Сбой создания бота');
    } finally {
      setSpawning(false);
    }
  };

  const handleTeleport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBotId) return;
    setTeleporting(true);
    setError(null);
    try {
      const res = await fetch(`${getApiBase()}/bots/${encodeURIComponent(selectedBotId)}/teleport`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          x: Number(tpX),
          y: Number(tpY),
          z: Number(tpZ),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Ошибка телепортации');
      }
      await fetchBots();
    } catch (err: any) {
      setError(err?.message || 'Сбой телепортации');
    } finally {
      setTeleporting(false);
    }
  };

  const handleStop = async (id: string) => {
    try {
      await fetch(`${getApiBase()}/bots/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (selectedBotId === id) setSelectedBotId(null);
      await fetchBots();
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Заголовок */}
      <div
        style={{ borderColor: 'var(--border-subtle)' }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b"
      >
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)] flex items-center gap-2.5">
            <Bot className="w-5 h-5 text-[#10b981] shrink-0" />
            <span className="truncate">Прогрузка чанков и ферм</span>
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Нативные Rust-боты для удержания активной области 3×3 чанка вокруг автоферм, спавнеров и механизмов.
          </p>
        </div>
        <button
          onClick={fetchBots}
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border hover:text-[var(--text-primary)] transition-colors shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Обновить статус</span>
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-3 p-3.5 rounded-lg bg-[#ef4444]/10 border border-[#ef4444]/30 text-[#ef4444] text-xs">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Bento Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="swiss-card p-4 min-w-0">
          <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
            Активных загрузчиков
          </div>
          <div className="text-2xl font-bold text-[var(--text-primary)] mt-2 tabular-nums">
            {bots.filter((b) => b.connected).length}
          </div>
          <div className="text-xs text-[#10b981] mt-1 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Поддержка KeepAlive пакетов</span>
          </div>
        </div>

        <div className="swiss-card p-4 min-w-0">
          <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
            Прогружаемая область
          </div>
          <div className="text-2xl font-bold text-[var(--text-primary)] mt-2 tabular-nums">
            {bots.reduce((acc, b) => acc + (b.connected ? b.chunksLoaded : 0), 0)} чанков
          </div>
          <div className="text-xs text-[var(--text-muted)] mt-1 truncate">
            Радиус 48 блоков (3×3 чанка на бота)
          </div>
        </div>

        <div className="swiss-card p-4 min-w-0">
          <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
            Подключение ботов
          </div>
          <div className="text-2xl font-bold text-[var(--text-primary)] mt-2 truncate tabular-nums">
            127.0.0.1:{serverPort}
          </div>
          <div className="text-xs text-[var(--text-muted)] mt-1 font-mono tabular-nums truncate">
            Minecraft {serverVersion} • Локальный TCP
          </div>
        </div>
      </div>

      {/* Основная сетка: Список ботов и форма запуска */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Список активных ботов */}
        <div className="lg:col-span-2 space-y-4 min-w-0">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Eye className="w-4 h-4 text-[var(--text-muted)]" />
              <span>Активные боты на сервере</span>
            </h2>
            <span className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
              Всего: {bots.length}
            </span>
          </div>

          {bots.length === 0 ? (
            <div className="swiss-card p-8 text-center space-y-3">
              <Bot className="w-9 h-9 text-[var(--text-muted)] mx-auto" />
              <div className="text-sm font-medium text-[var(--text-primary)]">
                На сервере пока нет активных ботов-загрузчиков
              </div>
              <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
                Укажите целевые координаты фермы справа, чтобы чанки оставались загруженными даже без игроков онлайн.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {bots.map((bot) => {
                const isSelected = selectedBotId === bot.id;
                return (
                  <div
                    key={bot.id}
                    onClick={() => {
                      setSelectedBotId(bot.id);
                      setTpX(bot.x);
                      setTpY(bot.y);
                      setTpZ(bot.z);
                      setPovBotId(bot.id);
                    }}
                    style={{
                      backgroundColor: isSelected ? 'var(--bg-card-hover)' : 'var(--bg-card)',
                      borderColor: isSelected ? '#10b981' : 'var(--border-subtle)',
                    }}
                    className="p-4 rounded-lg border transition-colors cursor-pointer min-w-0"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-[var(--text-primary)] text-sm font-mono truncate">
                            {bot.username}
                          </span>
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-[#10b981]/15 text-[#10b981] border border-[#10b981]/30">
                            В игре
                          </span>
                          {bot.locked && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              <Lock className="w-3 h-3" />
                              Зафиксирован
                            </span>
                          )}
                          <span className="text-[11px] font-mono text-[var(--text-muted)] uppercase">
                            {bot.dimension}
                          </span>
                        </div>
                        <div className="text-xs text-[var(--text-muted)] font-mono flex items-center gap-3 tabular-nums">
                          <span>X: <strong className="text-[var(--text-primary)]">{(bot.x ?? 0).toFixed(1)}</strong></span>
                          <span>Y: <strong className="text-[var(--text-primary)]">{(bot.y ?? 0).toFixed(1)}</strong></span>
                          <span>Z: <strong className="text-[var(--text-primary)]">{(bot.z ?? 0).toFixed(1)}</strong></span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setPovBotId(bot.id);
                          }}
                          title="Открыть экран от лица бота"
                          className="px-2.5 py-1.5 rounded-md text-xs font-medium text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 transition-colors flex items-center gap-1.5"
                        >
                          <Monitor className="w-3.5 h-3.5" />
                          <span>Экран</span>
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleStop(bot.id);
                          }}
                          title="Отключить бота"
                          className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[#ef4444] hover:bg-[#ef4444]/10 transition-colors shrink-0"
                        >
                          <Power className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div
                      style={{ borderColor: 'var(--border-subtle)' }}
                      className="mt-3 pt-3 border-t flex items-center justify-between text-xs text-[var(--text-muted)]"
                    >
                      <span>Удерживает 3×3 чанка (48 блоков)</span>
                      <span className="font-mono tabular-nums">
                        {Math.floor(bot.uptimeSecs / 60)}м {bot.uptimeSecs % 60}с
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Телепортация выбранного бота */}
          {selectedBotId && (
            <div className="swiss-card p-4 space-y-3">
              <h3 className="text-[11px] font-mono font-semibold text-[var(--text-secondary)] uppercase tracking-wider flex items-center gap-1.5">
                <Navigation className="w-3.5 h-3.5 text-[#10b981]" />
                <span>Телепортация выбранного загрузчика</span>
              </h3>
              <form onSubmit={handleTeleport} className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-mono text-[var(--text-muted)] mb-1">X</label>
                  <input
                    type="number"
                    value={tpX}
                    onChange={(e) => setTpX(Number(e.target.value))}
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-medium)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border font-mono tabular-nums focus:outline-none focus:border-[#10b981]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono text-[var(--text-muted)] mb-1">Y</label>
                  <input
                    type="number"
                    value={tpY}
                    onChange={(e) => setTpY(Number(e.target.value))}
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-medium)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border font-mono tabular-nums focus:outline-none focus:border-[#10b981]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono text-[var(--text-muted)] mb-1">Z</label>
                  <input
                    type="number"
                    value={tpZ}
                    onChange={(e) => setTpZ(Number(e.target.value))}
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-medium)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border font-mono tabular-nums focus:outline-none focus:border-[#10b981]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={teleporting}
                  className="px-3 py-1.5 text-xs font-semibold rounded-md bg-[#10b981] hover:bg-[#059669] text-white transition-colors disabled:opacity-50"
                >
                  {teleporting ? 'Телепорт...' : 'Переместить'}
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Форма создания бота-загрузчика (только координаты, измерение и кнопка запуска) */}
        <div>
          <div className="swiss-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#10b981]" />
              <span>Создать бота-загрузчика</span>
            </h2>

            <form onSubmit={handleSpawn} className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-mono text-[var(--text-muted)] mb-1">X</label>
                  <input
                    type="number"
                    value={spawnX}
                    onChange={(e) => setSpawnX(Number(e.target.value))}
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-medium)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border font-mono tabular-nums focus:outline-none focus:border-[#10b981]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono text-[var(--text-muted)] mb-1">Y</label>
                  <input
                    type="number"
                    value={spawnY}
                    onChange={(e) => setSpawnY(Number(e.target.value))}
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-medium)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border font-mono tabular-nums focus:outline-none focus:border-[#10b981]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono text-[var(--text-muted)] mb-1">Z</label>
                  <input
                    type="number"
                    value={spawnZ}
                    onChange={(e) => setSpawnZ(Number(e.target.value))}
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-medium)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border font-mono tabular-nums focus:outline-none focus:border-[#10b981]"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Измерение
                </label>
                <select
                  value={dimension}
                  onChange={(e) => setDimension(e.target.value)}
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-medium)',
                    color: 'var(--text-primary)',
                  }}
                  className="w-full px-3 py-2 text-xs rounded-md border focus:outline-none focus:border-[#10b981]"
                >
                  <option value="overworld">Обычный мир (Overworld)</option>
                  <option value="nether">Нижний мир (Nether)</option>
                  <option value="the_end">Край (The End)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={spawning}
                className="w-full py-2.5 px-4 rounded-md bg-[#10b981] hover:bg-[#059669] text-white text-xs font-semibold tracking-wide transition-colors disabled:opacity-50"
              >
                {spawning ? 'Подключение бота...' : 'Запустить бота на сервере'}
              </button>
            </form>
          </div>
        </div>
      </div>

      <BotPovModal
        botId={povBotId}
        onClose={() => {
          setPovBotId(null);
          fetchBots();
        }}
      />
    </div>
  );
};

export default BotsPage;
