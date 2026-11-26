import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const distPath = path.resolve(projectRoot, 'packages/backend/dist/security-validator.js');
const mod = await import(pathToFileURL(distPath).href);
const validateServerImportPath = mod.validateServerImportPath;

console.log('=== Запуск тестов безопасности импорта сервера (Path Traversal / UNC / Root) ===\n');

let passedTests = 0;
let totalTests = 0;

function runTestCase(name, testFn) {
  totalTests++;
  try {
    testFn();
    console.log(`✓ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`✗ [FAIL] ${name}`);
    console.error(`  Причина: ${err.message}`);
  }
}

function expectSecurityError(name, inputPath, expectedKeyword) {
  runTestCase(name, () => {
    let thrown = false;
    let errorMsg = '';
    try {
      validateServerImportPath(inputPath);
    } catch (e) {
      thrown = true;
      errorMsg = e.message;
    }
    if (!thrown) {
      throw new Error(`Ожидалась блокировка доступа, но валидация прошла успешно: ${inputPath}`);
    }
    if (expectedKeyword && !errorMsg.toLowerCase().includes(expectedKeyword.toLowerCase())) {
      throw new Error(`Сообщение об ошибке не содержит "${expectedKeyword}": "${errorMsg}"`);
    }
  });
}

// 1. Относительные пути
expectSecurityError('Блокировка относительного пути (../../windows/system32)', '../../windows/system32', 'запрещен');
expectSecurityError('Блокировка простого относительного пути (./my-server)', './my-server', 'запрещен');

// 2. Path Traversal сегменты
expectSecurityError('Блокировка Path Traversal в абсолютном пути (C:\\Test\\..\\Windows)', 'C:\\Test\\..\\Windows', 'Path Traversal');

// 3. Нулевые байты и управляющие символы
expectSecurityError('Блокировка Null-байта (C:\\Server\\dir\\0hack)', 'C:\\Server\\dir\0hack', 'null-byte');

// 4. Сетевые UNC-пути (защита от утечки NTLM)
expectSecurityError('Блокировка UNC-пути (\\\\127.0.0.1\\c$)', '\\\\127.0.0.1\\c$', 'UNC');
expectSecurityError('Блокировка UNC-пути с прямыми слешами (//evil.com/share)', '//evil.com/share', 'UNC');

// 5. Корни дисков
expectSecurityError('Блокировка корня диска C:\\', 'C:\\', 'корн');
expectSecurityError('Блокировка корня диска D:\\', 'D:\\', 'корн');

// 6. Опасные системные каталоги Windows
expectSecurityError('Блокировка C:\\Windows', 'C:\\Windows', 'системн');
expectSecurityError('Блокировка C:\\Windows\\System32', 'C:\\Windows\\System32', 'системн');
expectSecurityError('Блокировка C:\\Program Files', 'C:\\Program Files', 'системн');
expectSecurityError('Блокировка C:\\Program Files (x86)', 'C:\\Program Files (x86)', 'системн');
expectSecurityError('Блокировка C:\\ProgramData', 'C:\\ProgramData', 'системн');

// 7. Несуществующие папки и файлы вместо директорий
expectSecurityError('Блокировка несуществующей директории', 'C:\\NonExistent_CraftSphere_Dir_99999', 'не существует');
expectSecurityError('Блокировка файла вместо директории', path.resolve(projectRoot, 'package.json'), 'не является директорией');

// 8. Легитимная директория сервера
const validServerDir = path.resolve(projectRoot, 'server');
if (!fs.existsSync(validServerDir)) {
  fs.mkdirSync(validServerDir, { recursive: true });
}

runTestCase('Разрешение легитимной директории сервера', () => {
  const result = validateServerImportPath(validServerDir);
  if (!result || typeof result !== 'string') {
    throw new Error('Валидатор не вернул канонический путь');
  }
});

console.log(`\n==============================================`);
console.log(`Результаты тестов: ${passedTests}/${totalTests} пройдено.`);
if (passedTests === totalTests) {
  console.log('✓ Все проверки безопасности успешно пройдены!');
  process.exit(0);
} else {
  console.error('✗ Обнаружены проваленные тесты безопасности!');
  process.exit(1);
}
