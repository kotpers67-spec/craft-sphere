import EventEmitter from 'node:events';
import type { BotInfo, BotPovBlock, BotControlPayload, BotState } from '@craft-sphere/shared';
import { botMacroStore, type BotMacroEvent } from './bot-macros.js';
import { rustBridge, type RustBotStatus } from './services/rust-bridge.js';

export type { BotInfo, BotPovBlock, BotControlPayload };

export interface SpawnBotOptions {
  username?: string;
  x?: number;
  y?: number;
  z?: number;
  dimension?: string;
  host?: string;
  port?: number;
  gameVersion?: string;
  accessToken?: string;
  stayOnline?: boolean;
}

interface BotMeta {
  dimension: string;
  locked: boolean;
  lockPos?: { x: number; y: number; z: number; yaw: number; pitch: number };
  createdAt: number;
  onlineMode: boolean;
  playingMacroId: string | null;
}

function versionToProtocol(gameVersion?: string): number {
  const clean = (gameVersion || '').trim();
  if (clean.startsWith('1.21.4')) return 769;
  if (clean.startsWith('1.21.2') || clean.startsWith('1.21.3')) return 768;
  if (clean.startsWith('1.21')) return 767;
  if (clean.startsWith('1.20.5') || clean.startsWith('1.20.6')) return 766;
  if (clean.startsWith('1.20.3') || clean.startsWith('1.20.4')) return 765;
  if (clean.startsWith('1.20.2')) return 764;
  if (clean.startsWith('1.20')) return 763;
  return 765;
}

function normalizeState(rawState: string, connected: boolean): BotState {
  const lower = (rawState || '').toLowerCase();
  if (lower.includes('connect') && !lower.includes('dis') && !lower.includes('re')) return 'connecting';
  if (lower.includes('reconnect')) return 'reconnecting';
  if (lower.includes('error') || lower.includes('fail')) return 'error';
  if (lower.includes('online') || lower.includes('play') || connected) return 'online';
  if (lower.includes('idle')) return 'idle';
  return 'disconnected';
}

/**
 * Сервис реальных Minecraft-ботов на базе нативного Rust N-API BotManager.
 * Не содержит процедурных симуляций / фейковых блоков / фиктивных чанков.
 */
export class BotService extends EventEmitter {
  private static instance: BotService;
  private metaById = new Map<string, BotMeta>();
  private lastBotsSnapshot = new Map<string, BotInfo>();
  private pollTimer: NodeJS.Timeout | null = null;
  private playbackTimers = new Map<string, NodeJS.Timeout[]>();

  private constructor() {
    super();
  }

  public static getInstance(): BotService {
    if (!BotService.instance) {
      BotService.instance = new BotService();
    }
    return BotService.instance;
  }

  private mapRustStatus(raw: RustBotStatus): BotInfo {
    const existingMeta = this.metaById.get(raw.id);
    const meta: BotMeta = existingMeta ?? {
      dimension: 'overworld',
      locked: false,
      createdAt: Date.now() - (raw.uptimeSecs || 0) * 1000,
      onlineMode: false,
      playingMacroId: null,
    };
    if (!existingMeta) {
      this.metaById.set(raw.id, meta);
    }

    const now = Date.now();
    const chatLog = Array.isArray(raw.recentChat)
      ? raw.recentChat.map((text, idx, arr) => ({
          text,
          timestamp: now - (arr.length - 1 - idx) * 1000,
        }))
      : [];

    return {
      id: raw.id,
      username: raw.username,
      host: raw.host,
      port: raw.port,
      x: Number.isFinite(raw.x) ? raw.x : 0,
      y: Number.isFinite(raw.y) ? raw.y : 64,
      z: Number.isFinite(raw.z) ? raw.z : 0,
      yaw: Number.isFinite(raw.yaw) ? raw.yaw : 0,
      pitch: Number.isFinite(raw.pitch) ? raw.pitch : 0,
      dimension: meta.dimension,
      connected: Boolean(raw.connected),
      state: normalizeState(raw.state, Boolean(raw.connected)),
      locked: meta.locked,
      lockPos: meta.lockPos,
      health: Number.isFinite(raw.health) ? raw.health : 0,
      food: Number.isFinite(raw.food) ? raw.food : 0,
      uptimeSecs: Number.isFinite(raw.uptimeSecs) ? raw.uptimeSecs : 0,
      chunksLoaded: Number.isFinite(raw.loadedChunks) ? raw.loadedChunks : 0,
      createdAt: meta.createdAt,
      pingMs: typeof raw.pingMs === 'number' && Number.isFinite(raw.pingMs) ? raw.pingMs : undefined,
      lastError: raw.lastError ?? null,
      onlineMode: meta.onlineMode,
      playingMacroId: meta.playingMacroId,
      chatLog,
    };
  }

  private emitStateUpdate(): void {
    this.emit('bot_state', this.listBots());
  }

  private ensurePoller(): void {
    if (this.pollTimer || this.metaById.size === 0) return;
    this.pollTimer = setInterval(() => {
      void this.syncFromRust();
    }, 1500);
    if (this.pollTimer.unref) {
      this.pollTimer.unref();
    }
  }

  public async syncFromRust(): Promise<BotInfo[]> {
    if (!rustBridge.isBotEngineAvailable()) {
      return [];
    }
    try {
      const rustList = await rustBridge.botList();
      const nextMap = new Map<string, BotInfo>();
      for (const raw of rustList) {
        const mapped = this.mapRustStatus(raw);
        nextMap.set(mapped.id, mapped);
      }
      this.lastBotsSnapshot = nextMap;
      if (nextMap.size === 0 && this.metaById.size === 0 && this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      const arr = Array.from(nextMap.values());
      this.emit('bot_state', arr);
      return arr;
    } catch {
      return Array.from(this.lastBotsSnapshot.values());
    }
  }

  public dispose(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const botId of this.playbackTimers.keys()) {
      this.clearPlaybackTimers(botId);
    }
    for (const botId of Array.from(this.metaById.keys())) {
      void rustBridge.botStop(botId).catch(() => {});
    }
    this.metaById.clear();
    this.lastBotsSnapshot.clear();
  }

  private clearPlaybackTimers(botId: string): void {
    const timers = this.playbackTimers.get(botId);
    if (timers) {
      for (const t of timers) clearTimeout(t);
      this.playbackTimers.delete(botId);
    }
  }

  public listBots(): BotInfo[] {
    return Array.from(this.lastBotsSnapshot.values());
  }

  public getBot(id: string): BotInfo | undefined {
    return this.lastBotsSnapshot.get(id);
  }

  public async spawnBot(opts: SpawnBotOptions): Promise<BotInfo> {
    if (!rustBridge.isBotEngineAvailable()) {
      throw new Error(
        'Нативный модуль Rust (craft-sphere-rust.node) не загружен — запуск реальных ботов недоступен.'
      );
    }

    let username = opts.username?.trim();
    if (!username) {
      const index = this.lastBotsSnapshot.size + 1;
      username = `CraftBot_${index}`;
    }
    if (!/^[a-zA-Z0-9_]{2,16}$/.test(username)) {
      throw new Error('Некорректное имя бота: разрешены латинские буквы, цифры и _, длина 2–16.');
    }

    const host = opts.host || '127.0.0.1';
    const port =
      typeof opts.port === 'number' && Number.isInteger(opts.port) && opts.port >= 1 && opts.port <= 65535
        ? opts.port
        : 25565;
    const x = typeof opts.x === 'number' && Number.isFinite(opts.x) ? opts.x : 0.0;
    const y = typeof opts.y === 'number' && Number.isFinite(opts.y) ? opts.y : 64.0;
    const z = typeof opts.z === 'number' && Number.isFinite(opts.z) ? opts.z : 0.0;
    const dimension = opts.dimension || 'overworld';
    const accessToken = typeof opts.accessToken === 'string' && opts.accessToken.trim() ? opts.accessToken.trim() : null;

    const botId = await rustBridge.botSpawn({
      host,
      port,
      username,
      spawnX: x,
      spawnY: y,
      spawnZ: z,
      stayOnline: opts.stayOnline ?? true,
      protocolVersion: versionToProtocol(opts.gameVersion),
      accessToken,
      autoRespawn: true,
    });

    this.metaById.set(botId, {
      dimension,
      locked: false,
      createdAt: Date.now(),
      onlineMode: Boolean(accessToken),
      playingMacroId: null,
    });

    const rawState = await rustBridge.botGetState(botId);
    const bot = this.mapRustStatus(rawState);
    this.lastBotsSnapshot.set(botId, bot);
    this.ensurePoller();
    this.emitStateUpdate();
    return bot;
  }

  public async teleportBot(
    id: string,
    x: number,
    y: number,
    z: number,
    dimension?: string
  ): Promise<BotInfo> {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error('Координаты x, y, z должны быть конечными числами.');
    }
    await rustBridge.botTeleport(id, x, y, z);
    const meta = this.metaById.get(id);
    if (meta) {
      if (dimension) meta.dimension = dimension;
      if (meta.locked) {
        const cur = this.lastBotsSnapshot.get(id);
        meta.lockPos = { x, y, z, yaw: cur?.yaw ?? 0, pitch: cur?.pitch ?? 0 };
      }
    }
    const rawState = await rustBridge.botGetState(id);
    const bot = this.mapRustStatus(rawState);
    this.lastBotsSnapshot.set(id, bot);
    this.emitStateUpdate();
    return bot;
  }

  public async controlBot(id: string, payload: BotControlPayload): Promise<BotInfo> {
    const current = this.lastBotsSnapshot.get(id) || this.mapRustStatus(await rustBridge.botGetState(id));
    const meta = this.metaById.get(id);

    let nextYaw = current.yaw;
    if (typeof payload.yaw === 'number' && Number.isFinite(payload.yaw)) {
      nextYaw = ((payload.yaw % 360) + 360) % 360;
    } else if (typeof payload.deltaYaw === 'number' && Number.isFinite(payload.deltaYaw)) {
      nextYaw = (((current.yaw + payload.deltaYaw) % 360) + 360) % 360;
    }

    let nextPitch = current.pitch;
    if (typeof payload.pitch === 'number' && Number.isFinite(payload.pitch)) {
      nextPitch = Math.max(-90, Math.min(90, payload.pitch));
    } else if (typeof payload.deltaPitch === 'number' && Number.isFinite(payload.deltaPitch)) {
      nextPitch = Math.max(-90, Math.min(90, current.pitch + payload.deltaPitch));
    }

    let dx = 0;
    let dy = 0;
    let dz = 0;
    if (!meta?.locked && payload.keys) {
      const k = payload.keys;
      const speed = k.sprint ? 0.55 : k.sneak ? 0.16 : 0.35;
      const rad = (nextYaw * Math.PI) / 180;
      const fx = -Math.sin(rad);
      const fz = Math.cos(rad);
      const rx = Math.cos(rad);
      const rz = Math.sin(rad);

      if (k.forward) {
        dx += fx * speed;
        dz += fz * speed;
      }
      if (k.back) {
        dx -= fx * speed;
        dz -= fz * speed;
      }
      if (k.right) {
        dx -= rx * speed;
        dz -= rz * speed;
      }
      if (k.left) {
        dx += rx * speed;
        dz += rz * speed;
      }
      if (k.jump) {
        dy += 0.42;
      }
    }

    await rustBridge.botMove(id, dx, dy, dz, nextYaw, nextPitch);
    const rawState = await rustBridge.botGetState(id);
    const bot = this.mapRustStatus(rawState);
    this.lastBotsSnapshot.set(id, bot);
    this.emitStateUpdate();
    return bot;
  }

  public async lockBot(
    id: string,
    payload: { locked: boolean; x?: number; y?: number; z?: number; yaw?: number; pitch?: number }
  ): Promise<BotInfo> {
    const rawBefore = await rustBridge.botGetState(id);
    const meta = this.metaById.get(id) ?? {
      dimension: 'overworld',
      locked: false,
      createdAt: Date.now(),
      onlineMode: false,
      playingMacroId: null,
    };
    this.metaById.set(id, meta);

    meta.locked = Boolean(payload.locked);
    if (meta.locked) {
      const tx = typeof payload.x === 'number' && Number.isFinite(payload.x) ? payload.x : rawBefore.x;
      const ty = typeof payload.y === 'number' && Number.isFinite(payload.y) ? payload.y : rawBefore.y;
      const tz = typeof payload.z === 'number' && Number.isFinite(payload.z) ? payload.z : rawBefore.z;
      const tyaw = typeof payload.yaw === 'number' && Number.isFinite(payload.yaw) ? payload.yaw : rawBefore.yaw;
      const tpitch = typeof payload.pitch === 'number' && Number.isFinite(payload.pitch) ? payload.pitch : rawBefore.pitch;
      meta.lockPos = { x: tx, y: ty, z: tz, yaw: tyaw, pitch: tpitch };
      await rustBridge.botTeleport(id, tx, ty, tz);
    } else {
      meta.lockPos = undefined;
    }

    const rawAfter = await rustBridge.botGetState(id);
    const bot = this.mapRustStatus(rawAfter);
    this.lastBotsSnapshot.set(id, bot);
    this.emitStateUpdate();
    return bot;
  }

  public async sendChat(id: string, message: string): Promise<{ state: BotInfo }> {
    await rustBridge.botSendChat(id, message);
    const rawState = await rustBridge.botGetState(id);
    const bot = this.mapRustStatus(rawState);
    this.lastBotsSnapshot.set(id, bot);
    this.emitStateUpdate();
    return { state: bot };
  }

  public async getBotPov(id: string): Promise<{
    state: BotInfo;
    blocks: BotPovBlock[];
    worldLoaded: boolean;
    message: string;
  }> {
    const rawState = await rustBridge.botGetState(id);
    const bot = this.mapRustStatus(rawState);
    this.lastBotsSnapshot.set(id, bot);
    return {
      state: bot,
      blocks: [],
      worldLoaded: false,
      message:
        'Бот подключён по реальному Minecraft-протоколу через Rust N-API. 3D-сетка блоков не синтезируется — отображаются реальные координаты, HP, голод, число загруженных чанков и чат.',
    };
  }

  public playMacro(
    botId: string,
    macroId: string,
    opts?: { startMs?: number; endMs?: number; loop?: boolean }
  ): { success: boolean; message: string } {
    const bot = this.lastBotsSnapshot.get(botId);
    if (!bot) throw new Error(`Бот с ID '${botId}' не найден`);

    const macro = botMacroStore.get(macroId);
    if (!macro) throw new Error(`Макрос '${macroId}' не найден`);

    const meta = this.metaById.get(botId);
    this.clearPlaybackTimers(botId);
    if (meta) meta.playingMacroId = macroId;

    const startMs = Math.max(0, opts?.startMs ?? 0);
    const endMs = Math.max(startMs, opts?.endMs ?? macro.durationMs);
    const slice = macro.events.filter((ev) => ev.t >= startMs && ev.t <= endMs);

    const scheduleRun = () => {
      const activeTimers: NodeJS.Timeout[] = [];
      const activeKeys = {
        forward: false,
        back: false,
        left: false,
        right: false,
        jump: false,
        sneak: false,
      };

      for (const ev of slice) {
        const delay = Math.max(0, ev.t - startMs);
        const t = setTimeout(() => {
          if (meta && meta.playingMacroId !== macroId) return;
          this.applyMacroEvent(botId, ev, activeKeys);
        }, delay);
        if (t.unref) t.unref();
        activeTimers.push(t);
      }

      const endDelay = Math.max(50, endMs - startMs + 50);
      const endTimer = setTimeout(() => {
        if (meta && meta.playingMacroId !== macroId) return;
        if (opts?.loop) {
          scheduleRun();
        } else {
          if (meta) meta.playingMacroId = null;
          this.playbackTimers.delete(botId);
        }
      }, endDelay);
      if (endTimer.unref) endTimer.unref();
      activeTimers.push(endTimer);

      this.playbackTimers.set(botId, activeTimers);
    };

    scheduleRun();
    return { success: true, message: `Воспроизведение «${macro.name}» запущено.` };
  }

  private applyMacroEvent(
    botId: string,
    ev: BotMacroEvent,
    activeKeys: { forward: boolean; back: boolean; left: boolean; right: boolean; jump: boolean; sneak: boolean }
  ): void {
    const code = (ev.code || '').toLowerCase();
    const isDown = ev.kind === 'keyDown';
    if (ev.kind === 'keyDown' || ev.kind === 'keyUp') {
      if (code === 'keyw' || code === 'w' || code === 'arrowup') activeKeys.forward = isDown;
      if (code === 'keys' || code === 's' || code === 'arrowdown') activeKeys.back = isDown;
      if (code === 'keya' || code === 'a' || code === 'arrowleft') activeKeys.left = isDown;
      if (code === 'keyd' || code === 'd' || code === 'arrowright') activeKeys.right = isDown;
      if (code === 'space') activeKeys.jump = isDown;
      if (code === 'shiftleft' || code === 'shift') activeKeys.sneak = isDown;
      void this.controlBot(botId, { keys: activeKeys }).catch(() => {});
    } else if (ev.kind === 'mouseMove' || ev.kind === 'look') {
      void this.controlBot(botId, {
        deltaYaw: ev.dx ? ev.dx * 0.25 : 0,
        deltaPitch: ev.dy ? ev.dy * 0.25 : 0,
        yaw: ev.yaw,
        pitch: ev.pitch,
      }).catch(() => {});
    }
  }

  public stopMacro(botId: string): { success: boolean; message: string } {
    const meta = this.metaById.get(botId);
    if (!this.lastBotsSnapshot.has(botId) && !meta) {
      throw new Error(`Бот с ID '${botId}' не найден`);
    }
    if (meta) meta.playingMacroId = null;
    this.clearPlaybackTimers(botId);
    return { success: true, message: 'Воспроизведение остановлено.' };
  }

  public async stopBot(id: string): Promise<boolean> {
    this.clearPlaybackTimers(id);
    const stopped = await rustBridge.botStop(id);
    const hadLocal = this.metaById.delete(id) || this.lastBotsSnapshot.delete(id);
    if (this.metaById.size === 0 && this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.emitStateUpdate();
    return stopped || hadLocal;
  }
}

export const botService = BotService.getInstance();
