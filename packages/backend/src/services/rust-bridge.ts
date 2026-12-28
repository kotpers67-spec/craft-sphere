import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { deflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { ScannedServerInfo, ServerSoftwareType, ServerProperties, BackupType } from '@craft-sphere/shared';

const execFileAsync = promisify(execFile);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function shouldExcludeBackupPath(relPosix: string): boolean {
  const fileName = relPosix.split('/').pop() || '';
  if (
    fileName === 'session.lock' ||
    fileName.endsWith('.tmp') ||
    fileName.startsWith('.tmp') ||
    fileName.endsWith('.old') ||
    fileName === '.DS_Store' ||
    fileName === 'thumbs.db'
  ) {
    return true;
  }
  if (
    relPosix === 'crash-reports' ||
    relPosix.startsWith('crash-reports/') ||
    relPosix.includes('/crash-reports/') ||
    (fileName.startsWith('crash-') && fileName.endsWith('.txt'))
  ) {
    return true;
  }
  if (relPosix === 'logs' || relPosix.startsWith('logs/') || relPosix.includes('/logs/')) {
    return true;
  }
  if (relPosix === 'backups' || relPosix.startsWith('backups/') || relPosix.includes('/backups/')) {
    return true;
  }
  return false;
}

const require = createRequire(import.meta.url);
const currentDir = path.dirname(fileURLToPath(import.meta.url));

export interface RustBotStatus {
  id: string;
  username: string;
  host: string;
  port: number;
  protocolVersion: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  onGround: boolean;
  health: number;
  food: number;
  loadedChunks: number;
  connected: boolean;
  state: string;
  uptimeSecs: number;
  pingMs: number | null;
  lastKeepAlive: number | null;
  reconnectAttempts: number;
  lastError: string | null;
  recentChat: string[];
}

export interface RustBotSpawnConfig {
  host: string;
  port: number;
  username: string;
  spawnX?: number;
  spawnY?: number;
  spawnZ?: number;
  stayOnline?: boolean;
  protocolVersion?: number;
  accessToken?: string | null;
  selectedProfile?: string | null;
  autoRespawn?: boolean;
}

export interface NativeRustCore {
  rconExecute?(host: string, port: number, pass: string, command: string): Promise<string>;
  scanServerDir?(targetDir: string): string;
  validateImportPath?(targetPath: string): string;
  sanitizeJarName?(name: string): string;
  generateRoomCodeNapi?(): string;
  generateRoomCode6Napi?(): string;
  validateRoomCodeNapi?(code: string): boolean;
  validateRoomCode6Napi?(code: string): boolean;
  validateZerotierIdNapi?(networkId: string): boolean;
  probeSocks5?(ip: string, port: number, timeoutMs?: number): Promise<boolean>;
  getAikarFlags?(memoryMb: number, isModern?: boolean): string[];
  checkEulaNapi?(serverDir: string): string;
  acceptEulaNapi?(serverDir: string): boolean;
  getProcessMetricsNapi?(pid: number): string;
  calculateTpsFromMsptNapi?(mspt: number): number;
  inspectModJarNapi?(jarPath: string): string;
  detectJavaInstallationsNapi?(): string;
  parsePropertiesNapi?(content: string): string;
  updatePropertiesNapi?(content: string, updatesJson: string): string;
  loadProfileNapi?(targetPath: string): string;
  saveProfileNapi?(targetPath: string, profileJson: string): boolean;
  parseLogLineNapi?(line: string): string;
  parseTpsFromLogLineNapi?(line: string): string | null;
  parseMsptFromLogLineNapi?(line: string): string | null;
  parseOverloadFromLogLineNapi?(line: string): string | null;
  createBackupNapi?(sourceDir: string, destinationDir: string, optionsJson?: string): string;
  botSpawnNapi?(configJson: string): Promise<string> | string;
  botListNapi?(): Promise<string> | string;
  botGetStateNapi?(botId: string): Promise<string> | string;
  botTeleportNapi?(botId: string, x: number, y: number, z: number): Promise<void | string | boolean> | void | string | boolean;
  botMoveNapi?(botId: string, dx: number, dy: number, dz: number, yaw?: number, pitch?: number): Promise<void | string | boolean> | void | string | boolean;
  botSendChatNapi?(botId: string, message: string): Promise<void | string | boolean> | void | string | boolean;
  botStopNapi?(botId: string): Promise<boolean | void> | boolean | void;
  TickWindowTracker?: new (capacity?: number) => {
    recordTick(mspt: number): void;
    count(): number;
    averageMspt(): number;
    minMspt(): number;
    maxMspt(): number;
    currentTps(): number;
    tickHealthPercent(): number;
  };
}

export class RustBridge {
  private static instance: RustBridge | null = null;
  private nativeCore: NativeRustCore | null = null;
  private resolvedNativePath: string | null = null;
  private resolvedCliPath: string | null = null;

  private constructor() {
    this.initNativeBindings();
  }

  public static getInstance(): RustBridge {
    if (!RustBridge.instance) {
      RustBridge.instance = new RustBridge();
    }
    return RustBridge.instance;
  }

  private initNativeBindings(): void {
    const candidateNodePaths = [
      path.resolve(currentDir, '../../../rust-core/craft-sphere-rust.node'),
      path.resolve(currentDir, '../../rust-core/craft-sphere-rust.node'),
      path.resolve(currentDir, '../craft-sphere-rust.node'),
      path.resolve(currentDir, './craft-sphere-rust.node'),
      path.resolve(process.cwd(), 'packages/rust-core/craft-sphere-rust.node'),
      path.resolve(process.cwd(), 'packages/backend/craft-sphere-rust.node'),
      path.resolve(process.cwd(), 'craft-sphere-rust.node'),
    ];

    const candidateCliPaths = [
      path.resolve(currentDir, '../../../assets/bin/craft-sphere-cli.exe'),
      path.resolve(currentDir, '../../assets/bin/craft-sphere-cli.exe'),
      path.resolve(currentDir, '../../../../assets/bin/craft-sphere-cli.exe'),
      path.resolve(currentDir, '../../../packages/rust-core/target/release/craft-sphere-cli.exe'),
      path.resolve(process.cwd(), 'assets/bin/craft-sphere-cli.exe'),
      path.resolve(process.cwd(), 'packages/rust-core/target/release/craft-sphere-cli.exe'),
    ];

    for (const p of candidateNodePaths) {
      if (fs.existsSync(p)) {
        try {
          this.nativeCore = require(p) as NativeRustCore;
          this.resolvedNativePath = p;
          break;
        } catch (err: any) {
          // Игнорируем ошибку и пробуем следующий путь
        }
      }
    }

    for (const p of candidateCliPaths) {
      if (fs.existsSync(p)) {
        this.resolvedCliPath = p;
        break;
      }
    }
  }

  public isAvailable(): boolean {
    return this.nativeCore !== null || this.resolvedCliPath !== null;
  }

  public isNativeLoaded(): boolean {
    return this.nativeCore !== null;
  }

  public isCliAvailable(): boolean {
    return this.resolvedCliPath !== null;
  }

  public getNativePath(): string | null {
    return this.resolvedNativePath;
  }

  public getCliPath(): string | null {
    return this.resolvedCliPath;
  }

  public validateRoomCode(code: string): boolean {
    if (this.nativeCore?.validateRoomCodeNapi) {
      try {
        return this.nativeCore.validateRoomCodeNapi(code);
      } catch {}
    }

    if (!code || typeof code !== 'string') return false;
    const trimmed = code.trim().toUpperCase();
    if (trimmed.length !== 9 || !trimmed.startsWith('MINE-')) return false;
    const suffix = trimmed.substring(5);
    const validChars = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    return suffix.split('').every((c) => validChars.includes(c) || ['O', 'I', 'L'].includes(c));
  }

  public generateRoomCode(): string {
    if (this.nativeCore?.generateRoomCodeNapi) {
      try {
        return this.nativeCore.generateRoomCodeNapi();
      } catch {}
    }

    const charset = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    let suffix = '';
    for (let i = 0; i < 4; i++) {
      suffix += charset.charAt(crypto.randomInt(charset.length));
    }
    return `MINE-${suffix}`;
  }

  public validateImportPath(targetPath: string): string {
    if (this.nativeCore?.validateImportPath) {
      try {
        return this.nativeCore.validateImportPath(targetPath);
      } catch (err: any) {
        throw new Error(err.message || String(err));
      }
    }

    if (!targetPath || typeof targetPath !== 'string' || targetPath.trim().length === 0) {
      throw new Error('Путь к директории не указан.');
    }
    const rawPath = targetPath.trim();
    if (/[\0-\x1F\x7F]/.test(rawPath)) {
      throw new Error('Доступ запрещен: обнаружены недопустимые управляющие символы.');
    }
    if (rawPath.startsWith('\\\\') || rawPath.startsWith('//') || /^[\\/]{2,}/.test(rawPath)) {
      throw new Error('Доступ запрещен: сетевые UNC-пути запрещены.');
    }
    if (!path.isAbsolute(rawPath)) {
      throw new Error('Доступ запрещен: путь должен быть абсолютным.');
    }
    const segments = rawPath.split(/[\\/]/).map((s) => s.trim());
    if (segments.includes('..') || segments.includes('.')) {
      throw new Error('Доступ запрещен: попытка Path Traversal (.. запрещены).');
    }
    const normalized = path.normalize(rawPath);
    if (!fs.existsSync(normalized)) {
      throw new Error(`Указанная директория не существует: ${targetPath}`);
    }
    const stat = fs.statSync(normalized);
    if (!stat.isDirectory()) {
      throw new Error(`Указанный путь не является директорией: ${targetPath}`);
    }
    return fs.realpathSync(normalized);
  }

  public sanitizeJarFilename(name: string): string {
    if (this.nativeCore?.sanitizeJarName) {
      try {
        return this.nativeCore.sanitizeJarName(name);
      } catch (err: any) {
        throw new Error(err.message || String(err));
      }
    }

    if (!name || typeof name !== 'string') {
      return `server_${Date.now()}.jar`;
    }
    let clean = name.replace(/[\0-\x1F\x7F]/g, '').trim();
    clean = path.basename(clean);
    clean = clean.replace(/[<>:"/\\|?*]/g, '_');
    clean = clean.replace(/\.{2,}/g, '.');
    clean = clean.replace(/^[.\s]+|[.\s]+$/g, '');
    if (clean.length > 255) {
      const ext = path.extname(clean);
      clean = clean.slice(0, 255 - ext.length) + ext;
    }
    if (!clean.toLowerCase().endsWith('.jar')) {
      clean = `${clean}.jar`;
    }
    return clean;
  }

  public generateAikarFlags(memoryMb: number, isModern: boolean = true): string {
    if (this.nativeCore?.getAikarFlags) {
      try {
        const flags = this.nativeCore.getAikarFlags(memoryMb, isModern);
        if (Array.isArray(flags) && flags.length > 0) {
          return flags.join(' ');
        }
      } catch {}
    }

    const memoryGb = Math.max(1, Math.round(memoryMb / 1024));
    const flags = [
      `-Xms${memoryGb}G`,
      `-Xmx${memoryGb}G`,
      '-XX:+UseG1GC',
      '-XX:+ParallelRefProcEnabled',
      '-XX:MaxGCPauseMillis=200',
      '-XX:+UnlockExperimentalVMOptions',
      '-XX:+DisableExplicitGC',
      '-XX:+AlwaysPreTouch',
      '-XX:G1NewSizePercent=30',
      '-XX:G1MaxNewSizePercent=40',
      '-XX:G1ReservePercent=20',
      '-XX:InitiatingHeapOccupancyPercent=15',
      '-XX:G1MixedGCCountTarget=4',
      '-XX:G1HeapWastePercent=5',
      '-XX:G1MixedGCLiveThresholdPercent=90',
      '-XX:G1RSetUpdatingPauseTimePercent=5',
      '-XX:SurvivorRatio=32',
      '-XX:+PerfDisableSharedMem',
      '-XX:MaxTenuringThreshold=1',
      '-XX:TargetSurvivorRatio=90',
    ];

    if (isModern) {
      flags.push('-XX:+UseStringDeduplication');
      flags.push('-XX:G1SATBBufferEnqueueingThresholdPercent=17');
    }

    flags.push('-Dusing.aikars.flags=https://mcflags.emc.gs');
    flags.push('-Daikars.new.flags=true');

    return flags.join(' ');
  }

  public byedpiArgs(port: number = 10808): string {
    return `-i 127.0.0.1 -p ${port} --split 1 --disorder 3+s --mod-http=h,d --auto=torst --tlsrec 1+s`;
  }

  public validateZeroTierNetworkId(networkId: string): boolean {
    if (this.nativeCore?.validateZerotierIdNapi) {
      try {
        return this.nativeCore.validateZerotierIdNapi(networkId);
      } catch {}
    }
    if (!networkId || typeof networkId !== 'string') return false;
    return /^[0-9a-fA-F]{16}$/.test(networkId.trim());
  }

  public async probeSocks5(ip: string, port: number, timeoutMs: number = 3000): Promise<boolean> {
    if (this.nativeCore?.probeSocks5) {
      try {
        return await this.nativeCore.probeSocks5(ip, port, timeoutMs);
      } catch {}
    }

    return new Promise((resolve) => {
      const socket = new net.Socket();
      let settled = false;

      const finalize = (success: boolean) => {
        if (!settled) {
          settled = true;
          socket.removeAllListeners();
          socket.destroy();
          resolve(success);
        }
      };

      socket.setTimeout(timeoutMs);
      socket.on('connect', () => {
        socket.write(Buffer.from([0x05, 0x01, 0x00]));
      });
      socket.on('data', (data) => {
        finalize(data.length >= 2 && data[0] === 0x05 && data[1] !== 0xff);
      });
      socket.on('timeout', () => finalize(false));
      socket.on('error', () => finalize(false));
      socket.on('close', () => finalize(false));
      socket.connect(port, ip);
    });
  }

  public async scanServerDirectory(dir: string): Promise<ScannedServerInfo> {
    if (this.nativeCore?.scanServerDir) {
      try {
        const jsonStr = this.nativeCore.scanServerDir(dir);
        const parsed = JSON.parse(jsonStr);
        return this.adaptNativeScannedServerInfo(parsed, dir);
      } catch {}
    }
    if (this.resolvedCliPath) {
      try {
        const { stdout } = await execFileAsync(this.resolvedCliPath, ['scan', dir], {
          encoding: 'utf8',
          timeout: 15000,
          windowsHide: true,
        });
        if (stdout.trim()) {
          const parsed = JSON.parse(stdout.trim());
          return this.adaptNativeScannedServerInfo(parsed, dir);
        }
      } catch {}
    }

    return this.scanServerDirectoryFallback(dir);
  }

  private adaptNativeScannedServerInfo(raw: any, requestedDir: string): ScannedServerInfo {
    if (raw && typeof raw.serverDir === 'string' && typeof raw.software === 'string') {
      return raw as ScannedServerInfo;
    }
    const serverDir = String(raw?.rootPath || raw?.root_path || requestedDir);
    const propsObj = raw?.properties && typeof raw.properties === 'object' ? raw.properties : null;
    const rawPropsMap: ServerProperties = propsObj?.raw && typeof propsObj.raw === 'object'
      ? { ...propsObj.raw }
      : (propsObj ? { ...propsObj } : {});
    if (propsObj?.serverPort !== undefined) rawPropsMap['server-port'] = Number(propsObj.serverPort);
    if (propsObj?.maxPlayers !== undefined) rawPropsMap['max-players'] = Number(propsObj.maxPlayers);
    if (propsObj?.onlineMode !== undefined) rawPropsMap['online-mode'] = Boolean(propsObj.onlineMode);
    if (propsObj?.motd !== undefined && propsObj.motd !== null) rawPropsMap['motd'] = String(propsObj.motd);
    if (propsObj?.levelName !== undefined && propsObj.levelName !== null) rawPropsMap['level-name'] = String(propsObj.levelName);

    const coreRaw = typeof raw?.core === 'object' && raw?.core !== null
      ? String(raw.core.unknown || 'vanilla')
      : String(raw?.core || raw?.software || 'vanilla');
    const coreLower = coreRaw.toLowerCase();
    const software: ServerSoftwareType = (['paper', 'purpur', 'folia', 'fabric', 'forge', 'neoforge', 'spigot', 'vanilla'].includes(coreLower)
      ? coreLower
      : 'vanilla') as ServerSoftwareType;
    const version = String(raw?.coreVersion || raw?.core_version || raw?.version || '1.20.4');
    const rawWorlds = Array.isArray(raw?.worlds) ? raw.worlds : [];
    const worlds: string[] = rawWorlds.map((w: any) => (typeof w === 'string' ? w : String(w?.name || 'world')));
    const rawMods = Array.isArray(raw?.mods) ? raw.mods : [];
    const mods: string[] = rawMods.map((m: any) => (typeof m === 'string' ? m : String(m?.fileName || m?.file_name || m?.name || '')));
    const rawPlugins = Array.isArray(raw?.plugins) ? raw.plugins : [];
    const plugins: string[] = rawPlugins.map((p: any) => (typeof p === 'string' ? p : String(p?.fileName || p?.file_name || p?.name || '')));
    const parsedPort = Number(propsObj?.serverPort ?? rawPropsMap['server-port'] ?? raw?.port ?? 25565);
    const port = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 25565;
    const motd = String(propsObj?.motd ?? rawPropsMap['motd'] ?? raw?.motd ?? 'A Minecraft Server');
    const jarName = String(raw?.craftsphereConfig?.jarName || raw?.jarName || raw?.jar_name || 'server.jar');
    const eulaAccepted = Boolean(raw?.eulaAccepted ?? raw?.eula_accepted ?? false);
    const hasEula = raw?.eulaAccepted !== null && raw?.eulaAccepted !== undefined
      ? true
      : fs.existsSync(path.join(serverDir, 'eula.txt'));

    let opsCount = 0;
    let whitelistCount = 0;
    try {
      const opsPath = path.join(serverDir, 'ops.json');
      if (fs.existsSync(opsPath)) {
        const ops = JSON.parse(fs.readFileSync(opsPath, 'utf8'));
        if (Array.isArray(ops)) opsCount = ops.length;
      }
      const wlPath = path.join(serverDir, 'whitelist.json');
      if (fs.existsSync(wlPath)) {
        const wl = JSON.parse(fs.readFileSync(wlPath, 'utf8'));
        if (Array.isArray(wl)) whitelistCount = wl.length;
      }
    } catch {}

    return {
      name: String(raw?.name || path.basename(serverDir) || 'Импортированный сервер'),
      serverDir,
      software,
      version,
      jarName,
      port,
      motd,
      worldsCount: worlds.length,
      worlds,
      modsCount: mods.length,
      mods: mods.filter(Boolean),
      pluginsCount: plugins.length,
      plugins: plugins.filter(Boolean),
      opsCount,
      whitelistCount,
      hasEula,
      eulaAccepted,
      properties: rawPropsMap,
      isValidServer: raw?.isValidServer ?? true,
      errors: Array.isArray(raw?.errors) ? raw.errors : undefined,
      warnings: Array.isArray(raw?.warnings) ? raw.warnings : undefined,
    };
  }

  private async scanServerDirectoryFallback(targetDir: string): Promise<ScannedServerInfo> {
    const resolvedDir = this.validateImportPath(targetDir);
    const files = await fs.promises.readdir(resolvedDir, { withFileTypes: true });

    const jarFiles = files
      .filter((f) => f.isFile() && f.name.toLowerCase().endsWith('.jar'))
      .map((f) => f.name);

    let jarName = '';
    let software: ServerSoftwareType = 'vanilla';
    let version = '1.20.4';

    const preferredJars = jarFiles.filter(
      (j) => !j.toLowerCase().includes('installer') && !j.toLowerCase().includes('sources')
    );

    const paperJar = preferredJars.find((j) => /paper/i.test(j));
    const purpurJar = preferredJars.find((j) => /purpur/i.test(j));
    const fabricJar = preferredJars.find((j) => /fabric/i.test(j));
    const neoforgeJar = preferredJars.find((j) => /neoforge/i.test(j));
    const forgeJar = preferredJars.find((j) => /forge/i.test(j));
    const serverJar = preferredJars.find((j) => /server/i.test(j) || /minecraft/i.test(j));

    if (paperJar) {
      jarName = paperJar;
      software = 'paper';
      const m = paperJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (purpurJar) {
      jarName = purpurJar;
      software = 'purpur';
      const m = purpurJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (fabricJar) {
      jarName = fabricJar;
      software = 'fabric';
      const m = fabricJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (neoforgeJar) {
      jarName = neoforgeJar;
      software = 'neoforge';
      const m = neoforgeJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (forgeJar) {
      jarName = forgeJar;
      software = 'forge';
      const m = forgeJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (serverJar) {
      jarName = serverJar;
      software = 'vanilla';
      const m = serverJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (jarFiles.length > 0) {
      jarName = jarFiles[0];
      software = 'vanilla';
    } else {
      jarName = 'server.jar';
      software = 'vanilla';
    }

    const metaFile = path.join(resolvedDir, 'craftsphere-server.json');
    if (fs.existsSync(metaFile)) {
      try {
        const meta = JSON.parse(await fs.promises.readFile(metaFile, 'utf8'));
        if (meta.software) software = meta.software;
        if (meta.version) version = meta.version;
        if (meta.jarName) jarName = meta.jarName;
      } catch {}
    }

    let port = 25565;
    let motd = 'A Minecraft Server';
    let levelName = 'world';
    const properties: ServerProperties = {};

    const propsFile = path.join(resolvedDir, 'server.properties');
    if (fs.existsSync(propsFile)) {
      try {
        const propsContent = await fs.promises.readFile(propsFile, 'utf8');
        for (const line of propsContent.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const [key, ...vals] = trimmed.split('=');
          const k = key.trim();
          const v = vals.join('=').trim();
          properties[k] = v;

          if (k === 'server-port') {
            const parsed = parseInt(v, 10);
            port = Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : 25565;
          }
          if (k === 'motd') motd = v;
          if (k === 'level-name') levelName = v;
        }
      } catch {}
    }

    const modsDir = path.join(resolvedDir, 'mods');
    const mods: string[] = [];
    if (fs.existsSync(modsDir) && fs.statSync(modsDir).isDirectory()) {
      try {
        const entries = await fs.promises.readdir(modsDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isFile() && entry.name.toLowerCase().endsWith('.jar')) {
            mods.push(entry.name);
          }
        }
      } catch {}
    }

    const pluginsDir = path.join(resolvedDir, 'plugins');
    const plugins: string[] = [];
    if (fs.existsSync(pluginsDir) && fs.statSync(pluginsDir).isDirectory()) {
      try {
        const entries = await fs.promises.readdir(pluginsDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isFile() && entry.name.toLowerCase().endsWith('.jar')) {
            plugins.push(entry.name);
          }
        }
      } catch {}
    }

    const worlds: string[] = [];
    for (const file of files) {
      if (file.isDirectory()) {
        const levelDat = path.join(resolvedDir, file.name, 'level.dat');
        if (fs.existsSync(levelDat)) {
          try {
            if (fs.statSync(levelDat).isFile()) {
              worlds.push(file.name);
            }
          } catch {}
        }
      }
    }
    if (worlds.length === 0 && levelName) {
      worlds.push(levelName);
    }

    let opsCount = 0;
    let whitelistCount = 0;
    try {
      const opsFile = path.join(resolvedDir, 'ops.json');
      if (fs.existsSync(opsFile)) {
        const ops = JSON.parse(await fs.promises.readFile(opsFile, 'utf8'));
        if (Array.isArray(ops)) opsCount = ops.length;
      }
      const wlFile = path.join(resolvedDir, 'whitelist.json');
      if (fs.existsSync(wlFile)) {
        const wl = JSON.parse(await fs.promises.readFile(wlFile, 'utf8'));
        if (Array.isArray(wl)) whitelistCount = wl.length;
      }
    } catch {}

    const eulaFile = path.join(resolvedDir, 'eula.txt');
    const hasEula = fs.existsSync(eulaFile);
    let eulaAccepted = false;
    if (hasEula) {
      try {
        const eulaText = await fs.promises.readFile(eulaFile, 'utf8');
        eulaAccepted = /eula\s*=\s*true/i.test(eulaText);
      } catch {}
    }

    const folderName = path.basename(resolvedDir);

    return {
      name: folderName || 'Импортированный сервер',
      serverDir: resolvedDir,
      software,
      version,
      jarName,
      port,
      motd,
      worldsCount: worlds.length,
      worlds,
      modsCount: mods.length,
      mods,
      pluginsCount: plugins.length,
      plugins,
      opsCount,
      whitelistCount,
      hasEula,
      eulaAccepted,
      properties,
      isValidServer: true,
    };
  }

  public async executeRcon(
    host: string,
    port: number,
    pass: string,
    command: string,
    timeoutMs: number = 5000
  ): Promise<string> {
    const isAuthError = (err: unknown): boolean => {
      const msg = String((err as any)?.message || err || '').toLowerCase();
      return msg.includes('auth') || msg.includes('парол') || msg.includes('password');
    };

    if (this.nativeCore?.rconExecute) {
      try {
        return await this.nativeCore.rconExecute(host, port, pass, command);
      } catch (err) {
        if (isAuthError(err)) throw err;
      }
    }

    return this.executeRconJsFallback(host, port, pass, command, timeoutMs);
  }

  public executeRconJsFallback(
    host: string,
    port: number,
    pass: string,
    command: string,
    timeoutMs: number = 5000
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      let isAuthed = false;
      const authReqId = 1001;
      const cmdReqId = 1002;
      let isSettled = false;

      const cleanup = () => {
        socket.removeAllListeners();
        socket.destroy();
      };

      const timer = setTimeout(() => {
        if (!isSettled) {
          isSettled = true;
          cleanup();
          reject(new Error(`RCON: таймаут ответа сервера (${timeoutMs} мс) для ${host}:${port}`));
        }
      }, timeoutMs);

      socket.on('error', (err) => {
        if (!isSettled) {
          isSettled = true;
          clearTimeout(timer);
          cleanup();
          reject(new Error(`RCON: ошибка сокета (${host}:${port}): ${err.message}`));
        }
      });

      const sendPacket = (id: number, type: number, body: string) => {
        const bodyBuf = Buffer.from(body, 'utf8');
        const length = 4 + 4 + bodyBuf.length + 2;
        const packet = Buffer.alloc(4 + length);

        packet.writeInt32LE(length, 0);
        packet.writeInt32LE(id, 4);
        packet.writeInt32LE(type, 8);
        bodyBuf.copy(packet, 12);
        packet.writeUInt8(0, 12 + bodyBuf.length);
        packet.writeUInt8(0, 13 + bodyBuf.length);

        socket.write(packet);
      };

      let buffer = Buffer.alloc(0);

      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);

        while (buffer.length >= 14) {
          const length = buffer.readInt32LE(0);
          if (buffer.length < 4 + length) break;

          const id = buffer.readInt32LE(4);
          const type = buffer.readInt32LE(8);
          const bodyBuf = buffer.subarray(12, 4 + length - 2);
          const body = bodyBuf.toString('utf8');

          buffer = buffer.subarray(4 + length);

          if (!isAuthed) {
            // ВАЖНО: проверка id === -1 обязана выполняться ДО проверки authReqId / type === 2
            if (id === -1) {
              if (!isSettled) {
                isSettled = true;
                clearTimeout(timer);
                cleanup();
                reject(new Error('RCON: AuthFailed — неверный пароль'));
              }
              return;
            }
            if (id === authReqId && type === 2) {
              isAuthed = true;
              sendPacket(cmdReqId, 2, command);
            }
          } else {
            if (id === cmdReqId) {
              if (!isSettled) {
                isSettled = true;
                clearTimeout(timer);
                cleanup();
                resolve(body);
              }
              return;
            }
          }
        }
      });

      socket.connect(port, host, () => {
        sendPacket(authReqId, 3, pass);
      });
    });
  }

  public getProcessMetrics(pid: number): { cpuPercent: number; memoryMb: number; uptimeSecs: number } | null {
    if (!pid || !this.nativeCore?.getProcessMetricsNapi) return null;
    try {
      const jsonStr = this.nativeCore.getProcessMetricsNapi(pid);
      const parsed = JSON.parse(jsonStr);
      if (parsed && typeof parsed === 'object') {
        const memoryMb = Number(parsed.memoryMb ?? (parsed.memoryBytes ? parsed.memoryBytes / (1024 * 1024) : 0));
        const cpuPercent = Number(parsed.cpuPercent ?? 0);
        const uptimeSecs = Number(parsed.uptimeSeconds ?? parsed.uptimeSecs ?? 0);
        if (Number.isFinite(memoryMb) && memoryMb >= 0) {
          return {
            cpuPercent: Number.isFinite(cpuPercent) ? Math.min(100, Math.max(0, Math.round(cpuPercent))) : 0,
            memoryMb: Math.round(memoryMb),
            uptimeSecs: Number.isFinite(uptimeSecs) ? Math.max(0, Math.round(uptimeSecs)) : 0,
          };
        }
      }
    } catch {}
    return null;
  }

  public parseTpsFromLogLine(line: string): number | null {
    if (this.nativeCore?.parseTpsFromLogLineNapi) {
      try {
        const raw = this.nativeCore.parseTpsFromLogLineNapi(line);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { tps1m?: number };
        if (typeof parsed?.tps1m === 'number' && Number.isFinite(parsed.tps1m) && parsed.tps1m > 0) {
          return Math.min(20, Math.round(parsed.tps1m * 100) / 100);
        }
      } catch {}
    }
    const m = line.match(/TPS from last 1m, 5m, 15m:\s*\*?(\d+(?:\.\d+)?)/i);
    if (m) {
      const val = parseFloat(m[1]);
      if (Number.isFinite(val) && val > 0) return Math.min(20, Math.round(val * 100) / 100);
    }
    return null;
  }

  public parseMsptFromLogLine(line: string): { avgMspt: number; effectiveTps: number } | null {
    if (this.nativeCore?.parseMsptFromLogLineNapi) {
      try {
        const raw = this.nativeCore.parseMsptFromLogLineNapi(line);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { avgMspt?: number; effectiveTps?: number };
        if (typeof parsed?.avgMspt === 'number' && Number.isFinite(parsed.avgMspt)) {
          return {
            avgMspt: Math.round(parsed.avgMspt * 100) / 100,
            effectiveTps: typeof parsed.effectiveTps === 'number' ? Math.min(20, Math.round(parsed.effectiveTps * 100) / 100) : Math.min(20, 1000 / Math.max(50, parsed.avgMspt)),
          };
        }
      } catch {}
    }
    return null;
  }

  public parseOverloadFromLogLine(line: string): { estimatedMspt: number; estimatedTps: number } | null {
    if (this.nativeCore?.parseOverloadFromLogLineNapi) {
      try {
        const raw = this.nativeCore.parseOverloadFromLogLineNapi(line);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { estimatedMspt?: number; estimatedTps?: number };
        if (typeof parsed?.estimatedTps === 'number' && Number.isFinite(parsed.estimatedTps)) {
          return {
            estimatedMspt: Math.round((parsed.estimatedMspt ?? 50) * 100) / 100,
            estimatedTps: Math.max(0.1, Math.min(20, Math.round(parsed.estimatedTps * 100) / 100)),
          };
        }
      } catch {}
    }
    const m = line.match(/Running\s+(\d+)ms\s+or\s+(\d+)\s+ticks\s+behind/i);
    if (m) {
      const msBehind = parseInt(m[1], 10);
      const ticksBehind = parseInt(m[2], 10);
      if (ticksBehind > 0 && msBehind > 0) {
        const estimatedMspt = 50 + msBehind / ticksBehind;
        return {
          estimatedMspt: Math.round(estimatedMspt * 100) / 100,
          estimatedTps: Math.max(0.1, Math.min(20, Math.round((1000 / estimatedMspt) * 100) / 100)),
        };
      }
    }
    return null;
  }

  public isBotEngineAvailable(): boolean {
    return Boolean(this.nativeCore?.botSpawnNapi);
  }

  public async botSpawn(config: RustBotSpawnConfig): Promise<string> {
    if (!this.nativeCore?.botSpawnNapi) {
      throw new Error('Нативный модуль Rust (craft-sphere-rust.node) не загружен — запуск реальных ботов недоступен.');
    }
    const id = await this.nativeCore.botSpawnNapi(JSON.stringify(config));
    return String(id);
  }

  public async botList(): Promise<RustBotStatus[]> {
    if (!this.nativeCore?.botListNapi) return [];
    const raw = await this.nativeCore.botListNapi();
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? (parsed as RustBotStatus[]) : [];
  }

  public async botGetState(botId: string): Promise<RustBotStatus> {
    if (!this.nativeCore?.botGetStateNapi) {
      throw new Error('Нативный модуль Rust не загружен.');
    }
    const raw = await this.nativeCore.botGetStateNapi(botId);
    return (typeof raw === 'string' ? JSON.parse(raw) : raw) as RustBotStatus;
  }

  public async botTeleport(botId: string, x: number, y: number, z: number): Promise<void> {
    if (!this.nativeCore?.botTeleportNapi) {
      throw new Error('Нативный модуль Rust не загружен.');
    }
    await this.nativeCore.botTeleportNapi(botId, x, y, z);
  }

  public async botMove(botId: string, dx: number, dy: number, dz: number, yaw?: number, pitch?: number): Promise<void> {
    if (!this.nativeCore?.botMoveNapi) {
      throw new Error('Нативный модуль Rust не загружен.');
    }
    await this.nativeCore.botMoveNapi(botId, dx, dy, dz, yaw, pitch);
  }

  public async botSendChat(botId: string, message: string): Promise<void> {
    if (!this.nativeCore?.botSendChatNapi) {
      throw new Error('Нативный модуль Rust не загружен.');
    }
    await this.nativeCore.botSendChatNapi(botId, message);
  }

  public async botStop(botId: string): Promise<boolean> {
    if (!this.nativeCore?.botStopNapi) {
      return false;
    }
    const res = await this.nativeCore.botStopNapi(botId);
    return res === undefined ? true : Boolean(res);
  }

  public getNativeCore(): NativeRustCore | null {
    return this.nativeCore;
  }

  public async createBackup(
    sourceDir: string,
    destinationDir: string,
    options?: { customName?: string; excludeBackupsDir?: boolean; backupType?: BackupType }
  ): Promise<{ name: string; fileName: string; filePath: string; sizeBytes: number; timestamp: number }> {
    const resolvedSrc = path.resolve(sourceDir);
    const resolvedDst = path.resolve(destinationDir);
    await fs.promises.mkdir(resolvedDst, { recursive: true });

    const excludeBackups = options?.excludeBackupsDir ?? true;

    // 1. Приоритет: нативный Rust N-API createBackupNapi (без спавна CLI)
    if (this.nativeCore?.createBackupNapi) {
      try {
        const optionsJson = JSON.stringify({
          backupType: options?.backupType || 'world_only',
          excludeBackupsDir: excludeBackups,
          ...(options?.customName ? { customName: options.customName } : {}),
        });
        const stdout = this.nativeCore.createBackupNapi(resolvedSrc, resolvedDst, optionsJson);
        const meta = JSON.parse(stdout) as {
          name: string;
          file_name: string;
          file_path: string;
          size_bytes: number;
          timestamp: number;
        };
        if (meta?.file_path && fs.existsSync(meta.file_path)) {
          const stats = await fs.promises.stat(meta.file_path);
          return {
            name: meta.name,
            fileName: meta.file_name,
            filePath: meta.file_path,
            sizeBytes: stats.size,
            timestamp: meta.timestamp,
          };
        }
      } catch {}
    }

    // 2. Резерв: нативный Rust CLI (assets/bin/craft-sphere-cli.exe)
    if (this.resolvedCliPath) {
      try {
        const cliArgs = ['backup-create', resolvedSrc, resolvedDst];
        if (options?.backupType) {
          cliArgs.push('--type', options.backupType);
        }
        cliArgs.push(excludeBackups ? '--exclude-backups' : '--include-backups');
        if (options?.customName) {
          cliArgs.push('--name', options.customName);
        }
        const { stdout } = await execFileAsync(this.resolvedCliPath, cliArgs, {
          encoding: 'utf8',
          timeout: 120000,
          windowsHide: true,
        });
        const meta = JSON.parse(stdout.trim()) as {
          name: string;
          file_name: string;
          file_path: string;
          size_bytes: number;
          timestamp: number;
        };
        if (meta?.file_path && fs.existsSync(meta.file_path)) {
          const stats = await fs.promises.stat(meta.file_path);
          return {
            name: meta.name,
            fileName: meta.file_name,
            filePath: meta.file_path,
            sizeBytes: stats.size,
            timestamp: meta.timestamp,
          };
        }
      } catch {}
    }

    // 2. Встроенный ZIP-архиватор на базе node:zlib (deflate + CRC32)
    const timestamp = Math.floor(Date.now() / 1000);
    const safeBaseName = options?.customName
      ? options.customName.replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/\.zip$/i, '')
      : `backup_${new Date(timestamp * 1000).toISOString().slice(0, 10)}_${timestamp}`;
    const fileName = `${safeBaseName}.zip`;
    const filePath = path.join(resolvedDst, fileName);

    const centralRecords: Buffer[] = [];
    let offset = 0;

    const handle = await fs.promises.open(filePath, 'w');
    try {
      const walk = async (dir: string) => {
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          const relPosix = path.relative(resolvedSrc, full).replace(/\\/g, '/');
          if (shouldExcludeBackupPath(relPosix)) continue;

          if (entry.isDirectory()) {
            await walk(full);
          } else if (entry.isFile()) {
            const raw = await fs.promises.readFile(full);
            const stats = await fs.promises.stat(full);
            const { dosTime, dosDate } = toDosDateTime(stats.mtime);
            const crc = computeCrc32(raw);
            const deflated = deflateRawSync(raw);
            const useDeflate = deflated.length < raw.length;
            const payload = useDeflate ? deflated : raw;
            const method = useDeflate ? 8 : 0;

            const nameBuf = Buffer.from(relPosix, 'utf8');
            const localHeader = Buffer.alloc(30 + nameBuf.length);
            localHeader.writeUInt32LE(0x04034b50, 0);
            localHeader.writeUInt16LE(20, 4); // version needed
            localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
            localHeader.writeUInt16LE(method, 8);
            localHeader.writeUInt16LE(dosTime, 10);
            localHeader.writeUInt16LE(dosDate, 12);
            localHeader.writeUInt32LE(crc, 14);
            localHeader.writeUInt32LE(payload.length, 18);
            localHeader.writeUInt32LE(raw.length, 22);
            localHeader.writeUInt16LE(nameBuf.length, 26);
            localHeader.writeUInt16LE(0, 28);
            nameBuf.copy(localHeader, 30);

            await handle.write(localHeader);
            if (payload.length > 0) {
              await handle.write(payload);
            }

            const cdHeader = Buffer.alloc(46 + nameBuf.length);
            cdHeader.writeUInt32LE(0x02014b50, 0);
            cdHeader.writeUInt16LE(20, 4); // version made by
            cdHeader.writeUInt16LE(20, 6); // version needed
            cdHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
            cdHeader.writeUInt16LE(method, 10);
            cdHeader.writeUInt16LE(dosTime, 12);
            cdHeader.writeUInt16LE(dosDate, 14);
            cdHeader.writeUInt32LE(crc, 16);
            cdHeader.writeUInt32LE(payload.length, 20);
            cdHeader.writeUInt32LE(raw.length, 24);
            cdHeader.writeUInt16LE(nameBuf.length, 28);
            cdHeader.writeUInt16LE(0, 30);
            cdHeader.writeUInt16LE(0, 32);
            cdHeader.writeUInt16LE(0, 34);
            cdHeader.writeUInt16LE(0, 36);
            cdHeader.writeUInt32LE(0, 38);
            cdHeader.writeUInt32LE(offset, 42);
            nameBuf.copy(cdHeader, 46);
            centralRecords.push(cdHeader);

            offset += localHeader.length + payload.length;
          }
        }
      };

      await walk(resolvedSrc);

      const cdStart = offset;
      let cdSize = 0;
      for (const rec of centralRecords) {
        await handle.write(rec);
        cdSize += rec.length;
      }

      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(0, 4);
      eocd.writeUInt16LE(0, 6);
      eocd.writeUInt16LE(centralRecords.length, 8);
      eocd.writeUInt16LE(centralRecords.length, 10);
      eocd.writeUInt32LE(cdSize, 12);
      eocd.writeUInt32LE(cdStart, 16);
      eocd.writeUInt16LE(0, 20);
      await handle.write(eocd);
    } finally {
      await handle.close();
    }

    const stats = await fs.promises.stat(filePath);
    return {
      name: safeBaseName,
      fileName,
      filePath,
      sizeBytes: stats.size,
      timestamp,
    };
  }

  // Статические методы для удобства
  public static isAvailable(): boolean {
    return RustBridge.getInstance().isAvailable();
  }

  public static validateRoomCode(code: string): boolean {
    return RustBridge.getInstance().validateRoomCode(code);
  }

  public static generateRoomCode(): string {
    return RustBridge.getInstance().generateRoomCode();
  }

  public static validateImportPath(targetPath: string): string {
    return RustBridge.getInstance().validateImportPath(targetPath);
  }

  public static sanitizeJarFilename(name: string): string {
    return RustBridge.getInstance().sanitizeJarFilename(name);
  }

  public static generateAikarFlags(memoryMb: number, isModern: boolean = true): string {
    return RustBridge.getInstance().generateAikarFlags(memoryMb, isModern);
  }

  public static byedpiArgs(port: number = 10808): string {
    return RustBridge.getInstance().byedpiArgs(port);
  }
}

// Экспорт вспомогательных функций и синглтона
export const rustBridge = RustBridge.getInstance();
export const isAvailable = () => rustBridge.isAvailable();
export const validateRoomCode = (code: string) => rustBridge.validateRoomCode(code);
export const generateRoomCode = () => rustBridge.generateRoomCode();
export const validateImportPath = (path: string) => rustBridge.validateImportPath(path);
export const sanitizeJarFilename = (name: string) => rustBridge.sanitizeJarFilename(name);
export const generateAikarFlags = (mem: number, modern = true) => rustBridge.generateAikarFlags(mem, modern);
export const byedpiArgs = (port = 10808) => rustBridge.byedpiArgs(port);

// Алиасы для обратной совместимости
export const validatePath = validateImportPath;
export const sanitizeJar = sanitizeJarFilename;
export const getAikarFlags = (mem: number, modern = true) => rustBridge.generateAikarFlags(mem, modern).split(' ');
export const scanServerDirectory = (dir: string) => rustBridge.scanServerDirectory(dir);
export const executeRcon = (h: string, p: number, pw: string, cmd: string, to?: number) => rustBridge.executeRcon(h, p, pw, cmd, to);

export default RustBridge;
