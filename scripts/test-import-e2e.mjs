import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:3001';

// Валидный бинарный буфер пустого ZIP/JAR архива (22 байта: End of Central Directory)
const VALID_ZIP_BUFFER = Buffer.from([
  0x50, 0x4b, 0x05, 0x06, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00
]);

async function run() {
  console.log('--- [Zero-Mocks E2E] Тест импорта сервера Minecraft ---');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'craftsphere-test-server-'));
  console.log(`✓ Создана временная директория: ${tempDir}`);

  try {
    // 1. Создание структуры тестового сервера
    fs.writeFileSync(path.join(tempDir, 'server.jar'), VALID_ZIP_BUFFER);

    const serverProps = [
      'motd=My Imported Server',
      'server-port=25570',
      'pvp=false',
      'max-players=42',
      'online-mode=false',
      'level-name=imported_world'
    ].join('\n');
    fs.writeFileSync(path.join(tempDir, 'server.properties'), serverProps, 'utf8');

    // Плагины (2 jar файла)
    const pluginsDir = path.join(tempDir, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });
    fs.writeFileSync(path.join(pluginsDir, 'ViaVersion.jar'), VALID_ZIP_BUFFER);
    fs.writeFileSync(path.join(pluginsDir, 'LuckPerms.jar'), VALID_ZIP_BUFFER);

    // Моды (1 jar файл)
    const modsDir = path.join(tempDir, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'Sodium-Fabric.jar'), VALID_ZIP_BUFFER);

    // Whitelist (2 игрока)
    const whitelist = [
      { uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', name: 'notch' },
      { uuid: '4566e69f-c907-48ee-8d71-d7ba5aa00d20', name: 'alex' }
    ];
    fs.writeFileSync(path.join(tempDir, 'whitelist.json'), JSON.stringify(whitelist, null, 2), 'utf8');

    // Ops (1 оператор)
    const ops = [
      { uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', name: 'notch', level: 4, bypassesPlayerLimit: false }
    ];
    fs.writeFileSync(path.join(tempDir, 'ops.json'), JSON.stringify(ops, null, 2), 'utf8');

    // EULA
    fs.writeFileSync(path.join(tempDir, 'eula.txt'), 'eula=true\n', 'utf8');
    console.log('✓ Структура сервера сформирована (ядро, 2 плагина, 1 мод, whitelist, ops, properties, eula)');

    // 2. Сканирование папки через API
    let scanUrl = `${BACKEND_URL}/api/server/scan-folder`;
    let scanRes = await fetch(scanUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetDir: tempDir })
    });

    if (scanRes.status === 404) {
      scanUrl = `${BACKEND_URL}/api/servers/scan`;
      scanRes = await fetch(scanUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetDir: tempDir })
      });
    }

    if (!scanRes.ok) {
      throw new Error(`Ошибка HTTP сканирования: ${scanRes.status} ${scanRes.statusText}`);
    }

    const scanData = await scanRes.json();
    console.log(`✓ Запрос сканирования выполнен успешно (${scanUrl})`);

    const serverInfo = scanData.server || scanData;
    if (!serverInfo) {
      throw new Error('В ответе сканирования отсутствуют данные о сервере');
    }

    // Проверка найденных сущностей
    if (serverInfo.jarName !== 'server.jar') {
      throw new Error(`Ожидалось ядро server.jar, получено: ${serverInfo.jarName}`);
    }
    if (serverInfo.pluginsCount !== 2) {
      throw new Error(`Ожидалось 2 плагина, получено: ${serverInfo.pluginsCount}`);
    }
    if (serverInfo.modsCount !== 1) {
      throw new Error(`Ожидался 1 мод, получено: ${serverInfo.modsCount}`);
    }
    if (serverInfo.whitelistCount !== 2) {
      throw new Error(`Ожидалось 2 игрока в whitelist, получено: ${serverInfo.whitelistCount}`);
    }
    if (serverInfo.opsCount !== 1) {
      throw new Error(`Ожидался 1 оператор в ops, получено: ${serverInfo.opsCount}`);
    }
    if (serverInfo.motd !== 'My Imported Server') {
      throw new Error(`Ожидался motd 'My Imported Server', получено: '${serverInfo.motd}'`);
    }
    if (serverInfo.port !== 25570) {
      throw new Error(`Ожидался порт 25570, получено: ${serverInfo.port}`);
    }
    console.log('✓ Все поля сканирования проверены: ядро, плагины(2), мод(1), whitelist(2), ops(1), motd, port');

    // 3. Импорт сервера
    let importUrl = `${BACKEND_URL}/api/server/import`;
    let importRes = await fetch(importUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetDir: tempDir, name: 'Imported E2E Server' })
    });

    if (importRes.status === 404) {
      importUrl = `${BACKEND_URL}/api/servers/import`;
      importRes = await fetch(importUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetDir: tempDir, name: 'Imported E2E Server' })
      });
    }

    if (!importRes.ok) {
      throw new Error(`Ошибка HTTP импорта: ${importRes.status} ${importRes.statusText}`);
    }

    const importData = await importRes.json();
    if (!importData.success) {
      throw new Error(`Импорт завершился с ошибкой: ${importData.message}`);
    }
    console.log(`✓ Запрос импорта выполнен успешно (${importUrl})`);

    // 4. Проверка смены каталога и актуальности свойств через API
    const propsRes = await fetch(`${BACKEND_URL}/api/server/properties`);
    const props = await propsRes.json();
    if (props['motd'] !== 'My Imported Server' || props['server-port'] !== 25570 || props['max-players'] !== 42) {
      throw new Error(`Свойства сервера не обновились: motd=${props['motd']}, port=${props['server-port']}, max-players=${props['max-players']}`);
    }

    console.log('\n=======================================');
    console.log('  Итог: PASS (Все проверки успешны)');
    console.log('=======================================\n');
  } finally {
    // 5. Очистка временной папки
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
      console.log(`✓ Временная папка успешно удалена: ${tempDir}`);
    } catch (e) {
      console.warn(`! Предупреждение при очистке: ${e.message}`);
    }
  }
}

run().catch((err) => {
  console.error('\n=======================================');
  console.error('  Итог: FAIL');
  console.error(`  Ошибка: ${err.message}`);
  console.error('=======================================\n');
  process.exit(1);
});
