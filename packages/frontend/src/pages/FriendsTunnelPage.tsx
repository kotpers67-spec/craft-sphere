import React, { useState, useEffect } from 'react';
import {
  Share2,
  Copy,
  Check,
  Radio,
  Wifi,
  Globe,
  Bell,
  Send,
  Zap,
  Info,
  Shield,
  Users,
  ExternalLink,
  HelpCircle,
  Sparkles,
  UserCheck,
  UserPlus,
  RefreshCw,
  LogIn,
  Trash2,
  Gamepad2,
  BellRing,
  Activity,
  Server,
  Cloud,
  CheckCircle2,
  ChevronRight,
  UserX,
  Network,
} from 'lucide-react';
import { useToast } from '../components/Toast';
import { copyToClipboard } from '../utils/clipboard';
import { openExternalUrl, isWebUrl } from '../utils/links';
import { JoinRoomModal } from '../components/JoinRoomModal';
import { friendsService, type FriendItem } from '../services/friendsService';
import { api, getApiBase } from '../services/api';
import type { TunnelStatus, TunnelType } from '@craft-sphere/shared';

interface FriendsTunnelPageProps {
  tunnel: TunnelStatus;
  gameVersion: string;
  serverStatus?: string;
  serverTps?: number | null;
  discordWebhookUrl?: string;
  onSaveWebhook?: (url: string) => void;
}

export const FriendsTunnelPage: React.FC<FriendsTunnelPageProps> = ({
  tunnel,
  gameVersion,
  serverStatus = 'offline',
  serverTps = null,
  discordWebhookUrl: initialWebhook = '',
  onSaveWebhook,
}) => {
  // Navigation between Friends List and P2P Room tabs
  const [subTab, setSubTab] = useState<'friends' | 'room'>('friends');

  // Friends state
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [myTag, setMyTag] = useState(friendsService.getMyTag());
  const [isEditingTag, setIsEditingTag] = useState(false);
  const [tagInput, setTagInput] = useState(myTag);
  const [newFriendInput, setNewFriendInput] = useState('');
  const relayUrl = friendsService.getRelayUrl();
  const [joinModalCode, setJoinModalCode] = useState('');

  // Room state
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedMessage, setCopiedMessage] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);
  const normalizeProto = (t?: string): TunnelType => {
    if (t === 'playit' || t === 'zerotier' || t === 'upnp' || t === 'lan' || t === 'vpn') return t;
    if (t === 'local') return 'lan';
    return 'playit';
  };
  const [protocol, setProtocol] = useState<TunnelType>(normalizeProto(tunnel.type));
  const [vpnProvider, setVpnProvider] = useState<'radmin' | 'hamachi' | 'tailscale' | 'any'>('any');
  const [vpnAdapters, setVpnAdapters] = useState<Array<{ name: string; provider: string; ip: string }>>([]);
  const [vpnProviders, setVpnProviders] = useState<any[]>([]);
  const [installingVpnId, setInstallingVpnId] = useState<string | null>(null);
  const [vpnInstallPercent, setVpnInstallPercent] = useState<number>(0);
  const [customVpnIp, setCustomVpnIp] = useState<string>('');
  const [roomCode, setRoomCode] = useState<string>(tunnel.roomCode || tunnel.p2pRoom?.roomCode || '');
  const [byeDpiEnabled, setByeDpiEnabled] = useState<boolean>(false);
  const [relayStatus, setRelayStatus] = useState<'online' | 'waking_up' | 'offline' | 'error'>('waking_up');
  const [webhookUrl, setWebhookUrl] = useState(initialWebhook);
  const [showWebhookHelp, setShowWebhookHelp] = useState(false);
  const [webhookSent, setWebhookSent] = useState(false);
  const [ztNetworkId, setZtNetworkId] = useState<string>(() => {
    return localStorage.getItem('craftsphere_zt_network_id') || '';
  });
  const [isEditingZtId, setIsEditingZtId] = useState(false);
  const [ztIdInput, setZtIdInput] = useState(ztNetworkId);
  const [copiedZtId, setCopiedZtId] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (initialWebhook && !webhookUrl) {
      setWebhookUrl(initialWebhook);
    }
  }, [initialWebhook]);

  useEffect(() => {
    const electronApi = (window as any).craftSphere || (window as any).electronAPI;
    if (electronApi?.isByeDpiActive) {
      electronApi.isByeDpiActive().then((active: boolean) => setByeDpiEnabled(Boolean(active))).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const unsub = friendsService.subscribe((list) => {
      setFriends(list);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (tunnel.p2pRoom?.roomCode) {
      setRoomCode(tunnel.p2pRoom.roomCode);
    }
  }, [tunnel.p2pRoom?.roomCode]);

  const cleanRelayUrl = (relayUrl || '').trim().replace(/\/+$/, '');
  const serverAddress = tunnel.address || tunnel.publicAddress || (tunnel.port === 25565 ? '127.0.0.1' : `127.0.0.1:${tunnel.port}`);
  const protocolLabelMap: Record<TunnelType, string> = {
    playit: 'Playit.gg',
    zerotier: 'ZeroTier L2',
    upnp: 'UPnP Direct',
    vpn: 'VPN (Radmin / Hamachi / Tailscale)',
    lan: 'LAN / Direct IP',
  };
  const shareLink =
    tunnel.inviteLink ||
    `craft-sphere://join?code=${encodeURIComponent(roomCode)}&proto=${protocol}&addr=${encodeURIComponent(serverAddress)}${
      protocol === 'zerotier' && ztNetworkId ? `&net=${encodeURIComponent(ztNetworkId)}` : ''
    }`;

  // Проверка состояния Render Relay и регистрация комнаты с connectionType и hostToken
  useEffect(() => {
    const controller = new AbortController();
    friendsService.checkRelayHealth(controller.signal).then((res) => {
      setRelayStatus(res.state);
    });
    return () => controller.abort();
  }, [cleanRelayUrl]);

  useEffect(() => {
    if (!cleanRelayUrl || !roomCode) return;

    const connectionType: 'playit' | 'port_forward' | 'other' =
      protocol === 'playit'
        ? 'playit'
        : protocol === 'upnp' || protocol === 'lan'
          ? 'port_forward'
          : 'other';

    const registerRoom = async () => {
      const res = await friendsService.registerRoom({
        roomCode,
        serverAddress,
        gameVersion,
        motd: 'CraftSphere Multiplayer Server',
        software: 'purpur',
        connectionType,
        relayUrl: cleanRelayUrl,
      });
      setRelayStatus(res.state);
    };
    registerRoom();
    const interval = setInterval(registerRoom, 45000);
    return () => clearInterval(interval);
  }, [cleanRelayUrl, roomCode, serverAddress, gameVersion, protocol, myTag]);

  const connectedPeers = tunnel.p2pRoom?.peers?.length
    ? tunnel.p2pRoom.peers.map((p) => ({
        name: p.nickname,
        isHost: p.isHost,
        ping: p.pingMs,
        status: p.isHost ? 'Хост' : `${p.pingMs} мс`,
      }))
    : [{ name: 'Вы (Хост)', isHost: true, ping: 0, status: 'Хост' }];

  const handleRegenerateRoomCode = async () => {
    const previousCode = roomCode;
    setIsRegenerating(true);
    try {
      const res = await api.authFetch(`${getApiBase()}/tunnel/room/regenerate`, { method: 'POST' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      const nextCode = data?.p2pRoom?.roomCode || data?.roomCode;
      if (!nextCode) {
        throw new Error('Бэкенд не вернул новый код комнаты');
      }
      if (previousCode) {
        await friendsService.deregisterRoom(previousCode, cleanRelayUrl).catch(() => {});
      }
      setRoomCode(nextCode);
      toast.success('Сгенерирован новый код', nextCode);
    } catch (err: any) {
      toast.error('Ошибка генерации кода', err?.message || 'Не удалось связаться с локальным бэкендом');
    } finally {
      setIsRegenerating(false);
    }
  };

  const refreshVpnAdapters = async () => {
    const [list, providers] = await Promise.all([api.getVpnAdapters(), api.getVpnProviders()]);
    setVpnAdapters(list);
    setVpnProviders(providers);
    return list;
  };

  const handleInstallVpn = async (id: string) => {
    setInstallingVpnId(id);
    setVpnInstallPercent(5);
    const poll = setInterval(async () => {
      try {
        const prog = await api.getVpnInstallProgress();
        if (prog?.id === id && typeof prog.percent === 'number') {
          setVpnInstallPercent(prog.percent);
        }
      } catch {}
    }, 250);

    try {
      const res = await api.installVpnProvider(id);
      clearInterval(poll);
      if (res.success) {
        setVpnInstallPercent(100);
        toast.success('Установка VPN', res.message);
      } else if (res.fallbackUrl) {
        toast.info('Скачивание в браузере', res.message);
        openExternalUrl(res.fallbackUrl);
      } else {
        toast.error('Ошибка установки VPN', res.message);
      }
      await refreshVpnAdapters();
    } finally {
      clearInterval(poll);
      setTimeout(() => {
        setInstallingVpnId(null);
        setVpnInstallPercent(0);
      }, 400);
    }
  };

  useEffect(() => {
    if (protocol === 'vpn') {
      refreshVpnAdapters();
    }
  }, [protocol]);

  const handleSelectVpnProvider = async (prov: 'radmin' | 'hamachi' | 'tailscale' | 'any') => {
    setVpnProvider(prov);
    const list = await refreshVpnAdapters();
    const providerMap: Record<string, string[]> = {
      radmin: ['Radmin VPN'],
      hamachi: ['Hamachi'],
      tailscale: ['Tailscale', 'WireGuard'],
      netbird: ['NetBird'],
      nordvpn: ['NordVPN'],
      windscribe: ['Windscribe'],
      expressvpn: ['ExpressVPN'],
      proton: ['Proton VPN'],
      hideme: ['hide.me'],
    };
    const targets = providerMap[prov] || [];
    const match = targets.length > 0 ? list.find((a) => targets.includes(a.provider)) : list[0];
    if (match) {
      setCustomVpnIp(match.ip);
      await handleSelectProtocol('vpn', match.ip);
    } else {
      await handleSelectProtocol('vpn');
    }
  };

  const handleSelectProtocol = async (proto: TunnelType, vpnIpOverride?: string) => {
    setProtocol(proto);
    try {
      const updated = await api.updateTunnelConfig({
        enabled: true,
        type: proto,
        roomCode,
        networkId: proto === 'zerotier' ? ztNetworkId : undefined,
        vpnIp: proto === 'vpn' ? vpnIpOverride || customVpnIp || undefined : undefined,
      });
      if (updated?.error) {
        toast.warning(protocolLabelMap[proto], updated.error);
      } else if (updated?.isOnline && updated?.address) {
        toast.success(protocolLabelMap[proto], `Активен: ${updated.address}`);
      }
    } catch {
      toast.error('Ошибка сети', 'Не удалось переключить протокол');
    }
  };

  const copyRoomCode = async () => {
    await copyToClipboard(roomCode);
    setCopiedCode(true);
    toast.success('Код комнаты скопирован', roomCode);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const copyRoomLink = async () => {
    await copyToClipboard(shareLink);
    setCopiedLink(true);
    toast.success('Ссылка-приглашение скопирована', shareLink);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const copyInviteMessage = async () => {
    const protoLabel = protocolLabelMap[protocol] || protocol;
    const text = `Залетай ко мне в Minecraft!\nПротокол: ${protoLabel}\nКод комнаты: ${roomCode}\nСсылка: ${shareLink}\nАдрес сервера: ${serverAddress}\nВерсия: ${gameVersion}`;
    await copyToClipboard(text);
    setCopiedMessage(true);
    toast.success('Приглашение скопировано', `Протокол: ${protoLabel}`);
    setTimeout(() => setCopiedMessage(false), 2000);
  };

  // Friends Actions
  const handleAddFriend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFriendInput.trim()) return;
    const ok = friendsService.addFriend(newFriendInput.trim());
    if (ok) {
      toast.success('Друг добавлен!', `Тег: ${newFriendInput.trim().toUpperCase()}`);
      setNewFriendInput('');
    } else {
      toast.warning('Уже в списке', 'Этот друг уже добавлен в ваши контакты.');
    }
  };

  const handleRemoveFriend = (tag: string, name: string) => {
    friendsService.removeFriend(tag);
    toast.info('Друг удален', `${name} (${tag})`);
  };

  const handleSaveMyTag = () => {
    if (!tagInput.trim()) return;
    friendsService.setMyTag(tagInput.trim());
    setMyTag(friendsService.getMyTag());
    setIsEditingTag(false);
    toast.success('Тег обновлен', friendsService.getMyTag());
  };

  const handleJoinFriendGame = (friend: FriendItem) => {
    if (friend.roomCode) {
      setJoinModalCode(friend.roomCode);
      setIsJoinModalOpen(true);
    } else if (friend.serverAddress) {
      copyToClipboard(friend.serverAddress);
      toast.success('IP сервера скопирован', friend.serverAddress);
    }
  };

  const handleSendWebhook = async () => {
    const trimmed = webhookUrl.trim();
    if (!/^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/i.test(trimmed)) {
      toast.error('Некорректный URL вебхука', 'Ссылка должна быть вида https://discord.com/api/webhooks/<id>/<token>');
      return;
    }
    setWebhookSent(true);
    try {
      if (onSaveWebhook) onSaveWebhook(trimmed);
      const tpsText =
        typeof serverTps === 'number' && Number.isFinite(serverTps)
          ? `${serverTps.toFixed(1)} TPS`
          : 'нет данных TPS';
      const statusLabel = serverStatus === 'online' ? `Онлайн (${tpsText})` : 'Офлайн';
      const res = await fetch(trimmed, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'CraftSphere Monitor',
          embeds: [
            {
              title: serverStatus === 'online' ? 'Minecraft сервер онлайн' : 'Тестовое уведомление CraftSphere',
              description: `**Адрес:** \`${serverAddress}\`\n**Код CraftSphere:** \`${roomCode || '—'}\`\n**Версия:** \`${gameVersion}\``,
              color: serverStatus === 'online' ? 0x10b981 : 0x2563eb,
              fields: [
                { name: 'Статус', value: statusLabel, inline: true },
                { name: 'Сеть', value: protocol.toUpperCase(), inline: true },
              ],
              footer: { text: 'CraftSphere Multiplayer' },
              timestamp: new Date().toISOString(),
            },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`Discord вернул HTTP ${res.status}`);
      }
      toast.success('Тестовое уведомление отправлено!', 'Проверьте ваш Discord канал');
    } catch (err: any) {
      toast.error('Ошибка отправки', err?.message || 'Проверьте ссылку вебхука и сеть');
    } finally {
      setTimeout(() => setWebhookSent(false), 2000);
    }
  };

  const onlineFriendsCount = friends.filter((f) => f.isOnline || f.isPlaying).length;

  return (
    <div className="space-y-6 max-w-5xl pb-10">
      {/* Top Tabs Switcher */}
      <div className="flex items-center justify-between border-b border-white/10 pb-4">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSubTab('friends')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              subTab === 'friends'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                : 'bg-white/5 hover:bg-white/10 text-slate-400 hover:text-[var(--text-primary)]'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Список друзей</span>
            {onlineFriendsCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500 text-white font-mono">
                {onlineFriendsCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setSubTab('room')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              subTab === 'room'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                : 'bg-white/5 hover:bg-white/10 text-slate-400 hover:text-[var(--text-primary)]'
            }`}
          >
            <Radio className="w-4 h-4" />
            <span>P2P Комната и Сеть</span>
            <span className="px-1.5 py-0.2 rounded text-[10px] bg-blue-500/20 text-blue-300 font-mono">
              {roomCode}
            </span>
          </button>
        </div>

        <button
          onClick={() => {
            setJoinModalCode('');
            setIsJoinModalOpen(true);
          }}
          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-md shadow-emerald-600/20 transition-all"
        >
          <LogIn className="w-3.5 h-3.5" />
          <span>Войти по коду комнаты</span>
        </button>
      </div>

      {/* SUBTAB 1: FRIENDS LIST */}
      {subTab === 'friends' && (
        <div className="space-y-6">
          {/* Identity & Add Friend Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* My Player Tag */}
            <div className="bg-[var(--bg-card)] border border-white/10 rounded-2xl p-5 flex flex-col justify-between space-y-3">
              <div className="space-y-1">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Ваш персональный тег
                </span>
                <p className="text-xs text-slate-400">
                  Сообщите этот тег друзьям, чтобы они могли добавить вас в список контактов:
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 bg-[var(--bg-input)] p-3 rounded-xl border border-white/10">
                {isEditingTag ? (
                  <div className="flex items-center gap-2 flex-1">
                    <input
                      type="text"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value.toUpperCase())}
                      className="bg-[var(--bg-input)] border border-blue-500 rounded-lg px-2.5 py-1 text-xs text-[var(--text-primary)] font-mono uppercase focus:outline-none flex-1"
                    />
                    <button
                      onClick={handleSaveMyTag}
                      className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg"
                    >
                      OK
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="font-mono text-base font-bold text-blue-400">{myTag}</span>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => setIsEditingTag(true)}
                        className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[11px] text-slate-300 transition-colors"
                      >
                        Сменить
                      </button>
                      <button
                        onClick={async () => {
                          await copyToClipboard(myTag);
                          toast.success('Тег скопирован', myTag);
                        }}
                        className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-[var(--text-primary)] transition-colors"
                        title="Скопировать тег"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Add Friend Form */}
            <div className="bg-[var(--bg-card)] border border-white/10 rounded-2xl p-5 flex flex-col justify-between space-y-3">
              <div className="space-y-1">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Добавить друга
                </span>
                <p className="text-xs text-slate-400">
                  Введите тег друга (например <code className="text-[var(--text-primary)]">ALEX#7721</code> или имя):
                </p>
              </div>

              <form onSubmit={handleAddFriend} className="flex items-center gap-2">
                <input
                  type="text"
                  value={newFriendInput}
                  onChange={(e) => setNewFriendInput(e.target.value.toUpperCase())}
                  placeholder="STEVE#1234"
                  className="flex-1 bg-[var(--bg-input)] border border-white/10 focus:border-blue-500 rounded-xl px-3.5 py-2.5 text-xs text-[var(--text-primary)] placeholder-slate-500 font-mono focus:outline-none uppercase"
                />
                <button
                  type="submit"
                  disabled={!newFriendInput.trim()}
                  className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold transition-all flex items-center gap-1.5 shrink-0 shadow-md shadow-blue-600/20"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Добавить</span>
                </button>
              </form>
            </div>
          </div>

          {/* Friends List Grid */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-400" />
                <span>Друзья ({friends.length})</span>
              </h3>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => friendsService.checkFriendsStatuses()}
                  className="text-[11px] px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-[var(--text-primary)] transition-colors flex items-center gap-1.5"
                  title="Обновить статусы сейчас"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-blue-400" />
                  <span>Обновить</span>
                </button>
              </div>
            </div>

            {friends.length === 0 ? (
              <div className="p-8 rounded-2xl bg-[var(--bg-card)] border border-dashed border-white/10 text-center space-y-2">
                <UserX className="w-8 h-8 text-slate-500 mx-auto" />
                <p className="text-sm font-semibold text-slate-300">Список друзей пока пуст</p>
                <p className="text-xs text-slate-500">
                  Добавьте персональный тег вашего друга выше, чтобы видеть, когда он играет!
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {friends.map((friend) => (
                  <div
                    key={friend.tag}
                    className="p-4 rounded-xl bg-[var(--bg-card)] border border-white/10 flex flex-col justify-between gap-3 hover:border-white/20 transition-all"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-blue-600/10 border border-blue-500/20 flex items-center justify-center shrink-0">
                          <UserCheck className="w-5 h-5 text-blue-400" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-[var(--text-primary)] truncate">
                              {friend.nickname}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400 bg-white/5 px-1.5 py-0.5 rounded">
                              {friend.tag}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {friend.isPlaying ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                                Играет в Minecraft
                              </span>
                            ) : friend.isOnline ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-blue-400">
                                <span className="w-2 h-2 rounded-full bg-blue-400" />
                                В сети CraftSphere
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                                <span className="w-1.5 h-1.5 rounded-full bg-slate-600" />
                                Не в сети
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        onClick={() => handleRemoveFriend(friend.tag, friend.nickname)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                        title="Удалить из друзей"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Server Info & Quick Join */}
                    {friend.isPlaying && (
                      <div className="p-3 rounded-lg bg-[var(--bg-panel)] border border-blue-500/20 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-300 font-medium truncate">
                            {friend.serverName || 'Minecraft Сервер'}
                          </span>
                          {friend.gameVersion && (
                            <span className="font-mono text-[10px] text-blue-300 bg-blue-500/20 px-1.5 py-0.5 rounded">
                              v{friend.gameVersion}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleJoinFriendGame(friend)}
                            className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all"
                          >
                            <Gamepad2 className="w-3.5 h-3.5" />
                            <span>Войти к другу в 1 клик</span>
                          </button>

                          {friend.roomCode && (
                            <button
                              onClick={async () => {
                                await copyToClipboard(friend.roomCode!);
                                toast.success('Код скопирован', friend.roomCode!);
                              }}
                              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-[var(--text-primary)] text-xs font-mono"
                              title="Скопировать код комнаты"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Компактный переключатель ByeDPI (без публичной плашки Render.com) */}
          <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-white/10 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-slate-300">
              <Shield className={`w-4 h-4 ${byeDpiEnabled ? 'text-emerald-400' : 'text-slate-400'}`} />
              <span className="font-semibold text-[var(--text-primary)]">Модуль ByeDPI</span>
              <span className="text-[11px] text-slate-400">
                {byeDpiEnabled ? 'Включён' : 'Выключен'}
              </span>
            </div>
            <button
              type="button"
              onClick={async () => {
                const electronApi = window.craftSphere || window.electronAPI;
                if (electronApi?.toggleByeDpi) {
                  const nextState = await electronApi.toggleByeDpi(!byeDpiEnabled);
                  setByeDpiEnabled(Boolean(nextState));
                  toast.info('ByeDPI', nextState ? 'ByeDPI включён' : 'ByeDPI выключен (или не прошёл проверку SOCKS5)');
                } else {
                  toast.warning('Недоступно в браузере', 'Управление модулем ByeDPI работает только в десктопном приложении CraftSphere.');
                }
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                byeDpiEnabled
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                  : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
              }`}
            >
              {byeDpiEnabled ? 'Выключить ByeDPI' : 'Включить ByeDPI'}
            </button>
          </div>
        </div>
      )}

      {/* SUBTAB 2: P2P ROOM & PROTOCOLS */}
      {subTab === 'room' && (
        <div className="space-y-6">
          {/* Hero P2P Room Card */}
          <div className="bg-[var(--bg-card)] border border-white/10 rounded-xl p-6 md:p-8 relative overflow-hidden">
            <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/25 text-blue-300 text-xs font-semibold">
                  <Radio className="w-3.5 h-3.5 text-blue-400" />
                  <span>Встроенная P2P Комната CraftSphere Direct</span>
                </div>
                <h2 className="text-2xl font-bold text-[var(--text-primary)] tracking-tight">
                  Игра с друзьями без сторонних программ
                </h2>
                <p className="text-xs text-slate-300 max-w-xl leading-relaxed">
                  Другу не нужно ничего устанавливать (ни Hamachi, ни Radmin VPN). Просто скиньте ему код комнаты или ссылку. Когда друг откроет CraftSphere, программа автоматически соединит вас и уведомит о входе!
                </p>
              </div>

              {/* Quick Room Code Box */}
              <div className="bg-[var(--bg-input)] border border-white/10 rounded-2xl p-4 shrink-0 flex flex-col gap-2.5 min-w-[300px]">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Код вашей комнаты
                </span>

                <div className="flex items-center justify-between gap-2 bg-[var(--bg-panel)] px-3.5 py-2.5 rounded-xl border border-white/10">
                  <span className="font-mono text-lg font-black text-blue-500 tracking-wider">
                    {roomCode || '—'}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={handleRegenerateRoomCode}
                      disabled={isRegenerating}
                      className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-blue-400 transition-colors"
                      title="Сгенерировать новый код комнаты"
                    >
                      <RefreshCw className={`w-4 h-4 ${isRegenerating ? 'animate-spin text-blue-400' : ''}`} />
                    </button>
                    <button
                      onClick={copyRoomCode}
                      className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-[var(--text-primary)] transition-colors"
                      title="Скопировать код"
                    >
                      {copiedCode ? <Check className="w-4 h-4 text-blue-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 bg-[var(--bg-panel)] px-3 py-1.5 rounded-lg border border-white/5 text-[11px] font-mono text-slate-300">
                  <span className="truncate flex-1 select-all">{shareLink}</span>
                  {isWebUrl(shareLink) && (
                    <button
                      onClick={() => openExternalUrl(shareLink)}
                      className="p-1 rounded hover:bg-white/10 text-sky-400 hover:text-[var(--text-primary)] transition-colors"
                      title="Открыть в браузере"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={copyRoomLink}
                    className="flex-1 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-[var(--text-primary)] font-semibold text-xs transition-all flex items-center justify-center gap-1.5"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5 text-blue-400" /> : <Share2 className="w-3.5 h-3.5" />}
                    <span>{copiedLink ? 'Скопировано!' : 'Ссылка'}</span>
                  </button>

                  <button
                    onClick={copyInviteMessage}
                    className="flex-1 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-semibold text-xs transition-all flex items-center justify-center gap-1.5 shadow-md shadow-blue-500/20"
                  >
                    <span>{copiedMessage ? 'Готово!' : 'Приглашение'}</span>
                  </button>

                  <button
                    onClick={() => {
                      setJoinModalCode('');
                      setIsJoinModalOpen(true);
                    }}
                    className="py-2 px-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 border border-emerald-500/30 font-semibold text-xs transition-all flex items-center justify-center gap-1.5"
                    title="Подключиться к комнате друга"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Войти</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Protocol Selector & Connected Friends */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 space-y-3">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider block">
                Выберите протокол подключения:
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Playit.gg */}
                <div
                  onClick={() => handleSelectProtocol('playit')}
                  className={`cursor-pointer p-4 rounded-xl border transition-all flex flex-col justify-between ${
                    protocol === 'playit'
                      ? 'bg-[var(--bg-card-hover)] border-emerald-500 ring-1 ring-emerald-500/30'
                      : 'bg-[var(--bg-card)] border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="p-2 rounded-lg bg-sky-500/10 text-sky-400">
                        <Globe className="w-4 h-4" />
                      </div>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-sky-500/20 text-sky-300">
                        {tunnel.type === 'playit' && tunnel.isOnline ? 'Активен' : 'Туннель'}
                      </span>
                    </div>
                    <h4 className="font-bold text-[var(--text-primary)] text-sm">Playit.gg</h4>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Внешний адрес без настройки роутера. Требует привязки агента в браузере на playit.gg.
                    </p>
                  </div>
                  <span className="text-[10px] text-sky-400 font-mono mt-3 truncate">
                    {tunnel.type === 'playit' && tunnel.address ? tunnel.address : 'playit.gg'}
                  </span>
                </div>

                {/* ZeroTier L2 */}
                <div
                  onClick={() => handleSelectProtocol('zerotier')}
                  className={`cursor-pointer p-4 rounded-xl border transition-all flex flex-col justify-between ${
                    protocol === 'zerotier'
                      ? 'bg-[var(--bg-card-hover)] border-emerald-500 ring-1 ring-emerald-500/30'
                      : 'bg-[var(--bg-card)] border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400">
                        <Network className="w-4 h-4" />
                      </div>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                        L2 LAN
                      </span>
                    </div>
                    <h4 className="font-bold text-[var(--text-primary)] text-sm">ZeroTier L2</h4>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Виртуальный L2 коммутатор через локальный клиент ZeroTier One.
                    </p>
                  </div>
                  <span className="text-[10px] text-emerald-400 font-mono mt-3">16-hex Network ID</span>
                </div>

                {/* UPnP */}
                <div
                  onClick={() => handleSelectProtocol('upnp')}
                  className={`cursor-pointer p-4 rounded-xl border transition-all flex flex-col justify-between ${
                    protocol === 'upnp'
                      ? 'bg-[var(--bg-card-hover)] border-emerald-500 ring-1 ring-emerald-500/30'
                      : 'bg-[var(--bg-card)] border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="p-2 rounded-lg bg-amber-500/10 text-amber-400">
                        <Zap className="w-4 h-4" />
                      </div>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-white/10 text-slate-300">
                        Прямой роутер
                      </span>
                    </div>
                    <h4 className="font-bold text-[var(--text-primary)] text-sm">UPnP Проброс</h4>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Реальный проброс порта на роутере по SSDP/IGD (при наличии белого IP).
                    </p>
                  </div>
                  <span className="text-[10px] text-amber-400 font-mono mt-3">Порт: {tunnel.port}</span>
                </div>

                {/* Radmin VPN */}
                <div
                  onClick={() => handleSelectVpnProvider('radmin')}
                  className={`cursor-pointer p-4 rounded-xl border transition-all flex flex-col justify-between ${
                    protocol === 'vpn' && vpnProvider === 'radmin'
                      ? 'bg-[var(--bg-card-hover)] border-emerald-500 ring-1 ring-emerald-500/30'
                      : 'bg-[var(--bg-card)] border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400">
                        <Shield className="w-4 h-4" />
                      </div>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                        Вшит в Setup
                      </span>
                    </div>
                    <h4 className="font-bold text-[var(--text-primary)] text-sm">Radmin VPN</h4>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Игровая локальная сеть без регистрации и ограничений (подсеть 26.x.x.x).
                    </p>
                  </div>
                  <span className="text-[10px] text-emerald-400 font-mono mt-3 truncate">
                    {protocol === 'vpn' && vpnProvider === 'radmin' && tunnel.address
                      ? tunnel.address
                      : 'Автопоиск Radmin VPN'}
                  </span>
                </div>

                {/* Hamachi */}
                <div
                  onClick={() => handleSelectVpnProvider('hamachi')}
                  className={`cursor-pointer p-4 rounded-xl border transition-all flex flex-col justify-between ${
                    protocol === 'vpn' && vpnProvider === 'hamachi'
                      ? 'bg-[var(--bg-card-hover)] border-emerald-500 ring-1 ring-emerald-500/30'
                      : 'bg-[var(--bg-card)] border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="p-2 rounded-lg bg-sky-500/10 text-sky-400">
                        <Network className="w-4 h-4" />
                      </div>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-white/10 text-slate-300">
                        25.x.x.x
                      </span>
                    </div>
                    <h4 className="font-bold text-[var(--text-primary)] text-sm">LogMeIn Hamachi</h4>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Классическая виртуальная LAN-сеть для совместной игры (подсеть 25.x.x.x).
                    </p>
                  </div>
                  <span className="text-[10px] text-sky-400 font-mono mt-3 truncate">
                    {protocol === 'vpn' && vpnProvider === 'hamachi' && tunnel.address
                      ? tunnel.address
                      : 'Автопоиск Hamachi'}
                  </span>
                </div>

                {/* Tailscale / WireGuard / OpenVPN */}
                <div
                  onClick={() => handleSelectVpnProvider('tailscale')}
                  className={`cursor-pointer p-4 rounded-xl border transition-all flex flex-col justify-between ${
                    protocol === 'vpn' && (vpnProvider === 'tailscale' || vpnProvider === 'any')
                      ? 'bg-[var(--bg-card-hover)] border-emerald-500 ring-1 ring-emerald-500/30'
                      : 'bg-[var(--bg-card)] border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="p-2 rounded-lg bg-purple-500/10 text-purple-400">
                        <Shield className="w-4 h-4" />
                      </div>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-white/10 text-slate-300">
                        Mesh VPN
                      </span>
                    </div>
                    <h4 className="font-bold text-[var(--text-primary)] text-sm">Tailscale / WireGuard</h4>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Автоматически определяет адаптеры Tailscale (100.x), WireGuard и OpenVPN.
                    </p>
                  </div>
                  <span className="text-[10px] text-purple-400 font-mono mt-3 truncate">
                    {protocol === 'vpn' && (vpnProvider === 'tailscale' || vpnProvider === 'any') && tunnel.address
                      ? tunnel.address
                      : 'Автопоиск VPN-адаптера'}
                  </span>
                </div>

                {/* LAN / Direct IP */}
                <div
                  onClick={() => handleSelectProtocol('lan')}
                  className={`cursor-pointer p-4 rounded-xl border transition-all flex flex-col justify-between ${
                    protocol === 'lan'
                      ? 'bg-[var(--bg-card-hover)] border-emerald-500 ring-1 ring-emerald-500/30'
                      : 'bg-[var(--bg-card)] border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="p-2 rounded-lg bg-white/10 text-slate-300">
                        <Wifi className="w-4 h-4" />
                      </div>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-white/10 text-slate-300">
                        Локальная сеть
                      </span>
                    </div>
                    <h4 className="font-bold text-[var(--text-primary)] text-sm">LAN / Direct IP</h4>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Локальный IPv4 адрес для игры в одной Wi-Fi / Ethernet сети.
                    </p>
                  </div>
                  <span className="text-[10px] text-slate-300 font-mono mt-3">
                    {tunnel.type === 'lan' && tunnel.address ? tunnel.address : `:${tunnel.port}`}
                  </span>
                </div>
              </div>

              {/* Playit.gg Registration / Claim Panel */}
              {protocol === 'playit' && (
                <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-sky-500/30 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
                      <Globe className="w-4 h-4 text-sky-400" />
                      <span>Playit.gg — регистрация и статус туннеля</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {tunnel.claimUrl && (
                        <button
                          type="button"
                          onClick={() => openExternalUrl(tunnel.claimUrl!)}
                          className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Авторизоваться на Playit.gg</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const updated = await api.resetPlayitClaim(true);
                            if (updated?.claimUrl) {
                              toast.info('Playit.gg', 'Откройте ссылку авторизации в браузере');
                            } else if (updated?.error) {
                              toast.warning('Playit.gg', updated.error);
                            }
                          } catch (err: any) {
                            toast.error('Playit.gg', err?.message || 'Ошибка сброса привязки');
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 text-xs font-medium"
                      >
                        Сбросить / Привязать заново
                      </button>
                    </div>
                  </div>
                  {tunnel.error && (
                    <div className="text-xs text-rose-400 font-mono bg-rose-500/10 border border-rose-500/25 rounded-lg p-2.5">
                      {tunnel.error}
                    </div>
                  )}
                  {tunnel.claimUrl && (
                    <div className="text-xs text-sky-300 font-mono bg-sky-500/10 border border-sky-500/25 rounded-lg p-2.5 truncate">
                      Ссылка привязки: {tunnel.claimUrl}
                    </div>
                  )}
                </div>
              )}

              {protocol === 'vpn' && (
                <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-emerald-500/30 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
                      <Shield className="w-4 h-4 text-emerald-400" />
                      <span>Обнаруженные VPN-адаптеры</span>
                    </div>
                    <button
                      type="button"
                      onClick={refreshVpnAdapters}
                      className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 text-xs flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Обновить</span>
                    </button>
                  </div>

                  {vpnAdapters.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {vpnAdapters.map((ad) => (
                        <button
                          key={`${ad.name}-${ad.ip}`}
                          type="button"
                          onClick={() => {
                            setCustomVpnIp(ad.ip);
                            handleSelectProtocol('vpn', ad.ip);
                          }}
                          className={`p-2.5 rounded-lg border text-left text-xs transition-colors ${
                            tunnel.address?.startsWith(ad.ip)
                              ? 'bg-emerald-500/15 border-emerald-500 text-white'
                              : 'bg-[var(--bg-input)] border-white/10 text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <div className="font-semibold">{ad.provider}</div>
                          <div className="font-mono text-[11px] text-emerald-400">{ad.ip}</div>
                          <div className="text-[10px] text-slate-500 truncate">{ad.name}</div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs text-slate-400">
                      VPN-адаптеры не найдены. Запустите Radmin VPN, Hamachi, Tailscale или WireGuard, либо введите IP вручную ниже:
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={customVpnIp}
                      onChange={(e) => setCustomVpnIp(e.target.value)}
                      placeholder="Например: 26.123.45.67"
                      className="flex-1 bg-[var(--bg-input)] border border-white/10 rounded-lg px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleSelectProtocol('vpn', customVpnIp)}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                    >
                      Применить IP
                    </button>
                  </div>

                  {/* Топ-10 VPN-решений с докачкой и полной интеграцией */}
                  <div className="pt-3 border-t border-white/10 space-y-2.5">
                    <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider block">
                      Все поддерживаемые VPN (1 базовый без регистрации + 9 с докачкой):
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {vpnProviders.map((prov) => {
                        const isDownloading = installingVpnId === prov.id;
                        return (
                          <div
                            key={prov.id}
                            className="p-3 rounded-lg bg-[var(--bg-input)] border border-white/10 flex flex-col justify-between gap-2"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-[var(--text-primary)]">{prov.name}</span>
                                <span
                                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                                    prov.detectedIp
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : prov.bundledInSetup
                                      ? 'bg-sky-500/20 text-sky-300'
                                      : 'bg-white/5 text-slate-400'
                                  }`}
                                >
                                  {prov.detectedIp
                                    ? prov.detectedIp
                                    : prov.bundledInSetup
                                    ? 'Базовый • Без рег.'
                                    : prov.requiresRegistration
                                    ? 'Докачка'
                                    : 'Без рег.'}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-400 leading-snug">{prov.description}</p>
                            </div>

                            {isDownloading && (
                              <div className="space-y-1">
                                <div className="flex justify-between text-[10px] font-mono text-emerald-400">
                                  <span>Загрузка...</span>
                                  <span>{vpnInstallPercent}%</span>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                                  <div
                                    className="h-full bg-emerald-500 transition-all duration-150"
                                    style={{ width: `${vpnInstallPercent}%` }}
                                  />
                                </div>
                              </div>
                            )}

                            <div className="flex items-center gap-2 pt-1">
                              {prov.detectedIp ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCustomVpnIp(prov.detectedIp);
                                    handleSelectProtocol('vpn', prov.detectedIp);
                                  }}
                                  className="flex-1 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                                >
                                  Подключить ({prov.detectedIp})
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isDownloading}
                                  onClick={() => handleInstallVpn(prov.id)}
                                  className="flex-1 py-1.5 rounded-md bg-white/10 hover:bg-white/15 text-[var(--text-primary)] text-[11px] font-semibold disabled:opacity-50"
                                >
                                  {isDownloading ? `Скачивание ${vpnInstallPercent}%` : 'Скачать и установить'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {protocol !== 'playit' && tunnel.error && (
                <div className="text-xs text-rose-400 font-mono bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">
                  {tunnel.error}
                </div>
              )}
            </div>

            {/* Room Participants Widget */}
            <div className="bg-[var(--bg-card)] border border-white/10 rounded-2xl p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-3 border-b border-white/10">
                  <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <Users className="w-4 h-4 text-blue-400" />
                    Игроки в комнате ({connectedPeers.length})
                  </span>
                  <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                </div>

                <div className="space-y-2 max-h-44 overflow-y-auto">
                  {connectedPeers.map((peer, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-xl bg-white/5 flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <UserCheck className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span className="font-bold text-[var(--text-primary)] truncate">{peer.name}</span>
                      </div>
                      <span className="text-[11px] font-mono text-blue-400">{peer.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* ZeroTier L2 Network ID & Status Block */}
          {protocol === 'zerotier' && (
            <div className="bg-[var(--bg-card)] border border-emerald-500/30 rounded-2xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    <Network className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-[var(--text-primary)] text-sm">ZeroTier Virtual L2 Network</h3>
                      <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border border-white/10">
                        {tunnel.isOnline && tunnel.type === 'zerotier' ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-400">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                            Подключено ({tunnel.address})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-slate-400">
                            <span className="w-2 h-2 rounded-full bg-slate-500" />
                            {tunnel.error ? 'Ошибка' : 'Не подключено'}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Виртуальный L2 коммутатор • Мультикаст UDP (224.0.2.0:4445)
                    </p>
                  </div>
                </div>
              </div>

              <div className="bg-[var(--bg-input)] border border-white/10 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 flex-1">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    16-значный Network ID сети ZeroTier
                  </span>
                  {isEditingZtId ? (
                    <div className="flex items-center gap-2 max-w-md">
                      <input
                        type="text"
                        value={ztIdInput}
                        maxLength={16}
                        onChange={(e) => setZtIdInput(e.target.value.toLowerCase().replace(/[^0-9a-f]/g, ''))}
                        className="bg-[var(--bg-input)] border border-emerald-500 rounded-lg px-3 py-1 text-xs text-[var(--text-primary)] font-mono focus:outline-none flex-1"
                        placeholder="8056c2e21c000001"
                      />
                      <button
                        onClick={async () => {
                          if (ztIdInput.length === 16) {
                            try {
                              await api.joinZeroTierNetwork(ztIdInput);
                              await api.updateTunnelConfig({
                                enabled: true,
                                type: 'zerotier',
                                networkId: ztIdInput,
                              });
                              setZtNetworkId(ztIdInput);
                              localStorage.setItem('craftsphere_zt_network_id', ztIdInput);
                              setIsEditingZtId(false);
                              toast.success('ZeroTier подключен', ztIdInput);
                            } catch (err: any) {
                              toast.error('Ошибка ZeroTier', err?.message || 'Не удалось сохранить и подключить сеть ZeroTier');
                            }
                          } else {
                            toast.warning('Неверная длина', 'ZeroTier Network ID должен состоять ровно из 16 hex-символов');
                          }
                        }}
                        className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg"
                      >
                        OK
                      </button>
                      <button
                        onClick={() => { setIsEditingZtId(false); setZtIdInput(ztNetworkId); }}
                        className="px-2 py-1 bg-white/5 hover:bg-white/10 text-slate-400 text-xs rounded-lg"
                      >
                        Отмена
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-base font-bold text-emerald-400 tracking-wider">
                        {ztNetworkId}
                      </span>
                      <button
                        onClick={() => setIsEditingZtId(true)}
                        className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-[10px] text-slate-400 hover:text-[var(--text-primary)] transition-colors"
                      >
                        Изменить
                      </button>
                    </div>
                  )}
                </div>

                <button
                  onClick={async () => {
                    await copyToClipboard(ztNetworkId);
                    setCopiedZtId(true);
                    toast.success('Network ID скопирован', ztNetworkId);
                    setTimeout(() => setCopiedZtId(false), 2000);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/20 shrink-0"
                >
                  {copiedZtId ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedZtId ? 'Скопировано' : 'Скопировать ID'}</span>
                </button>
              </div>

              <div className="text-[11px] text-slate-400 bg-white/[0.02] p-2.5 rounded-lg border border-white/5 leading-relaxed">
                <span className="text-slate-300 font-semibold">Как играть с друзьями:</span> сообщите друзьям этот 16-значный ID. Они нажимают «Войти по коду комнаты» и вставляют код. После подключения открытый вами мир в Minecraft сразу появится у них в списке <b>«Мир для сети (Open to LAN)»</b> без ручного ввода IP-адреса!
              </div>
            </div>
          )}

          {/* Discord Webhook Helper */}
          <div className="bg-[var(--bg-card)] border border-white/10 rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                  <Bell className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-[var(--text-primary)] text-sm">Уведомления друзей в Discord Webhook</h3>
                  <p className="text-xs text-slate-400">
                    Сохранение ссылки и отправка тестового уведомления со статусом сервера в Discord
                  </p>
                </div>
              </div>

              <button
                onClick={() => setShowWebhookHelp(!showWebhookHelp)}
                className="flex items-center gap-1.5 text-xs text-indigo-400 hover:text-indigo-300 font-semibold self-start sm:self-auto"
              >
                <HelpCircle className="w-4 h-4" />
                <span>Как получить ссылку?</span>
              </button>
            </div>

            {showWebhookHelp && (
              <div className="p-4 rounded-xl bg-[var(--bg-panel)] border border-indigo-500/30 space-y-2.5 text-xs text-slate-300">
                <h4 className="font-bold text-[var(--text-primary)] text-xs">Инструкция по созданию вебхука:</h4>
                <ol className="list-decimal list-inside space-y-1 text-slate-300 leading-relaxed">
                  <li>Откройте канал Discord → «Настроить канал».</li>
                  <li>«Интеграции» → «Вебхуки» → «Новый вебхук».</li>
                  <li>Скопируйте URL вебхука и вставьте в поле ниже.</li>
                </ol>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://discord.com/api/webhooks/..."
                className="flex-1 bg-[var(--bg-input)] border border-white/10 focus:border-indigo-500 rounded-xl px-4 py-2.5 text-xs text-[var(--text-primary)] placeholder-slate-500 focus:outline-none font-mono"
              />
              <button
                onClick={handleSendWebhook}
                disabled={webhookSent || !webhookUrl.trim()}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold text-xs transition-all flex items-center justify-center gap-2 shadow-md shadow-indigo-600/20 shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{webhookSent ? 'Отправлено!' : 'Тестовое уведомление'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Join Room Modal */}
      <JoinRoomModal
        isOpen={isJoinModalOpen}
        initialCode={joinModalCode}
        defaultRelayUrl={relayUrl}
        onClose={() => setIsJoinModalOpen(false)}
      />
    </div>
  );
};
