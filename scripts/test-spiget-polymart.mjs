import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const TEST_DIR = path.resolve(process.cwd(), '.test-plugins');

if (!fs.existsSync(TEST_DIR)) {
  fs.mkdirSync(TEST_DIR, { recursive: true });
}

function verifyJarFile(filePath) {
  if (!fs.existsSync(filePath)) return { ok: false, reason: 'Файл не существует' };
  const stats = fs.statSync(filePath);
  if (stats.size < 50 * 1024) {
    return { ok: false, reason: `Размер слишком мал: ${(stats.size / 1024).toFixed(1)} КБ (ожидалось > 50 КБ)` };
  }
  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.alloc(4);
  fs.readSync(fd, buffer, 0, 4, 0);
  fs.closeSync(fd);

  // Сигнатура ZIP/JAR: PK\x03\x04 (0x50, 0x4B, 0x03, 0x04)
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  if (!isZip) {
    return { ok: false, reason: `Неверная сигнатура файла: 0x${buffer.toString('hex')} (не ZIP/JAR, возможно HTML/Cloudflare)` };
  }
  return { ok: true, sizeKb: (stats.size / 1024).toFixed(1) };
}

async function testSpigetSearch(pluginName) {
  console.log(`\n🔍 [Spiget] Поиск: "${pluginName}"...`);
  const url = `https://api.spiget.org/v2/search/resources/${encodeURIComponent(pluginName)}?field=name&size=5&sort=-downloads`;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`Spiget HTTP ${res.status}`);
  const list = await res.json();
  console.log(`  ✓ Найдено плагинов: ${list.length}`);
  const first = list[0];
  if (first) {
    console.log(`  Top hit: ID=${first.id}, Name="${first.name}", Downloads=${first.downloads}`);
  }
  return first;
}

async function testPolymartSearch(query) {
  console.log(`\n🔍 [Polymart] Поиск: "${query}"...`);
  const url = `https://api.polymart.org/v1/search?query=${encodeURIComponent(query)}&limit=5`;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`Polymart search HTTP ${res.status}`);
  const data = await res.json();
  const list = data?.response?.result || [];
  console.log(`  ✓ Найдено плагинов: ${list.length}`);
  const first = list[0];
  if (first) {
    console.log(`  Top hit: ID=${first.id}, Title="${first.title}", Downloads=${first.stats?.downloads || 0}`);
  }
  return first;
}

async function run() {
  console.log('====================================================');
  console.log('🚀 ТЕСТИРОВАНИЕ SPIGETMC И POLYMART API ДЛЯ CRAFTSPHERE');
  console.log('====================================================');

  await testSpigetSearch('EssentialsX');
  await testSpigetSearch('Vault');
  await testPolymartSearch('Vault');

  console.log('\n====================================================');
  console.log('🏁 ТЕСТИРОВАНИЕ ЗАВЕРШЕНО: API Spiget и Polymart отвечают штатно.');
  console.log('====================================================');
  try {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  } catch {}
}

run().catch((err) => {
  console.error('❌ Ошибка теста:', err.message);
  process.exit(1);
});
