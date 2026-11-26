import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { TestClient } from '../helpers/test-client.js';
import { startMockHttpServer, type MockHttpServer } from '../helpers/mock-http-server.js';
import { startIsolatedBackend, type BackendHarness } from '../helpers/backend-harness.js';

describe('Tier 2: Downloader Boundary & Corner Cases (CS-E2E-CORNER)', () => {
  let mockHttp: MockHttpServer;
  let backend: BackendHarness;
  let client: TestClient;
  const createdDirs: string[] = [];

  before(async () => {
    mockHttp = await startMockHttpServer();
    backend = await startIsolatedBackend({
      env: {
        ...mockHttp.getEnvOverrides(),
        CRAFTSPHERE_DOWNLOAD_TIMEOUT_MS: '500',
      },
    });
    client = new TestClient(backend.baseUrl);
  });

  afterEach(() => {
    mockHttp?.clearRecordedRequests();
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop();
      if (dir) ServerFixtureBuilder.cleanup(dir);
    }
  });

  after(async () => {
    await backend?.close();
    await mockHttp?.close();
  });

  async function importFreshServer(): Promise<string> {
    const dir = ServerFixtureBuilder.createVanillaFixture();
    createdDirs.push(dir);
    const res = await client.importFolder(dir, `corner-${Date.now()}`);
    assert.strictEqual(res.ok, true, `Failed to import server: ${JSON.stringify(res.data)}`);
    return dir;
  }

  it('CS-E2E-CORNER-TIMEOUT: Сетевой таймаут / обрыв соединения (очистка временного файла)', async () => {
    const serverDir = await importFreshServer();

    const res = await client.installModV2({
      id: 'abrupt-close-mod',
      type: 'mod',
      source: 'modrinth',
      customName: 'timeout.jar',
      downloadUrl: `${mockHttp.baseUrl}/cdn/abrupt-close`,
    });

    assert.strictEqual(res.ok, false, 'Abrupt connection drop must fail cleanly');
    assert.strictEqual(
      fs.existsSync(path.join(serverDir, 'mods', 'timeout.jar')),
      false,
      'Partial file must not remain on disk after network failure'
    );
  });

  it('CS-E2E-CORNER-404: Несуществующий ID ресурса (HTTP 404, нет пустых файлов на диске)', async () => {
    const serverDir = await importFreshServer();

    const res = await client.installModV2({
      id: 'nonexistent-resource',
      type: 'plugin',
      source: 'spigot',
      customName: 'nonexistent.jar',
      downloadUrl: `${mockHttp.baseUrl}/cdn/error/404`,
    });

    assert.strictEqual(res.ok, false, 'HTTP 404 must be rejected');
    assert.strictEqual(
      fs.existsSync(path.join(serverDir, 'plugins', 'nonexistent.jar')),
      false,
      'No empty or error files may remain on disk'
    );
  });

  it('CS-E2E-CORNER-ZEROBYTE: Нулевой размер ответа (удаление файла, ошибка размера)', async () => {
    const serverDir = await importFreshServer();

    const res = await client.installModV2({
      id: 'zero-byte-mod',
      type: 'mod',
      source: 'modrinth',
      customName: 'zero.jar',
      downloadUrl: `${mockHttp.baseUrl}/cdn/zero.jar`,
    });

    assert.strictEqual(res.ok, false, '0-byte download must be rejected');
    assert.strictEqual(
      fs.existsSync(path.join(serverDir, 'mods', 'zero.jar')),
      false,
      '0-byte file must not remain on disk'
    );
  });

  it('CS-E2E-CORNER-HASHMISMATCH: Несовпадение контрольной суммы (удаление поврежденного файла)', async () => {
    const serverDir = await importFreshServer();

    const res = await client.installModV2({
      id: 'bad-hash-mod',
      projectId: 'bad-hash-mod',
      type: 'mod',
      source: 'modrinth',
      customName: 'corrupt-hash.jar',
    });

    assert.strictEqual(res.ok, false, 'Hash mismatch must fail installation');
    assert.strictEqual(
      fs.existsSync(path.join(serverDir, 'mods', 'corrupt-hash.jar')),
      false,
      'Corrupted/mismatched JAR must be removed from disk'
    );
  });

  it('CS-E2E-CORNER-READONLY: Ошибка записи в read-only файл и блокировка SSRF без краша сервера', async () => {
    const serverDir = await importFreshServer();
    const modsDir = path.join(serverDir, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });
    const roFile = path.join(modsDir, 'fail-write.jar');
    fs.writeFileSync(roFile, 'locked-placeholder', 'utf8');

    try {
      fs.chmodSync(roFile, 0o444);
    } catch {
      // Best-effort read-only flag
    }

    const writeRes = await client.installModV2({
      id: 'ro-target',
      type: 'mod',
      source: 'modrinth',
      customName: 'fail-write.jar',
      downloadUrl: `${mockHttp.baseUrl}/cdn/valid-mod.jar`,
    });

    try {
      fs.chmodSync(roFile, 0o666);
    } catch {
      // Restore writable permissions for cleanup
    }

    assert.ok(typeof writeRes.ok === 'boolean', 'Backend must return structured response without crashing');

    // SSRF / non-HTTP scheme check
    const ssrfMetaRes = await client.installModV2({
      id: 'ssrf-metadata',
      type: 'mod',
      source: 'modrinth',
      customName: 'ssrf.jar',
      downloadUrl: 'http://169.254.169.254/latest/meta-data/',
    });
    assert.strictEqual(ssrfMetaRes.ok, false, 'Cloud metadata IP must be blocked by SSRF guard');

    const fileSchemeRes = await client.installModV2({
      id: 'ssrf-file',
      type: 'mod',
      source: 'modrinth',
      customName: 'localfile.jar',
      downloadUrl: 'file:///C:/Windows/win.ini',
    });
    assert.strictEqual(fileSchemeRes.ok, false, 'file:// scheme must be blocked');

    const health = await client.getHealth();
    assert.strictEqual(health.status, 200, 'Backend must remain healthy after error conditions');
  });

  it('CS-E2E-CORNER-HTMLCONTENT: Защита от подмены JAR веб-страницей (HTML/Cloudflare guard)', async () => {
    const serverDir = await importFreshServer();

    const htmlRes = await client.installModV2({
      id: 'html-spoof',
      type: 'mod',
      source: 'modrinth',
      customName: 'cloudflare-fake.jar',
      downloadUrl: `${mockHttp.baseUrl}/cdn/html-spoof.jar`,
    });
    assert.strictEqual(htmlRes.ok, false, 'HTML response must be blocked');
    assert.strictEqual(
      fs.existsSync(path.join(serverDir, 'mods', 'cloudflare-fake.jar')),
      false
    );

    const rawOctetRes = await client.installModV2({
      id: 'html-spoof-octet',
      type: 'mod',
      source: 'modrinth',
      customName: 'cloudflare-octet.jar',
      downloadUrl: `${mockHttp.baseUrl}/cdn/html-spoof.jar?rawOctet=1`,
    });
    assert.strictEqual(
      rawOctetRes.ok,
      false,
      'HTML disguised with application/octet-stream must also be blocked'
    );
    assert.strictEqual(
      fs.existsSync(path.join(serverDir, 'mods', 'cloudflare-octet.jar')),
      false
    );
  });
});
