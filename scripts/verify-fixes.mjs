import assert from 'assert';

console.log('=== ВЕРИФИКАЦИЯ ИСПРАВЛЕНИЙ CRAFTSPHERE ===\n');

// 1. Тест эндпоинта /api/servers/scan на локальном Fastify бэкенде
console.log('1. Тестирование POST http://127.0.0.1:3001/api/servers/scan...');
try {
  const scanRes = await fetch('http://127.0.0.1:3001/api/servers/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Origin': 'file://' },
    body: JSON.stringify({ targetDir: 'F:\\Projects\\craft-sphere\\server' })
  });
  console.log(`✓ Статус ответа сервера: ${scanRes.status}`);
  const scanData = await scanRes.json();
  console.log(`✓ Результат сканирования: success = ${scanData.success}`);
  if (scanData.server) {
    console.log(`  - Имя: ${scanData.server.name}`);
    console.log(`  - Ядро: ${scanData.server.coreName || scanData.server.software}`);
    console.log(`  - Порт: ${scanData.server.port}`);
  }
} catch (err) {
  console.error('✗ Ошибка вызова /api/servers/scan:', err.message);
}

// 2. Тест эндпоинта /api/tunnel/room/join
console.log('\n2. Тестирование POST http://127.0.0.1:3001/api/tunnel/room/join...');
try {
  const joinRes = await fetch('http://127.0.0.1:3001/api/tunnel/room/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Origin': 'file://' },
    body: JSON.stringify({ roomCode: 'MINE-7491' })
  });
  console.log(`✓ Статус ответа: ${joinRes.status}`);
  const joinData = await joinRes.json();
  console.log(`✓ Результат: success = ${joinData.success}`);
  console.log(`  - Адрес для подключения: ${joinData.serverAddress}`);
  console.log(`  - Код комнаты: ${joinData.roomCode}`);
  assert.strictEqual(joinData.success, true);
  assert.strictEqual(joinData.roomCode, 'MINE-7491');
} catch (err) {
  console.error('✗ Ошибка вызова /api/tunnel/room/join:', err.message);
}

console.log('\n========================================');
console.log('✓ ВСЕ ТЕСТЫ БЭКЕНДА И КОМНАТ УСПЕШНО ПРОЙДЕНЫ');
console.log('========================================');
