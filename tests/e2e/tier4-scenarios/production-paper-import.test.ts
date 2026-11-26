import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { TestClient } from '../helpers/test-client.js';

describe('Tier 4: Production PaperMC Import Scenario (CS-E2E-T4-01)', () => {
  const client = new TestClient();
  const createdDirs: string[] = [];

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop();
      if (dir) ServerFixtureBuilder.cleanup(dir);
    }
  });

  it('CS-E2E-T4-01: Полный импорт реального промышленного сервера PaperMC (3 мира, 5 плагинов, операторы, whitelist, баны, EULA)', async () => {
    // 1. Создаем полный производственный стенд
    const prodServerDir = ServerFixtureBuilder.createProductionPaperFixture();
    createdDirs.push(prodServerDir);

    // 2. Сканирование папки через API
    const scanRes = await client.scanFolder(prodServerDir);
    assert.strictEqual(scanRes.ok, true, `Сканирование должно пройти успешно: ${JSON.stringify(scanRes.data)}`);

    const serverInfo = scanRes.data?.server || scanRes.data;
    assert.ok(serverInfo, 'Данные о сервере должны быть получены');

    // Проверка автодетекции ядра
    assert.strictEqual(serverInfo.software, 'paper', 'Ядро должно определяться как Paper');
    assert.strictEqual(serverInfo.version, '1.20.4', 'Версия ядра должна быть 1.20.4');
    assert.strictEqual(serverInfo.jarName, 'paper-1.20.4-496.jar');

    // Проверка настроек сети и MOTD
    assert.strictEqual(serverInfo.port, 25590, 'Порт должен соответствовать server.properties (25590)');
    assert.strictEqual(serverInfo.motd, 'Production CraftSphere Network');

    // Проверка миров (3 мира: world, world_nether, world_the_end)
    assert.strictEqual(serverInfo.worldsCount, 3, 'Должно быть обнаружено ровно 3 мира');
    assert.ok(serverInfo.worlds?.includes('world'));
    assert.ok(serverInfo.worlds?.includes('world_nether'));
    assert.ok(serverInfo.worlds?.includes('world_the_end'));

    // Проверка плагинов (5 плагинов: ViaVersion, LuckPerms, Vault, Essentials, WorldEdit)
    assert.strictEqual(serverInfo.pluginsCount, 5, 'Должно быть обнаружено ровно 5 плагинов');

    // Проверка списков игроков
    assert.strictEqual(serverInfo.opsCount, 3, 'Должно быть найдено 3 оператора');
    assert.strictEqual(serverInfo.whitelistCount, 10, 'В whitelist должно быть 10 игроков');

    // Проверка статуса EULA
    assert.strictEqual(serverInfo.hasEula, true, 'Файл eula.txt должен быть обнаружен');
    assert.strictEqual(serverInfo.eulaAccepted, true, 'EULA должна быть принята (eula=true)');

    // 3. Выполняем реальный импорт сервера в профили CraftSphere
    const importRes = await client.importFolder(prodServerDir, 'Paper Production Enterprise');
    assert.strictEqual(importRes.ok, true);
    assert.strictEqual(importRes.data?.success, true);

    const imported = importRes.data?.server;
    assert.ok(imported?.id);
    assert.strictEqual(imported.name, 'Paper Production Enterprise');
    assert.strictEqual(imported.isCurrent, true);
  });
});
