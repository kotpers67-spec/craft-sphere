import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('⚡ [1/5] Подготовка директории выпуска (Release)...');

const releaseDir = path.join(rootDir, 'release');
const appTargetDir = path.join(releaseDir, 'CraftSphere-win32-x64');

if (fs.existsSync(appTargetDir)) {
  fs.rmSync(appTargetDir, { recursive: true, force: true });
}
fs.mkdirSync(appTargetDir, { recursive: true });

// 1. Копируем нативный бинарный рантайм Electron
console.log('🖥️ [2/5] Развертывание исполняемой среды Windows x64...');
const electronDist = path.join(rootDir, 'packages', 'electron', 'node_modules', 'electron', 'dist');

if (!fs.existsSync(electronDist)) {
  console.error('Ошибка: не найден каталог', electronDist);
  process.exit(1);
}

fs.cpSync(electronDist, appTargetDir, { recursive: true });

// Переименовываем electron.exe -> CraftSphere.exe
const originalExe = path.join(appTargetDir, 'electron.exe');
const targetExe = path.join(appTargetDir, 'CraftSphere.exe');
fs.renameSync(originalExe, targetExe);
console.log('✓ Исполняемый файл переименован: CraftSphere.exe');

// Удаляем дефолтный resources/default_app.asar если есть
const defaultAsar = path.join(appTargetDir, 'resources', 'default_app.asar');
if (fs.existsSync(defaultAsar)) {
  fs.unlinkSync(defaultAsar);
}

// 2. Создаем resources/app
console.log('📦 [3/5] Упаковка веб-интерфейса и бэкенда в ресурсы приложения...');
const appDir = path.join(appTargetDir, 'resources', 'app');
fs.mkdirSync(appDir, { recursive: true });

// Копируем фронтенд с относительными путями ./assets/
const frontendSrc = path.join(rootDir, 'packages', 'frontend', 'dist');
const frontendDest = path.join(appDir, 'frontend', 'dist');
fs.cpSync(frontendSrc, frontendDest, { recursive: true });

// Копируем бэкенд
const backendSrc = path.join(rootDir, 'packages', 'backend', 'dist');
const backendDest = path.join(appDir, 'backend', 'dist');
fs.cpSync(backendSrc, backendDest, { recursive: true });

// Создаем package.json для бэкенда с "type": "module" (ESM)
fs.writeFileSync(
  path.join(appDir, 'backend', 'package.json'),
  JSON.stringify({ name: 'craft-sphere-backend', type: 'module' }, null, 2),
  'utf8'
);

// Копируем electron
const electronSrc = path.join(rootDir, 'packages', 'electron', 'dist');
const electronDest = path.join(appDir, 'electron', 'dist');
fs.cpSync(electronSrc, electronDest, { recursive: true });

// 3. Копируем все runtime-зависимости Fastify из root node_modules
console.log('📚 [4/5] Размещение всех зависимостей Fastify...');
const rootNodeModules = path.join(rootDir, 'node_modules');
const destNodeModules = path.join(appDir, 'node_modules');
fs.mkdirSync(destNodeModules, { recursive: true });

const skipModules = new Set(['electron', '@electron', 'typescript', 'vite', 'esbuild', '.bin', '.package-lock.json']);

const allModules = fs.readdirSync(rootNodeModules);
for (const mod of allModules) {
  if (skipModules.has(mod)) continue;
  const src = path.join(rootNodeModules, mod);
  const dest = path.join(destNodeModules, mod);
  try {
    fs.cpSync(src, dest, { recursive: true });
  } catch {}
}

// 4. Создаем корневой package.json приложения
const appPkg = {
  name: 'craft-sphere',
  productName: 'CraftSphere',
  version: '1.0.0',
  description: 'CraftSphere - Minecraft Server Studio & Multiplayer Manager',
  main: 'electron/dist/main.js',
  author: 'Google Antigravity Team',
};

fs.writeFileSync(
  path.join(appDir, 'package.json'),
  JSON.stringify(appPkg, null, 2),
  'utf8'
);

console.log('✨ [5/5] Проверка собранного приложения...');
if (fs.existsSync(targetExe)) {
  const stats = fs.statSync(targetExe);
  console.log(`\n======================================================`);
  console.log(`✓ УСПЕШНО СОБРАНА ПРОГРАММА EXE:`);
  console.log(`  Путь к EXE: ${targetExe}`);
  console.log(`  Размер EXE: ${(stats.size / 1024 / 1024).toFixed(1)} МБ`);
  console.log(`======================================================\n`);
} else {
  console.error('Ошибка: файл CraftSphere.exe не найден.');
  process.exit(1);
}
