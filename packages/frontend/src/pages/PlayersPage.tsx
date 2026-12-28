import React, { useEffect, useState, useCallback, Suspense, lazy } from 'react';
import {
  Users,
  Shield,
  UserCheck,
  UserX,
  Plus,
  Trash2,
  Signal,
  Crown,
  RefreshCw,
  UserMinus,
  AlertCircle,
  WifiOff,
  Package,
} from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../components/Toast';
import { getLocalAvatarDataUri } from '../data/mcItemsAndEffects';
import type { Player, ServerStatus } from '@craft-sphere/shared';

const PlayerInventoryModal = lazy(() =>
  import('../components/PlayerInventoryModal').then((m) => ({ default: m.PlayerInventoryModal }))
);

const NICK_REGEX = /^[a-zA-Z0-9_]{2,16}$/;

interface PlayersPageProps {
  serverStatus?: ServerStatus;
}

export const PlayersPage: React.FC<PlayersPageProps> = ({ serverStatus = 'offline' }) => {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<'online' | 'offline' | 'ops' | 'whitelist' | 'banned'>('online');
  const [selectedPlayerName, setSelectedPlayerName] = useState<string | null>(null);
  const [newPlayerName, setNewPlayerName] = useState('');
  const [nickError, setNickError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [playersData, setPlayersData] = useState<{
    ops: Player[];
    whitelist: Player[];
    banned: Player[];
    online: Player[];
    offline: Player[];
  }>({
    ops: [],
    whitelist: [],
    banned: [],
    online: [],
    offline: [],
  });

  const loadPlayers = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const data = await api.getPlayersData();
      setPlayersData({
        ops: data.ops || [],
        whitelist: data.whitelist || [],
        banned: data.banned || [],
        online: data.online || [],
        offline: data.offline || [],
      });
    } catch {
      setPlayersData({ ops: [], whitelist: [], banned: [], online: [], offline: [] });
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadPlayers();
    const interval = setInterval(loadPlayers, 4000);
    return () => clearInterval(interval);
  }, [loadPlayers]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPlayerName.trim();
    if (!clean || activeTab === 'online' || activeTab === 'offline') return;

    if (!NICK_REGEX.test(clean)) {
      setNickError('Никнейм должен содержать 2-16 латинских букв, цифр или подчёркиваний (_).');
      return;
    }
    setNickError(null);
    setActionLoading(true);

    try {
      const ok = await api.addPlayer(activeTab, clean);
      if (ok) {
        toast.success('Готово', `${clean} добавлен в ${activeTab === 'ops' ? 'операторы' : activeTab === 'whitelist' ? 'вайтлист' : 'бан-лист'}`);
        setNewPlayerName('');
        await loadPlayers();
      } else {
        toast.error('Ошибка', `Не удалось добавить ${clean}`);
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleRemove = async (type: 'ops' | 'whitelist' | 'banned', name: string) => {
    setActionLoading(true);
    try {
      const ok = await api.removePlayer(type, name);
      if (ok) {
        toast.info('Удалено', `${name} удалён из списка`);
        await loadPlayers();
      } else {
        toast.error('Ошибка', `Не удалось удалить ${name}`);
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleKick = async (name: string) => {
    setActionLoading(true);
    try {
      const ok = await api.kickPlayer(name, 'Исключен администратором через CraftSphere');
      if (ok) {
        toast.success('Игрок исключен', `Игрок ${name} отключен от сервера`);
      } else {
        toast.error('Не удалось исключить игрока', `Проверьте, что сервер запущен и ${name} в сети.`);
      }
      await loadPlayers();
    } catch {
      toast.error('Ошибка исключения', `Не удалось отправить команду кика для ${name}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleBanFromOnline = async (name: string) => {
    setActionLoading(true);
    try {
      const ok = await api.addPlayer('banned', name);
      if (ok) {
        toast.success('Игрок заблокирован', `Игрок ${name} добавлен в бан-лист и исключен`);
      } else {
        toast.error('Ошибка блокировки', `Не удалось добавить ${name} в бан-лист`);
      }
      await loadPlayers();
    } catch {
      toast.error('Ошибка блокировки', `Не удалось забанить игрока ${name}`);
    } finally {
      setActionLoading(false);
    }
  };

  const currentList =
    activeTab === 'online'
      ? playersData.online
      : activeTab === 'offline'
      ? playersData.offline
      : activeTab === 'ops'
      ? playersData.ops
      : activeTab === 'whitelist'
      ? playersData.whitelist
      : playersData.banned;

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header & Tabs */}
      <div style={{ borderColor: 'var(--border-subtle)' }} className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b">
        <div>
          <h2 className="text-xl font-bold text-[var(--text-primary)] tracking-tight flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-500" />
            <span>Управление игроками</span>
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Реальные данные сервера: администраторы, списки доступа и активные подключения
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Refresh button */}
          <button
            onClick={loadPlayers}
            disabled={isRefreshing}
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            className="p-2 rounded-xl hover:bg-[var(--bg-subtle)] border hover:text-[var(--text-primary)] transition-all disabled:opacity-50"
            title="Обновить списки игроков"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-blue-500' : ''}`} />
          </button>

          {/* Tab switcher */}
          <div
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
            className="flex items-center flex-wrap gap-1 p-1 border rounded-xl"
          >
            {[
              { id: 'online', label: `Онлайн (${playersData.online.length})`, icon: Signal },
              { id: 'offline', label: `Офлайн (${playersData.offline.length})`, icon: Users },
              { id: 'ops', label: `Операторы (${playersData.ops.length})`, icon: Shield },
              { id: 'whitelist', label: `Вайтлист (${playersData.whitelist.length})`, icon: UserCheck },
              { id: 'banned', label: `Баны (${playersData.banned.length})`, icon: UserX },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setActiveTab(item.id as any);
                    setNickError(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                    activeTab === item.id
                      ? 'bg-blue-600/20 text-blue-500 border border-blue-500/30 shadow-sm shadow-blue-500/10'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Add Player Bar (for OPs, Whitelist, Bans) */}
      {activeTab !== 'online' && activeTab !== 'offline' && (
        <div className="space-y-2">
          <form onSubmit={handleAdd} className="flex gap-2">
            <input
              type="text"
              value={newPlayerName}
              onChange={(e) => {
                setNewPlayerName(e.target.value);
                if (nickError) setNickError(null);
              }}
              placeholder={`Введите никнейм для добавления в ${
                activeTab === 'ops'
                  ? 'операторы (OP)'
                  : activeTab === 'whitelist'
                  ? 'белый список (Whitelist)'
                  : 'бан-лист'
              }...`}
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-medium)',
                color: 'var(--text-primary)',
              }}
              className="flex-1 border focus:border-blue-500 rounded-xl px-4 py-2.5 text-xs placeholder:text-[var(--text-muted)] focus:outline-none transition-colors"
            />
            <button
              type="submit"
              disabled={!newPlayerName.trim() || actionLoading}
              className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-40 text-white font-semibold text-xs transition-all flex items-center gap-1.5 shadow-md shadow-blue-500/20 shrink-0"
            >
              {actionLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              <span>{actionLoading ? 'Добавление...' : 'Добавить'}</span>
            </button>
          </form>
          {nickError && (
            <div className="flex items-center gap-1.5 text-xs text-rose-400 px-1">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{nickError}</span>
            </div>
          )}
        </div>
      )}

      {/* Players List Container */}
      <div
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        className="border rounded-xl overflow-hidden divide-y divide-[var(--border-subtle)]"
      >
        {currentList.map((player) => (
          <div
            key={player.name}
            onClick={() => setSelectedPlayerName(player.name)}
            className="p-4 flex items-center justify-between hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={getLocalAvatarDataUri(player.name)}
                alt={player.name}
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)', imageRendering: 'pixelated' }}
                className="w-10 h-10 rounded-lg border shrink-0"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-[var(--text-primary)] truncate">{player.name}</span>
                  {player.op && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
                      <Crown className="w-3 h-3" /> OP
                    </span>
                  )}
                  {player.whitelisted && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20 shrink-0">
                      Вайтлист
                    </span>
                  )}
                  {player.banned && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 shrink-0">
                      Заблокирован
                    </span>
                  )}
                </div>
                {player.uuid ? (
                  <span className="text-[11px] font-mono text-slate-400 truncate block">
                    {player.uuid}
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-500 block">
                    Офлайн / локальный профиль
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setSelectedPlayerName(player.name)}
                className="p-2 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/20 transition-colors"
                title="Инвентарь, эндер-сундук и действия"
              >
                <Package className="w-4 h-4" />
              </button>
              {activeTab === 'online' && (
                <>
                  <div className="flex items-center gap-1.5 text-xs font-mono text-blue-400 mr-2">
                    <Signal className="w-3.5 h-3.5" />
                    <span>{player.ping !== undefined ? `${player.ping} ms` : 'В сети'}</span>
                  </div>
                  <button
                    onClick={() => handleKick(player.name)}
                    disabled={actionLoading}
                    className="p-2 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/20 transition-colors disabled:opacity-40"
                    title="Кикнуть с сервера"
                  >
                    <UserMinus className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleBanFromOnline(player.name)}
                    disabled={actionLoading}
                    className="p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition-colors disabled:opacity-40"
                    title="Забанить на сервере"
                  >
                    <UserX className="w-4 h-4" />
                  </button>
                </>
              )}

              {activeTab !== 'online' && activeTab !== 'offline' && (
                <button
                  onClick={() => handleRemove(activeTab, player.name)}
                  disabled={actionLoading}
                  className="p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition-colors disabled:opacity-40"
                  title="Удалить из списка"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        ))}

        {/* Информативные пустые состояния без заглушек */}
        {currentList.length === 0 && (
          <div className="p-12 text-center text-[var(--text-muted)] space-y-3">
            {activeTab === 'online' ? (
              <>
                <WifiOff className="w-10 h-10 mx-auto text-[var(--text-muted)] stroke-[1.5]" />
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    {serverStatus === 'online' ? 'Игроков в сети нет' : 'Сервер выключен'}
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm mx-auto">
                    {serverStatus === 'online'
                      ? 'Сервер запущен и готов к подключениям. Подключитесь по локальному адресу или туннелю друзей.'
                      : 'Запустите сервер кнопкой в шапке программы, чтобы игроки могли подключиться и отобразиться в реальном времени.'}
                  </p>
                </div>
              </>
            ) : activeTab === 'offline' ? (
              <>
                <Users className="w-10 h-10 mx-auto text-[var(--text-muted)] stroke-[1.5]" />
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">Офлайн-игроков пока нет</p>
                  <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm mx-auto">
                    Здесь появятся игроки, которые ранее заходили на этот сервер, но сейчас не в сети.
                  </p>
                </div>
              </>
            ) : activeTab === 'ops' ? (
              <>
                <Shield className="w-10 h-10 mx-auto text-[var(--text-muted)] stroke-[1.5]" />
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">Список операторов пуст</p>
                  <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm mx-auto">
                    На сервере нет назначенных администраторов. Введите свой никнейм выше, чтобы получить права оператора (OP) в игре.
                  </p>
                </div>
              </>
            ) : activeTab === 'whitelist' ? (
              <>
                <UserCheck className="w-10 h-10 mx-auto text-[var(--text-muted)] stroke-[1.5]" />
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">Белый список пуст</p>
                  <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm mx-auto">
                    Если в Настройках включен параметр white-list, никто не сможет зайти на сервер, пока не будет добавлен в этот список.
                  </p>
                </div>
              </>
            ) : (
              <>
                <UserX className="w-10 h-10 mx-auto text-[var(--text-muted)] stroke-[1.5]" />
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">Заблокированных игроков нет</p>
                  <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm mx-auto">
                    Список нарушителей пуст. Сервер открыт для честной игры.
                  </p>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {selectedPlayerName && (
        <Suspense fallback={null}>
          <PlayerInventoryModal
            playerName={selectedPlayerName}
            onClose={() => setSelectedPlayerName(null)}
          />
        </Suspense>
      )}
    </div>
  );
};
