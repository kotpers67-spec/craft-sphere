import type {
  ServerFullState,
  ServerProperties,
  Player,
  ModItem,
  TunnelStatus,
  WorldData,
  ServerBackup,
  FileEntry,
  ServerCoreVersion,
  ServerSoftwareType,
} from '@craft-sphere/shared';

export const getApiBase = (): string => {
  if (typeof window !== 'undefined') {
    if (window.location.protocol === 'file:') {
      return 'http://127.0.0.1:3001/api';
    }
  }
  return '/api';
};

const API_BASE = getApiBase();

let cachedAuthToken: string | null = null;
let authTokenPromise: Promise<string | null> | null = null;

function isLoopbackHost(hostname: string): boolean {
  const h = (hostname || '').toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

/** Strict check: NEVER attach X-CraftSphere-Token or WS token to external hosts/relays. */
export function isLocalBackendUrl(url: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return typeof window !== 'undefined' ? isLoopbackHost(window.location.hostname) : true;
  }
  try {
    const parsed = new URL(trimmed, typeof window !== 'undefined' ? window.location.href : 'http://127.0.0.1:3001');
    return isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

export async function getAuthToken(): Promise<string | null> {
  if (cachedAuthToken) return cachedAuthToken;
  if (typeof window === 'undefined') return null;

  const electronApi = window.craftSphere || window.electronAPI;
  if (!electronApi || typeof electronApi.getAuthToken !== 'function') {
    return null;
  }

  if (!authTokenPromise) {
    authTokenPromise = electronApi
      .getAuthToken()
      .then((tok) => {
        if (typeof tok === 'string' && tok.trim().length > 0) {
          cachedAuthToken = tok.trim();
        }
        return cachedAuthToken;
      })
      .catch(() => null)
      .finally(() => {
        authTokenPromise = null;
      });
  }
  return authTokenPromise;
}

export async function authFetch(input: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers || undefined);
  if (isLocalBackendUrl(input)) {
    const token = await getAuthToken();
    if (token && !headers.has('X-CraftSphere-Token')) {
      headers.set('X-CraftSphere-Token', token);
    }
  }
  return fetch(input, { ...init, headers });
}

export async function buildAuthenticatedWsUrl(path: string = '/ws'): Promise<string> {
  const wsBase = API_BASE.startsWith('http')
    ? API_BASE.replace(/^http/, 'ws').replace(/\/api$/, '')
    : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
  const rawUrl = `${wsBase}${path.startsWith('/') ? path : `/${path}`}`;
  if (!isLocalBackendUrl(rawUrl)) {
    return rawUrl;
  }
  const token = await getAuthToken();
  if (!token) return rawUrl;
  const sep = rawUrl.includes('?') ? '&' : '?';
  return `${rawUrl}${sep}token=${encodeURIComponent(token)}`;
}

type WsEventListener = (payload: any) => void;
const wsListeners = new Set<WsEventListener>();
let sharedWs: WebSocket | null = null;
let sharedWsTimer: ReturnType<typeof setTimeout> | null = null;
let sharedWsAttempt = 0;

function ensureSharedWs() {
  if (typeof window === 'undefined' || wsListeners.size === 0) return;
  if (sharedWs && (sharedWs.readyState === WebSocket.OPEN || sharedWs.readyState === WebSocket.CONNECTING)) {
    return;
  }
  if (sharedWsTimer) return;

  buildAuthenticatedWsUrl('/ws')
    .then((wsUrl) => {
      if (wsListeners.size === 0) return;
      const ws = new WebSocket(wsUrl);
      sharedWs = ws;
      ws.onopen = () => {
        sharedWsAttempt = 0;
      };
      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          wsListeners.forEach((cb) => {
            try {
              cb(payload);
            } catch {}
          });
        } catch {}
      };
      ws.onclose = () => {
        if (sharedWs === ws) sharedWs = null;
        if (wsListeners.size > 0 && !sharedWsTimer) {
          const delay = Math.min(15000, 1000 * Math.pow(2, sharedWsAttempt));
          sharedWsAttempt += 1;
          sharedWsTimer = setTimeout(() => {
            sharedWsTimer = null;
            ensureSharedWs();
          }, delay);
        }
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {}
      };
    })
    .catch(() => {
      if (wsListeners.size > 0 && !sharedWsTimer) {
        const delay = Math.min(15000, 1000 * Math.pow(2, sharedWsAttempt));
        sharedWsAttempt += 1;
        sharedWsTimer = setTimeout(() => {
          sharedWsTimer = null;
          ensureSharedWs();
        }, delay);
      }
    });
}

export function subscribeWsEvents(listener: WsEventListener): () => void {
  wsListeners.add(listener);
  ensureSharedWs();
  return () => {
    wsListeners.delete(listener);
    if (wsListeners.size === 0) {
      if (sharedWsTimer) {
        clearTimeout(sharedWsTimer);
        sharedWsTimer = null;
      }
      if (sharedWs) {
        try {
          sharedWs.close();
        } catch {}
        sharedWs = null;
      }
    }
  };
}

export interface RoomModsManifestDto {
  hasClientMods: boolean;
  modsCount: number;
  mods: Array<{ name: string; size: number; downloadUrl?: string }>;
}

export interface InventoryItemDto {
  slot: number;
  id: string;
  count: number;
}

export interface PlayerEffectDto {
  id: string;
  amplifier: number;
  duration: number;
}

export interface PlayerInventoryResponse {
  success: boolean;
  playerName: string;
  uuid: string;
  isOnline: boolean;
  hasDataFile: boolean;
  health: number;
  foodLevel: number;
  inventory: InventoryItemDto[];
  enderChest: InventoryItemDto[];
  effects: PlayerEffectDto[];
  message?: string;
}

export const api = {
  authFetch,
  getAuthToken,
  buildAuthenticatedWsUrl,
  subscribeWsEvents,

  // --- SERVER STATUS & CONTROLS ---
  async getServerState(): Promise<ServerFullState> {
    const res = await authFetch(`${API_BASE}/server/state`);
    if (!res.ok) {
      throw new Error(`Ошибка получения состояния сервера: HTTP ${res.status}`);
    }
    const data = await res.json();
    return {
      ...data,
      localAddress: data.localAddress || (data.port === 25565 ? 'localhost' : `localhost:${data.port}`),
      lanAddress: data.lanAddress || '',
      onlineMode: Boolean(data.onlineMode),
    };
  },

  async startServer(): Promise<{ success: boolean; status?: string; message?: string }> {
    const res = await authFetch(`${API_BASE}/server/start`, { method: 'POST' });
    if (!res.ok) {
      throw new Error(`Не удалось запустить сервер: HTTP ${res.status}`);
    }
    return await res.json();
  },

  async stopServer(): Promise<{ success: boolean; status?: string; message?: string }> {
    const res = await authFetch(`${API_BASE}/server/stop`, { method: 'POST' });
    if (!res.ok) {
      throw new Error(`Не удалось остановить сервер: HTTP ${res.status}`);
    }
    return await res.json();
  },

  async restartServer(): Promise<{ success: boolean; message?: string }> {
    const res = await authFetch(`${API_BASE}/server/restart`, { method: 'POST' });
    if (!res.ok) {
      throw new Error(`Не удалось перезапустить сервер: HTTP ${res.status}`);
    }
    return await res.json();
  },

  async killServer(): Promise<{ success: boolean }> {
    const res = await authFetch(`${API_BASE}/server/kill`, { method: 'POST' });
    if (!res.ok) {
      throw new Error(`Не удалось завершить процесс сервера: HTTP ${res.status}`);
    }
    return await res.json();
  },

  async sendCommand(command: string): Promise<{ success: boolean; response?: string }> {
    const res = await authFetch(`${API_BASE}/server/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command }),
    });
    if (!res.ok) {
      return { success: false };
    }
    return await res.json();
  },

  async setServerMemory(maxMemoryMb: number): Promise<{ success: boolean; maxMemoryMb?: number; maxMemory?: string; message?: string }> {
    const res = await authFetch(`${API_BASE}/server/memory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxMemoryMb: Math.round(maxMemoryMb) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, message: data.message || `HTTP ${res.status}` };
    }
    return { success: data.success !== false, ...data };
  },

  // --- ONLINE MODE (TLauncher / Mojang) ---
  async setOnlineMode(enabled: boolean): Promise<boolean> {
    const res = await authFetch(`${API_BASE}/server/online-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    if (!res.ok) {
      throw new Error(`Ошибка сохранения online-mode: HTTP ${res.status}`);
    }
    return true;
  },

  // --- SERVER OPTIONS (server.properties) ---
  async getProperties(): Promise<ServerProperties> {
    const res = await authFetch(`${API_BASE}/server/properties`);
    if (!res.ok) {
      throw new Error(`Ошибка чтения server.properties: HTTP ${res.status}`);
    }
    return await res.json();
  },

  async saveProperties(props: Partial<ServerProperties>): Promise<ServerProperties> {
    const res = await authFetch(`${API_BASE}/server/properties`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(props),
    });
    if (!res.ok) {
      throw new Error(`Ошибка сохранения server.properties: HTTP ${res.status}`);
    }
    return await res.json();
  },

  // --- PLAYERS (OPs, Whitelist, Bans) ---
  async getPlayersData(): Promise<{ ops: Player[]; whitelist: Player[]; banned: Player[]; online: Player[]; offline: Player[] }> {
    const res = await authFetch(`${API_BASE}/players`);
    if (!res.ok) {
      return { ops: [], whitelist: [], banned: [], online: [], offline: [] };
    }
    return await res.json();
  },

  async addPlayer(type: 'ops' | 'whitelist' | 'banned', name: string): Promise<boolean> {
    const res = await authFetch(`${API_BASE}/players/${type}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));
    return Boolean(data.success);
  },

  async removePlayer(type: 'ops' | 'whitelist' | 'banned', name: string): Promise<boolean> {
    const res = await authFetch(`${API_BASE}/players/${type}/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));
    return Boolean(data.success);
  },

  async getPlayerInventory(name: string): Promise<PlayerInventoryResponse> {
    const res = await authFetch(`${API_BASE}/players/${encodeURIComponent(name)}/inventory`);
    if (!res.ok) {
      return {
        success: false,
        playerName: name,
        uuid: '',
        isOnline: false,
        hasDataFile: false,
        health: 20,
        foodLevel: 20,
        inventory: [],
        enderChest: [],
        effects: [],
        message: 'Не удалось загрузить инвентарь игрока',
      };
    }
    return await res.json();
  },

  async movePlayerItem(
    name: string,
    fromContainer: 'inventory' | 'enderChest',
    fromSlot: number,
    toContainer: 'inventory' | 'enderChest',
    toSlot: number
  ): Promise<{ success: boolean; message?: string }> {
    const res = await authFetch(`${API_BASE}/players/${encodeURIComponent(name)}/inventory/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromContainer, fromSlot, toContainer, toSlot }),
    });
    return await res.json().catch(() => ({ success: false, message: 'Ошибка сети' }));
  },

  async deletePlayerItem(
    name: string,
    container: 'inventory' | 'enderChest',
    slot: number
  ): Promise<{ success: boolean; message?: string }> {
    const res = await authFetch(`${API_BASE}/players/${encodeURIComponent(name)}/inventory/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ container, slot }),
    });
    return await res.json().catch(() => ({ success: false, message: 'Ошибка сети' }));
  },

  async performPlayerAction(
    name: string,
    action: 'feed' | 'heal' | 'kill' | 'effect' | 'clear_effect',
    effect?: string | { id: string; duration?: number; amplifier?: number }
  ): Promise<{ success: boolean; message: string }> {
    const res = await authFetch(`${API_BASE}/players/${encodeURIComponent(name)}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, effect }),
    });
    return await res.json().catch(() => ({ success: false, message: 'Ошибка сети' }));
  },

  async kickPlayer(name: string, reason?: string): Promise<boolean> {
    try {
      const res = await authFetch(`${API_BASE}/players/kick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, reason }),
      });
      if (!res.ok) return false;
      const data = await res.json().catch(() => ({}));
      return data.success !== false;
    } catch {
      return false;
    }
  },

  // --- MODS & PLUGINS CATALOG ---
  async searchMods(
    optionsOrQuery:
      | string
      | {
          query?: string;
          category?: string;
          loader?: string;
          sort?: string;
          limit?: number;
          offset?: number;
          gameVersion?: string;
          type?: 'all' | 'mod' | 'plugin';
          source?: string;
        } = {},
    category?: string,
    loader?: string,
    sort: string = 'popular',
    limitOrSource?: number | string,
    offset: number = 0,
    gameVersion?: string,
    type?: 'all' | 'mod' | 'plugin',
    source?: string
  ): Promise<ModItem[]> {
    let query = '';
    let cat = category;
    let ldr = loader;
    let srt = sort;
    let limit = 50;
    let off = offset;
    let gVer = gameVersion;
    let pType = type;
    let actualSource = source;

    if (typeof optionsOrQuery === 'object') {
      query = optionsOrQuery.query || '';
      cat = optionsOrQuery.category;
      ldr = optionsOrQuery.loader;
      srt = optionsOrQuery.sort || 'popular';
      limit = optionsOrQuery.limit || 50;
      off = optionsOrQuery.offset || 0;
      gVer = optionsOrQuery.gameVersion;
      pType = optionsOrQuery.type;
      actualSource = optionsOrQuery.source;
    } else {
      query = optionsOrQuery || '';
      if (typeof limitOrSource === 'string') {
        actualSource = limitOrSource;
      } else if (typeof limitOrSource === 'number') {
        limit = limitOrSource;
      }
    }

    try {
      const params = new URLSearchParams();
      if (query && query.trim()) params.append('q', query.trim());
      if (cat && cat !== 'all') params.append('category', cat);
      if (ldr && ldr !== 'all') params.append('loader', ldr);
      if (srt) params.append('sort', srt);
      if (limit) params.append('limit', limit.toString());
      if (off) params.append('offset', off.toString());
      if (gVer && gVer !== 'all') params.append('gameVersion', gVer);
      if (pType && pType !== 'all') params.append('type', pType);
      if (actualSource && actualSource !== 'all') params.append('source', actualSource);
      const cfKey = typeof localStorage !== 'undefined' ? localStorage.getItem('craftsphere_cf_api_key') || '' : '';

      const res = await authFetch(`${API_BASE}/mods/search?${params.toString()}`, {
        headers: cfKey ? { 'x-curseforge-key': cfKey } : undefined,
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) return data;
        if (data && Array.isArray(data.hits)) return data.hits;
      }
    } catch {}
    return [];
  },

  async getModDetails(modId: string): Promise<ModItem | null> {
    try {
      const res = await authFetch(`${API_BASE}/mods/${encodeURIComponent(modId)}`);
      if (res.ok) return await res.json();
    } catch {}
    return null;
  },

  async installMod(modId: string, type: 'mod' | 'plugin' = 'mod', source?: string): Promise<{ success: boolean; message?: string; fileName?: string }> {
    const params = new URLSearchParams();
    params.append('type', type);
    if (source) params.append('source', source);

    let res: Response;
    try {
      res = await authFetch(`${API_BASE}/mods/install/${encodeURIComponent(modId)}?${params.toString()}`, { method: 'POST' });
    } catch (netErr: any) {
      throw new Error(`Сетевая ошибка при обращении к серверу CraftSphere: ${netErr?.message || netErr}`);
    }

    let data: any = {};
    try {
      data = await res.json();
    } catch {
      if (!res.ok) {
        throw new Error(`Ошибка сервера (${res.status}): ${res.statusText}`);
      }
    }

    if (res.ok && data.success === true) {
      return data;
    }

    throw new Error(data.message || 'Ошибка установки мода/плагина');
  },

  async getInstalledMods(): Promise<Array<{ fileName: string; type: 'mod' | 'plugin'; size: number; modifiedAt: string }>> {
    try {
      const res = await authFetch(`${API_BASE}/mods/installed`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.items) ? data.items : [];
    } catch {
      return [];
    }
  },

  async uninstallMod(modId: string, type: 'mod' | 'plugin' = 'mod'): Promise<boolean> {
    const res = await authFetch(`${API_BASE}/mods/uninstall/${encodeURIComponent(modId)}?type=${type}`, { method: 'DELETE' });
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({ success: true }));
    return data.success !== false;
  },

  async getJavaStatus(gameVersion?: string): Promise<{
    gameVersion: string;
    requiredVersion: number;
    found: boolean;
    compatible: boolean;
    detectedVersion: number;
    path: string;
  }> {
    const q = gameVersion ? `?version=${encodeURIComponent(gameVersion)}` : '';
    const res = await authFetch(`${API_BASE}/system/java${q}`);
    if (!res.ok) throw new Error('Не удалось проверить Java');
    return res.json();
  },

  async getJavaInstallProgress(): Promise<{
    version: number;
    percent: number;
    status: 'idle' | 'downloading' | 'extracting' | 'completed' | 'error';
    message: string;
  }> {
    const res = await authFetch(`${API_BASE}/system/java/progress`);
    if (!res.ok) return { version: 0, percent: 0, status: 'idle', message: '' };
    return res.json();
  },

  async installJava(version: number): Promise<{ success: boolean; path?: string; message: string }> {
    const res = await authFetch(`${API_BASE}/system/java/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version }),
    });
    return res.json();
  },

  // --- TUNNELS & FRIEND MULTIPLAYER ---
  async getTunnelConfig(): Promise<TunnelStatus> {
    const res = await authFetch(`${API_BASE}/tunnel/config`);
    if (!res.ok) {
      throw new Error(`Ошибка получения конфигурации туннеля: HTTP ${res.status}`);
    }
    return await res.json();
  },

  async updateTunnelConfig(config: Partial<TunnelStatus> & { networkId?: string; vpnIp?: string }): Promise<TunnelStatus> {
    const res = await authFetch(`${API_BASE}/tunnel/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    if (!res.ok) {
      throw new Error(`Ошибка обновления туннеля: HTTP ${res.status}`);
    }
    return await res.json();
  },

  async getVpnAdapters(): Promise<Array<{ name: string; provider: string; ip: string }>> {
    try {
      const res = await authFetch(`${API_BASE}/tunnel/vpn/adapters`);
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data.adapters) ? data.adapters : [];
      }
    } catch {}
    return [];
  },

  async getVpnProviders(): Promise<any[]> {
    try {
      const res = await authFetch(`${API_BASE}/tunnel/vpn/providers`);
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data.providers) ? data.providers : [];
      }
    } catch {}
    return [];
  },

  async getVpnInstallProgress(): Promise<{ id: string; percent: number; status: string; message?: string }> {
    try {
      const res = await authFetch(`${API_BASE}/tunnel/vpn/install/progress`);
      if (res.ok) return await res.json();
    } catch {}
    return { id: '', percent: 0, status: 'idle' };
  },

  async installVpnProvider(id: string): Promise<{ success: boolean; message: string; fallbackUrl?: string }> {
    const res = await authFetch(`${API_BASE}/tunnel/vpn/install/${encodeURIComponent(id)}`, {
      method: 'POST',
    });
    return await res.json();
  },

  async resetPlayitClaim(restart: boolean = true): Promise<TunnelStatus> {
    const res = await authFetch(`${API_BASE}/tunnel/playit/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restart }),
    });
    if (!res.ok) throw new Error('Не удалось сбросить привязку Playit.gg');
    return await res.json();
  },

  async getZeroTierStatus(): Promise<any> {
    const res = await authFetch(`${API_BASE}/tunnel/zerotier/status`);
    if (!res.ok) throw new Error('ZeroTier API недоступен');
    return await res.json();
  },

  async joinZeroTierNetwork(networkId: string): Promise<any> {
    const res = await authFetch(`${API_BASE}/tunnel/zerotier/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ networkId }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.message || 'Ошибка подключения к ZeroTier');
    return data;
  },

  async getAppSettings(): Promise<Record<string, any>> {
    try {
      const res = await authFetch(`${API_BASE}/settings`);
      if (res.ok) return await res.json();
    } catch {}
    return {};
  },

  async saveAppSettings(settings: Record<string, any>): Promise<boolean> {
    try {
      const res = await authFetch(`${API_BASE}/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  async checkAppUpdate(): Promise<{
    success: boolean;
    currentVersion: string;
    latestVersion?: string;
    updateAvailable: boolean;
    autoUpdate: boolean;
    releaseUrl?: string;
    token?: string;
    assetName?: string;
    message?: string;
  }> {
    try {
      const res = await authFetch(`${API_BASE}/app/update/check`);
      return await res.json();
    } catch {
      return { success: false, currentVersion: '1.5.0', updateAvailable: false, autoUpdate: true, message: 'Ошибка сети' };
    }
  },

  async installAppUpdate(token: string): Promise<{ success: boolean; message?: string }> {
    try {
      const res = await authFetch(`${API_BASE}/app/update/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, confirmed: true }),
      });
      return await res.json();
    } catch {
      return { success: false, message: 'Ошибка сети' };
    }
  },

  // --- SOFTWARE / CORES ---
  async getAvailableCores(software: ServerSoftwareType = 'paper'): Promise<ServerCoreVersion[]> {
    try {
      const res = await authFetch(`${API_BASE}/cores?software=${software}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) return data;
      }
    } catch {}

    const defaultPopular = ['1.21.4', '1.21.1', '1.20.4', '1.20.2', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2', '1.8.8'];
    return defaultPopular.map((ver) => ({
      id: `${software}-${ver}`,
      name: `${software.toUpperCase()} ${ver}`,
      software,
      gameVersion: ver,
    }));
  },

  async switchCore(software: ServerSoftwareType, version: string): Promise<boolean> {
    try {
      const res = await authFetch(`${API_BASE}/server/software`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ software, version }),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  async installSoftware(software: ServerSoftwareType, version: string): Promise<boolean> {
    return this.switchCore(software, version);
  },

  // --- FILES ---
  async listFiles(subPath: string = ''): Promise<FileEntry[]> {
    const res = await authFetch(`${API_BASE}/files?path=${encodeURIComponent(subPath)}`);
    if (!res.ok) return [];
    return await res.json();
  },

  async searchFiles(
    query: string,
    mode: 'name' | 'content' | 'both' = 'both'
  ): Promise<
    Array<{
      path: string;
      name: string;
      isDirectory: boolean;
      matchType: 'name' | 'content';
      lineNumber?: number;
      lineText?: string;
    }>
  > {
    const res = await authFetch(
      `${API_BASE}/files/search?q=${encodeURIComponent(query)}&mode=${encodeURIComponent(mode)}`
    );
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.results) ? data.results : [];
  },

  async readFile(filePath: string): Promise<string> {
    const res = await authFetch(`${API_BASE}/files/read?path=${encodeURIComponent(filePath)}`);
    if (!res.ok) {
      throw new Error(`Не удалось прочитать файл ${filePath}: HTTP ${res.status}`);
    }
    const data = await res.json();
    return data.content ?? '';
  },

  async saveFile(filePath: string, content: string): Promise<boolean> {
    const res = await authFetch(`${API_BASE}/files/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: filePath, content }),
    });
    return res.ok;
  },

  async uploadFile(targetPath: string, file: File): Promise<boolean> {
    const formData = new FormData();
    formData.append('targetPath', targetPath || '');
    formData.append('file', file, file.name);

    const res = await authFetch(`${API_BASE}/files/upload?targetPath=${encodeURIComponent(targetPath || '')}`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data.success !== false;
  },

  // --- WORLDS & BACKUPS ---
  async getWorlds(): Promise<WorldData[]> {
    const res = await authFetch(`${API_BASE}/worlds`);
    if (!res.ok) return [];
    return await res.json();
  },

  async searchModsDetailed(options: {
    query?: string;
    category?: string;
    loader?: string;
    sort?: string;
    limit?: number;
    offset?: number;
    gameVersion?: string;
    type?: 'all' | 'mod' | 'plugin';
    source?: string;
  } = {}): Promise<{
    items: ModItem[];
    hasMore: boolean;
    unavailable?: boolean;
    requiresApiKey?: boolean;
    error?: string;
  }> {
    try {
      const params = new URLSearchParams();
      if (options.query && options.query.trim()) params.append('q', options.query.trim());
      if (options.category && options.category !== 'all') params.append('category', options.category);
      if (options.loader && options.loader !== 'all') params.append('loader', options.loader);
      if (options.sort) params.append('sort', options.sort);
      if (options.limit) params.append('limit', String(options.limit));
      if (options.offset) params.append('offset', String(options.offset));
      if (options.gameVersion && options.gameVersion !== 'all') params.append('gameVersion', options.gameVersion);
      if (options.type && options.type !== 'all') params.append('type', options.type);
      if (options.source && options.source !== 'all') params.append('source', options.source);
      const cfKey = typeof localStorage !== 'undefined' ? localStorage.getItem('craftsphere_cf_api_key') || '' : '';
      const validCfKey = cfKey && !cfKey.includes('***') && !/^\*+$/.test(cfKey) ? cfKey : '';

      const res = await authFetch(`${API_BASE}/mods/search?${params.toString()}`, {
        headers: validCfKey ? { 'x-curseforge-key': validCfKey } : undefined,
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          return { items: data, hasMore: data.length > 0 };
        }
        const items: ModItem[] = Array.isArray(data?.hits)
          ? data.hits
          : Array.isArray(data?.items)
          ? data.items
          : [];
        return {
          items,
          hasMore: typeof data?.hasMore === 'boolean' ? data.hasMore : items.length > 0,
          unavailable: Boolean(data?.unavailable),
          requiresApiKey: Boolean(data?.requiresApiKey),
          error: typeof data?.error === 'string' ? data.error : undefined,
        };
      }
      return { items: [], hasMore: false, error: `HTTP ${res.status}` };
    } catch (err: any) {
      return { items: [], hasMore: false, error: err?.message || 'Ошибка сети при поиске модов' };
    }
  },

  async createWorld(payload: {
    name: string;
    seed?: string;
    generator?: string;
    hardcore?: boolean;
    setActive?: boolean;
  }): Promise<{ success: boolean; world?: WorldData; requiresRestart?: boolean; message?: string }> {
    const res = await authFetch(`${API_BASE}/worlds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, message: data.message || `HTTP ${res.status}` };
    }
    return {
      success: data.success !== false,
      world: data.world,
      requiresRestart: Boolean(data.requiresRestart),
      message: data.message,
    };
  },

  async getBackups(): Promise<ServerBackup[]> {
    const res = await authFetch(`${API_BASE}/backups`);
    if (!res.ok) return [];
    return await res.json();
  },

  async createBackup(comment?: string): Promise<ServerBackup> {
    const res = await authFetch(`${API_BASE}/backups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comment }),
    });
    if (!res.ok) {
      throw new Error(`Не удалось создать резервную копию: HTTP ${res.status}`);
    }
    return await res.json();
  },

  async restoreBackup(id: string): Promise<{ success: boolean; message?: string }> {
    const res = await authFetch(`${API_BASE}/backups/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, message: data.message || `HTTP ${res.status}` };
    }
    return { success: data.success !== false, message: data.message };
  },

  // --- CORE DOWNLOAD PROGRESS ---
  async getDownloadProgress(): Promise<{
    software: string;
    gameVersion: string;
    percent: number;
    downloadedBytes: number;
    totalBytes: number;
    speedMb: number;
    status: 'idle' | 'downloading' | 'completed' | 'error';
    message?: string;
  }> {
    try {
      const res = await authFetch(`${API_BASE}/software/progress`);
      if (res.ok) return await res.json();
    } catch {}
    return {
      software: 'paper',
      gameVersion: '1.20.4',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      speedMb: 0,
      status: 'idle',
    };
  },

  // --- SYSTEM RESOURCES & ADAPTIVE RAM ---
  async getSystemResources(): Promise<{
    totalSystemMb: number;
    freeSystemMb: number;
    recommendedMb: number;
    minMb: number;
    maxMb: number;
    recommendedFlag: string;
    availableCpuCores: number;
  }> {
    try {
      const res = await authFetch(`${API_BASE}/system/resources`);
      if (res.ok) return await res.json();
    } catch {}
    return {
      totalSystemMb: 16384,
      freeSystemMb: 8192,
      recommendedMb: 4096,
      minMb: 1024,
      maxMb: 12288,
      recommendedFlag: '4G',
      availableCpuCores: 8,
    };
  },

  // --- SERVER SCANNER & IMPORT ---
  async scanServerDirectory(targetDir: string): Promise<{ success: boolean; server?: any; message?: string }> {
    try {
      const res = await authFetch(`${API_BASE}/servers/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetDir }),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        return { success: false, message: errorData.message || `Ошибка сервера (HTTP ${res.status})` };
      }
      return await res.json();
    } catch (err: any) {
      const isNetwork = err?.name === 'TypeError' || err?.message?.includes('Failed to fetch');
      const friendlyMessage = isNetwork
        ? 'Служба бэкенда CraftSphere еще запускается на порту 3001. Подождите 2-3 секунды и повторите.'
        : (err?.message || 'Ошибка подключения к серверу');
      return { success: false, message: friendlyMessage };
    }
  },

  async scanServerFolder(folderPath: string): Promise<{ success: boolean; server?: any; message?: string }> {
    return this.scanServerDirectory(folderPath);
  },

  async importServerDirectory(targetDir: string, name?: string, description?: string): Promise<{ success: boolean; server?: any; message?: string }> {
    try {
      const res = await authFetch(`${API_BASE}/servers/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetDir, name, description }),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        return { success: false, message: errorData.message || `Ошибка сервера (HTTP ${res.status})` };
      }
      return await res.json();
    } catch (err: any) {
      const isNetwork = err?.name === 'TypeError' || err?.message?.includes('Failed to fetch');
      const friendlyMessage = isNetwork
        ? 'Служба бэкенда CraftSphere еще запускается на порту 3001. Подождите 2-3 секунды и повторите.'
        : (err?.message || 'Ошибка подключения к серверу');
      return { success: false, message: friendlyMessage };
    }
  },

  async importServerFolder(folderPath: string, name?: string, description?: string): Promise<{ success: boolean; server?: any; message?: string }> {
    return this.importServerDirectory(folderPath, name, description);
  },

  async getServers(): Promise<any[]> {
    try {
      const res = await authFetch(`${API_BASE}/servers`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  },

  async createServer(name: string, software: string, version: string): Promise<{ success: boolean; server?: any; message?: string }> {
    try {
      const res = await authFetch(`${API_BASE}/servers/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, software, version }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, message: data.message || `Ошибка создания (HTTP ${res.status})` };
      }
      return data;
    } catch (err: any) {
      return { success: false, message: err?.message || 'Ошибка подключения к серверу' };
    }
  },

  async deleteServer(id: string): Promise<{ success: boolean; servers?: any[]; message?: string }> {
    try {
      const res = await authFetch(`${API_BASE}/servers/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, message: data.message || `Ошибка удаления (HTTP ${res.status})` };
      }
      return data;
    } catch (err: any) {
      return { success: false, message: err?.message || 'Ошибка подключения к серверу' };
    }
  },

  async switchServer(id: string): Promise<{ success: boolean; currentServerId?: string; server?: any; message?: string }> {
    try {
      const res = await authFetch(`${API_BASE}/servers/switch/${encodeURIComponent(id)}`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, message: data.message || `Ошибка переключения (HTTP ${res.status})` };
      }
      return data;
    } catch (err: any) {
      return { success: false, message: err?.message || 'Ошибка подключения к серверу' };
    }
  },

  // --- MULTIPLAYER ROOMS & JOIN ---
  async joinRoomByCode(
    roomCode: string,
    relayUrl?: string,
    extra?: { proto?: string; addr?: string; net?: string }
  ): Promise<{
    success: boolean;
    hostFound: boolean;
    roomCode: string;
    proto?: string;
    net?: string;
    serverAddress?: string;
    gameVersion?: string;
    motd?: string;
    software?: string;
    modsManifest?: RoomModsManifestDto;
    message?: string;
  }> {
    const cleanCode = roomCode.trim().toUpperCase();

    if (extra?.addr) {
      return {
        success: true,
        hostFound: true,
        roomCode: cleanCode,
        proto: extra.proto || 'playit',
        net: extra.net,
        serverAddress: extra.addr,
        message: 'Подключение по прямой ссылке приглашения.',
      };
    }

    // 1. Запрос к внешнему релею — БЕЗ X-CraftSphere-Token!
    if (relayUrl && relayUrl.trim()) {
      const base = relayUrl.trim().replace(/\/+$/, '');
      const delays = [0, 1200, 2800];
      for (let attempt = 0; attempt < delays.length; attempt++) {
        if (delays[attempt] > 0) {
          const jitter = Math.floor(Math.random() * 400);
          await new Promise((r) => setTimeout(r, delays[attempt] + jitter));
        }
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 9000);
          const res = await fetch(`${base}/api/rooms/${encodeURIComponent(cleanCode)}`, {
            signal: controller.signal,
          });
          clearTimeout(timer);

          if (res.ok) {
            const data = await res.json();
            const manifest: RoomModsManifestDto | undefined =
              data?.modsManifest && typeof data.modsManifest === 'object'
                ? {
                    hasClientMods: Boolean(data.modsManifest.hasClientMods),
                    modsCount: Number(data.modsManifest.modsCount || (Array.isArray(data.modsManifest.mods) ? data.modsManifest.mods.length : 0)),
                    mods: Array.isArray(data.modsManifest.mods) ? data.modsManifest.mods : [],
                  }
                : undefined;
            return {
              success: true,
              hostFound: true,
              roomCode: cleanCode,
              serverAddress: data.serverAddress || data.publicAddress,
              gameVersion: data.gameVersion || data.version || '1.20.4',
              motd: data.motd || 'CraftSphere Server',
              software: data.software || 'purpur',
              modsManifest: manifest,
            };
          }
          if (res.status === 404) {
            break;
          }
        } catch (e) {
          console.warn(`[Relay] Попытка ${attempt + 1} подключения к релею:`, e);
        }
      }
    }

    // 2. Локальный бэкенд туннелей (с auth token)
    try {
      const res = await authFetch(`${API_BASE}/tunnel/room/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomCode: cleanCode, relayUrl }),
      });
      if (res.ok) {
        const localData = await res.json();
        if (localData?.success && localData?.serverAddress) {
          return localData;
        }
      }
    } catch {}

    return {
      success: false,
      hostFound: false,
      roomCode: cleanCode,
      message: 'Комната не найдена, истекла или сервер хоста сейчас выключен.',
    };
  },

  // --- AUTOSTART MANAGEMENT ---
  async getAutostartConfig(): Promise<{ enabled: boolean; isTaskRegistered: boolean; serverIds: string[] }> {
    try {
      const res = await authFetch(`${API_BASE}/autostart`);
      if (res.ok) return await res.json();
    } catch {}
    return { enabled: false, isTaskRegistered: false, serverIds: [] };
  },

  async saveAutostartConfig(enabled: boolean, serverIds: string[]): Promise<{ success: boolean; message: string; enabled: boolean }> {
    try {
      const res = await authFetch(`${API_BASE}/autostart`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, serverIds }),
      });
      if (res.ok) return await res.json();
    } catch {}
    return { success: false, message: 'Ошибка связи с бэкендом', enabled };
  },
};
