import fs from 'node:fs';
import path from 'node:path';
import EventEmitter from 'node:events';
import type { ModItem, ModSource, SearchModsResponse, InstalledModItem, ModDownloadProgress } from '@craft-sphere/shared';
import { ModrinthService } from './modrinth-api.js';
import { HangarService } from './hangar-api.js';
import { SpigetService } from './spiget-api.js';
import { PolymartService } from './polymart-api.js';
import { RuMinecraftService } from './ru-minecraft-api.js';
import { GitHubService } from './github-api.js';
import { CurseForgeService } from './curseforge-api.js';
import { ResilientDownloader, type DownloadProgressInfo } from './resilient-downloader.js';
import { isAllowedModDownloadUrl } from './security-validator.js';

export interface AggregateSearchOptions {
  query?: string;
  gameVersion?: string;
  loader?: string;
  source?: ModSource | string;
  type?: 'all' | 'mod' | 'plugin';
  sort?: 'popular' | 'downloads' | 'rating' | 'newest';
  limit?: number;
  offset?: number;
}

export class ModAggregatorService extends EventEmitter {
  private serverDir: string;
  public modrinthService: ModrinthService;
  public hangarService: HangarService;
  public spigetService: SpigetService;
  public polymartService: PolymartService;
  public ruMinecraftService: RuMinecraftService;
  public githubService: GitHubService;
  public curseforgeService: CurseForgeService;
  private curseforgeApiKey: string = '';

  constructor(serverDir: string, curseforgeApiKey?: string) {
    super();
    this.serverDir = serverDir;
    this.curseforgeApiKey = (curseforgeApiKey || process.env.CURSEFORGE_API_KEY || '').trim();
    this.modrinthService = new ModrinthService(serverDir);
    this.hangarService = new HangarService(serverDir);
    this.spigetService = new SpigetService(serverDir);
    this.polymartService = new PolymartService(serverDir);
    this.ruMinecraftService = new RuMinecraftService(serverDir);
    this.githubService = new GitHubService(serverDir);
    this.curseforgeService = new CurseForgeService(serverDir, this.curseforgeApiKey);
  }

  public setCurseforgeApiKey(apiKey?: string): void {
    this.curseforgeApiKey = (apiKey ?? '').trim();
    this.curseforgeService.setApiKey(this.curseforgeApiKey);
  }

  public setServerDir(newDir: string): void {
    this.serverDir = path.resolve(newDir);
    this.modrinthService = new ModrinthService(this.serverDir);
    this.hangarService = new HangarService(this.serverDir);
    this.spigetService = new SpigetService(this.serverDir);
    this.polymartService = new PolymartService(this.serverDir);
    this.ruMinecraftService = new RuMinecraftService(this.serverDir);
    this.githubService = new GitHubService(this.serverDir);
    this.curseforgeService = new CurseForgeService(this.serverDir, this.curseforgeApiKey);
  }

  public async search(options: AggregateSearchOptions = {}): Promise<SearchModsResponse> {
    const query = options.query || '';
    const gameVersion = options.gameVersion || '';
    const loader = (options.loader || 'all').toLowerCase();
    const source = (options.source || 'all').toLowerCase();
    const type = options.type || 'all';
    const sort = options.sort || 'popular';
    const limit = options.limit ? Math.max(1, options.limit) : 50;
    const offset = options.offset ? Math.max(0, options.offset) : 0;

    const wrap = (res: {
      hits: ModItem[];
      total_hits: number;
      requiresApiKey?: boolean;
      unavailable?: boolean;
      error?: string;
    }): SearchModsResponse => ({
      hits: res.hits,
      total_hits: res.total_hits,
      items: res.hits,
      total: res.total_hits,
      hasMore: offset + res.hits.length < res.total_hits,
      offset,
      ...(res.requiresApiKey ? { requiresApiKey: true } : {}),
      ...(res.unavailable ? { unavailable: true } : {}),
      ...(res.error ? { error: res.error } : {}),
    });

    // 1. Прямая делегация при выборе конкретной базы ресурсов (без подмены источников)
    if (source === 'spigot') {
      return wrap(await this.spigetService.search(query, limit, offset, sort, gameVersion));
    }
    if (source === 'bukkit') {
      return wrap({
        hits: [],
        total_hits: 0,
        unavailable: true,
        error: 'Прямой API CurseForge/BukkitDev недоступен без CurseForge API Key. Используйте SpigotMC, Hangar или CurseForge.',
      });
    }
    if (source === 'hangar') {
      return wrap(await this.hangarService.search(query, limit, offset, sort, gameVersion, loader));
    }
    if (source === 'polymart') {
      return wrap(await this.polymartService.search(query, limit, offset, sort));
    }
    if (source === 'builtbybit') {
      return wrap({
        hits: [],
        total_hits: 0,
        unavailable: true,
        error: 'BuiltByBit требует приватной авторизации и не предоставляет публичный поиск.',
      });
    }
    if (source === 'ru_inside' || source === 'ru-minecraft' || source === 'minecraft-inside') {
      return wrap(await this.ruMinecraftService.search(query, limit, offset, type));
    }
    if (source === 'curseforge') {
      return wrap(await this.curseforgeService.search(query, type, limit, offset, sort, loader, gameVersion));
    }
    if (source === 'github') {
      return wrap(await this.githubService.search(query, limit, offset, sort, loader));
    }
    if (source === 'modrinth') {
      return wrap(await this.modrinthService.search(query, type, limit, offset, sort, loader, undefined, gameVersion, 'modrinth'));
    }

    // 2. Единая агрегированная база (source === 'all')
    const isPluginLoader = ['paper', 'purpur', 'spigot', 'velocity', 'bungee', 'sponge', 'bukkit'].includes(loader);
    const isModLoader = ['fabric', 'forge', 'neoforge', 'quilt'].includes(loader);

    const shouldQueryPlugins = type === 'all' || type === 'plugin' || isPluginLoader;

    const tasks: Promise<{ hits: ModItem[]; total_hits: number }>[] = [];

    if (isModLoader) {
      // Для серверов с модами (Fabric/Forge): только реальный Modrinth API
      tasks.push(
        this.modrinthService.search(query, 'mod', limit, offset, sort, loader, undefined, gameVersion, 'modrinth')
      );
    } else if (isPluginLoader) {
      // Для серверов с плагинами (Paper/Spigot): реальные Spiget, Modrinth и Hangar
      const spigotLimit = Math.ceil(limit * 0.45);
      const spigotOffset = Math.floor(offset * 0.45);
      tasks.push(this.spigetService.search(query, spigotLimit, spigotOffset, sort, gameVersion));

      const modrinthLimit = Math.ceil(limit * 0.35);
      const modrinthOffset = Math.floor(offset * 0.35);
      tasks.push(
        this.modrinthService.search(query, 'plugin', modrinthLimit, modrinthOffset, sort, loader, undefined, gameVersion, 'modrinth')
      );

      const hangarLimit = Math.ceil(limit * 0.2);
      const hangarOffset = Math.floor(offset * 0.2);
      tasks.push(this.hangarService.search(query, hangarLimit, hangarOffset, sort, gameVersion, loader));
    } else {
      // Для всех загрузчиков (Все моды и плагины)
      const modrinthLimit = Math.ceil(limit * 0.45);
      const modrinthOffset = Math.floor(offset * 0.45);
      tasks.push(
        this.modrinthService.search(query, type, modrinthLimit, modrinthOffset, sort, loader, undefined, gameVersion, 'modrinth')
      );

      if (shouldQueryPlugins) {
        const spigotLimit = Math.ceil(limit * 0.35);
        const spigotOffset = Math.floor(offset * 0.35);
        tasks.push(this.spigetService.search(query, spigotLimit, spigotOffset, sort, gameVersion));

        const hangarLimit = Math.ceil(limit * 0.2);
        const hangarOffset = Math.floor(offset * 0.2);
        tasks.push(this.hangarService.search(query, hangarLimit, hangarOffset, sort, gameVersion, loader));
      }
    }

    const results = await Promise.allSettled(tasks);
    const mergedHits: ModItem[] = [];
    let totalHits = 0;
    const seenSlugs = new Set<string>();

    for (const res of results) {
      if (res.status === 'fulfilled') {
        totalHits += res.value.total_hits;
        for (const hit of res.value.hits) {
          const normKey = (hit.slug || hit.id).toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!seenSlugs.has(normKey)) {
            seenSlugs.add(normKey);
            mergedHits.push(hit);
          }
        }
      }
    }

    // Фильтрация по выбранному лоадеру
    let finalHits = mergedHits;
    if (loader && loader !== 'all') {
      if (isPluginLoader) {
        finalHits = finalHits.filter(
          (h) => h.projectType === 'plugin' || h.categories.some((c) => ['paper', 'spigot', 'purpur', loader].includes(c.toLowerCase()))
        );
      } else if (isModLoader) {
        finalHits = finalHits.filter(
          (h) => h.projectType === 'mod' || h.categories.some((c) => c.toLowerCase().includes(loader))
        );
      }
    }

    // Сортировка результатов
    finalHits.sort((a, b) => {
      if (sort === 'downloads') return b.downloads - a.downloads;
      if (sort === 'rating') return (b.ratingScore || 0) - (a.ratingScore || 0);
      if (sort === 'newest') return b.id.localeCompare(a.id);
      const scoreA = (a.follows || 0) * 100 + a.downloads / 1000;
      const scoreB = (b.follows || 0) * 100 + b.downloads / 1000;
      return scoreB - scoreA;
    });

    const sliced = finalHits.slice(0, limit);
    return wrap({
      hits: sliced,
      total_hits: totalHits,
    });
  }

  private emitProgress(progress: ModDownloadProgress): void {
    this.emit('download_progress', progress);
  }

  public async install(
    idOrSlug: string,
    options: {
      type?: 'mod' | 'plugin';
      source?: string;
      customName?: string;
      downloadUrl?: string;
    } = {}
  ): Promise<{ success: boolean; message: string; fileName?: string }> {
    const rawId = idOrSlug.trim();
    const source = (options.source || '').toLowerCase();
    const projectType = options.type || (rawId.startsWith('spigot-') || rawId.startsWith('hangar-') || rawId.startsWith('polymart-') || rawId.startsWith('github-') ? 'plugin' : 'mod');

    const onProgress = (info: DownloadProgressInfo) => {
      this.emitProgress({
        id: rawId,
        fileName: options.customName,
        percent: info.percent,
        downloadedBytes: info.downloadedBytes,
        totalBytes: info.totalBytes,
        status: info.percent >= 100 ? 'completed' : 'downloading',
      });
    };

    this.emitProgress({
      id: rawId,
      fileName: options.customName,
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      status: 'downloading',
      message: 'Начинаем загрузку...',
    });

    let result: { success: boolean; message: string; fileName?: string };

    if (options.downloadUrl) {
      if (!isAllowedModDownloadUrl(options.downloadUrl)) {
        result = {
          success: false,
          message: 'Ссылка для скачивания отклонена политикой безопасности (разрешены только официальные CDN: Modrinth, Hangar, Spiget, GitHub, CurseForge, Polymart).',
        };
      } else {
        const folder = projectType === 'plugin' ? 'plugins' : 'mods';
        const targetDir = path.join(this.serverDir, folder);
        const dlResult = await ResilientDownloader.download(options.downloadUrl, targetDir, {
          customName: options.customName,
          timeoutMs: 45000,
          onProgress,
        });
        result =
          dlResult.success && dlResult.fileName
            ? {
                success: true,
                message: `Файл ${dlResult.fileName} успешно скачан и установлен в ${folder}!`,
                fileName: dlResult.fileName,
              }
            : {
                success: false,
                message: dlResult.error || `Не удалось скачать файл по ссылке: ${options.downloadUrl}`,
              };
      }
    } else if (rawId.startsWith('spigot-') || source === 'spigot') {
      result = await this.spigetService.install(rawId, options.customName, onProgress);
    } else if (rawId.startsWith('hangar-') || source === 'hangar') {
      result = await this.hangarService.install(rawId, onProgress);
    } else if (rawId.startsWith('polymart-') || source === 'polymart') {
      result = await this.polymartService.install(rawId, options.customName, onProgress);
    } else if (rawId.startsWith('github-') || source === 'github') {
      result = await this.githubService.install(rawId, options.customName, onProgress);
    } else if (rawId.startsWith('cf-') || source === 'curseforge') {
      result = await this.curseforgeService.install(rawId, projectType, options.customName, onProgress);
    } else if (rawId.startsWith('ru-') || source === 'ru_inside' || source === 'ru-minecraft' || source === 'minecraft-inside') {
      result = await this.ruMinecraftService.install(rawId, projectType);
    } else {
      result = await this.modrinthService.install(rawId, projectType, options.source, onProgress);
    }

    this.emitProgress({
      id: rawId,
      fileName: result.fileName || options.customName,
      percent: result.success ? 100 : 0,
      downloadedBytes: 0,
      totalBytes: 0,
      status: result.success ? 'completed' : 'error',
      message: result.message,
    });

    return result;
  }

  public listInstalled(): InstalledModItem[] {
    const result: InstalledModItem[] = [];
    const dirs: Array<{ folder: 'mods' | 'plugins'; type: 'mod' | 'plugin' }> = [
      { folder: 'mods', type: 'mod' },
      { folder: 'plugins', type: 'plugin' },
    ];

    for (const { folder, type } of dirs) {
      const dirPath = path.join(this.serverDir, folder);
      if (!fs.existsSync(dirPath)) continue;
      try {
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile()) continue;
          const lower = entry.name.toLowerCase();
          const isEnabled = lower.endsWith('.jar');
          const isDisabled = lower.endsWith('.jar.disabled');
          if (!isEnabled && !isDisabled) continue;
          const fullPath = path.join(dirPath, entry.name);
          const stat = fs.statSync(fullPath);
          const cleanName = entry.name.replace(/\.jar(\.disabled)?$/i, '');
          result.push({
            fileName: entry.name,
            filename: entry.name,
            name: cleanName,
            type,
            size: stat.size,
            sizeBytes: stat.size,
            modifiedAt: stat.mtime.toISOString(),
            enabled: isEnabled,
            folder,
          });
        }
      } catch {}
    }

    return result.sort((a, b) => a.fileName.localeCompare(b.fileName));
  }

  public async uninstall(
    identifier: string,
    projectType: 'mod' | 'plugin'
  ): Promise<{ success: boolean; message: string }> {
    return this.modrinthService.uninstall(identifier, projectType);
  }

  public async getDetails(id: string): Promise<any> {
    if (id.startsWith('cf-')) {
      return this.curseforgeService.getProjectDetails(id);
    }
    if (id.startsWith('hangar-')) {
      return this.hangarService.getProjectDetails(id);
    }
    return this.modrinthService.getProjectDetails(id);
  }
}
