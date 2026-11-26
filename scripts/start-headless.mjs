#!/usr/bin/env node
/**
 * CraftSphere 2.0 — Headless Daemon & CLI Runner
 * Полный запуск платформы Minecraft без графической оболочки (GUI).
 * Предоставляет локальный Web UI на http://127.0.0.1:3001 и интерактивное CLI-управление.
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.resolve(rootDir, 'packages/backend');

const BACKEND_PORT = 3001;
const BYEDPI_PORT = 10808;

let backendProc = null;
let byedpiProc = null;
let showLiveLogs = true;
let isShuttingDown = false;

function checkPort(port) {
  return new Promise((resolve) => {
    const s = net.createConnection({ host: '127.0.0.1', port, timeout: 400 }, () => {
      s.destroy();
      resolve(true);
    });
    s.on('error', () => resolve(false));
    s.on('timeout', () => {
      s.destroy();
      resolve(false);
    });
  });
}

function resolveByeDpiBinary() {
  const candidates = [
    path.resolve(rootDir, 'assets/bin/ciadpi.exe'),
    path.resolve(rootDir, 'packages/electron/bin/ciadpi-x86_64.exe'),
    'F:\\Projects\\craft-sphere\\assets\\bin\\ciadpi.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function startByeDpi() {
  const running = await checkPort(BYEDPI_PORT);
  if (running) {
    console.log('[ByeDPI] Служба обхода уже активна на 127.0.0.1:' + BYEDPI_PORT);
    return;
  }

  const binPath = resolveByeDpiBinary();
  if (!binPath) {
    console.warn('[ByeDPI] Бинарный файл ciadpi.exe не найден, пропускаем.');
    return;
  }

  const args = [
    '-i', '127.0.0.1',
    '-p', String(BYEDPI_PORT),
    '--split', '1',
    '--disorder', '3+s',
    '--mod-http=h,d',
    '--auto=torst',
    '--tlsrec', '1+s',
  ];

  try {
    byedpiProc = spawn(binPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    byedpiProc.on('error', (err) => {
      console.warn('[ByeDPI] Ошибка процесса:', err.message);
    });
    console.log('[ByeDPI] Служба обхода запущена на 127.0.0.1:' + BYEDPI_PORT);
  } catch (err) {
    console.warn('[ByeDPI] Не удалось запустить службу:', err.message);
  }
}

async function startBackend() {
  const running = await checkPort(BACKEND_PORT);
  if (running) {
    console.log('[Backend] Fastify сервер уже запущен на http://127.0.0.1:' + BACKEND_PORT);
    return;
  }

  const entryDist = path.resolve(backendDir, 'dist/index.js');
  const entryTs = path.resolve(backendDir, 'src/index.ts');

  if (fs.existsSync(entryDist)) {
    console.log('[Backend] Запуск скомпилированного сервера (Node.js)...');
    backendProc = spawn(process.execPath, [entryDist], {
      cwd: backendDir,
      env: {
        ...process.env,
        PORT: String(BACKEND_PORT),
        HEADLESS: '1',
        NODE_ENV: 'production',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } else {
    console.log('[Backend] Запуск в режиме разработки (tsx)...');
    const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    backendProc = spawn(npxCmd, ['tsx', entryTs], {
      cwd: backendDir,
      env: {
        ...process.env,
        PORT: String(BACKEND_PORT),
        HEADLESS: '1',
        NODE_ENV: 'development',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  backendProc.stdout.on('data', (chunk) => {
    const text = chunk.toString();
    if (showLiveLogs) {
      process.stdout.write(text);
    }
  });

  backendProc.stderr.on('data', (chunk) => {
    process.stderr.write(chunk.toString());
  });

  backendProc.on('exit', (code) => {
    if (!isShuttingDown) {
      console.log(`[Backend] Процесс завершился с кодом ${code}`);
    }
    backendProc = null;
  });

  // Ждем доступности порта
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await checkPort(BACKEND_PORT)) {
      break;
    }
  }
}

function sendApiRequest(method, endpoint, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      `http://127.0.0.1:${BACKEND_PORT}${endpoint}`,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
        timeout: 5000,
      },
      (res) => {
        let raw = '';
        res.on('data', (d) => (raw += d));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: raw ? JSON.parse(raw) : null });
          } catch {
            resolve({ status: res.statusCode, data: raw });
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Таймаут запроса к API'));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

function printBanner() {
  console.log('\n' + '═'.repeat(74));
  console.log('   CRAFTSPHERE 2.0 — АВТОНОМНЫЙ ЗАПУСК БЕЗ GUI (HEADLESS DAEMON)');
  console.log('═'.repeat(74));
  console.log('  • Web-интерфейс (браузер) : http://127.0.0.1:' + BACKEND_PORT);
  console.log('  • Minecraft порт         : 25565 (локально и в локальной сети LAN)');
  console.log('  • Служба ByeDPI (обход)   : 127.0.0.1:' + BYEDPI_PORT);
  console.log('  • Дизайн Web-оболочки    : Swiss Clean UI (Obsidian / Light)');
  console.log('─'.repeat(74));
  console.log('  Команды управления (введите в терминале):');
  console.log('    status        — Состояние сервера, RAM, онлайн игроков');
  console.log('    start         — Запустить Minecraft сервер');
  console.log('    stop          — Безопасно остановить сервер и сохранить мир');
  console.log('    restart       — Перезапустить сервер');
  console.log('    players       — Список игроков онлайн');
  console.log('    cmd <текст>   — Отправить команду в консоль Minecraft (op, say и т.д.)');
  console.log('    tunnel        — Статус P2P-туннеля для игры с друзьями');
  console.log('    open          — Открыть Web UI в браузере');
  console.log('    logs          — Включить/выключить вывод логов Minecraft');
  console.log('    help          — Показать эту справку');
  console.log('    exit / quit   — Корректное завершение и выход');
  console.log('═'.repeat(74) + '\n');
}

async function handleCommand(cmd) {
  const trimmed = cmd.trim();
  if (!trimmed) return;

  const parts = trimmed.split(' ');
  const action = parts[0].toLowerCase();
  const arg = parts.slice(1).join(' ');

  switch (action) {
    case 'help':
      printBanner();
      break;

    case 'open': {
      const url = `http://127.0.0.1:${BACKEND_PORT}`;
      console.log(`[Headless] Открытие интерфейса в браузере: ${url}`);
      const openCmd = process.platform === 'win32' ? `start ${url}` : `xdg-open ${url}`;
      spawn(openCmd, { shell: true, detached: true, stdio: 'ignore' });
      break;
    }

    case 'logs': {
      showLiveLogs = !showLiveLogs;
      console.log(`[Headless] Живые логи Minecraft: ${showLiveLogs ? 'ВКЛЮЧЕНЫ' : 'ОТКЛЮЧЕНЫ'}`);
      break;
    }

    case 'status': {
      try {
        const res = await sendApiRequest('GET', '/api/server/state');
        if (res.status === 200 && res.data) {
          const s = res.data;
          console.log('\n─── [СТАТУС CRAFTSPHERE] ───');
          console.log(`  Состояние    : ${s.status.toUpperCase()}`);
          console.log(`  ПО / Версия  : ${s.software || 'PaperMC'} ${s.version || '1.20.4'}`);
          console.log(`  Порт         : ${s.port || 25565}`);
          console.log(`  Память RAM   : ${s.metrics?.memoryUsedMb || 0} МБ / ${s.metrics?.memoryMaxMb || 2048} МБ`);
          console.log(`  Игроки онлайн: ${s.onlinePlayers?.length || 0} / ${s.maxPlayers || 20}`);
          console.log(`  Туннель      : ${s.tunnel?.active ? 'АКТИВЕН (' + s.tunnel.shareUrl + ')' : 'Не запущен'}`);
          console.log('─────────────────────────────\n');
        } else {
          console.log('[Headless] Не удалось получить статус:', res.data);
        }
      } catch (err) {
        console.error('[Headless] Ошибка запроса статуса:', err.message);
      }
      break;
    }

    case 'start': {
      console.log('[Headless] Запуск сервера Minecraft...');
      try {
        const res = await sendApiRequest('POST', '/api/server/start');
        console.log('[Headless] Ответ сервера:', res.data?.message || res.data || 'OK');
      } catch (err) {
        console.error('[Headless] Ошибка запуска:', err.message);
      }
      break;
    }

    case 'stop': {
      console.log('[Headless] Остановка сервера Minecraft...');
      try {
        const res = await sendApiRequest('POST', '/api/server/stop');
        console.log('[Headless] Ответ сервера:', res.data?.message || res.data || 'OK');
      } catch (err) {
        console.error('[Headless] Ошибка остановки:', err.message);
      }
      break;
    }

    case 'restart': {
      console.log('[Headless] Перезапуск сервера Minecraft...');
      try {
        const res = await sendApiRequest('POST', '/api/server/restart');
        console.log('[Headless] Ответ сервера:', res.data?.message || res.data || 'OK');
      } catch (err) {
        console.error('[Headless] Ошибка перезапуска:', err.message);
      }
      break;
    }

    case 'players': {
      try {
        const res = await sendApiRequest('GET', '/api/players');
        if (res.status === 200 && Array.isArray(res.data)) {
          console.log(`\n─── [ИГРОКИ ОНЛАЙН (${res.data.length})] ───`);
          if (res.data.length === 0) {
            console.log('  (Нет активных игроков)');
          } else {
            res.data.forEach((p, idx) => console.log(`  ${idx + 1}. ${p.name || p}`));
          }
          console.log('───────────────────────────────\n');
        } else {
          console.log('[Headless] Ответ:', res.data);
        }
      } catch (err) {
        console.error('[Headless] Ошибка получения списка игроков:', err.message);
      }
      break;
    }

    case 'cmd': {
      if (!arg) {
        console.log('[Headless] Укажите команду. Пример: cmd op Notch');
        return;
      }
      console.log(`[Headless] Отправка команды: ${arg}`);
      try {
        const res = await sendApiRequest('POST', '/api/console/command', { command: arg });
        console.log('[Headless] Результат:', res.data?.message || res.data || 'Команда отправлена');
      } catch (err) {
        console.error('[Headless] Ошибка отправки команды:', err.message);
      }
      break;
    }

    case 'tunnel': {
      try {
        const res = await sendApiRequest('GET', '/api/tunnel/status');
        console.log('\n─── [СТАТУС ТУННЕЛЯ] ───');
        console.log(`  Активен: ${res.data?.active ? 'ДА' : 'НЕТ'}`);
        if (res.data?.shareUrl) console.log(`  Ссылка для друзей: ${res.data.shareUrl}`);
        if (res.data?.publicAddress) console.log(`  Адрес: ${res.data.publicAddress}:${res.data?.port || 25565}`);
        console.log('────────────────────────\n');
      } catch (err) {
        console.error('[Headless] Ошибка запроса туннеля:', err.message);
      }
      break;
    }

    case 'exit':
    case 'quit':
      await shutdown();
      break;

    default:
      console.log(`[Headless] Неизвестная команда "${action}". Введите "help" для списка команд.`);
      break;
  }
}

async function shutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log('\n[Headless] Завершение работы CraftSphere...');
  try {
    await sendApiRequest('POST', '/api/server/stop');
  } catch {}

  if (backendProc && !backendProc.killed) {
    backendProc.kill('SIGTERM');
  }
  if (byedpiProc && !byedpiProc.killed) {
    byedpiProc.kill();
  }

  console.log('[Headless] Службы остановлены. До свидания!\n');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function main() {
  console.log('[Headless] Запуск CraftSphere без графической оболочки...');
  await startByeDpi();
  await startBackend();
  printBanner();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: 'craftsphere> ',
  });

  rl.prompt();

  rl.on('line', async (line) => {
    await handleCommand(line);
    if (!isShuttingDown) {
      rl.prompt();
    }
  });

  rl.on('close', shutdown);
}

main().catch((err) => {
  console.error('[Headless FATAL] Ошибка запуска:', err);
  process.exit(1);
});
