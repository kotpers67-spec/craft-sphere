import { spawn, execFile, type ChildProcess } from 'node:child_process';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import type {
  ServerStatus,
  ServerMetrics,
  Player,
  ServerProperties,
  ServerSoftwareType,
  ServerStartError,
} from '@craft-sphere/shared';
import {
  getRequiredJavaVersion,
  resolveJavaExecutable,
  generateAikarFlags,
  parseMemoryMb,
} from './java-runtime.js';
import { RconClient } from './rcon-client.js';
import { rustBridge } from './services/rust-bridge.js';

const NUMERIC_PROPERTY_KEYS = new Set<string>([
  'server-port',
  'max-players',
  'view-distance',
  'simulation-distance',
  'spawn-protection',
  'query.port',
  'rcon.port',
  'max-world-size',
  'max-tick-time',
  'player-idle-timeout',
  'network-compression-threshold',
  'rate-limit',
  'function-permission-level',
  'op-permission-level',
  'entity-broadcast-range-percentage',
  'max-chained-neighbor-updates',
  'pause-when-empty-seconds',
]);

const BOOLEAN_PROPERTY_KEYS = new Set<string>([
  'pvp',
  'online-mode',
  'white-list',
  'enforce-whitelist',
  'allow-flight',
  'allow-nether',
  'enable-command-block',
  'enable-query',
  'enable-rcon',
  'enable-status',
  'enable-jmx-monitoring',
  'enforce-secure-profile',
  'force-gamemode',
  'generate-structures',
  'hardcore',
  'hide-online-players',
  'log-ips',
  'prevent-proxy-connections',
  'require-resource-pack',
  'spawn-animals',
  'spawn-monsters',
  'spawn-npcs',
  'sync-chunk-writes',
  'use-native-transport',
  'accepts-transfers',
  'broadcast-console-to-ops',
  'broadcast-rcon-to-ops',
]);

export interface ServerMetadata {
  software: ServerSoftwareType;
  gameVersion: string;
  javaVersion: number;
  build?: string;
  jarName?: string;
  installedAt?: string;
}

export class ServerManager extends EventEmitter {
  private process: ChildProcess | null = null;
  private status: ServerStatus = 'offline';
  private serverDir: string;
  private jarName: string;
  private maxMemory: string;
  private startTime: number = 0;
  private logBuffer: string[] = [];
  private maxLogBufferSize = 500;
  private playersOnline: Map<string, Player> = new Map();
  private cpuThreads?: number;
  private stopKillTimeout: NodeJS.Timeout | null = null;
  private isRestarting: boolean = false;
  private stdoutLineBuffer: string = '';
  private stderrLineBuffer: string = '';
  private lastError: ServerStartError | null = null;
  private startLogIndex: number = 0;
  private measuredTps: number | null = null;
  private measuredMspt: number | null = null;

  constructor(serverDir?: string, jarName: string = 'server.jar', maxMemory: string = '4G') {
    super();
    this.serverDir = serverDir || path.resolve(process.cwd(), 'server');
    this.jarName = jarName;
    this.maxMemory = maxMemory;
    this.ensureServerDirectories();
  }

  public getServerDir(): string {
    return this.serverDir;
  }

  public setCpuThreads(threads?: number): void {
    this.cpuThreads = threads;
  }

  public getCpuThreads(): number | undefined {
    return this.cpuThreads;
  }

  public setJarName(jarName: string): void {
    if (jarName && jarName.trim()) {
      this.jarName = jarName.trim();
    }
  }

  public switchServerDir(newDir: string, newJarName?: string): void {
    if (this.status !== 'offline') {
      throw new Error('Нельзя переключить рабочий каталог сервера во время его работы.');
    }
    this.serverDir = path.resolve(newDir);
    this.ensureServerDirectories();

    if (newJarName && newJarName.trim()) {
      this.jarName = newJarName.trim();
      return;
    }

    const meta = this.readMetadata();
    if (meta?.jarName && fs.existsSync(path.join(this.serverDir, meta.jarName))) {
      this.jarName = meta.jarName;
      return;
    }

    if (fs.existsSync(path.join(this.serverDir, 'server.jar'))) {
      this.jarName = 'server.jar';
      return;
    }

    try {
      const jars = fs
        .readdirSync(this.serverDir)
        .filter((f) => f.toLowerCase().endsWith('.jar') && !/installer|sources/i.test(f));
      this.jarName = jars[0] || 'server.jar';
    } catch {
      this.jarName = 'server.jar';
    }
  }

  public getStatus(): ServerStatus {
    return this.status;
  }

  public getLastError(): ServerStartError | null {
    return this.lastError;
  }

  private diagnoseCrash(exitCode: number | null, errorMsg?: string): ServerStartError {
    const recent = this.logBuffer.slice(this.startLogIndex);
    const tail = recent.slice(-12);
    const joined = recent.join('\n');
    const timestamp = new Date().toISOString();

    const mcJavaReqMatch = joined.match(
      /Minecraft\s+(\d+\.\d+(?:\.\d+)?)\s+requires\s+(?:running\s+the\s+server\s+with\s+)?Java\s+(\d+)/i
    );
    const genericJavaReqMatch = joined.match(
      /(?:requires|needs|must use)\s+(?:running.*?with\s+)?Java\s+(\d+)/i
    );

    if (
      mcJavaReqMatch ||
      genericJavaReqMatch ||
      /UnsupportedClassVersionError|compiled by a more recent version of the Java Runtime|Unsupported Java detected|Only up to Java \d+ is supported/i.test(joined)
    ) {
      const detectedMcVer = mcJavaReqMatch?.[1] || this.getVersion();
      const parsedReqJava = Number(mcJavaReqMatch?.[2] || genericJavaReqMatch?.[1] || 0);
      const reqJava: 8 | 17 | 21 =
        parsedReqJava >= 21 ? 21 : parsedReqJava >= 17 ? 17 : parsedReqJava === 8 ? 8 : getRequiredJavaVersion(detectedMcVer);

      if (mcJavaReqMatch?.[1] && mcJavaReqMatch[1] !== this.getVersion()) {
        this.writeMetadata({
          software: this.detectSoftware(),
          gameVersion: detectedMcVer,
          javaVersion: reqJava,
        });
      }

      return {
        title: `Требуется Java ${reqJava}`,
        message: `Ядро Minecraft ${detectedMcVer} требует Java ${reqJava} или выше, но сервер был запущен на несовместимой версии Java.`,
        solutions: [
          `Нажмите «Скачать Java ${reqJava}» ниже — CraftSphere установит нужную версию автоматически.`,
          'После установки нажмите «Запустить» снова.',
        ],
        logTail: tail,
        missingJavaVersion: reqJava,
        timestamp,
      };
    }

    if (/Could not reserve enough space|OutOfMemoryError|Invalid maximum heap size|Error occurred during initialization of VM/i.test(joined)) {
      return {
        title: 'Недостаточно оперативной памяти (RAM) для Java',
        message: `Не удалось выделить ${this.maxMemory} оперативной памяти при запуске сервера.`,
        solutions: [
          'Откройте «Настройки» и уменьшите выделенную память (например, с 4G до 2G).',
          'Закройте тяжёлые фоновые программы (браузер, игры) и повторите запуск.',
        ],
        logTail: tail,
        timestamp,
      };
    }

    if (/FAILED TO BIND TO PORT|Address already in use|BindException/i.test(joined)) {
      return {
        title: 'Порт сервера уже занят',
        message: 'Другой сервер Minecraft или программа уже использует выбранный порт.',
        solutions: [
          'Остановите второй запущенный процесс Java в Диспетчере задач.',
          'Либо измените server-port (например, на 25566) во вкладке «Настройки».',
        ],
        logTail: tail,
        timestamp,
      };
    }

    if (/Invalid or corrupt jarfile|no main manifest attribute|Unable to access jarfile/i.test(joined)) {
      return {
        title: 'Повреждён или несовместим файл ядра',
        message: `Не удалось запустить файл ${this.jarName}: архив повреждён или это установщик.`,
        solutions: [
          'Откройте вкладку «Ядра и Версии» и скачайте ядро заново.',
          'Если используете Forge/NeoForge — дождитесь завершения установки серверных библиотек.',
        ],
        logTail: tail,
        timestamp,
      };
    }

    if (/MissingModsException|ModResolutionException|Incompatible mod set|Requires mod|MixinApplyError/i.test(joined)) {
      return {
        title: 'Конфликт или нехватка модов',
        message: 'Сервер не смог запуститься из-за ошибки зависимостей или несовместимости модов.',
        solutions: [
          'Откройте «Моды и Плагины» → «Установленные» и проверьте недавно добавленные моды.',
          'Убедитесь, что моды подходят под выбранное ядро и версию Minecraft, а также установлены библиотеки (Fabric API / Architectury и др.).',
        ],
        logTail: tail,
        timestamp,
      };
    }

    if (/You need to agree to the EULA/i.test(joined)) {
      return {
        title: 'Не принято лицензионное соглашение EULA',
        message: 'Minecraft требует eula=true в файле eula.txt.',
        solutions: [
          'Проверьте права на запись в папку сервера и повторите запуск (CraftSphere автоматически записывает eula=true).',
        ],
        logTail: tail,
        timestamp,
      };
    }

    return {
      title: `Сервер аварийно завершился (код ${exitCode ?? 'unknown'})`,
      message: errorMsg || 'Процесс Java остановился до полной загрузки сервера.',
      solutions: [
        'Проверьте последние строки ошибки в консоли ниже.',
        'Убедитесь, что ядро и моды соответствуют одной версии Minecraft и установлена нужная Java.',
        'При необходимости переустановите ядро во вкладке «Ядра и Версии».',
      ],
      logTail: tail,
      timestamp,
    };
  }

  public adoptRunningPort(): void {
    if (this.status === 'offline') {
      this.status = 'online';
      this.appendLog('[CraftSphere] Обнаружен активный сервер Minecraft на порту. Статус синхронизирован на Online.');
      this.emit('status', this.status);
    }
  }

  public setStatus(newStatus: ServerStatus): void {
    this.status = newStatus;
    this.emit('status', this.status);
  }

  public getLocalLanIp(): string {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      const ifaceList = interfaces[name];
      if (!ifaceList) continue;
      for (const iface of ifaceList) {
        if ((iface.family === 'IPv4' || (iface.family as any) === 4) && !iface.internal) {
          if (!iface.address.startsWith('169.254.') && iface.address !== '127.0.0.1') {
            return iface.address;
          }
        }
      }
    }
    return '127.0.0.1';
  }

  public getOnlineMode(): boolean {
    const props = this.readProperties();
    return Boolean(props['online-mode']);
  }

  public setOnlineMode(enabled: boolean): void {
    const props = this.readProperties();
    props['online-mode'] = enabled;
    this.writeProperties(props);
  }

  public getRecentLogs(): string[] {
    return [...this.logBuffer];
  }

  public getOnlinePlayers(): Player[] {
    return Array.from(this.playersOnline.values());
  }

  public setMaxMemory(mem: string): void {
    this.maxMemory = mem;
  }

  public getMaxMemory(): string {
    return this.maxMemory;
  }

  private getMetadataPath(): string {
    return path.join(this.serverDir, 'craftsphere-server.json');
  }

  public readMetadata(): ServerMetadata | null {
    const metaPath = this.getMetadataPath();
    if (!fs.existsSync(metaPath)) return null;
    try {
      const content = fs.readFileSync(metaPath, 'utf8');
      return JSON.parse(content) as ServerMetadata;
    } catch (err) {
      console.error('[ServerManager] Ошибка чтения craftsphere-server.json:', err);
      return null;
    }
  }

  public writeMetadata(meta: Partial<ServerMetadata>): void {
    const metaPath = this.getMetadataPath();
    try {
      const existing = this.readMetadata() || {
        software: this.detectSoftware(),
        gameVersion: '1.20.4',
        javaVersion: 21,
      };
      const updated: ServerMetadata = {
        ...existing,
        ...meta,
        installedAt: meta.installedAt || existing.installedAt || new Date().toISOString(),
      };
      fs.writeFileSync(metaPath, JSON.stringify(updated, null, 2), 'utf8');
    } catch (err) {
      console.error('[ServerManager] Ошибка сохранения craftsphere-server.json:', err);
    }
  }

  public getVersion(): string {
    // Единый приоритет источников (совпадает с detectSoftware):
    // 1. Метаданные из craftsphere-server.json
    const meta = this.readMetadata();
    if (meta?.gameVersion) return meta.gameVersion;

    // 2. Реальный файл version_history.json установленного ядра (Paper / Purpur / Spigot)
    const versionHistoryPath = path.join(this.serverDir, 'version_history.json');
    if (fs.existsSync(versionHistoryPath)) {
      try {
        const vh = JSON.parse(fs.readFileSync(versionHistoryPath, 'utf8'));
        const curVer = typeof vh.currentVersion === 'string' ? vh.currentVersion : '';
        const m = curVer.match(/MC:\s*(\d+\.\d+(?:\.\d+)?)/i) || curVer.match(/(\d+\.\d+(?:\.\d+)?)/);
        if (m) return m[1];
      } catch {}
    }

    // 3. Папка versions/<ver> (сортировка от новой к старой) или cache/mojang_<ver>.jar
    try {
      const versionsDir = path.join(this.serverDir, 'versions');
      if (fs.existsSync(versionsDir)) {
        const dirs = fs
          .readdirSync(versionsDir)
          .filter((d) => /^\d+\.\d+(?:\.\d+)?$/.test(d))
          .sort((a, b) => {
            const pa = a.split('.').map(Number);
            const pb = b.split('.').map(Number);
            for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
              if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
            }
            return 0;
          });
        if (dirs.length > 0) return dirs[0];
      }
      const cacheDir = path.join(this.serverDir, 'cache');
      if (fs.existsSync(cacheDir)) {
        for (const f of fs.readdirSync(cacheDir)) {
          const m = f.match(/^mojang_(\d+\.\d+(?:\.\d+)?)\.jar$/i);
          if (m) return m[1];
        }
      }
    } catch {}

    // 4. Из имени jar
    const jarMatch = this.jarName.match(/(\d+\.\d+(?:\.\d+)?)/);
    if (jarMatch) return jarMatch[1];

    return '1.20.4';
  }

  public detectSoftware(): ServerSoftwareType {
    // 1. Приоритет: метаданные из craftsphere-server.json
    const meta = this.readMetadata();
    if (meta?.software) return meta.software;

    // 2. Проверяем реальный version_history.json
    const versionHistoryPath = path.join(this.serverDir, 'version_history.json');
    if (fs.existsSync(versionHistoryPath)) {
      try {
        const vh = JSON.parse(fs.readFileSync(versionHistoryPath, 'utf8'));
        const curVer = typeof vh.currentVersion === 'string' ? vh.currentVersion : '';
        if (/purpur/i.test(curVer)) return 'purpur';
        if (/paper/i.test(curVer)) return 'paper';
        if (/spigot/i.test(curVer)) return 'spigot';
      } catch {}
    }

    // 2. Проверяем файловые маркеры ядер на диске
    if (
      fs.existsSync(path.join(this.serverDir, 'config', 'paper-global.yml')) ||
      fs.existsSync(path.join(this.serverDir, 'paper.yml')) ||
      fs.existsSync(path.join(this.serverDir, '.paper-remapped')) ||
      fs.existsSync(path.join(this.serverDir, 'libraries', 'io', 'papermc'))
    ) {
      return 'paper';
    }
    if (fs.existsSync(path.join(this.serverDir, 'purpur.yml'))) return 'purpur';
    if (
      fs.existsSync(path.join(this.serverDir, '.fabric')) ||
      fs.existsSync(path.join(this.serverDir, 'fabric-server-launch.jar'))
    ) {
      return 'fabric';
    }
    if (fs.existsSync(path.join(this.serverDir, 'libraries', 'net', 'neoforged'))) return 'neoforge';
    if (fs.existsSync(path.join(this.serverDir, 'libraries', 'net', 'minecraftforge'))) return 'forge';
    if (fs.existsSync(path.join(this.serverDir, 'spigot.yml')) || fs.existsSync(path.join(this.serverDir, 'bukkit.yml'))) {
      return 'spigot';
    }

    // 4. По имени jar-файла
    const jar = this.jarName.toLowerCase();
    if (jar.includes('purpur')) return 'purpur';
    if (jar.includes('paper')) return 'paper';
    if (jar.includes('fabric')) return 'fabric';
    if (jar.includes('neoforge')) return 'neoforge';
    if (jar.includes('forge')) return 'forge';
    return 'vanilla';
  }

  private ensureServerDirectories(): void {
    if (!fs.existsSync(this.serverDir)) {
      fs.mkdirSync(this.serverDir, { recursive: true });
    }
    const modsDir = path.join(this.serverDir, 'mods');
    const pluginsDir = path.join(this.serverDir, 'plugins');
    const backupsDir = path.join(this.serverDir, 'backups');
    if (!fs.existsSync(modsDir)) fs.mkdirSync(modsDir, { recursive: true });
    if (!fs.existsSync(pluginsDir)) fs.mkdirSync(pluginsDir, { recursive: true });
    if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });

    this.ensureEula();
  }

  public ensureEula(): void {
    const eulaPath = path.join(this.serverDir, 'eula.txt');
    try {
      const content = '# Generated by CraftSphere\neula=true\n';
      fs.writeFileSync(eulaPath, content, 'utf8');
    } catch (err) {
      console.error('[ServerManager] Не удалось обновить eula.txt:', err);
    }
  }

  public ensureSafeServerProperties(): void {
    try {
      const props = this.readProperties();
      let changed = false;
      if (props['online-mode'] === undefined) {
        props['online-mode'] = false;
        changed = true;
      }
      // Не перезаписываем enforce-secure-profile принудительно — уважаем выбор администратора
      if (changed) {
        this.writeProperties(props);
      }
    } catch (err) {
      console.error('[ServerManager] Ошибка валидации server.properties:', err);
    }
  }

  public readProperties(): ServerProperties {
    const propPath = path.join(this.serverDir, 'server.properties');
    const result: ServerProperties = {
      'server-port': 25565,
      'max-players': 20,
      gamemode: 'survival',
      difficulty: 'normal',
      pvp: true,
      'online-mode': false, // По умолчанию оффлайн-режим для входа с TLauncher/любых лаунчеров без ошибки сессии
      'white-list': false,
      motd: 'CraftSphere Minecraft Server',
      'level-name': 'world',
    };

    if (!fs.existsSync(propPath)) {
      this.writeProperties(result);
      return result;
    }

    try {
      const content = fs.readFileSync(propPath, 'utf8');
      const lines = content.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        const rawVal = trimmed.slice(eqIdx + 1).trim();

        if (BOOLEAN_PROPERTY_KEYS.has(key) || rawVal === 'true' || rawVal === 'false') {
          if (rawVal === 'true') result[key] = true;
          else if (rawVal === 'false') result[key] = false;
          else result[key] = rawVal;
        } else if (NUMERIC_PROPERTY_KEYS.has(key) && /^-?\d+$/.test(rawVal)) {
          result[key] = Number(rawVal);
        } else {
          result[key] = rawVal;
        }
      }
    } catch (err) {
      console.error('[ServerManager] Ошибка чтения server.properties:', err);
    }

    return result;
  }

  public writeProperties(props: ServerProperties): void {
    const propPath = path.join(this.serverDir, 'server.properties');
    try {
      let output = '# Minecraft server properties\n# Modified by CraftSphere\n';
      for (const [key, value] of Object.entries(props)) {
        if (/[\r\n=\0]/.test(key) || !key.trim()) {
          throw new Error(`Некорректный ключ server.properties: ${JSON.stringify(key)}`);
        }
        const safeVal = String(value ?? '').replace(/[\r\n\0]/g, ' ');
        output += `${key.trim()}=${safeVal}\n`;
      }
      fs.writeFileSync(propPath, output, 'utf8');
    } catch (err) {
      console.error('[ServerManager] Ошибка сохранения server.properties:', err);
    }
  }

  private clearStopKillTimeout(): void {
    if (this.stopKillTimeout) {
      clearTimeout(this.stopKillTimeout);
      this.stopKillTimeout = null;
    }
  }

  private findModLoaderArgsFile(): string | null {
    const argsFileName = process.platform === 'win32' ? 'win_args.txt' : 'unix_args.txt';
    const baseDirs = [
      path.join(this.serverDir, 'libraries', 'net', 'minecraftforge', 'forge'),
      path.join(this.serverDir, 'libraries', 'net', 'neoforged', 'neoforge'),
    ];
    for (const baseDir of baseDirs) {
      if (!fs.existsSync(baseDir)) continue;
      try {
        const entries = fs.readdirSync(baseDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const candidate = path.join(baseDir, entry.name, argsFileName);
          if (fs.existsSync(candidate)) {
            return path.relative(this.serverDir, candidate);
          }
        }
      } catch {}
    }
    return null;
  }

  private isPortInUse(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const sock = net.createConnection({ host: '127.0.0.1', port, timeout: 400 }, () => {
        sock.destroy();
        resolve(true);
      });
      sock.on('error', () => resolve(false));
      sock.on('timeout', () => {
        sock.destroy();
        resolve(false);
      });
    });
  }

  private isStartingLock: boolean = false;

  public async start(): Promise<{ success: boolean; message: string }> {
    if (this.isStartingLock || this.status === 'online' || this.status === 'starting' || this.status === 'stopping') {
      return { success: false, message: 'Сервер уже запускается, останавливается или запущен.' };
    }
    this.isStartingLock = true;
    try {
      return await this.startInternal();
    } finally {
      this.isStartingLock = false;
    }
  }

  private async startInternal(): Promise<{ success: boolean; message: string }> {

    this.clearStopKillTimeout();
    this.stdoutLineBuffer = '';
    this.stderrLineBuffer = '';
    this.lastError = null;
    this.startLogIndex = this.logBuffer.length;

    this.ensureEula();
    this.ensureSafeServerProperties();

    const props = this.readProperties();
    const serverPort = Number(props['server-port']) || 25565;
    if (await this.isPortInUse(serverPort)) {
      const msg = `Порт ${serverPort} уже занят другим процессом. Остановите запущенный сервер или измените server-port в настройках.`;
      this.lastError = {
        title: `Порт ${serverPort} уже занят`,
        message: msg,
        solutions: [
          'Закройте другой запущенный сервер Minecraft (или процесс java.exe в Диспетчере задач).',
          `Откройте «Настройки» и смените server-port с ${serverPort} на другой (например, ${serverPort + 1}).`,
        ],
        timestamp: new Date().toISOString(),
      };
      return { success: false, message: msg };
    }

    const modLoaderArgsFile = this.findModLoaderArgsFile();
    const jarPath = path.join(this.serverDir, this.jarName);

    if (!modLoaderArgsFile && !fs.existsSync(jarPath)) {
      const msg = `Файл ядра ${this.jarName} не найден в папке ${this.serverDir}. Загрузите ядро через панель Ядра.`;
      this.lastError = {
        title: 'Файл ядра сервера не найден',
        message: msg,
        solutions: [
          'Откройте вкладку «Ядра и Версии», выберите нужное ядро (Paper, Fabric, Forge, Purpur) и нажмите «Установить».',
          'Либо импортируйте готовую папку с сервером через выбор сервера вверху.',
        ],
        timestamp: new Date().toISOString(),
      };
      return { success: false, message: msg };
    }

    // 1. Определение целевой версии Java
    const gameVersion = this.getVersion();
    const requiredJavaVersion = getRequiredJavaVersion(gameVersion);

    // 2. Резолв бинарника Java
    const javaExec = resolveJavaExecutable(requiredJavaVersion);
    if (!javaExec.found || !javaExec.compatible) {
      const msg = javaExec.found
        ? `Найдена несовместимая Java ${javaExec.detectedVersion}, но для Minecraft ${gameVersion} требуется Java ${requiredJavaVersion}. Нажмите «Скачать Java ${requiredJavaVersion}».`
        : `Java ${requiredJavaVersion} не найдена в системе. Нажмите «Скачать Java ${requiredJavaVersion}» для автоматической установки.`;
      this.lastError = {
        title: `Требуется Java ${requiredJavaVersion}`,
        message: msg,
        solutions: [
          `Нажмите кнопку «Скачать Java ${requiredJavaVersion}» — установка пройдёт автоматически.`,
          'После завершения установки сразу нажмите «Запустить».',
        ],
        missingJavaVersion: requiredJavaVersion,
        timestamp: new Date().toISOString(),
      };
      return { success: false, message: msg };
    }

    this.status = 'starting';
    this.startTime = Date.now();
    this.measuredTps = null;
    this.measuredMspt = null;
    this.playersOnline.clear();
    this.emit('status', this.status);

    this.appendLog(
      `[CraftSphere] Конфигурация: Minecraft ${gameVersion} -> требуется Java ${requiredJavaVersion}.`
    );
    this.appendLog(
      `[CraftSphere] Найден Java рантайм: ${javaExec.path} (Java ${javaExec.detectedVersion})`
    );
    if (javaExec.detectedVersion > 0 && javaExec.detectedVersion < requiredJavaVersion) {
      this.appendLog(
        `[CraftSphere WARNING] Обнаружена Java ${javaExec.detectedVersion}, но для Minecraft ${gameVersion} требуется Java ${requiredJavaVersion}. Возможен сбой запуска.`
      );
    }

    // Сохраняем информацию о рантайме в метаданных
    this.writeMetadata({
      software: this.detectSoftware(),
      gameVersion,
      javaVersion: javaExec.detectedVersion || requiredJavaVersion,
    });

    // 3. Aikar's Flags с одинаковыми -Xms и -Xmx
    const aikarFlags = generateAikarFlags(this.maxMemory, javaExec.detectedVersion || requiredJavaVersion, this.cpuThreads);
    const args = modLoaderArgsFile
      ? [
          ...aikarFlags,
          ...(fs.existsSync(path.join(this.serverDir, 'user_jvm_args.txt')) ? ['@user_jvm_args.txt'] : []),
          `@${modLoaderArgsFile}`,
          'nogui',
        ]
      : [...aikarFlags, '-jar', this.jarName, 'nogui'];

    this.appendLog(`[CraftSphere] Запуск процесса Java: ${javaExec.path} ${args.join(' ')}`);

    try {
      const spawnedProc = spawn(javaExec.path, args, {
        cwd: this.serverDir,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.process = spawnedProc;

      spawnedProc.stdout?.on('data', (data: Buffer) => {
        if (this.process !== spawnedProc) return;
        this.handleProcessOutput(data.toString(), 'stdout');
      });

      spawnedProc.stderr?.on('data', (data: Buffer) => {
        if (this.process !== spawnedProc) return;
        this.handleProcessOutput(data.toString(), 'stderr');
      });

      spawnedProc.on('error', (err) => {
        if (this.process !== spawnedProc) return;
        this.clearStopKillTimeout();
        this.appendLog(`[CraftSphere ERROR] Сбой запуска Java процесса: ${err.message}`);
        this.lastError = this.diagnoseCrash(null, err.message);
        this.status = 'offline';
        this.process = null;
        this.emit('status', this.status);
      });

      spawnedProc.on('close', (code) => {
        if (this.process !== spawnedProc) return;
        const prevStatus = this.status;
        this.clearStopKillTimeout();
        this.flushOutputBuffers();
        this.appendLog(`[CraftSphere] Процесс сервера остановлен с кодом ${code}`);
        if (prevStatus === 'starting' || (code !== 0 && prevStatus !== 'stopping')) {
          this.lastError = this.diagnoseCrash(code);
        }
        this.status = 'offline';
        this.process = null;
        this.playersOnline.clear();
        this.emit('status', this.status);
      });

      return { success: true, message: 'Сервер успешно запускается.' };
    } catch (err: any) {
      this.clearStopKillTimeout();
      this.status = 'offline';
      this.emit('status', this.status);
      return { success: false, message: `Ошибка запуска: ${err.message}` };
    }
  }

  public async stop(): Promise<{ success: boolean; message: string }> {
    if (this.status === 'offline') {
      this.clearStopKillTimeout();
      return { success: false, message: 'Сервер уже остановлен.' };
    }

    if (this.status === 'stopping') {
      this.appendLog('[CraftSphere] Повторный запрос остановки — принудительное завершение процесса...');
      this.kill();
      return { success: true, message: 'Зависший процесс принудительно завершён.' };
    }

    if (!this.process) {
      // Внешний процесс, подхваченный через adoptRunningPort()
      const sentRcon = this.sendCommand('stop');
      if (sentRcon) {
        this.status = 'stopping';
        this.emit('status', this.status);
        return { success: true, message: 'Команда остановки отправлена через RCON.' };
      }
      this.status = 'offline';
      this.playersOnline.clear();
      this.emit('status', this.status);
      this.appendLog('[CraftSphere] Внешний процесс сервера нельзя остановить без RCON; статус сброшен.');
      return { success: false, message: 'Внешний процесс запущен вне CraftSphere. Остановите его вручную или включите RCON.' };
    }

    this.status = 'stopping';
    this.emit('status', this.status);
    this.appendLog('[CraftSphere] Отправка команды остановки "stop" в консоль...');
    this.sendCommand('stop');

    this.clearStopKillTimeout();
    this.stopKillTimeout = setTimeout(() => {
      this.stopKillTimeout = null;
      if (this.process && this.status !== 'offline') {
        this.appendLog('[CraftSphere] Таймаут остановки превышен. Принудительное завершение...');
        void this.kill();
      }
    }, 20000);
    if (this.stopKillTimeout.unref) this.stopKillTimeout.unref();

    return { success: true, message: 'Команда остановки отправлена.' };
  }

  private waitForOffline(timeoutMs: number): Promise<boolean> {
    if (this.status === 'offline') {
      return Promise.resolve(true);
    }

    return new Promise((resolve) => {
      let settled = false;
      const cleanup = () => {
        this.off('status', onStatus);
        clearTimeout(timer);
      };

      const onStatus = (newStatus: ServerStatus) => {
        if (!settled && newStatus === 'offline') {
          settled = true;
          cleanup();
          resolve(true);
        }
      };

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          resolve(this.status === 'offline');
        }
      }, timeoutMs);
      if (timer.unref) timer.unref();

      this.on('status', onStatus);
    });
  }

  public async restart(): Promise<{ success: boolean; message: string }> {
    if (this.isRestarting) {
      return { success: false, message: 'Перезапуск сервера уже выполняется.' };
    }

    this.isRestarting = true;
    try {
      if (this.status === 'online' || this.status === 'starting' || this.status === 'stopping') {
        if (this.status !== 'stopping') {
          await this.stop();
        }
        const stoppedCleanly = await this.waitForOffline(25000);
        if (!stoppedCleanly) {
          this.appendLog('[CraftSphere] Таймаут перезапуска истек. Принудительное завершение перед запуском...');
          await this.kill();
        }
      }
      return await this.start();
    } finally {
      this.isRestarting = false;
    }
  }

  public async kill(): Promise<void> {
    this.clearStopKillTimeout();
    const proc = this.process;
    if (proc) {
      const pid = proc.pid;
      const closedPromise = new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (!done) {
            done = true;
            resolve();
          }
        };
        proc.once('close', finish);
        proc.once('exit', finish);
        const t = setTimeout(finish, 4000);
        if (t.unref) t.unref();
      });
      try {
        proc.kill('SIGKILL');
      } catch {}
      if (process.platform === 'win32' && pid) {
        await new Promise<void>((resolve) => {
          execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => resolve());
        });
      }
      await closedPromise;
      if (this.process === proc) {
        this.process = null;
      }
    }
    this.status = 'offline';
    this.processRamMb = 0;
    this.processCpuPercent = 0;
    this.measuredTps = null;
    this.measuredMspt = null;
    this.playersOnline.clear();
    this.emit('status', this.status);
    this.appendLog('[CraftSphere] Процесс сервера принудительно завершён.');
  }

  public sendCommand(command: string): boolean {
    const cleanCmd = command
      .replace(/[\x00-\x1F\x7F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1024);

    if (!cleanCmd) return false;

    let sentViaStdin = false;
    if (this.process && this.process.stdin && !this.process.stdin.destroyed && this.process.stdin.writable) {
      try {
        sentViaStdin = this.process.stdin.write(cleanCmd + '\n');
      } catch {
        sentViaStdin = false;
      }
    }

    this.appendLog(`> ${cleanCmd}`);

    if (sentViaStdin) {
      return true;
    }

    // RCON используется только как fallback, когда stdin недоступен (например, для подхваченного внешнего процесса)
    const props = this.readProperties();
    const rawRconPort = Number(props['rcon.port']);
    const rconPort = Number.isInteger(rawRconPort) && rawRconPort >= 1 && rawRconPort <= 65535 ? rawRconPort : 25575;
    const rconPassword = props['rcon.password'] !== undefined ? String(props['rcon.password']) : '';
    const rconEnabled = props['enable-rcon'] === true || props['enable-rcon'] === 'true';

    if (rconEnabled && rconPassword) {
      const rcon = new RconClient('127.0.0.1', rconPort, rconPassword);
      rcon
        .executeCommand(cleanCmd)
        .then((resp) => {
          if (resp) this.appendLog(`[RCON] ${resp.trim()}`);
        })
        .catch(() => {});
      return true;
    }

    return false;
  }

  private handleProcessOutput(rawChunk: string, stream: 'stdout' | 'stderr' = 'stdout'): void {
    const combined = (stream === 'stdout' ? this.stdoutLineBuffer : this.stderrLineBuffer) + rawChunk;
    const lines = combined.split(/\r?\n/);
    const remainder = lines.pop() ?? '';

    if (stream === 'stdout') {
      this.stdoutLineBuffer = remainder;
    } else {
      this.stderrLineBuffer = remainder;
    }

    for (const line of lines) {
      if (!line.trim()) continue;
      this.appendLog(line);
      this.detectStateAndPlayers(line);
    }
  }

  private flushOutputBuffers(): void {
    for (const buf of [this.stdoutLineBuffer, this.stderrLineBuffer]) {
      if (buf.trim()) {
        this.appendLog(buf);
        this.detectStateAndPlayers(buf);
      }
    }
    this.stdoutLineBuffer = '';
    this.stderrLineBuffer = '';
  }

  private appendLog(line: string): void {
    this.logBuffer.push(line);
    if (this.logBuffer.length > this.maxLogBufferSize) {
      this.logBuffer.shift();
      if (this.startLogIndex > 0) {
        this.startLogIndex--;
      }
    }
    this.emit('log', line);
  }

  private detectStateAndPlayers(line: string): void {
    if (line.includes('Done (') || line.includes('For help, type "help"')) {
      if (this.status !== 'online') {
        this.lastError = null;
        this.status = 'online';
        this.emit('status', this.status);
        this.appendLog('[CraftSphere] Сервер полностью готов к подключению игроков!');
      }
    }

    if (line.includes('Starting minecraft server') || line.includes('Loading properties')) {
      if (this.status !== 'starting') {
        this.status = 'starting';
        this.emit('status', this.status);
      }
    }

    if (line.includes('Stopping the server') || line.includes('Stopping server')) {
      if (this.status !== 'stopping') {
        this.status = 'stopping';
        this.emit('status', this.status);
      }
    }

    // Строгий префикс серверного лога (исключаем подделку сообщений через игровой чат и фантомные UUID)
    const joinMatch = line.match(/\[[^\]]*Server thread\/INFO\]:\s+([A-Za-z0-9_]{2,16})\s+joined the game\s*$/);
    if (joinMatch && joinMatch[1]) {
      const name = joinMatch[1];
      this.playersOnline.set(name, {
        name,
        online: true,
      });
      this.emit('player_join', name);
    }

    const leaveMatch =
      line.match(/\[[^\]]*Server thread\/INFO\]:\s+([A-Za-z0-9_]{2,16})\s+left the game\s*$/) ||
      line.match(/\[[^\]]*Server thread\/INFO\]:\s+([A-Za-z0-9_]{2,16})\s+lost connection:/);
    if (leaveMatch && leaveMatch[1]) {
      const name = leaveMatch[1];
      this.playersOnline.delete(name);
      this.emit('player_leave', name);
    }

    // Реальный парсинг TPS / MSPT из вывода сервера через Rust N-API (Paper / Purpur / Vanilla / Spark)
    const parsedTps = rustBridge.parseTpsFromLogLine(line);
    if (parsedTps !== null) {
      this.measuredTps = parsedTps;
    }
    const parsedMspt = rustBridge.parseMsptFromLogLine(line);
    if (parsedMspt !== null) {
      this.measuredMspt = parsedMspt.avgMspt;
      if (parsedTps === null) {
        this.measuredTps = parsedMspt.effectiveTps;
      }
    }
    const overload = rustBridge.parseOverloadFromLogLine(line);
    if (overload !== null) {
      this.measuredMspt = overload.estimatedMspt;
      this.measuredTps = overload.estimatedTps;
    }
  }

  private processRamMb: number = 0;
  private processCpuPercent: number = 0;
  private lastProcessCpuSec: number = 0;
  private lastProcessCpuCheckAt: number = 0;
  private lastRamPollAt: number = 0;

  private pollProcessMetrics(): void {
    const pid = this.process?.pid;
    if (!pid || this.status !== 'online') {
      this.processRamMb = 0;
      this.processCpuPercent = 0;
      this.lastProcessCpuSec = 0;
      return;
    }
    const now = Date.now();
    if (now - this.lastRamPollAt < 2000) return;
    this.lastRamPollAt = now;

    // 1. Приоритет: нативный Rust N-API (без спавна powershell.exe каждые 2.5с)
    const nativeMetrics = rustBridge.getProcessMetrics(pid);
    if (nativeMetrics) {
      this.processRamMb = nativeMetrics.memoryMb;
      this.processCpuPercent = nativeMetrics.cpuPercent;
      return;
    }

    if (process.platform === 'win32') {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { "$($p.WorkingSet64)|$($p.CPU)" }`,
        ],
        { timeout: 2500, windowsHide: true },
        (err: any, stdout: string) => {
          if (err || !stdout) return;
          const parts = stdout.trim().split('|');
          const wsBytes = Number(parts[0]);
          const cpuSec = Number(String(parts[1] || '0').replace(',', '.'));
          if (Number.isFinite(wsBytes) && wsBytes > 0) {
            this.processRamMb = Math.round(wsBytes / (1024 * 1024));
          }
          if (Number.isFinite(cpuSec) && cpuSec >= 0) {
            const checkNow = Date.now();
            if (this.lastProcessCpuCheckAt > 0 && cpuSec >= this.lastProcessCpuSec) {
              const dtSec = (checkNow - this.lastProcessCpuCheckAt) / 1000;
              const cores = Math.max(1, os.cpus().length);
              if (dtSec > 0.2) {
                const pct = ((cpuSec - this.lastProcessCpuSec) / (dtSec * cores)) * 100;
                this.processCpuPercent = Math.min(100, Math.max(0, Math.round(pct)));
              }
            }
            this.lastProcessCpuSec = cpuSec;
            this.lastProcessCpuCheckAt = checkNow;
          }
        }
      );
    } else {
      execFile('ps', ['-o', 'rss=,%cpu=', '-p', String(pid)], { timeout: 2000 }, (err: any, stdout: string) => {
        if (err || !stdout) return;
        const [rssStr, cpuStr] = stdout.trim().split(/\s+/);
        const kb = parseInt(rssStr, 10);
        const cpu = parseFloat(cpuStr);
        if (Number.isFinite(kb) && kb > 0) {
          this.processRamMb = Math.round(kb / 1024);
        }
        if (Number.isFinite(cpu)) {
          this.processCpuPercent = Math.min(100, Math.max(0, Math.round(cpu)));
        }
      });
    }
  }

  public getMetrics(): ServerMetrics {
    this.pollProcessMetrics();

    const uptimeSeconds = this.status === 'online' && this.startTime > 0
      ? Math.floor((Date.now() - this.startTime) / 1000)
      : 0;
    const maxMb = parseMemoryMb(this.maxMemory);
    const memoryMeasured = this.status === 'online' && this.processRamMb > 0;
    const usedMb = memoryMeasured ? Math.min(maxMb, this.processRamMb) : 0;

    return {
      cpuUsagePercent: this.status === 'online' ? this.processCpuPercent : 0,
      memoryUsedMb: usedMb,
      memoryMaxMb: maxMb,
      memoryMeasured,
      tps: this.status === 'online' ? this.measuredTps : null,
      mspt: this.status === 'online' ? this.measuredMspt : null,
      uptimeSeconds,
    };
  }
}
