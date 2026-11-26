import fs from 'node:fs';
import path from 'node:path';

export interface ApiResponse<T = any> {
  status: number;
  ok: boolean;
  data: T;
  headers?: Record<string, string>;
}

export interface ModSearchQuery {
  q?: string;
  query?: string;
  type?: 'all' | 'mod' | 'plugin';
  source?: string;
  category?: string;
  gameVersion?: string;
  loader?: string;
  sort?: 'popular' | 'downloads' | 'rating' | 'newest';
  limit?: number;
  offset?: number;
}

export interface InstallModV2Payload {
  id?: string;
  projectId?: string;
  type?: 'mod' | 'plugin';
  source?: string;
  customName?: string;
  downloadUrl?: string;
  gameVersion?: string;
  loader?: string;
  installDependencies?: boolean;
}

export interface CreateServerPayload {
  name: string;
  software: string;
  version: string;
  port?: number;
  maxMemoryMb?: number;
  folderPath?: string;
  serverDir?: string;
}

export interface WsClientSession {
  socket: WebSocket;
  getMessages: () => any[];
  waitForMessage: (
    predicate: (msg: any) => boolean,
    timeoutMs?: number
  ) => Promise<any>;
  sendJson: (payload: Record<string, any>) => void;
  sendCommand: (command: string) => void;
  close: () => Promise<void>;
}

/**
 * Opaque-box REST + WebSocket клиент для взаимодействия с Fastify бэкендом CraftSphere.
 */
export class TestClient {
  private baseUrl: string;

  constructor(baseUrl: string = process.env.BACKEND_URL || 'http://127.0.0.1:3001') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public getWsUrl(): string {
    if (this.baseUrl.startsWith('https://')) {
      return `wss://${this.baseUrl.slice('https://'.length)}/ws`;
    }
    if (this.baseUrl.startsWith('http://')) {
      return `ws://${this.baseUrl.slice('http://'.length)}/ws`;
    }
    return `ws://${this.baseUrl}/ws`;
  }

  /**
   * Проверка доступности Fastify сервера
   */
  public async isServerAvailable(): Promise<boolean> {
    try {
      const health = await this.request('GET', '/api/health');
      if (health.status === 200) return true;
      const res = await this.request('GET', '/api/server/state');
      return res.status >= 200 && res.status < 500;
    } catch {
      return false;
    }
  }

  /**
   * Базовый метод отправки HTTP-запроса через нативный fetch
   */
  public async request<T = any>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
    endpoint: string,
    body?: any,
    headers: Record<string, string> = {}
  ): Promise<ApiResponse<T>> {
    const url = `${this.baseUrl}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;
    const reqHeaders: Record<string, string> = {
      Accept: 'application/json',
      ...headers,
    };

    let reqBody: string | undefined;
    if (body !== undefined) {
      reqHeaders['Content-Type'] = 'application/json';
      reqBody = typeof body === 'string' ? body : JSON.stringify(body);
    }

    try {
      const res = await fetch(url, {
        method,
        headers: reqHeaders,
        body: reqBody,
      });

      const resHeaders: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        resHeaders[key.toLowerCase()] = value;
      });

      let data: any;
      const text = await res.text();
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }

      return {
        status: res.status,
        ok: res.ok,
        data,
        headers: resHeaders,
      };
    } catch (err: any) {
      return {
        status: 0,
        ok: false,
        data: { error: err?.message || 'Connection error' } as any,
      };
    }
  }

  public async requestText(
    method: 'GET' | 'POST',
    endpoint: string,
    headers: Record<string, string> = {}
  ): Promise<ApiResponse<string>> {
    const url = `${this.baseUrl}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;
    try {
      const res = await fetch(url, { method, headers });
      const resHeaders: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        resHeaders[key.toLowerCase()] = value;
      });
      const text = await res.text();
      return {
        status: res.status,
        ok: res.ok,
        data: text,
        headers: resHeaders,
      };
    } catch (err: any) {
      return {
        status: 0,
        ok: false,
        data: err?.message || 'Connection error',
      };
    }
  }

  // --- Health & Settings (F8, F10, F12, F13) ---

  public async getHealth(): Promise<ApiResponse> {
    return this.request('GET', '/api/health');
  }

  public async getSettings(): Promise<ApiResponse> {
    return this.request('GET', '/api/settings');
  }

  public async updateSettings(settings: Record<string, any>): Promise<ApiResponse> {
    return this.request('POST', '/api/settings', settings);
  }

  // --- Эндпоинты управления серверами, профилями и сканирования (F6, F7, F14) ---

  public async scanFolder(targetDir: string): Promise<ApiResponse> {
    let res = await this.request('POST', '/api/servers/scan', { targetDir });
    if (res.status === 404) {
      res = await this.request('POST', '/api/server/scan-folder', { targetDir });
    }
    return res;
  }

  public async importFolder(targetDir: string, name?: string): Promise<ApiResponse> {
    let res = await this.request('POST', '/api/servers/import', { targetDir, name });
    if (res.status === 404) {
      res = await this.request('POST', '/api/server/import', { targetDir, name });
    }
    return res;
  }

  private static serversSnapshot: {
    filePath: string;
    existed: boolean;
    content: string | null;
  } | null = null;

  public static snapshotServersConfig(filePath?: string): void {
    const serversFile = path.resolve(filePath || path.join(process.cwd(), 'servers.json'));
    const existed = fs.existsSync(serversFile);
    TestClient.serversSnapshot = {
      filePath: serversFile,
      existed,
      content: existed ? fs.readFileSync(serversFile, 'utf8') : null,
    };
  }

  public static restoreServersConfig(filePath?: string): void {
    const snap = TestClient.serversSnapshot;
    if (!snap) return;

    const targetFile = filePath ? path.resolve(filePath) : snap.filePath;
    if (path.resolve(targetFile) !== path.resolve(snap.filePath)) return;

    const existsNow = fs.existsSync(targetFile);
    if (snap.existed && snap.content !== null) {
      const currentContent = existsNow ? fs.readFileSync(targetFile, 'utf8') : null;
      if (currentContent !== snap.content) {
        fs.writeFileSync(targetFile, snap.content, 'utf8');
      }
    } else if (!snap.existed && existsNow) {
      try {
        fs.unlinkSync(targetFile);
      } catch {
        // Ignore
      }
    }
  }

  public async getServers(): Promise<ApiResponse> {
    return this.request('GET', '/api/servers');
  }

  public async createServer(payload: CreateServerPayload): Promise<ApiResponse> {
    return this.request('POST', '/api/servers', payload);
  }

  public async deleteServer(serverId: string): Promise<ApiResponse> {
    return this.request('DELETE', `/api/servers/${encodeURIComponent(serverId)}`);
  }

  public async switchServer(serverId: string): Promise<ApiResponse> {
    return this.request('POST', `/api/servers/switch/${encodeURIComponent(serverId)}`);
  }

  public async setServerMemory(
    memory: number | { maxMemoryMb?: number; memoryMb?: number; minMemoryMb?: number }
  ): Promise<ApiResponse> {
    const payload =
      typeof memory === 'number'
        ? { maxMemoryMb: memory, memoryMb: memory }
        : memory;
    return this.request('POST', '/api/server/memory', payload);
  }

  public async getCores(software?: string): Promise<ApiResponse> {
    const q = software ? `?software=${encodeURIComponent(software)}` : '';
    return this.request('GET', `/api/cores${q}`);
  }

  public async downloadCore(
    software: string,
    version: string,
    build?: string
  ): Promise<ApiResponse> {
    return this.request('POST', '/api/server/software', { software, version, build });
  }

  public async getCoreProgress(): Promise<ApiResponse> {
    return this.request('GET', '/api/software/progress');
  }

  public async startServer(): Promise<ApiResponse> {
    return this.request('POST', '/api/server/start');
  }

  public async stopServer(): Promise<ApiResponse> {
    return this.request('POST', '/api/server/stop');
  }

  public async restartServer(): Promise<ApiResponse> {
    return this.request('POST', '/api/server/restart');
  }

  public async killServer(): Promise<ApiResponse> {
    return this.request('POST', '/api/server/kill');
  }

  public async sendCommand(command: string): Promise<ApiResponse> {
    return this.request('POST', '/api/server/command', { command });
  }

  public async setOnlineMode(enabled: boolean): Promise<ApiResponse> {
    return this.request('POST', '/api/server/online-mode', { enabled });
  }

  public async getServerProperties(): Promise<ApiResponse> {
    return this.request('GET', '/api/server/properties');
  }

  public async updateServerProperties(properties: Record<string, any>): Promise<ApiResponse> {
    return this.request('POST', '/api/server/properties', properties);
  }

  public async getPlayers(): Promise<ApiResponse> {
    return this.request('GET', '/api/players');
  }

  public async getState(): Promise<ApiResponse> {
    return this.request('GET', '/api/server/state');
  }

  public async getFiles(subPath: string = ''): Promise<ApiResponse> {
    const q = subPath ? `?path=${encodeURIComponent(subPath)}` : '';
    return this.request('GET', `/api/files${q}`);
  }

  // --- Эндпоинты модов и плагинов (F8) ---

  public async installMod(
    id: string,
    type: 'mod' | 'plugin' = 'mod',
    source: 'modrinth' | 'spigot' | 'hangar' | 'curseforge' = 'modrinth'
  ): Promise<ApiResponse> {
    return this.request(
      'POST',
      `/api/mods/install/${encodeURIComponent(id)}?type=${type}&source=${source}`
    );
  }

  public async installModV2(payload: InstallModV2Payload): Promise<ApiResponse> {
    return this.request('POST', '/api/mods/install', payload);
  }

  public async uninstallMod(id: string, type: 'mod' | 'plugin' = 'mod'): Promise<ApiResponse> {
    return this.request('DELETE', `/api/mods/uninstall/${encodeURIComponent(id)}?type=${type}`);
  }

  public async uninstallModV2(id: string, type: 'mod' | 'plugin' = 'mod'): Promise<ApiResponse> {
    const postRes = await this.request(
      'POST',
      `/api/mods/uninstall/${encodeURIComponent(id)}`,
      { type }
    );
    if (postRes.status === 404) {
      return this.uninstallMod(id, type);
    }
    return postRes;
  }

  public async searchMods(
    queryOrParams: string | ModSearchQuery,
    source?: string
  ): Promise<ApiResponse> {
    const params = new URLSearchParams();
    if (typeof queryOrParams === 'string') {
      params.set('q', queryOrParams);
      params.set('query', queryOrParams);
      if (source) params.set('source', source);
    } else {
      const term = queryOrParams.q ?? queryOrParams.query;
      if (term !== undefined) {
        params.set('q', term);
        params.set('query', term);
      }
      if (queryOrParams.type) params.set('type', queryOrParams.type);
      if (queryOrParams.source) params.set('source', queryOrParams.source);
      if (queryOrParams.category) params.set('category', queryOrParams.category);
      if (queryOrParams.gameVersion) params.set('gameVersion', queryOrParams.gameVersion);
      if (queryOrParams.loader) params.set('loader', queryOrParams.loader);
      if (queryOrParams.sort) params.set('sort', queryOrParams.sort);
      if (queryOrParams.limit !== undefined) params.set('limit', String(queryOrParams.limit));
      if (queryOrParams.offset !== undefined) params.set('offset', String(queryOrParams.offset));
    }
    return this.request('GET', `/api/mods/search?${params.toString()}`);
  }

  public async getModDetails(id: string): Promise<ApiResponse> {
    return this.request('GET', `/api/mods/${encodeURIComponent(id)}`);
  }

  public async getInstalledMods(): Promise<ApiResponse> {
    return this.request('GET', '/api/mods/installed');
  }

  // --- Сетевые туннели и инвайты (F2, F3, F4) ---

  public async getTunnelStatus(): Promise<ApiResponse> {
    return this.request('GET', '/api/tunnel/status');
  }

  public async setTunnelConfig(config: Record<string, any>): Promise<ApiResponse> {
    return this.request('POST', '/api/tunnel/config', config);
  }

  public async resetPlayit(): Promise<ApiResponse> {
    return this.request('POST', '/api/tunnel/playit/reset');
  }

  public async getZeroTierStatus(): Promise<ApiResponse> {
    return this.request('GET', '/api/tunnel/zerotier/status');
  }

  public async joinZeroTier(networkId: string): Promise<ApiResponse> {
    return this.request('POST', '/api/tunnel/zerotier/join', { networkId });
  }

  public async leaveZeroTier(networkId: string): Promise<ApiResponse> {
    return this.request('POST', '/api/tunnel/zerotier/leave', { networkId });
  }

  public async joinRoom(payload: Record<string, any>): Promise<ApiResponse> {
    return this.request('POST', '/api/tunnel/room/join', payload);
  }

  private buildQueryString(query?: Record<string, string | undefined>): string {
    if (!query) return '';
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) params.set(k, v);
    }
    const str = params.toString();
    return str ? `?${str}` : '';
  }

  public async getJoinPage(
    code: string,
    query?: Record<string, string | undefined>
  ): Promise<ApiResponse<string>> {
    return this.requestText(
      'GET',
      `/join/${encodeURIComponent(code)}${this.buildQueryString(query)}`
    );
  }

  public async getJoinInfo(
    code: string,
    query?: Record<string, string | undefined>
  ): Promise<ApiResponse> {
    return this.request(
      'GET',
      `/api/join/${encodeURIComponent(code)}/info${this.buildQueryString(query)}`
    );
  }

  public async getOgBanner(
    code: string,
    query?: Record<string, string | undefined>
  ): Promise<ApiResponse<string>> {
    return this.requestText(
      'GET',
      `/api/og/${encodeURIComponent(code)}${this.buildQueryString(query)}`
    );
  }

  // --- Миры и резервные копии (F14) ---

  public async getWorlds(): Promise<ApiResponse> {
    return this.request('GET', '/api/worlds');
  }

  public async getBackups(): Promise<ApiResponse> {
    return this.request('GET', '/api/backups');
  }

  public async createBackup(payload: { comment?: string; worldName?: string } = {}): Promise<ApiResponse> {
    return this.request('POST', '/api/backups', payload);
  }

  public async restoreBackup(id: string): Promise<ApiResponse> {
    return this.request('POST', `/api/backups/${encodeURIComponent(id)}/restore`);
  }

  public async deleteBackup(id: string): Promise<ApiResponse> {
    return this.request('DELETE', `/api/backups/${encodeURIComponent(id)}`);
  }

  // --- WebSocket (/ws) клиент (F8, F14) ---

  public async connectWs(timeoutMs: number = 5000): Promise<WsClientSession> {
    const wsUrl = this.getWsUrl();
    const socket = new WebSocket(wsUrl);
    const messages: any[] = [];
    const waiters: Array<{
      predicate: (msg: any) => boolean;
      resolve: (msg: any) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }> = [];

    socket.addEventListener('message', (event) => {
      const raw = String(event.data);
      let parsed: any = raw;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // Keep raw string
      }
      messages.push(parsed);

      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        try {
          if (w.predicate(parsed)) {
            clearTimeout(w.timer);
            waiters.splice(i, 1);
            w.resolve(parsed);
          }
        } catch {
          // Ignore predicate errors
        }
      }
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`TestClient.connectWs(${wsUrl}) timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref();

      socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error(`TestClient.connectWs(${wsUrl}) connection failed`));
      });
    });

    return {
      socket,
      getMessages: () => [...messages],
      waitForMessage: (predicate, waitMs = timeoutMs) => {
        const existing = messages.find((m) => {
          try {
            return predicate(m);
          } catch {
            return false;
          }
        });
        if (existing !== undefined) {
          return Promise.resolve(existing);
        }
        return new Promise<any>((resolve, reject) => {
          const timer = setTimeout(() => {
            const idx = waiters.findIndex((w) => w.timer === timer);
            if (idx !== -1) waiters.splice(idx, 1);
            reject(new Error(`waitForMessage timed out after ${waitMs}ms`));
          }, waitMs);
          timer.unref();
          waiters.push({ predicate, resolve, reject, timer });
        });
      },
      sendJson: (payload) => {
        socket.send(JSON.stringify(payload));
      },
      sendCommand: (command) => {
        socket.send(JSON.stringify({ type: 'command', command }));
      },
      close: async () => {
        for (const w of waiters.splice(0, waiters.length)) {
          clearTimeout(w.timer);
          w.reject(new Error('WebSocket session closed'));
        }
        if (socket.readyState === WebSocket.CLOSED) return;
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 1000);
          t.unref();
          socket.addEventListener('close', () => {
            clearTimeout(t);
            resolve();
          });
          socket.close();
        });
      },
    };
  }
}
