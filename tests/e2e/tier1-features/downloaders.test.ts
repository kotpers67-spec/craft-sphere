import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { JarValidator } from '../helpers/jar-validator.js';
import { TestClient } from '../helpers/test-client.js';
import { startMockHttpServer, type MockHttpServer } from '../helpers/mock-http-server.js';
import { startIsolatedBackend, type BackendHarness } from '../helpers/backend-harness.js';

describe('Tier 1: Downloader Services & Resilience (CS-E2E-MODR / SPIG / HANG / CURL / MKDIR)', () => {
  let mockHttp: MockHttpServer;
  let backend: BackendHarness;
  let client: TestClient;
  const createdDirs: string[] = [];

  before(async () => {
    mockHttp = await startMockHttpServer();
    backend = await startIsolatedBackend({
      env: {
        ...mockHttp.getEnvOverrides(),
        CRAFTSPHERE_DOWNLOAD_USER_AGENT: 'CraftSphere-Test-Suite/2.0',
      },
    });
    client = new TestClient(backend.baseUrl);
  });

  afterEach(async () => {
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

  async function importFreshServer(kind: 'vanilla' | 'paper' = 'vanilla'): Promise<string> {
    const dir =
      kind === 'paper'
        ? ServerFixtureBuilder.createPaperFixture()
        : ServerFixtureBuilder.createVanillaFixture();
    createdDirs.push(dir);
    const res = await client.importFolder(dir, `dl-${kind}-${Date.now()}`);
    assert.strictEqual(res.ok, true, `Failed to import test server: ${JSON.stringify(res.data)}`);
    return dir;
  }

  // --- ГРУППА 1: MODRINTH (5 тестов) ---
  describe('Modrinth Downloader (CS-E2E-MODR)', () => {
    it('CS-E2E-MODR-01: Загрузка мода оптимизации Fabric (lithium) в папку /mods', async () => {
      const serverDir = await importFreshServer('vanilla');

      const res = await client.installModV2({
        id: 'lithium',
        projectId: 'gvQqBUqZ',
        type: 'mod',
        source: 'modrinth',
        customName: 'lithium.jar',
        gameVersion: '1.20.4',
        loader: 'fabric',
      });

      assert.strictEqual(res.ok, true, `Modrinth install failed: ${JSON.stringify(res.data)}`);
      const targetPath = path.join(serverDir, 'mods', 'lithium.jar');
      assert.strictEqual(fs.existsSync(targetPath), true, 'Mod JAR must exist under /mods');
      assert.strictEqual(JarValidator.validateFileSize(targetPath, 2048), true);
      assert.strictEqual(JarValidator.validateZipSignature(targetPath), true);

      const reqs = mockHttp.getRecordedRequests();
      assert.ok(
        reqs.some((r) => r.path.includes('/v2/project/')),
        'Backend should query mock Modrinth API'
      );
    });

    it('CS-E2E-MODR-02: Маршрутизация плагина Modrinth в папку /plugins', async () => {
      const serverDir = await importFreshServer('paper');

      const res = await client.installModV2({
        id: 'luckperms',
        projectId: 'VebNZTKd',
        type: 'plugin',
        source: 'modrinth',
        customName: 'LuckPerms.jar',
        gameVersion: '1.20.4',
        loader: 'paper',
      });

      assert.strictEqual(res.ok, true, `Modrinth plugin install failed: ${JSON.stringify(res.data)}`);
      const pluginPath = path.join(serverDir, 'plugins', 'LuckPerms.jar');
      assert.strictEqual(fs.existsSync(pluginPath), true, 'Plugin JAR must exist under /plugins');
      assert.strictEqual(fs.existsSync(path.join(serverDir, 'mods', 'LuckPerms.jar')), false);
      assert.strictEqual(JarValidator.validateZipSignature(pluginPath), true);
    });

    it('CS-E2E-MODR-03: Резолв проекта Modrinth по Slug и по ID', async () => {
      const searchRes = await client.searchMods({ q: 'lithium', source: 'modrinth' });
      assert.strictEqual(searchRes.ok, true);
      const items = Array.isArray(searchRes.data)
        ? searchRes.data
        : searchRes.data?.items || [];
      assert.ok(
        items.some((item: any) => item.slug === 'lithium' || String(item.id).includes('gvQqBUqZ')),
        `Expected lithium in Modrinth search results: ${JSON.stringify(searchRes.data)}`
      );

      const detailsRes = await client.getModDetails('modrinth-gvQqBUqZ');
      assert.strictEqual(detailsRes.ok, true);
      assert.ok(
        String(detailsRes.data?.title || detailsRes.data?.name || '')
          .toLowerCase()
          .includes('lithium')
      );
    });

    it('CS-E2E-MODR-04: Криптографическая валидация хеша Modrinth (SHA-1)', async () => {
      const serverDir = await importFreshServer('vanilla');

      const res = await client.installModV2({
        id: 'lithium',
        projectId: 'gvQqBUqZ',
        type: 'mod',
        source: 'modrinth',
        customName: 'lithium-sha1.jar',
      });

      assert.strictEqual(res.ok, true);
      const filePath = path.join(serverDir, 'mods', 'lithium-sha1.jar');
      assert.strictEqual(fs.existsSync(filePath), true);
      assert.strictEqual(
        JarValidator.getFileHash(filePath, 'sha1'),
        mockHttp.hashes.validModSha1,
        'Downloaded JAR SHA-1 must match mock Modrinth version metadata'
      );
    });

    it('CS-E2E-MODR-05: Удаление мода (uninstall) и очистка диска', async () => {
      const serverDir = await importFreshServer('vanilla');
      const modsDir = path.join(serverDir, 'mods');
      fs.mkdirSync(modsDir, { recursive: true });
      const modPath = path.join(modsDir, 'mod-to-delete.jar');
      fs.writeFileSync(
        modPath,
        ServerFixtureBuilder.createZipBuffer({ 'fabric.mod.json': '{"id":"mod-to-delete"}' })
      );
      assert.strictEqual(fs.existsSync(modPath), true);

      const unRes = await client.uninstallModV2('mod-to-delete', 'mod');
      assert.strictEqual(unRes.ok, true, `Uninstall failed: ${JSON.stringify(unRes.data)}`);
      assert.strictEqual(fs.existsSync(modPath), false, 'Mod JAR must be deleted from disk');
    });
  });

  // --- ГРУППА 2: SPIGET (5 тестов) ---
  describe('Spiget Downloader (CS-E2E-SPIG)', () => {
    it('CS-E2E-SPIG-01: Прямое скачивание плагина SpigotMC (ViaVersion ID 19254)', async () => {
      const serverDir = await importFreshServer('paper');

      const res = await client.installMod('19254', 'plugin', 'spigot');
      assert.strictEqual(res.ok, true, `Spiget install failed: ${JSON.stringify(res.data)}`);

      const pluginsDir = path.join(serverDir, 'plugins');
      const jars = fs.existsSync(pluginsDir)
        ? fs.readdirSync(pluginsDir).filter((f) => f.endsWith('.jar'))
        : [];
      assert.ok(jars.length > 0, 'Expected installed Spiget JAR in /plugins');
      const jarPath = path.join(pluginsDir, jars[0]);
      assert.strictEqual(JarValidator.validateFileSize(jarPath, 2048), true);
      assert.strictEqual(JarValidator.validateZipSignature(jarPath), true);
    });

    it('CS-E2E-SPIG-02: Перехват 302 редиректа и проверка на отсутствие HTML', async () => {
      const serverDir = await importFreshServer('paper');

      const res = await client.installModV2({
        id: 'spoofed-html-plugin',
        type: 'plugin',
        source: 'spigot',
        customName: 'fake-cloudflare.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/html-spoof.jar`,
      });

      assert.strictEqual(res.ok, false, 'HTML response masquerading as JAR must be rejected');
      assert.strictEqual(
        fs.existsSync(path.join(serverDir, 'plugins', 'fake-cloudflare.jar')),
        false,
        'HTML payload must not remain in /plugins'
      );
    });

    it('CS-E2E-SPIG-03: Сохранение осмысленного имени файла плагина', async () => {
      const serverDir = await importFreshServer('paper');
      const testName = 'DecentHolograms.jar';

      const res = await client.installModV2({
        id: 'spigot-19254',
        type: 'plugin',
        source: 'spigot',
        customName: testName,
        downloadUrl: `${mockHttp.baseUrl}/v2/resources/19254/download`,
      });

      assert.strictEqual(res.ok, true, `Install with customName failed: ${JSON.stringify(res.data)}`);
      const targetPath = path.join(serverDir, 'plugins', testName);
      assert.strictEqual(fs.existsSync(targetPath), true);
      assert.strictEqual(JarValidator.validateZipSignature(targetPath), true);
    });

    it('CS-E2E-SPIG-04: Полнота метаданных поиска Spiget', async () => {
      const searchRes = await client.searchMods('Vault', 'spigot');
      assert.strictEqual(searchRes.ok, true);
      const items = Array.isArray(searchRes.data)
        ? searchRes.data
        : searchRes.data?.items || [];
      assert.ok(items.length > 0, 'Expected at least one Spiget search result');
      const item = items[0];
      assert.ok(item.id, 'Search item must have id');
      assert.ok(item.title || item.name, 'Search item must have title/name');
    });

    it('CS-E2E-SPIG-05: Удаление плагина Spiget из каталога plugins', async () => {
      const serverDir = await importFreshServer('paper');
      const pluginsDir = path.join(serverDir, 'plugins');
      fs.mkdirSync(pluginsDir, { recursive: true });
      const pluginPath = path.join(pluginsDir, 'ViaVersion.jar');
      fs.writeFileSync(
        pluginPath,
        ServerFixtureBuilder.createZipBuffer({ 'plugin.yml': 'name: ViaVersion\n' })
      );

      const unRes = await client.uninstallModV2('ViaVersion', 'plugin');
      assert.strictEqual(unRes.ok, true);
      assert.strictEqual(fs.existsSync(pluginPath), false);
    });
  });

  // --- ГРУППА 3: HANGAR (5 тестов) ---
  describe('Hangar Downloader (CS-E2E-HANG)', () => {
    it('CS-E2E-HANG-01: Скачивание официального плагина Hangar PaperMC (Chunky)', async () => {
      const serverDir = await importFreshServer('paper');

      const res = await client.installModV2({
        id: 'hangar-Chunky',
        projectId: 'Chunky',
        type: 'plugin',
        source: 'hangar',
        customName: 'Chunky-1.4.28.jar',
      });

      assert.strictEqual(res.ok, true, `Hangar install failed: ${JSON.stringify(res.data)}`);
      const pluginPath = path.join(serverDir, 'plugins', 'Chunky-1.4.28.jar');
      assert.strictEqual(fs.existsSync(pluginPath), true);
      assert.strictEqual(JarValidator.validateFileSize(pluginPath, 2048), true);
      assert.strictEqual(JarValidator.validateZipSignature(pluginPath), true);
    });

    it('CS-E2E-HANG-02: Проверка контрольной суммы SHA-256 Hangar', async () => {
      const serverDir = await importFreshServer('paper');

      const res = await client.installModV2({
        id: 'hangar-Chunky',
        projectId: 'Chunky',
        type: 'plugin',
        source: 'hangar',
        customName: 'Chunky-sha256.jar',
      });

      assert.strictEqual(res.ok, true);
      const pluginPath = path.join(serverDir, 'plugins', 'Chunky-sha256.jar');
      assert.strictEqual(
        JarValidator.getFileHash(pluginPath, 'sha256'),
        mockHttp.hashes.hangarPaperSha256
      );
    });

    it('CS-E2E-HANG-03: Приоритет платформы PAPER при мультиплатформенных релизах', async () => {
      const serverDir = await importFreshServer('paper');

      const res = await client.installModV2({
        id: 'hangar-Chunky',
        projectId: 'Chunky',
        type: 'plugin',
        source: 'hangar',
        customName: 'Chunky-priority.jar',
      });

      assert.strictEqual(res.ok, true);
      const reqPaths = mockHttp.getRecordedRequests().map((r) => r.path);
      assert.ok(
        reqPaths.some((p) => p.includes('PAPER')),
        `Expected PAPER artifact to be selected over VELOCITY/WATERFALL. Requests: ${JSON.stringify(reqPaths)}`
      );
      assert.strictEqual(
        reqPaths.some((p) => p.includes('VELOCITY')),
        false,
        'VELOCITY artifact must not be downloaded when PAPER is available'
      );
      assert.strictEqual(
        fs.existsSync(path.join(serverDir, 'plugins', 'Chunky-priority.jar')),
        true
      );
    });

    it('CS-E2E-HANG-04: Валидация минимального размера (отклонение tiny payload)', async () => {
      const serverDir = await importFreshServer('paper');

      const res = await client.installModV2({
        id: 'tiny-artifact',
        type: 'plugin',
        source: 'hangar',
        customName: 'tiny.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/tiny.jar`,
      });

      assert.strictEqual(res.ok, false, '4-byte tiny payload must be rejected');
      assert.strictEqual(fs.existsSync(path.join(serverDir, 'plugins', 'tiny.jar')), false);
    });

    it('CS-E2E-HANG-05: Получение карточки проекта Hangar через API', async () => {
      const searchRes = await client.searchMods('Chunky', 'hangar');
      assert.strictEqual(searchRes.ok, true);
      const items = Array.isArray(searchRes.data)
        ? searchRes.data
        : searchRes.data?.items || [];
      assert.ok(
        items.some((item: any) => String(item.title || item.name).includes('Chunky')),
        `Expected Chunky in Hangar search results: ${JSON.stringify(searchRes.data)}`
      );

      const detailRes = await client.getModDetails('hangar-Chunky');
      assert.strictEqual(detailRes.ok, true);
      assert.strictEqual(detailRes.data?.title || detailRes.data?.name, 'Chunky');
      assert.ok(detailRes.data?.description);
    });
  });

  // --- ГРУППА 4: RESILIENT HTTP & REDIRECTS (5 тестов) ---
  describe('Resilient Downloader & HTTP Transport (CS-E2E-CURL)', () => {
    it('CS-E2E-CURL-01: Следование цепочке 302 редиректов при загрузке JAR', async () => {
      const serverDir = await importFreshServer('paper');

      const res = await client.installModV2({
        id: 'redirect-chain-plugin',
        type: 'plugin',
        source: 'spigot',
        customName: 'redirected-plugin.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/redirect-chain`,
      });

      assert.strictEqual(res.ok, true, `Redirect chain download failed: ${JSON.stringify(res.data)}`);
      const targetPath = path.join(serverDir, 'plugins', 'redirected-plugin.jar');
      assert.strictEqual(fs.existsSync(targetPath), true);
      assert.strictEqual(JarValidator.validateZipSignature(targetPath), true);
    });

    it('CS-E2E-CURL-02: Загрузка JAR с URL-кодированными символами', async () => {
      const serverDir = await importFreshServer('vanilla');

      const res = await client.installModV2({
        id: 'encoded-mod',
        type: 'mod',
        source: 'modrinth',
        customName: 'lithium-encoded.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/modrinth/lithium-fabric-0.12.1%2Bmc1.20.4.jar`,
      });

      assert.strictEqual(res.ok, true);
      const targetPath = path.join(serverDir, 'mods', 'lithium-encoded.jar');
      assert.strictEqual(JarValidator.validateFileSize(targetPath, 2048), true);
      assert.strictEqual(JarValidator.validateZipSignature(targetPath), true);
    });

    it('CS-E2E-CURL-03: Передача заголовка User-Agent при скачивании', async () => {
      await importFreshServer('vanilla');

      const res = await client.installModV2({
        id: 'ua-check-mod',
        type: 'mod',
        source: 'modrinth',
        customName: 'ua-mod.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/valid-mod.jar`,
      });

      assert.strictEqual(res.ok, true);
      const cdnReq = mockHttp
        .getRecordedRequests()
        .find((r) => r.path === '/cdn/valid-mod.jar');
      assert.ok(cdnReq, 'Expected request to /cdn/valid-mod.jar');
      assert.ok(cdnReq.headers['user-agent'], 'Download request must include User-Agent header');
    });

    it('CS-E2E-CURL-04: Перезапись частичного/битого файла при повторной загрузке', async () => {
      const serverDir = await importFreshServer('paper');
      const pluginsDir = path.join(serverDir, 'plugins');
      fs.mkdirSync(pluginsDir, { recursive: true });
      const targetPath = path.join(pluginsDir, 'partially-downloaded.jar');
      fs.writeFileSync(targetPath, 'incomplete corrupted data');

      const res = await client.installModV2({
        id: 'repair-plugin',
        type: 'plugin',
        source: 'spigot',
        customName: 'partially-downloaded.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/valid-plugin.jar`,
      });

      assert.strictEqual(res.ok, true);
      assert.strictEqual(JarValidator.validateZipSignature(targetPath), true);
      assert.strictEqual(JarValidator.validateFileSize(targetPath, 2048), true);
    });

    it('CS-E2E-CURL-05: Корректная обработка HTTP 500 без оставления мусора на диске', async () => {
      const serverDir = await importFreshServer('vanilla');

      const res = await client.installModV2({
        id: 'failing-mod',
        type: 'mod',
        source: 'modrinth',
        customName: 'fail.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/error/500`,
      });

      assert.strictEqual(res.ok, false, 'HTTP 500 must fail cleanly');
      assert.strictEqual(fs.existsSync(path.join(serverDir, 'mods', 'fail.jar')), false);
      const health = await client.getHealth();
      assert.strictEqual(health.status, 200);
    });
  });

  // --- ГРУППА 5: MKDIR AUTO-CREATION & PATH SAFETY (5 тестов) ---
  describe('Directory Auto-Creation & Path Safety (CS-E2E-MKDIR)', () => {
    it('CS-E2E-MKDIR-01: Автосоздание папки plugins при скачивании', async () => {
      const serverDir = await importFreshServer('vanilla');
      const pluginsDir = path.join(serverDir, 'plugins');
      assert.strictEqual(fs.existsSync(pluginsDir), false);

      const res = await client.installModV2({
        id: 'auto-mkdir-plugin',
        type: 'plugin',
        source: 'spigot',
        customName: 'auto-plugin.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/valid-plugin.jar`,
      });

      assert.strictEqual(res.ok, true);
      assert.strictEqual(fs.existsSync(pluginsDir), true);
      assert.strictEqual(fs.existsSync(path.join(pluginsDir, 'auto-plugin.jar')), true);
    });

    it('CS-E2E-MKDIR-02: Автосоздание папки mods при скачивании', async () => {
      const serverDir = await importFreshServer('vanilla');
      const modsDir = path.join(serverDir, 'mods');
      assert.strictEqual(fs.existsSync(modsDir), false);

      const res = await client.installModV2({
        id: 'auto-mkdir-mod',
        type: 'mod',
        source: 'modrinth',
        customName: 'auto-mod.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/valid-mod.jar`,
      });

      assert.strictEqual(res.ok, true);
      assert.strictEqual(fs.existsSync(modsDir), true);
      assert.strictEqual(fs.existsSync(path.join(modsDir, 'auto-mod.jar')), true);
    });

    it('CS-E2E-MKDIR-03: Изоляция автосоздания папок при переключении серверов', async () => {
      const dirA = await importFreshServer('vanilla');
      const dirB = await importFreshServer('paper');

      const resB = await client.installModV2({
        id: 'plugin-b',
        type: 'plugin',
        source: 'hangar',
        customName: 'only-in-b.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/valid-plugin.jar`,
      });

      assert.strictEqual(resB.ok, true);
      assert.strictEqual(fs.existsSync(path.join(dirB, 'plugins', 'only-in-b.jar')), true);
      assert.strictEqual(fs.existsSync(path.join(dirA, 'plugins', 'only-in-b.jar')), false);
    });

    it('CS-E2E-MKDIR-04: Идемпотентность при уже существующей папке plugins', async () => {
      const serverDir = await importFreshServer('paper');
      const pluginsDir = path.join(serverDir, 'plugins');
      fs.mkdirSync(pluginsDir, { recursive: true });
      fs.writeFileSync(path.join(pluginsDir, 'existing.txt'), 'keep me');

      const res = await client.installModV2({
        id: 'second-plugin',
        type: 'plugin',
        source: 'hangar',
        customName: 'second.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/valid-plugin.jar`,
      });

      assert.strictEqual(res.ok, true);
      assert.strictEqual(fs.readFileSync(path.join(pluginsDir, 'existing.txt'), 'utf8'), 'keep me');
      assert.strictEqual(fs.existsSync(path.join(pluginsDir, 'second.jar')), true);
    });

    it('CS-E2E-MKDIR-05: Блокировка попыток выхода за пределы папки сервера (Path Traversal)', async () => {
      const serverDir = await importFreshServer('paper');

      await client.installModV2({
        id: 'traversal-test',
        type: 'plugin',
        source: 'spigot',
        customName: '../../malicious.jar',
        downloadUrl: `${mockHttp.baseUrl}/cdn/valid-plugin.jar`,
      });

      assert.strictEqual(
        fs.existsSync(path.join(serverDir, 'malicious.jar')),
        false,
        'File must never escape plugins/ into serverDir'
      );
      assert.strictEqual(
        fs.existsSync(path.join(path.dirname(serverDir), 'malicious.jar')),
        false,
        'File must never escape above serverDir'
      );
    });
  });
});
