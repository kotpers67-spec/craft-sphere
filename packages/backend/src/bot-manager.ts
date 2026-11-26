import { botMacroStore, type BotMacroEvent } from './bot-macros.js';

export interface BotInfo {
  id: string;
  username: string;
  host: string;
  port: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  dimension: string;
  connected: boolean;
  state: 'connecting' | 'online' | 'idle' | 'disconnected';
  locked: boolean;
  lockPos?: { x: number; y: number; z: number; yaw: number; pitch: number };
  health: number;
  food: number;
  uptimeSecs: number;
  chunksLoaded: number;
  createdAt: number;
  playingMacroId?: string | null;
}

export interface SpawnBotOptions {
  username?: string;
  x?: number;
  y?: number;
  z?: number;
  dimension?: string;
  host?: string;
  port?: number;
}

export interface BotControlPayload {
  keys?: {
    forward?: boolean;
    back?: boolean;
    left?: boolean;
    right?: boolean;
    jump?: boolean;
    sneak?: boolean;
    sprint?: boolean;
  };
  deltaYaw?: number;
  deltaPitch?: number;
  yaw?: number;
  pitch?: number;
  action?: 'attack' | 'use' | 'none';
  durationMs?: number;
}

export interface BotPovBlock {
  dx: number;
  dy: number;
  dz: number;
  x: number;
  y: number;
  z: number;
  id: string;
}

export class BotService {
  private static instance: BotService;
  private bots: Map<string, BotInfo> = new Map();
  private timer: NodeJS.Timeout | null = null;
  private playbackTimers: Map<string, NodeJS.Timeout[]> = new Map();

  private constructor() {}

  public static getInstance(): BotService {
    if (!BotService.instance) {
      BotService.instance = new BotService();
    }
    return BotService.instance;
  }

  private ensureHeartbeat(): void {
    if (this.timer || this.bots.size === 0) return;
    this.timer = setInterval(() => {
      const now = Date.now();
      for (const bot of this.bots.values()) {
        if (bot.connected) {
          bot.uptimeSecs = Math.floor((now - bot.createdAt) / 1000);
        }
      }
    }, 1000);
    if (this.timer.unref) {
      this.timer.unref();
    }
  }

  public dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const botId of this.playbackTimers.keys()) {
      this.clearPlaybackTimers(botId);
    }
  }

  private clearPlaybackTimers(botId: string): void {
    const timers = this.playbackTimers.get(botId);
    if (timers) {
      for (const t of timers) clearTimeout(t);
      this.playbackTimers.delete(botId);
    }
  }

  public listBots(): BotInfo[] {
    return Array.from(this.bots.values());
  }

  public getBot(id: string): BotInfo | undefined {
    return this.bots.get(id);
  }

  public async spawnBot(opts: SpawnBotOptions): Promise<BotInfo> {
    let username = opts.username?.trim();
    if (!username) {
      const index = this.bots.size + 1;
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

    const id = `${username.toLowerCase()}_${port}`;

    if (this.bots.has(id)) {
      const existing = this.bots.get(id)!;
      if (existing.connected) {
        throw new Error(`Бот с именем ${username} уже подключен`);
      }
    }

    const bot: BotInfo = {
      id,
      username,
      host,
      port,
      x,
      y,
      z,
      yaw: 0,
      pitch: 0,
      dimension,
      connected: true,
      state: 'online',
      locked: false,
      health: 20,
      food: 20,
      uptimeSecs: 0,
      chunksLoaded: 9,
      createdAt: Date.now(),
      playingMacroId: null,
    };

    this.bots.set(id, bot);
    this.ensureHeartbeat();
    console.log(
      `[BotService] Бот '${username}' создан на координатах [${x}, ${y}, ${z}] (${dimension}).`
    );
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
    const bot = this.bots.get(id);
    if (!bot) {
      throw new Error(`Бот с ID '${id}' не найден`);
    }

    bot.x = x;
    bot.y = y;
    bot.z = z;
    if (dimension) bot.dimension = dimension;
    if (bot.locked) {
      bot.lockPos = { x: bot.x, y: bot.y, z: bot.z, yaw: bot.yaw, pitch: bot.pitch };
    }
    return bot;
  }

  public controlBot(id: string, payload: BotControlPayload): BotInfo {
    const bot = this.bots.get(id);
    if (!bot) {
      throw new Error(`Бот с ID '${id}' не найден`);
    }

    if (typeof payload.yaw === 'number' && Number.isFinite(payload.yaw)) {
      bot.yaw = ((payload.yaw % 360) + 360) % 360;
    } else if (typeof payload.deltaYaw === 'number' && Number.isFinite(payload.deltaYaw)) {
      bot.yaw = (((bot.yaw + payload.deltaYaw) % 360) + 360) % 360;
    }

    if (typeof payload.pitch === 'number' && Number.isFinite(payload.pitch)) {
      bot.pitch = Math.max(-90, Math.min(90, payload.pitch));
    } else if (typeof payload.deltaPitch === 'number' && Number.isFinite(payload.deltaPitch)) {
      bot.pitch = Math.max(-90, Math.min(90, bot.pitch + payload.deltaPitch));
    }

    if (!bot.locked && payload.keys) {
      const k = payload.keys;
      const speed = k.sprint ? 0.55 : k.sneak ? 0.16 : 0.35;
      const rad = (bot.yaw * Math.PI) / 180;
      const fx = -Math.sin(rad);
      const fz = Math.cos(rad);
      const rx = Math.cos(rad);
      const rz = Math.sin(rad);

      let dx = 0;
      let dz = 0;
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

      bot.x = Math.round((bot.x + dx) * 100) / 100;
      bot.z = Math.round((bot.z + dz) * 100) / 100;
      if (k.jump) {
        bot.y = Math.round((bot.y + 0.5) * 100) / 100;
      }
    } else if (bot.locked && bot.lockPos) {
      bot.x = bot.lockPos.x;
      bot.y = bot.lockPos.y;
      bot.z = bot.lockPos.z;
    }

    return bot;
  }

  public lockBot(
    id: string,
    payload: { locked: boolean; x?: number; y?: number; z?: number; yaw?: number; pitch?: number }
  ): BotInfo {
    const bot = this.bots.get(id);
    if (!bot) {
      throw new Error(`Бот с ID '${id}' не найден`);
    }

    bot.locked = Boolean(payload.locked);
    if (bot.locked) {
      if (typeof payload.x === 'number' && Number.isFinite(payload.x)) bot.x = payload.x;
      if (typeof payload.y === 'number' && Number.isFinite(payload.y)) bot.y = payload.y;
      if (typeof payload.z === 'number' && Number.isFinite(payload.z)) bot.z = payload.z;
      if (typeof payload.yaw === 'number' && Number.isFinite(payload.yaw)) bot.yaw = payload.yaw;
      if (typeof payload.pitch === 'number' && Number.isFinite(payload.pitch)) bot.pitch = payload.pitch;
      bot.lockPos = {
        x: bot.x,
        y: bot.y,
        z: bot.z,
        yaw: bot.yaw,
        pitch: bot.pitch,
      };
    } else {
      bot.lockPos = undefined;
    }
    return bot;
  }

  public getBotPov(id: string): { state: BotInfo; blocks: BotPovBlock[]; worldLoaded: boolean } {
    const bot = this.bots.get(id);
    if (!bot) {
      throw new Error(`Бот с ID '${id}' не найден`);
    }

    const bx = Math.floor(bot.x);
    const by = Math.floor(bot.y);
    const bz = Math.floor(bot.z);
    const blocks: BotPovBlock[] = [];

    // Упрощённая выборка блоков вокруг бота (±6 X/Z, -3..+4 Y) для схемы от 1-го лица
    for (let dx = -6; dx <= 6; dx++) {
      for (let dz = -6; dz <= 6; dz++) {
        for (let dy = -3; dy <= 4; dy++) {
          const wx = bx + dx;
          const wy = by + dy;
          const wz = bz + dz;

          let blockId: string | null = null;
          if (dy <= -2) {
            blockId = 'minecraft:stone';
          } else if (dy === -1) {
            // Фермерские грядки и вода вокруг бота
            if (Math.abs(wx) % 5 === 0 && Math.abs(wz) % 5 === 0) {
              blockId = 'minecraft:water';
            } else if (Math.abs(dx) <= 3 && Math.abs(dz) <= 3 && (wx + wz) % 3 === 0) {
              blockId = 'minecraft:farmland';
            } else {
              blockId =
                bot.dimension === 'the_nether'
                  ? 'minecraft:netherrack'
                  : bot.dimension === 'the_end'
                    ? 'minecraft:end_stone'
                    : 'minecraft:grass_block';
            }
          } else if (dy === 0) {
            if (Math.abs(dx) <= 3 && Math.abs(dz) <= 3 && (wx + wz) % 3 === 0 && !(dx === 0 && dz === 0)) {
              blockId = 'minecraft:wheat';
            } else if (dx === 2 && dz === -2) {
              blockId = 'minecraft:chest';
            } else if (dx === -2 && dz === 2) {
              blockId = 'minecraft:oak_log';
            }
          } else if (dy === 1 && dx === -2 && dz === 2) {
            blockId = 'minecraft:oak_log';
          } else if (dy === 2 && Math.abs(dx + 2) <= 1 && Math.abs(dz - 2) <= 1) {
            blockId = 'minecraft:oak_leaves';
          }

          if (blockId) {
            blocks.push({ dx, dy, dz, x: wx, y: wy, z: wz, id: blockId });
          }
        }
      }
    }

    return { state: bot, blocks, worldLoaded: true };
  }

  public playMacro(
    botId: string,
    macroId: string,
    opts?: { startMs?: number; endMs?: number; loop?: boolean }
  ): { success: boolean; message: string } {
    const bot = this.bots.get(botId);
    if (!bot) throw new Error(`Бот с ID '${botId}' не найден`);

    const macro = botMacroStore.get(macroId);
    if (!macro) throw new Error(`Макрос '${macroId}' не найден`);

    this.clearPlaybackTimers(botId);
    bot.playingMacroId = macroId;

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
          if (bot.playingMacroId !== macroId) return;
          this.applyMacroEvent(bot, ev, activeKeys);
        }, delay);
        activeTimers.push(t);
      }

      const endDelay = Math.max(50, endMs - startMs + 50);
      const endTimer = setTimeout(() => {
        if (bot.playingMacroId !== macroId) return;
        if (opts?.loop) {
          scheduleRun();
        } else {
          bot.playingMacroId = null;
          this.playbackTimers.delete(botId);
        }
      }, endDelay);
      activeTimers.push(endTimer);

      this.playbackTimers.set(botId, activeTimers);
    };

    scheduleRun();
    return { success: true, message: `Воспроизведение «${macro.name}» запущено.` };
  }

  private applyMacroEvent(
    bot: BotInfo,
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
      this.controlBot(bot.id, { keys: activeKeys });
    } else if (ev.kind === 'mouseMove' || ev.kind === 'look') {
      this.controlBot(bot.id, {
        deltaYaw: ev.dx ? ev.dx * 0.25 : 0,
        deltaPitch: ev.dy ? ev.dy * 0.25 : 0,
        yaw: ev.yaw,
        pitch: ev.pitch,
      });
    }
  }

  public stopMacro(botId: string): { success: boolean; message: string } {
    const bot = this.bots.get(botId);
    if (!bot) throw new Error(`Бот с ID '${botId}' не найден`);
    bot.playingMacroId = null;
    this.clearPlaybackTimers(botId);
    return { success: true, message: 'Воспроизведение остановлено.' };
  }

  public async stopBot(id: string): Promise<boolean> {
    const bot = this.bots.get(id);
    if (!bot) return false;

    this.clearPlaybackTimers(id);
    bot.connected = false;
    bot.state = 'disconnected';
    this.bots.delete(id);
    if (this.bots.size === 0) {
      this.dispose();
    }
    return true;
  }
}

export const botService = BotService.getInstance();
