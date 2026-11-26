import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { TestClient } from '../helpers/test-client.js';

describe('Tier 3: Server Switching & Data Isolation (CS-E2E-T3-02)', () => {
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

  it('CS-E2E-T3-02: Изоляция данных игроков и настроек при переключении между серверами Alpha и Beta', async () => {
    // 1. Создаем сервер Alpha (порт 25580, оператор AlphaAdmin)
    const dirAlpha = ServerFixtureBuilder.createSettingsFixture({
      props: { 'server-port': 25580, motd: 'Server Alpha Isolated' },
      ops: [{ uuid: 'uuid-alpha', name: 'AlphaAdmin', level: 4, bypassesPlayerLimit: true }],
      whitelist: [{ uuid: 'uuid-alpha-1', name: 'AlphaPlayer' }],
    });

    // 2. Создаем сервер Beta (порт 25585, оператор BetaAdmin)
    const dirBeta = ServerFixtureBuilder.createSettingsFixture({
      props: { 'server-port': 25585, motd: 'Server Beta Isolated' },
      ops: [{ uuid: 'uuid-beta', name: 'BetaAdmin', level: 4, bypassesPlayerLimit: true }],
      whitelist: [{ uuid: 'uuid-beta-1', name: 'BetaPlayer' }],
    });

    createdDirs.push(dirAlpha, dirBeta);

    // 3. Импортируем оба сервера
    const resAlpha = await client.importFolder(dirAlpha, 'Server Alpha');
    assert.strictEqual(resAlpha.ok, true);
    const serverAlphaId = resAlpha.data?.server?.id;
    assert.ok(serverAlphaId);

    const resBeta = await client.importFolder(dirBeta, 'Server Beta');
    assert.strictEqual(resBeta.ok, true);
    const serverBetaId = resBeta.data?.server?.id;
    assert.ok(serverBetaId);

    // 4. Проверяем состояние текущего сервера (Beta)
    const betaProps = await client.getServerProperties();
    assert.strictEqual(betaProps.ok, true, 'Запрос свойств сервера Beta должен быть успешным');
    const betaPort = betaProps.data?.['server-port'] ?? betaProps.data?.properties?.['server-port'];
    assert.strictEqual(String(betaPort), '25585', 'Порт активного сервера Beta обязан быть 25585');

    // 5. Переключаемся обратно на сервер Alpha через реальный API
    const switchRes = await client.switchServer(serverAlphaId);
    assert.strictEqual(
      switchRes.ok,
      true,
      `Переключение на сервер Alpha должно завершиться успешно: ${JSON.stringify(switchRes.data)}`
    );
    assert.strictEqual(switchRes.data?.currentServerId, serverAlphaId);

    // 6. Проверяем изоляцию: после переключения на Alpha данные Beta не должны протекать
    const alphaProps = await client.getServerProperties();
    assert.strictEqual(alphaProps.ok, true, 'Запрос свойств сервера Alpha должен быть успешным');
    const alphaPort = alphaProps.data?.['server-port'] ?? alphaProps.data?.properties?.['server-port'];
    assert.strictEqual(String(alphaPort), '25580', 'Порт активного сервера Alpha обязан быть 25580');
    assert.notStrictEqual(String(alphaPort), '25585', 'Порт сервера Beta не должен протекать в Alpha');

    // 7. Проверяем изоляцию списка операторов
    const playersRes = await client.getPlayers();
    assert.strictEqual(playersRes.ok, true, 'Запрос списка игроков должен быть успешным');
    const ops = playersRes.data?.ops || [];
    assert.ok(
      ops.some((op: any) => op.name === 'AlphaAdmin'),
      'Список операторов должен содержать оператора AlphaAdmin сервера Alpha'
    );
    assert.strictEqual(
      ops.some((op: any) => op.name === 'BetaAdmin'),
      false,
      'Оператор BetaAdmin сервера Beta не должен присутствовать в сервере Alpha'
    );
  });
});
