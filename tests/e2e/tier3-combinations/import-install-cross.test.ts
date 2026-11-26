import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { JarValidator } from '../helpers/jar-validator.js';
import { TestClient } from '../helpers/test-client.js';

describe('Tier 3: Cross-Feature Combinations (CS-E2E-T3-01)', () => {
  const client = new TestClient();
  const createdDirs: string[] = [];

  before(() => {
    TestClient.snapshotServersConfig();
  });

  after(() => {
    TestClient.restoreServersConfig();
  });

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop();
      if (dir) ServerFixtureBuilder.cleanup(dir);
    }
  });

  it('CS-E2E-T3-01: Кросс-сценарий «Импорт сервера -> Установка плагина в его папку»', async () => {
    // 1. Создаем изолированную тестовую папку сервера
    const customServerDir = ServerFixtureBuilder.createPaperFixture({
      motd: 'T3 Target Server',
      port: 25588,
    });
    createdDirs.push(customServerDir);

    const targetPluginsDir = path.join(customServerDir, 'plugins');
    fs.mkdirSync(targetPluginsDir, { recursive: true });

    // 2. Импортируем сервер через API
    const importRes = await client.importFolder(customServerDir, 'T3 Imported Server');
    assert.strictEqual(importRes.ok, true, `Импорт должен быть успешен: ${JSON.stringify(importRes.data)}`);
    assert.strictEqual(importRes.data?.success, true);

    const importedServer = importRes.data?.server;
    assert.ok(importedServer?.id);

    // 3. Устанавливаем плагин через API
    const installRes = await client.installMod('spigot-19254', 'plugin', 'spigot');
    assert.strictEqual(
      installRes.ok,
      true,
      `Установка плагина через API должна завершиться успехом: ${JSON.stringify(installRes.data)}`
    );
    assert.strictEqual(installRes.data?.success, true);

    const files = fs.readdirSync(targetPluginsDir);
    assert.ok(
      files.some((f) => f.toLowerCase().endsWith('.jar')),
      'Файл плагина должен быть записан бэкендом напрямую в папку plugins импортированного сервера'
    );

    const jarFile = files.find((f) => f.toLowerCase().endsWith('.jar'))!;
    const downloadedJar = path.join(targetPluginsDir, jarFile);
    assert.strictEqual(
      JarValidator.validateZipSignature(downloadedJar),
      true,
      'Скачанный файл плагина обязан иметь валидную сигнатуру ZIP'
    );
  });
});
