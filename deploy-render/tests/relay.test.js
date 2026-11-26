import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRelayApp } from '../render-signaling-server.js';

function createTempDataFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `cs-relay-${name}-`));
  return {
    dir,
    file: path.join(dir, 'state.json'),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

describe('CraftSphere Render Relay API & Security', () => {
  it('GET /healthz и GET / возвращают расширенную телеметрию и persistence', async () => {
    const tmp = createTempDataFile('health');
    const app = buildRelayApp({ dataFile: tmp.file });
    try {
      const healthRes = await app.inject({ method: 'GET', url: '/healthz' });
      assert.equal(healthRes.statusCode, 200);
      const healthJson = healthRes.json();
      assert.equal(healthJson.status, 'alive');
      assert.ok(healthJson.time);
      assert.equal(typeof healthJson.uptimeSeconds, 'number');
      assert.equal(typeof healthJson.activeRooms, 'number');
      assert.equal(typeof healthJson.activeUsers, 'number');
      assert.equal(healthJson.persistence.enabled, true);
      assert.equal(healthJson.persistence.mode, 'json-file');

      const rootRes = await app.inject({ method: 'GET', url: '/' });
      assert.equal(rootRes.statusCode, 200);
      assert.equal(rootRes.json().status, 'ok');
      assert.equal(typeof rootRes.json().uptimeSeconds, 'number');
    } finally {
      await app.close();
      tmp.cleanup();
    }
  });

  it('POST /api/rooms/register генерирует hostToken при отсутствии, защищает обновление и deregister', async () => {
    const tmp = createTempDataFile('hosttoken');
    const app = buildRelayApp({ dataFile: tmp.file, rateLimitMax: 20 });
    try {
      // 1. Создание комнаты без hostToken — сервер генерирует токен
      const regAuto = await app.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: {
          roomCode: 'ab12cd',
          serverAddress: 'play.example.com:25565',
          gameVersion: '1.16.5',
          motd: 'Purpur Survival',
          software: 'purpur',
          connectionType: 'playit',
        },
      });
      assert.equal(regAuto.statusCode, 200);
      const regAutoJson = regAuto.json();
      assert.equal(regAutoJson.roomCode, 'AB12CD');
      assert.match(regAutoJson.hostToken, /^[a-f0-9]{48}$/);

      // GET /api/rooms/:code не утекает hostToken
      const getRes = await app.inject({ method: 'GET', url: '/api/rooms/AB12CD' });
      assert.equal(getRes.statusCode, 200);
      const room = getRes.json();
      assert.equal(room.serverAddress, 'play.example.com:25565');
      assert.equal(room.connectionType, 'playit');
      assert.equal(room.hostToken, undefined);

      // GET /join/:code не утекает hostToken
      const joinRes = await app.inject({ method: 'GET', url: '/join/AB12CD' });
      assert.equal(joinRes.statusCode, 200);
      assert.ok(!joinRes.body.includes(regAutoJson.hostToken));

      // Попытка обновить комнату без токена или с чужим токеном блокируется (403)
      const hijackNoToken = await app.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: { roomCode: 'AB12CD', serverAddress: 'evil.example.com:25565' },
      });
      assert.equal(hijackNoToken.statusCode, 403);

      const hijackWrongToken = await app.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: {
          roomCode: 'AB12CD',
          serverAddress: 'evil.example.com:25565',
          hostToken: 'wrong-token',
        },
      });
      assert.equal(hijackWrongToken.statusCode, 403);

      // Обновление с выданным токеном разрешено
      const updateRes = await app.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: {
          roomCode: 'AB12CD',
          serverAddress: 'play2.example.com:25566',
          hostToken: regAutoJson.hostToken,
        },
      });
      assert.equal(updateRes.statusCode, 200);
      assert.equal(updateRes.json().hostToken, regAutoJson.hostToken);

      // Deregister без верного токена блокируется (403)
      const badDereg = await app.inject({
        method: 'POST',
        url: '/api/rooms/deregister',
        payload: { roomCode: 'AB12CD', hostToken: 'wrong-token' },
      });
      assert.equal(badDereg.statusCode, 403);

      // Deregister с верным токеном удаляет комнату
      const deregRes = await app.inject({
        method: 'POST',
        url: '/api/rooms/deregister',
        payload: { roomCode: 'AB12CD', hostToken: regAutoJson.hostToken },
      });
      assert.equal(deregRes.statusCode, 200);
      assert.equal(deregRes.json().removed, true);

      const afterDereg = await app.inject({ method: 'GET', url: '/api/rooms/AB12CD' });
      assert.equal(afterDereg.statusCode, 404);
    } finally {
      await app.close();
      tmp.cleanup();
    }
  });

  it('Атомарное сохранение состояния на диск и восстановление после рестарта', async () => {
    const tmp = createTempDataFile('persist');
    const app1 = buildRelayApp({ dataFile: tmp.file });
    let issuedHostToken;
    let issuedUserToken;

    try {
      const regRes = await app1.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: {
          roomCode: 'PERS12',
          serverAddress: 'mc.persist.example:25565',
          motd: 'Persistent World',
        },
      });
      assert.equal(regRes.statusCode, 200);
      issuedHostToken = regRes.json().hostToken;

      const hbRes = await app1.inject({
        method: 'POST',
        url: '/api/friends/heartbeat',
        payload: {
          userTag: 'PERSIST#1',
          nickname: 'Persister',
          isPlaying: true,
          roomCode: 'PERS12',
        },
      });
      assert.equal(hbRes.statusCode, 200);
      issuedUserToken = hbRes.json().userToken;
    } finally {
      await app1.close();
    }

    assert.ok(fs.existsSync(tmp.file));
    assert.ok(!fs.existsSync(`${tmp.file}.tmp`));

    const app2 = buildRelayApp({ dataFile: tmp.file });
    try {
      const getRoom = await app2.inject({ method: 'GET', url: '/api/rooms/PERS12' });
      assert.equal(getRoom.statusCode, 200);
      assert.equal(getRoom.json().motd, 'Persistent World');

      // Защита hostToken сохранилась после рестарта
      const hijack = await app2.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: { roomCode: 'PERS12', serverAddress: 'evil.example:25565', hostToken: 'bad' },
      });
      assert.equal(hijack.statusCode, 403);

      const validUpdate = await app2.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: { roomCode: 'PERS12', serverAddress: 'mc.persist.example:25566', hostToken: issuedHostToken },
      });
      assert.equal(validUpdate.statusCode, 200);

      // Защита userToken сохранилась после рестарта
      const badHb = await app2.inject({
        method: 'POST',
        url: '/api/friends/heartbeat',
        payload: { userTag: 'PERSIST#1', userToken: 'wrong' },
      });
      assert.equal(badHb.statusCode, 403);

      const okHb = await app2.inject({
        method: 'POST',
        url: '/api/friends/heartbeat',
        payload: { userTag: 'PERSIST#1', userToken: issuedUserToken, isPlaying: false },
      });
      assert.equal(okHb.statusCode, 200);
    } finally {
      await app2.close();
      tmp.cleanup();
    }
  });

  it('Обработка невалидного и просроченного (TTL) кода комнаты + строгая валидация serverAddress', async () => {
    const tmp = createTempDataFile('ttl-val');
    const app = buildRelayApp({ dataFile: tmp.file, roomTtlMs: 40 });
    try {
      const badCodeRes = await app.inject({ method: 'GET', url: '/api/rooms/!!' });
      assert.equal(badCodeRes.statusCode, 400);

      const invalidAddresses = [
        '127.0.0.1:25565<script>alert(1)</script>',
        'play.example.com:0',
        'play.example.com:65536',
        'play.example.com:abc',
        'play example.com:25565',
        'http://play.example.com:25565',
        'bad..host.com:25565',
        'host\n.example.com',
        '',
      ];
      for (const badAddr of invalidAddresses) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/rooms/register',
          payload: { roomCode: 'VAL123', serverAddress: badAddr },
        });
        assert.equal(res.statusCode, 400, `Expected 400 for serverAddress=${JSON.stringify(badAddr)}`);
      }

      const validIpv6 = await app.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: { roomCode: 'IPV612', serverAddress: '[2001:db8::1]:25565' },
      });
      assert.equal(validIpv6.statusCode, 200);

      await app.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: { roomCode: 'XYZ789', serverAddress: '1.2.3.4:25565' },
      });

      await new Promise((r) => setTimeout(r, 60));
      const expiredRes = await app.inject({ method: 'GET', url: '/api/rooms/XYZ789' });
      assert.equal(expiredRes.statusCode, 404);
    } finally {
      await app.close();
      tmp.cleanup();
    }
  });

  it('Экранирование XSS payload в motd/software на /join/:code, Swiss Clean UI и оба deep links', async () => {
    const tmp = createTempDataFile('xss-ui');
    const app = buildRelayApp({ dataFile: tmp.file });
    try {
      const regRes = await app.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: {
          roomCode: 'XSS123',
          serverAddress: '127.0.0.1:25565',
          motd: '<script>alert(1)</script>',
          software: '<img src=x onerror=alert(2)>',
          gameVersion: '1.16.5',
        },
      });
      assert.equal(regRes.statusCode, 200);

      const joinRes = await app.inject({ method: 'GET', url: '/join/XSS123' });
      assert.equal(joinRes.statusCode, 200);
      assert.ok(!joinRes.body.includes('<script>alert(1)</script>'));
      assert.ok(!joinRes.body.toLowerCase().includes('<img src=x onerror=alert(2)>'));
      assert.ok(joinRes.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
      assert.ok(joinRes.body.includes('&lt;IMG SRC=X ONERROR=ALERT(2)&gt;'));
      assert.ok(joinRes.body.includes('craft-sphere://join/XSS123'));
      assert.ok(joinRes.body.includes('mcbridge://join/XSS123'));
      // Проверка Swiss Clean UI (без градиентов и box-shadow, с tabular-nums и темой #09090b/#ffffff)
      assert.ok(joinRes.body.includes('#09090b'));
      assert.ok(joinRes.body.includes('#ffffff'));
      assert.ok(joinRes.body.includes('tabular-nums'));
      assert.ok(!joinRes.body.includes('linear-gradient'));
      assert.ok(!joinRes.body.includes('radial-gradient'));
      assert.ok(!joinRes.body.includes('box-shadow'));

      const ogRes = await app.inject({ method: 'GET', url: '/api/og/XSS123' });
      assert.equal(ogRes.statusCode, 200);
      assert.ok(ogRes.headers['content-type'].includes('image/svg+xml'));
      assert.ok(ogRes.body.includes('XSS123'));
      assert.ok(!ogRes.body.includes('<script>alert(1)</script>'));
      assert.ok(!ogRes.body.includes('linearGradient'));
    } finally {
      await app.close();
      tmp.cleanup();
    }
  });

  it('userToken в heartbeat, защита userStatuses от перезаписи в register и rate limiting с Retry-After', async () => {
    const tmp = createTempDataFile('friends');
    const app = buildRelayApp({ dataFile: tmp.file, rateLimitMax: 3, rateLimitWindowMs: 5000 });
    try {
      const hbRes = await app.inject({
        method: 'POST',
        url: '/api/friends/heartbeat',
        payload: {
          userTag: 'USER#1234',
          nickname: 'Alex',
          isPlaying: true,
          roomCode: 'ABC123',
          gameVersion: '1.16.5',
        },
      });
      assert.equal(hbRes.statusCode, 200);
      const { userToken } = hbRes.json();
      assert.match(userToken, /^[a-f0-9]{48}$/);

      // Неверный userToken отклоняется (403)
      const badHbRes = await app.inject({
        method: 'POST',
        url: '/api/friends/heartbeat',
        payload: { userTag: 'USER#1234', userToken: 'wrong-token', isPlaying: false },
      });
      assert.equal(badHbRes.statusCode, 403);

      // register с hostUserTag без верного userToken не перезаписывает защищённый userStatuses
      const hijackStatusReg = await app.inject({
        method: 'POST',
        url: '/api/rooms/register',
        payload: {
          roomCode: 'EVL123',
          serverAddress: 'evil.example:25565',
          motd: 'Hijacked Server',
          hostUserTag: 'USER#1234',
        },
      });
      assert.equal(hijackStatusReg.statusCode, 200);

      const checkRes = await app.inject({
        method: 'POST',
        url: '/api/friends/check',
        payload: { friendTags: ['USER#1234', 'OFFLINE#9999'] },
      });
      assert.equal(checkRes.statusCode, 200);
      const friends = checkRes.json().friends;
      assert.equal(friends['USER#1234'].isOnline, true);
      assert.equal(friends['USER#1234'].isPlaying, true);
      assert.equal(friends['USER#1234'].roomCode, 'ABC123');
      assert.equal(friends['USER#1234'].userToken, undefined);
      assert.equal(friends['OFFLINE#9999'].isOnline, false);

      // Превышение лимита на heartbeat -> 429 + Retry-After
      await app.inject({ method: 'POST', url: '/api/friends/heartbeat', payload: { userTag: 'U1' } });
      const limited = await app.inject({ method: 'POST', url: '/api/friends/heartbeat', payload: { userTag: 'U1' } });
      assert.equal(limited.statusCode, 429);
      assert.ok(Number(limited.headers['retry-after']) >= 1);

      // Rate limiting на deregister -> 429 + Retry-After
      for (let i = 0; i < 3; i++) {
        await app.inject({ method: 'POST', url: '/api/rooms/deregister', payload: { roomCode: 'NOPE12' } });
      }
      const limitedDereg = await app.inject({
        method: 'POST',
        url: '/api/rooms/deregister',
        payload: { roomCode: 'NOPE12' },
      });
      assert.equal(limitedDereg.statusCode, 429);
      assert.ok(Number(limitedDereg.headers['retry-after']) >= 1);
    } finally {
      await app.close();
      tmp.cleanup();
    }
  });

  it('CORS в production требует ALLOWED_ORIGINS для браузерных Origin', async () => {
    const tmp = createTempDataFile('cors');
    const app = buildRelayApp({ dataFile: tmp.file, nodeEnv: 'production', allowedOrigins: '' });
    try {
      const blockedCors = await app.inject({
        method: 'GET',
        url: '/healthz',
        headers: { origin: 'https://evil.example' },
      });
      assert.equal(blockedCors.headers['access-control-allow-origin'], undefined);

      const appAllowed = buildRelayApp({
        dataFile: tmp.file,
        nodeEnv: 'production',
        allowedOrigins: 'https://app.craftsphere.example',
      });
      try {
        const okCors = await appAllowed.inject({
          method: 'GET',
          url: '/healthz',
          headers: { origin: 'https://app.craftsphere.example' },
        });
        assert.equal(okCors.headers['access-control-allow-origin'], 'https://app.craftsphere.example');
      } finally {
        await appAllowed.close();
      }
    } finally {
      await app.close();
      tmp.cleanup();
    }
  });
});
