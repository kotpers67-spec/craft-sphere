import dgram from 'node:dgram';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import net from 'node:net';

export interface IgdGateway {
  controlUrl: string;
  serviceType: string;
  location: string;
  gatewayIp: string;
  localIp: string;
}

export interface UpnpMapResult {
  success: boolean;
  externalIp?: string;
  localIp?: string;
  port: number;
  isCgnat?: boolean;
  controlUrl?: string;
  serviceType?: string;
  error?: string;
}

const SSDP_ADDRESS = '239.255.255.250';
const SSDP_PORT = 1900;

const SEARCH_TARGETS = [
  'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
  'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
  'urn:schemas-upnp-org:service:WANIPConnection:1',
  'urn:schemas-upnp-org:service:WANPPPConnection:1',
];

const VIRTUAL_ADAPTER_REGEX =
  /zerotier|vethernet|vmware|virtualbox|vbox|wsl|hyper-v|docker|loopback|tun|tap|hamachi|radmin|wireguard|tailscale/i;

function ipv4ToUint32(ip: string): number | null {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0);
}

/**
 * Checks whether an external IPv4 address is invalid, private (RFC 1918), or CGNAT (RFC 6598).
 */
export function isCgnatOrPrivateIp(ip: string | undefined | null): { isCgnatOrPrivate: boolean; reason?: string } {
  const clean = (ip || '').trim();
  if (!clean || clean === '0.0.0.0') {
    return { isCgnatOrPrivate: true, reason: 'Внешний IP не назначен (0.0.0.0)' };
  }
  const num = ipv4ToUint32(clean);
  if (num === null) {
    return { isCgnatOrPrivate: true, reason: `Некорректный внешний IPv4 адрес: ${clean}` };
  }

  const b0 = (num >>> 24) & 0xff;
  const b1 = (num >>> 16) & 0xff;

  // 127.0.0.0/8 (loopback)
  if (b0 === 127) {
    return { isCgnatOrPrivate: true, reason: `Loopback IP (${clean})` };
  }
  // 169.254.0.0/16 (APIPA)
  if (b0 === 169 && b1 === 254) {
    return { isCgnatOrPrivate: true, reason: `APIPA link-local IP (${clean})` };
  }
  // 10.0.0.0/8 (RFC 1918)
  if (b0 === 10) {
    return { isCgnatOrPrivate: true, reason: `Приватный IP / двойной NAT (${clean})` };
  }
  // 100.64.0.0/10 (RFC 6598 CGNAT)
  if (b0 === 100 && b1 >= 64 && b1 <= 127) {
    return { isCgnatOrPrivate: true, reason: `Обнаружен CGNAT провайдера (${clean})` };
  }
  // 172.16.0.0/12 (RFC 1918)
  if (b0 === 172 && b1 >= 16 && b1 <= 31) {
    return { isCgnatOrPrivate: true, reason: `Приватный IP / двойной NAT (${clean})` };
  }
  // 192.168.0.0/16 (RFC 1918)
  if (b0 === 192 && b1 === 168) {
    return { isCgnatOrPrivate: true, reason: `Приватный IP / двойной NAT (${clean})` };
  }

  return { isCgnatOrPrivate: false };
}

/**
 * Returns the best outbound non-loopback, non-APIPA LAN IPv4 address.
 * If gatewayIp is provided, prioritizes the interface on the same subnet.
 */
export function getPreferredLocalIpv4(gatewayIp?: string): string | null {
  const nets = os.networkInterfaces();
  const candidates: Array<{ address: string; netmask: string; name: string; score: number }> = [];
  const gatewayNum = gatewayIp ? ipv4ToUint32(gatewayIp) : null;

  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      if (iface.address.startsWith('127.') || iface.address.startsWith('169.254.')) continue;

      let score = 0;
      const addrNum = ipv4ToUint32(iface.address);
      const maskNum = ipv4ToUint32(iface.netmask);

      if (gatewayNum !== null && addrNum !== null && maskNum !== null) {
        if (((addrNum & maskNum) >>> 0) === ((gatewayNum & maskNum) >>> 0)) {
          score += 100;
        }
      }

      if (!VIRTUAL_ADAPTER_REGEX.test(name)) {
        score += 30;
      }

      if (
        iface.address.startsWith('192.168.') ||
        iface.address.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(iface.address)
      ) {
        score += 10;
      }

      candidates.push({
        address: iface.address,
        netmask: iface.netmask,
        name,
        score,
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].address;
}

export interface DetectedVpnAdapter {
  name: string;
  provider:
    | 'Radmin VPN'
    | 'ZeroTier'
    | 'Tailscale'
    | 'Hamachi'
    | 'NetBird'
    | 'NordVPN'
    | 'Windscribe'
    | 'ExpressVPN'
    | 'Proton VPN'
    | 'hide.me'
    | 'WireGuard'
    | 'OpenVPN'
    | 'VPN';
  ip: string;
}

/**
 * Detects real active virtual VPN network adapters across all supported providers.
 */
export function detectVpnAdapters(): DetectedVpnAdapter[] {
  const nets = os.networkInterfaces();
  const adapters: DetectedVpnAdapter[] = [];

  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      if (iface.address.startsWith('127.') || iface.address.startsWith('169.254.')) continue;

      const lowerName = name.toLowerCase();
      const ip = iface.address;
      const num = ipv4ToUint32(ip);
      const b0 = num !== null ? (num >>> 24) & 0xff : 0;
      const b1 = num !== null ? (num >>> 16) & 0xff : 0;

      let provider: DetectedVpnAdapter['provider'] | null = null;
      if (/radmin/i.test(lowerName)) {
        provider = 'Radmin VPN';
      } else if (/zerotier|^zt/i.test(lowerName)) {
        provider = 'ZeroTier';
      } else if (/tailscale/i.test(lowerName)) {
        provider = 'Tailscale';
      } else if (/hamachi/i.test(lowerName)) {
        provider = 'Hamachi';
      } else if (/netbird|^wt\d*/i.test(lowerName)) {
        provider = 'NetBird';
      } else if (/nordlynx|nordvpn/i.test(lowerName)) {
        provider = 'NordVPN';
      } else if (/windscribe/i.test(lowerName)) {
        provider = 'Windscribe';
      } else if (/expressvpn|lightway/i.test(lowerName)) {
        provider = 'ExpressVPN';
      } else if (/proton/i.test(lowerName)) {
        provider = 'Proton VPN';
      } else if (/hide\.me|hideme/i.test(lowerName)) {
        provider = 'hide.me';
      } else if (/wireguard|amnezia|^wg\d*/i.test(lowerName)) {
        provider = 'WireGuard';
      } else if (/openvpn|tap-windows|wintun|^tun\d*/i.test(lowerName)) {
        provider = 'OpenVPN';
      } else if (b0 === 26 || b0 === 25 || (b0 === 100 && b1 >= 64 && b1 <= 127)) {
        provider = 'VPN';
      }

      if (provider) {
        adapters.push({ name, provider, ip });
      }
    }
  }

  return adapters;
}

async function resolveOutboundIpViaUdp(targetHost: string, targetPort: number): Promise<string | null> {
  if (!net.isIPv4(targetHost)) return null;
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    let settled = false;
    const done = (val: string | null) => {
      if (settled) return;
      settled = true;
      try {
        sock.close();
      } catch {}
      resolve(val);
    };
    sock.on('error', () => done(null));
    try {
      sock.connect(targetPort || 80, targetHost, () => {
        try {
          const addr = sock.address().address;
          if (addr && !addr.startsWith('127.') && !addr.startsWith('169.254.')) {
            done(addr);
            return;
          }
        } catch {}
        done(null);
      });
    } catch {
      done(null);
    }
  });
}

function extractXmlTag(xml: string, tagName: string): string | null {
  const regex = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}[^>]*>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'i');
  const match = xml.match(regex);
  return match ? match[1].trim() : null;
}

/**
 * Parses UPnP IGD XML description to find WANIPConnection / WANPPPConnection serviceType & controlURL.
 */
export function parseIgdDescriptionXml(
  xml: string,
  locationUrl: string
): { serviceType: string; controlUrl: string } | null {
  const urlBase = extractXmlTag(xml, 'URLBase') || locationUrl;
  const serviceBlocks = xml.match(/<service\b[^>]*>[\s\S]*?<\/service>/gi) || [];

  const preferredOrder = [
    'urn:schemas-upnp-org:service:WANIPConnection:2',
    'urn:schemas-upnp-org:service:WANIPConnection:1',
    'urn:schemas-upnp-org:service:WANPPPConnection:1',
  ];

  const found: Array<{ serviceType: string; controlUrl: string; priority: number }> = [];

  for (const block of serviceBlocks) {
    const serviceType = extractXmlTag(block, 'serviceType');
    const rawControlUrl = extractXmlTag(block, 'controlURL');
    if (!serviceType || !rawControlUrl) continue;

    if (
      /urn:schemas-upnp-org:service:WAN(IP|PPP)Connection:[12]/i.test(serviceType)
    ) {
      let resolvedControlUrl: string;
      try {
        resolvedControlUrl = new URL(rawControlUrl, urlBase).toString();
      } catch {
        continue;
      }
      const idx = preferredOrder.findIndex((p) => p.toLowerCase() === serviceType.toLowerCase());
      found.push({
        serviceType,
        controlUrl: resolvedControlUrl,
        priority: idx === -1 ? 99 : idx,
      });
    }
  }

  if (found.length === 0) return null;
  found.sort((a, b) => a.priority - b.priority);
  return {
    serviceType: found[0].serviceType,
    controlUrl: found[0].controlUrl,
  };
}

export function parseSoapFault(xml: string): string | null {
  const errorDesc = extractXmlTag(xml, 'errorDescription');
  const errorCode = extractXmlTag(xml, 'errorCode');
  const faultString = extractXmlTag(xml, 'faultstring');

  if (errorDesc || errorCode) {
    return `${errorDesc || 'UPnP error'}${errorCode ? ` (код ${errorCode})` : ''}`;
  }
  if (faultString) {
    return faultString;
  }
  return null;
}

const MAX_IGD_XML_BYTES = 512 * 1024;

function isPrivateLanHost(host: string): boolean {
  const num = ipv4ToUint32(host);
  if (num === null) return false;
  const b0 = (num >>> 24) & 0xff;
  const b1 = (num >>> 16) & 0xff;
  if (b0 === 10) return true;
  if (b0 === 192 && b1 === 168) return true;
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true;
  if (b0 === 169 && b1 === 254) return true;
  return false;
}

function httpGetText(targetUrl: string, timeoutMs = 2000): Promise<string> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    if (!isPrivateLanHost(parsed.hostname)) {
      reject(new Error(`IGD LOCATION указывает не на локальный адрес: ${parsed.hostname}`));
      return;
    }
    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.get(
      parsed,
      { timeout: timeoutMs },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode || 0} при чтении IGD описания`));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_IGD_XML_BYTES) {
            req.destroy(new Error('Ответ IGD XML превышает допустимый размер 512 КБ'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(chunks, total).toString('utf8')));
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Таймаут чтения IGD XML'));
    });
    req.on('error', (err) => reject(err));
  });
}

function soapRequest(
  controlUrl: string,
  serviceType: string,
  action: string,
  innerXml: string,
  timeoutMs = 3000
): Promise<string> {
  const envelope =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">` +
    `<s:Body>` +
    `<u:${action} xmlns:u="${serviceType}">${innerXml}</u:${action}>` +
    `</s:Body>` +
    `</s:Envelope>`;

  return new Promise((resolve, reject) => {
    const parsed = new URL(controlUrl);
    const mod = parsed.protocol === 'https:' ? https : http;
    const bodyBuf = Buffer.from(envelope, 'utf8');

    const req = mod.request(
      parsed,
      {
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          'Content-Length': String(bodyBuf.length),
          SOAPAction: `"${serviceType}#${action}"`,
          Connection: 'close',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            const fault = parseSoapFault(text);
            reject(new Error(fault || `SOAP ${action} завершился ошибкой HTTP ${res.statusCode || 0}`));
            return;
          }
          const fault = parseSoapFault(text);
          if (fault) {
            reject(new Error(fault));
            return;
          }
          resolve(text);
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Таймаут SOAP-запроса ${action}`));
    });
    req.on('error', (err) => reject(err));
    req.write(bodyBuf);
    req.end();
  });
}

/**
 * Discovers an active UPnP Internet Gateway Device via SSDP M-SEARCH multicast.
 */
export async function discoverIgdGateway(timeoutMs = 2500): Promise<IgdGateway | null> {
  const locations = new Map<string, string>(); // location -> gatewayIp

  await new Promise<void>((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      try {
        socket.close();
      } catch {}
      resolve();
    };

    const timer = setTimeout(finish, timeoutMs);

    socket.on('error', () => {
      clearTimeout(timer);
      finish();
    });

    socket.on('message', (msg, rinfo) => {
      const text = msg.toString('utf8');
      const locMatch = text.match(/^LOCATION:\s*(.+)$/im);
      if (locMatch && locMatch[1]) {
        const loc = locMatch[1].trim();
        if (!locations.has(loc)) {
          locations.set(loc, rinfo.address);
        }
      }
    });

    socket.bind(0, () => {
      try {
        socket.setMulticastTTL(4);
      } catch {}
      for (const st of SEARCH_TARGETS) {
        const packet = Buffer.from(
          [
            'M-SEARCH * HTTP/1.1',
            `HOST: ${SSDP_ADDRESS}:${SSDP_PORT}`,
            'MAN: "ssdp:discover"',
            'MX: 2',
            `ST: ${st}`,
            '',
            '',
          ].join('\r\n'),
          'utf8'
        );
        socket.send(packet, 0, packet.length, SSDP_PORT, SSDP_ADDRESS, () => {});
      }
    });
  });

  for (const [location, gatewayIp] of locations.entries()) {
    try {
      const xml = await httpGetText(location, 2000);
      const service = parseIgdDescriptionXml(xml, location);
      if (!service) continue;

      const parsedCtrl = new URL(service.controlUrl);
      const udpLocalIp = await resolveOutboundIpViaUdp(
        parsedCtrl.hostname,
        Number(parsedCtrl.port) || 80
      );
      const localIp = udpLocalIp || getPreferredLocalIpv4(gatewayIp);
      if (!localIp) continue;

      return {
        controlUrl: service.controlUrl,
        serviceType: service.serviceType,
        location,
        gatewayIp,
        localIp,
      };
    } catch {
      // Continue trying next SSDP responder if any
    }
  }

  return null;
}

export async function getExternalIpAddress(controlUrl: string, serviceType: string): Promise<string> {
  const xml = await soapRequest(controlUrl, serviceType, 'GetExternalIPAddress', '');
  const ip = extractXmlTag(xml, 'NewExternalIPAddress') || '';
  return ip.trim();
}

export async function addPortMapping(
  controlUrl: string,
  serviceType: string,
  params: {
    externalPort: number;
    internalPort: number;
    internalClient: string;
    protocol?: 'TCP' | 'UDP';
    description?: string;
    leaseDuration?: number;
  }
): Promise<void> {
  const protocol = params.protocol || 'TCP';
  const description = (params.description || 'CraftSphere Minecraft').replace(/[<>&'"]/g, '');
  const leaseDuration = Math.max(0, Math.floor(params.leaseDuration ?? 0));

  const body =
    `<NewRemoteHost></NewRemoteHost>` +
    `<NewExternalPort>${params.externalPort}</NewExternalPort>` +
    `<NewProtocol>${protocol}</NewProtocol>` +
    `<NewInternalPort>${params.internalPort}</NewInternalPort>` +
    `<NewInternalClient>${params.internalClient}</NewInternalClient>` +
    `<NewEnabled>1</NewEnabled>` +
    `<NewPortMappingDescription>${description}</NewPortMappingDescription>` +
    `<NewLeaseDuration>${leaseDuration}</NewLeaseDuration>`;

  await soapRequest(controlUrl, serviceType, 'AddPortMapping', body);
}

export async function deletePortMapping(
  controlUrl: string,
  serviceType: string,
  externalPort: number,
  protocol: 'TCP' | 'UDP' = 'TCP'
): Promise<void> {
  const body =
    `<NewRemoteHost></NewRemoteHost>` +
    `<NewExternalPort>${externalPort}</NewExternalPort>` +
    `<NewProtocol>${protocol}</NewProtocol>`;

  await soapRequest(controlUrl, serviceType, 'DeletePortMapping', body);
}

/**
 * Discovers IGD, maps TCP port via UPnP SOAP, retrieves external WAN IP, and checks for CGNAT.
 * Never fabricates success or fake IPs.
 */
export async function mapUpnpPort(
  port: number,
  options?: { timeoutMs?: number; description?: string; leaseDuration?: number }
): Promise<UpnpMapResult> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return {
      success: false,
      port,
      error: `Некорректный порт для UPnP: ${port}`,
    };
  }

  let gateway: IgdGateway | null = null;
  try {
    gateway = await discoverIgdGateway(options?.timeoutMs ?? 2500);
  } catch (err: any) {
    return {
      success: false,
      port,
      error: err?.message || 'Ошибка SSDP-поиска UPnP-роутера',
    };
  }

  if (!gateway) {
    return {
      success: false,
      port,
      error: 'Роутер с включённым UPnP не найден в локальной сети (IGD timeout).',
    };
  }

  try {
    await addPortMapping(gateway.controlUrl, gateway.serviceType, {
      externalPort: port,
      internalPort: port,
      internalClient: gateway.localIp,
      protocol: 'TCP',
      description: options?.description || 'CraftSphere Minecraft',
      leaseDuration: options?.leaseDuration ?? 0,
    });
  } catch (err: any) {
    return {
      success: false,
      port,
      localIp: gateway.localIp,
      controlUrl: gateway.controlUrl,
      serviceType: gateway.serviceType,
      error: `Роутер отклонил проброс порта ${port}/TCP: ${err?.message || 'ошибка UPnP'}`,
    };
  }

  let externalIp = '';
  try {
    externalIp = await getExternalIpAddress(gateway.controlUrl, gateway.serviceType);
  } catch (err: any) {
    return {
      success: false,
      port,
      localIp: gateway.localIp,
      controlUrl: gateway.controlUrl,
      serviceType: gateway.serviceType,
      error: `Порт проброшен, но не удалось получить внешний IP: ${err?.message || 'ошибка SOAP'}`,
    };
  }

  const cgnatCheck = isCgnatOrPrivateIp(externalIp);
  if (cgnatCheck.isCgnatOrPrivate) {
    // Удаляем созданное правило AddPortMapping, чтобы не оставлять висячий проброс при CGNAT
    await deletePortMapping(gateway.controlUrl, gateway.serviceType, port, 'TCP').catch(() => {});
    return {
      success: false,
      port,
      localIp: gateway.localIp,
      externalIp,
      isCgnat: true,
      controlUrl: gateway.controlUrl,
      serviceType: gateway.serviceType,
      error: `${cgnatCheck.reason}. Прямой вход по UPnP из интернета невозможен — используйте Playit.gg или ZeroTier.`,
    };
  }

  return {
    success: true,
    port,
    localIp: gateway.localIp,
    externalIp,
    isCgnat: false,
    controlUrl: gateway.controlUrl,
    serviceType: gateway.serviceType,
  };
}

export async function unmapUpnpPort(
  port: number,
  cachedGateway?: { controlUrl: string; serviceType: string } | null
): Promise<{ success: boolean; error?: string }> {
  try {
    const gateway = cachedGateway || (await discoverIgdGateway(1000));
    if (!gateway) {
      return { success: false, error: 'IGD шлюз не найден для снятия проброса' };
    }
    await deletePortMapping(gateway.controlUrl, gateway.serviceType, port, 'TCP');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Ошибка удаления UPnP правила' };
  }
}
