import http from 'http';

const BASE_URL = 'http://127.0.0.1:3001';

const tests = [
  {
    name: 'Статус сервера и сетевые адреса (/api/server/state)',
    path: '/api/server/state',
    validate: (d) =>
      Boolean(
        d.status &&
        d.metrics &&
        d.port === 25565 &&
        typeof d.localAddress === 'string' &&
        typeof d.lanAddress === 'string' &&
        typeof d.onlineMode === 'boolean'
      )
  },
  {
    name: 'Переключение online-mode лицензии (/api/server/online-mode)',
    path: '/api/server/online-mode',
    method: 'POST',
    body: { enabled: true },
    validate: (d) => d && typeof d.success === 'boolean' && typeof d.onlineMode === 'boolean'
  },
  {
    name: 'Настройки server.properties (/api/server/properties)',
    path: '/api/server/properties',
    validate: (d) => typeof d === 'object' && ('motd' in d || 'server-port' in d)
  },
  {
    name: 'Ядра Paper (1.7.10 - 26.x) (/api/cores?software=paper)',
    path: '/api/cores?software=paper',
    validate: (d) => Array.isArray(d) && d.length > 0 && d.some(v => v.gameVersion === '1.7.10' || v.gameVersion === '1.8.8')
  },
  {
    name: 'Ядра Vanilla (/api/cores?software=vanilla)',
    path: '/api/cores?software=vanilla',
    validate: (d) => Array.isArray(d) && d.length > 0
  },
  {
    name: 'Ядра Purpur (/api/cores?software=purpur)',
    path: '/api/cores?software=purpur',
    validate: (d) => Array.isArray(d) && d.length > 0
  },
  {
    name: 'Поиск модов Modrinth (source=modrinth) (/api/mods/search?q=fabric-api&type=mod&source=modrinth)',
    path: '/api/mods/search?q=fabric-api&type=mod&source=modrinth',
    validate: (d) => Array.isArray(d) && d.length > 0
  },
  {
    name: 'Поиск плагинов Hangar (source=hangar) (/api/mods/search?q=viaversion&source=hangar)',
    path: '/api/mods/search?q=viaversion&source=hangar',
    validate: (d) => Array.isArray(d)
  },
  {
    name: 'Списки игроков (/api/players)',
    path: '/api/players',
    validate: (d) => Array.isArray(d.ops) && Array.isArray(d.whitelist) && Array.isArray(d.banned)
  },
  {
    name: 'Файловый менеджер (/api/files?path=)',
    path: '/api/files?path=',
    validate: (d) => Array.isArray(d)
  },
  {
    name: 'Список миров (/api/worlds)',
    path: '/api/worlds',
    validate: (d) => Array.isArray(d)
  },
  {
    name: 'Список бэкапов (/api/backups)',
    path: '/api/backups',
    validate: (d) => Array.isArray(d)
  },
  {
    name: 'P2P туннель конфигурация (/api/tunnel/config)',
    path: '/api/tunnel/config',
    validate: (d) => typeof d.enabled === 'boolean' && d.publicAddress
  },
  {
    name: 'Ресурсы системы и CPU потоки (/api/system/resources)',
    path: '/api/system/resources',
    validate: (d) => typeof d.totalSystemMb === 'number' && typeof d.availableCpuCores === 'number' && d.availableCpuCores > 0
  },
  {
    name: 'Прогресс скачивания ядра (/api/software/progress)',
    path: '/api/software/progress',
    validate: (d) => d && typeof d.status === 'string' && typeof d.percent === 'number'
  },
  {
    name: 'Статус автозапуска Windows (/api/autostart)',
    path: '/api/autostart',
    validate: (d) => typeof d.enabled === 'boolean' && Array.isArray(d.serverIds) && typeof d.isTaskRegistered === 'boolean'
  },
  {
    name: 'Сканирование сервера (/api/servers/scan)',
    path: '/api/servers/scan',
    method: 'POST',
    body: { targetDir: 'server' },
    validate: (d) => d.success === true && d.server && typeof d.server.port === 'number'
  }
];

async function run() {
  console.log(`=== CraftSphere Zero-Mocks API Verification (${tests.length}/${tests.length}) ===\n`);
  let passed = 0;
  for (const t of tests) {
    const start = performance.now();
    try {
      const options = {
        method: t.method || 'GET',
        headers: {}
      };
      if (t.body) {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(t.body);
      }
      const res = await fetch(`${BASE_URL}${t.path}`, options);
      const duration = (performance.now() - start).toFixed(1);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const valid = t.validate(data);
      if (!valid) throw new Error('Некорректная схема ответа');
      console.log(`✓ [${duration.padStart(5)} ms] ${t.name}: 200 OK`);
      passed++;
    } catch (err) {
      console.error(`✗ ${t.name}: ОШИБКА (${err.message})`);
    }
  }
  console.log(`\nИтог: ${passed}/${tests.length} эндпоинтов успешно верифицированы.`);
  if (passed === tests.length) {
    process.exit(0);
  } else {
    process.exit(1);
  }
}

run();
