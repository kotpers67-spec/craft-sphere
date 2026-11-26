import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { TestClient } from '../helpers/test-client.js';

describe('Tier 1: Deep Mod Parsing (CS-E2E-MOD)', () => {
  const client = new TestClient();
  const createdDirs: string[] = [];

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop();
      if (dir) ServerFixtureBuilder.cleanup(dir);
    }
  });

  it('E2E-MOD-01: Парсинг Fabric мода (fabric.mod.json)', async () => {
    const dir = ServerFixtureBuilder.createFixtureWithMods([
      {
        filename: 'sodium-fabric-0.5.8.jar',
        manifest: {
          schemaVersion: 1,
          id: 'sodium',
          name: 'Sodium',
          version: '0.5.8',
          environment: '*',
          authors: ['jellysquid3'],
          description: 'Modern rendering engine for Minecraft',
        },
        type: 'fabric',
      },
    ]);
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.modsCount, 1, 'Должен быть обнаружен 1 активный мод');
    assert.ok(
      server.mods?.some((m: any) => (typeof m === 'string' ? m.includes('sodium') : m.id === 'sodium' || m.name === 'Sodium')),
      'Мод Sodium должен присутствовать в списке модов'
    );
  });

  it('E2E-MOD-02: Парсинг Forge мода (mods.toml)', async () => {
    const dir = ServerFixtureBuilder.createFixtureWithMods([
      {
        filename: 'create-1.20.1-0.5.1.f.jar',
        manifest: {
          modId: 'create',
          version: '0.5.1.f',
          displayName: 'Create',
          authors: 'simibubi',
        },
        type: 'forge',
      },
    ]);
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.modsCount, 1);
    assert.ok(
      server.mods?.some((m: any) => (typeof m === 'string' ? m.includes('create') : m.id === 'create' || m.name === 'Create')),
      'Мод Create должен быть обнаружен'
    );
  });

  it('E2E-MOD-03: Парсинг Legacy Forge мода (mcmod.info)', async () => {
    const dir = ServerFixtureBuilder.createFixtureWithMods([
      {
        filename: 'ironchest-1.12.2-7.0.72.847.jar',
        manifest: {
          modid: 'ironchest',
          name: 'Iron Chest',
          version: '1.12.2-7.0.72.847',
          authorList: ['progwml6'],
        },
        type: 'legacy',
      },
    ]);
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.modsCount, 1);
    assert.ok(
      server.mods?.some((m: any) => (typeof m === 'string' ? m.includes('ironchest') : m.id === 'ironchest' || m.name === 'Iron Chest'))
    );
  });

  it('E2E-MOD-04: Мультимодовый JAR (Jar-in-Jar в Fabric)', async () => {
    const dir = ServerFixtureBuilder.createVanillaFixture();
    createdDirs.push(dir);

    const modsDir = path.join(dir, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });

    // Создаем вложенный JAR
    const nestedJar = ServerFixtureBuilder.createZipBuffer({
      'fabric.mod.json': JSON.stringify({ id: 'fabric-api-base', name: 'Fabric API Base', version: '0.4.31' }),
    });

    // Создаем внешний JAR, включающий вложенный jar в META-INF/jars
    const rootJar = ServerFixtureBuilder.createZipBuffer({
      'fabric.mod.json': JSON.stringify({
        id: 'fabric-api',
        name: 'Fabric API',
        version: '0.96.11',
        jars: [{ file: 'META-INF/jars/fabric-api-base.jar' }],
      }),
      'META-INF/jars/fabric-api-base.jar': nestedJar,
    });

    fs.writeFileSync(path.join(modsDir, 'fabric-api-0.96.11.jar'), rootJar);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.modsCount, 1, 'Внешний мультимод должен распознаваться как 1 мод без краша');
  });

  it('E2E-MOD-05: Отключенные моды и игнорирование мусора', async () => {
    const dir = ServerFixtureBuilder.createVanillaFixture();
    createdDirs.push(dir);

    const modsDir = path.join(dir, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });

    // Активный мод
    fs.writeFileSync(
      path.join(modsDir, 'active-mod.jar'),
      ServerFixtureBuilder.createZipBuffer({ 'fabric.mod.json': JSON.stringify({ id: 'active', name: 'Active' }) })
    );

    // Отключенный мод (.disabled)
    fs.writeFileSync(
      path.join(modsDir, 'disabled-mod.jar.disabled'),
      ServerFixtureBuilder.createZipBuffer({ 'fabric.mod.json': JSON.stringify({ id: 'disabled', name: 'Disabled' }) })
    );

    // Текстовый файл и подпапка
    fs.writeFileSync(path.join(modsDir, 'README.txt'), 'Put mods here');
    fs.mkdirSync(path.join(modsDir, '1.20.4'), { recursive: true });

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.modsCount, 1, 'Учитываются только активные JAR файлы (modsCount === 1)');
  });
});
