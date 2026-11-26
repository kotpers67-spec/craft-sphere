import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { ServerManager } from '../src/server-manager.js';

describe('Real ServerManager server.properties Parser & Writer', () => {
  let tempServerDir = '';
  let manager: ServerManager;

  beforeEach(() => {
    tempServerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-props-test-'));
    manager = new ServerManager(tempServerDir);
  });

  afterEach(() => {
    if (tempServerDir && fs.existsSync(tempServerDir)) {
      fs.rmSync(tempServerDir, { recursive: true, force: true });
    }
  });

  it('корректно читает server.properties с диска с типизацией булевых и числовых значений', () => {
    const raw = [
      '# Minecraft server properties',
      'server-port=25570',
      'max-players=32',
      'gamemode=creative',
      'difficulty=hard',
      'pvp=false',
      'online-mode=false',
      'motd=CraftSphere Real Test',
      'level-seed=987654321',
    ].join('\n');

    fs.writeFileSync(path.join(tempServerDir, 'server.properties'), raw, 'utf8');
    const props = manager.readProperties();

    assert.equal(props['server-port'], 25570);
    assert.equal(props['max-players'], 32);
    assert.equal(props.gamemode, 'creative');
    assert.equal(props.difficulty, 'hard');
    assert.equal(props.pvp, false);
    assert.equal(props['online-mode'], false);
    assert.equal(props.motd, 'CraftSphere Real Test');
    assert.equal(props['level-seed'], 987654321);
  });

  it('записывает изменения через writeProperties на диск и сохраняет остальные ключи', () => {
    manager.writeProperties({
      'server-port': 25580,
      'max-players': 50,
      pvp: false,
      motd: 'Updated Real Server',
    });

    const content = fs.readFileSync(path.join(tempServerDir, 'server.properties'), 'utf8');
    assert.ok(content.includes('server-port=25580'));
    assert.ok(content.includes('max-players=50'));
    assert.ok(content.includes('pvp=false'));
    assert.ok(content.includes('motd=Updated Real Server'));

    const reloaded = manager.readProperties();
    assert.equal(reloaded['server-port'], 25580);
    assert.equal(reloaded['max-players'], 50);
  });

  it('переключает online-mode через setOnlineMode и отражает это в getOnlineMode', () => {
    manager.setOnlineMode(true);
    assert.equal(manager.getOnlineMode(), true);
    manager.setOnlineMode(false);
    assert.equal(manager.getOnlineMode(), false);
  });

  it('switchServerDir корректно обновляет jarName для нового каталога без сохранения старого имени', async () => {
    const secondDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-srv2-'));
    try {
      manager.switchServerDir(tempServerDir, 'paper-1.20.4.jar');
      manager.switchServerDir(secondDir);
      const startRes = await manager.start();
      assert.equal(startRes.success, false);
      assert.ok(startRes.message.includes('server.jar'));
      assert.ok(!startRes.message.includes('paper-1.20.4.jar'));
    } finally {
      fs.rmSync(secondDir, { recursive: true, force: true });
    }
  });

  it('start() отклоняет запуск с понятной ошибкой, если server-port уже занят', async () => {
    const srv = net.createServer();
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const addr = srv.address();
    const occupiedPort = typeof addr === 'object' && addr ? addr.port : 25599;
    try {
      manager.writeProperties({ 'server-port': occupiedPort });
      const res = await manager.start();
      assert.equal(res.success, false);
      assert.ok(res.message.includes(String(occupiedPort)));
      assert.ok(res.message.includes('занят'));
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
