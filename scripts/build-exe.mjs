import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '../packages/electron/node_modules/@electron/packager/dist/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('⚡ [1/4] Подготовка структуры приложения для сборки .EXE...');

const distAppDir = path.join(rootDir, 'dist-app');
if (fs.existsSync(distAppDir)) {
  fs.rmSync(distAppDir, { recursive: true, force: true });
}
fs.mkdirSync(distAppDir, { recursive: true });

// 1. Копируем frontend/dist
console.log('📦 [2/4] Копирование скомпилированного веб-интерфейса React + Tailwind...');
const frontendSrc = path.join(rootDir, 'packages', 'frontend', 'dist');
const frontendDest = path.join(distAppDir, 'frontend', 'dist');
fs.cpSync(frontendSrc, frontendDest, { recursive: true });

// 2. Копируем backend/dist
console.log('⚙️ [3/4] Копирование бэкенда Fastify и логики сервера...');
const backendSrc = path.join(rootDir, 'packages', 'backend', 'dist');
const backendDest = path.join(distAppDir, 'backend', 'dist');
fs.cpSync(backendSrc, backendDest, { recursive: true });

// Копируем package.json бэкенда
fs.copyFileSync(
  path.join(rootDir, 'packages', 'backend', 'package.json'),
  path.join(distAppDir, 'backend', 'package.json')
);

// 3. Копируем electron/dist
const electronSrc = path.join(rootDir, 'packages', 'electron', 'dist');
const electronDest = path.join(distAppDir, 'electron', 'dist');
fs.cpSync(electronSrc, electronDest, { recursive: true });

// 4. Копируем зависимости node_modules в dist-app
console.log('📚 Копирование runtime-зависимостей Fastify...');
const rootNodeModules = path.join(rootDir, 'node_modules');
const appNodeModules = path.join(distAppDir, 'node_modules');

const requiredModules = [
  'fastify',
  '@fastify',
  'ws',
  'find-my-way',
  'avvio',
  'light-my-request',
  'rfdc',
  'secure-json-parse',
  'semver',
  'tiny-lru',
  'abstract-logging',
  'process-warning',
  'split2',
  'atomic-sleep',
  'cookie',
  'forwarded',
  'ipaddr.js',
  'busboy',
  'streamsearch',
  'pump',
  'end-of-stream',
  'once',
  'wrappy'
];

fs.mkdirSync(appNodeModules, { recursive: true });
for (const mod of requiredModules) {
  const src = path.join(rootNodeModules, mod);
  const dest = path.join(appNodeModules, mod);
  if (fs.existsSync(src)) {
    fs.cpSync(src, dest, { recursive: true });
  }
}

// 5. Создаем корневой package.json для упаковки
const appPkg = {
  name: 'craft-sphere',
  productName: 'CraftSphere',
  version: '1.0.0',
  description: 'CraftSphere - Minecraft Server Studio & Multiplayer Manager',
  main: 'electron/dist/main.js',
  author: 'Google Antigravity Team',
  devDependencies: {
    electron: '34.2.0',
  },
};

fs.writeFileSync(
  path.join(distAppDir, 'package.json'),
  JSON.stringify(appPkg, null, 2),
  'utf8'
);

// 6. Запускаем electron-packager
console.log('🚀 [4/4] Сборка исполняемого файла CraftSphere.exe...');
const releaseDir = path.join(rootDir, 'release');
if (!fs.existsSync(releaseDir)) {
  fs.mkdirSync(releaseDir, { recursive: true });
}

try {
  const appPaths = await packager({
    dir: distAppDir,
    name: 'CraftSphere',
    platform: 'win32',
    arch: 'x64',
    electronVersion: '34.2.0',
    out: releaseDir,
    overwrite: true,
    prune: false,
    asar: true,
    appVersion: '1.0.0',
    appCopyright: 'Copyright © 2026 CraftSphere',
    win32metadata: {
      CompanyName: 'CraftSphere Team',
      FileDescription: 'CraftSphere Minecraft Server Studio',
      OriginalFilename: 'CraftSphere.exe',
      ProductName: 'CraftSphere',
      InternalName: 'CraftSphere',
    },
  });

  console.log('\n✓ УСПЕШНО СОБРАН ИСПОЛНЯЕМЫЙ ФАЙЛ:');
  for (const p of appPaths) {
    console.log(`  -> ${p}`);
  }
} catch (err) {
  console.error('Ошибка сборки:', err);
  process.exit(1);
}
