import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { TestClient } from '../helpers/test-client.js';

describe('Tier 1: Server Import (CS-E2E-IMP)', () => {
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

  it('E2E-IMP-01: Импорт чистого рабочего Vanilla сервера', async () => {
    const fixtureDir = ServerFixtureBuilder.createVanillaFixture({
      motd: 'Vanilla Clean Server',
      port: 25570,
    });
    createdDirs.push(fixtureDir);

    const res = await client.importFolder(fixtureDir);
    assert.strictEqual(res.ok, true, `Ожидался успешный HTTP статус, получено: ${res.status}`);
    assert.strictEqual(res.data?.success, true, 'Ожидался success: true в теле ответа');

    const server = res.data?.server;
    assert.ok(server, 'Объект server должен присутствовать в ответе');
    assert.ok(server.id, 'У сервера должен быть присвоен id');
    assert.strictEqual(server.software, 'vanilla');
    assert.strictEqual(server.port, 25570);
    assert.strictEqual(server.isCurrent, true, 'Только что импортированный сервер должен быть активным');
  });

  it('E2E-IMP-02: Импорт сервера с кастомным именем', async () => {
    const fixtureDir = ServerFixtureBuilder.createVanillaFixture({
      motd: 'Custom Name Server',
      port: 25571,
    });
    createdDirs.push(fixtureDir);

    const customName = 'Мой Кастомный Сервер Выживания';
    const res = await client.importFolder(fixtureDir, customName);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data?.success, true);

    const server = res.data?.server;
    assert.ok(server);
    assert.strictEqual(server.name, customName, `Ожидалось имя "${customName}", получено: ${server.name}`);
  });

  it('E2E-IMP-03: Последовательный импорт нескольких серверов', async () => {
    const dirA = ServerFixtureBuilder.createVanillaFixture({
      motd: 'Server Alpha',
      port: 25572,
    });
    const dirB = ServerFixtureBuilder.createVanillaFixture({
      motd: 'Server Beta',
      port: 25573,
    });
    createdDirs.push(dirA, dirB);

    const resA = await client.importFolder(dirA, 'Server Alpha');
    assert.strictEqual(resA.ok, true);
    const serverA = resA.data?.server;
    assert.ok(serverA?.id);

    const resB = await client.importFolder(dirB, 'Server Beta');
    assert.strictEqual(resB.ok, true);
    const serverB = resB.data?.server;
    assert.ok(serverB?.id);

    assert.notStrictEqual(serverA.id, serverB.id, 'Идентификаторы серверов должны быть уникальными');
    assert.strictEqual(serverB.isCurrent, true, 'Последний импортированный сервер должен быть текущим');
  });

  it('E2E-IMP-04: Импорт сервера с существующим craftsphere-server.json', async () => {
    const fixtureDir = ServerFixtureBuilder.createTempDir('cs-manifest-');
    createdDirs.push(fixtureDir);

    // Создаем кастомный манифест
    const customManifest = {
      software: 'purpur',
      version: '1.20.4',
      jarName: 'custom-core.jar',
      port: 25580,
    };
    fs.writeFileSync(
      path.join(fixtureDir, 'craftsphere-server.json'),
      JSON.stringify(customManifest, null, 2),
      'utf8'
    );
    // Добавляем минимальный jar и properties
    fs.writeFileSync(path.join(fixtureDir, 'custom-core.jar'), ServerFixtureBuilder.createZipBuffer({}));
    fs.writeFileSync(path.join(fixtureDir, 'server.properties'), 'server-port=25580\nmotd=Purpur Manifest\n');

    const res = await client.importFolder(fixtureDir);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data?.success, true);

    const server = res.data?.server;
    assert.strictEqual(server.software, 'purpur', 'ПО должно быть считано из манифеста craftsphere-server.json');
    assert.strictEqual(server.version, '1.20.4', 'Версия должна быть считана из манифеста');
  });

  it('E2E-IMP-05: Переключение активного профиля после импорта', async () => {
    const dir1 = ServerFixtureBuilder.createVanillaFixture({ motd: 'Server 1', port: 25574 });
    const dir2 = ServerFixtureBuilder.createVanillaFixture({ motd: 'Server 2', port: 25575 });
    createdDirs.push(dir1, dir2);

    const res1 = await client.importFolder(dir1, 'Server 1');
    const res2 = await client.importFolder(dir2, 'Server 2');
    assert.ok(res1.data?.server?.id);
    assert.ok(res2.data?.server?.id);

    // Переключаем обратно на Server 1
    const switchRes = await client.switchServer(res1.data.server.id);
    // Переключение возвращает статус 200 или обновленный статус
    assert.ok(switchRes.status === 200 || switchRes.status === 204 || switchRes.ok);
  });
});
