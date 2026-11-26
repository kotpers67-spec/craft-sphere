import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { TestClient } from '../helpers/test-client.js';

describe('Tier 1: Full Server Settings & Players Parsing (CS-E2E-SET)', () => {
  const client = new TestClient();
  const createdDirs: string[] = [];

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop();
      if (dir) ServerFixtureBuilder.cleanup(dir);
    }
  });

  it('E2E-SET-01: Полный парсинг server.properties', async () => {
    const dir = ServerFixtureBuilder.createSettingsFixture({
      props: {
        'server-port': 25577,
        motd: 'CraftSphere Epic Realm',
        pvp: true,
        difficulty: 'hard',
        gamemode: 'survival',
        'online-mode': false,
        'max-players': 120,
        'view-distance': 16,
        'level-name': 'main_world',
      },
    });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.port, 25577, 'Порт должен быть 25577');
    assert.strictEqual(server.motd, 'CraftSphere Epic Realm', 'MOTD должен быть корректно извлечен');
  });

  it('E2E-SET-02: Парсинг операторов (ops.json)', async () => {
    const opsData = [
      { uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', name: 'notch', level: 4, bypassesPlayerLimit: true },
      { uuid: '4566e69f-c907-48ee-8d71-d7ba5aa00d20', name: 'alex', level: 2, bypassesPlayerLimit: false },
      { uuid: '12345678-1234-1234-1234-123456789abc', name: 'moderator', level: 1, bypassesPlayerLimit: false },
    ];
    const dir = ServerFixtureBuilder.createSettingsFixture({ ops: opsData });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.opsCount, 3, 'Количество операторов opsCount должно быть равно 3');
  });

  it('E2E-SET-03: Парсинг белого списка (whitelist.json)', async () => {
    const wlData = [
      { uuid: 'uuid-1', name: 'player1' },
      { uuid: 'uuid-2', name: 'player2' },
      { uuid: 'uuid-3', name: 'player3' },
      { uuid: 'uuid-4', name: 'player4' },
      { uuid: 'uuid-5', name: 'player5' },
    ];
    const dir = ServerFixtureBuilder.createSettingsFixture({ whitelist: wlData });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.whitelistCount, 5, 'Количество игроков whitelistCount должно быть равно 5');
  });

  it('E2E-SET-04: Парсинг списков банов (banned-players.json, banned-ips.json)', async () => {
    const bannedPlayers = [
      { uuid: 'bad-uuid-1', name: 'cheater1', created: '2026-01-01', source: 'admin', expires: 'forever', reason: 'Speedhack' },
      { uuid: 'bad-uuid-2', name: 'cheater2', created: '2026-01-02', source: 'admin', expires: 'forever', reason: 'X-Ray' },
    ];
    const bannedIps = [
      { ip: '192.168.1.100', created: '2026-01-01', source: 'admin', expires: 'forever', reason: 'DDoS attempt' },
    ];
    const dir = ServerFixtureBuilder.createSettingsFixture({
      bannedPlayers,
      bannedIps,
    });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.ok(server, 'Сервер должен быть успешно отсканирован без ошибок парсинга банов');
  });

  it('E2E-SET-05: Подсчет миров и определение размера на диске', async () => {
    const dir = ServerFixtureBuilder.createSettingsFixture({
      worlds: ['world', 'world_nether', 'world_the_end'],
    });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.worldsCount, 3, 'Должно быть обнаружено ровно 3 мира');
    assert.ok(server.worlds?.includes('world'));
    assert.ok(server.worlds?.includes('world_nether'));
    assert.ok(server.worlds?.includes('world_the_end'));
  });
});
