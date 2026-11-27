import fastify from 'fastify';
import cors from '@fastify/cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOM_CODE_REGEX = /^[A-Z0-9]{4,16}$|^[A-Z0-9]{3,6}-[A-Z0-9]{3,6}$/;
const VALID_CONNECTION_TYPES = new Set(['playit', 'port_forward', 'other']);
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const DEFAULT_GITHUB_REPO = 'kotpers67-spec/craft-sphere';
const RELEASE_CACHE_TTL_MS = 15 * 60 * 1000;

const SHARED_SWISS_STYLES = `
:root{
  color-scheme:dark light;
  --bg:#09090b;
  --surface:#111114;
  --surface-sub:#09090b;
  --border:rgba(255,255,255,0.08);
  --text:#fafafa;
  --text-muted:#a1a1aa;
  --text-subtle:#71717a;
  --accent:#3b82f6;
  --accent-text:#ffffff;
  --emerald:#10b981;
}
@media(prefers-color-scheme:light){
  :root{
    --bg:#ffffff;
    --surface:#ffffff;
    --surface-sub:#fafafa;
    --border:rgba(9,9,11,0.08);
    --text:#09090b;
    --text-muted:#52525b;
    --text-subtle:#71717a;
    --accent:#3b82f6;
    --accent-text:#ffffff;
    --emerald:#10b981;
  }
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg);color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
body{min-height:100vh;display:grid;place-items:center;padding:24px}
.shell{width:min(100%,520px);background:var(--surface);border:1px solid var(--border);border-radius:8px;overflow:hidden}
.topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 24px;border-bottom:1px solid var(--border)}
.brand{display:flex;align-items:center;gap:10px;font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--text-muted)}
.dot{width:8px;height:8px;border-radius:999px;background:var(--emerald);flex:0 0 auto}
.dot.offline{background:var(--text-subtle)}
.badge{font-family:ui-monospace,SFMono-Regular,monospace;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--emerald)}
.badge.offline{color:var(--text-subtle)}
.section{padding:24px;border-bottom:1px solid var(--border)}
.section:last-child{border-bottom:0}
.kicker{font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--text-subtle);margin-bottom:8px}
h1{margin:0 0 8px;font-size:26px;line-height:1.15;font-weight:700;letter-spacing:-.025em}
.subtitle{margin:0;color:var(--text-muted);font-size:14px;line-height:1.55}`;

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateToken() {
  return crypto.randomBytes(24).toString('hex');
}

function parseOptionalString(value, { maxLen, fallback = '', allowWhitespace = true } = {}) {
  if (value === undefined || value === null) {
    return { ok: true, value: fallback };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: 'должно быть строкой' };
  }
  if (CONTROL_CHARS_REGEX.test(value)) {
    return { ok: false, error: 'содержит управляющие символы' };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: true, value: fallback };
  }
  if (!allowWhitespace && /\s/.test(trimmed)) {
    return { ok: false, error: 'не должно содержать пробелов' };
  }
  if (trimmed.length > maxLen) {
    return { ok: false, error: `превышает лимит ${maxLen} символов` };
  }
  return { ok: true, value: trimmed };
}

function parseRoomCodeInput(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase();
}

export function isValidServerAddress(value) {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > 255) return false;
  if (/[\s\u0000-\u001F\u007F<>"'`&/\\]/.test(value)) return false;

  if (value.startsWith('[')) {
    const ipv6Match = /^\[([0-9a-fA-F:]+)\](?::(\d{1,5}))?$/.exec(value);
    if (!ipv6Match) return false;
    if (!ipv6Match[1].includes(':')) return false;
    if (ipv6Match[2] !== undefined) {
      const port = Number(ipv6Match[2]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    }
    return true;
  }

  const parts = value.split(':');
  if (parts.length > 2) return false;
  const [host, portStr] = parts;
  if (!host || host.length > 253) return false;
  if (!/^[a-zA-Z0-9.-]+$/.test(host)) return false;
  if (host.startsWith('.') || host.endsWith('.') || host.startsWith('-') || host.endsWith('-') || host.includes('..')) {
    return false;
  }

  if (portStr !== undefined) {
    if (!/^\d{1,5}$/.test(portStr)) return false;
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }

  return true;
}

function clampDisplay(value, maxLen, fallback = '') {
  const s = typeof value === 'string' ? value.trim() : String(value ?? '').trim();
  if (!s) return fallback;
  return s.slice(0, maxLen);
}

function generateOgSvg({ code, version, motd, software, connectionLabel }) {
  const safeCode = escapeHtml(code);
  const safeVersion = escapeHtml(clampDisplay(version, 32, '1.16.5'));
  const safeMotd = escapeHtml(clampDisplay(motd, 44, 'CraftSphere Server'));
  const safeSoftware = escapeHtml(clampDisplay(software, 16, 'paper').toUpperCase());
  const safeConn = escapeHtml(clampDisplay(connectionLabel, 32, 'P2P / Туннель'));

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="1200" height="630" viewBox="0 0 1200 630" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect width="1200" height="630" fill="#09090b"/>
  <rect x="64" y="64" width="1072" height="502" rx="8" fill="#111114" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1"/>
  <line x1="64" y1="148" x2="1136" y2="148" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1"/>
  <line x1="64" y1="388" x2="1136" y2="388" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1"/>
  <circle cx="116" cy="106" r="6" fill="#10b981"/>
  <text x="136" y="112" font-family="Inter, system-ui, sans-serif" font-weight="700" font-size="16" fill="#a1a1aa" letter-spacing="2.4">CRAFTSPHERE · INVITE RELAY</text>
  <text x="1088" y="112" text-anchor="end" font-family="ui-monospace, SFMono-Regular, monospace" font-weight="600" font-size="16" fill="#10b981" letter-spacing="1.5">ONLINE</text>
  <text x="112" y="244" font-family="Inter, system-ui, sans-serif" font-weight="700" font-size="52" fill="#fafafa" letter-spacing="-1">${safeMotd}</text>
  <text x="112" y="308" font-family="Inter, system-ui, sans-serif" font-weight="500" font-size="24" fill="#a1a1aa">Minecraft ${safeVersion}  ·  ${safeSoftware}  ·  ${safeConn}</text>
  <rect x="112" y="428" width="440" height="96" rx="6" fill="#09090b" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1"/>
  <text x="140" y="458" font-family="Inter, system-ui, sans-serif" font-weight="600" font-size="13" fill="#71717a" letter-spacing="1.8">ROOM CODE</text>
  <text x="140" y="502" font-family="ui-monospace, SFMono-Regular, monospace" font-weight="700" font-size="38" fill="#fafafa" letter-spacing="5">${safeCode}</text>
  <rect x="648" y="440" width="440" height="72" rx="6" fill="#3b82f6"/>
  <text x="868" y="484" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-weight="700" font-size="22" fill="#ffffff">Открыть в CraftSphere</text>
</svg>`;
}

export function buildRelayApp(options = {}) {
  const roomTtlMs = options.roomTtlMs ?? 3 * 60 * 60 * 1000;
  const userTtlMs = options.userTtlMs ?? 24 * 60 * 60 * 1000;
  const friendOnlineWindowMs = options.friendOnlineWindowMs ?? 90 * 1000;
  const rateLimitMax = options.rateLimitMax ?? 60;
  const rateLimitWindowMs = options.rateLimitWindowMs ?? 60 * 1000;
  const persistDebounceMs = options.persistDebounceMs ?? 150;
  const enableLogger = options.logger ?? false;
  const trustProxy = options.trustProxy ?? true;
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
  const isProduction = nodeEnv === 'production';
  const maxRooms = options.maxRooms ?? 2000;
  const maxUsers = options.maxUsers ?? 10000;
  const maxRateBuckets = options.maxRateBuckets ?? 10000;
  const githubRepo = (options.githubRepo ?? process.env.GITHUB_REPO ?? DEFAULT_GITHUB_REPO).trim();
  const explicitDownloadUrl = (options.downloadUrl ?? process.env.CRAFTSPHERE_DOWNLOAD_URL ?? '').trim();

  const dataFile = options.dataFile !== undefined
    ? options.dataFile
    : (process.env.RELAY_DATA_FILE || path.join(os.tmpdir(), 'craftsphere-relay-state.json'));

  const app = fastify({
    logger: enableLogger ? { level: isProduction ? 'warn' : 'info' } : false,
    bodyLimit: 64 * 1024,
    trustProxy,
  });

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'interest-cohort=()');
    return payload;
  });

  const allowedOriginsRaw = options.allowedOrigins !== undefined
    ? String(options.allowedOrigins)
    : (process.env.ALLOWED_ORIGINS || '');
  const allowedOrigins = allowedOriginsRaw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.register(cors, {
    origin: (origin, cb) => {
      // Desktop-клиенты (Electron/Tauri/Node) без заголовка Origin всегда разрешены
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        return cb(null, true);
      }
      if (!isProduction && allowedOrigins.length === 0) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    credentials: false,
  });

  const rooms = new Map();
  const userStatuses = new Map();
  const rateBuckets = new Map();

  let dirty = false;
  let persistTimer = null;
  let writeInFlight = Promise.resolve();
  let lastSavedAt = null;
  let lastPersistError = null;

  function loadStateFromDisk() {
    if (!dataFile) return;
    try {
      if (!fs.existsSync(dataFile)) return;
      const raw = fs.readFileSync(dataFile, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw);
      if (!isPlainObject(parsed)) return;

      if (isPlainObject(parsed.rooms)) {
        for (const [code, room] of Object.entries(parsed.rooms)) {
          if (ROOM_CODE_REGEX.test(code) && isPlainObject(room) && isValidServerAddress(room.serverAddress)) {
            rooms.set(code, {
              serverAddress: room.serverAddress,
              gameVersion: typeof room.gameVersion === 'string' ? room.gameVersion.slice(0, 32) : '1.16.5',
              motd: typeof room.motd === 'string' ? room.motd.slice(0, 120) : 'CraftSphere Server',
              software: typeof room.software === 'string' ? room.software.slice(0, 32) : 'paper',
              connectionType: VALID_CONNECTION_TYPES.has(room.connectionType) ? room.connectionType : 'other',
              hostUserTag: typeof room.hostUserTag === 'string' ? room.hostUserTag.slice(0, 64) : '',
              hostToken: typeof room.hostToken === 'string' ? room.hostToken.slice(0, 128) : '',
              updatedAt: typeof room.updatedAt === 'number' && Number.isFinite(room.updatedAt) ? room.updatedAt : 0,
            });
          }
        }
      }

      if (isPlainObject(parsed.userStatuses)) {
        for (const [tag, status] of Object.entries(parsed.userStatuses)) {
          if (tag && tag.length <= 64 && isPlainObject(status)) {
            userStatuses.set(tag, {
              nickname: typeof status.nickname === 'string' ? status.nickname.slice(0, 64) : tag,
              isPlaying: Boolean(status.isPlaying),
              serverName: typeof status.serverName === 'string' ? status.serverName.slice(0, 120) : 'Minecraft Server',
              roomCode: typeof status.roomCode === 'string' ? status.roomCode.slice(0, 16) : '',
              serverAddress: typeof status.serverAddress === 'string' ? status.serverAddress.slice(0, 255) : '',
              gameVersion: typeof status.gameVersion === 'string' ? status.gameVersion.slice(0, 32) : '1.16.5',
              userToken: typeof status.userToken === 'string' ? status.userToken.slice(0, 128) : '',
              lastSeen: typeof status.lastSeen === 'number' && Number.isFinite(status.lastSeen) ? status.lastSeen : 0,
            });
          }
        }
      }

      if (typeof parsed.savedAt === 'string') {
        lastSavedAt = parsed.savedAt;
      }
    } catch (err) {
      lastPersistError = err instanceof Error ? err.message : String(err);
    }
  }

  async function writeStateSnapshot() {
    if (!dataFile) return;
    dirty = false;
    const savedAt = new Date().toISOString();
    const payload = JSON.stringify({
      version: 1,
      savedAt,
      rooms: Object.fromEntries(rooms),
      userStatuses: Object.fromEntries(userStatuses),
    });
    const dir = path.dirname(dataFile);
    const tmpFile = `${dataFile}.tmp`;
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(tmpFile, payload, 'utf8');
    await fs.promises.rename(tmpFile, dataFile);
    lastSavedAt = savedAt;
    lastPersistError = null;
  }

  function flushPersist() {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (!dataFile) return writeInFlight;
    writeInFlight = writeInFlight.then(async () => {
      while (dirty) {
        try {
          await writeStateSnapshot();
        } catch (err) {
          lastPersistError = err instanceof Error ? err.message : String(err);
          break;
        }
      }
    });
    return writeInFlight;
  }

  function schedulePersist() {
    if (!dataFile) return;
    dirty = true;
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      void flushPersist();
    }, persistDebounceMs);
    persistTimer.unref();
  }

  function checkRateLimit(ip, bucketKey) {
    const now = Date.now();
    const key = `${ip}:${bucketKey}`;
    const entry = rateBuckets.get(key);
    if (!entry || now > entry.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + rateLimitWindowMs });
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (entry.count >= rateLimitMax) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      return { allowed: false, retryAfterSeconds };
    }
    entry.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  function enforceMapCap(map, limit) {
    if (map.size <= limit) return false;
    let removed = false;
    for (const key of map.keys()) {
      if (map.size <= limit) break;
      map.delete(key);
      removed = true;
    }
    return removed;
  }

  function pruneExpired() {
    const now = Date.now();
    let stateChanged = false;
    for (const [code, r] of rooms.entries()) {
      if (now - r.updatedAt > roomTtlMs) {
        rooms.delete(code);
        stateChanged = true;
      }
    }
    for (const [tag, u] of userStatuses.entries()) {
      if (now - u.lastSeen > userTtlMs) {
        userStatuses.delete(tag);
        stateChanged = true;
      }
    }
    for (const [key, b] of rateBuckets.entries()) {
      if (now > b.resetAt) {
        rateBuckets.delete(key);
      }
    }
    if (enforceMapCap(rooms, maxRooms)) stateChanged = true;
    if (enforceMapCap(userStatuses, maxUsers)) stateChanged = true;
    enforceMapCap(rateBuckets, maxRateBuckets);
    return stateChanged;
  }

  let releaseCache = { data: null, fetchedAt: 0 };
  async function getLatestRelease() {
    const fallbackUrl = `https://github.com/${githubRepo}/releases/latest`;
    const now = Date.now();
    if (releaseCache.data && now - releaseCache.fetchedAt < RELEASE_CACHE_TTL_MS) {
      return releaseCache.data;
    }
    if (explicitDownloadUrl) {
      const explicit = {
        version: 'latest',
        fileName: path.basename(explicitDownloadUrl.split('?')[0]) || 'CraftSphere-Setup.exe',
        downloadUrl: explicitDownloadUrl,
        releasePageUrl: fallbackUrl,
        sizeBytes: 0,
        publishedAt: null,
      };
      releaseCache = { data: explicit, fetchedAt: now };
      return explicit;
    }
    try {
      const res = await fetch(`https://api.github.com/repos/${githubRepo}/releases/latest`, {
        headers: { 'User-Agent': 'CraftSphere-Render-Relay/1.0', Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const json = await res.json();
        const assets = Array.isArray(json.assets) ? json.assets : [];
        const exeAsset = assets.find((a) => typeof a?.name === 'string' && /^CraftSphere-Setup-.*\.exe$/i.test(a.name))
          || assets.find((a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.exe'));
        const info = {
          version: String(json.tag_name || '1.4.0'),
          fileName: exeAsset?.name || 'CraftSphere-Setup.exe',
          downloadUrl: exeAsset?.browser_download_url || fallbackUrl,
          releasePageUrl: json.html_url || fallbackUrl,
          sizeBytes: Number(exeAsset?.size || 0),
          publishedAt: json.published_at || null,
        };
        releaseCache = { data: info, fetchedAt: now };
        return info;
      }
    } catch {
      if (releaseCache.data) return releaseCache.data;
    }
    return {
      version: 'latest',
      fileName: 'CraftSphere-Setup.exe',
      downloadUrl: fallbackUrl,
      releasePageUrl: fallbackUrl,
      sizeBytes: 0,
      publishedAt: null,
    };
  }

  loadStateFromDisk();
  if (pruneExpired() && dataFile) {
    schedulePersist();
  }

  const cleanupTimer = setInterval(() => {
    if (pruneExpired()) {
      schedulePersist();
    }
  }, 120_000);
  cleanupTimer.unref();

  app.addHook('onClose', async () => {
    clearInterval(cleanupTimer);
    await flushPersist();
  });

  // --- Health check, Download Portal & Service Info ---
  app.get('/api/release/latest', async () => {
    const info = await getLatestRelease();
    return { success: true, repo: githubRepo, ...info };
  });

  app.get('/download', async (_req, reply) => {
    const info = await getLatestRelease();
    reply.header('Cache-Control', 'no-store');
    return reply.redirect(info.downloadUrl, 302);
  });

  app.get('/', async (req, reply) => {
    if (pruneExpired()) {
      schedulePersist();
    }
    const accept = String(req.headers.accept || '');
    if (accept.includes('text/html')) {
      const release = await getLatestRelease();
      const sizeMb = release.sizeBytes > 0 ? `${(release.sizeBytes / (1024 * 1024)).toFixed(1)} МБ` : 'Windows x64';
      const safeVer = escapeHtml(release.version);
      const safeSize = escapeHtml(sizeMb);
      const safeRepoUrl = escapeHtml(`https://github.com/${githubRepo}`);
      reply.type('text/html; charset=utf-8');
      reply.header('Cache-Control', 'no-store');
      return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CraftSphere — Скачать студию и подключиться</title>
<style>${SHARED_SWISS_STYLES}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 18px;border-radius:6px;font-size:14px;font-weight:600;text-decoration:none;cursor:pointer;border:1px solid var(--border);background:transparent;color:var(--text)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-text);width:100%}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.stat{padding:12px;border:1px solid var(--border);border-radius:6px;background:var(--surface-sub)}
.stat-val{font-family:ui-monospace,SFMono-Regular,monospace;font-size:18px;font-weight:700;margin-top:4px}
.join-form{display:flex;gap:8px}
.join-input{flex:1;min-width:0;height:44px;padding:0 12px;border-radius:6px;border:1px solid var(--border);background:var(--surface-sub);color:var(--text);font-family:ui-monospace,SFMono-Regular,monospace;font-size:14px;text-transform:uppercase}
@media(max-width:480px){.stats{grid-template-columns:1fr}.join-form{flex-direction:column}}
</style>
</head>
<body>
<main class="shell">
  <div class="topbar">
    <div class="brand"><span class="dot"></span><span>CRAFTSPHERE</span></div>
    <span class="badge">RELAY ONLINE</span>
  </div>
  <section class="section">
    <div class="kicker">Скачать для Windows (x64)</div>
    <h1>CraftSphere Studio</h1>
    <p class="subtitle">Локальная студия серверов Minecraft: 7 ядер, Playit/Radmin туннели, моды/плагины, AI-анализ логов и встроенный бот.</p>
    <div style="margin-top:16px">
      <a class="btn primary" href="/download">Скачать установщик (${safeVer} • ${safeSize})</a>
    </div>
    <p class="subtitle" style="margin-top:10px;font-size:12px">Исходный код и релизы: <a href="${safeRepoUrl}" style="color:var(--accent)" target="_blank" rel="noopener noreferrer">${escapeHtml(githubRepo)}</a></p>
  </section>
  <section class="section">
    <div class="kicker">Состояние Relay</div>
    <div class="stats">
      <div class="stat"><div class="kicker" style="margin:0">Комнаты</div><div class="stat-val">${rooms.size}</div></div>
      <div class="stat"><div class="kicker" style="margin:0">Онлайн</div><div class="stat-val">${userStatuses.size}</div></div>
      <div class="stat"><div class="kicker" style="margin:0">Аптайм</div><div class="stat-val">${Math.floor(process.uptime())}s</div></div>
    </div>
  </section>
  <section class="section">
    <div class="kicker">Вход в комнату по коду</div>
    <form class="join-form" onsubmit="event.preventDefault();var c=document.getElementById('rc').value.trim().toUpperCase();if(c)location.href='/join/'+encodeURIComponent(c);">
      <input id="rc" class="join-input" placeholder="Например: 1ZEPE3" maxlength="16" required>
      <button type="submit" class="btn">Открыть</button>
    </form>
  </section>
</main>
</body>
</html>`;
    }
    return {
      status: 'ok',
      service: 'CraftSphere Multiplayer & Friends Relay',
      mode: dataFile ? 'persistent-json' : 'in-memory',
      uptimeSeconds: Math.floor(process.uptime()),
      activeRooms: rooms.size,
      activeUsers: userStatuses.size,
      downloadEndpoint: '/download',
    };
  });

  app.get('/healthz', async () => {
    if (pruneExpired()) {
      schedulePersist();
    }
    return {
      status: 'alive',
      time: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      activeRooms: rooms.size,
      activeUsers: userStatuses.size,
      persistence: {
        enabled: Boolean(dataFile),
        mode: dataFile ? 'json-file' : 'in-memory',
        dirty,
        lastSavedAt,
        error: lastPersistError,
      },
    };
  });

  // --- СИСТЕМА КОМНАТ ---
  app.post('/api/rooms/register', async (req, reply) => {
    const rl = checkRateLimit(req.ip, 'register');
    if (!rl.allowed) {
      reply.header('Retry-After', String(rl.retryAfterSeconds));
      return reply.status(429).send({ success: false, message: 'Слишком много запросов. Повторите позже.' });
    }

    if (!isPlainObject(req.body)) {
      return reply.status(400).send({ success: false, message: 'Тело запроса должно быть JSON-объектом' });
    }

    const body = req.body;
    const cleanCode = parseRoomCodeInput(body.roomCode);
    if (!cleanCode || !ROOM_CODE_REGEX.test(cleanCode)) {
      return reply.status(400).send({ success: false, message: 'Некорректный формат roomCode' });
    }

    if (typeof body.serverAddress !== 'string' || !isValidServerAddress(body.serverAddress)) {
      return reply.status(400).send({
        success: false,
        message: 'Некорректный serverAddress (ожидается host[:port] с портом 1..65535 без пробелов и HTML)',
      });
    }
    const serverAddress = body.serverAddress;

    const hostTokenParsed = parseOptionalString(body.hostToken, { maxLen: 128, fallback: '', allowWhitespace: false });
    if (!hostTokenParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный hostToken: ${hostTokenParsed.error}` });
    }
    const incomingToken = hostTokenParsed.value;

    const userTokenParsed = parseOptionalString(body.userToken, { maxLen: 128, fallback: '', allowWhitespace: false });
    if (!userTokenParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный userToken: ${userTokenParsed.error}` });
    }
    const incomingUserToken = userTokenParsed.value;

    const gameVersionParsed = parseOptionalString(body.gameVersion, { maxLen: 32, fallback: '1.16.5' });
    if (!gameVersionParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный gameVersion: ${gameVersionParsed.error}` });
    }

    const motdParsed = parseOptionalString(body.motd, { maxLen: 120, fallback: 'CraftSphere Server' });
    if (!motdParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный motd: ${motdParsed.error}` });
    }

    const softwareParsed = parseOptionalString(body.software, { maxLen: 32, fallback: 'paper' });
    if (!softwareParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный software: ${softwareParsed.error}` });
    }

    const hostUserTagParsed = parseOptionalString(body.hostUserTag, { maxLen: 64, fallback: '', allowWhitespace: false });
    if (!hostUserTagParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный hostUserTag: ${hostUserTagParsed.error}` });
    }

    let connectionType = 'other';
    if (body.connectionType !== undefined && body.connectionType !== null) {
      if (typeof body.connectionType !== 'string' || !VALID_CONNECTION_TYPES.has(body.connectionType)) {
        return reply.status(400).send({ success: false, message: 'Некорректный connectionType' });
      }
      connectionType = body.connectionType;
    }

    pruneExpired();

    const existing = rooms.get(cleanCode);
    if (existing) {
      if (!existing.hostToken || !incomingToken || !safeTokenEqual(existing.hostToken, incomingToken)) {
        return reply.status(403).send({ success: false, message: 'Комната защищена токеном другого владельца' });
      }
    }

    const effectiveHostToken = existing ? existing.hostToken : (incomingToken || generateToken());
    const gameVersion = gameVersionParsed.value;
    const motd = motdParsed.value;
    const software = softwareParsed.value;
    const hostUserTag = hostUserTagParsed.value;
    const now = Date.now();

    rooms.set(cleanCode, {
      serverAddress,
      gameVersion,
      motd,
      software,
      connectionType,
      hostUserTag,
      hostToken: effectiveHostToken,
      updatedAt: now,
    });

    if (hostUserTag) {
      const normalizedHostTag = hostUserTag.toUpperCase();
      const existingUser = userStatuses.get(normalizedHostTag);
      const isProtectedUser = Boolean(existingUser && existingUser.userToken);

      if (!isProtectedUser || (incomingUserToken && safeTokenEqual(existingUser.userToken, incomingUserToken))) {
        userStatuses.set(normalizedHostTag, {
          nickname: motd,
          isPlaying: true,
          serverName: motd,
          roomCode: cleanCode,
          serverAddress,
          gameVersion,
          userToken: existingUser?.userToken || incomingUserToken || '',
          lastSeen: now,
        });
      }
    }

    schedulePersist();
    return { success: true, roomCode: cleanCode, hostToken: effectiveHostToken };
  });

  app.post('/api/rooms/deregister', async (req, reply) => {
    const rl = checkRateLimit(req.ip, 'deregister');
    if (!rl.allowed) {
      reply.header('Retry-After', String(rl.retryAfterSeconds));
      return reply.status(429).send({ success: false, message: 'Слишком много запросов. Повторите позже.' });
    }

    if (!isPlainObject(req.body)) {
      return reply.status(400).send({ success: false, message: 'Тело запроса должно быть JSON-объектом' });
    }

    const body = req.body;
    const cleanCode = parseRoomCodeInput(body.roomCode);
    if (!cleanCode || !ROOM_CODE_REGEX.test(cleanCode)) {
      return reply.status(400).send({ success: false, message: 'Некорректный формат roomCode' });
    }

    const hostTokenParsed = parseOptionalString(body.hostToken, { maxLen: 128, fallback: '', allowWhitespace: false });
    if (!hostTokenParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный hostToken: ${hostTokenParsed.error}` });
    }
    const incomingToken = hostTokenParsed.value;

    const existing = rooms.get(cleanCode);
    if (!existing) {
      return { success: true, removed: false };
    }

    if (!existing.hostToken || !incomingToken || !safeTokenEqual(existing.hostToken, incomingToken)) {
      return reply.status(403).send({ success: false, message: 'Недостаточно прав для закрытия комнаты' });
    }

    rooms.delete(cleanCode);
    schedulePersist();
    return { success: true, removed: true };
  });

  app.get('/api/rooms/:code', async (req, reply) => {
    if (pruneExpired()) {
      schedulePersist();
    }
    const code = parseRoomCodeInput(req.params.code);
    if (!code || !ROOM_CODE_REGEX.test(code)) {
      return reply.status(400).send({ success: false, message: 'Некорректный формат кода комнаты' });
    }

    const room = rooms.get(code);
    if (!room) {
      return reply.status(404).send({ success: false, message: 'Комната не найдена или хост офлайн' });
    }

    const { hostToken: _hidden, ...publicRoom } = room;
    return { success: true, roomCode: code, ...publicRoom };
  });

  // --- СИСТЕМА СТАТУСОВ ДРУЗЕЙ ---
  app.post('/api/friends/heartbeat', async (req, reply) => {
    const rl = checkRateLimit(req.ip, 'heartbeat');
    if (!rl.allowed) {
      reply.header('Retry-After', String(rl.retryAfterSeconds));
      return reply.status(429).send({ success: false, message: 'Слишком много запросов heartbeat' });
    }

    if (!isPlainObject(req.body)) {
      return reply.status(400).send({ success: false, message: 'Тело запроса должно быть JSON-объектом' });
    }

    const body = req.body;
    const tagParsed = parseOptionalString(body.userTag, { maxLen: 64, fallback: '', allowWhitespace: false });
    if (!tagParsed.ok || !tagParsed.value) {
      return reply.status(400).send({ success: false, message: 'Некорректный или пустой userTag' });
    }
    const cleanTag = tagParsed.value.toUpperCase();

    const userTokenParsed = parseOptionalString(body.userToken, { maxLen: 128, fallback: '', allowWhitespace: false });
    if (!userTokenParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный userToken: ${userTokenParsed.error}` });
    }
    const incomingUserToken = userTokenParsed.value;

    const nicknameParsed = parseOptionalString(body.nickname, { maxLen: 64, fallback: cleanTag });
    if (!nicknameParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный nickname: ${nicknameParsed.error}` });
    }

    if (body.isPlaying !== undefined && typeof body.isPlaying !== 'boolean') {
      return reply.status(400).send({ success: false, message: 'isPlaying должен быть boolean' });
    }

    const serverNameParsed = parseOptionalString(body.serverName, { maxLen: 120, fallback: 'Minecraft Server' });
    if (!serverNameParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный serverName: ${serverNameParsed.error}` });
    }

    const gameVersionParsed = parseOptionalString(body.gameVersion, { maxLen: 32, fallback: '1.16.5' });
    if (!gameVersionParsed.ok) {
      return reply.status(400).send({ success: false, message: `Некорректный gameVersion: ${gameVersionParsed.error}` });
    }

    let roomCode = '';
    if (body.roomCode !== undefined && body.roomCode !== null) {
      if (typeof body.roomCode !== 'string') {
        return reply.status(400).send({ success: false, message: 'Некорректный roomCode' });
      }
      const trimmedCode = body.roomCode.trim().toUpperCase();
      if (trimmedCode) {
        if (!ROOM_CODE_REGEX.test(trimmedCode)) {
          return reply.status(400).send({ success: false, message: 'Некорректный формат roomCode' });
        }
        roomCode = trimmedCode;
      }
    }

    let serverAddress = '';
    if (body.serverAddress !== undefined && body.serverAddress !== null) {
      if (typeof body.serverAddress !== 'string') {
        return reply.status(400).send({ success: false, message: 'Некорректный serverAddress' });
      }
      if (body.serverAddress !== '') {
        if (!isValidServerAddress(body.serverAddress)) {
          return reply.status(400).send({ success: false, message: 'Некорректный serverAddress' });
        }
        serverAddress = body.serverAddress;
      }
    }

    const existingUser = userStatuses.get(cleanTag);
    if (existingUser && existingUser.userToken) {
      if (!incomingUserToken || !safeTokenEqual(existingUser.userToken, incomingUserToken)) {
        return reply.status(403).send({ success: false, message: 'Неверный userToken для данного userTag' });
      }
    }

    const effectiveUserToken = existingUser?.userToken || incomingUserToken || generateToken();

    userStatuses.set(cleanTag, {
      nickname: nicknameParsed.value,
      isPlaying: Boolean(body.isPlaying),
      serverName: serverNameParsed.value,
      roomCode,
      serverAddress,
      gameVersion: gameVersionParsed.value,
      userToken: effectiveUserToken,
      lastSeen: Date.now(),
    });

    schedulePersist();
    return { success: true, userToken: effectiveUserToken };
  });

  app.post('/api/friends/check', async (req, reply) => {
    const rl = checkRateLimit(req.ip, 'friends-check');
    if (!rl.allowed) {
      reply.header('Retry-After', String(rl.retryAfterSeconds));
      return reply.status(429).send({ success: false, message: 'Слишком много запросов проверки друзей' });
    }

    if (!isPlainObject(req.body)) {
      return reply.status(400).send({ success: false, message: 'Тело запроса должно быть JSON-объектом' });
    }

    if (!Array.isArray(req.body.friendTags)) {
      return reply.status(400).send({ success: false, message: 'friendTags должен быть массивом строк' });
    }

    if (pruneExpired()) {
      schedulePersist();
    }

    const friendTags = req.body.friendTags.slice(0, 50);
    const now = Date.now();
    const results = {};

    for (const tag of friendTags) {
      if (typeof tag !== 'string' || CONTROL_CHARS_REGEX.test(tag)) {
        return reply.status(400).send({ success: false, message: 'Каждый элемент friendTags должен быть валидной строкой' });
      }
      const cleanTag = tag.trim().toUpperCase().slice(0, 64);
      if (!cleanTag) continue;
      const st = userStatuses.get(cleanTag);
      if (st && now - st.lastSeen < friendOnlineWindowMs) {
        const { userToken: _hiddenUserToken, ...publicStatus } = st;
        results[cleanTag] = { ...publicStatus, isOnline: true };
      } else {
        results[cleanTag] = { isOnline: false, isPlaying: false, lastSeen: st ? st.lastSeen : null };
      }
    }

    return { success: true, friends: results };
  });

  // --- OPENGRAPH МИНИАТЮРА ДЛЯ МЕССЕНДЖЕРОВ ---
  app.get('/api/og/:code', async (req, reply) => {
    if (pruneExpired()) {
      schedulePersist();
    }
    const rawCode = parseRoomCodeInput(req.params.code);
    const code = ROOM_CODE_REGEX.test(rawCode) ? rawCode : '1ZEPE3';
    const room = rooms.get(code);
    const connectionLabel = room?.connectionType === 'playit'
      ? 'Playit.gg · туннель'
      : room?.connectionType === 'port_forward'
        ? 'Проброс портов'
        : 'P2P / Внешний адрес';

    const svg = generateOgSvg({
      code,
      version: room?.gameVersion || '1.16.5',
      motd: room?.motd || 'CraftSphere Multiplayer',
      software: room?.software || 'purpur',
      connectionLabel,
    });

    return reply
      .header('Cache-Control', 'public, max-age=120')
      .header('X-Content-Type-Options', 'nosniff')
      .type('image/svg+xml; charset=utf-8')
      .send(svg);
  });

  // --- ВЕБ-СТРАНИЦА ПРИГЛАШЕНИЯ (Swiss Clean UI) ---
  app.get('/join/:code', async (req, reply) => {
    if (pruneExpired()) {
      schedulePersist();
    }
    const rawCode = parseRoomCodeInput(req.params.code);
    const code = ROOM_CODE_REGEX.test(rawCode) ? rawCode : '';
    const room = code ? rooms.get(code) : null;
    const encodedCode = encodeURIComponent(code || 'INVALID');
    const deepLinkCraftSphere = `craft-sphere://join/${encodedCode}`;
    const deepLinkMcBridge = `mcbridge://join/${encodedCode}`;
    const downloadUrl = explicitDownloadUrl || '/download';

    const proto = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'craftsphere-render-relay.onrender.com';
    const origin = `${proto}://${host}`;
    const ogImageUrl = `${origin}/api/og/${encodeURIComponent(code || '1ZEPE3')}`;

    reply.type('text/html; charset=utf-8');
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');

    const safeCode = escapeHtml(code || 'INVALID');
    const safeDownloadUrl = escapeHtml(downloadUrl);
    const safeCraftSphereLink = escapeHtml(deepLinkCraftSphere);
    const safeMcBridgeLink = escapeHtml(deepLinkMcBridge);

    const sharedSwissStyles = `
:root{
  color-scheme:dark light;
  --bg:#09090b;
  --surface:#111114;
  --surface-sub:#09090b;
  --border:rgba(255,255,255,0.08);
  --text:#fafafa;
  --text-muted:#a1a1aa;
  --text-subtle:#71717a;
  --accent:#3b82f6;
  --accent-text:#ffffff;
  --emerald:#10b981;
}
@media(prefers-color-scheme:light){
  :root{
    --bg:#ffffff;
    --surface:#ffffff;
    --surface-sub:#fafafa;
    --border:rgba(9,9,11,0.08);
    --text:#09090b;
    --text-muted:#52525b;
    --text-subtle:#71717a;
    --accent:#3b82f6;
    --accent-text:#ffffff;
    --emerald:#10b981;
  }
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg);color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
body{min-height:100vh;display:grid;place-items:center;padding:24px}
.shell{width:min(100%,520px);background:var(--surface);border:1px solid var(--border);border-radius:8px;overflow:hidden}
.topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 24px;border-bottom:1px solid var(--border)}
.brand{display:flex;align-items:center;gap:10px;font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--text-muted)}
.dot{width:8px;height:8px;border-radius:999px;background:var(--emerald);flex:0 0 auto}
.dot.offline{background:var(--text-subtle)}
.badge{font-family:ui-monospace,SFMono-Regular,monospace;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--emerald)}
.badge.offline{color:var(--text-subtle)}
.section{padding:24px;border-bottom:1px solid var(--border)}
.section:last-child{border-bottom:0}
.kicker{font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--text-subtle);margin-bottom:8px}
h1{margin:0 0 8px;font-size:26px;line-height:1.15;font-weight:700;letter-spacing:-.025em}
.subtitle{margin:0;color:var(--text-muted);font-size:14px;line-height:1.55}
.grid-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border-bottom:1px solid var(--border)}
.meta-cell{padding:16px 24px;border-right:1px solid var(--border);min-width:0}
.meta-cell:nth-child(2n){border-right:0}
.meta-cell:nth-child(-n+2){border-bottom:1px solid var(--border)}
.meta-val{font-size:14px;font-weight:600;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meta-val.mono{font-family:ui-monospace,SFMono-Regular,monospace;letter-spacing:.04em}
.addr-box{padding:14px 16px;background:var(--surface-sub);border:1px solid var(--border);border-radius:6px;font-family:ui-monospace,SFMono-Regular,monospace;font-size:15px;font-weight:600;color:var(--text);overflow-wrap:anywhere;user-select:all}
.actions{display:grid;gap:8px;margin-top:16px}
.btn{width:100%;display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:12px 16px;border-radius:6px;border:1px solid var(--border);background:var(--surface-sub);color:var(--text);font-size:13px;font-weight:600;text-decoration:none;cursor:pointer;font-family:inherit;font-variant-numeric:tabular-nums}
.btn-primary{background:var(--accent);border-color:var(--accent);color:var(--accent-text)}
.btn-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.status{min-height:18px;margin-top:12px;font-size:12px;font-weight:500;color:var(--emerald)}
.note{margin:12px 0 0;font-size:12px;line-height:1.5;color:var(--text-subtle)}
@media(max-width:480px){
  .grid-meta{grid-template-columns:1fr}
  .meta-cell{border-right:0;border-bottom:1px solid var(--border)}
  .meta-cell:last-child{border-bottom:0}
  .btn-row{grid-template-columns:1fr}
  .topbar,.section,.meta-cell{padding-left:20px;padding-right:20px}
}`;

    if (!room) {
      return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#09090b" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<title>Комната недоступна · CraftSphere</title>
<style>${sharedSwissStyles}</style>
</head>
<body>
<main class="shell">
  <header class="topbar">
    <div class="brand"><span class="dot offline"></span>CRAFTSPHERE · RELAY</div>
    <span class="badge offline">OFFLINE</span>
  </header>
  <section class="section">
    <div class="kicker">Приглашение неактивно</div>
    <h1>Комната больше недоступна</h1>
    <p class="subtitle">Приглашение <b class="meta-val mono">${safeCode}</b> истекло, сервер выключен или хост ещё не опубликовал комнату. Попросите друга создать новое приглашение.</p>
  </section>
  <section class="section">
    <div class="kicker">Код комнаты</div>
    <div class="addr-box">${safeCode}</div>
  </section>
</main>
</body>
</html>`;
    }

    const address = escapeHtml(room.serverAddress);
    const motd = escapeHtml(room.motd);
    const version = escapeHtml(room.gameVersion);
    const software = escapeHtml(String(room.software || 'paper').toUpperCase());
    const connectionLabel = room.connectionType === 'playit'
      ? 'Playit.gg · туннель'
      : room.connectionType === 'port_forward'
        ? 'Проброс портов'
        : 'Внешний адрес';

    return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#09090b" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<title>Приглашение в ${motd} · CraftSphere</title>
<meta property="og:title" content="Приглашение в ${motd} · CraftSphere">
<meta property="og:description" content="Minecraft ${version} (${software}) · Код ${safeCode} · Подключиться через CraftSphere">
<meta property="og:image" content="${escapeHtml(ogImageUrl)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<style>${sharedSwissStyles}</style>
</head>
<body>
<main class="shell">
  <header class="topbar">
    <div class="brand"><span class="dot"></span>CRAFTSPHERE · INVITE</div>
    <span class="badge">LIVE</span>
  </header>
  <section class="section">
    <div class="kicker">Подключение к миру Minecraft</div>
    <h1>${motd}</h1>
    <p class="subtitle">Откройте приглашение в клиенте CraftSphere или скопируйте адрес для прямого входа в сетевую игру.</p>
  </section>
  <div class="grid-meta">
    <div class="meta-cell">
      <div class="kicker">Код комнаты</div>
      <div class="meta-val mono">${safeCode}</div>
    </div>
    <div class="meta-cell">
      <div class="kicker">Версия</div>
      <div class="meta-val mono">Minecraft ${version}</div>
    </div>
    <div class="meta-cell">
      <div class="kicker">Ядро</div>
      <div class="meta-val">${software}</div>
    </div>
    <div class="meta-cell">
      <div class="kicker">Транспорт</div>
      <div class="meta-val">${escapeHtml(connectionLabel)}</div>
    </div>
  </div>
  <section class="section">
    <div class="kicker">Адрес сервера</div>
    <div class="addr-box" id="serverAddress">${address}</div>
    <div class="actions">
      <button class="btn btn-primary" type="button" onclick="copyAddress()">Скопировать адрес сервера</button>
      <div class="btn-row">
        <a class="btn" href="${safeCraftSphereLink}" onclick="openDeepLink(appLinks.craftSphere);return false;">Открыть в CraftSphere</a>
        <a class="btn" href="${safeMcBridgeLink}" onclick="openDeepLink(appLinks.mcBridge);return false;">Открыть (mcbridge://)</a>
      </div>
      ${downloadUrl ? `<a class="btn" href="${safeDownloadUrl}">Скачать CraftSphere</a>` : ''}
    </div>
    <div class="status" id="status" aria-live="polite"></div>
    <p class="note">Вставьте адрес в Minecraft → Сетевая игра → По адресу.</p>
  </section>
</main>
<script>
const appLinks = {
  craftSphere: ${JSON.stringify(deepLinkCraftSphere).replace(/</g, '\\u003c')},
  mcBridge: ${JSON.stringify(deepLinkMcBridge).replace(/</g, '\\u003c')}
};
let appWasOpened = false;
function openDeepLink(link){
  const startedAt = Date.now();
  const onHide = () => { if (document.hidden || Date.now() - startedAt > 300) appWasOpened = true; };
  document.addEventListener('visibilitychange', onHide, { once: true });
  try {
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    iframe.src = link;
    document.body.appendChild(iframe);
  } catch {}
  window.location.href = link;
  setTimeout(() => {
    if (!appWasOpened && !document.hidden) {
      document.getElementById('status').textContent = 'Если приложение не открылось автоматически, используйте кнопку открытия или скопируйте адрес вручную.';
    }
  }, 1800);
}
async function copyAddress(){
  const value = document.getElementById('serverAddress').textContent.trim();
  try {
    await navigator.clipboard.writeText(value);
    document.getElementById('status').textContent = 'Адрес скопирован в буфер обмена.';
  } catch {
    const field = document.createElement('textarea');
    field.value = value;
    document.body.appendChild(field);
    field.select();
    const ok = document.execCommand('copy');
    field.remove();
    document.getElementById('status').textContent = ok ? 'Адрес скопирован.' : 'Не удалось скопировать — выделите адрес вручную.';
  }
}
if (!/bot|crawler|spider/i.test(navigator.userAgent)) setTimeout(() => openDeepLink(appLinks.craftSphere), 250);
</script>
</body>
</html>`;
  });

  return app;
}

// --- Запуск при прямом вызове node render-signaling-server.js ---
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const app = buildRelayApp({ logger: true });

  // Best-effort anti-sleep self-ping (Render Free всё равно может засыпать)
  const selfPingEnabled = process.env.SELF_PING_ENABLED === 'true';
  const selfPingUrl = process.env.SELF_PING_URL || '';
  const selfPingIntervalMs = Math.max(
    60_000,
    Number(process.env.SELF_PING_INTERVAL_MS) || 10 * 60 * 1000
  );

  if (selfPingEnabled && selfPingUrl) {
    const selfPingTimer = setInterval(async () => {
      try {
        const response = await fetch(selfPingUrl, {
          method: 'GET',
          signal: AbortSignal.timeout(10_000),
        });
        app.log.info({ statusCode: response.status }, 'Anti-sleep self-ping completed');
      } catch (error) {
        app.log.warn({ err: error }, 'Anti-sleep self-ping failed');
      }
    }, selfPingIntervalMs);
    selfPingTimer.unref();
    app.log.info({ selfPingUrl, selfPingIntervalMs }, 'Best-effort anti-sleep enabled');
  }

  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 10000;
  await app.listen({ port, host: '0.0.0.0' });
  console.log(`[CraftSphere Relay] Running on port ${port}`);
}
