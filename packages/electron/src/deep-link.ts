import path from 'path';
import type { App } from 'electron';

export type DeepLinkTunnelProto = 'playit' | 'zerotier' | 'upnp' | 'lan' | 'vpn';

export interface DeepLinkPayload {
  url: string;
  path: string;
  code?: string;
  action?: string;
  proto?: DeepLinkTunnelProto;
  addr?: string;
  net?: string;
  params: Record<string, string>;
}

export const PROTOCOL_SCHEME = 'craft-sphere';

const MAX_DEEP_LINK_LENGTH = 2048;
const ALLOWED_PROTOS = new Set<DeepLinkTunnelProto>(['playit', 'zerotier', 'upnp', 'lan', 'vpn']);
const FORBIDDEN_PARAM_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function setSafeParam(target: Record<string, string>, rawKey: string, val: string): void {
  const key = rawKey.trim();
  if (!key || FORBIDDEN_PARAM_KEYS.has(key) || FORBIDDEN_PARAM_KEYS.has(key.toLowerCase())) {
    return;
  }
  target[key] = val;
}

function normalizeProto(raw?: string): DeepLinkTunnelProto | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase();
  if (lower === 'local' || lower === 'lan') return 'lan';
  if (ALLOWED_PROTOS.has(lower as DeepLinkTunnelProto)) {
    return lower as DeepLinkTunnelProto;
  }
  return undefined;
}

function sanitizeAddr(raw?: string): string | undefined {
  if (!raw) return undefined;
  const clean = raw.replace(/[\s\r\n]/g, '').trim();
  return clean.length > 0 ? clean : undefined;
}

function normalizeNetId(raw?: string): string | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().toLowerCase();
  return /^[0-9a-f]{16}$/.test(clean) ? clean : undefined;
}

/**
 * Регистрирует схему craft-sphere:// как стандартный протокол ОС.
 * Корректно учитывает dev-режим на Windows (electron.exe + путь к скрипту).
 */
export function registerProtocolClient(app: App): boolean {
  try {
    if (process.defaultApp) {
      if (process.argv.length >= 2) {
        return app.setAsDefaultProtocolClient(PROTOCOL_SCHEME, process.execPath, [
          path.resolve(process.argv[1]),
        ]);
      }
    }
    return app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);
  } catch (err) {
    console.error('[DeepLink] Ошибка регистрации схемы протокола:', err);
    return false;
  }
}

/**
 * Ищет URL схему craft-sphere:// (или craft-sphere: / craftsphere://) в массиве аргументов командной строки.
 */
export function findDeepLinkUrl(argv: string[]): string | null {
  if (!Array.isArray(argv)) return null;
  for (const arg of argv) {
    if (typeof arg !== 'string') continue;
    const clean = arg.trim().replace(/^["']|["']$/g, '');
    if (clean.length > MAX_DEEP_LINK_LENGTH) continue;
    if (
      clean.startsWith('craft-sphere://') ||
      clean.startsWith('craft-sphere:') ||
      clean.startsWith('craftsphere://') ||
      clean.startsWith('craftsphere:')
    ) {
      return clean;
    }
  }
  return null;
}

/**
 * Парсит Deep Link URL вида:
 * - craft-sphere://join?code=A7B9K2&proto=playit&addr=host:25565
 * - craft-sphere://join?code=A7B9K2&proto=zerotier&addr=10.147.0.5:25565&net=8056c2e21c000001
 * - craft-sphere://room/A7B9K2
 * - craftsphere://join?room=A7B9K2
 * - craft-sphere://server/start
 * Использует Object.create(null) и фильтрацию ключей для защиты от prototype pollution.
 */
export function parseDeepLink(rawUrl: string): DeepLinkPayload {
  const safeInput = typeof rawUrl === 'string' ? rawUrl.slice(0, MAX_DEEP_LINK_LENGTH) : '';
  const cleanUrl = safeInput.trim().replace(/^["']|["']$/g, '');
  let parsedUrl: URL | null = null;

  try {
    const normalized = cleanUrl.replace(/^craft-?sphere:(?!\/\/)/i, 'craft-sphere://');
    parsedUrl = new URL(normalized);
  } catch {
    // Fallback to regex parsing below
  }

  const params: Record<string, string> = Object.create(null);
  let parsedPath = '';
  let code: string | undefined;
  let action: string | undefined;

  if (parsedUrl) {
    parsedUrl.searchParams.forEach((val, key) => {
      setSafeParam(params, key, val);
    });

    const host = (parsedUrl.hostname || parsedUrl.host || '').toLowerCase();
    const rawPathname = parsedUrl.pathname.replace(/^\/+|\/+$/g, '');
    parsedPath = host
      ? rawPathname
        ? `/${host}/${rawPathname}`
        : `/${host}`
      : rawPathname
        ? `/${rawPathname}`
        : '/';

    if (host === 'room' || host === 'join') {
      if (rawPathname) {
        code = rawPathname.split('/')[0];
      }
      action = 'join';
    } else if (host === 'server') {
      action = rawPathname || 'start';
    } else {
      action = host || undefined;
    }

    if (params.code) {
      code = params.code;
    } else if (!code && params.room) {
      code = params.room;
    }
    if (params.action) {
      action = params.action;
    }
  } else {
    const match = cleanUrl.match(/^craft-?sphere:(?:\/\/)?([^\/?#]+)(?:\/([^\?#]*))?(?:\?(.*))?$/i);
    if (match) {
      const host = (match[1] || '').toLowerCase();
      const rawPathname = (match[2] || '').replace(/^\/+|\/+$/g, '');
      parsedPath = host
        ? rawPathname
          ? `/${host}/${rawPathname}`
          : `/${host}`
        : rawPathname
          ? `/${rawPathname}`
          : '/';

      if (match[3]) {
        try {
          const search = new URLSearchParams(match[3]);
          search.forEach((val, key) => {
            setSafeParam(params, key, val);
          });
        } catch {}
      }

      if (host === 'room' || host === 'join') {
        code = rawPathname.split('/')[0] || params.code || params.room;
        action = 'join';
      } else if (host === 'server') {
        action = rawPathname || 'start';
      } else {
        action = host || undefined;
      }

      if (params.code) {
        code = params.code;
      } else if (!code && params.room) {
        code = params.room;
      }
      if (params.action) {
        action = params.action;
      }
    } else {
      parsedPath = '/';
    }
  }

  if (code) {
    code = code.replace(/[^a-zA-Z0-9_-]/g, '').trim().toUpperCase();
    if (!code) code = undefined;
  }

  const proto = normalizeProto(params.proto || params.protocol);
  const addr = sanitizeAddr(params.addr || params.address);
  const net = normalizeNetId(params.net || params.networkId);

  return {
    url: cleanUrl,
    path: parsedPath,
    code,
    action,
    proto,
    addr,
    net,
    params,
  };
}
