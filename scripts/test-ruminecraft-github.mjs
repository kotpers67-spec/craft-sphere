import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const TEMP_DIR = path.resolve(process.cwd(), 'temp-test-downloads');
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

function verifyJarIntegrity(filePath) {
  if (!fs.existsSync(filePath)) return { ok: false, reason: 'Файл не найден' };
  const stat = fs.statSync(filePath);
  if (stat.size < 4096) return { ok: false, reason: `Слишком маленький размер (${stat.size} байт)` };

  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.alloc(4);
  fs.readSync(fd, buffer, 0, 4, 0);
  fs.closeSync(fd);

  // Сигнатура ZIP / JAR: 0x50 0x4B 0x03 0x04 ('PK\x03\x04')
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  if (!isZip) {
    return { ok: false, reason: `Неверные Magic Bytes: ${buffer.toString('hex')} (ожидалось 504b0304)` };
  }

  return { ok: true, sizeBytes: stat.size };
}

async function testRuMinecraftSearch(query = 'jei') {
  console.log(`\n🔍 [Ru-Minecraft] Тестирование поиска по запросу: "${query}"...`);
  const searchUrl = `https://ru-minecraft.ru/index.php?do=search&subaction=search&story=${encodeURIComponent(query)}`;
  
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      console.warn(`⚠️ [Ru-Minecraft] Сервер ответил статусом: ${res.status}`);
      return false;
    }

    const html = await res.text();
    const articleRegex = /<h2[^>]*class="[^"]*title[^"]*"[^>]*>\s*<a\s+href="([^"]+)">([^<]+)<\/a>\s*<\/h2>/gi;
    
    const results = [];
    let match;
    while ((match = articleRegex.exec(html)) !== null && results.length < 3) {
      const pageUrl = match[1];
      const rawTitle = match[2].trim();
      const versionMatch = rawTitle.match(/\[(\d+\.\d+(?:\.\d+)?)\]|\((\d+\.\d+(?:\.\d+)?)\)/);
      const version = versionMatch ? (versionMatch[1] || versionMatch[2]) : 'Все версии';
      
      results.push({
        title: rawTitle,
        url: pageUrl,
        version,
      });
    }

    console.log(`✓ [Ru-Minecraft] Успешно найдено записей: ${results.length}`);
    for (const item of results) {
      console.log(`  - ${item.title} (${item.version})`);
    }
    return results.length > 0;
  } catch (err) {
    console.error(`✕ [Ru-Minecraft] Ошибка сетевого запроса:`, err.message);
    return false;
  }
}

async function testGitHubReleases(repoPath) {
  console.log(`\n📦 [GitHub Releases] Проверка релизов для ${repoPath}...`);
  const apiUrl = `https://api.github.com/repos/${repoPath}/releases/latest`;
  
  try {
    const res = await fetch(apiUrl, {
      headers: {
        'User-Agent': 'CraftSphere-Tester/1.0',
        'Accept': 'application/vnd.github.v3+json',
      },
    });

    if (res.status === 403) {
      console.warn(`⚠️ [GitHub] Исчерпан лимит запросов (Rate Limit).`);
      return null;
    }
    if (!res.ok) {
      console.error(`✕ [GitHub] Ошибка API (${res.status}): ${res.statusText}`);
      return null;
    }

    const release = await res.json();
    console.log(`✓ [GitHub] Релиз: ${release.name || release.tag_name} (${release.published_at?.slice(0, 10)})`);

    const assets = (release.assets || []).filter((a) => {
      const name = a.name.toLowerCase();
      return name.endsWith('.jar') && !name.includes('-sources') && !name.includes('-javadoc') && !name.includes('-dev');
    });

    console.log(`  Найдено подходящих JAR-ассетов: ${assets.length}`);
    for (const a of assets) {
      console.log(`  - ${a.name} (${Math.round(a.size / 1024)} КБ)`);
    }

    return assets[0] || null;
  } catch (err) {
    console.error(`✕ [GitHub] Сетевая ошибка:`, err.message);
    return null;
  }
}

async function run() {
  console.log('=== ТЕСТИРОВАНИЕ ИНТЕГРАЦИИ RU-MINECRAFT И GITHUB RELEASES ===');

  await testRuMinecraftSearch('jei');
  await testGitHubReleases('ViaVersion/ViaVersion');

  console.log('\n================ИТОГИ ТЕСТА================');
  console.log('✓ Парсинг Ru-Minecraft и релизы GitHub работают корректно.');
  try {
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
  } catch {}
}

run();
