import fs from 'node:fs';
import path from 'node:path';
import EventEmitter from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import type { ServerCoreVersion, ServerSoftwareType } from '@craft-sphere/shared';
import { getRequiredJavaVersion, resolveJavaExecutable } from './java-runtime.js';
import { validateDownloadUrl, validateResolvedDownloadUrl } from './security-validator.js';

const execFileAsync = promisify(execFile);
const VERSIONS_CACHE_TTL_MS = 30 * 60 * 1000;
const VERSION_PARAM_REGEX = /^[a-zA-Z0-9._-]+$/;
const USER_AGENT = 'CraftSphere/1.5.0';

export interface CoreDownloadProgress {
  software: ServerSoftwareType;
  gameVersion: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  speedMb: number;
  status: 'idle' | 'downloading' | 'completed' | 'error';
  message?: string;
}

function compareMcVersions(a: string, b: string): number {
  const parse = (v: string) => v.split('.').map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na !== nb) return nb - na; // descending (newest first)
  }
  return 0;
}

const FORGE_RECOMMENDED_BUILDS: Record<string, string> = {
  '1.20.4': '49.0.38',
  '1.20.2': '48.1.0',
  '1.20.1': '47.3.0',
  '1.19.4': '45.2.0',
  '1.19.2': '43.3.0',
  '1.18.2': '40.2.0',
  '1.16.5': '36.2.39',
  '1.15.2': '31.2.57',
  '1.14.4': '28.2.26',
  '1.12.2': '14.23.5.2860',
  '1.8.9': '11.15.1.2318',
  '1.7.10': '10.13.4.1614',
};

const NEOFORGE_RECOMMENDED_BUILDS: Record<string, string> = {
  '1.21.4': '21.4.28-beta',
  '1.21.3': '21.3.56',
  '1.21.1': '21.1.65',
  '1.20.6': '20.6.119',
  '1.20.4': '20.4.167',
  '1.20.2': '20.2.86',
  '1.20.1': '20.1.100',
};

export class PaperMcService extends EventEmitter {
  private serverDir: string;
  private versionsCache = new Map<ServerSoftwareType, { expiresAt: number; items: ServerCoreVersion[] }>();
  private currentProgress: CoreDownloadProgress = {
    software: 'paper',
    gameVersion: '1.20.4',
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    speedMb: 0,
    status: 'idle',
  };

  constructor(serverDir: string) {
    super();
    this.serverDir = serverDir;
  }

  public setServerDir(newDir: string): void {
    this.serverDir = path.resolve(newDir);
  }

  public getDownloadProgress(): CoreDownloadProgress {
    return this.currentProgress;
  }

  public async getVersions(software: ServerSoftwareType): Promise<ServerCoreVersion[]> {
    const cached = this.versionsCache.get(software);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.items;
    }

    const storeAndReturn = (items: ServerCoreVersion[], isLive: boolean): ServerCoreVersion[] => {
      if (isLive && items.length > 0) {
        this.versionsCache.set(software, {
          expiresAt: Date.now() + VERSIONS_CACHE_TTL_MS,
          items,
        });
      }
      return items;
    };

    if (software === 'paper' || software === 'folia') {
      try {
        const res = await fetch(`https://fill.papermc.io/v3/projects/${encodeURIComponent(software)}`, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) throw new Error(`${software} API unavailable`);
        const data = (await res.json()) as any;
        const versionGroups = data.versions || {};
        const allVersions: string[] = [];

        for (const [_, subVers] of Object.entries(versionGroups)) {
          if (Array.isArray(subVers)) {
            for (const v of subVers) {
              if (typeof v === 'string' && !v.includes('pre') && !v.includes('rc') && !v.includes('alpha') && !v.includes('beta')) {
                allVersions.push(v);
              }
            }
          }
        }

        const uniqueVersions = Array.from(new Set(allVersions)).sort(compareMcVersions);
        const label = software === 'folia' ? 'Folia' : 'Paper';

        return storeAndReturn(
          uniqueVersions.map((ver) => ({
            id: `${software}-${ver}`,
            name: `${label} ${ver}`,
            software,
            gameVersion: ver,
          })),
          true
        );
      } catch {
        return this.getDefaultVersions(software);
      }
    }

    if (software === 'purpur') {
      try {
        const res = await fetch('https://api.purpurmc.org/v2/purpur', {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) throw new Error('Purpur API unavailable');
        const data = (await res.json()) as any;
        const versions: string[] = (data.versions || [])
          .filter((v: string) => !v.includes('pre') && !v.includes('rc'))
          .sort(compareMcVersions);

        return storeAndReturn(
          versions.map((ver) => ({
            id: `purpur-${ver}`,
            name: `Purpur ${ver}`,
            software: 'purpur',
            gameVersion: ver,
          })),
          true
        );
      } catch {
        return this.getDefaultVersions('purpur');
      }
    }

    if (software === 'fabric') {
      try {
        const res = await fetch('https://meta.fabricmc.net/v2/versions/game', {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) throw new Error('Fabric API unavailable');
        const data = (await res.json()) as any[];
        const releases = data
          .filter((g) => g.stable)
          .map((g) => g.version as string)
          .sort(compareMcVersions);

        return storeAndReturn(
          releases.map((ver) => ({
            id: `fabric-${ver}`,
            name: `Fabric ${ver}`,
            software: 'fabric',
            gameVersion: ver,
          })),
          true
        );
      } catch {
        return this.getDefaultVersions('fabric');
      }
    }

    if (software === 'forge') {
      try {
        const res = await fetch('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json', {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          const data = (await res.json()) as { promos?: Record<string, string> };
          const promos = data.promos || {};
          const rawVersions = Object.keys(promos)
            .map((k) => k.replace(/-(latest|recommended)$/, ''))
            .filter((v) => !v.includes('pre') && !v.includes('rc'));
          const unique = Array.from(new Set(rawVersions)).sort(compareMcVersions);
          if (unique.length > 0) {
            return storeAndReturn(
              unique.map((ver) => ({
                id: `forge-${ver}`,
                name: `Forge ${ver}`,
                software: 'forge',
                gameVersion: ver,
                build: promos[`${ver}-recommended`] || promos[`${ver}-latest`],
              })),
              true
            );
          }
        }
      } catch {}
      return this.getDefaultVersions('forge');
    }

    if (software === 'neoforge') {
      try {
        const res = await fetch('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge', {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          const data = (await res.json()) as { versions?: string[] };
          const allBuilds = (data.versions || []).filter((v) => /^\d+\.\d+\.\d+/.test(v));
          const latestByMc = new Map<string, string>();
          for (const b of allBuilds) {
            const parts = b.split('.');
            const mcVer = parts[1] === '0' ? `1.${parts[0]}` : `1.${parts[0]}.${parts[1]}`;
            latestByMc.set(mcVer, b);
          }
          const sortedMc = Array.from(latestByMc.keys()).sort(compareMcVersions);
          if (sortedMc.length > 0) {
            return storeAndReturn(
              sortedMc.map((ver) => ({
                id: `neoforge-${ver}`,
                name: `NeoForge ${ver}`,
                software: 'neoforge',
                gameVersion: ver,
                build: latestByMc.get(ver),
              })),
              true
            );
          }
        }
      } catch {}
      return this.getDefaultVersions('neoforge');
    }

    if (software === 'vanilla') {
      try {
        const res = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) throw new Error('Mojang API unavailable');
        const data = (await res.json()) as any;
        const releases = (data.versions || [])
          .filter((v: any) => v.type === 'release')
          .map((v: any) => v.id as string)
          .sort(compareMcVersions);

        return storeAndReturn(
          releases.map((ver: string) => ({
            id: `vanilla-${ver}`,
            name: `Vanilla ${ver}`,
            software: 'vanilla',
            gameVersion: ver,
          })),
          true
        );
      } catch {
        return this.getDefaultVersions('vanilla');
      }
    }

    return this.getDefaultVersions(software);
  }

  public async downloadCore(
    software: ServerSoftwareType,
    gameVersion: string,
    build?: string
  ): Promise<{ success: boolean; message: string; downloadPath?: string }> {
    try {
      const cleanVer = (gameVersion || '').trim();
      const cleanBuild = build ? build.trim() : undefined;
      if (!VERSION_PARAM_REGEX.test(cleanVer)) {
        throw new Error(`Некорректная версия Minecraft: ${gameVersion}`);
      }
      if (cleanBuild && !VERSION_PARAM_REGEX.test(cleanBuild)) {
        throw new Error(`Некорректный номер сборки: ${build}`);
      }

      let downloadUrl = '';
      let resolvedBuild = cleanBuild;

      if (software === 'paper' || software === 'folia') {
        let buildNumber = cleanBuild;
        if (!buildNumber) {
          const buildsRes = await fetch(
            `https://fill.papermc.io/v3/projects/${encodeURIComponent(software)}/versions/${encodeURIComponent(cleanVer)}`,
            { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10000) }
          );
          if (!buildsRes.ok) throw new Error(`Не удалось получить сборки ${software} для ${cleanVer}`);
          const buildsData = (await buildsRes.json()) as any;
          const buildsList: any[] = Array.isArray(buildsData.builds) ? buildsData.builds : [];
          if (buildsList.length === 0) throw new Error(`Нет сборок ${software} для ${cleanVer}`);
          const ids = buildsList
            .map((entry) => (typeof entry === 'object' && entry !== null ? entry.id : entry))
            .filter((v) => v !== undefined && v !== null)
            .map((v) => String(v))
            .sort((a, b) => (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0));
          buildNumber = ids[0];
          if (!buildNumber || !VERSION_PARAM_REGEX.test(buildNumber)) {
            throw new Error(`Некорректный формат сборок ${software} для ${cleanVer}`);
          }
        }
        resolvedBuild = buildNumber;

        const buildDetailRes = await fetch(
          `https://fill.papermc.io/v3/projects/${encodeURIComponent(software)}/versions/${encodeURIComponent(cleanVer)}/builds/${encodeURIComponent(buildNumber)}`,
          { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10000) }
        );
        if (!buildDetailRes.ok) throw new Error(`Ошибка получения деталей сборки #${buildNumber}`);
        const buildDetail = (await buildDetailRes.json()) as any;
        downloadUrl =
          buildDetail.downloads?.['server:default']?.url ||
          buildDetail.downloads?.['application']?.url ||
          buildDetail.downloads?.['server:mojang']?.url;
      } else if (software === 'purpur') {
        downloadUrl = `https://api.purpurmc.org/v2/purpur/${encodeURIComponent(cleanVer)}/latest/download`;
      } else if (software === 'fabric') {
        let loaderVersion = '0.16.10';
        let installerVersion = '1.0.1';
        try {
          const metaRes = await fetch(
            `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(cleanVer)}`,
            { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10000) }
          );
          if (metaRes.ok) {
            const loaders = (await metaRes.json()) as any[];
            if (Array.isArray(loaders) && loaders.length > 0) {
              const stableLoader = loaders.find((l) => l.loader?.stable) || loaders[0];
              if (stableLoader?.loader?.version) {
                loaderVersion = stableLoader.loader.version;
              }
              if (stableLoader?.installer?.version) {
                installerVersion = stableLoader.installer.version;
              }
            }
          }
        } catch (err) {
          console.warn(`[PaperMcService] Fallback loader для Fabric ${cleanVer}: ${loaderVersion}`);
        }
        resolvedBuild = loaderVersion;
        downloadUrl = `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(cleanVer)}/${encodeURIComponent(loaderVersion)}/${encodeURIComponent(installerVersion)}/server/jar`;
      } else if (software === 'forge') {
        let forgeBuild = cleanBuild;
        if (!forgeBuild) {
          try {
            const promoRes = await fetch('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json', {
              headers: { 'User-Agent': USER_AGENT },
              signal: AbortSignal.timeout(10000),
            });
            if (promoRes.ok) {
              const promoData = (await promoRes.json()) as { promos?: Record<string, string> };
              forgeBuild =
                promoData.promos?.[`${cleanVer}-recommended`] ||
                promoData.promos?.[`${cleanVer}-latest`];
            }
          } catch {}
        }
        if (!forgeBuild) {
          forgeBuild = FORGE_RECOMMENDED_BUILDS[cleanVer];
        }
        if (!forgeBuild) {
          throw new Error(`Не найдена сборка Forge для версии ${cleanVer}`);
        }
        resolvedBuild = forgeBuild;
        const fullForgeVersion = forgeBuild.includes('-') ? forgeBuild : `${cleanVer}-${forgeBuild}`;
        downloadUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${encodeURIComponent(fullForgeVersion)}/forge-${encodeURIComponent(fullForgeVersion)}-installer.jar`;
      } else if (software === 'neoforge') {
        let neoBuild = cleanBuild;
        if (!neoBuild) {
          neoBuild = NEOFORGE_RECOMMENDED_BUILDS[cleanVer];
        }
        if (!neoBuild) {
          throw new Error(`Не найдена рекомендуемая сборка NeoForge для версии ${cleanVer}`);
        }
        resolvedBuild = neoBuild;
        downloadUrl = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${encodeURIComponent(neoBuild)}/neoforge-${encodeURIComponent(neoBuild)}-installer.jar`;
      } else if (software === 'vanilla') {
        const manifestRes = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(10000),
        });
        if (!manifestRes.ok) {
          throw new Error(`Mojang API недоступен (HTTP ${manifestRes.status}). Повторите позже.`);
        }
        const manifest = (await manifestRes.json()) as any;
        const targetMeta = manifest.versions?.find((v: any) => v.id === cleanVer);
        if (!targetMeta?.url) {
          throw new Error(`Версия Vanilla ${cleanVer} не найдена в манифесте Mojang.`);
        }
        const pkgRes = await fetch(targetMeta.url, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(10000),
        });
        if (!pkgRes.ok) {
          throw new Error(`Не удалось загрузить манифест версии ${cleanVer} (HTTP ${pkgRes.status}).`);
        }
        const pkg = (await pkgRes.json()) as any;
        downloadUrl = pkg.downloads?.server?.url || '';
      }

      if (!downloadUrl) {
        throw new Error(`Ссылка для скачивания ${software} ${cleanVer} не найдена.`);
      }
      if (!validateDownloadUrl(downloadUrl) || !(await validateResolvedDownloadUrl(downloadUrl))) {
        throw new Error(`Небезопасная ссылка загрузки ядра: ${downloadUrl}`);
      }

      console.log(`[PaperMcService] Скачивание ${software} ${cleanVer} из: ${downloadUrl}`);
      const res = await fetch(downloadUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(180_000),
      });
      if (!res.ok || !res.body) {
        this.currentProgress = {
          software,
          gameVersion,
          percent: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          speedMb: 0,
          status: 'error',
          message: `Ошибка скачивания: HTTP ${res.status} ${res.statusText}`,
        };
        this.emit('progress', this.currentProgress);
        return { success: false, message: `Ошибка скачивания: HTTP ${res.status} ${res.statusText}` };
      }

      if (!fs.existsSync(this.serverDir)) {
        fs.mkdirSync(this.serverDir, { recursive: true });
      }

      const contentLength = parseInt(res.headers.get('content-length') || '0', 10);
      let downloaded = 0;
      const startTime = Date.now();
      const self = this;

      this.currentProgress = {
        software,
        gameVersion,
        percent: 0,
        downloadedBytes: 0,
        totalBytes: contentLength,
        speedMb: 0,
        status: 'downloading',
      };
      this.emit('progress', this.currentProgress);

      const progressTracker = new Transform({
        transform(chunk, encoding, callback) {
          downloaded += chunk.length;
          const elapsedSec = (Date.now() - startTime) / 1000 || 0.001;
          const speedMb = parseFloat((downloaded / (1024 * 1024) / elapsedSec).toFixed(2));
          const percent = contentLength > 0 ? Math.min(100, Math.round((downloaded / contentLength) * 100)) : 0;

          self.currentProgress = {
            software,
            gameVersion,
            percent,
            downloadedBytes: downloaded,
            totalBytes: contentLength,
            speedMb,
            status: 'downloading',
          };
          self.emit('progress', self.currentProgress);
          callback(null, chunk);
        },
      });

      const isInstaller = software === 'forge' || software === 'neoforge';
      const targetFilename = isInstaller ? `${software}-installer.jar` : 'server.jar';
      const targetPath = path.join(this.serverDir, targetFilename);
      const nodeStream = Readable.fromWeb(res.body as any);
      await pipeline(nodeStream, progressTracker, fs.createWriteStream(targetPath));

      const stats = fs.statSync(targetPath);
      const sizeMb = (stats.size / 1024 / 1024).toFixed(1);
      const requiredJava = getRequiredJavaVersion(gameVersion);
      let resolvedJarName = 'server.jar';

      if (isInstaller) {
        const javaExec = resolveJavaExecutable(requiredJava);
        if (!javaExec.found) {
          return {
            success: false,
            message: `Установщик ${software} скачан, но Java ${requiredJava} не найдена в системе. Установите JDK ${requiredJava} для завершения установки.`,
          };
        }
        this.currentProgress = {
          software,
          gameVersion,
          percent: 99,
          downloadedBytes: stats.size,
          totalBytes: stats.size,
          speedMb: 0,
          status: 'downloading',
          message: `Установка серверных библиотек ${software} ${gameVersion} (--installServer)...`,
        };
        this.emit('progress', this.currentProgress);

        await execFileAsync(javaExec.path, ['-jar', targetFilename, '--installServer'], {
          cwd: this.serverDir,
          timeout: 180000,
        });

        try {
          fs.unlinkSync(targetPath);
        } catch {}

        // Для старых версий Forge (<= 1.16.5) установщик создаёт forge-*.jar в корне
        const rootFiles = fs.readdirSync(this.serverDir);
        const legacyForgeJar = rootFiles.find(
          (f) => f.toLowerCase().endsWith('.jar') && /^(forge|neoforge)-/i.test(f) && !/installer/i.test(f)
        );
        if (legacyForgeJar) {
          resolvedJarName = legacyForgeJar;
        }
      }

      this.currentProgress = {
        software,
        gameVersion,
        percent: 100,
        downloadedBytes: stats.size,
        totalBytes: stats.size,
        speedMb: 0,
        status: 'completed',
        message: `Ядро ${software} ${gameVersion} успешно установлено (${sizeMb} МБ)`,
      };
      this.emit('progress', this.currentProgress);

      // Сохраняем craftsphere-server.json при успешном скачивании любого ядра
      const metaPath = path.join(this.serverDir, 'craftsphere-server.json');
      const metaData = {
        software,
        gameVersion,
        javaVersion: requiredJava,
        build: resolvedBuild,
        jarName: resolvedJarName,
        installedAt: new Date().toISOString(),
      };
      try {
        fs.writeFileSync(metaPath, JSON.stringify(metaData, null, 2), 'utf8');
      } catch (err) {
        console.error('[PaperMcService] Ошибка записи craftsphere-server.json:', err);
      }

      return {
        success: true,
        message: `Ядро ${software} ${gameVersion} успешно установлено (${sizeMb} МБ)`,
        downloadPath: path.join(this.serverDir, resolvedJarName),
      };
    } catch (err: any) {
      console.error('[PaperMcService] Ошибка скачивания ядра:', err);
      this.currentProgress = {
        software,
        gameVersion,
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        speedMb: 0,
        status: 'error',
        message: err?.message || 'Ошибка скачивания ядра',
      };
      this.emit('progress', this.currentProgress);
      return { success: false, message: `Сбой: ${err.message}` };
    }
  }

  private getDefaultVersions(software: ServerSoftwareType): ServerCoreVersion[] {
    let list: string[] = [];

    if (software === 'forge') {
      list = [
        '1.20.4', '1.20.2', '1.20.1', '1.19.4', '1.19.2', '1.18.2',
        '1.16.5', '1.15.2', '1.14.4', '1.12.2', '1.8.9', '1.7.10'
      ];
    } else if (software === 'neoforge') {
      list = ['1.21.4', '1.21.3', '1.21.1', '1.20.6', '1.20.4', '1.20.2', '1.20.1'];
    } else {
      list = [
        '1.21.4', '1.21.1', '1.20.4', '1.20.2', '1.20.1', '1.19.4', '1.19.2',
        '1.18.2', '1.17.1', '1.16.5', '1.15.2', '1.14.4', '1.13.2', '1.12.2',
        '1.11.2', '1.10.2', '1.9.4', '1.8.8', '1.7.10'
      ];
    }

    return list.map((ver) => ({
      id: `${software}-${ver}`,
      name: `${software.toUpperCase()} ${ver}`,
      software,
      gameVersion: ver,
    }));
  }
}
