export interface FriendItem {
  tag: string;         // Например ALEX#1234
  nickname: string;
  isOnline: boolean;
  isPlaying: boolean;
  serverName?: string;
  roomCode?: string;
  serverAddress?: string;
  gameVersion?: string;
  lastSeen?: number;
}

export type RelayHealthState = 'online' | 'waking_up' | 'offline' | 'error';

export const DEFAULT_RENDER_RELAY_URL = 'https://craftsphere-render-relay.onrender.com';

const STORAGE_KEY_FRIENDS = 'craftsphere_friends_list_v1';
const STORAGE_KEY_USER_TAG = 'craftsphere_my_user_tag';
const STORAGE_KEY_RELAY_URL = 'craftsphere_render_relay_url';
const STORAGE_KEY_HOST_TOKEN = 'craftsphere_room_host_token';
const STORAGE_KEY_USER_TOKEN = 'craftsphere_user_token';

function generateSecureToken(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    }
  } catch {}
  return `${prefix}_${Date.now().toString(36)}`;
}

export interface RegisterRoomPayload {
  roomCode: string;
  serverAddress: string;
  gameVersion: string;
  motd?: string;
  software?: string;
  connectionType?: 'playit' | 'port_forward' | 'other';
  relayUrl?: string;
}

export class FriendsService {
  private static instance: FriendsService;
  private myTag: string;
  private relayUrl: string;
  private hostToken: string;
  private userToken: string;
  private friends: FriendItem[] = [];
  private checkInterval: any = null;
  private listeners: Array<(friends: FriendItem[]) => void> = [];

  private constructor() {
    this.myTag = localStorage.getItem(STORAGE_KEY_USER_TAG) || this.generateDefaultTag();
    this.relayUrl = (localStorage.getItem(STORAGE_KEY_RELAY_URL) || DEFAULT_RENDER_RELAY_URL).trim().replace(/\/+$/, '');
    this.hostToken = this.ensurePersistedToken(STORAGE_KEY_HOST_TOKEN, 'cs_host');
    this.userToken = this.ensurePersistedToken(STORAGE_KEY_USER_TOKEN, 'cs_user');
    this.loadFriends();
    this.startHeartbeatAndPolling();
  }

  public static getInstance(): FriendsService {
    if (!FriendsService.instance) {
      FriendsService.instance = new FriendsService();
    }
    return FriendsService.instance;
  }

  private ensurePersistedToken(storageKey: string, prefix: string): string {
    try {
      const existing = localStorage.getItem(storageKey);
      if (existing && existing.trim()) {
        return existing.trim();
      }
      const token = generateSecureToken(prefix);
      localStorage.setItem(storageKey, token);
      return token;
    } catch {
      return generateSecureToken(prefix);
    }
  }

  private generateDefaultTag(): string {
    const chars = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
    const bytes = new Uint8Array(4);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    }
    let suffix = '';
    for (let i = 0; i < 4; i++) {
      suffix += chars.charAt(bytes[i] % chars.length);
    }
    const tag = `PLAYER#${suffix}`;
    localStorage.setItem(STORAGE_KEY_USER_TAG, tag);
    return tag;
  }

  private loadFriends() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_FRIENDS);
      if (saved) {
        const parsed = JSON.parse(saved);
        // Удаляем фейковые демо-данные если остались в локальном хранилище
        this.friends = Array.isArray(parsed) ? parsed.filter((f: any) => f.tag !== 'ALEX#7721') : [];
        return;
      }
    } catch {}

    this.friends = [];
    this.saveFriends();
  }

  private saveFriends() {
    try {
      localStorage.setItem(STORAGE_KEY_FRIENDS, JSON.stringify(this.friends));
    } catch {}
    this.notifyListeners();
  }

  public getMyTag(): string {
    return this.myTag;
  }

  public setMyTag(newTag: string) {
    this.myTag = newTag.trim().toUpperCase();
    localStorage.setItem(STORAGE_KEY_USER_TAG, this.myTag);
  }

  public getHostToken(): string {
    return this.hostToken;
  }

  public getUserToken(): string {
    return this.userToken;
  }

  public getRelayUrl(): string {
    return this.relayUrl || DEFAULT_RENDER_RELAY_URL;
  }

  public setRelayUrl(url: string) {
    this.relayUrl = (url.trim() || DEFAULT_RENDER_RELAY_URL).replace(/\/+$/, '');
    localStorage.setItem(STORAGE_KEY_RELAY_URL, this.relayUrl);
  }

  public async checkRelayHealth(signal?: AbortSignal): Promise<{ state: RelayHealthState; latencyMs?: number; message?: string }> {
    const base = this.getRelayUrl();
    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        return { state: 'offline', message: 'Проверка отменена' };
      }
      signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    try {
      const res = await fetch(`${base}/healthz`, { method: 'GET', signal: controller.signal });
      const latencyMs = Date.now() - start;
      if (res.ok) {
        return { state: 'online', latencyMs };
      }
      if (res.status === 502 || res.status === 503) {
        return { state: 'waking_up', message: 'Сервер CraftSphere запускается…' };
      }
      return { state: 'error', message: `HTTP ${res.status}` };
    } catch (err: any) {
      if (signal?.aborted) {
        return { state: 'offline', message: 'Проверка отменена' };
      }
      if (err?.name === 'AbortError') {
        return { state: 'waking_up', message: 'Сервер CraftSphere запускается (cold start)…' };
      }
      return { state: 'offline', message: 'Сервер недоступен' };
    } finally {
      clearTimeout(timer);
    }
  }

  public async registerRoom(payload: RegisterRoomPayload): Promise<{ success: boolean; status?: number; state: RelayHealthState }> {
    const base = (payload.relayUrl || this.getRelayUrl()).trim().replace(/\/+$/, '');
    if (!base || !payload.roomCode) {
      return { success: false, state: 'offline' };
    }
    try {
      const res = await fetch(`${base}/api/rooms/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomCode: payload.roomCode,
          serverAddress: payload.serverAddress,
          gameVersion: payload.gameVersion,
          motd: payload.motd || 'CraftSphere Multiplayer Server',
          software: payload.software || 'purpur',
          connectionType: payload.connectionType || 'other',
          hostUserTag: this.myTag,
          hostToken: this.hostToken,
          userToken: this.userToken,
        }),
      });
      if (res.ok) {
        return { success: true, status: res.status, state: 'online' };
      }
      if (res.status === 502 || res.status === 503) {
        return { success: false, status: res.status, state: 'waking_up' };
      }
      return { success: false, status: res.status, state: 'error' };
    } catch {
      return { success: false, state: 'offline' };
    }
  }

  public async deregisterRoom(roomCode: string, relayUrl?: string): Promise<boolean> {
    const base = (relayUrl || this.getRelayUrl()).trim().replace(/\/+$/, '');
    if (!base || !roomCode) return false;
    try {
      const res = await fetch(`${base}/api/rooms/deregister`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomCode,
          hostToken: this.hostToken,
          userToken: this.userToken,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public getFriends(): FriendItem[] {
    return [...this.friends];
  }

  public addFriend(tagOrName: string, nickname?: string): boolean {
    const cleanTag = tagOrName.trim().toUpperCase();
    if (!cleanTag) return false;
    if (this.friends.some((f) => f.tag === cleanTag)) return false;

    this.friends.push({
      tag: cleanTag,
      nickname: nickname || cleanTag.split('#')[0] || cleanTag,
      isOnline: false,
      isPlaying: false,
      lastSeen: Date.now(),
    });
    this.saveFriends();
    this.checkFriendsStatuses();
    return true;
  }

  public removeFriend(tag: string) {
    this.friends = this.friends.filter((f) => f.tag !== tag);
    this.saveFriends();
  }

  public subscribe(cb: (friends: FriendItem[]) => void): () => void {
    this.listeners.push(cb);
    cb(this.getFriends());
    return () => {
      this.listeners = this.listeners.filter((l) => l !== cb);
    };
  }

  private notifyListeners() {
    for (const cb of this.listeners) {
      cb(this.getFriends());
    }
  }

  // Отправка своего статуса на сервер Render с userToken и hostToken
  public async sendMyStatus(isPlaying: boolean, serverInfo?: { name: string; code: string; address: string; version: string }) {
    const base = this.getRelayUrl();
    if (!base) return;
    try {
      await fetch(`${base}/api/friends/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userTag: this.myTag,
          userToken: this.userToken,
          hostToken: this.hostToken,
          nickname: this.myTag.split('#')[0],
          isPlaying,
          serverName: serverInfo?.name || '',
          roomCode: serverInfo?.code || '',
          serverAddress: serverInfo?.address || '',
          gameVersion: serverInfo?.version || '1.20.4',
        }),
      });
    } catch {}
  }

  // Опрос статусов друзей и отправка Windows уведомлений
  public async checkFriendsStatuses() {
    const base = this.getRelayUrl();
    if (!base || this.friends.length === 0) return;

    try {
      const res = await fetch(`${base}/api/friends/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userToken: this.userToken,
          friendTags: this.friends.map((f) => f.tag),
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const serverFriends = data.friends || {};

        let changed = false;
        for (let i = 0; i < this.friends.length; i++) {
          const f = this.friends[i];
          const update = serverFriends[f.tag];
          if (update) {
            const wasPlaying = f.isPlaying;
            f.isOnline = update.isOnline;
            f.isPlaying = update.isPlaying;
            f.serverName = update.serverName;
            f.roomCode = update.roomCode;
            f.serverAddress = update.serverAddress;
            f.gameVersion = update.gameVersion;
            f.lastSeen = update.lastSeen;
            changed = true;

            // Если друг только что начал играть на сервере — шлем нативное уведомление Windows!
            if (!wasPlaying && update.isPlaying) {
              this.triggerWindowsNotification(
                '🎮 Друг зашел в Minecraft!',
                `${f.nickname} играет на сервере «${update.serverName || 'Minecraft'}». Нажмите, чтобы присоединиться!`
              );
            }
          }
        }

        if (changed) {
          this.saveFriends();
        }
      }
    } catch {}
  }

  private triggerWindowsNotification(title: string, body: string) {
    try {
      const electronAPI = (window as any).craftSphere || (window as any).electronAPI;
      if (electronAPI && typeof electronAPI.notify === 'function') {
        electronAPI.notify(title, body);
      }
    } catch {}
  }

  private startHeartbeatAndPolling() {
    if (this.checkInterval) clearInterval(this.checkInterval);
    // Проверка каждые 30 секунд
    this.checkInterval = setInterval(() => {
      this.checkFriendsStatuses();
    }, 30000);
  }

  public dispose() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
    this.listeners = [];
  }
}

export const friendsService = FriendsService.getInstance();
