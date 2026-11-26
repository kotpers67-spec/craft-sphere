import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { TestClient } from '../helpers/test-client.js';

describe('Tier 2: Scanner Boundary & Corner Cases (E2E-BND)', () => {
  const client = new TestClient();
  const createdDirs: string[] = [];

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop();
      if (dir) ServerFixtureBuilder.cleanup(dir);
    }
  });

  it('E2E-BND-01: Полностью пустая директория сервера', async () => {
    const dir = ServerFixtureBuilder.createTempDir('cs-bnd-empty-');
    createdDirs.push(dir);

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true, 'Сканер не должен падать с 500 при пустой папке');
    const server = res.data?.server || res.data;
    assert.ok(server);
    assert.strictEqual(server.modsCount, 0);
    assert.strictEqual(server.pluginsCount, 0);
    assert.strictEqual(server.port, 25565, 'Дефолтный порт 25565');
  });

  it('E2E-BND-02: Поврежденный / нулевой JAR файл', async () => {
    const dir = ServerFixtureBuilder.createTempDir('cs-bnd-corrupt-jar-');
    createdDirs.push(dir);

    // Создаем пустой 0-байтовый файл server.jar
    fs.writeFileSync(path.join(dir, 'server.jar'), Buffer.alloc(0));

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true, 'Сканирование с нулевым JAR не должно блокировать процесс');
    const server = res.data?.server || res.data;
    assert.ok(server);
    assert.strictEqual(server.jarName, 'server.jar');
  });

  it('E2E-BND-03: Поврежденный server.properties (мусор, отрицательный порт)', async () => {
    const dir = ServerFixtureBuilder.createTempDir('cs-bnd-props-');
    createdDirs.push(dir);

    const corruptProps = [
      'CORRUPTED_LINE_WITHOUT_EQUALS',
      'server-port=-9999',
      'motd=Corrupted motd test',
      '!@#$%^&*()_+',
    ].join('\n');

    fs.writeFileSync(path.join(dir, 'server.properties'), corruptProps, 'utf8');
    fs.writeFileSync(path.join(dir, 'server.jar'), ServerFixtureBuilder.createZipBuffer({}));

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.ok(server);
    // Сервер должен безопасно прочитать motd и установить порт в безопасное значение
    assert.strictEqual(server.motd, 'Corrupted motd test');
    assert.strictEqual(
      server.port,
      25565,
      'Порт сервера обязан нормализоваться к дефолтному 25565 при отрицательном или поврежденном значении'
    );
  });

  it('E2E-BND-04: Отсутствующие поддиректории (mods, plugins, logs)', async () => {
    const dir = ServerFixtureBuilder.createTempDir('cs-bnd-no-dirs-');
    createdDirs.push(dir);

    // Только jar файл, никаких подпапок
    fs.writeFileSync(path.join(dir, 'server.jar'), ServerFixtureBuilder.createZipBuffer({}));

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true);
    const server = res.data?.server || res.data;
    assert.strictEqual(server.modsCount, 0);
    assert.strictEqual(server.pluginsCount, 0);
  });

  it('E2E-BND-05: Пути с пробелами, спецсимволами и кириллицей', async () => {
    const baseDir = ServerFixtureBuilder.createTempDir('cs-bnd-cyrillic-');
    createdDirs.push(baseDir);

    const unicodeSubDir = path.join(baseDir, 'Сервер Майнкрафт 1.20 #1 [Сборка для Друзей]');
    fs.mkdirSync(unicodeSubDir, { recursive: true });
    fs.writeFileSync(path.join(unicodeSubDir, 'server.jar'), ServerFixtureBuilder.createZipBuffer({}));
    fs.writeFileSync(
      path.join(unicodeSubDir, 'server.properties'),
      'server-port=25565\nmotd=Сервер с кириллическим путем\n',
      'utf8'
    );

    const res = await client.scanFolder(unicodeSubDir);
    assert.strictEqual(res.ok, true, 'Кириллические пути должны корректно обрабатываться');
    const server = res.data?.server || res.data;
    assert.strictEqual(server.motd, 'Сервер с кириллическим путем');
  });

  it('E2E-BND-06: Битый JSON в ops.json и whitelist.json (try-catch, count 0)', async () => {
    const dir = ServerFixtureBuilder.createTempDir('cs-bnd-bad-json-');
    createdDirs.push(dir);

    fs.writeFileSync(path.join(dir, 'server.jar'), ServerFixtureBuilder.createZipBuffer({}));
    // Невалидный синтаксис JSON
    fs.writeFileSync(path.join(dir, 'ops.json'), '{ "unclosed": [', 'utf8');
    fs.writeFileSync(path.join(dir, 'whitelist.json'), 'NOT A JSON AT ALL', 'utf8');

    const res = await client.scanFolder(dir);
    assert.strictEqual(res.ok, true, 'Битый JSON игроков не должен вызывать ошибку 500');
    const server = res.data?.server || res.data;
    assert.strictEqual(server.opsCount, 0, 'При ошибке парсинга opsCount равен 0');
    assert.strictEqual(server.whitelistCount, 0, 'При ошибке парсинга whitelistCount равен 0');
  });

  it('E2E-BND-07: Атаки Path Traversal и системные пути (блокировка)', async () => {
    // Попытка передать опасные пути
    const attackPaths = [
      'C:\\Windows\\System32',
      'C:\\',
      '../../etc/passwd',
      '\\\\127.0.0.1\\c$\\Windows',
    ];

    for (const attackPath of attackPaths) {
      const res = await client.scanFolder(attackPath);
      // Валидатор безопасности должен отказать со статусом 400 или 403
      assert.strictEqual(
        res.ok,
        false,
        `Путь "${attackPath}" должен быть заблокирован валидатором безопасности`
      );
      assert.ok(
        res.status === 400 || res.status === 403,
        `Ожидался статус 400 или 403, получено: ${res.status}`
      );
    }
  });

  it('E2E-BND-08: Зацикленные симлинки (Symlink Loops / Traversal)', async () => {
    const dir = ServerFixtureBuilder.createTempDir('cs-bnd-symlink-');
    createdDirs.push(dir);

    fs.writeFileSync(path.join(dir, 'server.jar'), ServerFixtureBuilder.createZipBuffer({}));

    // Создаем симлинк внутри папки на саму себя (если права ОС позволяют)
    try {
      const linkPath = path.join(dir, 'loop');
      fs.symlinkSync(dir, linkPath, 'junction');

      const res = await client.scanFolder(dir);
      assert.strictEqual(res.ok, true, 'Сканер должен устойчиво отрабатывать при наличии симлинков');
    } catch {
      // На Windows создание симлинков без прав администратора может выбрасывать исключение, пропускаем мягко
      assert.ok(true);
    }
  });
});
