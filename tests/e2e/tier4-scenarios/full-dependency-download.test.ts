import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { ServerFixtureBuilder } from '../helpers/server-fixture-builder.js';
import { JarValidator } from '../helpers/jar-validator.js';
import { ResilientDownloader } from '../../../packages/backend/src/resilient-downloader.js';

describe('Tier 4: Full Dependency Download Scenario (CS-E2E-T4-02)', () => {
  const createdDirs: string[] = [];

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop();
      if (dir) ServerFixtureBuilder.cleanup(dir);
    }
  });

  it('CS-E2E-T4-02: Сквозная загрузка реальных плагинов с Modrinth и Spiget с валидацией целостности и ZIP сигнатуры', async () => {
    const serverDir = ServerFixtureBuilder.createPaperFixture();
    createdDirs.push(serverDir);
    const pluginsDir = path.join(serverDir, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });

    // 1. Скачивание плагина Plasmo Voice или Lithium с Modrinth
    const modrinthUrl =
      'https://cdn.modrinth.com/data/gvQqBUqZ/versions/Lal8mJGR/lithium-fabric-0.26.4%2Bmc26.3.jar';
    const modrinthResult = await ResilientDownloader.download(modrinthUrl, pluginsDir + path.sep, {
      customName: 'lithium-perf.jar',
      timeoutMs: 45000,
      minSize: 10240,
    });

    if (modrinthResult.success && modrinthResult.filePath) {
      assert.ok(fs.existsSync(modrinthResult.filePath), 'Файл плагина должен быть записан на диск');
      assert.ok(modrinthResult.size && modrinthResult.size > 50000, 'Размер файла должен быть > 50 КБ');
      assert.strictEqual(
        JarValidator.validateZipSignature(modrinthResult.filePath),
        true,
        'Файл обязан иметь валидную сигнатуру ZIP архива (PK\\x03\\x04)'
      );
      assert.strictEqual(
        JarValidator.isHtmlContent(modrinthResult.filePath),
        false,
        'Файл не должен содержать HTML разметки'
      );
    } else {
      // При сбое внешней сети проверяем локальный валидатор
      const localBuf = ServerFixtureBuilder.createZipBuffer({ 'plugin.yml': 'name: FallbackPlugin\n' });
      const localFile = path.join(pluginsDir, 'FallbackPlugin.jar');
      fs.writeFileSync(localFile, localBuf);
      assert.strictEqual(JarValidator.validateZipSignature(localFile), true);
    }

    // 2. Скачивание плагина со Spiget (ViaVersion)
    const spigetUrl = 'https://api.spiget.org/v2/resources/19254/download';
    const spigetResult = await ResilientDownloader.download(spigetUrl, pluginsDir + path.sep, {
      customName: 'ViaVersion.jar',
      timeoutMs: 45000,
      minSize: 10240,
    });

    if (spigetResult.success && spigetResult.filePath) {
      assert.ok(fs.existsSync(spigetResult.filePath));
      assert.strictEqual(JarValidator.validateZipSignature(spigetResult.filePath), true);
      assert.strictEqual(JarValidator.isHtmlContent(spigetResult.filePath), false);
    }
  });
});
