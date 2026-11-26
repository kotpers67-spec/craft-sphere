import fs from 'node:fs';
import path from 'node:path';
import type { ModItem, ModSource } from '@craft-sphere/shared';
import { ModrinthService } from './modrinth-api.js';
import { HangarService } from './hangar-api.js';
import { SpigetService } from './spiget-api.js';
import { PolymartService } from './polymart-api.js';
import { RuMinecraftService } from './ru-minecraft-api.js';
import { GitHubService } from './github-api.js';
import { CurseForgeService } from './curseforge-api.js';
import { ResilientDownloader } from './resilient-downloader.js';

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

export class ModAggregatorService {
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

  public async search(options: AggregateSearchOptions = {}): Promise<{ hits: ModItem[]; total_hits: number }> {
    const query = options.query || '';
    const gameVersion = options.gameVersion || '';
    const loader = (options.loader || 'all').toLowerCase();
    const source = (options.source || 'all').toLowerCase();
    const type = options.type || 'all';
    const sort = options.sort || 'popular';
    const limit = options.limit ? Math.max(1, options.limit) : 50;
    const offset = options.offset ? Math.max(0, options.offset) : 0;

    // 1. Прямая делегация при выборе конкретной базы ресурсов
    if (source === 'spigot' || source === 'bukkit') {
      const res = await this.spigetService.search(query, limit, offset, sort, gameVersion);
      if (source === 'bukkit') {
        res.hits = res.hits.map((h) => ({ ...h, source: 'bukkit' as const }));
      }
      return res;
    }
    if (source === 'hangar') {
      return this.hangarService.search(query, limit, offset, sort, gameVersion, loader);
    }
    if (source === 'polymart' || source === 'builtbybit') {
      const res = await this.polymartService.search(query, limit, offset, sort);
      if (source === 'builtbybit') {
        res.hits = res.hits.map((h) => ({ ...h, source: 'builtbybit' as const }));
      }
      return res;
    }
    if (source === 'ru_inside' || source === 'ru-minecraft' || source === 'minecraft-inside') {
      return this.ruMinecraftService.search(query, limit, offset, type);
    }
    if (source === 'curseforge') {
      return this.curseforgeService.search(query, type, limit, offset, sort, loader, gameVersion);
    }
    if (source === 'github') {
      return this.githubService.search(query, limit, offset, sort, loader);
    }
    if (source === 'modrinth') {
      return this.modrinthService.search(query, type, limit, offset, sort, loader, undefined, gameVersion, 'modrinth');
    }

    // 2. Единая агрегированная база (source === 'all')
    const isPluginLoader = ['paper', 'purpur', 'spigot', 'velocity', 'bungee', 'sponge', 'bukkit'].includes(loader);
    const isModLoader = ['fabric', 'forge', 'neoforge', 'quilt'].includes(loader);

    const shouldQueryPlugins = type === 'all' || type === 'plugin' || isPluginLoader;
    const shouldQueryMods = type === 'all' || type === 'mod' || isModLoader;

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

    return {
      hits: finalHits.slice(0, limit),
      total_hits: totalHits,
    };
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

    if (options.downloadUrl) {
      const folder = projectType === 'plugin' ? 'plugins' : 'mods';
      const targetDir = path.join(this.serverDir, folder);
      const dlResult = await ResilientDownloader.download(options.downloadUrl, targetDir, {
        customName: options.customName,
        timeoutMs: 45000,
      });
      if (dlResult.success && dlResult.fileName) {
        return {
          success: true,
          message: `Файл ${dlResult.fileName} успешно скачан и установлен в ${folder}!`,
          fileName: dlResult.fileName,
        };
      }
      return {
        success: false,
        message: dlResult.error || `Не удалось скачать файл по ссылке: ${options.downloadUrl}`,
      };
    }

    if (rawId.startsWith('spigot-') || source === 'spigot' || source === 'bukkit') {
      return this.spigetService.install(rawId, options.customName);
    }
    if (rawId.startsWith('hangar-') || source === 'hangar') {
      return this.hangarService.install(rawId);
    }
    if (rawId.startsWith('polymart-') || source === 'polymart' || source === 'builtbybit') {
      return this.polymartService.install(rawId, options.customName);
    }
    if (rawId.startsWith('github-') || source === 'github') {
      return this.githubService.install(rawId, options.customName);
    }
    if (rawId.startsWith('cf-') || source === 'curseforge') {
      return this.curseforgeService.install(rawId, projectType, options.customName);
    }
    if (rawId.startsWith('ru-') || source === 'ru_inside' || source === 'ru-minecraft' || source === 'minecraft-inside') {
      return this.ruMinecraftService.install(rawId, projectType);
    }

    return this.modrinthService.install(rawId, projectType, options.source);
  }

  public listInstalled(): Array<{ fileName: string; type: 'mod' | 'plugin'; size: number; modifiedAt: string }> {
    const result: Array<{ fileName: string; type: 'mod' | 'plugin'; size: number; modifiedAt: string }> = [];
    const dirs: Array<{ folder: string; type: 'mod' | 'plugin' }> = [
      { folder: 'mods', type: 'mod' },
      { folder: 'plugins', type: 'plugin' },
    ];

    for (const { folder, type } of dirs) {
      const dirPath = path.join(this.serverDir, folder);
      if (!fs.existsSync(dirPath)) continue;
      try {
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.jar')) continue;
          const fullPath = path.join(dirPath, entry.name);
          const stat = fs.statSync(fullPath);
          result.push({
            fileName: entry.name,
            type,
            size: stat.size,
            modifiedAt: stat.mtime.toISOString(),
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
