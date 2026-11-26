import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/server/state`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Real backend did not start within ${timeoutMs}ms at ${baseUrl}`);
}

describe('Real Fastify Backend REST API', () => {
  let proc: ChildProcess | null = null;
  let baseUrl = '';
  let tempDir = '';

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-real-api-'));
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    const __filename = fileURLToPath(import.meta.url);
    const entryPoint = path.resolve(path.dirname(__filename), '..', 'dist', 'index.js');

    proc = spawn(process.execPath, [entryPoint], {
      cwd: tempDir,
      env: {
        ...process.env,
        PORT: String(port),
        CRAFTSPHERE_SERVER_DIR: tempDir,
      },
      stdio: 'ignore',
    });

    await waitForHealth(baseUrl);
  });

  after(async () => {
    if (proc && !proc.killed) {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
    }
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('GET /api/server/state возвращает реальный ServerFullState', async () => {
    const res = await fetch(`${baseUrl}/api/server/state`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;

    assert.equal(body.status, 'offline');
    assert.equal(typeof body.port, 'number');
    assert.equal(typeof body.metrics?.tps, 'number');
    assert.ok(body.tunnel);
  });

  it('POST/GET/DELETE /api/players/ops реально записывает и удаляет ops.json', async () => {
    const addRes = await fetch(`${baseUrl}/api/players/ops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'RealTester' }),
    });
    assert.equal(addRes.status, 200);
    const addBody = (await addRes.json()) as any;
    assert.equal(addBody.success, true);

    const listRes = await fetch(`${baseUrl}/api/players`);
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as any;
    assert.ok(Array.isArray(listBody.ops));
    assert.ok(listBody.ops.some((p: any) => p.name === 'RealTester'));

    const delRes = await fetch(`${baseUrl}/api/players/ops/RealTester`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
  });

  it('POST/GET /api/server/properties реально обновляет server.properties на диске', async () => {
    const saveRes = await fetch(`${baseUrl}/api/server/properties`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 'max-players': 42, motd: 'Real API Test' }),
    });
    assert.equal(saveRes.status, 200);

    const getRes = await fetch(`${baseUrl}/api/server/properties`);
    assert.equal(getRes.status, 200);
    const props = (await getRes.json()) as any;
    assert.equal(props['max-players'], 42);
    assert.equal(props.motd, 'Real API Test');
  });

  it('POST /api/tunnel/config переключает реальный LAN и отклоняет заглушки', async () => {
    const lanRes = await fetch(`${baseUrl}/api/tunnel/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, type: 'lan', port: 25565 }),
    });
    assert.equal(lanRes.status, 200);
    const lanBody = (await lanRes.json()) as any;
    assert.equal(lanBody.type, 'lan');

    const wgRes = await fetch(`${baseUrl}/api/tunnel/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, type: 'wireguard', port: 25565 }),
    });
    assert.equal(wgRes.status, 200);
    const wgBody = (await wgRes.json()) as any;
    assert.equal(wgBody.isOnline, false);
    assert.ok(wgBody.error);
  });

  it('POST/GET /api/settings сохраняет curseforgeApiKey и настройки на диск', async () => {
    const saveRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ curseforgeApiKey: 'test-cf-key-123', language: 'ru' }),
    });
    assert.equal(saveRes.status, 200);

    const getRes = await fetch(`${baseUrl}/api/settings`);
    assert.equal(getRes.status, 200);
    const settings = (await getRes.json()) as any;
    assert.equal(settings.curseforgeApiKey, 'test-cf-key-123');
    assert.equal(settings.language, 'ru');
  });
});
