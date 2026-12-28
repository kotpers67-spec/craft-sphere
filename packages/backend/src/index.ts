import fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyWebsocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import type { WebSocket } from 'ws';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ServerManager } from './server-manager.js';
import { ModAggregatorService } from './mod-aggregator.js';
import { TunnelManager } from './tunnel-manager.js';
import { VpnCatalogService } from './vpn-catalog.js';
import { PaperMcService } from './papermc-api.js';
import { FileManager } from './file-manager.js';
import { PlayerManager } from './player-manager.js';
import { ServerScanner } from './server-scanner.js';
import { AutostartManager } from './autostart-manager.js';
import { validateServerImportPath } from './security-validator.js';
import {
  getAdaptiveMemoryRecommendation,
  getRequiredJavaVersion,
  resolveJavaExecutable,
  installJavaRuntime,
  getJavaInstallProgress,
  parseMemoryMb,
  type RequiredJavaVersion,
} from './java-runtime.js';
import {
  APP_VERSION,
  UPDATE_REPO,
  compareVersions,
  inspectLatest,
  issueToken,
  consumeToken,
  downloadVerified,
} from './trusted-update.js';
import joinRoutes from './api/routes/join.js';
import { botService, type BotControlPayload } from './bot-manager.js';
import { botMacroStore, type BotMacroEvent } from './bot-macros.js';
import type {
  ServerFullState,
  ServerSoftwareType,
  FileEntry,
  BackupType,
  CreateWorldPayload,
  ModDownloadProgress,
} from '@craft-sphere/shared';

const PORT = Number(process.env.PORT || process.env.CRAFTSPHERE_PORT) || 3001;
const DATA_DIR = process.env.CRAFTSPHERE_DATA_DIR
  ? path.resolve(process.env.CRAFTSPHERE_DATA_DIR)
  : process.cwd();
const SERVERS_FILE = path.resolve(DATA_DIR, 'servers.json');
const SETTINGS_FILE = path.resolve(DATA_DIR, 'app-settings.json');
const MAX_WS_CLIENTS = 32;
const MAX_WS_BACKPRESSURE_BYTES = 1024 * 1024;

// Per-session cryptographic auth token (passed via env by Electron or printed to stdout for headless mode)
const envAuthToken = (process.env.CRAFTSPHERE_AUTH_TOKEN || '').trim();
const AUTH_TOKEN = envAuthToken || crypto.randomBytes(32).toString('hex');
if (!envAuthToken) {
  console.log(`[CraftSphere Auth] AUTH_TOKEN=${AUTH_TOKEN}`);
}

const ALLOWED_LOCAL_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (origin === 'null') return false;
  return ALLOWED_LOCAL_ORIGIN_REGEX.test(origin.trim());
}

function timingSafeMatch(candidate: string | undefined | null): boolean {
  if (!candidate || typeof candidate !== 'string') return false;
  const a = Buffer.from(candidate.trim(), 'utf8');
  const b = Buffer.from(AUTH_TOKEN, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractAuthToken(headers: Record<string, any>, queryToken?: string): string | null {
  const headerToken = headers['x-craftsphere-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const authHeader = headers['authorization'];
  if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  const wsProto = headers['sec-websocket-protocol'];
  if (typeof wsProto === 'string') {
    for (const part of wsProto.split(',')) {
      const trimmed = part.trim();
      if (trimmed.startsWith('craftsphere-auth.')) {
        return trimmed.slice('craftsphere-auth.'.length).trim();
      }
    }
  }
  if (typeof queryToken === 'string' && queryToken.trim()) {
    return queryToken.trim();
  }
  return null;
}

function isPublicRoute(method: string, urlPath: string): boolean {
  if (method === 'OPTIONS') return true;
  const cleanPath = urlPath.split('?')[0];
  if (cleanPath === '/api/health') return true;
  if (cleanPath.startsWith('/join/')) return true;
  if (cleanPath.startsWith('/api/og/')) return true;
  if (cleanPath.startsWith('/api/join/') && cleanPath.endsWith('/info')) return true;
  // Static frontend assets (not /api/* and not /ws)
  if (!cleanPath.startsWith('/api/') && cleanPath !== '/api' && cleanPath !== '/ws') {
    return true;
  }
  return false;
}

function sanitizeContentDispositionName(name: string): string {
  const base = path.basename(name || 'download');
  return base.replace(/["\\\r\n\0]/g, '_');
}

function readServersListSync(): any[] {
  try {
    if (fs.existsSync(SERVERS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SERVERS_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

async function readServersList(): Promise<any[]> {
  try {
    if (fs.existsSync(SERVERS_FILE)) {
      const parsed = JSON.parse(await fs.promises.readFile(SERVERS_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

async function writeServersList(list: any[]): Promise<void> {
  await fs.promises.mkdir(path.dirname(SERVERS_FILE), { recursive: true });
  await fs.promises.writeFile(SERVERS_FILE, JSON.stringify(list, null, 2), 'utf8');
}

function resolveInitialServerConfig(): { serverDir: string; jarName: string; maxMemory: string } {
  if (process.env.CRAFTSPHERE_SERVER_DIR) {
    return {
      serverDir: path.resolve(process.env.CRAFTSPHERE_SERVER_DIR),
      jarName: 'server.jar',
      maxMemory: '4G',
    };
  }

  // Читаем активный сервер из servers.json ДО инициализации ServerManager
  const savedServers = readServersListSync();
  const active = savedServers.find((s: any) => s?.isCurrent) || savedServers[0];
  if (active?.serverDir && typeof active.serverDir === 'string') {
    try {
      const validated = validateServerImportPath(active.serverDir);
      const mem = active.maxMemoryMb ? `${Math.round(Number(active.maxMemoryMb))}M` : active.maxMemory || '4G';
      return {
        serverDir: validated,
        jarName: typeof active.jarName === 'string' && active.jarName.trim() ? active.jarName.trim() : 'server.jar',
        maxMemory: String(mem),
      };
    } catch {
      // Fallback к стандартному поиску
    }
  }

  const candidates = [
    path.resolve(DATA_DIR, 'server'),
    path.resolve(process.cwd(), 'server'),
    path.resolve(process.cwd(), '../../server'),
    path.resolve(process.cwd(), '../server'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.existsSync(path.join(c, 'server.properties'))) {
      return { serverDir: c, jarName: 'server.jar', maxMemory: '4G' };
    }
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return { serverDir: c, jarName: 'server.jar', maxMemory: '4G' };
    }
  }
  return { serverDir: path.resolve(DATA_DIR, 'server'), jarName: 'server.jar', maxMemory: '4G' };
}

const initialConfig = resolveInitialServerConfig();
const serverManager = new ServerManager(initialConfig.serverDir, initialConfig.jarName, initialConfig.maxMemory);
const initialProps = serverManager.readProperties();
const initialPort = Number(initialProps['server-port']) || 25565;
const modAggregator = new ModAggregatorService(initialConfig.serverDir);
const tunnelManager = new TunnelManager(initialPort);
const vpnCatalogService = new VpnCatalogService();
const paperMcService = new PaperMcService(initialConfig.serverDir);
const fileManager = new FileManager(initialConfig.serverDir);
const playerManager = new PlayerManager(initialConfig.serverDir, serverManager);
const autostartManager = new AutostartManager(DATA_DIR);

const app = fastify({ logger: false });

await app.register(cors, {
  origin: (origin, cb) => {
    if (isAllowedOrigin(origin)) {
      cb(null, true);
      return;
    }
    cb(null, false);
  },
  credentials: false,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-CraftSphere-Token',
    'x-curseforge-key',
    'X-Requested-With',
    'Accept',
    'Origin',
  ],
});

await app.register(multipart, {
  limits: {
    fileSize: 500 * 1024 * 1024,
  },
});

await app.register(fastifyWebsocket);

// Глобальная проверка Origin и per-session токена для всех приватных/мутирующих REST и WS эндпоинтов
app.addHook('onRequest', async (req, reply) => {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const urlPath = (req.raw.url || '/').split('?')[0];

  if (urlPath === '/ws') {
    if (origin && !isAllowedOrigin(origin)) {
      return reply.code(403).send({ success: false, message: 'Origin not allowed for WebSocket' });
    }
    const qToken = (req.query as { token?: string } | undefined)?.token;
    const token = extractAuthToken(req.headers, qToken);
    if (!timingSafeMatch(token)) {
      return reply.code(401).send({ success: false, message: 'Unauthorized WebSocket handshake' });
    }
    return;
  }

  if (origin && !isAllowedOrigin(origin) && (urlPath.startsWith('/api/') || urlPath === '/api')) {
    if (!isPublicRoute(req.method, urlPath)) {
      return reply.code(403).send({ success: false, message: 'Origin not allowed' });
    }
  }

  if (isPublicRoute(req.method, urlPath)) {
    return;
  }

  const token = extractAuthToken(req.headers);
  if (!timingSafeMatch(token)) {
    return reply.code(401).send({ success: false, message: 'Unauthorized: missing or invalid X-CraftSphere-Token' });
  }
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Локализация путей для раздачи UI без графической оболочки (Headless Web UI) или Electron prod
const candidateStaticDirs = [
  path.resolve(process.cwd(), 'packages/frontend/dist'),
  path.resolve(process.cwd(), 'frontend/dist'),
  path.resolve(__dirname, '../../frontend/dist'),
  path.resolve(__dirname, '../../../frontend/dist'),
];
const frontendStaticDir = candidateStaticDirs.find((dir) => fs.existsSync(dir));

if (frontendStaticDir) {
  await app.register(fastifyStatic, {
    root: frontendStaticDir,
    prefix: '/',
  });
}

// Health check endpoint (публичный, без секретов)
app.get('/api/health', async () => ({
  status: 'ok',
  version: APP_VERSION,
  mode: process.env.HEADLESS === '1' ? 'headless' : 'standard',
  timestamp: Date.now(),
}));

function isPortResponding(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createConnection({ host: '127.0.0.1', port, timeout: 350 }, () => {
      s.destroy();
      resolve(true);
    });
    s.on('error', () => resolve(false));
    s.on('timeout', () => {
      s.destroy();
      resolve(false);
    });
  });
}

function getActiveServerDir(): string {
  return serverManager.getServerDir();
}

function switchActiveServer(targetDir: string, jarName?: string, port?: number, maxMemory?: string): void {
  serverManager.switchServerDir(targetDir, jarName);
  if (maxMemory) {
    serverManager.setMaxMemory(maxMemory);
  }
  fileManager.setServerDir(targetDir);
  modAggregator.setServerDir(targetDir);
  playerManager.setServerDir(targetDir);
  paperMcService.setServerDir(targetDir);
  tunnelManager.setPort(port || Number(serverManager.readProperties()['server-port']) || 25565);
}

// ==================== REST API ENDPOINTS ====================

app.get('/api/server/state', async (): Promise<ServerFullState> => {
  const props = serverManager.readProperties();
  const tunnelStatus = tunnelManager.getStatus();
  const port = (props['server-port'] as number) || 25565;
  const isPortUp = await isPortResponding(port);
  if (isPortUp && serverManager.getStatus() === 'offline') {
    serverManager.adoptRunningPort();
  }
  const lanIp = serverManager.getLocalLanIp();
  const localAddress = port === 25565 ? 'localhost' : `localhost:${port}`;
  const lanAddress = `${lanIp}:${port}`;
  const onlineMode = serverManager.getOnlineMode();
  const detectedSoftware = serverManager.detectSoftware();
  const detectedVersion = serverManager.getVersion();
  const autostartCfg = autostartManager.getAutostartConfig();

  const parsedServers = await readServersList();
  let currentServerId = 'srv-1';
  let serversList: ServerFullState['servers'] = [
    {
      id: 'srv-1',
      name: 'Основной мир (Vanilla+)',
      software: detectedSoftware,
      version: detectedVersion,
      port,
      maxMemoryMb: parseMemoryMb(serverManager.getMaxMemory()),
      autoStart: autostartCfg.enabled && autostartCfg.serverIds.includes('srv-1'),
      lastPlayed: 'Сегодня',
      isCurrent: true,
    },
  ];

  if (parsedServers.length > 0) {
    const active = parsedServers.find((s: any) => s.isCurrent) || parsedServers[0];
    currentServerId = active.id;
    serversList = parsedServers.map((s: any) => ({
      ...s,
      software: s.id === currentServerId ? detectedSoftware : s.software,
      version: s.id === currentServerId ? detectedVersion : s.version,
      port: s.id === currentServerId ? port : s.port,
      maxMemoryMb: s.id === currentServerId ? parseMemoryMb(serverManager.getMaxMemory()) : s.maxMemoryMb,
      autoStart: autostartCfg.enabled && autostartCfg.serverIds.includes(s.id),
      isCurrent: s.id === currentServerId,
    }));
  }

  return {
    currentServerId,
    servers: serversList,
    autoStart: Boolean(autostartCfg.enabled),
    status: serverManager.getStatus(),
    metrics: serverManager.getMetrics(),
    software: detectedSoftware,
    version: detectedVersion,
    ip: (tunnelStatus.publicAddress || '').split(':')[0] || '127.0.0.1',
    port,
    tunnel: tunnelStatus,
    playersOnline: serverManager.getOnlinePlayers(),
    playerCount: serverManager.getOnlinePlayers().length,
    maxPlayers: (props['max-players'] as number) || 20,
    motd: (props['motd'] as string) || 'CraftSphere Server',
    localAddress,
    lanAddress,
    onlineMode,
    lastError: serverManager.getLastError(),
  };
});

app.post('/api/server/start', async () => serverManager.start());
app.post('/api/server/stop', async () => serverManager.stop());
app.post('/api/server/restart', async () => serverManager.restart());
app.post('/api/server/kill', async () => {
  await serverManager.kill();
  return { success: true, message: 'Процесс принудительно остановлен.' };
});

app.post('/api/server/command', async (req) => {
  const body = req.body as { command?: string };
  if (!body?.command) return { success: false, message: 'Команда не указана.' };
  const ok = serverManager.sendCommand(body.command);
  return { success: ok };
});

// Реальное сохранение выделенной памяти сервера (в craftsphere-server.json и servers.json)
app.post('/api/server/memory', async (req, reply) => {
  const body = (req.body as { maxMemory?: string; maxMemoryMb?: number }) || {};
  const memMb =
    typeof body.maxMemoryMb === 'number' && Number.isFinite(body.maxMemoryMb)
      ? Math.round(body.maxMemoryMb)
      : body.maxMemory
        ? parseMemoryMb(body.maxMemory)
        : NaN;

  if (!Number.isFinite(memMb) || memMb < 512 || memMb > 65536) {
    return reply.status(400).send({
      success: false,
      message: 'Укажите корректный объём памяти от 512 МБ до 65536 МБ.',
    });
  }

  const normalizedFlag = `${memMb}M`;
  serverManager.setMaxMemory(normalizedFlag);
  serverManager.writeMetadata({ maxMemoryMb: memMb } as any);

  const list = await readServersList();
  if (list.length > 0) {
    const updated = list.map((s: any) => (s.isCurrent ? { ...s, maxMemoryMb: memMb } : s));
    await writeServersList(updated);
  }

  return {
    success: true,
    maxMemoryMb: memMb,
    maxMemory: normalizedFlag,
    message: `Выделенная память сервера обновлена: ${memMb} МБ (применится при следующем запуске).`,
  };
});

app.get('/api/server/properties', async () => serverManager.readProperties());
app.post('/api/server/properties', async (req, reply) => {
  const body = req.body as Record<string, any>;
  if (!body) return reply.status(400).send({ success: false, message: 'Свойства не переданы.' });
  const merged = { ...serverManager.readProperties(), ...body };
  serverManager.writeProperties(merged);
  const updatedProps = serverManager.readProperties();
  const nextPort = Number(updatedProps['server-port']);
  if (Number.isInteger(nextPort) && nextPort >= 1 && nextPort <= 65535) {
    tunnelManager.setPort(nextPort);
  }
  return { ...updatedProps, success: true };
});

app.post('/api/server/online-mode', async (req) => {
  const body = req.body as { enabled?: boolean };
  const enabled = typeof body?.enabled === 'boolean' ? body.enabled : false;
  serverManager.setOnlineMode(enabled);
  return {
    success: true,
    onlineMode: serverManager.getOnlineMode(),
    message: enabled
      ? 'Включен режим лицензии (Mojang Auth). Необходима официальная копия Minecraft.'
      : 'Включен оффлайн-режим (TLauncher / Любые лаунчеры). Игроки могут заходить без лицензии.',
  };
});

app.get('/api/players', async () => playerManager.getAllPlayersData());

const PLAYER_NAME_REGEX = /^[a-zA-Z0-9_]{2,16}$/;

app.post('/api/players/:type', async (req) => {
  const { type } = req.params as { type: string };
  const { name } = (req.body as { name?: string }) || {};
  if (!name || !PLAYER_NAME_REGEX.test(name)) {
    return { success: false, message: 'Некорректное имя игрока (разрешены a-z, 0-9, _, длина 2-16).' };
  }
  if (type !== 'ops' && type !== 'whitelist' && type !== 'banned') {
    return { success: false, message: 'Неизвестный тип списка.' };
  }
  const ok = await playerManager.addPlayer(type, name);
  return { success: ok };
});

app.delete('/api/players/:type/:name', async (req) => {
  const { type, name } = req.params as { type: string; name: string };
  if (!name || !PLAYER_NAME_REGEX.test(name)) {
    return { success: false, message: 'Некорректное имя игрока.' };
  }
  if (type !== 'ops' && type !== 'whitelist' && type !== 'banned') {
    return { success: false, message: 'Неизвестный тип списка.' };
  }
  const ok = await playerManager.removePlayer(type, name);
  return { success: ok };
});

app.post('/api/players/kick', async (req) => {
  const { name, reason } = (req.body as { name?: string; reason?: string }) || {};
  if (!name || !PLAYER_NAME_REGEX.test(name)) {
    return { success: false, message: 'Некорректное имя игрока.' };
  }
  const ok = playerManager.kickPlayer(name, reason);
  return { success: ok };
});

app.post('/api/players/ban', async (req) => {
  const { name, reason } = (req.body as { name?: string; reason?: string }) || {};
  if (!name || !PLAYER_NAME_REGEX.test(name)) {
    return { success: false, message: 'Некорректное имя игрока.' };
  }
  const ok = await playerManager.banPlayer(name, reason);
  return { success: ok };
});

app.get('/api/players/:name/inventory', async (req) => {
  const { name } = req.params as { name: string };
  if (!name || !PLAYER_NAME_REGEX.test(name)) {
    return { success: false, message: 'Некорректное имя игрока.' };
  }
  return playerManager.getPlayerInventory(name);
});

app.post('/api/players/:name/inventory/move', async (req) => {
  const { name } = req.params as { name: string };
  const body = (req.body as {
    fromContainer?: 'inventory' | 'enderChest';
    fromSlot?: number;
    toContainer?: 'inventory' | 'enderChest';
    toSlot?: number;
  }) || {};
  if (!name || !PLAYER_NAME_REGEX.test(name)) {
    return { success: false, message: 'Некорректное имя игрока.' };
  }
  if (!body.fromContainer || !body.toContainer || typeof body.fromSlot !== 'number' || typeof body.toSlot !== 'number') {
    return { success: false, message: 'Некорректные параметры перемещения.' };
  }
  return playerManager.movePlayerItem(name, body.fromContainer, body.fromSlot, body.toContainer, body.toSlot);
});

app.post('/api/players/:name/inventory/delete', async (req) => {
  const { name } = req.params as { name: string };
  const body = (req.body as { container?: 'inventory' | 'enderChest'; slot?: number }) || {};
  if (!name || !PLAYER_NAME_REGEX.test(name)) {
    return { success: false, message: 'Некорректное имя игрока.' };
  }
  if (!body.container || typeof body.slot !== 'number') {
    return { success: false, message: 'Некорректный слот.' };
  }
  return playerManager.deletePlayerItem(name, body.container, body.slot);
});

app.post('/api/players/:name/action', async (req) => {
  const { name } = req.params as { name: string };
  const body = (req.body as {
    action?: 'feed' | 'heal' | 'kill' | 'effect' | 'clear_effect';
    effect?: string | { id: string; duration?: number; amplifier?: number };
  }) || {};
  if (!name || !PLAYER_NAME_REGEX.test(name)) {
    return { success: false, message: 'Некорректное имя игрока.' };
  }
  if (!body.action) {
    return { success: false, message: 'Не указано действие.' };
  }
  return playerManager.performPlayerAction(name, body.action, body.effect);
});

app.get('/api/mods/search', async (req) => {
  const query = req.query as {
    q?: string;
    query?: string;
    category?: string;
    loader?: string;
    type?: 'all' | 'mod' | 'plugin';
    sort?: 'popular' | 'downloads' | 'rating' | 'newest';
    limit?: string;
    offset?: string;
    gameVersion?: string;
    source?: string;
  };
  // API-ключ CurseForge принимается ТОЛЬКО из заголовка (не из query string!)
  const headerCfKey = req.headers['x-curseforge-key'];
  if (typeof headerCfKey === 'string' && headerCfKey.trim()) {
    modAggregator.setCurseforgeApiKey(headerCfKey.trim());
  }
  const searchTerm = query.q || query.query || '';
  const projectType = query.type || 'all';
  const limit = query.limit ? parseInt(query.limit, 10) : 40;
  const offset = query.offset ? parseInt(query.offset, 10) : 0;
  const sort = query.sort || 'popular';
  const source = query.source || 'all';
  const gameVersion = query.gameVersion;
  return modAggregator.search({
    query: searchTerm,
    gameVersion,
    loader: query.loader,
    source,
    type: projectType,
    sort,
    limit,
    offset,
  });
});

app.get('/api/mods/installed', async () => {
  return { items: modAggregator.listInstalled() };
});

app.get('/api/mods/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const project = await modAggregator.getDetails(id);
  if (!project) return reply.status(404).send({ success: false, message: 'Проект не найден' });
  return project;
});

app.post('/api/mods/install', async (req, reply) => {
  const body = req.body as {
    id: string;
    type?: 'mod' | 'plugin';
    source?: string;
    customName?: string;
    downloadUrl?: string;
  };
  if (!body?.id) {
    return reply.status(400).send({ success: false, message: 'Идентификатор мода/плагина не указан.' });
  }
  const result = await modAggregator.install(body.id, {
    type: body.type,
    source: body.source,
    customName: body.customName,
    downloadUrl: body.downloadUrl,
  });
  if (!result.success) {
    return reply.status(400).send(result);
  }
  return result;
});

app.post('/api/mods/install/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const query = req.query as { type?: 'mod' | 'plugin'; source?: string; customName?: string };
  const result = await modAggregator.install(id, {
    type: query?.type || 'mod',
    source: query?.source,
    customName: query?.customName,
  });
  if (!result.success) {
    return reply.status(400).send(result);
  }
  return result;
});

app.delete('/api/mods/uninstall/:id', async (req) => {
  const { id } = req.params as { id: string };
  const query = req.query as { type?: 'mod' | 'plugin' };
  return modAggregator.uninstall(id, query?.type || 'mod');
});

app.get('/api/tunnel/config', async () => tunnelManager.getStatus());
app.get('/api/tunnel/status', async () => tunnelManager.getStatus());

app.post('/api/tunnel/config', async (req) => {
  const body = req.body as {
    enabled: boolean;
    type?: 'playit' | 'zerotier' | 'upnp' | 'lan' | 'local' | 'vpn';
    port?: number;
    roomCode?: string;
    networkId?: string;
    vpnIp?: string;
  };
  return tunnelManager.setConfig(body);
});

app.get('/api/tunnel/vpn/adapters', async () => {
  return { adapters: tunnelManager.getVpnAdapters() };
});

app.get('/api/tunnel/vpn/providers', async () => {
  return { providers: vpnCatalogService.listProviders() };
});

app.get('/api/tunnel/vpn/install/progress', async () => {
  return vpnCatalogService.getProgress();
});

app.post('/api/tunnel/vpn/install/:id', async (req) => {
  const { id } = req.params as { id: string };
  return vpnCatalogService.downloadAndLaunchInstaller(id);
});

app.post('/api/tunnel/playit/reset', async (req) => {
  const body = (req.body as { restart?: boolean }) || {};
  return tunnelManager.resetPlayitClaim(Boolean(body.restart));
});

// ZeroTier L2 Switch REST API
app.get('/api/tunnel/zerotier/status', async () => {
  return tunnelManager.getZeroTierStatus();
});

app.post('/api/tunnel/zerotier/join', async (req, reply) => {
  const body = req.body as { networkId?: string };
  if (!body?.networkId || !/^[0-9a-fA-F]{16}$/.test(body.networkId.trim())) {
    return reply.status(400).send({
      success: false,
      message: 'Некорректный Network ID. Ожидается 16-значный hex-идентификатор ZeroTier.',
    });
  }
  try {
    const netInfo = await tunnelManager.joinZeroTierNetwork(body.networkId.trim());
    return { success: true, network: netInfo };
  } catch (err: any) {
    return reply.status(500).send({
      success: false,
      message: err?.message || 'Ошибка подключения к сети ZeroTier',
    });
  }
});

app.post('/api/tunnel/zerotier/leave', async (req, reply) => {
  const body = req.body as { networkId?: string };
  if (!body?.networkId || !/^[0-9a-fA-F]{16}$/.test(body.networkId.trim())) {
    return reply.status(400).send({
      success: false,
      message: 'Идентификатор сети (networkId) обязателен и должен состоять из 16 hex-символов.',
    });
  }
  return tunnelManager.leaveZeroTierNetwork(body.networkId.trim());
});

app.post('/api/tunnel/room/regenerate', async () => {
  tunnelManager.regenerateRoomCode();
  return tunnelManager.getStatus();
});

function getServerModsManifest() {
  const modsPath = path.join(getActiveServerDir(), 'mods');
  const mods: Array<{ name: string; size: number }> = [];
  if (fs.existsSync(modsPath) && fs.statSync(modsPath).isDirectory()) {
    try {
      const files = fs.readdirSync(modsPath);
      for (const f of files) {
        if (f.toLowerCase().endsWith('.jar')) {
          const st = fs.statSync(path.join(modsPath, f));
          mods.push({ name: f, size: st.size });
        }
      }
    } catch {}
  }
  return {
    hasClientMods: mods.length > 0,
    modsCount: mods.length,
    mods,
  };
}

app.get('/api/server/mods-manifest', async () => {
  return getServerModsManifest();
});

app.get('/api/server/mods/download/:filename', async (req, reply) => {
  const { filename } = req.params as { filename: string };
  const safeName = path.basename(filename || '');
  if (!safeName.toLowerCase().endsWith('.jar')) {
    return reply.status(400).send({ success: false, message: 'Разрешено скачивание только .jar файлов' });
  }
  const modsDir = path.join(getActiveServerDir(), 'mods');
  const filePath = path.join(modsDir, safeName);
  if (!fs.existsSync(modsDir) || !fs.existsSync(filePath)) {
    return reply.status(404).send({ success: false, message: 'Файл мода не найден' });
  }
  const realModsDir = fs.realpathSync(modsDir);
  const realFilePath = fs.realpathSync(filePath);
  const rel = path.relative(realModsDir, realFilePath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return reply.status(403).send({ success: false, message: 'Доступ запрещен' });
  }
  const stream = fs.createReadStream(realFilePath);
  reply.header('Content-Disposition', `attachment; filename="${sanitizeContentDispositionName(safeName)}"`);
  reply.header('Content-Type', 'application/java-archive');
  return reply.send(stream);
});

app.post('/api/tunnel/room/join', async (req, reply) => {
  const body = req.body as {
    roomCode?: string;
    proto?: string;
    addr?: string;
    net?: string;
    relayUrl?: string;
  };
  const cleanCode = (body?.roomCode || '').trim().toUpperCase();
  if (!cleanCode) {
    return reply.status(400).send({ success: false, message: 'Укажите код комнаты или ссылку приглашения.' });
  }

  const directAddr = typeof body?.addr === 'string' ? body.addr.trim() : '';
  const proto = body?.proto || 'playit';
  const manifest = getServerModsManifest();

  if (directAddr) {
    return {
      success: true,
      hostFound: true,
      roomCode: cleanCode,
      proto,
      net: body?.net,
      serverAddress: directAddr,
      modsManifest: manifest,
      message: 'Параметры подключения получены из приглашения.',
    };
  }

  const relayBase = (body?.relayUrl || '').trim().replace(/\/+$/, '');
  const isSafeHttpsRelay = (() => {
    if (!relayBase) return false;
    try {
      const u = new URL(relayBase);
      if (u.protocol !== 'https:') return false;
      const h = u.hostname.toLowerCase();
      if (
        h === 'localhost' ||
        h.endsWith('.local') ||
        /^127\./.test(h) ||
        /^10\./.test(h) ||
        /^192\.168\./.test(h) ||
        /^169\.254\./.test(h) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
        h === '::1' ||
        h.startsWith('[')
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  })();
  if (isSafeHttpsRelay) {
    try {
      const res = await fetch(`${relayBase}/api/rooms/${encodeURIComponent(cleanCode)}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = (await res.json()) as any;
        if (data?.serverAddress) {
          return {
            success: true,
            hostFound: true,
            roomCode: cleanCode,
            proto: data.connectionType || proto,
            serverAddress: data.serverAddress,
            gameVersion: data.gameVersion,
            motd: data.motd,
            software: data.software,
            modsManifest: manifest,
            message: 'Комната найдена через релей.',
          };
        }
      }
    } catch {}
  }

  return reply.status(404).send({
    success: false,
    hostFound: false,
    roomCode: cleanCode,
    message: 'Адрес сервера не найден. Попросите хоста отправить полную ссылку приглашения (craft-sphere://join?...) или убедитесь, что релей доступен.',
  });
});

let cachedAppSettings: Record<string, any> | null = null;
function readAppSettingsSync(): Record<string, any> {
  if (cachedAppSettings) return cachedAppSettings;
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      cachedAppSettings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      return cachedAppSettings || {};
    }
  } catch {}
  cachedAppSettings = {};
  return cachedAppSettings;
}

async function saveAppSettings(next: Record<string, any>): Promise<void> {
  cachedAppSettings = next;
  await fs.promises.mkdir(path.dirname(SETTINGS_FILE), { recursive: true });
  await fs.promises.writeFile(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8');
}

function maskSettings(raw: Record<string, any>): Record<string, any> {
  const hasKey = typeof raw.curseforgeApiKey === 'string' && raw.curseforgeApiKey.trim().length > 0;
  return {
    ...raw,
    curseforgeApiKey: '',
    hasCurseforgeApiKey: hasKey,
  };
}

const initialAppSettings = readAppSettingsSync();
if (typeof initialAppSettings.curseforgeApiKey === 'string' && initialAppSettings.curseforgeApiKey.trim()) {
  modAggregator.setCurseforgeApiKey(initialAppSettings.curseforgeApiKey);
}

app.get('/api/settings', async () => {
  return maskSettings(readAppSettingsSync());
});

app.post('/api/settings', async (req) => {
  const body = (req.body as Record<string, any>) || {};
  const existing = readAppSettingsSync();
  const merged: Record<string, any> = { ...existing, ...body };
  delete merged.hasCurseforgeApiKey;
  delete merged.clearCurseforgeApiKey;

  if (body.clearCurseforgeApiKey === true) {
    merged.curseforgeApiKey = '';
  } else if (typeof body.curseforgeApiKey === 'string' && body.curseforgeApiKey.trim().length > 0) {
    merged.curseforgeApiKey = body.curseforgeApiKey.trim();
  } else {
    merged.curseforgeApiKey = existing.curseforgeApiKey || '';
  }

  await saveAppSettings(merged);
  modAggregator.setCurseforgeApiKey(merged.curseforgeApiKey || '');
  return { success: true, settings: maskSettings(merged) };
});

app.get('/api/app/update/check', async () => {
  const autoUpdate = readAppSettingsSync().autoUpdate !== false;
  try {
    const { version, asset } = await inspectLatest();
    const newer = compareVersions(version, APP_VERSION) > 0;
    const updateAvailable = newer && !!asset;
    return {
      success: !newer || !!asset,
      currentVersion: APP_VERSION,
      latestVersion: version,
      updateAvailable,
      autoUpdate,
      releaseUrl: 'https://github.com/' + UPDATE_REPO + '/releases',
      assetName: asset?.name,
      token: updateAvailable && asset ? issueToken(asset) : undefined,
      message: newer && !asset ? 'Official installer SHA-256 is missing or metadata is invalid.' : undefined,
    };
  } catch {
    return {
      success: false,
      currentVersion: APP_VERSION,
      autoUpdate,
      updateAvailable: false,
      message: 'Could not verify official GitHub release.',
    };
  }
});

app.post('/api/app/update/install', async (req, reply) => {
  const asset = consumeToken(req.body);
  if (!asset) {
    return reply.status(400).send({ success: false, message: 'Confirm the verified update in settings and check again.' });
  }
  try {
    const latest = await inspectLatest();
    if (
      compareVersions(latest.version, APP_VERSION) <= 0 ||
      !latest.asset ||
      latest.asset.url !== asset.url ||
      latest.asset.digest !== asset.digest ||
      latest.asset.size !== asset.size
    ) {
      throw Error('Release changed');
    }
    const installerPath = await downloadVerified(asset);
    const child = spawn(installerPath, [], { detached: true, stdio: 'ignore', shell: false });
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
    return { success: true, installerPath, message: 'Verified installer started.' };
  } catch {
    return reply.status(502).send({ success: false, message: 'Official installer verification or launch failed.' });
  }
});

// ==================== OPENGRAPH BANNER & JOIN GATEWAY ====================
await app.register(joinRoutes, { serverManager, tunnelManager });

// ==================== MINECRAFT CHUNK-LOADER BOTS API ====================

app.get('/api/bots', async () => {
  return {
    success: true,
    bots: await botService.syncFromRust(),
  };
});

app.post('/api/bots/spawn', async (req, reply) => {
  const body = req.body as {
    username?: string;
    name?: string;
    x?: number;
    y?: number;
    z?: number;
    dimension?: string;
    accessToken?: string;
    stayOnline?: boolean;
  };

  try {
    const props = serverManager.readProperties();
    const rawPort = Number(props['server-port']);
    const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 25565;

    const bot = await botService.spawnBot({
      username: body?.username || body?.name,
      x: body?.x,
      y: body?.y,
      z: body?.z,
      dimension: body?.dimension,
      host: '127.0.0.1',
      port,
      gameVersion: serverManager.getVersion(),
      accessToken: body?.accessToken,
      stayOnline: body?.stayOnline,
    });
    return { success: true, bot };
  } catch (err: any) {
    return reply.status(400).send({ success: false, message: err?.message || 'Ошибка запуска бота' });
  }
});

app.post('/api/bots/:id/teleport', async (req, reply) => {
  const { id } = req.params as { id: string };
  const body = req.body as {
    x?: unknown;
    y?: unknown;
    z?: unknown;
    dimension?: string;
  };

  if (
    typeof body?.x !== 'number' || !Number.isFinite(body.x) ||
    typeof body?.y !== 'number' || !Number.isFinite(body.y) ||
    typeof body?.z !== 'number' || !Number.isFinite(body.z)
  ) {
    return reply.status(400).send({
      success: false,
      message: 'Координаты x, y, z должны быть конечными числами.',
    });
  }

  try {
    const bot = await botService.teleportBot(id, body.x, body.y, body.z, body.dimension);
    return { success: true, bot };
  } catch (err: any) {
    return reply.status(400).send({ success: false, message: err?.message || 'Ошибка телепортации' });
  }
});

app.post('/api/bots/:id/chat', async (req, reply) => {
  const { id } = req.params as { id: string };
  const body = req.body as { message?: string };
  if (!body?.message || !body.message.trim()) {
    return reply.status(400).send({ success: false, message: 'Сообщение не может быть пустым.' });
  }
  try {
    const result = await botService.sendChat(id, body.message.trim());
    return { success: true, ...result };
  } catch (err: any) {
    return reply.status(400).send({ success: false, message: err?.message || 'Ошибка отправки сообщения' });
  }
});

app.delete('/api/bots/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const ok = await botService.stopBot(id);
  if (!ok) {
    return reply.status(404).send({ success: false, message: 'Бот не найден' });
  }
  return { success: true, message: 'Бот отключен' };
});

app.get('/api/bots/:id/pov', async (req, reply) => {
  const { id } = req.params as { id: string };
  try {
    const pov = await botService.getBotPov(id);
    return { success: true, ...pov };
  } catch (err: any) {
    return reply.status(404).send({ success: false, message: err?.message || 'Бот не найден' });
  }
});

app.post('/api/bots/:id/control', async (req, reply) => {
  const { id } = req.params as { id: string };
  const body = (req.body as BotControlPayload) || {};
  try {
    const bot = await botService.controlBot(id, body);
    return { success: true, bot };
  } catch (err: any) {
    return reply.status(400).send({ success: false, message: err?.message || 'Ошибка управления ботом' });
  }
});

app.post('/api/bots/:id/lock', async (req, reply) => {
  const { id } = req.params as { id: string };
  const body = (req.body as {
    locked?: boolean;
    x?: number;
    y?: number;
    z?: number;
    yaw?: number;
    pitch?: number;
  }) || {};
  try {
    const bot = await botService.lockBot(id, {
      locked: Boolean(body.locked),
      x: body.x,
      y: body.y,
      z: body.z,
      yaw: body.yaw,
      pitch: body.pitch,
    });
    return { success: true, bot };
  } catch (err: any) {
    return reply.status(404).send({ success: false, message: err?.message || 'Бот не найден' });
  }
});

app.get('/api/bots/macros', async () => {
  return { success: true, macros: botMacroStore.list() };
});

app.post('/api/bots/macros', async (req, reply) => {
  const body = (req.body as {
    name?: string;
    botId?: string;
    durationMs?: number;
    events?: BotMacroEvent[];
  }) || {};
  try {
    const macro = botMacroStore.create({
      name: body.name || 'Новый сценарий',
      botId: body.botId,
      durationMs: Number(body.durationMs) || 0,
      events: Array.isArray(body.events) ? body.events : [],
    });
    return { success: true, macro };
  } catch (err: any) {
    return reply.status(400).send({ success: false, message: err?.message || 'Ошибка сохранения макроса' });
  }
});

app.put('/api/bots/macros/:macroId', async (req, reply) => {
  const { macroId } = req.params as { macroId: string };
  const body = (req.body as {
    name?: string;
    durationMs?: number;
    events?: BotMacroEvent[];
  }) || {};
  const macro = botMacroStore.update(macroId, body);
  if (!macro) {
    return reply.status(404).send({ success: false, message: 'Макрос не найден' });
  }
  return { success: true, macro };
});

app.delete('/api/bots/macros/:macroId', async (req, reply) => {
  const { macroId } = req.params as { macroId: string };
  const ok = botMacroStore.remove(macroId);
  if (!ok) {
    return reply.status(404).send({ success: false, message: 'Макрос не найден' });
  }
  return { success: true };
});

app.post('/api/bots/:id/macros/:macroId/play', async (req, reply) => {
  const { id, macroId } = req.params as { id: string; macroId: string };
  const body = (req.body as { startMs?: number; endMs?: number; loop?: boolean }) || {};
  try {
    return botService.playMacro(id, macroId, body);
  } catch (err: any) {
    return reply.status(400).send({ success: false, message: err?.message || 'Ошибка воспроизведения' });
  }
});

app.post('/api/bots/:id/macros/stop', async (req, reply) => {
  const { id } = req.params as { id: string };
  try {
    return botService.stopMacro(id);
  } catch (err: any) {
    return reply.status(404).send({ success: false, message: err?.message || 'Бот не найден' });
  }
});

function isFileSecurityError(err: unknown): boolean {
  const msg = (err as any)?.message;
  if (typeof msg !== 'string') return false;
  return (
    msg.includes('Доступ запрещен') ||
    msg.includes('безопасности') ||
    msg.includes('запрещена') ||
    msg.includes('запрещён') ||
    msg.includes('Некорректное имя файла') ||
    msg.includes('Недопустимое расширение') ||
    msg.includes('Path Traversal')
  );
}

app.get('/api/files', async (req, reply) => {
  const query = req.query as { path?: string };
  try {
    return await fileManager.listFiles(query.path || '');
  } catch (err: any) {
    const status = isFileSecurityError(err) ? 403 : 500;
    return reply.status(status).send({ success: false, message: err?.message || 'Ошибка чтения списка файлов' });
  }
});

app.get('/api/files/search', async (req, reply) => {
  const query = req.query as { q?: string; mode?: 'name' | 'content' | 'both' };
  try {
    return {
      success: true,
      results: await fileManager.searchFiles(query.q || '', query.mode || 'both'),
    };
  } catch (err: any) {
    return reply.status(500).send({ success: false, message: err?.message || 'Ошибка поиска по файлам' });
  }
});

app.get('/api/files/read', async (req, reply) => {
  const query = req.query as { path?: string };
  if (!query.path) return { content: '' };
  try {
    const content = await fileManager.readFile(query.path);
    return { content };
  } catch (err: any) {
    const status = isFileSecurityError(err) ? 403 : err?.code === 'ENOENT' ? 404 : 500;
    return reply.status(status).send({ success: false, message: err?.message || 'Ошибка чтения файла' });
  }
});

app.post('/api/files/save', async (req, reply) => {
  const body = req.body as { path?: string; content?: string };
  if (!body?.path) return reply.status(400).send({ success: false, message: 'Путь не указан.' });
  try {
    await fileManager.saveFile(body.path, body.content ?? '');
    return { success: true };
  } catch (err: any) {
    const status = isFileSecurityError(err) ? 403 : 500;
    return reply.status(status).send({ success: false, message: err?.message || 'Ошибка сохранения файла' });
  }
});

app.post('/api/files/upload', async (req, reply) => {
  try {
    const queryParams = req.query as { targetPath?: string; path?: string };
    const targetPath = (queryParams?.targetPath || queryParams?.path || '').trim();
    const savedEntries: FileEntry[] = [];
    let fieldTargetPath = targetPath;

    const parts = req.parts();
    for await (const part of parts) {
      if (part.type === 'file') {
        const entry = await fileManager.saveUploadedStream(fieldTargetPath, part.filename, part.file);
        savedEntries.push(entry);
      } else if ((part.fieldname === 'targetPath' || part.fieldname === 'path') && !targetPath) {
        fieldTargetPath = String(part.value || '').trim();
      }
    }

    if (savedEntries.length === 0) {
      return reply.status(400).send({ success: false, message: 'Файл не передан.' });
    }

    return {
      success: true,
      files: savedEntries,
      file: savedEntries[0],
      message: `Загружено файлов: ${savedEntries.length}`,
    };
  } catch (err: any) {
    const status = isFileSecurityError(err) ? 403 : 500;
    return reply.status(status).send({ success: false, message: err?.message || 'Ошибка загрузки файла' });
  }
});

// ==================== WORLDS & BACKUPS ====================

app.get('/api/worlds', async () => {
  const props = serverManager.readProperties();
  const currentWorld = (props['level-name'] as string) || 'world';
  return fileManager.listWorlds(currentWorld);
});

app.post('/api/worlds', async (req, reply) => {
  const body = (req.body as CreateWorldPayload) || ({} as CreateWorldPayload);
  const setActive = body.setActive !== false;
  if (setActive && serverManager.getStatus() !== 'offline') {
    return reply.status(409).send({
      success: false,
      message: 'Остановите сервер перед созданием и активацией нового мира.',
    });
  }
  try {
    const world = await fileManager.createWorld({
      name: body.name,
      seed: body.seed,
      generator: body.generator,
      hardcore: body.hardcore,
      setActive,
    });
    if (setActive) {
      const props = serverManager.readProperties();
      props['level-name'] = world.name;
      props['level-seed'] = body.seed ? String(body.seed).trim() : '';
      props['hardcore'] = Boolean(body.hardcore);
      props['level-type'] =
        body.generator === 'flat'
          ? 'minecraft:flat'
          : body.generator === 'largeBiomes'
            ? 'minecraft:large_biomes'
            : body.generator === 'amplified'
              ? 'minecraft:amplified'
              : 'minecraft:normal';
      serverManager.writeProperties(props);
    }
    return {
      success: true,
      world,
      requiresRestart: setActive,
      message: `Мир "${world.name}" успешно создан${setActive ? ' и выбран активным.' : '.'}`,
    };
  } catch (err: any) {
    const status = isFileSecurityError(err) ? 403 : 400;
    return reply.status(status).send({
      success: false,
      message: err?.message || 'Ошибка создания мира',
    });
  }
});

app.get('/api/worlds/:name/download', async (req, reply) => {
  const { name } = req.params as { name: string };
  try {
    const exported = await fileManager.exportWorldToTempZip(name);
    const stream = fs.createReadStream(exported.filePath);
    reply.raw.once('close', () => {
      void exported.cleanup();
    });
    stream.once('error', () => {
      void exported.cleanup();
    });
    reply.header('Content-Disposition', `attachment; filename="${sanitizeContentDispositionName(exported.fileName)}"`);
    reply.type('application/zip');
    return reply.send(stream);
  } catch (err: any) {
    const status = isFileSecurityError(err) ? 403 : err?.message?.includes('не найден') ? 404 : 500;
    return reply.status(status).send({ success: false, message: err?.message || 'Ошибка экспорта мира' });
  }
});

app.get('/api/backups', async () => fileManager.listBackups());

app.get('/api/backups/:id/download', async (req, reply) => {
  const { id } = req.params as { id: string };
  try {
    const backups = await fileManager.listBackups();
    const target = backups.find((b) => b.id === id || b.fileName === id);
    if (!target) {
      return reply.status(404).send({ success: false, message: 'Бэкап не найден' });
    }
    const backupsDir = path.join(getActiveServerDir(), 'backups');
    const filePath = path.join(backupsDir, path.basename(target.fileName));
    if (!fs.existsSync(backupsDir) || !fs.existsSync(filePath)) {
      return reply.status(404).send({ success: false, message: 'Файл бэкапа не найден' });
    }
    const realBackupsDir = fs.realpathSync(backupsDir);
    const realFilePath = fs.realpathSync(filePath);
    const rel = path.relative(realBackupsDir, realFilePath);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return reply.status(403).send({ success: false, message: 'Доступ запрещен' });
    }
    reply.header('Content-Disposition', `attachment; filename="${sanitizeContentDispositionName(target.fileName)}"`);
    reply.type('application/zip');
    return fs.createReadStream(realFilePath);
  } catch (err: any) {
    return reply.status(500).send({ success: false, message: err?.message || 'Ошибка скачивания бэкапа' });
  }
});

app.post('/api/backups', async (req, reply) => {
  const body = (req.body as { comment?: string; worldName?: string; backupType?: BackupType }) || {};
  try {
    const props = serverManager.readProperties();
    const currentWorld = body.worldName || (props['level-name'] as string) || 'world';
    const bType: BackupType =
      body.backupType === 'full' || body.backupType === 'configs_only' || body.backupType === 'world_only'
        ? body.backupType
        : 'world_only';
    return await fileManager.createBackup(currentWorld, body.comment, bType);
  } catch (err: any) {
    const status = isFileSecurityError(err) ? 403 : 400;
    return reply.status(status).send({ success: false, message: err?.message || 'Ошибка создания резервной копии' });
  }
});

app.post('/api/backups/:id/restore', async (req, reply) => {
  if (serverManager.getStatus() !== 'offline') {
    return reply.status(409).send({
      success: false,
      message: 'Остановите сервер перед восстановлением из резервной копии.',
    });
  }
  const { id } = req.params as { id: string };
  try {
    const props = serverManager.readProperties();
    const currentWorld = (props['level-name'] as string) || 'world';
    const restored = await fileManager.restoreBackup(id, currentWorld);
    return {
      success: true,
      backupId: restored.backupId,
      restoredFiles: restored.restoredFiles,
      message: `Резервная копия "${restored.backupId}" успешно восстановлена (${restored.restoredFiles} файлов → ${restored.restoredTarget}).`,
    };
  } catch (err: any) {
    const status = isFileSecurityError(err) ? 403 : err?.message?.includes('не найден') ? 404 : 400;
    return reply.status(status).send({
      success: false,
      message: err?.message || 'Ошибка восстановления бэкапа',
    });
  }
});

// ==================== CORES & SYSTEM ====================

app.get('/api/cores', async (req) => {
  const query = req.query as { software?: ServerSoftwareType };
  const software = query.software || 'paper';
  return paperMcService.getVersions(software);
});

app.post('/api/server/software', async (req, reply) => {
  const body = req.body as { software?: ServerSoftwareType; version?: string; build?: string } | undefined;
  if (!body?.software || !body?.version) {
    return reply.status(400).send({ success: false, message: 'Не указаны software или version.' });
  }
  if (serverManager.getStatus() !== 'offline') {
    return reply.status(409).send({
      success: false,
      message: 'Остановите сервер перед сменой или переустановкой ядра.',
    });
  }
  const result = await paperMcService.downloadCore(body.software, body.version, body.build);
  if (result.success && result.downloadPath) {
    serverManager.setJarName(path.basename(result.downloadPath));
  }
  return result;
});

app.get('/api/software/progress', async () => {
  return paperMcService.getDownloadProgress();
});

app.get('/api/system/resources', async () => {
  return getAdaptiveMemoryRecommendation();
});

app.get('/api/system/java', async (req) => {
  const query = req.query as { version?: string };
  const gameVersion = query?.version || serverManager.getVersion();
  const requiredVersion = getRequiredJavaVersion(gameVersion);
  const exec = resolveJavaExecutable(requiredVersion);
  return {
    gameVersion,
    requiredVersion,
    found: exec.found,
    compatible: exec.compatible,
    detectedVersion: exec.detectedVersion,
    path: exec.path,
  };
});

app.get('/api/system/java/progress', async () => {
  return getJavaInstallProgress();
});

app.post('/api/system/java/install', async (req, reply) => {
  const body = (req.body as { version?: number }) || {};
  const ver = body.version;
  if (ver !== 8 && ver !== 17 && ver !== 21) {
    return reply.status(400).send({ success: false, message: 'Поддерживаются версии Java: 8, 17 или 21.' });
  }
  return installJavaRuntime(ver as RequiredJavaVersion);
});

const handleScanFolder = async (req: any, reply: any) => {
  const body = req.body as { targetDir?: string; folderPath?: string; path?: string };
  const targetDir = body?.targetDir || body?.folderPath || body?.path;
  if (!targetDir) return reply.status(400).send({ success: false, message: 'Путь к директории не указан.' });
  try {
    const info = await ServerScanner.scanDirectory(targetDir);
    return { success: true, server: info };
  } catch (err: any) {
    const isSec = isFileSecurityError(err);
    return reply.status(isSec ? 403 : 400).send({ success: false, message: err?.message || 'Ошибка сканирования' });
  }
};

app.post('/api/servers/scan', handleScanFolder);
app.post('/api/server/scan-folder', handleScanFolder);

const handleImportFolder = async (req: any, reply: any) => {
  const body = req.body as { targetDir?: string; folderPath?: string; path?: string; name?: string; description?: string };
  const targetDir = body?.targetDir || body?.folderPath || body?.path;
  if (!targetDir) return reply.status(400).send({ success: false, message: 'Путь к директории не указан.' });
  try {
    const scanned = await ServerScanner.scanDirectory(targetDir);
    const serverId = `srv-${Date.now()}`;
    const newServer = {
      id: serverId,
      name: body.name || scanned.name,
      description: body.description?.trim() || undefined,
      software: scanned.software,
      version: scanned.version,
      port: scanned.port,
      jarName: scanned.jarName,
      serverDir: scanned.serverDir,
      autoStart: false,
      lastPlayed: 'Сегодня',
      isCurrent: true,
    };

    const existing = await readServersList();
    const serversList = [...existing.map((s: any) => ({ ...s, isCurrent: false })), newServer];
    await writeServersList(serversList);

    switchActiveServer(scanned.serverDir, scanned.jarName, scanned.port);
    return { success: true, server: newServer };
  } catch (err: any) {
    const isSec = isFileSecurityError(err);
    return reply.status(isSec ? 403 : 400).send({ success: false, message: err?.message || 'Ошибка импорта сервера' });
  }
};

app.post('/api/servers/import', handleImportFolder);
app.post('/api/server/import', handleImportFolder);

app.get('/api/servers', async () => {
  const list = await readServersList();
  if (list.length > 0) {
    let changed = false;
    const actualVer = serverManager.getVersion();
    const actualSoft = serverManager.detectSoftware();
    const synced = list.map((s: any) => {
      if (s.isCurrent) {
        if (s.version !== actualVer || s.software !== actualSoft) {
          changed = true;
          return { ...s, version: actualVer, software: actualSoft };
        }
      }
      return s;
    });
    if (changed) {
      await writeServersList(synced).catch(() => {});
    }
    return synced;
  }

  const defaultServer = {
    id: 'srv-1',
    name: 'Основной сервер',
    software: serverManager.detectSoftware(),
    version: serverManager.getVersion(),
    port: Number(serverManager.readProperties()['server-port']) || 25565,
    jarName: 'server.jar',
    serverDir: serverManager.getServerDir(),
    autoStart: false,
    lastPlayed: 'Сегодня',
    isCurrent: true,
  };
  await writeServersList([defaultServer]).catch(() => {});
  return [defaultServer];
});

app.post('/api/servers/create', async (req, reply) => {
  const body = (req.body as { name?: string; software?: string; version?: string; port?: number; maxMemoryMb?: number }) || {};
  const name = (body.name || 'Новый сервер').replace(/[\r\n\0]/g, ' ').trim();
  const software = (body.software || 'paper') as any;
  const version = (body.version || '1.20.4').trim();
  const serverId = `srv-${Date.now()}`;
  const targetDir = path.resolve(DATA_DIR, `server-${serverId}`);

  try {
    if (serverManager.getStatus() !== 'offline') {
      return reply.status(409).send({ success: false, message: 'Остановите текущий сервер перед созданием нового.' });
    }

    const existing = await readServersList();
    const usedPorts = new Set<number>(existing.map((s: any) => Number(s.port)).filter((p) => Number.isInteger(p)));
    let port = body.port ? Number(body.port) : 25565;
    if (body.port && usedPorts.has(port)) {
      return reply.status(409).send({ success: false, message: `Порт ${port} уже используется другим сервером.` });
    }
    while (!body.port && usedPorts.has(port)) {
      port++;
    }
    const rconPort = 25575 + existing.length;
    const rconPassword = crypto.randomBytes(24).toString('base64url');
    const maxMemoryMb =
      typeof body.maxMemoryMb === 'number' && body.maxMemoryMb >= 512 && body.maxMemoryMb <= 65536
        ? Math.round(body.maxMemoryMb)
        : 4096;

    await fs.promises.mkdir(targetDir, { recursive: true });
    await fs.promises.writeFile(
      path.join(targetDir, 'server.properties'),
      [
        '# Minecraft server properties',
        `server-port=${port}`,
        `motd=${name}`,
        'online-mode=false',
        'enable-rcon=false',
        `rcon.port=${rconPort}`,
        `rcon.password=${rconPassword}`,
      ].join('\n') + '\n',
      'utf8'
    );
    await fs.promises.writeFile(path.join(targetDir, 'eula.txt'), 'eula=true\n', 'utf8');
    await fs.promises.writeFile(
      path.join(targetDir, 'craftsphere-server.json'),
      JSON.stringify({ software, gameVersion: version, jarName: 'server.jar', maxMemoryMb }, null, 2),
      'utf8'
    );

    const newServer = {
      id: serverId,
      name,
      software,
      version,
      port,
      maxMemoryMb,
      jarName: 'server.jar',
      serverDir: targetDir,
      autoStart: false,
      lastPlayed: 'Только что',
      isCurrent: true,
    };

    const updated = [...existing.map((s: any) => ({ ...s, isCurrent: false })), newServer];
    await writeServersList(updated);

    switchActiveServer(targetDir, 'server.jar', port, `${maxMemoryMb}M`);
    return { success: true, server: newServer };
  } catch (err: any) {
    return reply.status(500).send({ success: false, message: err?.message || 'Ошибка создания сервера' });
  }
});

app.delete('/api/servers/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const servers = await readServersList();
  if (servers.length === 0) {
    return reply.status(404).send({ success: false, message: 'Список серверов пуст.' });
  }
  try {
    if (servers.length <= 1) {
      return reply.status(400).send({ success: false, message: 'Нельзя удалить единственный оставшийся сервер.' });
    }
    const target = servers.find((s: any) => s.id === id);
    if (!target) {
      return reply.status(404).send({ success: false, message: `Сервер с ID ${id} не найден.` });
    }
    if (target.isCurrent && serverManager.getStatus() !== 'offline') {
      return reply.status(409).send({ success: false, message: 'Остановите активный сервер перед удалением.' });
    }

    const filtered = servers.filter((s: any) => s.id !== id);
    if (target.isCurrent && filtered.length > 0) {
      filtered[0].isCurrent = true;
      const next = filtered[0];
      switchActiveServer(next.serverDir, next.jarName, next.port);
    }
    await writeServersList(filtered);
    return { success: true, servers: filtered };
  } catch (err: any) {
    return reply.status(500).send({ success: false, message: err?.message || 'Ошибка удаления сервера' });
  }
});

app.post('/api/servers/switch/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const servers = await readServersList();
  if (servers.length === 0) {
    return reply.status(404).send({ success: false, message: 'Список серверов пуст.' });
  }
  try {
    const target = servers.find((s: any) => s.id === id);
    if (!target) {
      return reply.status(404).send({ success: false, message: `Сервер с ID ${id} не найден.` });
    }

    // Перепроверяем сохранённый путь против symlink/traversal/системных папок
    const validatedDir = validateServerImportPath(target.serverDir);
    const maxMem = target.maxMemoryMb ? `${Math.round(Number(target.maxMemoryMb))}M` : undefined;
    switchActiveServer(validatedDir, target.jarName, target.port, maxMem);

    const updated = servers.map((s: any) => ({
      ...s,
      isCurrent: s.id === id,
    }));
    await writeServersList(updated);

    return { success: true, currentServerId: id, server: { ...target, serverDir: validatedDir } };
  } catch (err: any) {
    const status = isFileSecurityError(err) ? 403 : 500;
    return reply.status(status).send({ success: false, message: err?.message || 'Ошибка переключения сервера' });
  }
});

app.get('/api/autostart', async () => {
  const config = autostartManager.getAutostartConfig();
  const isTaskRegistered = await autostartManager.isTaskRegistered();
  return { ...config, isTaskRegistered };
});

app.post('/api/autostart', async (req) => {
  const body = req.body as { enabled: boolean; serverIds: string[] };
  autostartManager.saveAutostartConfig(body.enabled, body.serverIds || []);
  const result = await autostartManager.setWindowsAutostart(body.enabled);
  return { success: result.success, message: result.message, enabled: body.enabled };
});

// ==================== WEBSOCKET ====================

const activeSockets = new Set<WebSocket>();

function safeBroadcast(payload: string): void {
  for (const socket of activeSockets) {
    if (socket.readyState === 1) {
      if (socket.bufferedAmount > MAX_WS_BACKPRESSURE_BYTES) {
        continue;
      }
      try {
        socket.send(payload);
      } catch {
        activeSockets.delete(socket);
      }
    } else {
      activeSockets.delete(socket);
    }
  }
}

serverManager.on('log', (line: string) => {
  safeBroadcast(JSON.stringify({ type: 'log', message: line, timestamp: Date.now() }));
});

serverManager.on('status', (status: string) => {
  safeBroadcast(JSON.stringify({ type: 'status', status, timestamp: Date.now() }));
});

paperMcService.on('progress', (progress) => {
  safeBroadcast(JSON.stringify({ type: 'core_download_progress', progress, timestamp: Date.now() }));
});

modAggregator.on('download_progress', (progress: ModDownloadProgress) => {
  safeBroadcast(JSON.stringify({ type: 'mod_download_progress', progress, timestamp: Date.now() }));
});

botService.on('bot_state', (bots) => {
  safeBroadcast(JSON.stringify({ type: 'bot_state', bots, timestamp: Date.now() }));
});

const metricsInterval = setInterval(() => {
  if (activeSockets.size === 0) return;
  const metrics = serverManager.getMetrics();
  safeBroadcast(
    JSON.stringify({
      type: 'metrics',
      data: metrics,
      status: serverManager.getStatus(),
      playerCount: serverManager.getOnlinePlayers().length,
    })
  );
}, 2000);

if (metricsInterval.unref) {
  metricsInterval.unref();
}

app.get('/ws', { websocket: true }, (connection: any) => {
  const socket: WebSocket = connection?.socket ?? connection;
  if (activeSockets.size >= MAX_WS_CLIENTS) {
    try {
      socket.close(1013, 'Too many WebSocket connections');
    } catch {}
    return;
  }
  activeSockets.add(socket);

  socket.on('error', () => {
    activeSockets.delete(socket);
  });

  for (const logLine of serverManager.getRecentLogs()) {
    try {
      if (socket.readyState === 1) {
        socket.send(
          JSON.stringify({
            type: 'log',
            message: logLine,
            timestamp: Date.now(),
          })
        );
      }
    } catch {
      break;
    }
  }

  socket.on('message', (data: Buffer | string) => {
    try {
      const parsed = JSON.parse(data.toString());
      if (parsed.type === 'command' && typeof parsed.command === 'string' && parsed.command.trim()) {
        serverManager.sendCommand(parsed.command);
      }
    } catch {}
  });

  socket.on('close', () => {
    activeSockets.delete(socket);
  });
});

if (frontendStaticDir) {
  app.setNotFoundHandler((req, reply) => {
    if (req.raw.url && req.raw.url.startsWith('/api')) {
      reply.code(404).send({ error: 'Endpoint not found' });
      return;
    }
    reply.sendFile('index.html');
  });
}

let shuttingDown = false;
async function gracefulShutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[CraftSphere Backend] Получен сигнал ${signal}, завершение работы...`);
  clearInterval(metricsInterval);
  for (const ws of activeSockets) {
    try {
      ws.close(1001, 'Server shutting down');
    } catch {}
  }
  activeSockets.clear();
  try {
    botService.dispose();
  } catch {}
  await tunnelManager.stopTunnel().catch(() => {});
  await serverManager.kill().catch(() => {});
  await app.close().catch(() => {});
  process.exit(0);
}

process.once('SIGINT', () => {
  void gracefulShutdown('SIGINT');
});
process.once('SIGTERM', () => {
  void gracefulShutdown('SIGTERM');
});

try {
  await app.listen({ port: PORT, host: '127.0.0.1' });
  console.log(`[CraftSphere Backend] Сервер запущен на http://127.0.0.1:${PORT}`);
  if (frontendStaticDir) {
    console.log(`[CraftSphere Web UI] Интерфейс без GUI доступен в браузере: http://127.0.0.1:${PORT}`);
  }
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
