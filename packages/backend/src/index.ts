import fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyWebsocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import type { WebSocket } from 'ws';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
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
import {
  getAdaptiveMemoryRecommendation,
  getRequiredJavaVersion,
  resolveJavaExecutable,
  installJavaRuntime,
  getJavaInstallProgress,
  type RequiredJavaVersion,
} from './java-runtime.js';
import { generateOgBannerSvg, sanitizeRoomCode } from './og-image.js';
import joinRoutes from './api/routes/join.js';
import { botService, type BotControlPayload } from './bot-manager.js';
import { botMacroStore, type BotMacroEvent } from './bot-macros.js';
import type { ServerFullState, ServerSoftwareType, FileEntry } from '@craft-sphere/shared';

const PORT = Number(process.env.PORT || process.env.CRAFTSPHERE_PORT) || 3001;
const DATA_DIR = process.env.CRAFTSPHERE_DATA_DIR
  ? path.resolve(process.env.CRAFTSPHERE_DATA_DIR)
  : process.cwd();

function resolveServerDir(): string {
  if (process.env.CRAFTSPHERE_SERVER_DIR) {
    return path.resolve(process.env.CRAFTSPHERE_SERVER_DIR);
  }
  const candidates = [
    path.resolve(DATA_DIR, 'server'),
    path.resolve(process.cwd(), 'server'),
    path.resolve(process.cwd(), '../../server'),
    path.resolve(process.cwd(), '../server'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.existsSync(path.join(c, 'server.properties'))) {
      return c;
    }
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return path.resolve(DATA_DIR, 'server');
}

const serverDir = resolveServerDir();

const serverManager = new ServerManager(serverDir);
const initialProps = serverManager.readProperties();
const initialPort = Number(initialProps['server-port']) || 25565;
const modAggregator = new ModAggregatorService(serverDir);
const tunnelManager = new TunnelManager(initialPort);
const vpnCatalogService = new VpnCatalogService();
const paperMcService = new PaperMcService(serverDir);
const fileManager = new FileManager(serverDir);
const playerManager = new PlayerManager(serverDir, serverManager);
const autostartManager = new AutostartManager(DATA_DIR);

const app = fastify({ logger: false });

await app.register(cors, {
  origin: (origin, cb) => {
    if (
      !origin ||
      origin === 'null' ||
      origin === 'file://' ||
      origin.startsWith('file:') ||
      origin.startsWith('app:') ||
      origin.startsWith('electron:') ||
      origin.startsWith('vscode-file:') ||
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
    ) {
      cb(null, true);
      return;
    }
    cb(new Error('Origin not allowed'), false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
});

await app.register(multipart, {
  limits: {
    fileSize: 500 * 1024 * 1024,
  },
});

await app.register(fastifyWebsocket);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Локализация путей для раздачи UI без графической оболочки (Headless Web UI)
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

// Health check endpoint
app.get('/api/health', async () => ({
  status: 'ok',
  version: '1.0.0',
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

  const serversFile = path.resolve(DATA_DIR, 'servers.json');
  let serversList: ServerFullState['servers'] = [
    {
      id: 'srv-1',
      name: 'Основной мир (Vanilla+)',
      software: serverManager.detectSoftware(),
      version: serverManager.getVersion(),
      port,
      autoStart: false,
      lastPlayed: 'Сегодня',
      isCurrent: true,
    },
  ];
  let currentServerId = 'srv-1';
  if (fs.existsSync(serversFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(serversFile, 'utf8'));
      if (Array.isArray(parsed) && parsed.length > 0) {
        const active = parsed.find((s: any) => s.isCurrent) || parsed[0];
        currentServerId = active.id;
        serversList = parsed.map((s: any) => ({
          ...s,
          software: s.id === currentServerId ? serverManager.detectSoftware() : s.software,
          version: s.id === currentServerId ? serverManager.getVersion() : s.version,
          port: s.id === currentServerId ? port : s.port,
          isCurrent: s.id === currentServerId,
        }));
      }
    } catch {}
  }

  return {
    currentServerId,
    servers: serversList,
    autoStart: false,
    status: serverManager.getStatus(),
    metrics: serverManager.getMetrics(),
    software: serverManager.detectSoftware(),
    version: serverManager.getVersion(),
    ip: tunnelStatus.publicAddress.split(':')[0] || '127.0.0.1',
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
  serverManager.kill();
  return { success: true, message: 'Процесс принудительно остановлен.' };
});

app.post('/api/server/command', async (req) => {
  const body = req.body as { command?: string };
  if (!body?.command) return { success: false, message: 'Команда не указана.' };
  const ok = serverManager.sendCommand(body.command);
  return { success: ok };
});

app.get('/api/server/properties', async () => serverManager.readProperties());
app.post('/api/server/properties', async (req) => {
  const body = req.body as Record<string, any>;
  if (!body) return { success: false, message: 'Свойства не переданы.' };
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
    curseforgeApiKey?: string;
  };
  const headerCfKey = (req.headers['x-curseforge-key'] as string | undefined) || query.curseforgeApiKey;
  if (headerCfKey !== undefined) {
    modAggregator.setCurseforgeApiKey(headerCfKey);
  }
  const searchTerm = query.q || query.query || '';
  const projectType = query.type || 'all';
  const limit = query.limit ? parseInt(query.limit, 10) : 40;
  const offset = query.offset ? parseInt(query.offset, 10) : 0;
  const sort = query.sort || 'popular';
  const source = query.source || 'all';
  const gameVersion = query.gameVersion;
  const result = await modAggregator.search({
    query: searchTerm,
    gameVersion,
    loader: query.loader,
    source,
    type: projectType,
    sort,
    limit,
    offset,
  });
  return result;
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
    const net = await tunnelManager.joinZeroTierNetwork(body.networkId.trim());
    return { success: true, network: net };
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
  const result = await tunnelManager.leaveZeroTierNetwork(body.networkId.trim());
  return result;
});
app.post('/api/tunnel/room/regenerate', async () => {
  tunnelManager.regenerateRoomCode();
  return tunnelManager.getStatus();
});

function getServerModsManifest() {
  const modsPath = path.join(serverDir, 'mods');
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
  const safeName = path.basename(filename);
  const filePath = path.join(serverDir, 'mods', safeName);
  if (!fs.existsSync(filePath)) {
    return reply.status(404).send({ success: false, message: 'Файл мода не найден' });
  }
  const stream = fs.createReadStream(filePath);
  reply.header('Content-Disposition', `attachment; filename="${safeName}"`);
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
    } catch {
      // Relay unreachable or room not found
    }
  }

  return reply.status(404).send({
    success: false,
    hostFound: false,
    roomCode: cleanCode,
    message: 'Адрес сервера не найден. Попросите хоста отправить полную ссылку приглашения (craft-sphere://join?...) или убедитесь, что релей доступен.',
  });
});

const SETTINGS_FILE = path.resolve(DATA_DIR, 'app-settings.json');
function readAppSettings(): Record<string, any> {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    }
  } catch {}
  return {};
}
const initialAppSettings = readAppSettings();
if (typeof initialAppSettings.curseforgeApiKey === 'string') {
  modAggregator.setCurseforgeApiKey(initialAppSettings.curseforgeApiKey);
}

app.get('/api/settings', async () => {
  return readAppSettings();
});

app.post('/api/settings', async (req) => {
  const body = (req.body as Record<string, any>) || {};
  const merged = { ...readAppSettings(), ...body };
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(merged, null, 2), 'utf8');
  } catch {}
  if (typeof merged.curseforgeApiKey === 'string') {
    modAggregator.setCurseforgeApiKey(merged.curseforgeApiKey);
  }
  return { success: true, settings: merged };
});

const APP_VERSION = '1.4.0';
const GITHUB_UPDATE_REPO = 'kotpers67-spec/craft-sphere';

function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

app.get('/api/app/update/check', async () => {
  const settings = readAppSettings();
  const autoUpdate = settings.autoUpdate !== false;
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_UPDATE_REPO}/releases/latest`, {
      headers: {
        'User-Agent': `CraftSphere/${APP_VERSION}`,
        Accept: 'application/vnd.github+json',
      },
    });
    if (!res.ok) {
      return {
        success: false,
        currentVersion: APP_VERSION,
        autoUpdate,
        updateAvailable: false,
        message: `Не удалось проверить обновления (HTTP ${res.status}).`,
      };
    }
    const data = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string;
      assets?: Array<{ name: string; browser_download_url: string }>;
    };
    const latestVersion = (data.tag_name || APP_VERSION).replace(/^v/i, '');
    const updateAvailable = compareVersions(latestVersion, APP_VERSION) > 0;
    const exeAsset =
      data.assets?.find((a) => /CraftSphere-Setup-.*\.exe$/i.test(a.name)) ||
      data.assets?.find((a) => /\.exe$/i.test(a.name));

    return {
      success: true,
      currentVersion: APP_VERSION,
      latestVersion,
      updateAvailable,
      autoUpdate,
      releaseUrl: data.html_url || `https://github.com/${GITHUB_UPDATE_REPO}/releases`,
      downloadUrl: exeAsset?.browser_download_url || '',
      assetName: exeAsset?.name || `CraftSphere-Setup-${latestVersion}.exe`,
      releaseNotes: data.body || '',
    };
  } catch (err: any) {
    return {
      success: false,
      currentVersion: APP_VERSION,
      autoUpdate,
      updateAvailable: false,
      message: err?.message || 'Ошибка сети при проверке обновлений.',
    };
  }
});

app.post('/api/app/update/install', async (req, reply) => {
  const body = (req.body as { downloadUrl?: string; assetName?: string }) || {};
  if (!body.downloadUrl || !body.downloadUrl.startsWith('https://')) {
    return reply.status(400).send({ success: false, message: 'Некорректная ссылка на обновление.' });
  }
  try {
    const res = await fetch(body.downloadUrl, {
      headers: { 'User-Agent': `CraftSphere/${APP_VERSION}` },
    });
    if (!res.ok) {
      return reply.status(502).send({ success: false, message: `Ошибка скачивания (HTTP ${res.status}).` });
    }
    const { default: os } = await import('node:os');
    const safeName = path.basename(body.assetName || 'CraftSphere-Setup-update.exe').replace(/[^a-zA-Z0-9._-]/g, '_');
    const outPath = path.join(os.tmpdir(), safeName);
    const arrBuf = await res.arrayBuffer();
    fs.writeFileSync(outPath, Buffer.from(arrBuf));

    const { spawn } = await import('node:child_process');
    const child = spawn(outPath, [], { detached: true, stdio: 'ignore' });
    child.unref();
    return { success: true, installerPath: outPath, message: 'Установщик обновления запущен.' };
  } catch (err: any) {
    return reply.status(500).send({ success: false, message: err?.message || 'Не удалось установить обновление.' });
  }
});

// ==================== OPENGRAPH BANNER & JOIN GATEWAY ====================
await app.register(joinRoutes, { serverManager, tunnelManager });

app.get('/api/og', async (req, reply) => {
  const currentCode = tunnelManager.getRoomCode() || 'CRAFT-01';
  const query = req.query as {
    version?: string;
    network?: string;
    security?: string;
    motd?: string;
    status?: string;
  };

  const detectedSoftware = serverManager.detectSoftware();
  const detectedVersion = serverManager.getVersion();
  const defaultVersion = detectedSoftware && detectedVersion
    ? `${detectedSoftware.charAt(0).toUpperCase() + detectedSoftware.slice(1)} ${detectedVersion}`
    : 'Paper 1.20.4';

  const svg = generateOgBannerSvg({
    code: sanitizeRoomCode(currentCode),
    serverVersion: query.version || defaultVersion,
    networkMode: query.network || 'P2P Mesh / ByeDPI',
    security: query.security || 'Защита P2P',
    motd: query.motd || (serverManager.readProperties()['motd'] as string) || 'CraftSphere Server',
    statusText: query.status || (serverManager.getStatus() === 'online' ? 'СЕРВЕР ОНЛАЙН' : 'СЕТЬ АКТИВНА'),
  });

  reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
  reply.header('Cache-Control', 'public, max-age=300, s-maxage=3600');
  return reply.send(svg);
});

// ==================== MINECRAFT CHUNK-LOADER BOTS API ====================

app.get('/api/bots', async () => {
  return {
    success: true,
    bots: botService.listBots(),
  };
});

app.post('/api/bots/spawn', async (req, reply) => {
  const body = req.body as {
    username?: string;
    x?: number;
    y?: number;
    z?: number;
    dimension?: string;
  };

  try {
    const props = serverManager.readProperties();
    const rawPort = Number(props['server-port']);
    const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 25565;

    const bot = await botService.spawnBot({
      username: body?.username,
      x: body?.x,
      y: body?.y,
      z: body?.z,
      dimension: body?.dimension,
      host: '127.0.0.1',
      port,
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
    const pov = botService.getBotPov(id);
    return { success: true, ...pov };
  } catch (err: any) {
    return reply.status(404).send({ success: false, message: err?.message || 'Бот не найден' });
  }
});

app.post('/api/bots/:id/control', async (req, reply) => {
  const { id } = req.params as { id: string };
  const body = (req.body as BotControlPayload) || {};
  try {
    const bot = botService.controlBot(id, body);
    return { success: true, bot };
  } catch (err: any) {
    return reply.status(404).send({ success: false, message: err?.message || 'Бот не найден' });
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
    const bot = botService.lockBot(id, {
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
    let targetPath = (req.query as { targetPath?: string; path?: string })?.targetPath || (req.query as { targetPath?: string; path?: string })?.path || '';
    const savedEntries: FileEntry[] = [];

    const parts = req.parts();
    for await (const part of parts) {
      if (part.type === 'file') {
        const entry = await fileManager.saveUploadedStream(targetPath, part.filename, part.file);
        savedEntries.push(entry);
      } else {
        if (part.fieldname === 'targetPath' || part.fieldname === 'path') {
          targetPath = (part.value as string) || targetPath;
        }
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

app.get('/api/worlds', async () => {
  const props = serverManager.readProperties();
  const currentWorld = (props['level-name'] as string) || 'world';
  return fileManager.listWorlds(currentWorld);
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
    const backupsDir = path.join(serverManager.getServerDir(), 'backups');
    const filePath = path.join(backupsDir, path.basename(target.fileName));
    if (!fs.existsSync(filePath)) {
      return reply.status(404).send({ success: false, message: 'Файл бэкапа не найден' });
    }
    reply.header('Content-Disposition', `attachment; filename="${path.basename(target.fileName)}"`);
    reply.type('application/zip');
    return fs.createReadStream(filePath);
  } catch (err: any) {
    return reply.status(500).send({ success: false, message: err?.message || 'Ошибка скачивания бэкапа' });
  }
});

app.get('/api/worlds/:name/download', async (req, reply) => {
  const { name } = req.params as { name: string };
  try {
    const safeName = path.basename(name);
    const worldDir = path.join(serverManager.getServerDir(), safeName);
    if (!fs.existsSync(worldDir) || !fs.statSync(worldDir).isDirectory()) {
      return reply.status(404).send({ success: false, message: 'Мир не найден' });
    }
    const backupsDir = path.join(serverManager.getServerDir(), 'backups');
    await fs.promises.mkdir(backupsDir, { recursive: true });
    const backup = await fileManager.createBackup(safeName, `Экспорт мира ${safeName}`);
    const archivePath = path.join(backupsDir, path.basename(backup.fileName));
    reply.header('Content-Disposition', `attachment; filename="${safeName}.zip"`);
    reply.type('application/zip');
    return fs.createReadStream(archivePath);
  } catch (err: any) {
    return reply.status(500).send({ success: false, message: err?.message || 'Ошибка экспорта мира' });
  }
});

app.post('/api/backups', async (req, reply) => {
  const body = (req.body as { comment?: string; worldName?: string }) || {};
  try {
    const props = serverManager.readProperties();
    const currentWorld = body.worldName || (props['level-name'] as string) || 'world';
    return await fileManager.createBackup(currentWorld, body.comment);
  } catch (err: any) {
    const status = isFileSecurityError(err) ? 403 : 500;
    return reply.status(status).send({ success: false, message: err?.message || 'Ошибка создания резервной копии' });
  }
});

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
  const compatible = exec.found && exec.detectedVersion === requiredVersion;
  return {
    gameVersion,
    requiredVersion,
    found: exec.found,
    compatible,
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
    const isSecurityError = err?.message?.includes('Доступ запрещен') || err?.message?.includes('безопасности');
    return reply.status(isSecurityError ? 403 : 400).send({ success: false, message: err?.message || 'Ошибка сканирования' });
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

    const serversFile = path.resolve(DATA_DIR, 'servers.json');
    let serversList = [newServer];
    if (fs.existsSync(serversFile)) {
      try {
        const existing = JSON.parse(fs.readFileSync(serversFile, 'utf8'));
        if (Array.isArray(existing)) {
          serversList = [...existing.map((s: any) => ({ ...s, isCurrent: false })), newServer];
        }
      } catch {}
    }
    fs.mkdirSync(path.dirname(serversFile), { recursive: true });
    fs.writeFileSync(serversFile, JSON.stringify(serversList, null, 2), 'utf8');

    serverManager.switchServerDir(scanned.serverDir, scanned.jarName);
    fileManager.setServerDir(scanned.serverDir);
    modAggregator.setServerDir(scanned.serverDir);
    playerManager.setServerDir(scanned.serverDir);
    paperMcService.setServerDir(scanned.serverDir);
    tunnelManager.setPort(scanned.port || Number(serverManager.readProperties()['server-port']) || 25565);

    return { success: true, server: newServer };
  } catch (err: any) {
    const isSecurityError = err?.message?.includes('Доступ запрещен') || err?.message?.includes('безопасности');
    return reply.status(isSecurityError ? 403 : 400).send({ success: false, message: err?.message || 'Ошибка импорта сервера' });
  }
};

app.post('/api/servers/import', handleImportFolder);
app.post('/api/server/import', handleImportFolder);

app.get('/api/servers', async () => {
  const serversFile = path.resolve(DATA_DIR, 'servers.json');
  if (fs.existsSync(serversFile)) {
    try {
      const list = JSON.parse(fs.readFileSync(serversFile, 'utf8'));
      if (Array.isArray(list) && list.length > 0) {
        let changed = false;
        const synced = list.map((s: any) => {
          if (s.isCurrent) {
            const actualVer = serverManager.getVersion();
            const actualSoft = serverManager.detectSoftware();
            if (s.version !== actualVer || s.software !== actualSoft) {
              changed = true;
              return { ...s, version: actualVer, software: actualSoft };
            }
          } else if (s.serverDir && fs.existsSync(s.serverDir)) {
            const vhPath = path.join(s.serverDir, 'version_history.json');
            if (fs.existsSync(vhPath)) {
              try {
                const vh = JSON.parse(fs.readFileSync(vhPath, 'utf8'));
                const curVer = typeof vh.currentVersion === 'string' ? vh.currentVersion : '';
                const m = curVer.match(/MC:\s*(\d+\.\d+(?:\.\d+)?)/i) || curVer.match(/(\d+\.\d+(?:\.\d+)?)/);
                if (m && m[1] !== s.version) {
                  changed = true;
                  return { ...s, version: m[1] };
                }
              } catch {}
            }
          }
          return s;
        });
        if (changed) {
          try {
            fs.writeFileSync(serversFile, JSON.stringify(synced, null, 2), 'utf8');
          } catch {}
        }
        return synced;
      }
    } catch {}
  }

  // Инициализация servers.json при первом запуске из текущего активного сервера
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
  try {
    fs.mkdirSync(path.dirname(serversFile), { recursive: true });
    fs.writeFileSync(serversFile, JSON.stringify([defaultServer], null, 2), 'utf8');
  } catch {}
  return [defaultServer];
});

app.post('/api/servers/create', async (req, reply) => {
  const body = (req.body as { name?: string; software?: string; version?: string; port?: number }) || {};
  const name = (body.name || 'Новый сервер').trim();
  const software = (body.software || 'paper') as any;
  const version = (body.version || '1.20.4').trim();
  const serverId = `srv-${Date.now()}`;
  const targetDir = path.resolve(DATA_DIR, `server-${serverId}`);

  try {
    if (serverManager.getStatus() !== 'offline') {
      return reply.status(409).send({ success: false, message: 'Остановите текущий сервер перед созданием нового.' });
    }

    const serversFile = path.resolve(DATA_DIR, 'servers.json');
    let existing: any[] = [];
    if (fs.existsSync(serversFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(serversFile, 'utf8'));
        if (Array.isArray(parsed)) existing = parsed;
      } catch {}
    }

    const port = body.port || 25565 + existing.length;
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(
      path.join(targetDir, 'server.properties'),
      [
        '# Minecraft server properties',
        `server-port=${port}`,
        `motd=${name}`,
        'online-mode=false',
        'enable-rcon=true',
        'rcon.port=25575',
        'rcon.password=craftsphere',
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(path.join(targetDir, 'eula.txt'), 'eula=true\n', 'utf8');
    fs.writeFileSync(
      path.join(targetDir, 'craftsphere-server.json'),
      JSON.stringify({ software, gameVersion: version, jarName: 'server.jar' }, null, 2),
      'utf8'
    );

    const newServer = {
      id: serverId,
      name,
      software,
      version,
      port,
      jarName: 'server.jar',
      serverDir: targetDir,
      autoStart: false,
      lastPlayed: 'Только что',
      isCurrent: true,
    };

    const updated = [...existing.map((s: any) => ({ ...s, isCurrent: false })), newServer];
    fs.mkdirSync(path.dirname(serversFile), { recursive: true });
    fs.writeFileSync(serversFile, JSON.stringify(updated, null, 2), 'utf8');

    serverManager.switchServerDir(targetDir, 'server.jar');
    fileManager.setServerDir(targetDir);
    modAggregator.setServerDir(targetDir);
    playerManager.setServerDir(targetDir);
    paperMcService.setServerDir(targetDir);
    tunnelManager.setPort(port);

    return { success: true, server: newServer };
  } catch (err: any) {
    return reply.status(500).send({ success: false, message: err?.message || 'Ошибка создания сервера' });
  }
});

app.delete('/api/servers/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const serversFile = path.resolve(DATA_DIR, 'servers.json');
  if (!fs.existsSync(serversFile)) {
    return reply.status(404).send({ success: false, message: 'Список серверов пуст.' });
  }
  try {
    const servers = JSON.parse(fs.readFileSync(serversFile, 'utf8'));
    if (!Array.isArray(servers) || servers.length <= 1) {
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
      serverManager.switchServerDir(next.serverDir, next.jarName);
      fileManager.setServerDir(next.serverDir);
      modAggregator.setServerDir(next.serverDir);
      playerManager.setServerDir(next.serverDir);
      paperMcService.setServerDir(next.serverDir);
      tunnelManager.setPort(next.port || 25565);
    }
    fs.writeFileSync(serversFile, JSON.stringify(filtered, null, 2), 'utf8');
    return { success: true, servers: filtered };
  } catch (err: any) {
    return reply.status(500).send({ success: false, message: err?.message || 'Ошибка удаления сервера' });
  }
});

app.post('/api/servers/switch/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const serversFile = path.resolve(DATA_DIR, 'servers.json');
  if (!fs.existsSync(serversFile)) {
    return reply.status(404).send({ success: false, message: 'Список серверов пуст.' });
  }
  try {
    const servers = JSON.parse(fs.readFileSync(serversFile, 'utf8'));
    if (!Array.isArray(servers)) {
      return reply.status(500).send({ success: false, message: 'Некорректный формат servers.json' });
    }
    const target = servers.find((s: any) => s.id === id);
    if (!target) {
      return reply.status(404).send({ success: false, message: `Сервер с ID ${id} не найден.` });
    }

    // Сначала переключаем рабочие каталоги (бросит ошибку, если сервер запущен)
    serverManager.switchServerDir(target.serverDir, target.jarName);
    fileManager.setServerDir(target.serverDir);
    modAggregator.setServerDir(target.serverDir);
    playerManager.setServerDir(target.serverDir);
    paperMcService.setServerDir(target.serverDir);
    tunnelManager.setPort(target.port || Number(serverManager.readProperties()['server-port']) || 25565);

    const updated = servers.map((s: any) => ({
      ...s,
      isCurrent: s.id === id,
    }));
    fs.writeFileSync(serversFile, JSON.stringify(updated, null, 2), 'utf8');

    return { success: true, currentServerId: id, server: target };
  } catch (err: any) {
    return reply.status(500).send({ success: false, message: err?.message || 'Ошибка переключения сервера' });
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
  const payload = JSON.stringify({
    type: 'log',
    message: line,
    timestamp: Date.now(),
  });
  safeBroadcast(payload);
});

paperMcService.on('progress', (progress) => {
  const payload = JSON.stringify({
    type: 'core_download_progress',
    progress,
    timestamp: Date.now(),
  });
  safeBroadcast(payload);
});

const metricsInterval = setInterval(() => {
  if (activeSockets.size === 0) return;
  const metrics = serverManager.getMetrics();
  const payload = JSON.stringify({
    type: 'metrics',
    data: metrics,
    status: serverManager.getStatus(),
    playerCount: serverManager.getOnlinePlayers().length,
  });
  safeBroadcast(payload);
}, 2000);

if (metricsInterval.unref) {
  metricsInterval.unref();
}

app.get('/ws', { websocket: true }, (connection: any) => {
  const socket: WebSocket = connection?.socket ?? connection;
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
      if (parsed.type === 'command' && parsed.command) {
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
