import fs from 'node:fs';
import path from 'node:path';
import type { ServerSoftwareType, ScannedServerInfo } from '@craft-sphere/shared';
import { validateServerImportPath } from './security-validator.js';

export { ScannedServerInfo };

export class ServerScanner {
  public static async scanDirectory(targetDir: string): Promise<ScannedServerInfo> {
    const resolvedDir = validateServerImportPath(targetDir);

    const files = await fs.promises.readdir(resolvedDir, { withFileTypes: true });

    // 1. Поиск основного jar-файла сервера
    const jarFiles = files
      .filter((f) => f.isFile() && f.name.toLowerCase().endsWith('.jar'))
      .map((f) => f.name);

    let jarName = '';
    let software: ServerSoftwareType = 'vanilla';
    let version = '1.20.4';

    // Приоритетный поиск специфичных ядер
    const preferredJars = jarFiles.filter(
      (j) => !j.toLowerCase().includes('installer') && !j.toLowerCase().includes('sources')
    );

    const paperJar = preferredJars.find((j) => /paper/i.test(j));
    const purpurJar = preferredJars.find((j) => /purpur/i.test(j));
    const fabricJar = preferredJars.find((j) => /fabric/i.test(j));
    const neoforgeJar = preferredJars.find((j) => /neoforge/i.test(j));
    const forgeJar = preferredJars.find((j) => /forge/i.test(j));
    const serverJar = preferredJars.find((j) => /server/i.test(j) || /minecraft/i.test(j));

    if (paperJar) {
      jarName = paperJar;
      software = 'paper';
      const m = paperJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (purpurJar) {
      jarName = purpurJar;
      software = 'purpur';
      const m = purpurJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (fabricJar) {
      jarName = fabricJar;
      software = 'fabric';
      const m = fabricJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (neoforgeJar) {
      jarName = neoforgeJar;
      software = 'neoforge';
      const m = neoforgeJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (forgeJar) {
      jarName = forgeJar;
      software = 'forge';
      const m = forgeJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (serverJar) {
      jarName = serverJar;
      software = 'vanilla';
      const m = serverJar.match(/(\d+\.\d+(\.\d+)?)/);
      if (m) version = m[1];
    } else if (jarFiles.length > 0) {
      jarName = jarFiles[0];
      software = 'vanilla';
    } else {
      jarName = 'server.jar';
      software = 'vanilla';
    }

    // 1.1 Глубокая детекция ядер по version_history.json (Paper / Purpur / Spigot)
    const versionHistoryFile = path.join(resolvedDir, 'version_history.json');
    if (fs.existsSync(versionHistoryFile)) {
      try {
        const vh = JSON.parse(await fs.promises.readFile(versionHistoryFile, 'utf8'));
        const curVer = typeof vh.currentVersion === 'string' ? vh.currentVersion : '';
        if (/purpur/i.test(curVer)) {
          software = 'purpur';
        } else if (/paper/i.test(curVer)) {
          software = 'paper';
        } else if (/spigot/i.test(curVer)) {
          software = 'spigot';
        }
        const mcMatch = curVer.match(/MC:\s*(\d+\.\d+(?:\.\d+)?)/i) || curVer.match(/(\d+\.\d+(?:\.\d+)?)/);
        if (mcMatch) {
          version = mcMatch[1];
        }
      } catch {}
    }

    // 1.2 Приоритет: метаданные из craftsphere-server.json (выбор пользователя в CraftSphere)
    const metaFile = path.join(resolvedDir, 'craftsphere-server.json');
    if (fs.existsSync(metaFile)) {
      try {
        const meta = JSON.parse(await fs.promises.readFile(metaFile, 'utf8'));
        if (meta.software && meta.software !== 'vanilla') software = meta.software;
        if (meta.gameVersion) version = meta.gameVersion;
        else if (meta.version) version = meta.version;
        if (meta.jarName) jarName = meta.jarName;
      } catch {}
    }

    // 1.2 Проверка конфигурационных маркеров ядер
    if (software === 'vanilla') {
      if (
        fs.existsSync(path.join(resolvedDir, 'config', 'paper-global.yml')) ||
        fs.existsSync(path.join(resolvedDir, 'paper.yml')) ||
        fs.existsSync(path.join(resolvedDir, '.paper-remapped')) ||
        fs.existsSync(path.join(resolvedDir, 'libraries', 'io', 'papermc'))
      ) {
        software = 'paper';
      } else if (fs.existsSync(path.join(resolvedDir, 'purpur.yml'))) {
        software = 'purpur';
      } else if (
        fs.existsSync(path.join(resolvedDir, '.fabric')) ||
        fs.existsSync(path.join(resolvedDir, 'fabric-server-launch.jar'))
      ) {
        software = 'fabric';
      } else if (fs.existsSync(path.join(resolvedDir, 'libraries', 'net', 'neoforged'))) {
        software = 'neoforge';
      } else if (fs.existsSync(path.join(resolvedDir, 'libraries', 'net', 'minecraftforge'))) {
        software = 'forge';
      } else if (fs.existsSync(path.join(resolvedDir, 'spigot.yml')) || fs.existsSync(path.join(resolvedDir, 'bukkit.yml'))) {
        software = 'spigot';
      }
    }

    // 2. Чтение server.properties
    let port = 25565;
    let motd = 'A Minecraft Server';
    let levelName = 'world';

    const propsFile = path.join(resolvedDir, 'server.properties');
    if (fs.existsSync(propsFile)) {
      try {
        const propsContent = await fs.promises.readFile(propsFile, 'utf8');
        for (const line of propsContent.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const [key, ...vals] = trimmed.split('=');
          const k = key.trim();
          const v = vals.join('=').trim();
          if (k === 'server-port') {
            const parsed = parseInt(v, 10);
            port = Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : 25565;
          }
          if (k === 'motd') motd = v;
          if (k === 'level-name') levelName = v;
        }
      } catch {}
    }

    // 3. Сканирование модов (директория /mods)
    const modsDir = path.join(resolvedDir, 'mods');
    const mods: string[] = [];
    if (fs.existsSync(modsDir) && fs.statSync(modsDir).isDirectory()) {
      try {
        const modEntries = await fs.promises.readdir(modsDir, { withFileTypes: true });
        for (const entry of modEntries) {
          if (entry.isFile() && entry.name.toLowerCase().endsWith('.jar')) {
            mods.push(entry.name);
          }
        }
      } catch {}
    }

    // 4. Сканирование плагинов (директория /plugins)
    const pluginsDir = path.join(resolvedDir, 'plugins');
    const plugins: string[] = [];
    if (fs.existsSync(pluginsDir) && fs.statSync(pluginsDir).isDirectory()) {
      try {
        const pluginEntries = await fs.promises.readdir(pluginsDir, { withFileTypes: true });
        for (const entry of pluginEntries) {
          if (entry.isFile() && entry.name.toLowerCase().endsWith('.jar')) {
            plugins.push(entry.name);
          }
        }
      } catch {}
    }

    // 5. Поиск миров (папки с level.dat)
    const worlds: string[] = [];
    for (const file of files) {
      if (file.isDirectory()) {
        const levelDat = path.join(resolvedDir, file.name, 'level.dat');
        if (fs.existsSync(levelDat)) {
          try {
            if (fs.statSync(levelDat).isFile()) {
              worlds.push(file.name);
            }
          } catch {}
        }
      }
    }
    if (worlds.length === 0 && levelName) {
      worlds.push(levelName);
    }

    // 6. Парсинг игроков (ops, whitelist)
    let opsCount = 0;
    let whitelistCount = 0;
    try {
      const opsFile = path.join(resolvedDir, 'ops.json');
      if (fs.existsSync(opsFile)) {
        const ops = JSON.parse(await fs.promises.readFile(opsFile, 'utf8'));
        if (Array.isArray(ops)) opsCount = ops.length;
      }
      const wlFile = path.join(resolvedDir, 'whitelist.json');
      if (fs.existsSync(wlFile)) {
        const wl = JSON.parse(await fs.promises.readFile(wlFile, 'utf8'));
        if (Array.isArray(wl)) whitelistCount = wl.length;
      }
    } catch {}

    // 7. Проверка EULA
    const eulaFile = path.join(resolvedDir, 'eula.txt');
    let hasEula = fs.existsSync(eulaFile);
    let eulaAccepted = false;
    if (hasEula) {
      try {
        const eulaText = await fs.promises.readFile(eulaFile, 'utf8');
        eulaAccepted = /eula\s*=\s*true/i.test(eulaText);
      } catch {}
    }

    const folderName = path.basename(resolvedDir);

    return {
      name: folderName || 'Импортированный сервер',
      serverDir: resolvedDir,
      software,
      version,
      jarName,
      port,
      motd,
      worldsCount: worlds.length,
      worlds,
      modsCount: mods.length,
      mods,
      pluginsCount: plugins.length,
      plugins,
      opsCount,
      whitelistCount,
      hasEula,
      eulaAccepted,
    };
  }
}
