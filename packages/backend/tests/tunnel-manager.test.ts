import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TunnelManager } from '../src/tunnel-manager.js';
import {
  isCgnatOrPrivateIp,
  parseIgdDescriptionXml,
  parseSoapFault,
} from '../src/upnp-client.js';

describe('TunnelManager & Networking Contracts (M1)', () => {
  it('генерирует 6-символьный код комнаты без неоднозначных символов (0, O, 1, I)', () => {
    const manager = new TunnelManager(25565);
    const code = manager.getRoomCode();

    assert.match(code, /^[2-9A-HJ-KM-NP-Z]{6}$/);
    assert.equal(manager.validateRoomCode(code), true);
    assert.equal(/[01OI]/.test(code), false);
  });

  it('регенерирует код комнаты и обновляет канонический inviteLink', () => {
    const manager = new TunnelManager(25565);
    const newCode = manager.regenerateRoomCode();

    assert.match(newCode, /^[2-9A-HJ-KM-NP-Z]{6}$/);
    const status = manager.getStatus();

    assert.equal(status.roomCode, newCode);
    assert.ok(status.inviteLink?.startsWith(`craft-sphere://join?code=${newCode}&proto=lan`));
    assert.equal(status.p2pRoom?.roomCode, newCode);
  });

  it('валидирует 6-символьные и MINE-XXXX коды и отклоняет некорректные', () => {
    const manager = new TunnelManager(25565);

    assert.equal(manager.validateRoomCode('A7B9K2'), true);
    assert.equal(manager.validateRoomCode('1ZEPE3'), true);
    assert.equal(manager.validateRoomCode('MINE-7491'), true);
    assert.equal(manager.validateRoomCode('CRAFT-9A3F'), true);

    assert.equal(manager.validateRoomCode(''), false);
    assert.equal(manager.validateRoomCode('123'), false);
    assert.equal(manager.validateRoomCode('MINE-'), false);
    assert.equal(manager.validateRoomCode('INVALID-ROOM-CODE-TOO-LONG'), false);
  });

  it('позволяет вручную установить проверенный код комнаты', () => {
    const manager = new TunnelManager(25565);
    assert.equal(manager.setRoomCode('MINE55'), true);
    assert.equal(manager.getRoomCode(), 'MINE55');
    assert.equal(manager.getStatus().roomCode, 'MINE55');

    assert.equal(manager.setRoomCode('bad'), false);
    assert.equal(manager.getRoomCode(), 'MINE55');
  });

  it('отклоняет удалённые заглушки wireguard и p2p-mesh без генерации 10.8.0.1', async () => {
    const manager = new TunnelManager(25565);

    const wgStatus = await manager.setConfig({ enabled: true, type: 'wireguard' });
    assert.equal(wgStatus.enabled, false);
    assert.equal(wgStatus.isOnline, false);
    assert.equal(wgStatus.address, '');
    assert.notEqual(wgStatus.publicAddress, '10.8.0.1:25565');
    assert.ok(wgStatus.error && wgStatus.error.length > 0);

    const meshStatus = await manager.setConfig({ enabled: true, type: 'p2p-mesh' });
    assert.equal(meshStatus.enabled, false);
    assert.equal(meshStatus.isOnline, false);
    assert.equal(meshStatus.address, '');
    assert.ok(meshStatus.error && meshStatus.error.length > 0);
  });

  it('поддерживает LAN и нормализует legacy local -> lan с реальным IPv4 и каноническим inviteLink', async () => {
    const manager = new TunnelManager(25565, {
      lanIpProvider: () => '192.168.1.42',
    });

    await manager.startTunnel('local');
    const status = manager.getStatus();

    assert.equal(status.type, 'lan');
    assert.equal(status.enabled, true);
    assert.equal(status.isOnline, true);
    assert.equal(status.address, '192.168.1.42:25565');
    assert.equal(status.publicAddress, '192.168.1.42:25565');
    assert.ok(status.inviteLink?.includes('craft-sphere://join?'));
    assert.ok(status.inviteLink?.includes('proto=lan'));
    assert.ok(status.inviteLink?.includes('addr=192.168.1.42%3A25565'));

    const offlineLan = new TunnelManager(25565, { lanIpProvider: () => null });
    await offlineLan.startTunnel('lan');
    const offlineStatus = offlineLan.getStatus();
    assert.equal(offlineStatus.isOnline, false);
    assert.equal(offlineStatus.address, '');
    assert.ok(offlineStatus.error && offlineStatus.error.length > 0);
  });

  it('ZeroTier честно возвращает ошибку без Network ID или при недоступном демоне (без фейковых IP)', async () => {
    const manager = new TunnelManager(25565);

    // 1. Нет Network ID
    await manager.startTunnel('zerotier');
    const noIdStatus = manager.getStatus();
    assert.equal(noIdStatus.type, 'zerotier');
    assert.equal(noIdStatus.isOnline, false);
    assert.equal(noIdStatus.address, '');
    assert.equal(noIdStatus.zerotierNetworkId, undefined);
    assert.ok(noIdStatus.error && noIdStatus.error.includes('Network ID'));

    // 2. С валидным Network ID при отсутствии/недоступности службы ZeroTier
    const statusWithId = await manager.setConfig({
      enabled: true,
      type: 'zerotier',
      networkId: '8056c2e21c000001',
    });
    assert.equal(statusWithId.type, 'zerotier');
    assert.equal(statusWithId.zerotierNetworkId, '8056c2e21c000001');
    // Если локальный демон не поднят, адрес не должен подделываться под 127.0.0.1 или 10.147.20.15
    if (!statusWithId.isOnline) {
      assert.equal(statusWithId.address, '');
      assert.ok(statusWithId.error && statusWithId.error.length > 0);
      assert.ok(!statusWithId.inviteLink?.includes('10.147.20.15'));
    }
  });

  it('UPnP корректно обрабатывает таймаут/CGNAT/ошибки без фейкового "UPnP mapped"', async () => {
    // 1. Проверка чистых хелперов CGNAT & XML
    assert.equal(isCgnatOrPrivateIp('100.64.12.5').isCgnatOrPrivate, true);
    assert.equal(isCgnatOrPrivateIp('192.168.0.1').isCgnatOrPrivate, true);
    assert.equal(isCgnatOrPrivateIp('10.0.0.5').isCgnatOrPrivate, true);
    assert.equal(isCgnatOrPrivateIp('172.16.5.1').isCgnatOrPrivate, true);
    assert.equal(isCgnatOrPrivateIp('0.0.0.0').isCgnatOrPrivate, true);
    assert.equal(isCgnatOrPrivateIp('93.184.216.34').isCgnatOrPrivate, false);

    const parsed = parseIgdDescriptionXml(
      `<root><device><serviceList><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl/IPConn</controlURL></service></serviceList></device></root>`,
      'http://192.168.1.1:5000/rootDesc.xml'
    );
    assert.deepEqual(parsed, {
      serviceType: 'urn:schemas-upnp-org:service:WANIPConnection:1',
      controlUrl: 'http://192.168.1.1:5000/ctl/IPConn',
    });

    assert.equal(
      parseSoapFault('<s:Fault><detail><UPnPError><errorCode>718</errorCode><errorDescription>ConflictInMappingEntry</errorDescription></UPnPError></detail></s:Fault>'),
      'ConflictInMappingEntry (код 718)'
    );

    // 2. Честный отказ UPnP через TunnelManager
    const failingUpnp = new TunnelManager(25565, {
      upnpMapper: async (port) => ({
        success: false,
        port,
        externalIp: '100.64.1.10',
        isCgnat: true,
        error: 'Обнаружен CGNAT провайдера (100.64.1.10)',
      }),
    });
    await failingUpnp.startTunnel('upnp');
    const failedStatus = failingUpnp.getStatus();
    assert.equal(failedStatus.type, 'upnp');
    assert.equal(failedStatus.isOnline, false);
    assert.equal(failedStatus.address, '');
    assert.equal(failedStatus.upnpExternalIp, '100.64.1.10');
    assert.ok(!failedStatus.publicAddress.includes('UPnP mapped'));
    assert.ok(failedStatus.error?.includes('CGNAT'));

    // 3. Успешный UPnP с внешним IP
    const workingUpnp = new TunnelManager(25565, {
      upnpMapper: async (port) => ({
        success: true,
        port,
        externalIp: '93.184.216.34',
        localIp: '192.168.1.42',
      }),
    });
    await workingUpnp.startTunnel('upnp');
    const okStatus = workingUpnp.getStatus();
    assert.equal(okStatus.isOnline, true);
    assert.equal(okStatus.address, '93.184.216.34:25565');
    assert.equal(okStatus.upnpExternalIp, '93.184.216.34');
    assert.ok(okStatus.inviteLink?.includes('proto=upnp'));
  });

  it('Playit.gg: missing_binary при отсутствии exe, парсинг claim/online/error и сброс без 5s kill', async () => {
    // 1. Отсутствует бинарник -> missing_binary без попытки spawn
    const missingMgr = new TunnelManager(25565, { playitExecutablePath: null });
    await missingMgr.startTunnel('playit');
    const missingStatus = missingMgr.getStatus();
    assert.equal(missingStatus.type, 'playit');
    assert.equal(missingStatus.playitState, 'missing_binary');
    assert.equal(missingStatus.isOnline, false);
    assert.equal(missingStatus.address, '');
    assert.ok(missingStatus.error && missingStatus.error.includes('playit.exe'));

    // 2. Парсинг stdout/stderr строк (ANSI, claimUrl, address, error)
    const parserMgr = new TunnelManager(25565, { playitExecutablePath: null });
    await parserMgr.setConfig({ enabled: false, type: 'playit' });

    parserMgr.processPlayitLine('\x1b[32mVisit https://playit.gg/claim/ab12CD34 to claim agent\x1b[0m');
    let st = parserMgr.getStatus();
    assert.equal(st.playitState, 'claiming');
    assert.equal(st.claimUrl, 'https://playit.gg/claim/ab12CD34');
    assert.equal(st.isOnline, false);

    parserMgr.processPlayitLine('tunnel running, 127.0.0.1:25565 => craft-test.gl.joinmc.link');
    st = parserMgr.getStatus();
    assert.equal(st.playitState, 'online');
    assert.equal(st.claimUrl, undefined);
    assert.equal(st.address, 'craft-test.gl.joinmc.link');
    assert.equal(st.isOnline, true);
    assert.ok(st.inviteLink?.includes('proto=playit'));
    assert.ok(st.inviteLink?.includes('addr=craft-test.gl.joinmc.link'));

    parserMgr.processPlayitLine('tunnel error: failed to create underlying connection');
    st = parserMgr.getStatus();
    assert.equal(st.playitState, 'error');
    assert.equal(st.isOnline, false);
    assert.ok(st.error?.includes('tunnel error'));

    // 3. Проверка отсутствия принудительного kill таймера (live child process) и resetPlayitClaim
    const liveMgr = new TunnelManager(25565, {
      playitExecutablePath: process.execPath,
      playitSpawnArgs: [
        '-e',
        "console.log('https://playit.gg/claim/waitlong99'); setInterval(() => {}, 1000);",
      ],
    });
    assert.equal((liveMgr as any).fallbackTimer, undefined);
    await liveMgr.startTunnel('playit');

    // Ждём появления claimUrl из stdout дочернего процесса
    await new Promise((r) => setTimeout(r, 350));
    const claimStatus = liveMgr.getStatus();
    assert.equal(claimStatus.playitState, 'claiming');
    assert.equal(claimStatus.claimUrl, 'https://playit.gg/claim/waitlong99');

    const resetStatus = await liveMgr.resetPlayitClaim(false);
    assert.equal(resetStatus.playitState, 'idle');
    assert.equal(resetStatus.claimUrl, undefined);
    assert.equal(resetStatus.isOnline, false);
    assert.equal(resetStatus.address, '');
  });

  it('не содержит метода симуляции фейковых пиров addPeer', () => {
    const manager = new TunnelManager(25565);
    assert.equal(manager.getPeers().length, 1);
    assert.equal(manager.getPeers()[0].isHost, true);
    assert.equal((manager as any).addPeer, undefined);
    assert.equal(manager.removePeer('host'), false);
  });

  it('setConfig обновляет порт, режим, код комнаты и корректно останавливает туннель', async () => {
    const manager = new TunnelManager(25565, {
      lanIpProvider: () => '192.168.0.55',
    });

    const updated = await manager.setConfig({
      enabled: true,
      type: 'lan',
      port: 25570,
      roomCode: 'MINE55',
    });

    assert.equal(updated.enabled, true);
    assert.equal(updated.port, 25570);
    assert.equal(updated.type, 'lan');
    assert.equal(updated.roomCode, 'MINE55');
    assert.equal(updated.address, '192.168.0.55:25570');

    await manager.setConfig({ enabled: false });
    const stopped = manager.getStatus();
    assert.equal(stopped.enabled, false);
    assert.equal(stopped.isOnline, false);
    assert.equal(stopped.address, '');
  });
});
