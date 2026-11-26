import { execSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const sourceDir = path.join(rootDir, 'release', 'CraftSphere-win32-x64');
const zipFile = path.join(rootDir, 'release', 'CraftSphere-Portable-v1.0.0.zip');

console.log('📦 Создание единого Portable ZIP архива (7-Zip / tar)...');

if (fs.existsSync(zipFile)) {
  try {
    fs.unlinkSync(zipFile);
  } catch {}
}

const sevenZipPath = 'C:\\Program Files\\7-Zip\\7z.exe';

if (fs.existsSync(sevenZipPath)) {
  console.log('Используется 7-Zip (быстрая многопоточная компрессия)...');
  execSync(`"${sevenZipPath}" a -tzip -mx=5 "${zipFile}" "${sourceDir}\\*"`, { stdio: 'inherit' });
  const stats = fs.statSync(zipFile);
  console.log(`✓ Архив успешно создан через 7-Zip: ${zipFile} (${(stats.size / (1024 * 1024)).toFixed(1)} МБ)`);
} else {
  try {
    // tar.exe в Windows 10/11
    execSync(`tar.exe -a -c -f "${zipFile}" -C "${sourceDir}" .`, { stdio: 'inherit' });
    const stats = fs.statSync(zipFile);
    console.log(`✓ Архив успешно создан через tar: ${zipFile} (${(stats.size / (1024 * 1024)).toFixed(1)} МБ)`);
  } catch (err) {
    console.log('tar.exe недоступен, fallback на PowerShell...');
    execSync(`powershell -Command "Compress-Archive -Path '${sourceDir}\\*' -DestinationPath '${zipFile}' -Force"`, { stdio: 'inherit' });
  }
}
