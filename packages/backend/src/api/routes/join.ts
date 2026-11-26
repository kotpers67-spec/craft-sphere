import type { FastifyPluginAsync } from 'fastify';
import type { TunnelType } from '@craft-sphere/shared';
import type { ServerManager } from '../../server-manager.js';
import type { TunnelManager } from '../../tunnel-manager.js';

export interface JoinRouteOptions {
  serverManager?: ServerManager;
  tunnelManager?: TunnelManager;
}

interface JoinParams {
  code: string;
}

interface JoinQuery {
  version?: string;
  name?: string;
  serverName?: string;
  status?: string;
  motd?: string;
  software?: string;
  players?: string;
  proto?: string;
  addr?: string;
  net?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeCode(code: string): string {
  return (code || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16);
}

function normalizeJoinProto(raw?: string, fallback?: string): TunnelType {
  const check = (val?: string): TunnelType | null => {
    const lower = (val || '').trim().toLowerCase();
    if (lower === 'local' || lower === 'lan') return 'lan';
    if (lower === 'playit' || lower === 'zerotier' || lower === 'upnp' || lower === 'vpn') return lower;
    return null;
  };
  return check(raw) ?? check(fallback) ?? 'playit';
}

function formatProtocolLabel(proto: TunnelType): string {
  switch (proto) {
    case 'playit':
      return 'Playit.gg';
    case 'zerotier':
      return 'ZeroTier L2';
    case 'upnp':
      return 'UPnP Direct';
    case 'vpn':
      return 'VPN (Radmin / Hamachi / Tailscale)';
    case 'lan':
      return 'LAN / Direct IP';
  }
}

function sanitizeAddr(raw?: string): string {
  return (raw || '').replace(/[\s\r\n]/g, '').trim().slice(0, 180);
}

function sanitizeNet(raw?: string): string | undefined {
  const clean = (raw || '').trim().toLowerCase();
  return /^[0-9a-f]{16}$/.test(clean) ? clean : undefined;
}

function buildCanonicalDeepLink(opts: {
  code: string;
  proto: TunnelType;
  addr?: string;
  net?: string;
}): string {
  const params = new URLSearchParams();
  params.set('code', opts.code);
  params.set('proto', opts.proto);
  if (opts.addr) {
    params.set('addr', opts.addr);
  }
  if (opts.net && opts.proto === 'zerotier') {
    params.set('net', opts.net);
  }
  return `craft-sphere://join?${params.toString()}`;
}

/**
 * Генерация SVG баннера OpenGraph (1200x630) для мессенджеров и соцсетей
 */
function generateOpenGraphSvg(
  code: string,
  version: string,
  serverName: string,
  status: string,
  proto: TunnelType
): string {
  const safeCode = escapeHtml(code);
  const safeVersion = escapeHtml(version);
  const safeServerName = escapeHtml(serverName);
  const protoLabel = escapeHtml(formatProtocolLabel(proto));
  const isOnline = status.toLowerCase() === 'online' || status.toLowerCase() === 'ready';
  const statusColor = isOnline ? '#22c55e' : '#eab308';
  const statusLabel = isOnline ? 'Сервер готов к игре' : 'Комната ожидания';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="1200" height="630" viewBox="0 0 1200 630" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1200" y2="630" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0b0e14"/>
      <stop offset="50%" stop-color="#111622"/>
      <stop offset="100%" stop-color="#0d111a"/>
    </linearGradient>
    <linearGradient id="accentGrad" x1="0" y1="0" x2="400" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#10b981"/>
      <stop offset="100%" stop-color="#06b6d4"/>
    </linearGradient>
    <linearGradient id="cardGrad" x1="100" y1="160" x2="1100" y2="480" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#161d2d" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="#111724" stop-opacity="0.95"/>
    </linearGradient>
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="30" result="blur"/>
      <feComposite in="SourceGraphic" in2="blur" operator="over"/>
    </filter>
    <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#334155" stroke-width="1" stroke-opacity="0.15"/>
    </pattern>
  </defs>

  <rect width="1200" height="630" fill="url(#bgGrad)"/>
  <rect width="1200" height="630" fill="url(#grid)"/>

  <circle cx="200" cy="180" r="160" fill="#10b981" fill-opacity="0.12" filter="url(#glow)"/>
  <circle cx="1020" cy="460" r="180" fill="#06b6d4" fill-opacity="0.1" filter="url(#glow)"/>

  <g transform="translate(80, 60)">
    <rect width="48" height="48" rx="12" fill="#1e293b" stroke="#334155" stroke-width="1.5"/>
    <path d="M24 13L37 20.5V35.5L24 43L11 35.5V20.5L24 13Z" stroke="#10b981" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="M24 13V43M11 20.5L24 28L37 20.5" stroke="#10b981" stroke-width="2" stroke-linecap="round"/>
    <text x="64" y="32" font-family="system-ui, -apple-system, sans-serif" font-weight="700" font-size="28" fill="#f8fafc" letter-spacing="-0.5">CraftSphere</text>
    <text x="238" y="32" font-family="system-ui, -apple-system, sans-serif" font-weight="500" font-size="20" fill="#64748b">• ${protoLabel}</text>
  </g>

  <rect x="80" y="140" width="1040" height="390" rx="24" fill="url(#cardGrad)" stroke="#334155" stroke-width="1.5"/>

  <g transform="translate(130, 185)">
    <rect width="210" height="36" rx="18" fill="#0f172a" stroke="#334155" stroke-width="1"/>
    <circle cx="20" cy="18" r="6" fill="${statusColor}"/>
    <text x="36" y="24" font-family="system-ui, -apple-system, sans-serif" font-weight="600" font-size="14" fill="#cbd5e1">${statusLabel}</text>
  </g>

  <text x="130" y="270" font-family="system-ui, -apple-system, sans-serif" font-weight="800" font-size="44" fill="#ffffff" letter-spacing="-1">
    ${safeServerName}
  </text>

  <text x="130" y="315" font-family="system-ui, -apple-system, sans-serif" font-weight="500" font-size="22" fill="#94a3b8">
    Приглашение для совместной игры в Minecraft (${protoLabel})
  </text>

  <g transform="translate(130, 350)">
    <rect width="440" height="96" rx="16" fill="#090d16" stroke="#0284c7" stroke-width="2"/>
    <text x="24" y="34" font-family="system-ui, -apple-system, sans-serif" font-weight="600" font-size="14" fill="#38bdf8" letter-spacing="1">КОД КОМНАТЫ ДЛЯ ВХОДА</text>
    <text x="24" y="78" font-family="'JetBrains Mono', 'Courier New', monospace" font-weight="800" font-size="42" fill="#38bdf8" letter-spacing="4">${safeCode}</text>
  </g>

  <g transform="translate(600, 350)">
    <rect width="240" height="96" rx="16" fill="#090d16" stroke="#334155" stroke-width="1.5"/>
    <text x="24" y="34" font-family="system-ui, -apple-system, sans-serif" font-weight="600" font-size="14" fill="#94a3b8">ВЕРСИЯ ИГРЫ</text>
    <text x="24" y="76" font-family="system-ui, -apple-system, sans-serif" font-weight="700" font-size="34" fill="#f8fafc">${safeVersion}</text>
  </g>

  <g transform="translate(860, 350)">
    <rect width="210" height="96" rx="16" fill="#090d16" stroke="#334155" stroke-width="1.5"/>
    <text x="24" y="34" font-family="system-ui, -apple-system, sans-serif" font-weight="600" font-size="14" fill="#94a3b8">ПРОТОКОЛ</text>
    <text x="24" y="76" font-family="system-ui, -apple-system, sans-serif" font-weight="700" font-size="24" fill="#10b981">${protoLabel}</text>
  </g>

  <text x="130" y="495" font-family="system-ui, -apple-system, sans-serif" font-weight="500" font-size="17" fill="#64748b">
    Нажмите на ссылку, чтобы запустить CraftSphere и подключиться к миру в один клик.
  </text>

  <rect x="80" y="526" width="1040" height="4" rx="2" fill="url(#accentGrad)"/>
</svg>`;
}

/**
 * Генерация HTML-страницы лендинга подключения с OpenGraph мета-тегами и deep linking
 */
function generateJoinHtml(
  code: string,
  version: string,
  serverName: string,
  status: string,
  motd: string,
  hostOrigin: string,
  proto: TunnelType,
  addr?: string,
  net?: string
): string {
  const safeCode = escapeHtml(code);
  const safeVersion = escapeHtml(version);
  const safeServerName = escapeHtml(serverName);
  const safeMotd = escapeHtml(motd || 'CraftSphere Minecraft Server');
  const protoLabel = escapeHtml(formatProtocolLabel(proto));
  const deepLink = buildCanonicalDeepLink({ code, proto, addr, net });

  const ogParams = new URLSearchParams();
  ogParams.set('proto', proto);
  ogParams.set('version', version);
  ogParams.set('name', serverName);
  ogParams.set('status', status);
  const ogImageUrl = `${hostOrigin}/api/og/${encodeURIComponent(code)}?${ogParams.toString()}`;
  const joinUrl = `${hostOrigin}/join/${encodeURIComponent(code)}?proto=${encodeURIComponent(proto)}`;
  const isOnline = status.toLowerCase() === 'online' || status.toLowerCase() === 'ready';

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>CraftSphere | Подключиться к серверу Minecraft</title>

  <!-- OpenGraph Metadata -->
  <meta property="og:title" content="CraftSphere | Подключиться к серверу Minecraft">
  <meta property="og:description" content="Комната ${safeCode} • ${protoLabel} • Версия: ${safeVersion}">
  <meta property="og:image" content="${escapeHtml(ogImageUrl)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Приглашение на сервер CraftSphere - комната ${safeCode}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${escapeHtml(joinUrl)}">
  <meta property="og:site_name" content="CraftSphere">

  <!-- Twitter Card Metadata -->
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="CraftSphere | Подключиться к серверу Minecraft">
  <meta name="twitter:description" content="Комната ${safeCode} • ${protoLabel} • Версия: ${safeVersion}">
  <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}">

  <!-- Favicon / Themes -->
  <meta name="theme-color" content="#0a0d14">
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cpath d='M16 4L28 11V21L16 28L4 21V11L16 4Z' fill='%2310b981'/%3E%3C/svg%3E">

  <style>
    :root {
      --bg: #090c13;
      --card-bg: #111622;
      --card-sub: #171f30;
      --border: #222c40;
      --border-accent: #0284c7;
      --text-primary: #f1f5f9;
      --text-secondary: #94a3b8;
      --text-muted: #64748b;
      --accent: #10b981;
      --accent-hover: #059669;
      --radius-lg: 16px;
      --radius-md: 10px;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      background-color: var(--bg);
      color: var(--text-primary);
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
      line-height: 1.5;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      overflow-x: hidden;
      background-image:
        radial-gradient(circle at 50% 0%, rgba(16, 185, 129, 0.08) 0%, transparent 60%),
        radial-gradient(circle at 80% 80%, rgba(2, 132, 199, 0.06) 0%, transparent 50%);
    }

    .container { width: 100%; max-width: 580px; margin: 0 auto; }

    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 20px;
    }

    .brand { display: flex; align-items: center; gap: 12px; text-decoration: none; }

    .brand-icon {
      width: 36px;
      height: 36px;
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .brand-title { font-size: 20px; font-weight: 700; color: var(--text-primary); letter-spacing: -0.5px; }

    .status-badge {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 14px;
      background: rgba(16, 185, 129, 0.12);
      border: 1px solid rgba(16, 185, 129, 0.3);
      border-radius: 9999px;
      font-size: 13px;
      font-weight: 600;
      color: #34d399;
    }

    .status-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background-color: ${isOnline ? '#10b981' : '#eab308'};
      box-shadow: 0 0 10px ${isOnline ? '#10b981' : '#eab308'};
    }

    .main-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      padding: 28px;
      box-shadow: 0 20px 40px -15px rgba(0, 0, 0, 0.5);
      position: relative;
      overflow: hidden;
    }

    .main-card::before {
      content: '';
      position: absolute;
      top: 0; left: 0; right: 0;
      height: 3px;
      background: linear-gradient(90deg, #10b981, #06b6d4, #3b82f6);
    }

    .server-name { font-size: 24px; font-weight: 700; color: var(--text-primary); margin-bottom: 6px; letter-spacing: -0.5px; }
    .server-motd { font-size: 14px; color: var(--text-secondary); margin-bottom: 24px; }

    .code-box {
      background: var(--card-sub);
      border: 2px dashed var(--border-accent);
      border-radius: var(--radius-md);
      padding: 18px;
      text-align: center;
      margin-bottom: 24px;
    }

    .code-label { font-size: 12px; font-weight: 600; color: #38bdf8; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 6px; }
    .code-value { font-family: 'JetBrains Mono', 'Courier New', monospace; font-size: 38px; font-weight: 800; letter-spacing: 4px; color: #ffffff; user-select: all; }

    .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 24px; }
    .info-item { background: var(--card-sub); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 12px 16px; }
    .info-item-label { font-size: 11px; color: var(--text-muted); text-transform: uppercase; font-weight: 600; margin-bottom: 4px; }
    .info-item-value { font-size: 16px; font-weight: 600; color: var(--text-primary); }

    .actions { display: flex; flex-direction: column; gap: 12px; margin-bottom: 20px; }

    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 14px 20px;
      border-radius: var(--radius-md);
      font-size: 15px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      transition: all 0.2s ease;
      border: none;
      width: 100%;
    }

    .btn-primary { background: #10b981; color: #ffffff; box-shadow: 0 4px 14px rgba(16, 185, 129, 0.3); }
    .btn-primary:hover { background: var(--accent-hover); transform: translateY(-1px); }
    .btn-secondary { background: var(--card-sub); color: var(--text-primary); border: 1px solid var(--border); }
    .btn-secondary:hover { background: #202b40; border-color: #3b4d6d; }

    .redirect-notice {
      font-size: 13px;
      color: var(--text-muted);
      text-align: center;
      padding: 10px;
      background: rgba(2, 132, 199, 0.08);
      border-radius: 8px;
      border: 1px solid rgba(2, 132, 199, 0.18);
    }

    .guide-card { margin-top: 20px; background: var(--card-bg); border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 24px; }
    .guide-title { font-size: 16px; font-weight: 600; color: var(--text-primary); margin-bottom: 16px; display: flex; align-items: center; gap: 8px; }
    .steps-list { list-style: none; display: flex; flex-direction: column; gap: 12px; }
    .step-item { display: flex; align-items: flex-start; gap: 12px; font-size: 14px; color: var(--text-secondary); }
    .step-num {
      width: 24px; height: 24px; border-radius: 50%; background: var(--card-sub); border: 1px solid var(--border);
      display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #38bdf8; flex-shrink: 0; margin-top: 1px;
    }

    .footer { margin-top: 28px; font-size: 12px; color: var(--text-muted); text-align: center; }

    @media (max-width: 480px) {
      .main-card { padding: 20px; }
      .code-value { font-size: 30px; }
      .info-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header class="header">
      <div class="brand">
        <div class="brand-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
            <polyline points="3.27 6.96 12 12.01 20.73 6.96"/>
            <line x1="12" y1="22.08" x2="12" y2="12"/>
          </svg>
        </div>
        <span class="brand-title">CraftSphere</span>
      </div>

      <div class="status-badge">
        <span class="status-dot"></span>
        <span>${isOnline ? 'Сервер онлайн' : 'Ожидание'}</span>
      </div>
    </header>

    <main class="main-card">
      <h1 class="server-name">${safeServerName}</h1>
      <p class="server-motd">${safeMotd}</p>

      <div class="code-box">
        <div class="code-label">Код комнаты для подключения</div>
        <div class="code-value" id="room-code">${safeCode}</div>
      </div>

      <div class="info-grid">
        <div class="info-item">
          <div class="info-item-label">Версия Minecraft</div>
          <div class="info-item-value">${safeVersion}</div>
        </div>
        <div class="info-item">
          <div class="info-item-label">Режим сети</div>
          <div class="info-item-value">${protoLabel}</div>
        </div>
      </div>

      <div class="actions">
        <a href="${escapeHtml(deepLink)}" class="btn btn-primary" id="open-btn">
          Открыть в CraftSphere
        </a>

        <button type="button" class="btn btn-secondary" id="copy-btn" onclick="copyCode()">
          <span id="copy-text">Скопировать код комнаты</span>
        </button>
      </div>

      <div class="redirect-notice" id="redirect-status">
        Выполняется запуск приложения CraftSphere (${protoLabel})...
      </div>
    </main>

    <section class="guide-card">
      <h2 class="guide-title">Как подключиться к серверу?</h2>

      <ol class="steps-list">
        <li class="step-item">
          <span class="step-num">1</span>
          <div>Установите или запустите приложение <strong>CraftSphere</strong>.</div>
        </li>
        <li class="step-item">
          <span class="step-num">2</span>
          <div>Нажмите кнопку <strong>«Открыть в CraftSphere»</strong> выше или введите код <strong>${safeCode}</strong> (протокол: <strong>${protoLabel}</strong>).</div>
        </li>
        <li class="step-item">
          <span class="step-num">3</span>
          <div>Запустите Minecraft версии <strong>${safeVersion}</strong> и подключитесь к предложенному адресу сервера.</div>
        </li>
      </ol>
    </section>

    <footer class="footer">
      <p>CraftSphere • Minecraft Server Studio</p>
    </footer>
  </div>

  <script>
    const deepLinkUrl = ${JSON.stringify(deepLink)};
    const codeValue = ${JSON.stringify(code)};

    function triggerDeepLink() {
      try {
        var iframe = document.createElement('iframe');
        iframe.style.display = 'none';
        iframe.src = deepLinkUrl;
        document.body.appendChild(iframe);
      } catch (e) {}

      window.location.href = deepLinkUrl;

      setTimeout(function() {
        const notice = document.getElementById('redirect-status');
        if (notice) {
          notice.innerHTML = 'Если приложение не открылось автоматически, нажмите кнопку <strong>«Открыть в CraftSphere»</strong> выше или скопируйте код.';
        }
      }, 1500);
    }

    function copyCode() {
      navigator.clipboard.writeText(codeValue).then(function() {
        const copyText = document.getElementById('copy-text');
        if (copyText) {
          copyText.textContent = 'Код скопирован!';
          setTimeout(function() {
            copyText.textContent = 'Скопировать код комнаты';
          }, 2500);
        }
      }).catch(function() {
        const el = document.getElementById('room-code');
        if (el) {
          const range = document.createRange();
          range.selectNodeContents(el);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('copy');
        }
      });
    }

    window.addEventListener('DOMContentLoaded', function() {
      setTimeout(triggerDeepLink, 300);
    });
  </script>
</body>
</html>`;
}

/**
 * Fastify роуты для страницы присоединения и OpenGraph мета-информации
 */
export const joinRoutes: FastifyPluginAsync<JoinRouteOptions> = async (fastify, opts) => {
  const { serverManager, tunnelManager } = opts;

  // 1. Веб-эндпоинт GET /join/:code
  fastify.get<{ Params: JoinParams; Querystring: JoinQuery }>('/join/:code', async (request, reply) => {
    const cleanCode = sanitizeCode(request.params.code);

    if (!cleanCode) {
      return reply.status(400).type('text/html; charset=utf-8').send(`
        <!DOCTYPE html>
        <html lang="ru">
        <head><meta charset="UTF-8"><title>Ошибка кода комнаты</title></head>
        <body style="background:#090c13;color:#fff;font-family:sans-serif;padding:40px;text-align:center;">
          <h2>Некорректный код комнаты</h2>
          <p style="color:#94a3b8;">Пожалуйста, проверьте правильность ссылки.</p>
        </body>
        </html>
      `);
    }

    const tunnelStatus = tunnelManager?.getStatus();
    const version = request.query.version || serverManager?.getVersion() || '1.20.4';
    const serverName = request.query.name || request.query.serverName || 'CraftSphere Minecraft Server';
    const serverStatus = request.query.status || serverManager?.getStatus() || 'online';
    const motd = request.query.motd || (serverManager?.readProperties()['motd'] as string) || 'CraftSphere Minecraft Server';
    const proto = normalizeJoinProto(request.query.proto, tunnelStatus?.type);
    const addr = sanitizeAddr(request.query.addr || tunnelStatus?.address || '');
    const net = sanitizeNet(request.query.net || tunnelStatus?.zerotierNetworkId);

    const rawProto = String(request.headers['x-forwarded-proto'] || '').toLowerCase().trim();
    const protocol = rawProto === 'https' || rawProto === 'http' ? rawProto : 'http';
    const rawHost = String(request.headers['x-forwarded-host'] || request.headers.host || '127.0.0.1:3001').trim();
    const host = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawHost) ? rawHost : '127.0.0.1:3001';
    const hostOrigin = `${protocol}://${host}`;

    const html = generateJoinHtml(cleanCode, version, serverName, serverStatus, motd, hostOrigin, proto, addr, net);
    return reply.type('text/html; charset=utf-8').send(html);
  });

  // 2. OpenGraph изображение баннера GET /api/og/:code
  fastify.get<{ Params: JoinParams; Querystring: JoinQuery }>('/api/og/:code', async (request, reply) => {
    const cleanCode = sanitizeCode(request.params.code) || '1ZEPE3';
    const tunnelStatus = tunnelManager?.getStatus();

    const version = request.query.version || serverManager?.getVersion() || '1.20.4';
    const serverName = request.query.name || request.query.serverName || 'CraftSphere Server';
    const serverStatus = request.query.status || serverManager?.getStatus() || 'online';
    const proto = normalizeJoinProto(request.query.proto, tunnelStatus?.type);

    const svg = generateOpenGraphSvg(cleanCode, version, serverName, serverStatus, proto);

    return reply
      .header('Cache-Control', 'public, max-age=3600')
      .type('image/svg+xml; charset=utf-8')
      .send(svg);
  });

  // 3. JSON эндпоинт для запроса метаданных комнаты GET /api/join/:code/info
  fastify.get<{ Params: JoinParams; Querystring: JoinQuery }>('/api/join/:code/info', async (request) => {
    const cleanCode = sanitizeCode(request.params.code);
    const version = request.query.version || serverManager?.getVersion() || '1.20.4';
    const serverName = request.query.name || request.query.serverName || 'CraftSphere Server';
    const status = request.query.status || serverManager?.getStatus() || 'online';
    const tunnelStatus = tunnelManager?.getStatus();

    const effectiveProto = normalizeJoinProto(request.query.proto, tunnelStatus?.type);
    const effectiveAddr = sanitizeAddr(request.query.addr || tunnelStatus?.address || '');
    const effectiveNet = sanitizeNet(request.query.net || tunnelStatus?.zerotierNetworkId);

    const deepLink = buildCanonicalDeepLink({
      code: cleanCode,
      proto: effectiveProto,
      addr: effectiveAddr,
      net: effectiveNet,
    });

    return {
      success: true,
      roomCode: cleanCode,
      serverName,
      version,
      status,
      deepLink,
      tunnelType: effectiveProto,
      protocolLabel: formatProtocolLabel(effectiveProto),
      address: effectiveAddr,
      publicAddress: effectiveAddr || tunnelStatus?.publicAddress || '127.0.0.1:25565',
      net: effectiveNet,
    };
  });
};

export default joinRoutes;
