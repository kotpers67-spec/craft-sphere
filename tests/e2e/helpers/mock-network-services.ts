import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { type AddressInfo, type Socket } from 'node:net';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';

// ============================================================================
// 1. MockZeroTierServer
// ============================================================================

export type ZeroTierMockMode = 'ok' | 'offline' | 'requesting_config' | 'auth_error';

export interface MockZeroTierNetwork {
  id: string;
  name: string;
  status: string;
  type: 'PRIVATE' | 'PUBLIC';
  mac: string;
  assignedAddresses: string[];
  bridge: boolean;
  portDeviceName: string;
  allowManaged?: boolean;
  allowGlobal?: boolean;
  allowDefault?: boolean;
}

export interface MockZeroTierOptions {
  port?: number;
  host?: string;
  authToken?: string;
  nodeId?: string;
  version?: string;
  online?: boolean;
  initialNetworks?: MockZeroTierNetwork[];
  mode?: ZeroTierMockMode;
}

export interface ZeroTierRecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  timestamp: number;
}

export class MockZeroTierServer {
  public readonly baseUrl: string;
  public readonly port: number;
  public readonly authToken: string;
  public readonly programDataDir: string;
  public readonly tokenFilePath: string;
  public readonly nodeId: string;

  private readonly server: http.Server;
  private readonly activeSockets = new Set<Socket>();
  private readonly networks = new Map<string, MockZeroTierNetwork>();
  private readonly requests: ZeroTierRecordedRequest[] = [];
  private mode: ZeroTierMockMode;
  private version: string;
  private ipCounter = 15;
  private closed = false;

  private constructor(params: {
    server: http.Server;
    port: number;
    host: string;
    authToken: string;
    programDataDir: string;
    tokenFilePath: string;
    nodeId: string;
    version: string;
    mode: ZeroTierMockMode;
    initialNetworks?: MockZeroTierNetwork[];
  }) {
    this.server = params.server;
    this.port = params.port;
    this.baseUrl = `http://${params.host}:${params.port}`;
    this.authToken = params.authToken;
    this.programDataDir = params.programDataDir;
    this.tokenFilePath = params.tokenFilePath;
    this.nodeId = params.nodeId;
    this.version = params.version;
    this.mode = params.mode;

    if (params.initialNetworks) {
      for (const net of params.initialNetworks) {
        this.networks.set(net.id, net);
      }
    }
  }

  public static async start(options: MockZeroTierOptions = {}): Promise<MockZeroTierServer> {
    const host = options.host ?? '127.0.0.1';
    const port = options.port ?? 0;
    const authToken = options.authToken ?? crypto.randomBytes(12).toString('hex');
    const nodeId = options.nodeId ?? '8056c2e21c';
    const version = options.version ?? '1.14.0';
    const mode = options.mode ?? 'ok';

    const programDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-zt-'));
    const ztDir = path.join(programDataDir, 'ZeroTier', 'One');
    fs.mkdirSync(ztDir, { recursive: true });
    const tokenFilePath = path.join(ztDir, 'authtoken.secret');
    fs.writeFileSync(tokenFilePath, authToken, 'utf8');

    let instance!: MockZeroTierServer;
    const server = http.createServer((req, res) => {
      instance.handleHttp(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const bound = server.address() as AddressInfo;
    instance = new MockZeroTierServer({
      server,
      port: bound.port,
      host,
      authToken,
      programDataDir,
      tokenFilePath,
      nodeId,
      version,
      mode,
      initialNetworks: options.initialNetworks,
    });

    server.on('connection', (socket) => {
      instance.activeSockets.add(socket);
      socket.once('close', () => instance.activeSockets.delete(socket));
    });

    return instance;
  }

  public setMode(mode: ZeroTierMockMode): void {
    this.mode = mode;
  }

  public getRequests(): ZeroTierRecordedRequest[] {
    return [...this.requests];
  }

  public clearRequests(): void {
    this.requests.length = 0;
  }

  public getEnvOverrides(): Record<string, string> {
    return {
      ProgramData: this.programDataDir,
      ZEROTIER_API_URL: this.baseUrl,
      CRAFTSPHERE_ZEROTIER_URL: this.baseUrl,
      CRAFTSPHERE_ZEROTIER_API_URL: this.baseUrl,
      CRAFTSPHERE_ZEROTIER_TOKEN_PATH: this.tokenFilePath,
    };
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    for (const s of this.activeSockets) {
      try {
        s.destroy();
      } catch {
        // Ignore
      }
    }
    this.activeSockets.clear();

    this.server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });

    if (fs.existsSync(this.programDataDir)) {
      try {
        fs.rmSync(this.programDataDir, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 150,
        });
      } catch {
        // Best effort cleanup
      }
    }
  }

  private sendJson(res: ServerResponse, status: number, payload: any): void {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
  }

  private handleHttp(req: IncomingMessage, res: ServerResponse): void {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      this.requests.push({
        method: req.method || 'GET',
        url: req.url || '/',
        headers: req.headers,
        body: bodyStr,
        timestamp: Date.now(),
      });

      if (this.mode === 'offline') {
        this.sendJson(res, 503, { error: 'ZeroTier daemon offline' });
        return;
      }

      const providedAuth = req.headers['x-zt1-auth'];
      const authStr = Array.isArray(providedAuth) ? providedAuth[0] : providedAuth;
      if (this.mode === 'auth_error' || !authStr || authStr !== this.authToken) {
        this.sendJson(res, 401, { error: 'Unauthorized: invalid X-ZT1-Auth' });
        return;
      }

      const urlPath = (req.url || '/').split('?')[0];

      if (req.method === 'GET' && urlPath === '/status') {
        this.sendJson(res, 200, {
          address: this.nodeId,
          version: this.version,
          online: true,
          config: { settings: {} },
        });
        return;
      }

      if (req.method === 'GET' && urlPath === '/network') {
        this.sendJson(res, 200, Array.from(this.networks.values()));
        return;
      }

      const netMatch = urlPath.match(/^\/network\/([^/]+)$/);
      if (netMatch) {
        const netId = netMatch[1];

        if (req.method === 'GET') {
          const found = this.networks.get(netId);
          if (!found) {
            this.sendJson(res, 404, { error: 'Not Found' });
            return;
          }
          this.sendJson(res, 200, found);
          return;
        }

        if (req.method === 'POST') {
          if (!/^[0-9a-fA-F]{16}$/.test(netId)) {
            this.sendJson(res, 400, { error: 'Invalid 16-hex network ID' });
            return;
          }
          let bodyJson: Record<string, any> = {};
          try {
            if (bodyStr.trim()) bodyJson = JSON.parse(bodyStr);
          } catch {
            // Ignore invalid JSON body
          }

          const existing = this.networks.get(netId);
          const assignedIp =
            existing?.assignedAddresses[0] ?? `10.147.20.${this.ipCounter++}/24`;

          const netObj: MockZeroTierNetwork = {
            id: netId.toLowerCase(),
            name: existing?.name || `CraftSphere-${netId.slice(0, 6)}`,
            status: this.mode === 'requesting_config' ? 'REQUESTING_CONFIGURATION' : 'OK',
            type: 'PRIVATE',
            mac: existing?.mac || 'fe:12:34:56:78:9a',
            assignedAddresses: this.mode === 'requesting_config' ? [] : [assignedIp],
            bridge: false,
            portDeviceName: 'zt0',
            allowManaged: bodyJson.allowManaged ?? true,
            allowGlobal: bodyJson.allowGlobal ?? false,
            allowDefault: bodyJson.allowDefault ?? false,
          };

          this.networks.set(netId.toLowerCase(), netObj);
          this.sendJson(res, 200, netObj);
          return;
        }

        if (req.method === 'DELETE') {
          const deleted = this.networks.delete(netId.toLowerCase()) || this.networks.delete(netId);
          if (!deleted) {
            this.sendJson(res, 404, { error: 'Not Found' });
            return;
          }
          this.sendJson(res, 200, {});
          return;
        }
      }

      this.sendJson(res, 404, { error: 'ZeroTier endpoint not found' });
    });
  }
}

export async function startMockZeroTierApi(
  options: MockZeroTierOptions = {}
): Promise<MockZeroTierServer> {
  return MockZeroTierServer.start(options);
}

export const createMockZeroTierServer = startMockZeroTierApi;

// ============================================================================
// 2. MockUpnpResponder
// ============================================================================

export type UpnpMockMode = 'valid' | 'cgnat' | 'timeout' | 'soap_error';

export interface MockUpnpOptions {
  mode?: UpnpMockMode;
  timeoutTarget?: 'ssdp' | 'soap' | 'both';
  externalIp?: string;
  ssdpPort?: number;
  ssdpHost?: string;
  httpPort?: number;
  delayMs?: number;
}

export interface UpnpMapping {
  externalPort: number;
  protocol: string;
  internalPort: number;
  internalClient: string;
  description: string;
  leaseDuration: number;
}

export interface UpnpSoapCall {
  action: string;
  body: string;
  timestamp: number;
}

export class MockUpnpResponder {
  public readonly ssdpAddress: string;
  public readonly ssdpPort: number;
  public readonly httpPort: number;
  public readonly locationUrl: string;
  public readonly controlUrl: string;

  private readonly udpSocket: dgram.Socket;
  private readonly httpServer: http.Server;
  private readonly activeSockets = new Set<Socket>();
  private readonly activeTimers = new Set<NodeJS.Timeout>();
  private readonly mappings = new Map<string, UpnpMapping>();
  private readonly soapCalls: UpnpSoapCall[] = [];

  private mode: UpnpMockMode;
  private timeoutTarget: 'ssdp' | 'soap' | 'both';
  private customExternalIp?: string;
  private delayMs?: number;
  private closed = false;

  private constructor(params: {
    udpSocket: dgram.Socket;
    httpServer: http.Server;
    ssdpAddress: string;
    ssdpPort: number;
    httpPort: number;
    mode: UpnpMockMode;
    timeoutTarget: 'ssdp' | 'soap' | 'both';
    externalIp?: string;
    delayMs?: number;
  }) {
    this.udpSocket = params.udpSocket;
    this.httpServer = params.httpServer;
    this.ssdpAddress = params.ssdpAddress;
    this.ssdpPort = params.ssdpPort;
    this.httpPort = params.httpPort;
    this.locationUrl = `http://127.0.0.1:${params.httpPort}/rootDesc.xml`;
    this.controlUrl = `http://127.0.0.1:${params.httpPort}/ctl/IPConn`;
    this.mode = params.mode;
    this.timeoutTarget = params.timeoutTarget;
    this.customExternalIp = params.externalIp;
    this.delayMs = params.delayMs;
  }

  public static async start(
    modeOrOptions: UpnpMockMode | MockUpnpOptions = {}
  ): Promise<MockUpnpResponder> {
    const options: MockUpnpOptions =
      typeof modeOrOptions === 'string' ? { mode: modeOrOptions } : modeOrOptions;

    const ssdpHost = options.ssdpHost ?? '127.0.0.1';
    const ssdpPort = options.ssdpPort ?? 0;
    const httpPort = options.httpPort ?? 0;
    const mode = options.mode ?? 'valid';
    const timeoutTarget = options.timeoutTarget ?? 'both';

    let instance!: MockUpnpResponder;

    const httpServer = http.createServer((req, res) => {
      instance.handleHttp(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(httpPort, '127.0.0.1', () => {
        httpServer.removeListener('error', reject);
        resolve();
      });
    });

    const httpAddr = httpServer.address() as AddressInfo;

    const udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    await new Promise<void>((resolve, reject) => {
      udpSocket.once('error', reject);
      udpSocket.bind(ssdpPort, ssdpHost, () => {
        udpSocket.removeListener('error', reject);
        resolve();
      });
    });

    const udpAddr = udpSocket.address();

    instance = new MockUpnpResponder({
      udpSocket,
      httpServer,
      ssdpAddress: udpAddr.address,
      ssdpPort: udpAddr.port,
      httpPort: httpAddr.port,
      mode,
      timeoutTarget,
      externalIp: options.externalIp,
      delayMs: options.delayMs,
    });

    udpSocket.on('message', (msg, rinfo) => {
      instance.handleSsdpMessage(msg, rinfo);
    });

    httpServer.on('connection', (socket) => {
      instance.activeSockets.add(socket);
      socket.once('close', () => instance.activeSockets.delete(socket));
    });

    return instance;
  }

  public setMode(
    mode: UpnpMockMode,
    opts?: { timeoutTarget?: 'ssdp' | 'soap' | 'both'; externalIp?: string; delayMs?: number }
  ): void {
    this.mode = mode;
    if (opts?.timeoutTarget !== undefined) this.timeoutTarget = opts.timeoutTarget;
    if (opts?.externalIp !== undefined) this.customExternalIp = opts.externalIp;
    if (opts?.delayMs !== undefined) this.delayMs = opts.delayMs;
  }

  public getMappings(): UpnpMapping[] {
    return Array.from(this.mappings.values());
  }

  public getSoapCalls(): UpnpSoapCall[] {
    return [...this.soapCalls];
  }

  public getEnvOverrides(): Record<string, string> {
    return {
      CRAFTSPHERE_UPNP_SSDP_HOST: this.ssdpAddress,
      CRAFTSPHERE_UPNP_SSDP_PORT: String(this.ssdpPort),
      CRAFTSPHERE_UPNP_LOCATION_URL: this.locationUrl,
      CRAFTSPHERE_UPNP_CONTROL_URL: this.controlUrl,
    };
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    for (const t of this.activeTimers) {
      clearTimeout(t);
    }
    this.activeTimers.clear();

    for (const s of this.activeSockets) {
      try {
        s.destroy();
      } catch {
        // Ignore
      }
    }
    this.activeSockets.clear();

    await new Promise<void>((resolve) => {
      try {
        this.udpSocket.close(() => resolve());
      } catch {
        resolve();
      }
    });

    this.httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      this.httpServer.close(() => resolve());
    });
  }

  private getEffectiveExternalIp(): string {
    if (this.customExternalIp) return this.customExternalIp;
    if (this.mode === 'cgnat') return '100.64.12.34';
    return '203.0.113.42';
  }

  private handleSsdpMessage(msg: Buffer, rinfo: dgram.RemoteInfo): void {
    if (this.closed) return;
    const text = msg.toString('utf8');
    if (!text.startsWith('M-SEARCH') || !/MAN:\s*"?ssdp:discover"?/i.test(text)) {
      return;
    }

    if (this.mode === 'timeout' && this.timeoutTarget !== 'soap') {
      return;
    }

    const stMatch = text.match(/^ST:\s*(.+)$/im);
    const st = stMatch ? stMatch[1].trim() : 'upnp:rootdevice';
    const supportedSts = new Set([
      'ssdp:all',
      'upnp:rootdevice',
      'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
      'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
      'urn:schemas-upnp-org:service:WANIPConnection:1',
      'urn:schemas-upnp-org:service:WANIPConnection:2',
      'urn:schemas-upnp-org:service:WANPPPConnection:1',
    ]);
    if (!supportedSts.has(st)) {
      return;
    }

    const replySt =
      st === 'ssdp:all' ? 'urn:schemas-upnp-org:service:WANIPConnection:1' : st;
    const response = [
      'HTTP/1.1 200 OK',
      'CACHE-CONTROL: max-age=1800',
      'EXT:',
      `LOCATION: ${this.locationUrl}`,
      'SERVER: CraftSphere-Mock-IGD/1.0 UPnP/1.1',
      `ST: ${replySt}`,
      `USN: uuid:craftsphere-igd-1::${replySt}`,
      '',
      '',
    ].join('\r\n');

    const buf = Buffer.from(response, 'utf8');
    this.udpSocket.send(buf, 0, buf.length, rinfo.port, rinfo.address);
  }

  private extractXmlTag(xml: string, tagName: string): string {
    const regex = new RegExp(`<${tagName}>([\\s\\S]*?)<\\/${tagName}>`, 'i');
    const match = xml.match(regex);
    return match ? match[1].trim() : '';
  }

  private handleHttp(req: IncomingMessage, res: ServerResponse): void {
    const urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && urlPath === '/rootDesc.xml') {
      const xml = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<root xmlns="urn:schemas-upnp-org:device-1-0">',
        '  <specVersion><major>1</major><minor>0</minor></specVersion>',
        '  <device>',
        '    <deviceType>urn:schemas-upnp-org:device:InternetGatewayDevice:1</deviceType>',
        '    <friendlyName>CraftSphere Mock IGD Router</friendlyName>',
        '    <UDN>uuid:craftsphere-igd-1</UDN>',
        '    <deviceList>',
        '      <device>',
        '        <deviceType>urn:schemas-upnp-org:device:WANDevice:1</deviceType>',
        '        <friendlyName>WANDevice</friendlyName>',
        '        <UDN>uuid:craftsphere-wan-1</UDN>',
        '        <deviceList>',
        '          <device>',
        '            <deviceType>urn:schemas-upnp-org:device:WANConnectionDevice:1</deviceType>',
        '            <friendlyName>WANConnectionDevice</friendlyName>',
        '            <UDN>uuid:craftsphere-wanconn-1</UDN>',
        '            <serviceList>',
        '              <service>',
        '                <serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType>',
        '                <serviceId>urn:upnp-org:serviceId:WANIPConn1</serviceId>',
        '                <SCPDURL>/WANIPConn.xml</SCPDURL>',
        '                <controlURL>/ctl/IPConn</controlURL>',
        '                <eventSubURL>/evt/IPConn</eventSubURL>',
        '              </service>',
        '            </serviceList>',
        '          </device>',
        '        </deviceList>',
        '      </device>',
        '    </deviceList>',
        '  </device>',
        '</root>',
      ].join('\n');
      res.writeHead(200, {
        'Content-Type': 'text/xml; charset=utf-8',
        'Content-Length': Buffer.byteLength(xml),
      });
      res.end(xml);
      return;
    }

    if (req.method === 'GET' && urlPath === '/WANIPConn.xml') {
      const scpd = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<scpd xmlns="urn:schemas-upnp-org:service-1-0">',
        '  <specVersion><major>1</major><minor>0</minor></specVersion>',
        '  <actionList>',
        '    <action><name>GetExternalIPAddress</name></action>',
        '    <action><name>AddPortMapping</name></action>',
        '    <action><name>DeletePortMapping</name></action>',
        '  </actionList>',
        '</scpd>',
      ].join('\n');
      res.writeHead(200, {
        'Content-Type': 'text/xml; charset=utf-8',
        'Content-Length': Buffer.byteLength(scpd),
      });
      res.end(scpd);
      return;
    }

    if (req.method === 'POST' && urlPath === '/ctl/IPConn') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const soapActionHeader = req.headers['soapaction'];
        const rawSoapAction = Array.isArray(soapActionHeader)
          ? soapActionHeader[0]
          : soapActionHeader || '';
        const actionMatch = rawSoapAction.match(/#([^"'\s]+)/);
        const action = actionMatch ? actionMatch[1] : '';

        this.soapCalls.push({ action, body, timestamp: Date.now() });

        if (this.mode === 'timeout' && this.timeoutTarget !== 'ssdp') {
          if (this.delayMs) {
            const timer = setTimeout(() => {
              this.activeTimers.delete(timer);
              if (!res.writableEnded) {
                res.writeHead(504, { 'Content-Type': 'text/plain' });
                res.end('Gateway Timeout');
              }
            }, this.delayMs);
            timer.unref();
            this.activeTimers.add(timer);
          }
          return;
        }

        if (this.mode === 'soap_error') {
          const fault = [
            '<?xml version="1.0" encoding="utf-8"?>',
            '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">',
            '  <s:Body>',
            '    <s:Fault>',
            '      <faultcode>s:Client</faultcode>',
            '      <faultstring>UPnPError</faultstring>',
            '      <detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>501</errorCode><errorDescription>Action Failed</errorDescription></UPnPError></detail>',
            '    </s:Fault>',
            '  </s:Body>',
            '</s:Envelope>',
          ].join('\n');
          res.writeHead(500, {
            'Content-Type': 'text/xml; charset=utf-8',
            'Content-Length': Buffer.byteLength(fault),
          });
          res.end(fault);
          return;
        }

        if (/GetExternalIPAddress/i.test(action) || /GetExternalIPAddress/i.test(body)) {
          const ip = this.getEffectiveExternalIp();
          const resp = [
            '<?xml version="1.0" encoding="utf-8"?>',
            '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">',
            '  <s:Body>',
            '    <u:GetExternalIPAddressResponse xmlns:u="urn:schemas-upnp-org:service:WANIPConnection:1">',
            `      <NewExternalIPAddress>${ip}</NewExternalIPAddress>`,
            '    </u:GetExternalIPAddressResponse>',
            '  </s:Body>',
            '</s:Envelope>',
          ].join('\n');
          res.writeHead(200, {
            'Content-Type': 'text/xml; charset=utf-8',
            'Content-Length': Buffer.byteLength(resp),
          });
          res.end(resp);
          return;
        }

        if (/AddPortMapping/i.test(action) || /AddPortMapping/i.test(body)) {
          const externalPort = Number(this.extractXmlTag(body, 'NewExternalPort')) || 25565;
          const protocol = (this.extractXmlTag(body, 'NewProtocol') || 'TCP').toUpperCase();
          const internalPort = Number(this.extractXmlTag(body, 'NewInternalPort')) || externalPort;
          const internalClient = this.extractXmlTag(body, 'NewInternalClient') || '127.0.0.1';
          const description = this.extractXmlTag(body, 'NewPortMappingDescription') || 'CraftSphere';
          const leaseDuration = Number(this.extractXmlTag(body, 'NewLeaseDuration')) || 0;

          this.mappings.set(`${protocol}:${externalPort}`, {
            externalPort,
            protocol,
            internalPort,
            internalClient,
            description,
            leaseDuration,
          });

          const resp = [
            '<?xml version="1.0" encoding="utf-8"?>',
            '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">',
            '  <s:Body>',
            '    <u:AddPortMappingResponse xmlns:u="urn:schemas-upnp-org:service:WANIPConnection:1"/>',
            '  </s:Body>',
            '</s:Envelope>',
          ].join('\n');
          res.writeHead(200, {
            'Content-Type': 'text/xml; charset=utf-8',
            'Content-Length': Buffer.byteLength(resp),
          });
          res.end(resp);
          return;
        }

        if (/DeletePortMapping/i.test(action) || /DeletePortMapping/i.test(body)) {
          const externalPort = Number(this.extractXmlTag(body, 'NewExternalPort')) || 25565;
          const protocol = (this.extractXmlTag(body, 'NewProtocol') || 'TCP').toUpperCase();
          this.mappings.delete(`${protocol}:${externalPort}`);

          const resp = [
            '<?xml version="1.0" encoding="utf-8"?>',
            '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">',
            '  <s:Body>',
            '    <u:DeletePortMappingResponse xmlns:u="urn:schemas-upnp-org:service:WANIPConnection:1"/>',
            '  </s:Body>',
            '</s:Envelope>',
          ].join('\n');
          res.writeHead(200, {
            'Content-Type': 'text/xml; charset=utf-8',
            'Content-Length': Buffer.byteLength(resp),
          });
          res.end(resp);
          return;
        }

        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Unknown SOAPAction');
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }
}

export async function startMockUpnpRouter(
  modeOrOptions: UpnpMockMode | MockUpnpOptions = {}
): Promise<MockUpnpResponder> {
  return MockUpnpResponder.start(modeOrOptions);
}

export const createMockUpnpResponder = startMockUpnpRouter;

// ============================================================================
// 3. MockPlayitCli
// ============================================================================

export type PlayitMockMode = 'claiming' | 'online' | 'ansi' | 'error' | 'missing';

export interface MockPlayitOptions {
  tempDir?: string;
  mode?: PlayitMockMode;
  claimUrl?: string;
  tunnelAddress?: string;
  exitCode?: number;
  errorMessage?: string;
  stayAliveMs?: number;
}

export class MockPlayitCli {
  public readonly tempDir: string;
  public readonly scriptPath: string;
  public readonly cmdPath: string;
  public readonly configPath: string;
  public mode: PlayitMockMode;

  private readonly ownsTempDir: boolean;
  private readonly spawnedChildren = new Set<ChildProcess>();
  private claimUrl: string;
  private tunnelAddress: string;
  private exitCode: number;
  private errorMessage: string;
  private stayAliveMs: number;
  private cleaned = false;

  constructor(options: MockPlayitOptions = {}) {
    this.ownsTempDir = !options.tempDir;
    this.tempDir = options.tempDir
      ? path.resolve(options.tempDir)
      : fs.mkdtempSync(path.join(os.tmpdir(), 'cs-playit-'));
    fs.mkdirSync(this.tempDir, { recursive: true });

    this.scriptPath = path.join(this.tempDir, 'playit.mjs');
    this.cmdPath = path.join(this.tempDir, 'playit.cmd');
    this.configPath = path.join(this.tempDir, 'config.json');

    this.mode = options.mode ?? 'online';
    this.claimUrl = options.claimUrl ?? 'https://playit.gg/claim/a1b2c3d4e5f6';
    this.tunnelAddress = options.tunnelAddress ?? 'craft-e2e.gl.joinmc.link:25565';
    this.exitCode = options.exitCode ?? 1;
    this.errorMessage = options.errorMessage ?? 'playit mock error: tunnel failed';
    this.stayAliveMs = options.stayAliveMs ?? 60_000;

    this.writeScriptFile();
    this.syncFiles();
  }

  public get envOverrides(): Record<string, string> {
    const basePath = process.env.PATH || '';
    if (this.mode === 'missing') {
      return {
        CRAFTSPHERE_PLAYIT_PATH: path.join(this.tempDir, 'missing-playit.exe'),
      };
    }
    return {
      CRAFTSPHERE_PLAYIT_PATH: this.cmdPath,
      PATH: `${this.tempDir}${path.delimiter}${basePath}`,
    };
  }

  public setMode(
    mode: PlayitMockMode,
    overrides: Partial<Omit<MockPlayitOptions, 'tempDir' | 'mode'>> = {}
  ): void {
    this.mode = mode;
    if (overrides.claimUrl !== undefined) this.claimUrl = overrides.claimUrl;
    if (overrides.tunnelAddress !== undefined) this.tunnelAddress = overrides.tunnelAddress;
    if (overrides.exitCode !== undefined) this.exitCode = overrides.exitCode;
    if (overrides.errorMessage !== undefined) this.errorMessage = overrides.errorMessage;
    if (overrides.stayAliveMs !== undefined) this.stayAliveMs = overrides.stayAliveMs;
    this.syncFiles();
  }

  public spawnMock(args: string[] = ['--stdout']): ChildProcess {
    if (this.mode === 'missing' || !fs.existsSync(this.cmdPath)) {
      throw new Error(`Mock playit binary is missing at ${this.cmdPath}`);
    }
    const child = spawn(this.cmdPath, args, {
      cwd: this.tempDir,
      env: { ...process.env, ...this.envOverrides },
      shell: process.platform === 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.spawnedChildren.add(child);
    child.once('exit', () => {
      this.spawnedChildren.delete(child);
    });
    return child;
  }

  public async close(): Promise<void> {
    return this.cleanup();
  }

  public async cleanup(): Promise<void> {
    if (this.cleaned) return;
    this.cleaned = true;

    for (const child of Array.from(this.spawnedChildren)) {
      await this.killChild(child);
    }
    this.spawnedChildren.clear();

    if (this.ownsTempDir) {
      if (fs.existsSync(this.tempDir)) {
        try {
          fs.rmSync(this.tempDir, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 150,
          });
        } catch {
          // Best-effort cleanup
        }
      }
    } else {
      for (const f of [this.cmdPath, this.scriptPath, this.configPath]) {
        try {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch {
          // Ignore
        }
      }
    }
  }

  private async killChild(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const pid = child.pid;
    const waitExit = new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 2500);
      t.unref();
      child.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });

    if (process.platform === 'win32' && pid) {
      try {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
    } else {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }

    await waitExit;
  }

  private writeScriptFile(): void {
    const script = [
      "import fs from 'node:fs';",
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      'const __dirname = path.dirname(fileURLToPath(import.meta.url));',
      "const cfgPath = path.join(__dirname, 'config.json');",
      "const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));",
      'const mode = process.env.MOCK_PLAYIT_MODE || cfg.mode;',
      "const keepAlive = () => {",
      '  const interval = setInterval(() => {}, 500);',
      '  const maxTimer = setTimeout(() => { clearInterval(interval); process.exit(0); }, cfg.stayAliveMs || 60000);',
      '  if (maxTimer.unref) maxTimer.unref();',
      "  process.on('SIGTERM', () => { clearInterval(interval); process.exit(0); });",
      "  process.on('SIGINT', () => { clearInterval(interval); process.exit(0); });",
      '};',
      "if (mode === 'claiming') {",
      '  process.stdout.write(`Visit ${cfg.claimUrl}\\n`);',
      '  keepAlive();',
      "} else if (mode === 'online') {",
      '  process.stdout.write(`tunnel running, address: ${cfg.tunnelAddress}\\n`);',
      '  keepAlive();',
      "} else if (mode === 'ansi') {",
      '  process.stdout.write(`\\x1b[2K\\r\\x1b[36mClaim URL:\\x1b[0m \\x1b[1;32m${cfg.claimUrl}\\x1b[0m\\n\\x1b[33mForwarding:\\x1b[0m \\x1b[4m${cfg.tunnelAddress}\\x1b[0m\\n`);',
      '  keepAlive();',
      "} else if (mode === 'error') {",
      '  process.stderr.write(`${cfg.errorMessage}\\n`);',
      '  process.exit(cfg.exitCode ?? 1);',
      '} else {',
      '  process.exit(127);',
      '}',
      '',
    ].join('\n');
    fs.writeFileSync(this.scriptPath, script, 'utf8');
  }

  private syncFiles(): void {
    const cfg = {
      mode: this.mode,
      claimUrl: this.claimUrl,
      tunnelAddress: this.tunnelAddress,
      exitCode: this.exitCode,
      errorMessage: this.errorMessage,
      stayAliveMs: this.stayAliveMs,
    };
    fs.writeFileSync(this.configPath, JSON.stringify(cfg, null, 2), 'utf8');

    if (this.mode === 'missing') {
      if (fs.existsSync(this.cmdPath)) {
        fs.unlinkSync(this.cmdPath);
      }
      return;
    }

    const cmdContent = `@echo off\r\n"${process.execPath}" "%~dp0playit.mjs" %*\r\n`;
    fs.writeFileSync(this.cmdPath, cmdContent, 'utf8');
  }
}

export function createMockPlayitBinary(
  tempDirOrOptions?: string | MockPlayitOptions,
  mode?: PlayitMockMode
): MockPlayitCli {
  if (typeof tempDirOrOptions === 'string') {
    return new MockPlayitCli({
      tempDir: tempDirOrOptions,
      mode: mode ?? 'online',
    });
  }
  const opts: MockPlayitOptions = tempDirOrOptions ? { ...tempDirOrOptions } : {};
  if (mode && !opts.mode) {
    opts.mode = mode;
  }
  return new MockPlayitCli(opts);
}

export const createMockPlayitCli = createMockPlayitBinary;
