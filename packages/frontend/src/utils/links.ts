import { copyToClipboard } from './clipboard';

export function isWebUrl(url: string): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

export function isZeroTierNetworkId(input: string): boolean {
  if (!input) return false;
  return /^[0-9a-fA-F]{16}$/.test(input.trim());
}

export function isRoomCodeOrLink(input: string): boolean {
  if (!input) return false;
  const cleaned = input.trim();
  if (/^[0-9a-fA-F]{16}$/i.test(cleaned)) return true;
  if (/^[A-Za-z0-9]{6}$/.test(cleaned)) return true;
  if (/^[A-Za-z0-9]{3,6}-[A-Za-z0-9]{3,6}$/.test(cleaned)) return true;
  if (/^craft-?sphere:\/\/join/i.test(cleaned)) return true;
  if (cleaned.includes('/join/')) return true;
  return false;
}

export interface ParsedInviteLink {
  code: string;
  proto?: string;
  addr?: string;
  net?: string;
}

export function parseInviteLink(input: string): ParsedInviteLink {
  const cleaned = (input || '').trim();
  if (!cleaned) return { code: '' };

  if (/^craft-?sphere:\/\/join/i.test(cleaned) || /[?&](code|room|addr|proto)=/i.test(cleaned)) {
    try {
      const qIdx = cleaned.indexOf('?');
      const params = new URLSearchParams(qIdx >= 0 ? cleaned.slice(qIdx + 1) : '');
      const code = (params.get('code') || params.get('room') || '').trim().toUpperCase();
      const proto = params.get('proto')?.trim() || undefined;
      const addr = params.get('addr')?.trim() || undefined;
      const net = params.get('net')?.trim().toLowerCase() || undefined;
      if (code || addr || net) {
        return { code: code || extractRoomCode(cleaned), proto, addr, net };
      }
    } catch {}
  }

  return { code: extractRoomCode(cleaned) };
}

export function extractRoomCode(input: string): string {
  if (!input) return '';
  const cleaned = input.trim();
  const urlCodeMatch = cleaned.match(/[?&](?:code|room)=([^&]+)/i);
  if (urlCodeMatch) return decodeURIComponent(urlCodeMatch[1]).trim().toUpperCase();
  const ztMatch = cleaned.match(/\b([0-9a-fA-F]{16})\b/);
  if (ztMatch) return ztMatch[1].toLowerCase();
  const directMatch = cleaned.match(/([A-Za-z0-9]{3,6}-[A-Za-z0-9]{3,6})/);
  if (directMatch) return directMatch[1].toUpperCase();
  return cleaned.toUpperCase();
}

export async function openExternalUrl(targetUrl: string): Promise<boolean> {
  if (!targetUrl) return false;
  let url = targetUrl.trim();

  // Если передан адрес Minecraft вида domain.playit.gg:12345
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    if (url.includes('.playit.gg') || url.includes('.joinmc.link') || url.includes(':25565')) {
      await copyToClipboard(url);
      return true;
    }
    url = `https://${url}`;
  }

  try {
    const electronApi = (window as any).craftSphere || (window as any).electronAPI;
    if (electronApi?.openExternalUrl) {
      const ok = await electronApi.openExternalUrl(url);
      if (ok) return true;
    }
    if (electronApi?.openExternal) {
      await electronApi.openExternal(url);
      return true;
    }
  } catch {}

  try {
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}
