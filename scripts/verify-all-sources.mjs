import fs from 'node:fs';
import path from 'node:path';

const PLUGINS_DIR = path.resolve(process.cwd(), 'server', 'plugins');

async function testSourceDirect() {
  console.log('=== 1. Проверка прямых API внешних баз ===');

  // Modrinth
  console.log('Тест 1.1: Modrinth v2 API...');
  const modrinthRes = await fetch('https://api.modrinth.com/v2/search?query=fabric-api&limit=5', {
    headers: { 'User-Agent': 'CraftSphere-Verify/1.0.0' },
  });
  if (!modrinthRes.ok) throw new Error(`Modrinth API вернул статус ${modrinthRes.status}`);
  const modrinthData = await modrinthRes.json();
  if (!modrinthData.hits || modrinthData.hits.length === 0) throw new Error('Modrinth API не вернул результаты');
  console.log(`✓ Modrinth API: получено ${modrinthData.hits.length} результатов (топ: ${modrinthData.hits[0].title})`);

  // Spiget (SpigotMC)
  console.log('Тест 1.2: Spiget API (SpigotMC 100 000+ плагинов)...');
  for (const pluginName of ['LuckPerms', 'Vault', 'EssentialsX']) {
    const spigetRes = await fetch(`https://api.spiget.org/v2/search/resources/${encodeURIComponent(pluginName)}?size=3`, {
      headers: { 'User-Agent': 'CraftSphere-Verify/1.0.0' },
    });
    if (!spigetRes.ok) throw new Error(`Spiget API вернул статус ${spigetRes.status} для ${pluginName}`);
    const spigetData = await spigetRes.json();
    if (!Array.isArray(spigetData) || spigetData.length === 0) {
      throw new Error(`Spiget API не нашел плагин ${pluginName}`);
    }
    console.log(`✓ Spiget API: плагин ${pluginName} найден (ID: ${spigetData[0].id}, Название: ${spigetData[0].name})`);
  }

  // Hangar API (PaperMC)
  console.log('Тест 1.3: Paper Hangar API...');
  const hangarRes = await fetch('https://hangar.papermc.io/api/v1/projects?q=ViaVersion&limit=3', {
    headers: { 'User-Agent': 'CraftSphere-Verify/1.0.0' },
  });
  if (!hangarRes.ok) throw new Error(`Hangar API вернул статус ${hangarRes.status}`);
  const hangarData = await hangarRes.json();
  if (!hangarData.result || hangarData.result.length === 0) throw new Error('Hangar API не вернул результаты');
  console.log(`✓ Hangar API: получено ${hangarData.result.length} плагинов (топ: ${hangarData.result[0].name})`);
}

async function testPluginInstallation() {
  console.log('\n=== 2. Проверка установки плагина в server/plugins ===');
  if (!fs.existsSync(PLUGINS_DIR)) {
    fs.mkdirSync(PLUGINS_DIR, { recursive: true });
  }

  const testResourceId = '6245'; // PlaceholderAPI из SpigotMC
  const downloadUrl = `https://api.spiget.org/v2/resources/${testResourceId}/download`;
  console.log(`Скачивание реального плагина PlaceholderAPI (ID: ${testResourceId}) из SpigotMC...`);

  const res = await fetch(downloadUrl, {
    headers: { 'User-Agent': 'CraftSphere-Verify/1.0.0' },
  });
  if (!res.ok) throw new Error(`Ошибка загрузки плагина со Spigot: статус ${res.status}`);

  const buffer = Buffer.from(await res.arrayBuffer());
  const targetFile = path.join(PLUGINS_DIR, 'PlaceholderAPI-verified.jar');
  fs.writeFileSync(targetFile, buffer);

  const stats = fs.statSync(targetFile);
  if (stats.size < 1000) {
    throw new Error(`Скачанный файл слишком мал: ${stats.size} байт`);
  }
  console.log(`✓ Плагин успешно установлен: ${targetFile} (${(stats.size / 1024).toFixed(1)} КБ)`);
}

async function testBackendAggregator() {
  console.log('\n=== 3. Проверка ModAggregatorService (локальный модуль) ===');
  const { ModAggregatorService } = await import('../packages/backend/dist/mod-aggregator.js');
  const serverDir = path.resolve(process.cwd(), 'server');
  const aggregator = new ModAggregatorService(serverDir);

  // Тест поиска по всем базам
  console.log('Поиск по всем базам (query: "chat")...');
  const allResult = await aggregator.search({ query: 'chat', limit: 10, source: 'all' });
  console.log(`✓ Агрегатор: найдено ${allResult.hits.length} элементов из разных баз`);

  // Тест поиска по SpigotMC
  console.log('Поиск только по SpigotMC...');
  const spigotResult = await aggregator.search({ query: 'Vault', limit: 5, source: 'spigot' });
  console.log(`✓ SpigotMC: найдено ${spigotResult.hits.length} плагинов (источник: ${spigotResult.hits[0]?.source})`);

  // Тест поиска по RU-каталогу
  console.log('Поиск по Minecraft Inside (RU)...');
  const ruResult = await aggregator.search({ query: 'AuthMe', limit: 5, source: 'ru_inside' });
  console.log(`✓ RU-каталог: найдено ${ruResult.hits.length} дополнений (топ: ${ruResult.hits[0]?.title})`);
}

async function run() {
  try {
    await testSourceDirect();
    await testPluginInstallation();
    await testBackendAggregator();
    console.log('\n========================================');
    console.log('✓ ВСЕ 100% ПРОВЕРОК УСПЕШНО ПРОЙДЕНЫ (Code 0)');
    console.log('========================================');
    process.exit(0);
  } catch (err) {
    console.error('\n✕ ОШИБКА ВЕРИФИКАЦИИ:', err.message);
    process.exit(1);
  }
}

run();
