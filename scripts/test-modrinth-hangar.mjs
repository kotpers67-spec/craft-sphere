import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const MODRINTH_API = 'https://api.modrinth.com/v2';
const HANGAR_API = 'https://hangar.papermc.io/api/v1';

const tempDir = path.join(os.tmpdir(), `craftsphere-test-${Date.now()}`);
fs.mkdirSync(tempDir, { recursive: true });

function verifyJar(filePath) {
  const stats = fs.statSync(filePath);
  if (stats.size < 100 * 1024) {
    throw new Error(`Файл слишком мал: ${stats.size} байт (ожидалось > 100 КБ)`);
  }
  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.alloc(4);
  fs.readSync(fd, buffer, 0, 4, 0);
  fs.closeSync(fd);

  // Валидный ZIP/JAR заголовок: PK\x03\x04 (0x50, 0x4B, 0x03, 0x04)
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  if (!isZip) {
    const textPreview = fs.readFileSync(filePath, 'utf8').slice(0, 100);
    throw new Error(`Невалидный заголовок JAR (не ZIP PK\\x03\\x04). Первые символы: ${textPreview}`);
  }
  return stats.size;
}

async function testModrinth(query) {
  console.log(`\n--- [Modrinth] Поиск: "${query}" ---`);
  const searchUrl = `${MODRINTH_API}/search?query=${encodeURIComponent(query)}&limit=3`;
  const searchRes = await fetch(searchUrl, { headers: { 'User-Agent': USER_AGENT } });
  if (!searchRes.ok) throw new Error(`Modrinth search failed: ${searchRes.status} ${searchRes.statusText}`);

  const searchData = await searchRes.json();
  const hit = searchData.hits?.[0];
  if (!hit) throw new Error(`Modrinth: ничего не найдено по запросу "${query}"`);
  console.log(`✓ Найден проект: ${hit.title} (slug: ${hit.slug}, ID: ${hit.project_id})`);

  const versionsUrl = `${MODRINTH_API}/project/${hit.project_id}/version`;
  const verRes = await fetch(versionsUrl, { headers: { 'User-Agent': USER_AGENT } });
  if (!verRes.ok) throw new Error(`Modrinth versions failed: ${verRes.status}`);

  const versions = await verRes.json();
  if (!versions || versions.length === 0) throw new Error('Modrinth: нет доступных версий');

  const latest = versions[0];
  const file = latest.files.find((f) => f.primary) || latest.files.find((f) => f.filename.endsWith('.jar')) || latest.files[0];
  if (!file?.url) throw new Error('Modrinth: не найден URL для скачивания .jar');

  console.log(`✓ Ссылка на скачивание: ${file.url}`);
  const destPath = path.join(tempDir, file.filename);

  const dlRes = await fetch(file.url, { headers: { 'User-Agent': USER_AGENT } });
  if (!dlRes.ok) throw new Error(`Modrinth download failed: ${dlRes.status}`);

  await pipeline(Readable.fromWeb(dlRes.body), fs.createWriteStream(destPath));
  const size = verifyJar(destPath);
  console.log(`✓ Файл ${file.filename} успешно скачан и проверен! Размер: ${(size / 1024 / 1024).toFixed(2)} МБ (${size} байт)`);
  return { project: hit.title, file: file.filename, size, source: 'Modrinth' };
}

async function testHangar(query) {
  console.log(`\n--- [Hangar] Поиск: "${query}" ---`);
  const searchUrl = `${HANGAR_API}/projects?q=${encodeURIComponent(query)}&limit=3`;
  const searchRes = await fetch(searchUrl, { headers: { 'User-Agent': USER_AGENT } });
  if (!searchRes.ok) throw new Error(`Hangar search failed: ${searchRes.status} ${searchRes.statusText}`);

  const searchData = await searchRes.json();
  const hit = searchData.result?.[0];
  if (!hit) throw new Error(`Hangar: ничего не найдено по запросу "${query}"`);
  const slug = hit.namespace?.slug || hit.name;
  console.log(`✓ Найден плагин: ${hit.name} (slug: ${slug}, автор: ${hit.namespace?.owner})`);

  const versionsUrl = `${HANGAR_API}/projects/${slug}/versions?limit=1`;
  const verRes = await fetch(versionsUrl, { headers: { 'User-Agent': USER_AGENT } });
  if (!verRes.ok) throw new Error(`Hangar versions failed: ${verRes.status}`);

  const verData = await verRes.json();
  const latest = verData.result?.[0];
  if (!latest || !latest.downloads) throw new Error('Hangar: нет доступных версий или загрузок');

  const platforms = ['PAPER', 'PURPUR', 'VELOCITY', 'WATERFALL'];
  let chosenPlatform = platforms.find((p) => latest.downloads[p]);
  let dlInfo = chosenPlatform ? latest.downloads[chosenPlatform] : null;

  if (!dlInfo) {
    const keys = Object.keys(latest.downloads);
    if (keys.length > 0) {
      chosenPlatform = keys[0];
      dlInfo = latest.downloads[chosenPlatform];
    }
  }
  if (!dlInfo) throw new Error('Hangar: отсутствуют сведения о файле загрузки');

  let downloadUrl = dlInfo.downloadUrl || dlInfo.externalUrl;
  if (!downloadUrl && latest.name && chosenPlatform) {
    downloadUrl = `${HANGAR_API}/projects/${slug}/versions/${latest.name}/${chosenPlatform}/download`;
  }
  if (!downloadUrl) throw new Error('Hangar: не удалось определить URL для скачивания');

  const fileName = dlInfo.fileInfo?.name || `${slug}-${latest.name}.jar`;
  console.log(`✓ Ссылка на скачивание (${chosenPlatform}): ${downloadUrl}`);
  const destPath = path.join(tempDir, fileName);

  const dlRes = await fetch(downloadUrl, { headers: { 'User-Agent': USER_AGENT } });
  if (!dlRes.ok) throw new Error(`Hangar download failed: ${dlRes.status}`);

  await pipeline(Readable.fromWeb(dlRes.body), fs.createWriteStream(destPath));
  const size = verifyJar(destPath);
  console.log(`✓ Файл ${fileName} успешно скачан и проверен! Размер: ${(size / 1024 / 1024).toFixed(2)} МБ (${size} байт)`);
  return { project: hit.name, file: fileName, size, source: 'Hangar' };
}

async function run() {
  console.log('=== Запуск комплексной проверки Modrinth и Hangar API ===');
  console.log(`Временная директория: ${tempDir}`);
  const results = [];

  try {
    results.push(await testModrinth('LuckPerms'));
    results.push(await testHangar('ViaVersion'));

    console.log('\n================ СВОДНЫЙ ОТЧЕТ ================');
    for (const r of results) {
      console.log(`[${r.source}] ${r.project}: ${r.file} -> ${(r.size / 1024 / 1024).toFixed(2)} МБ (${r.size.toLocaleString('ru-RU')} байт) ✓ PK\\x03\\x04 OK`);
    }
    console.log('================================================');
    console.log('Плагины успешно скачаны, проверены по размеру (>100 КБ) и сигнатуре ZIP/JAR.');
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
      console.log('Временные файлы очищены.');
    } catch {}
  }
}

run().catch((err) => {
  console.error('\n❌ Ошибка при выполнении проверки:', err.message);
  process.exit(1);
});
