import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { type Socket } from 'node:net';
import { type AddressInfo } from 'node:net';
import { ServerFixtureBuilder } from './server-fixture-builder.js';
import { JarValidator } from './jar-validator.js';

export interface RecordedRequest {
  method: string;
  url: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string | string[] | undefined>;
  timestamp: number;
}

export interface MockHttpServerHashes {
  validModSha1: string;
  validModSha256: string;
  validModSha512: string;
  validPluginSha1: string;
  validPluginSha256: string;
  validPluginSha512: string;
  hangarPaperSha256: string;
  spigetPluginSha1: string;
  curseforgeModSha1: string;
  mismatchJarSha1: string;
}

export interface MockHttpFaultMode {
  curseforgeRequiredKey?: string;
  forceStatus?: Record<string, number>;
}

export class MockHttpServer {
  public readonly baseUrl: string;
  public readonly port: number;
  public readonly requests: RecordedRequest[] = [];
  public readonly hashes: MockHttpServerHashes;

  private readonly server: http.Server;
  private readonly activeTimers = new Set<NodeJS.Timeout>();
  private readonly activeSockets = new Set<Socket>();
  private readonly fixtures: {
    validModJar: Buffer;
    validPluginJar: Buffer;
    hangarPaperJar: Buffer;
    hangarVelocityJar: Buffer;
    spigetJar: Buffer;
    curseforgeJar: Buffer;
    coreJar: Buffer;
    mismatchJar: Buffer;
    htmlSpoofBuf: Buffer;
  };
  private faultMode: MockHttpFaultMode = {
    curseforgeRequiredKey: '',
    forceStatus: {},
  };
  private closed = false;

  private constructor(
    server: http.Server,
    port: number,
    fixtures: MockHttpServer['fixtures'],
    hashes: MockHttpServerHashes
  ) {
    this.server = server;
    this.port = port;
    this.baseUrl = `http://127.0.0.1:${port}`;
    this.fixtures = fixtures;
    this.hashes = hashes;
  }

  public static async start(): Promise<MockHttpServer> {
    const validModJar = ServerFixtureBuilder.createZipBuffer({
      'fabric.mod.json': JSON.stringify({ id: 'lithium', version: '0.12.1', name: 'Lithium' }),
      'assets/payload.bin': 'L'.repeat(2400),
    });
    const validPluginJar = ServerFixtureBuilder.createZipBuffer({
      'plugin.yml': 'name: LuckPerms\nversion: 5.4.145\nmain: me.lucko.luckperms.LP\n',
      'assets/payload.bin': 'P'.repeat(2400),
    });
    const hangarPaperJar = ServerFixtureBuilder.createZipBuffer({
      'plugin.yml': 'name: Chunky\nversion: 1.4.28\nmain: org.popcraft.chunky.ChunkyBukkit\n',
      'assets/payload.bin': 'H'.repeat(2400),
    });
    const hangarVelocityJar = ServerFixtureBuilder.createZipBuffer({
      'velocity-plugin.json': JSON.stringify({ id: 'chunky', name: 'Chunky', version: '1.4.28' }),
      'assets/payload.bin': 'V'.repeat(2400),
    });
    const spigetJar = ServerFixtureBuilder.createZipBuffer({
      'plugin.yml': 'name: ViaVersion\nversion: 4.9.2\nmain: com.viaversion.ViaVersionPlugin\n',
      'assets/payload.bin': 'S'.repeat(2400),
    });
    const curseforgeJar = ServerFixtureBuilder.createZipBuffer({
      'META-INF/mods.toml': 'modId="jei"\nversion="15.2.0"\n',
      'assets/payload.bin': 'C'.repeat(2400),
    });
    const coreJar = ServerFixtureBuilder.createZipBuffer({
      'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\nMain-Class: io.papermc.paperclip.Main\n',
      'assets/core.bin': 'K'.repeat(2400),
    });
    const mismatchJar = ServerFixtureBuilder.createZipBuffer({
      'fabric.mod.json': JSON.stringify({ id: 'bad-hash-mod', version: '1.0.0' }),
      'assets/payload.bin': 'M'.repeat(2400),
    });
    const htmlSpoofBuf = Buffer.from(
      `<!DOCTYPE html>\n<html>\n<head><title>Attention Required! | Cloudflare</title></head>\n<body><h1>Please complete the security check to access</h1><p>${'padding '.repeat(260)}</p></body>\n</html>`,
      'utf8'
    );

    const hashes: MockHttpServerHashes = {
      validModSha1: JarValidator.getFileHash(validModJar, 'sha1'),
      validModSha256: JarValidator.getFileHash(validModJar, 'sha256'),
      validModSha512: JarValidator.getFileHash(validModJar, 'sha512'),
      validPluginSha1: JarValidator.getFileHash(validPluginJar, 'sha1'),
      validPluginSha256: JarValidator.getFileHash(validPluginJar, 'sha256'),
      validPluginSha512: JarValidator.getFileHash(validPluginJar, 'sha512'),
      hangarPaperSha256: JarValidator.getFileHash(hangarPaperJar, 'sha256'),
      spigetPluginSha1: JarValidator.getFileHash(spigetJar, 'sha1'),
      curseforgeModSha1: JarValidator.getFileHash(curseforgeJar, 'sha1'),
      mismatchJarSha1: JarValidator.getFileHash(mismatchJar, 'sha1'),
    };

    let instance!: MockHttpServer;
    const server = http.createServer((req, res) => {
      instance.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const addr = server.address() as AddressInfo;
    instance = new MockHttpServer(
      server,
      addr.port,
      {
        validModJar,
        validPluginJar,
        hangarPaperJar,
        hangarVelocityJar,
        spigetJar,
        curseforgeJar,
        coreJar,
        mismatchJar,
        htmlSpoofBuf,
      },
      hashes
    );

    server.on('connection', (socket) => {
      instance.activeSockets.add(socket);
      socket.once('close', () => instance.activeSockets.delete(socket));
    });

    return instance;
  }

  public getRecordedRequests(): RecordedRequest[] {
    return [...this.requests];
  }

  public clearRecordedRequests(): void {
    this.requests.length = 0;
  }

  public setFaultMode(mode: Partial<MockHttpFaultMode>): void {
    this.faultMode = { ...this.faultMode, ...mode };
  }

  public getEnvOverrides(): Record<string, string> {
    return {
      MODRINTH_API_URL: `${this.baseUrl}/v2`,
      CRAFTSPHERE_MODRINTH_API_URL: `${this.baseUrl}/v2`,
      CURSEFORGE_API_URL: `${this.baseUrl}/v1`,
      CRAFTSPHERE_CURSEFORGE_API_URL: `${this.baseUrl}/v1`,
      HANGAR_API_URL: `${this.baseUrl}/api/v1`,
      CRAFTSPHERE_HANGAR_API_URL: `${this.baseUrl}/api/v1`,
      SPIGET_API_URL: `${this.baseUrl}/v2`,
      CRAFTSPHERE_SPIGET_API_URL: `${this.baseUrl}/v2`,
      PAPERMC_API_URL: `${this.baseUrl}/v3`,
      CRAFTSPHERE_PAPER_API_URL: `${this.baseUrl}/v3`,
      PURPUR_API_URL: `${this.baseUrl}/v2/purpur`,
      CRAFTSPHERE_PURPUR_API_URL: `${this.baseUrl}/v2/purpur`,
      FABRIC_META_URL: `${this.baseUrl}/v2`,
      CRAFTSPHERE_FABRIC_API_URL: `${this.baseUrl}/v2`,
      VANILLA_MANIFEST_URL: `${this.baseUrl}/mc/game/version_manifest_v2.json`,
      CRAFTSPHERE_VANILLA_MANIFEST_URL: `${this.baseUrl}/mc/game/version_manifest_v2.json`,
      FORGE_PROMO_URL: `${this.baseUrl}/net/minecraftforge/forge/promotions_slim.json`,
      CRAFTSPHERE_FORGE_PROMO_URL: `${this.baseUrl}/net/minecraftforge/forge/promotions_slim.json`,
      NEOFORGE_METADATA_URL: `${this.baseUrl}/releases/net/neoforged/neoforge/maven-metadata.xml`,
      CRAFTSPHERE_NEOFORGE_METADATA_URL: `${this.baseUrl}/releases/net/neoforged/neoforge/maven-metadata.xml`,
      CRAFTSPHERE_ALLOW_LOCAL_DOWNLOADS: '1',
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

    this.server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }

  private normalizePath(rawPath: string): string {
    if (rawPath.startsWith('/modrinth/')) {
      const rest = rawPath.slice('/modrinth'.length);
      return rest.startsWith('/v2/') ? rest : `/v2${rest}`;
    }
    if (rawPath.startsWith('/curseforge/')) {
      const rest = rawPath.slice('/curseforge'.length);
      return rest.startsWith('/v1/') ? rest : `/v1${rest}`;
    }
    if (rawPath.startsWith('/hangar/')) {
      const rest = rawPath.slice('/hangar'.length);
      return rest.startsWith('/api/v1/') ? rest : `/api/v1${rest}`;
    }
    if (rawPath.startsWith('/spiget/')) {
      const rest = rawPath.slice('/spiget'.length);
      return rest.startsWith('/v2/') ? rest : `/v2${rest}`;
    }
    if (rawPath.startsWith('/paper/')) {
      const rest = rawPath.slice('/paper'.length);
      if (rest.startsWith('/v3/')) return rest;
      if (rest.startsWith('/projects/')) return `/v3${rest}`;
      return `/v3/projects/paper${rest === '/' ? '' : rest}`;
    }
    if (rawPath === '/paper') {
      return '/v3/projects/paper';
    }
    if (rawPath.startsWith('/folia/')) {
      const rest = rawPath.slice('/folia'.length);
      if (rest.startsWith('/v3/')) return rest;
      if (rest.startsWith('/projects/')) return `/v3${rest}`;
      return `/v3/projects/folia${rest === '/' ? '' : rest}`;
    }
    if (rawPath === '/folia') {
      return '/v3/projects/folia';
    }
    if (rawPath.startsWith('/purpur/')) {
      const rest = rawPath.slice('/purpur'.length);
      return rest.startsWith('/v2/') ? rest : `/v2/purpur${rest}`;
    }
    if (rawPath === '/purpur') {
      return '/v2/purpur';
    }
    if (rawPath.startsWith('/fabric/')) {
      const rest = rawPath.slice('/fabric'.length);
      if (rest.startsWith('/v2/')) return rest;
      if (rest.startsWith('/versions/')) return `/v2${rest}`;
      return `/v2/versions${rest}`;
    }
    if (rawPath.startsWith('/forge/')) {
      const rest = rawPath.slice('/forge'.length);
      return `/net/minecraftforge/forge${rest}`;
    }
    if (rawPath.startsWith('/neoforge/')) {
      const rest = rawPath.slice('/neoforge'.length);
      return `/releases/net/neoforged/neoforge${rest}`;
    }
    if (rawPath.startsWith('/vanilla/')) {
      const rest = rawPath.slice('/vanilla'.length);
      if (rest === '/manifest' || rest === '/version_manifest_v2.json') {
        return '/mc/game/version_manifest_v2.json';
      }
      return `/mc/game${rest}`;
    }
    if (rawPath.startsWith('/files/')) {
      return `/cdn/${rawPath.slice('/files/'.length)}`;
    }
    if (rawPath.startsWith('/error/')) {
      return `/cdn${rawPath}`;
    }
    if (rawPath.startsWith('/redirect/')) {
      const target = rawPath.slice('/redirect/'.length);
      if (target === 'chain') return '/cdn/redirect-chain';
      if (target === 'valid-plugin' || target === 'jar') return '/cdn/redirect-to-jar';
      return `/cdn/redirect/${target}`;
    }
    return rawPath;
  }

  private sendJson(res: ServerResponse, status: number, payload: any): void {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
  }

  private sendJar(res: ServerResponse, filename: string, buf: Buffer): void {
    res.writeHead(200, {
      'Content-Type': 'application/java-archive',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buf.length,
    });
    res.end(buf);
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const parsed = new URL(req.url || '/', this.baseUrl);
    const query: Record<string, string> = {};
    parsed.searchParams.forEach((v, k) => {
      query[k] = v;
    });

    this.requests.push({
      method: req.method || 'GET',
      url: req.url || '/',
      path: parsed.pathname,
      query,
      headers: req.headers,
      timestamp: Date.now(),
    });

    const p = this.normalizePath(parsed.pathname);

    if (this.faultMode.forceStatus && this.faultMode.forceStatus[p] !== undefined) {
      const code = this.faultMode.forceStatus[p];
      this.sendJson(res, code, { error: `Forced HTTP ${code}` });
      return;
    }

    // --- CDN & Fault Injection ---
    if (p.startsWith('/cdn/')) {
      return this.handleCdn(p, query, req, res);
    }

    // --- CurseForge (/v1/*) ---
    if (p.startsWith('/v1/')) {
      return this.handleCurseForge(p, query, req, res);
    }

    // --- Hangar (/api/v1/*) ---
    if (p.startsWith('/api/v1/')) {
      return this.handleHangar(p, query, res);
    }

    // --- Spiget (/v2/search/resources/*, /v2/resources*) ---
    if (p.startsWith('/v2/search/resources') || p.startsWith('/v2/resources')) {
      return this.handleSpiget(p, query, res);
    }

    // --- Fabric Meta (/v2/versions/*) ---
    if (p.startsWith('/v2/versions')) {
      return this.handleFabric(p, res);
    }

    // --- Purpur (/v2/purpur*) ---
    if (p.startsWith('/v2/purpur')) {
      return this.handlePurpur(p, res);
    }

    // --- Modrinth (/v2/*) ---
    if (p.startsWith('/v2/')) {
      return this.handleModrinth(p, query, res);
    }

    // --- PaperMC & Folia (/v3/projects/*) ---
    if (p.startsWith('/v3/projects/')) {
      return this.handlePaperOrFolia(p, res);
    }

    // --- Vanilla (/mc/game/*) ---
    if (p.startsWith('/mc/game/')) {
      return this.handleVanilla(p, res);
    }

    // --- Forge (/net/minecraftforge/forge/*) ---
    if (p.startsWith('/net/minecraftforge/forge/')) {
      return this.handleForge(p, res);
    }

    // --- NeoForge (/releases/net/neoforged/neoforge/*) ---
    if (p.startsWith('/releases/net/neoforged/neoforge/')) {
      return this.handleNeoForge(p, res);
    }

    this.sendJson(res, 404, { error: 'MockHttpServer: Not Found', path: parsed.pathname });
  }

  private handleCdn(
    p: string,
    query: Record<string, string>,
    req: IncomingMessage,
    res: ServerResponse
  ): void {
    if (p === '/cdn/redirect-chain') {
      res.writeHead(302, { Location: `${this.baseUrl}/cdn/redirect-to-jar` });
      res.end();
      return;
    }
    if (p === '/cdn/redirect-to-jar') {
      res.writeHead(302, { Location: `${this.baseUrl}/cdn/valid-plugin.jar` });
      res.end();
      return;
    }
    if (p.startsWith('/cdn/redirect/')) {
      const target = p.slice('/cdn/redirect/'.length);
      res.writeHead(302, { Location: `${this.baseUrl}/cdn/${target}` });
      res.end();
      return;
    }
    if (p.startsWith('/cdn/error/')) {
      const code = Number(p.split('/').pop()) || 500;
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Simulated HTTP ${code}` }));
      return;
    }
    if (p === '/cdn/tiny.jar') {
      const tiny = Buffer.from('tiny', 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/java-archive',
        'Content-Length': tiny.length,
      });
      res.end(tiny);
      return;
    }
    if (p === '/cdn/zero.jar') {
      res.writeHead(200, {
        'Content-Type': 'application/java-archive',
        'Content-Length': 0,
      });
      res.end();
      return;
    }
    if (p === '/cdn/html-spoof.jar') {
      const contentType =
        query.rawOctet === '1' ? 'application/octet-stream' : 'text/html; charset=utf-8';
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': this.fixtures.htmlSpoofBuf.length,
      });
      res.end(this.fixtures.htmlSpoofBuf);
      return;
    }
    if (p === '/cdn/hash-mismatch.jar') {
      this.sendJar(res, 'hash-mismatch.jar', this.fixtures.mismatchJar);
      return;
    }
    if (p === '/cdn/slow') {
      const delayMs = Math.max(50, Math.min(Number(query.delayMs) || 3000, 60_000));
      const timer = setTimeout(() => {
        this.activeTimers.delete(timer);
        if (!res.writableEnded) {
          this.sendJar(res, 'slow.jar', this.fixtures.validModJar);
        }
      }, delayMs);
      timer.unref();
      this.activeTimers.add(timer);
      req.once('close', () => {
        clearTimeout(timer);
        this.activeTimers.delete(timer);
      });
      return;
    }
    if (p === '/cdn/abrupt-close') {
      res.writeHead(200, {
        'Content-Type': 'application/java-archive',
        'Content-Length': 10240,
      });
      res.write(this.fixtures.validModJar.subarray(0, 64));
      const timer = setTimeout(() => {
        this.activeTimers.delete(timer);
        req.socket.destroy();
      }, 25);
      timer.unref();
      this.activeTimers.add(timer);
      return;
    }
    if (p.startsWith('/cdn/hangar/')) {
      const name = p.split('/').pop() || 'Chunky.jar';
      const buf = name.includes('VELOCITY')
        ? this.fixtures.hangarVelocityJar
        : this.fixtures.hangarPaperJar;
      this.sendJar(res, name, buf);
      return;
    }
    if (p.startsWith('/cdn/spiget/')) {
      this.sendJar(res, p.split('/').pop() || 'ViaVersion.jar', this.fixtures.spigetJar);
      return;
    }
    if (p.startsWith('/cdn/curseforge/')) {
      this.sendJar(res, p.split('/').pop() || 'jei.jar', this.fixtures.curseforgeJar);
      return;
    }
    if (p.startsWith('/cdn/cores/')) {
      this.sendJar(res, p.split('/').pop() || 'server.jar', this.fixtures.coreJar);
      return;
    }
    if (p === '/cdn/valid-plugin.jar' || p.includes('LuckPerms')) {
      this.sendJar(res, p.split('/').pop() || 'valid-plugin.jar', this.fixtures.validPluginJar);
      return;
    }
    // Default valid mod jar (/cdn/valid-mod.jar, /cdn/modrinth/*.jar, etc.)
    this.sendJar(res, p.split('/').pop() || 'valid-mod.jar', this.fixtures.validModJar);
  }

  private handleModrinth(p: string, query: Record<string, string>, res: ServerResponse): void {
    const modrinthCatalog = [
      {
        project_id: 'gvQqBUqZ',
        slug: 'lithium',
        title: 'Lithium',
        description: 'No-compromises game logic optimization mod for Fabric and NeoForge',
        categories: ['optimization', 'fabric', 'neoforge'],
        project_type: 'mod',
        downloads: 18500000,
        follows: 12000,
        author: 'jellysquid3',
        client_side: 'optional',
        server_side: 'required',
        versions: ['1.20.4', '1.21', '1.21.1'],
        icon_url: `${this.baseUrl}/cdn/lithium.png`,
      },
      {
        project_id: 'P7dR8mSH',
        slug: 'fabric-api',
        title: 'Fabric API',
        description: 'Lightweight and modular API providing common hooks for Fabric mods',
        categories: ['library', 'fabric'],
        project_type: 'mod',
        downloads: 45000000,
        follows: 25000,
        author: 'modmuss50',
        client_side: 'required',
        server_side: 'required',
        versions: ['1.20.4', '1.21', '1.21.1'],
        icon_url: `${this.baseUrl}/cdn/fabric-api.png`,
      },
      {
        project_id: 'VebNZTKd',
        slug: 'luckperms',
        title: 'LuckPerms',
        description: 'A permissions plugin for Minecraft servers',
        categories: ['management', 'paper', 'spigot', 'purpur'],
        project_type: 'plugin',
        downloads: 12000000,
        follows: 8500,
        author: 'Luck',
        client_side: 'unsupported',
        server_side: 'required',
        versions: ['1.20.4', '1.21'],
        icon_url: `${this.baseUrl}/cdn/luckperms.png`,
      },
      {
        project_id: 'depParent1',
        slug: 'sodium-extra-mock',
        title: 'Dependency Parent Mod',
        description: 'Parent mod requiring Fabric API dependency',
        categories: ['optimization', 'fabric'],
        project_type: 'mod',
        downloads: 500000,
        follows: 1200,
        author: 'CraftSphereTest',
        client_side: 'optional',
        server_side: 'required',
        versions: ['1.20.4', '1.21'],
      },
    ];

    if (p === '/v2/search') {
      const q = (query.query || query.q || '').toLowerCase();
      const facetsRaw = query.facets || '';
      const limit = Math.max(1, Number(query.limit) || 20);
      const offset = Math.max(0, Number(query.offset) || 0);

      let filtered = modrinthCatalog.filter((item) => {
        if (q && !item.title.toLowerCase().includes(q) && !item.slug.toLowerCase().includes(q)) {
          return false;
        }
        if (facetsRaw.includes('project_type:mod') && item.project_type !== 'mod') return false;
        if (facetsRaw.includes('project_type:plugin') && item.project_type !== 'plugin') return false;
        if (facetsRaw.includes('categories:fabric') && !item.categories.includes('fabric')) return false;
        if (facetsRaw.includes('categories:paper') && !item.categories.includes('paper')) return false;
        return true;
      });

      const paged = filtered.slice(offset, offset + limit);
      this.sendJson(res, 200, {
        hits: paged,
        offset,
        limit,
        total_hits: filtered.length,
      });
      return;
    }

    const versionMatch = p.match(/^\/v2\/project\/([^/]+)\/version$/);
    if (versionMatch) {
      const id = decodeURIComponent(versionMatch[1]);
      if (id === 'bad-hash-mod') {
        this.sendJson(res, 200, [
          {
            id: 'ver-bad-hash',
            project_id: 'bad-hash-mod',
            version_number: '1.0.0',
            game_versions: ['1.20.4', '1.21'],
            loaders: ['fabric'],
            dependencies: [],
            files: [
              {
                primary: true,
                filename: 'bad-hash-mod.jar',
                url: `${this.baseUrl}/cdn/hash-mismatch.jar`,
                size: this.fixtures.mismatchJar.length,
                hashes: {
                  sha1: '0'.repeat(40),
                  sha512: '0'.repeat(128),
                },
              },
            ],
          },
        ]);
        return;
      }

      if (id === 'luckperms' || id === 'VebNZTKd') {
        this.sendJson(res, 200, [
          {
            id: 'ver-lp-54145',
            project_id: 'VebNZTKd',
            version_number: '5.4.145',
            game_versions: ['1.20.4', '1.21'],
            loaders: ['paper', 'spigot', 'purpur'],
            dependencies: [],
            files: [
              {
                primary: true,
                filename: 'LuckPerms-Bukkit-5.4.145.jar',
                url: `${this.baseUrl}/cdn/valid-plugin.jar`,
                size: this.fixtures.validPluginJar.length,
                hashes: {
                  sha1: this.hashes.validPluginSha1,
                  sha512: this.hashes.validPluginSha512,
                },
              },
            ],
          },
        ]);
        return;
      }

      if (id === 'fabric-api' || id === 'P7dR8mSH') {
        this.sendJson(res, 200, [
          {
            id: 'ver-fapi-096',
            project_id: 'P7dR8mSH',
            version_number: '0.96.11',
            game_versions: ['1.20.4', '1.21'],
            loaders: ['fabric'],
            dependencies: [],
            files: [
              {
                primary: true,
                filename: 'fabric-api-0.96.11.jar',
                url: `${this.baseUrl}/cdn/modrinth/fabric-api-0.96.11.jar`,
                size: this.fixtures.validModJar.length,
                hashes: {
                  sha1: this.hashes.validModSha1,
                  sha512: this.hashes.validModSha512,
                },
              },
            ],
          },
        ]);
        return;
      }

      if (id === 'depParent1' || id === 'sodium-extra-mock') {
        this.sendJson(res, 200, [
          {
            id: 'ver-dep-parent',
            project_id: 'depParent1',
            version_number: '1.0.0',
            game_versions: ['1.20.4', '1.21'],
            loaders: ['fabric'],
            dependencies: [{ project_id: 'P7dR8mSH', dependency_type: 'required' }],
            files: [
              {
                primary: true,
                filename: 'sodium-extra-mock-1.0.0.jar',
                url: `${this.baseUrl}/cdn/modrinth/sodium-extra-mock.jar`,
                size: this.fixtures.validModJar.length,
                hashes: {
                  sha1: this.hashes.validModSha1,
                  sha512: this.hashes.validModSha512,
                },
              },
            ],
          },
        ]);
        return;
      }

      if (id === 'lithium' || id === 'gvQqBUqZ') {
        this.sendJson(res, 200, [
          {
            id: 'ver-lithium-0121',
            project_id: 'gvQqBUqZ',
            version_number: 'mc1.20.4-0.12.1',
            game_versions: ['1.20.4', '1.21'],
            loaders: ['fabric'],
            dependencies: [],
            files: [
              {
                primary: true,
                filename: 'lithium-fabric-mc1.20.4-0.12.1.jar',
                url: `${this.baseUrl}/cdn/modrinth/lithium-fabric-mc1.20.4-0.12.1.jar`,
                size: this.fixtures.validModJar.length,
                hashes: {
                  sha1: this.hashes.validModSha1,
                  sha512: this.hashes.validModSha512,
                },
              },
            ],
          },
        ]);
        return;
      }

      this.sendJson(res, 404, { error: 'Project versions not found' });
      return;
    }

    const projectMatch = p.match(/^\/v2\/project\/([^/]+)$/);
    if (projectMatch) {
      const id = decodeURIComponent(projectMatch[1]);
      const found = modrinthCatalog.find((m) => m.project_id === id || m.slug === id);
      if (!found) {
        this.sendJson(res, 404, { error: 'Project not found' });
        return;
      }
      this.sendJson(res, 200, {
        id: found.project_id,
        slug: found.slug,
        title: found.title,
        description: found.description,
        project_type: found.project_type,
        downloads: found.downloads,
        followers: found.follows,
        categories: found.categories,
        game_versions: found.versions,
        loaders: found.project_type === 'plugin' ? ['paper', 'purpur'] : ['fabric', 'neoforge'],
      });
      return;
    }

    this.sendJson(res, 404, { error: 'Modrinth endpoint not found' });
  }

  private handleCurseForge(
    p: string,
    query: Record<string, string>,
    req: IncomingMessage,
    res: ServerResponse
  ): void {
    const apiKeyHeader = req.headers['x-api-key'];
    const apiKey = Array.isArray(apiKeyHeader) ? apiKeyHeader[0] : apiKeyHeader;
    const required = this.faultMode.curseforgeRequiredKey;
    if (!apiKey || !apiKey.trim() || apiKey === 'invalid' || (required && apiKey !== required)) {
      this.sendJson(res, 401, { error: 'Invalid or missing x-api-key' });
      return;
    }

    const mods = [
      {
        id: 238222,
        gameId: 432,
        name: 'Just Enough Items (JEI)',
        slug: 'jei',
        summary: 'View Items and Recipes on Forge and NeoForge',
        downloadCount: 310000000,
        thumbsUpCount: 15000,
        classId: 6,
        authors: [{ id: 1, name: 'mezz' }],
        categories: [{ id: 421, name: 'API and Library' }],
        links: { websiteUrl: 'https://www.curseforge.com/minecraft/mc-mods/jei' },
        latestFilesIndexes: [
          { gameVersion: '1.20.4', fileId: 5101234, filename: 'jei-1.20.4-forge-15.2.0.jar', modLoader: 1 },
          { gameVersion: '1.21', fileId: 5101235, filename: 'jei-1.21-neoforge-19.0.0.jar', modLoader: 6 },
        ],
      },
      {
        id: 306612,
        gameId: 432,
        name: 'Fabric API (CF)',
        slug: 'fabric-api',
        summary: 'Core API library for Fabric mods',
        downloadCount: 150000000,
        thumbsUpCount: 9000,
        classId: 6,
        authors: [{ id: 2, name: 'modmuss50' }],
        categories: [{ id: 421, name: 'API and Library' }],
        links: { websiteUrl: 'https://www.curseforge.com/minecraft/mc-mods/fabric-api' },
        latestFilesIndexes: [
          { gameVersion: '1.20.4', fileId: 5109999, filename: 'fabric-api-0.96.11.jar', modLoader: 4 },
        ],
      },
    ];

    if (p === '/v1/mods/search') {
      const searchFilter = (query.searchFilter || '').toLowerCase();
      const index = Math.max(0, Number(query.index) || 0);
      const pageSize = Math.max(1, Number(query.pageSize) || 20);
      let filtered = mods.filter((m) =>
        searchFilter ? m.name.toLowerCase().includes(searchFilter) || m.slug.includes(searchFilter) : true
      );
      if (query.gameVersion) {
        filtered = filtered.filter((m) =>
          m.latestFilesIndexes.some((f) => f.gameVersion === query.gameVersion)
        );
      }
      if (query.modLoaderType) {
        const ml = Number(query.modLoaderType);
        filtered = filtered.filter((m) => m.latestFilesIndexes.some((f) => f.modLoader === ml));
      }
      const paged = filtered.slice(index, index + pageSize);
      this.sendJson(res, 200, {
        data: paged,
        pagination: {
          index,
          pageSize,
          resultCount: paged.length,
          totalCount: filtered.length,
        },
      });
      return;
    }

    const dlMatch = p.match(/^\/v1\/mods\/(\d+)\/files\/(\d+)\/download-url$/);
    if (dlMatch) {
      this.sendJson(res, 200, {
        data: `${this.baseUrl}/cdn/curseforge/jei-1.20.4-forge-15.2.0.jar`,
      });
      return;
    }

    const filesMatch = p.match(/^\/v1\/mods\/(\d+)\/files$/);
    if (filesMatch) {
      const modId = Number(filesMatch[1]);
      this.sendJson(res, 200, {
        data: [
          {
            id: 5101234,
            modId,
            fileName: 'jei-1.20.4-forge-15.2.0.jar',
            fileLength: this.fixtures.curseforgeJar.length,
            downloadUrl: `${this.baseUrl}/cdn/curseforge/jei-1.20.4-forge-15.2.0.jar`,
            gameVersions: ['1.20.4', 'Forge'],
            hashes: [{ value: this.hashes.curseforgeModSha1, algo: 1 }],
            dependencies: [{ modId: 306612, relationType: 3 }],
          },
        ],
      });
      return;
    }

    const modMatch = p.match(/^\/v1\/mods\/(\d+)$/);
    if (modMatch) {
      const modId = Number(modMatch[1]);
      const found = mods.find((m) => m.id === modId);
      if (!found) {
        this.sendJson(res, 404, { error: 'CurseForge mod not found' });
        return;
      }
      this.sendJson(res, 200, { data: found });
      return;
    }

    this.sendJson(res, 404, { error: 'CurseForge endpoint not found' });
  }

  private handleHangar(p: string, query: Record<string, string>, res: ServerResponse): void {
    const projects = [
      {
        createdAt: '2023-01-01T00:00:00Z',
        pluginId: 'Chunky',
        name: 'Chunky',
        namespace: { owner: 'pop4959', slug: 'Chunky' },
        description: 'Pre-generates chunks, quickly, efficiently, and safely',
        category: 'world_management',
        visibility: 'public',
        avatarUrl: `${this.baseUrl}/cdn/hangar/chunky.png`,
        stats: { views: 50000, downloads: 1200000, stars: 450, watchers: 90 },
        settings: { licenseName: 'GPL-3.0', keywords: ['paper', 'purpur', 'world'] },
      },
    ];

    if (p === '/api/v1/projects') {
      const q = (query.q || '').toLowerCase();
      const limit = Math.max(1, Number(query.limit) || 25);
      const offset = Math.max(0, Number(query.offset) || 0);
      const filtered = projects.filter((proj) =>
        q ? proj.name.toLowerCase().includes(q) || proj.description.toLowerCase().includes(q) : true
      );
      const paged = filtered.slice(offset, offset + limit);
      this.sendJson(res, 200, {
        pagination: { limit, offset, count: filtered.length },
        result: paged,
      });
      return;
    }

    const verMatch = p.match(/^\/api\/v1\/projects\/([^/]+)\/versions$/);
    if (verMatch) {
      // Deliberately place VELOCITY and WATERFALL before PAPER to verify PAPER platform priority
      this.sendJson(res, 200, {
        pagination: { limit: 10, offset: 0, count: 1 },
        result: [
          {
            name: '1.4.28',
            createdAt: '2024-10-01T00:00:00Z',
            downloads: {
              VELOCITY: {
                downloadUrl: `${this.baseUrl}/cdn/hangar/Chunky-VELOCITY-1.4.28.jar`,
                fileInfo: {
                  name: 'Chunky-VELOCITY-1.4.28.jar',
                  sizeBytes: this.fixtures.hangarVelocityJar.length,
                  sha256Hash: JarValidator.getFileHash(this.fixtures.hangarVelocityJar, 'sha256'),
                },
              },
              WATERFALL: {
                downloadUrl: `${this.baseUrl}/cdn/hangar/Chunky-WATERFALL-1.4.28.jar`,
                fileInfo: {
                  name: 'Chunky-WATERFALL-1.4.28.jar',
                  sizeBytes: this.fixtures.hangarVelocityJar.length,
                },
              },
              PAPER: {
                downloadUrl: `${this.baseUrl}/cdn/hangar/Chunky-PAPER-1.4.28.jar`,
                fileInfo: {
                  name: 'Chunky-1.4.28.jar',
                  sizeBytes: this.fixtures.hangarPaperJar.length,
                  sha256Hash: this.hashes.hangarPaperSha256,
                },
              },
            },
          },
        ],
      });
      return;
    }

    const projMatch = p.match(/^\/api\/v1\/projects\/([^/]+)$/);
    if (projMatch) {
      const slug = decodeURIComponent(projMatch[1]).toLowerCase();
      const found = projects.find((proj) => proj.namespace.slug.toLowerCase() === slug);
      if (!found) {
        this.sendJson(res, 404, { error: 'Hangar project not found' });
        return;
      }
      this.sendJson(res, 200, found);
      return;
    }

    this.sendJson(res, 404, { error: 'Hangar endpoint not found' });
  }

  private handleSpiget(p: string, query: Record<string, string>, res: ServerResponse): void {
    const resources = [
      {
        id: 19254,
        name: 'ViaVersion',
        tag: 'Allow newer Minecraft versions to connect to an older server version',
        author: { id: 1001 },
        rating: { count: 1400, average: 4.9 },
        downloads: 5200000,
        testedVersions: ['1.19', '1.20', '1.21'],
        file: { type: '.jar', size: this.fixtures.spigetJar.length, sizeUnit: 'B' },
      },
      {
        id: 34315,
        name: 'Vault',
        tag: 'Economy, Permissions & Chat API for Bukkit/Paper',
        author: { id: 1002 },
        rating: { count: 900, average: 4.8 },
        downloads: 8900000,
        testedVersions: ['1.20', '1.21'],
        file: { type: '.jar', size: this.fixtures.spigetJar.length, sizeUnit: 'B' },
      },
    ];

    if (p.startsWith('/v2/search/resources/')) {
      const q = decodeURIComponent(p.slice('/v2/search/resources/'.length)).toLowerCase();
      const size = Math.max(1, Number(query.size) || 25);
      const filtered = resources.filter(
        (r) => r.name.toLowerCase().includes(q) || r.tag.toLowerCase().includes(q)
      );
      this.sendJson(res, 200, filtered.slice(0, size));
      return;
    }

    if (p === '/v2/resources') {
      const size = Math.max(1, Number(query.size) || 25);
      this.sendJson(res, 200, resources.slice(0, size));
      return;
    }

    const dlMatch = p.match(/^\/v2\/resources\/(\d+)\/download$/);
    if (dlMatch) {
      const id = Number(dlMatch[1]);
      const found = resources.find((r) => r.id === id);
      if (!found) {
        this.sendJson(res, 404, { error: 'Resource not found' });
        return;
      }
      res.writeHead(302, {
        Location: `${this.baseUrl}/cdn/spiget/${found.name}.jar`,
      });
      res.end();
      return;
    }

    const resMatch = p.match(/^\/v2\/resources\/(\d+)$/);
    if (resMatch) {
      const id = Number(resMatch[1]);
      const found = resources.find((r) => r.id === id);
      if (!found) {
        this.sendJson(res, 404, { error: 'Resource not found' });
        return;
      }
      this.sendJson(res, 200, found);
      return;
    }

    this.sendJson(res, 404, { error: 'Spiget endpoint not found' });
  }

  private handlePaperOrFolia(p: string, res: ServerResponse): void {
    const match = p.match(/^\/v3\/projects\/(paper|folia)(.*)$/);
    if (!match) {
      this.sendJson(res, 404, { error: 'PaperMC project not found' });
      return;
    }
    const project = match[1];
    const rest = match[2] || '';
    const versions = Array.from({ length: 24 }, (_, i) => `1.${20 - Math.floor(i / 4)}.${(i % 4) + 1}`);

    if (rest === '' || rest === '/') {
      this.sendJson(res, 200, {
        project: { id: project, name: project.toUpperCase() },
        versions: { '1.21': ['1.21.4', '1.21.1', '1.21'], '1.20': versions },
      });
      return;
    }
    const dlMatch = rest.match(/^\/versions\/([^/]+)\/builds\/([^/]+)\/downloads\/([^/]+)$/);
    if (dlMatch) {
      this.sendJar(res, dlMatch[3], this.fixtures.coreJar);
      return;
    }
    const buildMatch = rest.match(/^\/versions\/([^/]+)\/builds\/([^/]+)$/);
    if (buildMatch) {
      const ver = buildMatch[1];
      const build = Number(buildMatch[2]) || 100;
      const jarName = `${project}-${ver}-${build}.jar`;
      this.sendJson(res, 200, {
        id: build,
        downloads: {
          'server:default': {
            name: jarName,
            url: `${this.baseUrl}/cdn/cores/${jarName}`,
            checksums: { sha256: JarValidator.getFileHash(this.fixtures.coreJar, 'sha256') },
          },
        },
      });
      return;
    }
    const verMatch = rest.match(/^\/versions\/([^/]+)$/);
    if (verMatch) {
      this.sendJson(res, 200, { version: verMatch[1], builds: [100, 101, 102] });
      return;
    }
    this.sendJson(res, 404, { error: 'PaperMC endpoint not found' });
  }

  private handlePurpur(p: string, res: ServerResponse): void {
    if (p === '/v2/purpur' || p === '/v2/purpur/') {
      this.sendJson(res, 200, {
        project: 'purpur',
        versions: Array.from({ length: 22 }, (_, i) => `1.${21 - Math.floor(i / 5)}.${i % 5}`),
      });
      return;
    }
    const dlMatch = p.match(/^\/v2\/purpur\/([^/]+)\/latest\/download$/);
    if (dlMatch) {
      this.sendJar(res, `purpur-${dlMatch[1]}.jar`, this.fixtures.coreJar);
      return;
    }
    const verMatch = p.match(/^\/v2\/purpur\/([^/]+)$/);
    if (verMatch) {
      this.sendJson(res, 200, { project: 'purpur', version: verMatch[1], builds: { latest: '2200' } });
      return;
    }
    this.sendJson(res, 404, { error: 'Purpur endpoint not found' });
  }

  private handleFabric(p: string, res: ServerResponse): void {
    if (p === '/v2/versions/game') {
      const list = Array.from({ length: 24 }, (_, i) => ({
        version: i === 0 ? '1.21.4' : `1.20.${i}`,
        stable: true,
      }));
      this.sendJson(res, 200, list);
      return;
    }
    if (p.match(/^\/v2\/versions\/loader\/[^/]+\/[^/]+\/[^/]+\/server\/jar$/)) {
      this.sendJar(res, 'fabric-server-launch.jar', this.fixtures.coreJar);
      return;
    }
    if (p.startsWith('/v2/versions/loader')) {
      this.sendJson(res, 200, [
        { loader: { version: '0.16.9', stable: true } },
        { loader: { version: '0.15.11', stable: true } },
      ]);
      return;
    }
    this.sendJson(res, 404, { error: 'Fabric endpoint not found' });
  }

  private handleVanilla(p: string, res: ServerResponse): void {
    if (p === '/mc/game/version_manifest_v2.json') {
      const versions = Array.from({ length: 24 }, (_, i) => {
        const id = i === 0 ? '1.21.4' : `1.20.${i}`;
        return {
          id,
          type: 'release',
          url: `${this.baseUrl}/mc/game/pkg/${id}.json`,
        };
      });
      this.sendJson(res, 200, {
        latest: { release: '1.21.4', snapshot: '24w45a' },
        versions,
      });
      return;
    }
    const pkgMatch = p.match(/^\/mc\/game\/pkg\/([^/]+)\.json$/);
    if (pkgMatch) {
      const ver = pkgMatch[1];
      this.sendJson(res, 200, {
        id: ver,
        downloads: {
          server: {
            url: `${this.baseUrl}/cdn/cores/vanilla-${ver}.jar`,
            sha1: JarValidator.getFileHash(this.fixtures.coreJar, 'sha1'),
            size: this.fixtures.coreJar.length,
          },
        },
      });
      return;
    }
    if (p.endsWith('.jar')) {
      this.sendJar(res, 'server.jar', this.fixtures.coreJar);
      return;
    }
    this.sendJson(res, 404, { error: 'Vanilla endpoint not found' });
  }

  private handleForge(p: string, res: ServerResponse): void {
    if (p === '/net/minecraftforge/forge/promotions_slim.json') {
      this.sendJson(res, 200, {
        promos: {
          '1.21.1-recommended': '52.0.16',
          '1.20.4-recommended': '49.1.0',
          '1.20.1-recommended': '47.3.0',
          '1.19.2-recommended': '43.4.0',
        },
      });
      return;
    }
    if (p.endsWith('.jar')) {
      this.sendJar(res, p.split('/').pop() || 'forge-installer.jar', this.fixtures.coreJar);
      return;
    }
    this.sendJson(res, 404, { error: 'Forge endpoint not found' });
  }

  private handleNeoForge(p: string, res: ServerResponse): void {
    if (p === '/releases/net/neoforged/neoforge/maven-metadata.xml') {
      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<metadata>',
        '  <groupId>net.neoforged</groupId>',
        '  <artifactId>neoforge</artifactId>',
        '  <versioning>',
        '    <latest>21.4.45-beta</latest>',
        '    <release>21.4.45-beta</release>',
        '    <versions>',
        '      <version>20.4.237</version>',
        '      <version>21.1.72</version>',
        '      <version>21.4.45-beta</version>',
        '    </versions>',
        '  </versioning>',
        '</metadata>',
      ].join('\n');
      res.writeHead(200, {
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Length': Buffer.byteLength(xml),
      });
      res.end(xml);
      return;
    }
    if (p.endsWith('.jar')) {
      this.sendJar(res, p.split('/').pop() || 'neoforge-installer.jar', this.fixtures.coreJar);
      return;
    }
    this.sendJson(res, 404, { error: 'NeoForge endpoint not found' });
  }
}

export async function startMockHttpServer(): Promise<MockHttpServer> {
  return MockHttpServer.start();
}
