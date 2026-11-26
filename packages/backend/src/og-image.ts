/**
 * OpenGraph Banner Image Generator for CraftSphere
 * Generates lightweight, high-performance 1200x630 vector banners for messenger previews
 * (Telegram, Discord, VK, Twitter, WhatsApp).
 */

export interface OgBannerOptions {
  code: string;
  serverVersion?: string;
  networkMode?: string;
  security?: string;
  motd?: string;
  statusText?: string;
}

/**
 * Escapes characters that are special in XML/SVG to prevent rendering breakage and injection.
 */
export function escapeXml(unsafe: string): string {
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

/**
 * Cleans and formats the room code for display.
 */
export function sanitizeRoomCode(rawCode: string): string {
  if (!rawCode || typeof rawCode !== 'string') {
    return 'CRAFT-ROOM';
  }
  const trimmed = rawCode.trim().toUpperCase();
  const sanitized = trimmed.replace(/[^A-Z0-9\-_]/g, '');
  return sanitized.length > 0 ? sanitized : 'CRAFT-ROOM';
}

/**
 * Generates an SVG 1200x630 banner in CraftSphere style with chunk grid,
 * 3D isometric cube logo, prominent room code badge, and server parameter cards.
 */
export function generateOgBannerSvg(options: OgBannerOptions): string {
  const code = sanitizeRoomCode(options.code);
  const serverVersion = escapeXml(options.serverVersion || 'Paper 1.20.4');
  const networkMode = escapeXml(options.networkMode || 'Playit.gg');
  const security = escapeXml(options.security || 'Защищённый канал');
  const statusText = escapeXml(options.statusText || 'СЕТЬ АКТИВНА');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#090d16" />
      <stop offset="45%" stop-color="#0f172a" />
      <stop offset="100%" stop-color="#020617" />
    </linearGradient>

    <pattern id="chunkPattern" width="48" height="48" patternUnits="userSpaceOnUse">
      <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#1e293b" stroke-width="1" stroke-opacity="0.35" />
      <rect x="0" y="0" width="3" height="3" fill="#38bdf8" fill-opacity="0.2" />
    </pattern>

    <pattern id="macroChunkPattern" width="192" height="192" patternUnits="userSpaceOnUse">
      <path d="M 192 0 L 0 0 0 192" fill="none" stroke="#0ea5e9" stroke-width="1.5" stroke-opacity="0.22" stroke-dasharray="6 6" />
      <circle cx="0" cy="0" r="3" fill="#38bdf8" fill-opacity="0.4" />
    </pattern>

    <radialGradient id="glowTopLeft" cx="15%" cy="20%" r="55%">
      <stop offset="0%" stop-color="#0284c7" stop-opacity="0.25" />
      <stop offset="60%" stop-color="#0f172a" stop-opacity="0.05" />
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0" />
    </radialGradient>

    <radialGradient id="glowCenter" cx="50%" cy="45%" r="45%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.14" />
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0" />
    </radialGradient>

    <radialGradient id="glowBottomRight" cx="85%" cy="85%" r="50%">
      <stop offset="0%" stop-color="#10b981" stop-opacity="0.16" />
      <stop offset="70%" stop-color="#0f172a" stop-opacity="0.02" />
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0" />
    </radialGradient>

    <linearGradient id="badgeBorderGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#38bdf8" />
      <stop offset="50%" stop-color="#818cf8" />
      <stop offset="100%" stop-color="#34d399" />
    </linearGradient>

    <linearGradient id="badgeBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#1e293b" stop-opacity="0.95" />
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0.98" />
    </linearGradient>

    <linearGradient id="cardBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#1e293b" stop-opacity="0.65" />
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0.8" />
    </linearGradient>

    <linearGradient id="cubeTop" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#38bdf8" />
      <stop offset="100%" stop-color="#0284c7" />
    </linearGradient>
    <linearGradient id="cubeLeft" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1e40af" />
      <stop offset="100%" stop-color="#0f172a" />
    </linearGradient>
    <linearGradient id="cubeRight" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0284c7" />
      <stop offset="100%" stop-color="#0369a1" />
    </linearGradient>
    <linearGradient id="orbitGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#10b981" />
      <stop offset="45%" stop-color="#38bdf8" />
      <stop offset="100%" stop-color="#6366f1" />
    </linearGradient>
    <linearGradient id="gemGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#a7f3d0" />
      <stop offset="100%" stop-color="#059669" />
    </linearGradient>

    <filter id="softGlow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="8" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>

    <filter id="badgeShadow" x="-10%" y="-20%" width="120%" height="150%">
      <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#0284c7" flood-opacity="0.35" />
    </filter>
  </defs>

  <style>
    .font-sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
    .font-mono { font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  </style>

  <rect width="1200" height="630" fill="url(#bgGrad)" />
  <rect width="1200" height="630" fill="url(#chunkPattern)" />
  <rect width="1200" height="630" fill="url(#macroChunkPattern)" />
  <rect width="1200" height="630" fill="url(#glowTopLeft)" />
  <rect width="1200" height="630" fill="url(#glowCenter)" />
  <rect width="1200" height="630" fill="url(#glowBottomRight)" />

  <path d="M 0 160 L 240 0" stroke="#38bdf8" stroke-width="1" stroke-opacity="0.15" />
  <path d="M 0 320 L 480 0" stroke="#38bdf8" stroke-width="1" stroke-opacity="0.1" />
  <path d="M 960 630 L 1200 470" stroke="#10b981" stroke-width="1" stroke-opacity="0.12" />

  <g transform="translate(70, 52)">
    <g transform="translate(0, -6) scale(0.18)">
      <path d="M 88 296 C 72 240 144 192 256 184 C 320 180 384 196 424 224"
            fill="none" stroke="url(#orbitGrad)" stroke-width="18" stroke-linecap="round" opacity="0.45"/>
      <path d="M 256 112 L 384 186 L 256 260 L 128 186 Z" fill="url(#cubeTop)"/>
      <path d="M 128 186 L 256 260 L 256 404 L 128 330 Z" fill="url(#cubeLeft)"/>
      <path d="M 256 260 L 384 186 L 384 330 L 256 404 Z" fill="url(#cubeRight)"/>
      <path d="M 256 112 L 384 186 L 256 260 L 128 186 Z" fill="none" stroke="#e0f2fe" stroke-width="4" stroke-opacity="0.8"/>
      <path d="M 256 260 L 256 404" fill="none" stroke="#7dd3fc" stroke-width="4" stroke-opacity="0.8"/>
      <path d="M 128 186 L 128 330 M 384 186 L 384 330" fill="none" stroke="#38bdf8" stroke-width="3" stroke-opacity="0.5"/>
      <g transform="translate(256, 252)">
        <polygon points="0,-36 32,0 0,36 -32,0" fill="url(#gemGrad)" />
        <polygon points="0,-36 12,-12 0,0 -12,-12" fill="#ffffff" opacity="0.75"/>
      </g>
      <path d="M 88 296 C 112 364 208 400 320 384 C 392 372 440 336 440 296 C 440 268 408 240 360 220"
            fill="none" stroke="url(#orbitGrad)" stroke-width="20" stroke-linecap="round"/>
      <circle cx="116" cy="332" r="14" fill="#34d399" />
      <rect x="110" y="326" width="12" height="12" rx="3" fill="#ffffff" />
    </g>

    <g transform="translate(95, 24)">
      <text class="font-sans" font-size="36" font-weight="900" fill="#f8fafc" letter-spacing="-0.5">Craft<tspan fill="#38bdf8">Sphere</tspan></text>
      <text class="font-sans" y="24" font-size="13" font-weight="600" fill="#94a3b8" letter-spacing="1.2">CRAFTSPHERE MINECRAFT SERVER NETWORK</text>
    </g>
  </g>

  <g transform="translate(920, 56)">
    <rect width="210" height="44" rx="22" fill="#064e3b" fill-opacity="0.45" stroke="#059669" stroke-width="1.5" />
    <circle cx="28" cy="22" r="9" fill="#10b981" fill-opacity="0.3" filter="url(#softGlow)" />
    <circle cx="28" cy="22" r="5" fill="#34d399" />
    <text class="font-sans" x="48" y="27" font-size="13" font-weight="800" fill="#a7f3d0" letter-spacing="1">${statusText}</text>
  </g>

  <g transform="translate(600, 185)">
    <text class="font-sans" x="0" y="0" text-anchor="middle" font-size="14" font-weight="800" fill="#38bdf8" letter-spacing="3.5">
      ПРИГЛАШЕНИЕ В МИР • ПОДКЛЮЧЕНИЕ В 1 КЛИК
    </text>

    <g transform="translate(-370, 20)" filter="url(#badgeShadow)">
      <rect width="740" height="124" rx="24" fill="url(#badgeBg)" stroke="url(#badgeBorderGrad)" stroke-width="2.5" />
      <rect x="4" y="4" width="732" height="116" rx="20" fill="none" stroke="#38bdf8" stroke-width="1" stroke-opacity="0.15" stroke-dasharray="8 8" />

      <g transform="translate(44, 40)">
        <rect width="44" height="44" rx="12" fill="#0284c7" fill-opacity="0.25" stroke="#38bdf8" stroke-width="1.5" />
        <path d="M 17 12 L 13 32 M 31 12 L 27 32 M 10 18 L 34 18 M 8 26 L 32 26"
              stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round" />
      </g>

      <text class="font-mono" x="400" y="78" text-anchor="middle" font-size="54" font-weight="900" fill="#ffffff" letter-spacing="5">
        КОД: <tspan fill="#38bdf8">${code}</tspan>
      </text>
    </g>

    <text class="font-sans" x="0" y="174" text-anchor="middle" font-size="14" font-weight="500" fill="#94a3b8" letter-spacing="0.5">
      Откройте ссылку или введите код в CraftSphere для быстрого подключения к серверу
    </text>
  </g>

  <g transform="translate(70, 400)">
    <g transform="translate(0, 0)">
      <rect width="330" height="136" rx="18" fill="url(#cardBg)" stroke="#334155" stroke-width="1.5" />
      <g transform="translate(24, 22)">
        <rect width="38" height="38" rx="10" fill="#0369a1" fill-opacity="0.25" stroke="#0ea5e9" stroke-width="1.5" />
        <path d="M 19 9 L 29 14 L 19 19 L 9 14 Z M 9 14 L 19 19 L 19 29 L 9 24 Z M 19 19 L 29 14 L 29 24 L 19 29 Z"
              fill="none" stroke="#38bdf8" stroke-width="1.8" stroke-linejoin="round" />
      </g>
      <text class="font-sans" x="72" y="37" font-size="11" font-weight="800" fill="#64748b" letter-spacing="1.5">ВЕРСИЯ СЕРВЕРА</text>
      <text class="font-sans" x="72" y="55" font-size="12" font-weight="600" fill="#94a3b8">Minecraft Core</text>
      <text class="font-sans" x="24" y="94" font-size="22" font-weight="900" fill="#f8fafc">${serverVersion}</text>
      <text class="font-sans" x="24" y="117" font-size="12" font-weight="600" fill="#38bdf8">Готово к подключению</text>
    </g>

    <g transform="translate(365, 0)">
      <rect width="330" height="136" rx="18" fill="url(#cardBg)" stroke="#334155" stroke-width="1.5" />
      <g transform="translate(24, 22)">
        <rect width="38" height="38" rx="10" fill="#0284c7" fill-opacity="0.25" stroke="#38bdf8" stroke-width="1.5" />
        <circle cx="12" cy="19" r="3.5" fill="#38bdf8" />
        <circle cx="26" cy="12" r="3.5" fill="#38bdf8" />
        <circle cx="26" cy="26" r="3.5" fill="#38bdf8" />
        <path d="M 12 19 L 26 12 M 12 19 L 26 26" stroke="#38bdf8" stroke-width="1.8" />
      </g>
      <text class="font-sans" x="72" y="37" font-size="11" font-weight="800" fill="#64748b" letter-spacing="1.5">РЕЖИМ СЕТИ</text>
      <text class="font-sans" x="72" y="55" font-size="12" font-weight="600" fill="#94a3b8">Транспорт туннеля</text>
      <text class="font-sans" x="24" y="94" font-size="21" font-weight="900" fill="#38bdf8">${networkMode}</text>
      <text class="font-sans" x="24" y="117" font-size="12" font-weight="600" fill="#34d399">Протокол подключения</text>
    </g>

    <g transform="translate(730, 0)">
      <rect width="330" height="136" rx="18" fill="url(#cardBg)" stroke="#334155" stroke-width="1.5" />
      <g transform="translate(24, 22)">
        <rect width="38" height="38" rx="10" fill="#065f46" fill-opacity="0.3" stroke="#10b981" stroke-width="1.5" />
        <path d="M 19 10 L 28 14 C 28 21 24 26 19 29 C 14 26 10 21 10 14 Z"
              fill="none" stroke="#34d399" stroke-width="1.8" stroke-linejoin="round" />
        <path d="M 15 19 L 18 22 L 23 16" fill="none" stroke="#34d399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      </g>
      <text class="font-sans" x="72" y="37" font-size="11" font-weight="800" fill="#64748b" letter-spacing="1.5">БЕЗОПАСНОСТЬ</text>
      <text class="font-sans" x="72" y="55" font-size="12" font-weight="600" fill="#94a3b8">Протокол доступа</text>
      <text class="font-sans" x="24" y="94" font-size="22" font-weight="900" fill="#34d399">${security}</text>
      <text class="font-sans" x="24" y="117" font-size="12" font-weight="600" fill="#a7f3d0">Прямой вход по приглашению</text>
    </g>
  </g>

  <line x1="70" y1="565" x2="1130" y2="565" stroke="#334155" stroke-opacity="0.5" stroke-width="1" />

  <g transform="translate(70, 595)">
    <text class="font-sans" font-size="13" font-weight="600" fill="#64748b">
      CraftSphere Rust &amp; TypeScript Engine
    </text>
  </g>

  <g transform="translate(1130, 595)">
    <text class="font-sans" text-anchor="end" font-size="13" font-weight="600" fill="#64748b">
      CraftSphere • Minecraft Server Studio
    </text>
  </g>
</svg>
`;
}
