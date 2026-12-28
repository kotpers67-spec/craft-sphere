import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  TunnelStatus,
  TunnelType,
  LegacyTunnelType,
  PlayitState,
  PeerInfo,
  P2PProtocol,
  P2PRoomSession,
  ZeroTierNetworkStatus,
  ZeroTierTunnelState,
} from '@craft-sphere/shared';
import {
  getPreferredLocalIpv4,
  detectVpnAdapters,
  mapUpnpPort,
  unmapUpnpPort,
  type UpnpMapResult,
  type DetectedVpnAdapter,
} from './upnp-client.js';

const execFileAsync = promisify(execFile);

const ANSI_ESCAPE_REGEX = /\x1b\[[0-9;]*[A-Za-z]/g;
const PLAYIT_CLAIM_URL_REGEX = /https:\/\/playit\.gg\/claim\/[a-zA-Z0-9_-]+/i;
const PLAYIT_ADDRESS_REGEX =
  /([a-zA-Z0-9.-]+\.playit\.gg:\d+)|([a-zA-Z0-9.-]+\.joinmc\.link(?::\d+)?)/i;
const PLAYIT_ARROW_ADDRESS_REGEX = /=>\s*([a-zA-Z0-9.-]+:\d+)/i;
const PLAYIT_ERROR_REGEX =
  /secret.*(?:invalid|corrupt|expired|missing)|claim.*(?:expired|failed|error)|tunnel error:\s*(.+)|failed to create underlying connection|authentication failed|unauthorized/i;

export interface TunnelManagerOptions {
  playitExecutablePath?: string | null;
  playitSpawnArgs?: string[];
  upnpMapper?: (port: number) => Promise<UpnpMapResult>;
  upnpUnmapper?: (port: number, gw?: { controlUrl: string; serviceType: string } | null) => Promise<{ success: boolean; error?: string }>;
  lanIpProvider?: () => string | null;
}

export class TunnelManager {
  private static readonly ZT_NETWORK_ID_REGEX = /^[0-9a-fA-F]{16}$/;
  private status: TunnelStatus;
  private playitProcess: ChildProcess | null = null;
  private playitStdoutBuffer = '';
  private playitStderrBuffer = '';
  private serverPort: number;
  private roomCode: string;
  private peers: PeerInfo[] = [];
  private currentZeroTierNetworkId: string | null = null;
  private cachedZeroTierToken: string | null = null;
  private activeUpnpGateway: { controlUrl: string; serviceType: string } | null = null;
  private activeUpnpMappedPort: number | null = null;
  private selectedVpnIp: string | null = null;
  private startGeneration = 0;
  private readonly playitExecutableOverride?: string | null;
  private readonly playitSpawnArgs: string[];
  private readonly upnpMapper: (port: number) => Promise<UpnpMapResult>;
  private readonly upnpUnmapper: (port: number, gw?: { controlUrl: string; serviceType: string } | null) => Promise<{ success: boolean; error?: string }>;
  private readonly lanIpProvider: () => string | null;

  constructor(defaultPort: number = 25565, options: TunnelManagerOptions = {}) {
    this.serverPort = defaultPort;
    this.roomCode = this.generateRoomCode();
    this.playitExecutableOverride = options.playitExecutablePath;
    this.playitSpawnArgs = options.playitSpawnArgs ?? ['--stdout'];
    this.upnpMapper = options.upnpMapper ?? ((port) => mapUpnpPort(port));
    this.upnpUnmapper = options.upnpUnmapper ?? ((port, gw) => unmapUpnpPort(port, gw));
    this.lanIpProvider = options.lanIpProvider ?? (() => getPreferredLocalIpv4());

    this.peers = [
      {
        id: 'host',
        nickname: 'Вы (Хост)',
        connectedAt: new Date().toISOString(),
        pingMs: 0,
        isHost: true,
      },
    ];

    const initialInvite = this.buildInviteLink('lan', '');
    this.status = {
      enabled: false,
      type: 'lan',
      isOnline: false,
      address: '',
      roomCode: this.roomCode,
      peers: [...this.peers],
      inviteLink: initialInvite,
      publicAddress: `127.0.0.1:${defaultPort}`,
      port: defaultPort,
      shareUrl: initialInvite,
      p2pRoom: this.buildRoomSession('lan', ''),
    };
  }

  /**
   * Generates a 6-char unambiguous room code [2-9A-HJ-KM-NP-Z]{6}.
   */
  public generateRoomCode(): string {
    const chars = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(crypto.randomInt(chars.length));
    }
    return code;
  }

  /**
   * Validates room code (accepts both canonical 6-char codes and legacy MINE-XXXX format).
   */
  public validateRoomCode(code: string): boolean {
    if (!code || typeof code !== 'string') return false;
    const clean = code.trim().toUpperCase();
    return /^[A-Z0-9]{6}$/.test(clean) || /^[A-Z0-9]{3,6}-[A-Z0-9]{3,6}$/.test(clean);
  }

  /**
   * Validates 16-hex ZeroTier Network ID.
   */
  public validateNetworkId(id: string): boolean {
    if (!id || typeof id !== 'string') return false;
    return TunnelManager.ZT_NETWORK_ID_REGEX.test(id.trim());
  }

  public regenerateRoomCode(): string {
    this.roomCode = this.generateRoomCode();
    this.syncDerivedFields();
    return this.roomCode;
  }

  public getRoomCode(): string {
    return this.roomCode;
  }

  public setRoomCode(code: string): boolean {
    if (!this.validateRoomCode(code)) return false;
    this.roomCode = code.toUpperCase().trim();
    this.syncDerivedFields();
    return true;
  }

  public setPort(port: number): void {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    if (this.serverPort === port) return;
    const oldPort = this.serverPort;
    this.serverPort = port;
    if (this.status.address && this.status.type !== 'playit') {
      const colonIdx = this.status.address.lastIndexOf(':');
      if (colonIdx !== -1 && this.status.address.slice(colonIdx + 1) === String(oldPort)) {
        this.status.address = `${this.status.address.slice(0, colonIdx)}:${port}`;
      }
    }
    this.syncDerivedFields();
  }

  public getStatus(): TunnelStatus {
    this.syncDerivedFields();
    return {
      ...this.status,
      peers: [...(this.status.peers || this.peers)],
      p2pRoom: this.buildRoomSession(this.normalizeType(this.status.type) || 'lan', this.status.address || ''),
    };
  }

  public normalizeType(rawType?: string): TunnelType | null {
    if (!rawType) return null;
    const lower = rawType.trim().toLowerCase();
    if (lower === 'local' || lower === 'lan') return 'lan';
    if (lower === 'playit' || lower === 'zerotier' || lower === 'upnp' || lower === 'vpn') {
      return lower;
    }
    return null;
  }

  public getVpnAdapters(): DetectedVpnAdapter[] {
    return detectVpnAdapters();
  }

  public buildInviteLink(type: TunnelType, address: string): string {
    const params = new URLSearchParams();
    params.set('code', this.roomCode);
    params.set('proto', type);
    if (address && address.trim()) {
      params.set('addr', address.trim());
    }
    if (type === 'zerotier' && this.currentZeroTierNetworkId) {
      params.set('net', this.currentZeroTierNetworkId);
    }
    return `craft-sphere://join?${params.toString()}`;
  }

  private syncDerivedFields(): void {
    const effectiveType = this.normalizeType(this.status.type) || 'lan';
    const address = (this.status.address || '').trim();
    const inviteLink = this.buildInviteLink(effectiveType, address);

    this.status.roomCode = this.roomCode;
    this.status.peers = [...this.peers];
    this.status.inviteLink = inviteLink;
    this.status.port = this.serverPort;
    this.status.publicAddress = address || `127.0.0.1:${this.serverPort}`;
    this.status.shareUrl = inviteLink;
    this.status.p2pRoom = this.buildRoomSession(effectiveType, address);
  }

  private buildRoomSession(type: TunnelType, address: string): P2PRoomSession {
    const protocolMap: Record<TunnelType, P2PProtocol> = {
      lan: 'lan',
      playit: 'playit',
      upnp: 'upnp',
      zerotier: 'zerotier',
      vpn: 'lan',
    };

    const virtualIp = address ? address.split(':')[0] : '';
    return {
      roomCode: this.roomCode,
      shareUrl: this.buildInviteLink(type, address),
      protocol: protocolMap[type],
      peers: [...this.peers],
      isActive: Boolean(this.status?.enabled && this.status?.isOnline),
      virtualIp,
      serverPort: this.serverPort,
    };
  }

  // ==================== ZEROTIER ONE L2 INTEGRATION ====================

  private getZeroTierToken(): string | null {
    if (this.cachedZeroTierToken) return this.cachedZeroTierToken;

    const candidates = [
      process.env.ProgramData ? path.join(process.env.ProgramData, 'ZeroTier', 'One', 'authtoken.secret') : null,
      'C:\\ProgramData\\ZeroTier\\One\\authtoken.secret',
      '/var/lib/zerotier-one/authtoken.secret',
      '/Library/Application Support/ZeroTier/One/authtoken.secret',
    ].filter(Boolean) as string[];

    for (const p of candidates) {
      try {
        if (fs.existsSync(p)) {
          const secret = fs.readFileSync(p, 'utf8').trim();
          if (secret.length > 0) {
            this.cachedZeroTierToken = secret;
            return this.cachedZeroTierToken;
          }
        }
      } catch {
        // Ignore unreadable system path
      }
    }
    return null;
  }

  private async callZeroTierApi<T = any>(
    endpoint: string,
    method: 'GET' | 'POST' | 'DELETE' = 'GET',
    body?: unknown,
    allowAuthRetry = true
  ): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
    const token = this.getZeroTierToken();
    if (!token) {
      return {
        ok: false,
        status: 503,
        error: 'ZeroTier One не установлен или отсутствует authtoken.secret',
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);

    try {
      const res = await fetch(`http://127.0.0.1:9993${endpoint}`, {
        method,
        headers: {
          'X-ZT1-Auth': token,
          'Content-Type': 'application/json',
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      if ((res.status === 401 || res.status === 403) && allowAuthRetry) {
        this.cachedZeroTierToken = null;
        clearTimeout(timeout);
        return this.callZeroTierApi<T>(endpoint, method, body, false);
      }

      if (!res.ok) {
        return { ok: false, status: res.status, error: `ZeroTier API HTTP error ${res.status}` };
      }

      const rawText = await res.text();
      if (!rawText || !rawText.trim()) {
        return { ok: true, status: res.status, data: undefined };
      }

      try {
        const data = JSON.parse(rawText) as T;
        return { ok: true, status: res.status, data };
      } catch {
        return { ok: false, status: res.status, error: 'Некорректный JSON-ответ от ZeroTier API' };
      }
    } catch (err: any) {
      return { ok: false, status: 503, error: err?.message || 'Служба ZeroTier One недоступна' };
    } finally {
      clearTimeout(timeout);
    }
  }

  public async getZeroTierStatus(): Promise<ZeroTierTunnelState> {
    try {
      const statusRes = await this.callZeroTierApi<{ address: string; version: string; online: boolean }>('/status');
      if (statusRes.ok && statusRes.data) {
        const netRes = await this.callZeroTierApi<any[]>('/network');
        const networks: ZeroTierNetworkStatus[] = (netRes.ok && Array.isArray(netRes.data) ? netRes.data : []).map(
          (raw) => {
            const addrs: string[] = raw.assignedAddresses || [];
            const ztIp = addrs.find((a) => !a.includes(':')) || addrs[0] || null;
            return {
              id: raw.id,
              name: raw.name || '',
              status: raw.status || 'OK',
              type: raw.type || 'PRIVATE',
              mac: raw.mac || '',
              assignedAddresses: addrs,
              virtualIp: ztIp ? ztIp.split('/')[0] : null,
              bridge: Boolean(raw.bridge),
              broadcastEnabled: true,
              portDeviceName: raw.portDeviceName || 'zt0',
            };
          }
        );

        return {
          serviceRunning: true,
          nodeId: statusRes.data.address || null,
          version: statusRes.data.version || null,
          activeNetworks: networks,
        };
      }
    } catch {}

    return {
      serviceRunning: false,
      nodeId: null,
      version: null,
      activeNetworks: [],
    };
  }

  public async joinZeroTierNetwork(networkId: string): Promise<ZeroTierNetworkStatus> {
    const cleanId = networkId.trim().toLowerCase();
    if (!this.validateNetworkId(cleanId)) {
      throw new Error(`Недопустимый формат Network ID: "${networkId}". Ожидается 16 hex-символов.`);
    }

    const apiRes = await this.callZeroTierApi<any>(`/network/${cleanId}`, 'POST', {
      allowManaged: true,
      allowGlobal: false,
      allowDefault: false,
    });

    if (!apiRes.ok || !apiRes.data) {
      throw new Error(apiRes.error || 'Не удалось подключиться к сети ZeroTier: служба недоступна');
    }

    this.currentZeroTierNetworkId = cleanId;
    const addrs: string[] = apiRes.data.assignedAddresses || [];
    const ztIp = addrs.find((a) => !a.includes(':')) || addrs[0] || null;
    return {
      id: apiRes.data.id || cleanId,
      name: apiRes.data.name || `ZeroTier-${cleanId.substring(0, 6)}`,
      status: apiRes.data.status || 'REQUESTING_CONFIGURATION',
      type: apiRes.data.type || 'PRIVATE',
      mac: apiRes.data.mac || '',
      assignedAddresses: addrs,
      virtualIp: ztIp ? ztIp.split('/')[0] : null,
      bridge: Boolean(apiRes.data.bridge),
      broadcastEnabled: true,
      portDeviceName: apiRes.data.portDeviceName || 'zt0',
    };
  }

  public async leaveZeroTierNetwork(networkId: string): Promise<{ success: boolean; networkId: string; error?: string }> {
    const cleanId = networkId.trim().toLowerCase();
    if (!this.validateNetworkId(cleanId)) {
      return { success: false, networkId: cleanId, error: 'Некорректный формат Network ID' };
    }
    const apiRes = await this.callZeroTierApi(`/network/${cleanId}`, 'DELETE');
    if (this.currentZeroTierNetworkId === cleanId) {
      this.currentZeroTierNetworkId = null;
    }
    if (!apiRes.ok) {
      return { success: false, networkId: cleanId, error: apiRes.error };
    }
    return { success: true, networkId: cleanId };
  }

  // ==================== PLAYIT.GG CLAIM & TUNNEL ====================

  public resolvePlayitExecutable(): string | null {
    if (this.playitExecutableOverride !== undefined) {
      return this.playitExecutableOverride && fs.existsSync(this.playitExecutableOverride)
        ? this.playitExecutableOverride
        : null;
    }

    const candidates: string[] = [];
    if (process.env.PLAYIT_PATH) {
      candidates.push(process.env.PLAYIT_PATH);
    }
    candidates.push(
      'C:\\Program Files\\playit_gg\\bin\\playit.exe',
      'C:\\Program Files (x86)\\playit_gg\\bin\\playit.exe'
    );
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'playit_gg', 'playit.exe'));
    }
    candidates.push(
      path.resolve(process.cwd(), 'bin', 'playit.exe'),
      path.resolve(process.cwd(), 'assets', 'bin', 'playit.exe'),
      path.resolve(process.cwd(), 'playit.exe')
    );
    const resourcesPath = (process as any).resourcesPath;
    if (typeof resourcesPath === 'string' && resourcesPath.length > 0) {
      candidates.push(path.resolve(resourcesPath, 'bin', 'playit.exe'));
    }

    for (const candidate of candidates) {
      try {
        if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {}
    }

    const exeName = process.platform === 'win32' ? 'playit.exe' : 'playit';
    const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const dir of pathDirs) {
      const fullPath = path.join(dir, exeName);
      try {
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
          return fullPath;
        }
      } catch {}
    }

    return null;
  }

  /**
   * Parses a single line of Playit CLI stdout/stderr output and updates state.
   */
  public processPlayitLine(rawLine: string): void {
    const cleanLine = rawLine.replace(ANSI_ESCAPE_REGEX, '').trim();
    if (!cleanLine) return;

    const claimMatch = cleanLine.match(PLAYIT_CLAIM_URL_REGEX);
    if (claimMatch && claimMatch[0]) {
      this.status.playitState = 'claiming';
      this.status.claimUrl = claimMatch[0];
      this.status.isOnline = false;
      this.status.error = undefined;
      this.syncDerivedFields();
      return;
    }

    const addrMatch =
      cleanLine.match(PLAYIT_ADDRESS_REGEX) ||
      cleanLine.match(PLAYIT_ARROW_ADDRESS_REGEX);
    if (addrMatch) {
      const resolvedAddr = addrMatch[1] || addrMatch[2];
      if (
        resolvedAddr &&
        !resolvedAddr.startsWith('127.0.0.1:') &&
        !resolvedAddr.startsWith('localhost:') &&
        !resolvedAddr.startsWith('0.0.0.0:')
      ) {
        this.status.playitState = 'online';
        this.status.claimUrl = undefined;
        this.status.address = resolvedAddr;
        this.status.isOnline = true;
        this.status.error = undefined;
        this.syncDerivedFields();
        return;
      }
    }

    if (PLAYIT_ERROR_REGEX.test(cleanLine)) {
      this.status.playitState = 'error';
      this.status.isOnline = false;
      this.status.error = cleanLine;
      this.syncDerivedFields();
    }
  }

  private consumePlayitChunk(stream: 'stdout' | 'stderr', chunk: Buffer | string): void {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    if (stream === 'stdout') {
      this.playitStdoutBuffer += text;
      const lines = this.playitStdoutBuffer.split(/\r?\n/);
      this.playitStdoutBuffer = lines.pop() ?? '';
      for (const line of lines) {
        this.processPlayitLine(line);
      }
      if (this.playitStdoutBuffer && (PLAYIT_CLAIM_URL_REGEX.test(this.playitStdoutBuffer) || PLAYIT_ADDRESS_REGEX.test(this.playitStdoutBuffer))) {
        this.processPlayitLine(this.playitStdoutBuffer);
        this.playitStdoutBuffer = '';
      }
    } else {
      this.playitStderrBuffer += text;
      const lines = this.playitStderrBuffer.split(/\r?\n/);
      this.playitStderrBuffer = lines.pop() ?? '';
      for (const line of lines) {
        this.processPlayitLine(line);
      }
      if (this.playitStderrBuffer && (PLAYIT_CLAIM_URL_REGEX.test(this.playitStderrBuffer) || PLAYIT_ADDRESS_REGEX.test(this.playitStderrBuffer))) {
        this.processPlayitLine(this.playitStderrBuffer);
        this.playitStderrBuffer = '';
      }
    }
  }

  private stopPlayitProcess(): void {
    this.playitStdoutBuffer = '';
    this.playitStderrBuffer = '';
    if (this.playitProcess) {
      try {
        this.playitProcess.removeAllListeners();
        this.playitProcess.stdout?.removeAllListeners();
        this.playitProcess.stderr?.removeAllListeners();
        this.playitProcess.kill('SIGTERM');
      } catch {}
      this.playitProcess = null;
    }
  }

  /**
   * Resets Playit agent secret/claim so user can re-claim in browser.
   */
  public async resetPlayitClaim(restartAfterReset: boolean = false): Promise<TunnelStatus> {
    this.stopPlayitProcess();

    const playitExe = this.resolvePlayitExecutable();
    if (playitExe) {
      try {
        await execFileAsync(playitExe, ['reset'], { timeout: 5000 });
      } catch {
        // Fallback: check secret-path or standard playit.toml locations
        const secretCandidates: string[] = [];
        try {
          const { stdout } = await execFileAsync(playitExe, ['secret-path'], { timeout: 3000 });
          const p = stdout.trim();
          if (p) secretCandidates.push(p);
        } catch {}
        if (process.env.ProgramData) {
          secretCandidates.push(path.join(process.env.ProgramData, 'playit_gg', 'playit.toml'));
        }
        if (process.env.LOCALAPPDATA) {
          secretCandidates.push(path.join(process.env.LOCALAPPDATA, 'playit_gg', 'playit.toml'));
        }
        for (const sp of secretCandidates) {
          try {
            if (sp && fs.existsSync(sp)) {
              fs.unlinkSync(sp);
            }
          } catch {}
        }
      }
    }

    this.status.playitState = playitExe ? ('idle' as PlayitState) : 'missing_binary';
    this.status.claimUrl = undefined;
    this.status.isOnline = false;
    this.status.address = '';
    this.status.error = playitExe
      ? undefined
      : 'Клиент playit.exe не найден. Установите Playit.gg или поместите playit.exe в папку bin/.';
    this.syncDerivedFields();

    if (restartAfterReset && playitExe) {
      await this.startTunnel('playit');
    }

    return this.getStatus();
  }

  // ==================== TUNNEL CONFIG & LIFECYCLE ====================

  public async setConfig(config: {
    enabled: boolean;
    type?: TunnelType | LegacyTunnelType | string;
    port?: number;
    roomCode?: string;
    networkId?: string;
    vpnIp?: string;
  }): Promise<TunnelStatus> {
    if (config.port && Number.isInteger(config.port) && config.port > 0 && config.port <= 65535) {
      this.serverPort = config.port;
    }

    if (config.vpnIp !== undefined) {
      const cleanVpnIp = config.vpnIp.trim();
      const octets = cleanVpnIp.split('.');
      const validIpv4 =
        octets.length === 4 &&
        octets.every((o) => /^\d{1,3}$/.test(o) && Number(o) >= 0 && Number(o) <= 255);
      this.selectedVpnIp = validIpv4 ? cleanVpnIp : null;
    }

    if (config.roomCode && this.validateRoomCode(config.roomCode)) {
      this.roomCode = config.roomCode.toUpperCase().trim();
    }

    if (config.networkId !== undefined) {
      const trimmedNet = config.networkId.trim().toLowerCase();
      if (this.validateNetworkId(trimmedNet)) {
        this.currentZeroTierNetworkId = trimmedNet;
      } else if (trimmedNet === '') {
        this.currentZeroTierNetworkId = null;
      }
    }

    const requestedRawType = config.type ?? this.status.type;
    const normalizedType = this.normalizeType(requestedRawType);

    if (!normalizedType) {
      await this.stopTunnel();
      this.status.enabled = false;
      this.status.isOnline = false;
      this.status.address = '';
      this.status.error = `Протокол "${requestedRawType}" больше не поддерживается. Выберите Playit.gg, ZeroTier, UPnP или LAN.`;
      this.syncDerivedFields();
      return this.getStatus();
    }

    this.status.type = normalizedType;

    if (config.enabled) {
      await this.startTunnel(normalizedType);
    } else {
      await this.stopTunnel();
    }

    this.syncDerivedFields();
    return this.getStatus();
  }

  public async startTunnel(rawType: TunnelType | LegacyTunnelType | string): Promise<void> {
    const gen = ++this.startGeneration;
    this.stopPlayitProcess();

    if (this.status.type === 'upnp' && this.activeUpnpGateway) {
      const gw = this.activeUpnpGateway;
      const mappedPort = this.activeUpnpMappedPort ?? this.serverPort;
      this.activeUpnpGateway = null;
      this.activeUpnpMappedPort = null;
      this.upnpUnmapper(mappedPort, gw).catch(() => {});
    }

    const type = this.normalizeType(rawType);
    if (!type) {
      this.status.enabled = false;
      this.status.isOnline = false;
      this.status.address = '';
      this.status.playitState = undefined;
      this.status.claimUrl = undefined;
      this.status.upnpExternalIp = undefined;
      this.status.zerotierNetworkId = undefined;
      this.status.error = `Протокол "${rawType}" удалён. Используйте Playit.gg, ZeroTier, UPnP или LAN.`;
      this.syncDerivedFields();
      return;
    }

    this.status.enabled = true;
    this.status.type = type;
    this.status.error = undefined;
    this.status.playitState = undefined;
    this.status.claimUrl = undefined;
    this.status.upnpExternalIp = undefined;
    this.status.zerotierNetworkId = undefined;

    if (type === 'zerotier') {
      const netId = this.currentZeroTierNetworkId;
      if (!netId || !this.validateNetworkId(netId)) {
        this.status.isOnline = false;
        this.status.address = '';
        this.status.error = 'Укажите реальный 16-значный ZeroTier Network ID.';
        this.syncDerivedFields();
        return;
      }

      this.status.zerotierNetworkId = netId;
      const ztStatus = await this.getZeroTierStatus();
      if (gen !== this.startGeneration) return;
      if (!ztStatus.serviceRunning) {
        this.status.isOnline = false;
        this.status.address = '';
        this.status.error = 'Служба ZeroTier One не установлена или не запущена (127.0.0.1:9993 недоступен).';
        this.syncDerivedFields();
        return;
      }

      try {
        const net = await this.joinZeroTierNetwork(netId);
        if (gen !== this.startGeneration) return;
        if (!net.virtualIp) {
          this.status.isOnline = false;
          this.status.address = '';
          this.status.error =
            net.status === 'ACCESS_DENIED'
              ? 'Доступ к сети ZeroTier отклонён (ACCESS_DENIED). Авторизуйте узел в ZeroTier Central.'
              : `Ожидание выдачи IP и авторизации узла в ZeroTier Central (статус: ${net.status}).`;
          this.syncDerivedFields();
          return;
        }

        this.status.address = `${net.virtualIp}:${this.serverPort}`;
        this.status.isOnline = true;
        this.status.error = undefined;
        this.syncDerivedFields();
        return;
      } catch (err: any) {
        this.status.isOnline = false;
        this.status.address = '';
        this.status.error = err?.message || 'Ошибка подключения к сети ZeroTier.';
        this.syncDerivedFields();
        return;
      }
    }

    if (type === 'vpn') {
      const adapters = detectVpnAdapters();
      const targetIp = this.selectedVpnIp || adapters[0]?.ip || null;
      if (!targetIp) {
        this.status.isOnline = false;
        this.status.address = '';
        this.status.error =
          'Активный VPN-адаптер (Radmin VPN, Hamachi, Tailscale, WireGuard) не найден. Запустите VPN или укажите IP вручную.';
        this.syncDerivedFields();
        return;
      }
      this.status.address = `${targetIp}:${this.serverPort}`;
      this.status.isOnline = true;
      this.status.error = undefined;
      this.syncDerivedFields();
      return;
    }

    if (type === 'lan') {
      const localIp = this.lanIpProvider();
      if (!localIp) {
        this.status.isOnline = false;
        this.status.address = '';
        this.status.error = 'Активный сетевой интерфейс LAN (IPv4) не найден.';
        this.syncDerivedFields();
        return;
      }
      this.status.address = `${localIp}:${this.serverPort}`;
      this.status.isOnline = true;
      this.status.error = undefined;
      this.syncDerivedFields();
      return;
    }

    if (type === 'upnp') {
      this.status.isOnline = false;
      this.status.address = '';
      const targetPort = this.serverPort;
      const res = await this.upnpMapper(targetPort);
      if (gen !== this.startGeneration) {
        if (res.success && res.controlUrl && res.serviceType) {
          this.upnpUnmapper(targetPort, { controlUrl: res.controlUrl, serviceType: res.serviceType }).catch(() => {});
        }
        return;
      }
      if (res.controlUrl && res.serviceType) {
        this.activeUpnpGateway = { controlUrl: res.controlUrl, serviceType: res.serviceType };
        this.activeUpnpMappedPort = targetPort;
      }
      if (res.externalIp) {
        this.status.upnpExternalIp = res.externalIp;
      }
      if (res.success && res.externalIp) {
        this.status.address = `${res.externalIp}:${targetPort}`;
        this.status.isOnline = true;
        this.status.error = undefined;
      } else {
        this.status.isOnline = false;
        this.status.address = '';
        this.status.error = res.error || 'Не удалось пробросить порт через UPnP.';
      }
      this.syncDerivedFields();
      return;
    }

    if (type === 'playit') {
      this.status.isOnline = false;
      this.status.address = '';
      this.status.claimUrl = undefined;

      const playitExe = this.resolvePlayitExecutable();
      if (!playitExe) {
        this.status.playitState = 'missing_binary';
        this.status.error =
          'Клиент playit.exe не найден. Установите Playit.gg (playit.gg/download) или поместите playit.exe в папку bin/.';
        this.syncDerivedFields();
        return;
      }

      this.status.playitState = 'idle';
      this.syncDerivedFields();

      try {
        const proc = spawn(playitExe, this.playitSpawnArgs, {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        this.playitProcess = proc;

        proc.stdout?.on('data', (chunk: Buffer) => {
          if (this.playitProcess === proc) {
            this.consumePlayitChunk('stdout', chunk);
          }
        });

        proc.stderr?.on('data', (chunk: Buffer) => {
          if (this.playitProcess === proc) {
            this.consumePlayitChunk('stderr', chunk);
          }
        });

        proc.on('error', (err: NodeJS.ErrnoException) => {
          if (this.playitProcess === proc) {
            this.stopPlayitProcess();
            this.status.isOnline = false;
            this.status.address = '';
            this.status.playitState = err?.code === 'ENOENT' ? 'missing_binary' : 'error';
            this.status.error =
              err?.code === 'ENOENT'
                ? 'Не удалось запустить playit.exe (файл не найден).'
                : err?.message || 'Ошибка процесса playit.exe.';
            this.syncDerivedFields();
          }
        });

        proc.on('close', (code) => {
          if (this.playitProcess === proc) {
            this.playitProcess = null;
            const wasOnline = this.status.isOnline;
            if (wasOnline || (this.status.playitState !== 'missing_binary' && this.status.playitState !== 'error')) {
              this.status.isOnline = false;
              this.status.address = '';
              if (code !== null && code !== 0) {
                this.status.playitState = 'error';
                this.status.error = `Процесс playit.exe завершился с кодом ${code}.`;
              } else if (wasOnline) {
                this.status.playitState = 'error';
                this.status.error = 'Процесс playit.exe неожиданно завершился.';
              } else {
                this.status.playitState = 'idle';
              }
              this.syncDerivedFields();
            }
          }
        });
      } catch (err: any) {
        this.stopPlayitProcess();
        this.status.isOnline = false;
        this.status.address = '';
        this.status.playitState = 'error';
        this.status.error = err?.message || 'Не удалось запустить playit.exe.';
        this.syncDerivedFields();
      }
    }
  }

  public async stopTunnel(): Promise<void> {
    this.stopPlayitProcess();
    if (this.status.type === 'upnp' && this.activeUpnpGateway) {
      const gw = this.activeUpnpGateway;
      const mappedPort = this.activeUpnpMappedPort ?? this.serverPort;
      this.activeUpnpGateway = null;
      this.activeUpnpMappedPort = null;
      await this.upnpUnmapper(mappedPort, gw).catch(() => {});
    }
    this.status.enabled = false;
    this.status.isOnline = false;
    this.status.address = '';
    this.status.claimUrl = undefined;
    if (this.status.type === 'playit' && this.status.playitState !== 'missing_binary') {
      this.status.playitState = 'idle';
    }
    this.syncDerivedFields();
  }

  public removePeer(peerId: string): boolean {
    const target = this.peers.find((p) => p.id === peerId);
    if (!target || target.isHost) {
      return false;
    }
    const initialLen = this.peers.length;
    this.peers = this.peers.filter((p) => p.isHost || p.id !== peerId);
    this.syncDerivedFields();
    return this.peers.length < initialLen;
  }

  public getPeers(): PeerInfo[] {
    return [...this.peers];
  }
}
