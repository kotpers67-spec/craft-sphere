import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { TestClient } from '../helpers/test-client.js';

describe('Tier 1: Deep Plugin Parsing (CS-E2E-PLG)', () => {
  const client = new TestClient();
  const createdDirs: string[] = [];

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop();
      if (dir) ServerFixtureBuilder.cleanup(dir);
    }
  });

  it('E2E-PLG-01: Bukkit/Spigot плагин (plugin.yml)', async () => {
    const dir = ServerFixtureBuilder.createFixtureWithPlugins([
      {
        filename: 'worldedit-bukkit-7.2.15.jar',
        pluginYml: {
          name: 'WorldEdit',
          version: '7.2.15',
          main: 'com.sk89q.worldedit.bukkit.WorldEditPlugin',
          author: 'sk89q',
          description: 'In-game Minecraft map editor',
        },
      },
    ]);
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.pluginsCount, 1, 'Должен быть обнаружен 1 активный плагин');
    assert.ok(
      server.plugins?.some((p: any) =>
        typeof p === 'string' ? p.toLowerCase().includes('worldedit') : p.name === 'WorldEdit'
      ),
      'Плагин WorldEdit должен присутствовать в списке'
    );
  });

  it('E2E-PLG-02: Paper-специфичный плагин (paper-plugin.yml)', async () => {
    const dir = ServerFixtureBuilder.createFixtureWithPlugins([
      {
        filename: 'folialib-0.3.1.jar',
        pluginYml: {
          name: 'FoliaLib',
          version: '0.3.1',
          'api-version': '1.20',
          main: 'com.tcoded.folialib.FoliaLib',
        },
        isPaper: true,
      },
    ]);
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.pluginsCount, 1);
    assert.ok(
      server.plugins?.some((p: any) =>
        typeof p === 'string' ? p.toLowerCase().includes('folialib') : p.name === 'FoliaLib'
      )
    );
  });

  it('E2E-PLG-03: Плагин с несколькими авторами и зависимостями', async () => {
    const dir = ServerFixtureBuilder.createFixtureWithPlugins([
      {
        filename: 'essentialsx-2.20.1.jar',
        pluginYml: {
          name: 'Essentials',
          version: '2.20.1',
          main: 'com.earth2me.essentials.Essentials',
          authors: ['zenexer', 'epicsquid', 'md_5'],
          depend: ['Vault'],
          softdepend: ['ProtocolLib'],
        },
      },
    ]);
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.pluginsCount, 1);
    assert.ok(
      server.plugins?.some((p: any) =>
        typeof p === 'string' ? p.toLowerCase().includes('essentials') : p.name === 'Essentials'
      )
    );
  });

  it('E2E-PLG-04: Отключенные плагины (.jar.disabled)', async () => {
    const dir = ServerFixtureBuilder.createPaperFixture();
    createdDirs.push(dir);

    const pluginsDir = path.join(dir, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });

    // Активный плагин
    fs.writeFileSync(
      path.join(pluginsDir, 'ActivePlugin.jar'),
      ServerFixtureBuilder.createZipBuffer({ 'plugin.yml': 'name: ActivePlugin\nversion: 1.0.0\n' })
    );

    // Отключенный плагин (.disabled)
    fs.writeFileSync(
      path.join(pluginsDir, 'OldPlugin.jar.disabled'),
      ServerFixtureBuilder.createZipBuffer({ 'plugin.yml': 'name: OldPlugin\nversion: 0.9.0\n' })
    );

    // Дополнительный текстовый мусор
    fs.writeFileSync(path.join(pluginsDir, 'notes.txt'), 'Disabled plugin notes');

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.pluginsCount, 1, 'Только активный JAR без .disabled учитывается в pluginsCount');
  });

  it('E2E-PLG-05: Обфусцированный / комплексный JAR плагина', async () => {
    const dir = ServerFixtureBuilder.createPaperFixture();
    createdDirs.push(dir);

    const pluginsDir = path.join(dir, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });

    // Плагин со сложной внутренней структурой (подпапки, нативные файлы .dll/.so)
    const complexJar = ServerFixtureBuilder.createZipBuffer({
      'plugin.yml': 'name: ComplexSecurityPlugin\nversion: 3.1.0\nmain: org.sec.Main\n',
      'native/win64/security.dll': Buffer.alloc(512),
      'META-INF/maven/org.sec/plugin/pom.properties': 'version=3.1.0\n',
    });

    fs.writeFileSync(path.join(pluginsDir, 'ComplexSecurityPlugin.jar'), complexJar);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.pluginsCount, 1, 'Комплексный архив успешно прочитан без падения стрима');
  });
});
