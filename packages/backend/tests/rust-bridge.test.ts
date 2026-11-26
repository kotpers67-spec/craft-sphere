import { RustBridge } from '../src/services/rust-bridge.js';
import assert from 'node:assert/strict';

async function runRustBridgeTests() {
  console.log('=== Запуск тестов реальной интеграции RustBridge ===\n');
  const bridge = RustBridge.getInstance();

  // 1. RustBridge.getInstance().isAvailable() -> должно быть true
  console.log('Тест 1: Проверка доступности RustBridge.getInstance().isAvailable()...');
  const available = bridge.isAvailable();
  console.log(`  -> isAvailable(): ${available}`);
  console.log(`  -> isNativeLoaded(): ${bridge.isNativeLoaded()}`);
  console.log(`  -> isCliAvailable(): ${bridge.isCliAvailable()}`);
  assert.equal(available, true, 'RustBridge должен быть доступен (нативный модуль или CLI)');
  console.log('  ✓ Тест 1 пройден: RustBridge доступен.\n');

  // 2. validateRoomCode('MINE-ABCD') -> должно быть true
  console.log('Тест 2: Валидация кода комнаты validateRoomCode("MINE-ABCD")...');
  const isRoomValid = bridge.validateRoomCode('MINE-ABCD');
  console.log(`  -> validateRoomCode('MINE-ABCD'): ${isRoomValid}`);
  assert.equal(isRoomValid, true, 'Код комнаты MINE-ABCD должен быть валидным');
  console.log('  ✓ Тест 2 пройден: MINE-ABCD валиден.\n');

  // 3. generateRoomCode() -> возвращает валидный код формата MINE-XXXX
  console.log('Тест 3: Генерация кода комнаты generateRoomCode()...');
  const generatedCode = bridge.generateRoomCode();
  console.log(`  -> Сгенерирован код комнаты: "${generatedCode}"`);
  assert.match(
    generatedCode,
    /^MINE-[0-9A-Z]{4}$/,
    `Код "${generatedCode}" должен соответствовать формату MINE-XXXX`
  );
  assert.equal(
    bridge.validateRoomCode(generatedCode),
    true,
    `Сгенерированный код "${generatedCode}" должен успешно проходить валидацию`
  );
  console.log('  ✓ Тест 3 пройден: сгенерирован валидный код MINE-XXXX.\n');

  // 4. validateImportPath(process.cwd())
  console.log('Тест 4: Валидация абсолютного пути импорта validateImportPath(process.cwd())...');
  const currentPath = process.cwd();
  console.log(`  -> Проверяемый путь: "${currentPath}"`);
  const validatedPath = bridge.validateImportPath(currentPath);
  console.log(`  -> Валидированный путь: "${validatedPath}"`);
  assert.ok(typeof validatedPath === 'string' && validatedPath.length > 0, 'Путь должен быть непустой строкой');
  console.log('  ✓ Тест 4 пройден: путь импорта успешно валидирован.\n');

  // 5. sanitizeJarFilename('paper-1.20.4-496.jar') -> 'paper-1.20.4-496.jar'
  console.log('Тест 5: Санитизация имени JAR файла sanitizeJarFilename("paper-1.20.4-496.jar")...');
  const jarInput = 'paper-1.20.4-496.jar';
  const sanitizedJar = bridge.sanitizeJarFilename(jarInput);
  console.log(`  -> sanitizeJarFilename('${jarInput}'): "${sanitizedJar}"`);
  assert.equal(sanitizedJar, 'paper-1.20.4-496.jar', 'Имя JAR должно остаться "paper-1.20.4-496.jar"');
  console.log('  ✓ Тест 5 пройден: санитизация JAR выполнена корректно.\n');

  // 6. generateAikarFlags(4096, true) -> строка с -Xms4G -Xmx4G ...
  console.log('Тест 6: Генерация Aikar\'s Flags generateAikarFlags(4096, true)...');
  const aikarFlags = bridge.generateAikarFlags(4096, true);
  console.log(`  -> generateAikarFlags(4096, true): "${aikarFlags}"`);
  assert.ok(typeof aikarFlags === 'string', 'Флаги должны возвращаться строкой');
  assert.ok(aikarFlags.includes('-Xms4G'), 'Флаги должны содержать -Xms4G');
  assert.ok(aikarFlags.includes('-Xmx4G'), 'Флаги должны содержать -Xmx4G');
  assert.ok(aikarFlags.includes('aikars.flags') || aikarFlags.includes('UseG1GC'), 'Флаги должны содержать параметры JVM оптимизации');
  console.log('  ✓ Тест 6 пройден: строка флагов с -Xms4G -Xmx4G сформирована верно.\n');

  // 7. byedpiArgs(10808) -> содержит аргументы split, disorder
  console.log('Тест 7: Генерация аргументов ByeDPI byedpiArgs(10808)...');
  const byedpi = bridge.byedpiArgs(10808);
  console.log(`  -> byedpiArgs(10808): "${byedpi}"`);
  assert.ok(typeof byedpi === 'string', 'Аргументы должны быть строкой');
  assert.ok(byedpi.includes('split'), 'Аргументы должны содержать split');
  assert.ok(byedpi.includes('disorder'), 'Аргументы должны содержать disorder');
  console.log('  ✓ Тест 7 пройден: аргументы содержат split и disorder.\n');

  console.log('====================================================');
  console.log('✓ ВСЕ 7 ТЕСТОВ РЕАЛЬНОГО RUST-BRIDGE УСПЕШНО ПРОЙДЕНЫ!');
  console.log('====================================================');
}

runRustBridgeTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('❌ Ошибка выполнения тестов RustBridge:', err);
    process.exit(1);
  });
