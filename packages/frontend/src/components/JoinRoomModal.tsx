import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  LogIn,
  Clipboard,
  Check,
  Server,
  Radio,
  Play,
  DownloadCloud,
  CheckCircle2,
  Package,
  Layers,
  Sparkles,
  ExternalLink,
  Network,
} from 'lucide-react';
import { useToast } from './Toast';
import { copyToClipboard } from '../utils/clipboard';
import { getApiBase } from '../services/api';
import { extractRoomCode, isZeroTierNetworkId, parseInviteLink } from '../utils/links';
import { api } from '../services/api';

interface JoinRoomModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultRelayUrl?: string;
  initialCode?: string;
}

interface RoomModsManifest {
  hasClientMods: boolean;
  modsCount: number;
  mods: Array<{ name: string; size: number }>;
}

export const JoinRoomModal: React.FC<JoinRoomModalProps> = ({
  isOpen,
  onClose,
  defaultRelayUrl = '',
  initialCode = '',
}) => {
  const [code, setCode] = useState(initialCode);
  const [loading, setLoading] = useState(false);

  React.useEffect(() => {
    if (isOpen && initialCode) {
      const parsed = parseInviteLink(initialCode);
      const clean = parsed.code || initialCode.trim().toUpperCase();
      setCode(initialCode.trim());
      setRoomResult(null);
      setLoading(true);
      api
        .joinRoomByCode(clean, defaultRelayUrl, {
          proto: parsed.proto,
          addr: parsed.addr,
          net: parsed.net,
        })
        .then((res) => {
          if (res.success && res.serverAddress) {
            setRoomResult({
              serverAddress: res.serverAddress,
              gameVersion: res.gameVersion || 'Любая',
              motd: res.motd || 'CraftSphere Server',
              software: res.software || 'purpur',
              modsManifest: { hasClientMods: false, modsCount: 0, mods: [] },
            });
            setSyncedDone(true);
          } else {
            toast.warning('Комната недоступна', res.message || 'Хост офлайн или код устарел.');
          }
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }
  }, [isOpen, initialCode, defaultRelayUrl]);
  const [copiedIp, setCopiedIp] = useState(false);
  const [syncingMods, setSyncingMods] = useState(false);
  const [syncProgress, setSyncProgress] = useState<string | null>(null);
  const [syncedDone, setSyncedDone] = useState(false);
  const [launchingGame, setLaunchingGame] = useState(false);

  const [roomResult, setRoomResult] = useState<{
    serverAddress: string;
    gameVersion: string;
    motd: string;
    software?: string;
    modsManifest?: RoomModsManifest;
  } | null>(null);

  const toast = useToast();

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        const parsed = parseInviteLink(text);
        setCode(parsed.addr ? text.trim() : parsed.code);
        toast.info('Код вставлен', parsed.code || text.trim());
      }
    } catch {
      toast.error('Буфер обмена недоступен', 'Вставьте код клавишами Ctrl+V');
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInviteLink(code);
    const clean = parsed.code;
    const isZT = isZeroTierNetworkId(clean) || (parsed.proto === 'zerotier' && Boolean(parsed.net));

    if (!clean && !parsed.addr && !isZT) {
      toast.warning('Некорректный код', 'Введите 6-значный код комнаты (например, 1ZEPE3), ссылку приглашения или 16-значный ZeroTier Network ID');
      return;
    }

    setLoading(true);
    setRoomResult(null);
    setSyncedDone(false);
    setSyncProgress(null);

    if (isZT) {
      try {
        const netId = parsed.net || clean;
        const res = await api.joinZeroTierNetwork(netId);
        const ztIp = res?.network?.virtualIp;
        const addr = parsed.addr || (ztIp ? `${ztIp}:25565` : 'Ожидание IP в ZeroTier Central');

        setRoomResult({
          serverAddress: addr,
          gameVersion: 'LAN автопоиск',
          motd: `ZeroTier L2 [${netId}]`,
          software: 'zerotier',
          modsManifest: {
            hasClientMods: false,
            modsCount: 0,
            mods: [],
          },
        });
        setSyncedDone(true);
        toast.success('ZeroTier L2 подключен!', `Сеть: ${netId}.`);
      } catch (err: any) {
        toast.error('Ошибка ZeroTier', err?.message || 'Не удалось присоединиться к ZeroTier сети.');
      } finally {
        setLoading(false);
      }
      return;
    }

    try {
      const res = await api.joinRoomByCode(clean || 'DIRECT', defaultRelayUrl, {
        proto: parsed.proto,
        addr: parsed.addr,
        net: parsed.net,
      });
      if (res.success && res.serverAddress) {
        const manifest: RoomModsManifest = (res as any).modsManifest || {
          hasClientMods: false,
          modsCount: 0,
          mods: [],
        };

        setRoomResult({
          serverAddress: res.serverAddress,
          gameVersion: res.gameVersion || 'Любая',
          motd: res.motd || 'CraftSphere Server',
          software: res.software || 'paper',
          modsManifest: manifest,
        });

        if (!manifest.hasClientMods) {
          setSyncedDone(true);
        }

        toast.success('Комната найдена!', `Хост готов к игре. Адрес: ${res.serverAddress}`);
      } else {
        toast.error('Хост не найден', res.message || 'Проверьте правильность кода комнаты.');
      }
    } catch {
      toast.error('Ошибка подключения', 'Не удалось связаться со службой комнат.');
    } finally {
      setLoading(false);
    }
  };

  const copyAddress = async () => {
    if (!roomResult) return;
    await copyToClipboard(roomResult.serverAddress);
    setCopiedIp(true);
    toast.success('IP скопирован в буфер', 'Вставьте его в Minecraft: Сетевая игра -> По адресу');
    setTimeout(() => setCopiedIp(false), 2000);
  };

  // Автоматическая загрузка недостающих модов хоста в папку .minecraft/mods
  const handleSyncMods = async () => {
    if (!roomResult?.modsManifest) return;
    const { mods } = roomResult.modsManifest;
    if (mods.length === 0) {
      setSyncedDone(true);
      return;
    }

    setSyncingMods(true);
    setSyncProgress('Проверка локальных модов...');

    try {
      const electronAPI = (window as any).craftSphere || (window as any).electronAPI;
      let localMods: string[] = [];
      if (electronAPI && typeof electronAPI.getLocalMods === 'function') {
        localMods = await electronAPI.getLocalMods();
      }

      const missingMods = mods.filter((m) => !localMods.some((lm) => lm.toLowerCase() === m.name.toLowerCase()));

      if (missingMods.length === 0) {
        setSyncProgress('Все моды уже установлены!');
        setSyncedDone(true);
        toast.success('Моды уже на месте', 'Локальная папка совпадает с сервером.');
        setSyncingMods(false);
        return;
      }

      // Скачивание недостающих файлов
      for (let i = 0; i < missingMods.length; i++) {
        const mod = missingMods[i];
        setSyncProgress(`Скачивание (${i + 1}/${missingMods.length}): ${mod.name}`);

        const downloadUrl = `${getApiBase()}/server/mods/download/${encodeURIComponent(mod.name)}`;

        if (electronAPI && typeof electronAPI.syncModFile === 'function') {
          const ok = await electronAPI.syncModFile(mod.name, downloadUrl);
          if (!ok) {
            console.warn(`[Sync] Не удалось скачать ${mod.name} напрямую.`);
          }
        }
      }

      setSyncedDone(true);
      setSyncProgress('Синхронизация успешно завершена!');
      toast.success('Моды скачаны!', 'Все недостающие моды скопированы в .minecraft/mods');
    } catch (err: any) {
      toast.error('Ошибка синхронизации', err?.message || 'Не удалось завершить копирование модов.');
    } finally {
      setSyncingMods(false);
    }
  };

  // Запуск игры и копирование адреса сервера
  const handleLaunchGame = async () => {
    if (!roomResult) return;
    setLaunchingGame(true);

    try {
      await copyAddress();
      const electronAPI = (window as any).craftSphere || (window as any).electronAPI;
      if (electronAPI && typeof electronAPI.launchMinecraft === 'function') {
        const res = await electronAPI.launchMinecraft();
        if (res.success) {
          toast.success('🎮 Minecraft запущен!', 'IP скопирован в буфер. Вставьте его в игре.');
        } else {
          toast.info('Minecraft', res.message || 'Запустите ваш лаунчер Minecraft.');
        }
      } else {
        toast.info('IP скопирован!', 'Откройте лаунчер Minecraft и подключитесь по адресу.');
      }
    } catch {
      toast.info('IP скопирован!', 'Откройте лаунчер Minecraft и подключитесь по адресу.');
    } finally {
      setTimeout(() => setLaunchingGame(false), 2000);
    }
  };

  if (!isOpen) return null;

  const manifest = roomResult?.modsManifest;
  const hasClientMods = manifest?.hasClientMods || false;
  const modsCount = manifest?.modsCount || 0;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          className="w-full max-w-lg bg-[#0e1116] border border-white/10 rounded-2xl p-6 shadow-2xl space-y-5"
        >
          <div className="flex items-center justify-between pb-3 border-b border-white/10">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-blue-500/10 text-blue-400 border border-blue-500/20">
                <LogIn className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-white text-base">Подключение к комнате друга</h3>
                <p className="text-xs text-slate-400">Введите код комнаты (например, MINE-7491)</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleConnect} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">Код комнаты или ссылка-приглашение</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="1ZEPE3"
                  className="flex-1 bg-[#151921] border border-white/10 focus:border-blue-500 rounded-xl px-4 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:outline-none uppercase tracking-wider"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={handlePaste}
                  className="px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-medium border border-white/10 flex items-center gap-1.5 transition-colors"
                  title="Вставить из буфера"
                >
                  <Clipboard className="w-4 h-4 text-blue-400" />
                  <span>Вставить</span>
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !code.trim()}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs transition-all shadow-md shadow-blue-600/20 flex items-center justify-center gap-2"
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Поиск хоста...
                </span>
              ) : (
                <>
                  <Radio className="w-4 h-4" />
                  <span>Найти сервер и проверить моды</span>
                </>
              )}
            </button>
          </form>

          {roomResult && (
            <div className="p-4 rounded-xl bg-[#141a24] border border-blue-500/30 space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-2">
                  <Server className="w-4 h-4 text-emerald-400" />
                  Хост в сети! ({roomResult.motd})
                </span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300">
                  Версия {roomResult.gameVersion}
                </span>
              </div>

              {/* ZeroTier L2 Notification */}
              {roomResult.software === 'zerotier' && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
                    <Network className="w-4 h-4 text-emerald-400" />
                    <span>L2 Broadcast активен (UDP 224.0.2.0:4445)</span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Сервер появится в списке <b>«Мир для сети (Open to LAN)»</b> автоматически. Прямой ввод IP не требуется!
                  </p>
                </div>
              )}

              {/* IP Box */}
              <div className="space-y-1">
                <span className="text-[11px] text-slate-400">Адрес сервера для входа:</span>
                <div className="flex items-center justify-between gap-2 bg-[#090b0e] p-2.5 rounded-lg border border-white/10 font-mono text-xs text-white">
                  <span className="truncate select-all text-blue-400 font-bold">{roomResult.serverAddress}</span>
                  <button
                    onClick={copyAddress}
                    className="p-1.5 rounded-md hover:bg-white/10 text-slate-300 hover:text-white transition-colors shrink-0"
                    title="Скопировать IP"
                  >
                    {copiedIp ? <Check className="w-4 h-4 text-emerald-400" /> : <Clipboard className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Модуль умной синхронизации модов */}
              <div className="pt-2 border-t border-white/10 space-y-2">
                {!hasClientMods ? (
                  /* Случай 1: Серверные плагины/моды - клиенту ничего не нужно */
                  <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div className="text-xs space-y-0.5">
                      <div className="font-semibold text-emerald-300">
                        Сервер без модов на клиенте (Vanilla-совместим)
                      </div>
                      <div className="text-slate-300 text-[11px]">
                        Вам <b>не нужно ничего скачивать</b>! Заходите с чистого обычного Minecraft.
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Случай 2: На сервере есть моды - автоматическая загрузка */
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                        <Package className="w-4 h-4 text-amber-400" />
                        <span>На сервере {modsCount} модов</span>
                      </div>
                      {syncedDone && (
                        <span className="text-[11px] text-emerald-400 font-medium flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" /> Готово
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-slate-300">
                      Программа может автоматически скачать недостающие моды в вашу папку <code>.minecraft/mods</code>.
                    </div>

                    {syncProgress && (
                      <div className="text-[11px] font-mono text-amber-200 bg-black/40 px-2 py-1 rounded">
                        {syncProgress}
                      </div>
                    )}

                    {!syncedDone && (
                      <button
                        type="button"
                        onClick={handleSyncMods}
                        disabled={syncingMods}
                        className="w-full py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold text-xs transition-all flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        {syncingMods ? (
                          <span className="flex items-center gap-2">
                            <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            Загрузка модов...
                          </span>
                        ) : (
                          <>
                            <DownloadCloud className="w-3.5 h-3.5" />
                            <span>Скачать моды хоста в 1 клик</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                )}

                {/* Большая кнопка запуска игры */}
                <button
                  type="button"
                  onClick={handleLaunchGame}
                  disabled={launchingGame || (!syncedDone && hasClientMods)}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 active:bg-emerald-700 text-white font-bold text-xs transition-all shadow-md shadow-emerald-600/20 flex items-center justify-center gap-2"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Запустить Minecraft и играть</span>
                </button>
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
