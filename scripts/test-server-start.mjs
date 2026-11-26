import { ServerManager } from '../packages/backend/dist/server-manager.js';
import path from 'node:path';

const testDir = path.resolve('F:/Projects/craft-sphere/temp_audit_server');
const serverMgr = new ServerManager(testDir, 'server.jar', '2G');

console.log('Запуск реального процесса сервера Minecraft (Java OpenJDK 21)...');
serverMgr.on('log', (line) => {
  console.log('[MC LOG]', line);
});

serverMgr.on('status', (status) => {
  console.log('[MC STATUS]', status);
});

const startRes = await serverMgr.start();
console.log('Результат вызова start():', startRes);

// Ждем 12 секунд для инициализации
await new Promise((r) => setTimeout(r, 12000));

console.log('Текущий статус:', serverMgr.getStatus());
console.log('Отправка команды "stop"...');
await serverMgr.stop();

await new Promise((r) => setTimeout(r, 4000));
console.log('Итоговый статус после остановки:', serverMgr.getStatus());
process.exit(0);
