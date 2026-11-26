import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { TestClient } from '../helpers/test-client.js';

describe('Tier 1: Core & Version Autodetection (CS-E2E-COR)', () => {
  const client = new TestClient();
  const createdDirs: string[] = [];

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop();
      if (dir) ServerFixtureBuilder.cleanup(dir);
    }
  });

  it('E2E-COR-01: Детекция Paper', async () => {
    const dir = ServerFixtureBuilder.createPaperFixture({ version: '1.20.4', build: '380' });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.software, 'paper', 'ПО сервера должно быть распознано как paper');
    assert.strictEqual(server.version, '1.20.4', 'Версия сервера должна быть 1.20.4');
    assert.ok(server.jarName?.includes('paper'), 'Имя JAR должно содержать paper');
  });

  it('E2E-COR-02: Детекция Purpur', async () => {
    const dir = ServerFixtureBuilder.createPurpurFixture({ version: '1.20.2', build: '2050' });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.software, 'purpur', 'ПО сервера должно быть purpur');
    assert.strictEqual(server.version, '1.20.2');
    assert.ok(server.jarName?.includes('purpur'));
  });

  it('E2E-COR-03: Детекция Spigot', async () => {
    const dir = ServerFixtureBuilder.createSpigotFixture({ version: '1.20.1' });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.software, 'spigot', 'ПО сервера должно быть распознано как spigot');
    assert.strictEqual(server.version, '1.20.1');
  });

  it('E2E-COR-04: Детекция Fabric', async () => {
    const dir = ServerFixtureBuilder.createFabricFixture({ mcVersion: '1.20.4', loaderVersion: '0.15.7' });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.software, 'fabric', 'ПО сервера должно быть fabric');
    assert.strictEqual(server.version, '1.20.4');
  });

  it('E2E-COR-05: Детекция Forge', async () => {
    const dir = ServerFixtureBuilder.createForgeFixture({ mcVersion: '1.20.1', forgeVersion: '47.2.0' });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.software, 'forge', 'ПО сервера должно быть forge');
    assert.strictEqual(server.version, '1.20.1');
  });

  it('E2E-COR-06: Детекция NeoForge', async () => {
    const dir = ServerFixtureBuilder.createNeoForgeFixture({ version: '20.4.80-beta' });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.software, 'neoforge', 'ПО сервера должно быть neoforge');
    assert.ok(server.version?.startsWith('20.4'), 'Версия NeoForge должна начинаться с 20.4');
  });

  it('E2E-COR-07: Детекция Vanilla', async () => {
    const dir = ServerFixtureBuilder.createVanillaFixture({ version: '1.20.4' });
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.software, 'vanilla', 'ПО сервера должно быть vanilla');
    assert.strictEqual(server.version, '1.20.4');
  });
});
