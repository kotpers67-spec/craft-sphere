import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { type AddressInfo } from 'node:net';

import { startMockHttpServer, type MockHttpServer } from './mock-http-server.js';
import {
  startMockZeroTierApi,
  startMockUpnpRouter,
  createMockPlayitBinary,
  type MockZeroTierServer,
  type MockUpnpResponder,
  type MockPlayitCli,
} from './mock-network-services.js';
import { launchCdpBrowser, type CdpBrowser } from './cdp-browser.js';
import { startIsolatedBackend, type BackendHarness } from './backend-harness.js';
import { TestClient } from './test-client.js';
import { ServerFixtureBuilder } from './server-fixture-builder.js';
import { JarValidator } from './jar-validator.js';

function createWsAcceptKey(key: string): string {
  return crypto
    .createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');
}

function encodeWsTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function decodeWsClientFrame(buf: Buffer): string | null {
  if (buf.length < 2) return null;
  const opcode = buf[0] & 0x0f;
  if (opcode === 0x8) return null;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let offset = 2;
  if (len === 126) {
    len = buf.readUInt16BE(offset);
    offset += 2;
  }
  if (!masked) return buf.subarray(offset, offset + len).toString('utf8');
  const mask = buf.subarray(offset, offset + 4);
  offset += 4;
  const out = Buffer.alloc(len);
  for (let i = 0; i < len; i++) {
    out[i] = buf[offset + i] ^ mask[i % 4];
  }
  return out.toString('utf8');
}

async function startMinimalEchoApiServer(): Promise<{
  baseUrl: string;
  server: http.Server;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', mode: 'headless' }));
      return;
    }
    if (urlPath === '/api/servers') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ id: 'ext-1', name: 'ExternalServer' }]));
      return;
    }
    if (urlPath === '/api/settings') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ language: 'ru', onboardingCompleted: true }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = createWsAcceptKey(String(key));
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n')
    );
    socket.write(encodeWsTextFrame(JSON.stringify({ type: 'log', message: 'ws-ready' })));
    socket.on('data', (chunk: Buffer) => {
      const msg = decodeWsClientFrame(chunk);
      if (msg) {
        socket.write(encodeWsTextFrame(JSON.stringify({ type: 'echo', raw: msg })));
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    server,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe('M-E2E-1 Helpers Smoke Verification', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
    ServerFixtureBuilder.cleanup();
  });

  it('mock-http-server: Modrinth, CurseForge x-api-key, Hangar priority, Spiget 302 JAR, NeoForge XML, HTML spoof & hash mismatch', async () => {
    const mock: MockHttpServer = await startMockHttpServer();
    cleanups.push(() => mock.close());

    // Modrinth search + project + bad-hash metadata
    const mrSearch = await fetch(`${mock.baseUrl}/v2/search?query=lithium`);
    assert.strictEqual(mrSearch.status, 200);
    const mrJson = (await mrSearch.json()) as any;
    assert.strictEqual(mrJson.hits[0].slug, 'lithium');

    const badVer = await fetch(`${mock.baseUrl}/v2/project/bad-hash-mod/version`);
    assert.strictEqual(badVer.status, 200);
    const badVerJson = (await badVer.json()) as any[];
    assert.strictEqual(badVerJson[0].files[0].hashes.sha1, '0'.repeat(40));
    assert.notStrictEqual(mock.hashes.mismatchJarSha1, '0'.repeat(40));

    // CurseForge auth enforcement (direct & /curseforge/* prefix)
    const cfUnauth = await fetch(`${mock.baseUrl}/curseforge/mods/search?searchFilter=jei`);
    assert.strictEqual(cfUnauth.status, 401);
    const cfAuth = await fetch(`${mock.baseUrl}/v1/mods/search?searchFilter=jei`, {
      headers: { 'x-api-key': 'valid-test-key' },
    });
    assert.strictEqual(cfAuth.status, 200);
    const cfJson = (await cfAuth.json()) as any;
    assert.strictEqual(cfJson.data[0].slug, 'jei');

    // Hangar platform order (VELOCITY before PAPER)
    const hgVer = await fetch(`${mock.baseUrl}/hangar/projects/Chunky/versions`);
    assert.strictEqual(hgVer.status, 200);
    const hgJson = (await hgVer.json()) as any;
    const keys = Object.keys(hgJson.result[0].downloads);
    assert.strictEqual(keys[0], 'VELOCITY');
    assert.ok(keys.includes('PAPER'));

    // Spiget 302 redirect -> valid PKZIP JAR
    const spigDl = await fetch(`${mock.baseUrl}/spiget/resources/19254/download`);
    assert.strictEqual(spigDl.status, 200);
    const spigBuf = Buffer.from(await spigDl.arrayBuffer());
    assert.ok(spigBuf.length >= 2048);
    assert.strictEqual(JarValidator.validateZipSignature(spigBuf), true);

    const spig404 = await fetch(`${mock.baseUrl}/v2/resources/9999999999/download`);
    assert.strictEqual(spig404.status, 404);

    // NeoForge Maven XML
    const neoXml = await fetch(`${mock.baseUrl}/neoforge/maven-metadata.xml`);
    assert.strictEqual(neoXml.status, 200);
    assert.ok(neoXml.headers.get('content-type')?.includes('xml'));
    const xmlBody = await neoXml.text();
    assert.ok(xmlBody.includes('<version>21.4.45-beta</version>'));

    // HTML spoof (text/html & rawOctet=1)
    const spoof1 = await fetch(`${mock.baseUrl}/files/html-spoof.jar`);
    assert.ok(spoof1.headers.get('content-type')?.includes('text/html'));
    assert.strictEqual(JarValidator.isHtmlContent(Buffer.from(await spoof1.arrayBuffer())), true);

    const spoof2 = await fetch(`${mock.baseUrl}/cdn/html-spoof.jar?rawOctet=1`);
    assert.strictEqual(spoof2.headers.get('content-type'), 'application/octet-stream');
    assert.strictEqual(JarValidator.isHtmlContent(Buffer.from(await spoof2.arrayBuffer())), true);

    // Error & recorded requests
    const err500 = await fetch(`${mock.baseUrl}/error/500`);
    assert.strictEqual(err500.status, 500);
    assert.ok(mock.getRecordedRequests().length >= 8);
    mock.clearRecordedRequests();
    assert.strictEqual(mock.getRecordedRequests().length, 0);
  });

  it('mock-network-services: ZeroTier API, UPnP SSDP/SOAP (valid/cgnat/timeout), and mock Playit CLI', async () => {
    // 1. ZeroTier
    const zt: MockZeroTierServer = await startMockZeroTierApi();
    cleanups.push(() => zt.close());

    assert.strictEqual(fs.existsSync(zt.tokenFilePath), true);
    assert.strictEqual(fs.readFileSync(zt.tokenFilePath, 'utf8'), zt.authToken);

    const ztNoAuth = await fetch(`${zt.baseUrl}/status`);
    assert.strictEqual(ztNoAuth.status, 401);

    const ztStatus = await fetch(`${zt.baseUrl}/status`, {
      headers: { 'X-ZT1-Auth': zt.authToken },
    });
    assert.strictEqual(ztStatus.status, 200);

    const netId = '8056c2e21c000001';
    const ztJoin = await fetch(`${zt.baseUrl}/network/${netId}`, {
      method: 'POST',
      headers: { 'X-ZT1-Auth': zt.authToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowManaged: true }),
    });
    assert.strictEqual(ztJoin.status, 200);
    const joinedNet = (await ztJoin.json()) as any;
    assert.ok(joinedNet.assignedAddresses[0].startsWith('10.147.'));

    const ztList = await fetch(`${zt.baseUrl}/network`, {
      headers: { 'X-ZT1-Auth': zt.authToken },
    });
    assert.strictEqual(((await ztList.json()) as any[]).length, 1);

    const ztLeave = await fetch(`${zt.baseUrl}/network/${netId}`, {
      method: 'DELETE',
      headers: { 'X-ZT1-Auth': zt.authToken },
    });
    assert.strictEqual(ztLeave.status, 200);

    zt.setMode('offline');
    const ztOffline = await fetch(`${zt.baseUrl}/status`, {
      headers: { 'X-ZT1-Auth': zt.authToken },
    });
    assert.strictEqual(ztOffline.status, 503);

    // 2. UPnP SSDP + SOAP
    const upnp: MockUpnpResponder = await startMockUpnpRouter('valid');
    cleanups.push(() => upnp.close());

    const sendSsdpSearch = async (timeoutMs = 500): Promise<string | null> => {
      const sock = dgram.createSocket('udp4');
      try {
        return await new Promise<string | null>((resolve) => {
          const t = setTimeout(() => resolve(null), timeoutMs);
          t.unref();
          sock.once('message', (msg) => {
            clearTimeout(t);
            resolve(msg.toString('utf8'));
          });
          const pkt = Buffer.from(
            [
              'M-SEARCH * HTTP/1.1',
              `HOST: ${upnp.ssdpAddress}:${upnp.ssdpPort}`,
              'MAN: "ssdp:discover"',
              'MX: 1',
              'ST: urn:schemas-upnp-org:service:WANIPConnection:1',
              '',
              '',
            ].join('\r\n'),
            'utf8'
          );
          sock.send(pkt, 0, pkt.length, upnp.ssdpPort, upnp.ssdpAddress);
        });
      } finally {
        sock.close();
      }
    };

    const ssdpReply = await sendSsdpSearch();
    assert.ok(ssdpReply && ssdpReply.includes(`LOCATION: ${upnp.locationUrl}`));

    const descRes = await fetch(upnp.locationUrl);
    assert.strictEqual(descRes.status, 200);
    assert.ok((await descRes.text()).includes('/ctl/IPConn'));

    const soapCall = async (action: string, innerXml: string) => {
      return fetch(upnp.controlUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          SOAPAction: `"urn:schemas-upnp-org:service:WANIPConnection:1#${action}"`,
        },
        body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action} xmlns:u="urn:schemas-upnp-org:service:WANIPConnection:1">${innerXml}</u:${action}></s:Body></s:Envelope>`,
      });
    };

    const ipRes = await soapCall('GetExternalIPAddress', '');
    assert.ok((await ipRes.text()).includes('203.0.113.42'));

    await soapCall(
      'AddPortMapping',
      '<NewExternalPort>25565</NewExternalPort><NewProtocol>TCP</NewProtocol><NewInternalPort>25565</NewInternalPort><NewInternalClient>192.168.1.50</NewInternalClient>'
    );
    assert.strictEqual(upnp.getMappings().length, 1);

    await soapCall('DeletePortMapping', '<NewExternalPort>25565</NewExternalPort><NewProtocol>TCP</NewProtocol>');
    assert.strictEqual(upnp.getMappings().length, 0);

    upnp.setMode('cgnat');
    const cgnatRes = await soapCall('GetExternalIPAddress', '');
    assert.ok((await cgnatRes.text()).includes('100.64.12.34'));

    upnp.setMode('timeout');
    const timedOut = await sendSsdpSearch(250);
    assert.strictEqual(timedOut, null);

    // 3. Playit CLI
    const playit: MockPlayitCli = createMockPlayitBinary(undefined, 'claiming');
    cleanups.push(() => playit.cleanup());

    const runPlayitAndRead = async (mode: 'claiming' | 'online' | 'ansi' | 'error') => {
      playit.setMode(mode);
      const child = playit.spawnMock(['--stdout']);
      let out = '';
      let err = '';
      child.stdout?.on('data', (c) => {
        out += c.toString('utf8');
      });
      child.stderr?.on('data', (c) => {
        err += c.toString('utf8');
      });

      if (mode === 'error') {
        const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
        return { out, err, code };
      }

      await new Promise<void>((resolve) => {
        const check = () => {
          if (out.includes('\n')) resolve();
          else setTimeout(check, 20);
        };
        check();
      });
      return { out, err, code: null };
    };

    const claimRun = await runPlayitAndRead('claiming');
    assert.match(claimRun.out, /https:\/\/playit\.gg\/claim\//);

    const onlineRun = await runPlayitAndRead('online');
    assert.match(onlineRun.out, /\.joinmc\.link|\.playit\.gg:\d+/);

    const ansiRun = await runPlayitAndRead('ansi');
    assert.ok(ansiRun.out.includes('\x1b['));
    const stripped = ansiRun.out.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
    assert.match(stripped, /https:\/\/playit\.gg\/claim\//);

    const errRun = await runPlayitAndRead('error');
    assert.notStrictEqual(errRun.code, 0);
    assert.ok(errRun.err.includes('playit mock error'));

    playit.setMode('missing');
    assert.strictEqual(fs.existsSync(playit.cmdPath), false);
    await playit.cleanup();
  });

  it('cdp-browser: setViewport, injectPreloadMock, goto, waitForSelector, rect, styles, type, click, evaluate, close', async () => {
    const html = `<!DOCTYPE html>
<html>
<head><style>#card { width: 240px; padding: 16px; background-color: rgb(16, 185, 129); display: flex; flex-direction: column; }</style></head>
<body>
  <div id="card">
    <input id="name-input" type="text" value="initial" />
    <button id="action-btn" type="button">Apply</button>
    <div id="output">idle</div>
  </div>
  <script>
    document.getElementById('action-btn').addEventListener('click', async () => {
      const val = document.getElementById('name-input').value;
      const folder = await window.electronAPI.selectFolder();
      const same = await window.craftSphere.selectFolder();
      document.getElementById('output').textContent = val + '|' + folder + '|' + same;
    });
  </script>
</body>
</html>`;

    const pageServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((resolve) => pageServer.listen(0, '127.0.0.1', resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          pageServer.closeAllConnections?.();
          pageServer.close(() => resolve());
        })
    );
    const port = (pageServer.address() as AddressInfo).port;

    const browser: CdpBrowser = await launchCdpBrowser({ width: 1024, height: 768 });
    cleanups.push(() => browser.close());

    await browser.setViewport(1024, 768);
    await browser.injectPreloadMock({
      async selectFolder() {
        return 'F:\\MockServer';
      },
      label: 'ok',
    });
    await browser.goto(`http://127.0.0.1:${port}/`);
    await browser.waitForSelector('#action-btn');

    const rect = await browser.getBoundingRect('#card');
    assert.ok(rect.width >= 240 && rect.height > 0);

    const styles = await browser.getComputedStyles('#card', ['backgroundColor', 'display']);
    assert.strictEqual(styles.display, 'flex');
    assert.strictEqual(styles.backgroundColor, 'rgb(16, 185, 129)');

    await browser.type('#name-input', 'TestWorld');
    await browser.click('#action-btn');
    await browser.waitForSelector('#output');

    const outputText = await browser.evaluate<string>(
      () => document.getElementById('output')?.textContent || ''
    );
    assert.strictEqual(outputText, 'TestWorld|F:\\MockServer|F:\\MockServer');

    await browser.close();
  });

  it('server-fixture-builder + jar-validator: Paper & Fabric fixtures and PKZIP verification', () => {
    const paperDir = ServerFixtureBuilder.createPaperFixture({ version: '1.21.1', build: '120' });
    const fabricDir = ServerFixtureBuilder.createFabricFixture({ mcVersion: '1.21.1' });

    const paperJar = path.join(paperDir, 'paper-1.21.1-120.jar');
    assert.strictEqual(JarValidator.validateZipSignature(paperJar), true);
    assert.strictEqual(JarValidator.isHtmlContent(paperJar), false);
    assert.ok(JarValidator.readZipFileNames(paperJar).includes('META-INF/MANIFEST.MF'));
    assert.strictEqual(JarValidator.getFileHash(paperJar, 'sha256').length, 64);

    assert.strictEqual(
      fs.existsSync(path.join(fabricDir, 'fabric-server-launcher.properties')),
      true
    );

    ServerFixtureBuilder.cleanup();
    assert.strictEqual(fs.existsSync(paperDir), false);
    assert.strictEqual(fs.existsSync(fabricDir), false);
  });

  it('backend-harness + test-client: BACKEND_URL mode, isolated child spawn/teardown, WS & servers.json protection', async () => {
    const repoServersJson = path.resolve(import.meta.dirname, '../../..', 'servers.json');
    const beforeServersContent = fs.existsSync(repoServersJson)
      ? fs.readFileSync(repoServersJson, 'utf8')
      : null;

    // 1. Test BACKEND_URL external attachment mode
    const externalApi = await startMinimalEchoApiServer();
    cleanups.push(() => externalApi.close());

    const extHarness = await startIsolatedBackend({ backendUrl: externalApi.baseUrl });
    assert.strictEqual(extHarness.isExternal, true);
    const extClient = new TestClient(extHarness.baseUrl);
    assert.strictEqual((await extClient.getHealth()).status, 200);
    assert.strictEqual((await extClient.getServers()).data[0].id, 'ext-1');

    const wsExt = await extClient.connectWs();
    const readyMsg = await wsExt.waitForMessage((m) => m?.type === 'log' && m.message === 'ws-ready');
    assert.strictEqual(readyMsg.message, 'ws-ready');
    wsExt.sendCommand('list');
    const echoMsg = await wsExt.waitForMessage((m) => m?.type === 'echo');
    assert.ok(echoMsg.raw.includes('list'));
    await wsExt.close();

    // Closing external harness must NOT stop the external server
    await extHarness.close();
    assert.strictEqual((await extClient.getHealth()).status, 200);
    await externalApi.close();

    // 2. Test isolated child spawn, env injection, seed data, WS, taskkill teardown & temp cleanup
    const tempScriptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-mock-be-script-'));
    const entryScript = path.join(tempScriptDir, 'mock-backend.mjs');
    cleanups.push(() => {
      fs.rmSync(tempScriptDir, { recursive: true, force: true, maxRetries: 3 });
    });

    fs.writeFileSync(
      entryScript,
      [
        "import http from 'node:http';",
        "import fs from 'node:fs';",
        "import path from 'node:path';",
        "import crypto from 'node:crypto';",
        'const port = Number(process.env.PORT);',
        'const dataDir = process.env.CRAFTSPHERE_DATA_DIR;',
        'const server = http.createServer((req, res) => {',
        "  const p = (req.url || '/').split('?')[0];",
        "  if (p === '/api/health') {",
        "    res.writeHead(200, { 'Content-Type': 'application/json' });",
        "    res.end(JSON.stringify({ status: 'ok', port, envCheck: process.env.CUSTOM_MOCK_ENV, allowLocal: process.env.CRAFTSPHERE_ALLOW_LOCAL_DOWNLOADS }));",
        '    return;',
        '  }',
        "  if (p === '/api/servers') {",
        "    res.writeHead(200, { 'Content-Type': 'application/json' });",
        "    res.end(fs.readFileSync(path.join(dataDir, 'servers.json'), 'utf8'));",
        '    return;',
        '  }',
        "  if (p === '/api/settings') {",
        "    res.writeHead(200, { 'Content-Type': 'application/json' });",
        "    res.end(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));",
        '    return;',
        '  }',
        "  res.writeHead(404); res.end('not found');",
        '});',
        "server.on('upgrade', (req, socket) => {",
        "  const accept = crypto.createHash('sha1').update(String(req.headers['sec-websocket-key']) + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');",
        "  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + accept + '\\r\\n\\r\\n');",
        "  const payload = Buffer.from(JSON.stringify({ type: 'log', message: 'child-ws-ok' }));",
        '  socket.write(Buffer.concat([Buffer.from([0x81, payload.length]), payload]));',
        '});',
        "server.listen(port, '127.0.0.1', () => {",
        "  console.log('Mock backend listening on http://127.0.0.1:' + port);",
        '});',
      ].join('\n'),
      'utf8'
    );

    const childHarness: BackendHarness = await startIsolatedBackend({
      entryPoint: entryScript,
      seedSettings: { language: 'en', onboardingCompleted: false },
      seedServers: [{ id: 'srv-seed', name: 'SeededServer' }],
      env: { CUSTOM_MOCK_ENV: 'injected-ok' },
    });
    cleanups.push(() => childHarness.close());

    assert.strictEqual(childHarness.isExternal, false);
    assert.strictEqual(
      fs.existsSync(path.join(childHarness.serverDir, 'server.properties')),
      true
    );
    assert.strictEqual(fs.existsSync(path.join(childHarness.serverDir, 'eula.txt')), true);

    const childClient = new TestClient(childHarness.baseUrl);
    const health = await childClient.getHealth();
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.data.envCheck, 'injected-ok');
    assert.strictEqual(health.data.allowLocal, '1');

    const serversRes = await childClient.getServers();
    assert.strictEqual(serversRes.data[0].id, 'srv-seed');

    const settingsRes = await childClient.getSettings();
    assert.strictEqual(settingsRes.data.language, 'en');

    const childWs = await childClient.connectWs();
    const wsHello = await childWs.waitForMessage((m) => m?.message === 'child-ws-ok');
    assert.strictEqual(wsHello.message, 'child-ws-ok');
    await childWs.close();

    const tempDataDir = childHarness.dataDir;
    await childHarness.close();
    assert.strictEqual(fs.existsSync(tempDataDir), false, 'Temp isolation dir must be removed on close()');
    assert.strictEqual((await childClient.getHealth()).status, 0, 'Child process must be terminated on close()');

    // Verify TestClient snapshot/restore does not mutate unchanged servers.json
    TestClient.snapshotServersConfig(repoServersJson);
    TestClient.restoreServersConfig(repoServersJson);
    const afterServersContent = fs.existsSync(repoServersJson)
      ? fs.readFileSync(repoServersJson, 'utf8')
      : null;
    assert.strictEqual(afterServersContent, beforeServersContent);
  });
});
