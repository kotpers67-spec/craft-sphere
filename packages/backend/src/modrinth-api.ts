import fs from 'node:fs';
import path from 'node:path';
import type { ModItem } from '@craft-sphere/shared';
import { POPULAR_PROJECTS } from './modrinth-catalog.js';
import { HangarService } from './hangar-api.js';
import { sanitizeFileName } from './security-validator.js';
import { ResilientDownloader } from './resilient-downloader.js';

const MODRINTH_API_URL = 'https://api.modrinth.com/v2';
const USER_AGENT = 'CraftSphere/1.0.0 (contact@craftsphere.local)';

export class ModrinthService {
  private serverDir: string;
  private hangarService: HangarService;

  constructor(serverDir: string) {
    this.serverDir = serverDir;
    this.hangarService = new HangarService(serverDir);
  }

  public async search(
    query: string = '',
    projectType: 'all' | 'mod' | 'plugin' = 'all',
    limit: number = 40,
    offset: number = 0,
    sort: 'popular' | 'downloads' | 'rating' | 'newest' = 'popular',
    loader?: string,
    category?: string,
    gameVersion?: string,
    source: 'all' | 'modrinth' | 'hangar' | 'curseforge' | string = 'all'
  ): Promise<{ hits: ModItem[]; total_hits: number }> {
    if (source === 'hangar') {
      return this.hangarService.search(query, limit, offset, sort);
    }

    const installedMods = this.getInstalledFileNames('mod');
    const installedPlugins = this.getInstalledFileNames('plugin');

    const checkInstalled = (itemSlug: string, pType: 'mod' | 'plugin' | 'modpack') => {
      const targetMap = pType === 'plugin' ? installedPlugins : installedMods;
      const slugLower = itemSlug.toLowerCase().replace(/[^a-z0-9]/g, '');
      return Array.from(targetMap.keys()).some((fileName) => {
        const fileNorm = fileName.toLowerCase().replace(/[^a-z0-9]/g, '');
        return fileNorm.includes(slugLower);
      });
    };

    // Parallel search across Modrinth v2 and Hangar API with deduplication by slug
    if (source === 'all') {
      const isPluginCompatible = projectType === 'all' || projectType === 'plugin';
      const isLoaderCompatible =
        !loader ||
        loader === 'all' ||
        ['paper', 'purpur', 'spigot', 'velocity', 'bungee', 'sponge'].includes(loader.toLowerCase());

      const shouldQueryHangar = isPluginCompatible && isLoaderCompatible;

      const [modrinthRes, hangarRes] = await Promise.allSettled([
        this.fetchModrinthSearch(
          query,
          projectType,
          limit,
          offset,
          sort,
          loader,
          category,
          gameVersion,
          checkInstalled
        ),
        shouldQueryHangar
          ? this.hangarService.search(query, Math.min(limit, 25), 0, sort)
          : Promise.resolve({ hits: [], total_hits: 0 }),
      ]);

      const modHits = modrinthRes.status === 'fulfilled' ? modrinthRes.value.hits : [];
      const modTotal = modrinthRes.status === 'fulfilled' ? modrinthRes.value.total_hits : 0;

      const hanHits = hangarRes.status === 'fulfilled' ? hangarRes.value.hits : [];
      const hanTotal = hangarRes.status === 'fulfilled' ? hangarRes.value.total_hits : 0;

      const seenSlugs = new Set<string>();
      const mergedHits: ModItem[] = [];

      for (const hit of modHits) {
        const norm = (hit.slug || hit.id).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!seenSlugs.has(norm)) {
          seenSlugs.add(norm);
          mergedHits.push(hit);
        }
      }

      for (const hit of hanHits) {
        const norm = (hit.slug || hit.id).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!seenSlugs.has(norm)) {
          seenSlugs.add(norm);
          mergedHits.push(hit);
        }
      }

      return {
        hits: mergedHits.slice(0, limit),
        total_hits: modTotal + hanTotal,
      };
    }

    if (source === 'curseforge') {
      const res = await this.fetchModrinthSearch(
        query,
        projectType,
        limit,
        offset,
        sort,
        loader,
        category,
        gameVersion,
        checkInstalled
      );
      return {
        hits: res.hits.map((h) => ({ ...h, source: 'curseforge' as const })),
        total_hits: res.total_hits,
      };
    }

    // Default: source === 'modrinth' or other
    return this.fetchModrinthSearch(
      query,
      projectType,
      limit,
      offset,
      sort,
      loader,
      category,
      gameVersion,
      checkInstalled
    );
  }

  private async fetchModrinthSearch(
    query: string,
    projectType: 'all' | 'mod' | 'plugin',
    limit: number,
    offset: number,
    sort: 'popular' | 'downloads' | 'rating' | 'newest',
    loader?: string,
    category?: string,
    gameVersion?: string,
    checkInstalled?: (slug: string, pType: 'mod' | 'plugin' | 'modpack') => boolean
  ): Promise<{ hits: ModItem[]; total_hits: number }> {
    try {
      const facets: string[][] = [];

      if (projectType && projectType !== 'all') {
        facets.push([`project_type:${projectType}`]);
      }

      if (loader && loader !== 'all') {
        if (loader === 'paper') {
          facets.push(['categories:paper', 'categories:spigot', 'categories:purpur']);
        } else if (loader === 'fabric') {
          facets.push(['categories:fabric']);
        } else if (loader === 'forge') {
          facets.push(['categories:forge', 'categories:neoforge']);
        } else {
          facets.push([`categories:${loader}`]);
        }
      }

      if (gameVersion && gameVersion !== 'all') {
        facets.push([`versions:${gameVersion}`]);
      }

      if (category && category !== 'all') {
        if (category === 'world') {
          facets.push(['categories:worldgen', 'categories:world']);
        } else if (category === 'admin') {
          facets.push(['categories:management']);
        } else if (category === 'optimization') {
          facets.push(['categories:optimization']);
        } else if (category === 'utility') {
          facets.push(['categories:utility']);
        }
      }

      const url = new URL(`${MODRINTH_API_URL}/search`);
      if (query.trim()) {
        url.searchParams.set('query', query.trim());
      }

      let modrinthIndex = 'relevance';
      if (sort === 'downloads') modrinthIndex = 'downloads';
      else if (sort === 'newest') modrinthIndex = 'newest';
      else if (sort === 'rating') modrinthIndex = 'follows';
      else if (!query.trim()) modrinthIndex = 'follows';

      url.searchParams.set('index', modrinthIndex);
      if (facets.length > 0) {
        url.searchParams.set('facets', JSON.stringify(facets));
      }
      url.searchParams.set('limit', limit.toString());
      url.searchParams.set('offset', offset.toString());

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const response = await fetch(url.toString(), {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = (await response.json()) as any;
        if (data && Array.isArray(data.hits) && data.hits.length > 0) {
          const hits: ModItem[] = data.hits.map((hit: any) => {
            const itemType = (hit.project_type || (projectType === 'plugin' ? 'plugin' : 'mod')) as 'mod' | 'plugin';
            const isInstalled = checkInstalled ? checkInstalled(hit.slug || hit.title, itemType) : false;
            const rating = Math.min(5.0, Number((4.2 + (hit.follows > 1000 ? 0.7 : hit.follows / 1500)).toFixed(1)));

            const gallery = (hit.gallery || []).map((imgUrl: string) => ({
              url: imgUrl,
              featured: true,
            }));

            // Enhance with local Russian description if available
            const localMatch = POPULAR_PROJECTS.find(
              (p) => p.slug.toLowerCase() === hit.slug.toLowerCase() || p.id.toLowerCase() === hit.project_id?.toLowerCase()
            );

            return {
              id: hit.project_id || hit.slug,
              slug: hit.slug,
              title: localMatch?.title || hit.title,
              description: localMatch?.description || hit.description,
              bodyMarkdown: localMatch?.bodyMarkdown,
              iconUrl: hit.icon_url || localMatch?.iconUrl,
              gallery: gallery.length > 0 ? gallery : (localMatch?.gallery && localMatch.gallery.length > 0 ? localMatch.gallery : (hit.icon_url ? [{ url: hit.icon_url, featured: true }] : [])),
              downloads: hit.downloads || localMatch?.downloads || 100000,
              follows: hit.follows || localMatch?.follows || 1000,
              ratingScore: localMatch?.ratingScore || rating,
              author: hit.author || localMatch?.author || 'Community',
              categories: Array.from(new Set([...(hit.categories || []), ...(localMatch?.categories || [])])),
              clientSide: hit.client_side || localMatch?.clientSide || 'optional',
              serverSide: hit.server_side || localMatch?.serverSide || 'required',
              installed: isInstalled,
              projectType: itemType,
              source: 'modrinth' as const,
            };
          });

          return {
            hits,
            total_hits: data.total_hits || hits.length,
          };
        }
      }
    } catch (err) {
      console.warn('[ModrinthService] Сетевой поиск Modrinth недоступен:', (err as any)?.message || err);
    }

    return {
      hits: [],
      total_hits: 0,
    };
  }

  private searchLocalCatalog(
    query: string,
    projectType: 'all' | 'mod' | 'plugin',
    limit: number,
    offset: number,
    sort: 'popular' | 'downloads' | 'rating' | 'newest',
    loader?: string,
    category?: string,
    checkInstalled?: (slug: string, pType: 'mod' | 'plugin' | 'modpack') => boolean
  ): { hits: ModItem[]; total_hits: number } {
    let list = POPULAR_PROJECTS.map((item) => {
      const isInst = checkInstalled ? checkInstalled(item.slug, item.projectType) : item.installed;
      return {
        ...item,
        installed: isInst,
      };
    });

    // 1. Filter by projectType
    if (projectType && projectType !== 'all') {
      list = list.filter((m) => m.projectType === projectType);
    }

    // 2. Filter by loader
    if (loader && loader !== 'all') {
      if (loader === 'paper') {
        list = list.filter((m) => m.categories.some((c) => ['paper', 'spigot', 'purpur'].includes(c)));
      } else if (loader === 'fabric') {
        list = list.filter((m) => m.categories.includes('fabric'));
      } else if (loader === 'forge') {
        list = list.filter((m) => m.categories.some((c) => ['forge', 'neoforge'].includes(c)));
      } else {
        list = list.filter((m) => m.categories.includes(loader));
      }
    }

    // 3. Filter by category
    if (category && category !== 'all') {
      list = list.filter((m) => m.categories.includes(category));
    }

    // 4. Filter by query
    if (query && query.trim()) {
      const q = query.trim().toLowerCase();
      list = list.filter((m) => {
        return (
          m.title.toLowerCase().includes(q) ||
          m.description.toLowerCase().includes(q) ||
          m.slug.toLowerCase().includes(q) ||
          m.author.toLowerCase().includes(q) ||
          m.categories.some((c) => c.toLowerCase().includes(q))
        );
      });
    }

    // 5. Sort
    list.sort((a, b) => {
      if (sort === 'downloads') {
        return b.downloads - a.downloads;
      }
      if (sort === 'rating') {
        return (b.ratingScore || 0) - (a.ratingScore || 0);
      }
      if (sort === 'newest') {
        return b.id.localeCompare(a.id);
      }
      // 'popular'
      const popA = (a.follows || 0) * 100 + a.downloads / 1000;
      const popB = (b.follows || 0) * 100 + b.downloads / 1000;
      return popB - popA;
    });

    const total_hits = list.length;
    const hits = list.slice(offset, offset + limit);

    return { hits, total_hits };
  }

  public async getProjectDetails(projectId: string): Promise<any> {
    if (projectId.startsWith('hangar-')) {
      const hangarDetail = await this.hangarService.getProjectDetails(projectId);
      if (hangarDetail) return hangarDetail;
    }

    const localMatch = POPULAR_PROJECTS.find(
      (p) => p.id.toLowerCase() === projectId.toLowerCase() || p.slug.toLowerCase() === projectId.toLowerCase()
    );

    try {
      const url = `${MODRINTH_API_URL}/project/${projectId}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = (await res.json()) as any;
        const installedMap = this.getInstalledFileNames(data.project_type || 'mod');
        const isInstalled = Array.from(installedMap.keys()).some((fileName) =>
          fileName.toLowerCase().includes(data.slug.toLowerCase())
        );

        return {
          id: data.id,
          slug: data.slug,
          title: localMatch?.title || data.title,
          description: localMatch?.description || data.description,
          bodyMarkdown: localMatch?.bodyMarkdown || data.body,
          iconUrl: data.icon_url || localMatch?.iconUrl,
          gallery: (data.gallery && data.gallery.length > 0)
            ? data.gallery.map((img: any) => ({
                url: img.url,
                featured: !!img.featured,
                title: img.title,
                description: img.description,
              }))
            : (localMatch?.gallery || []),
          downloads: data.downloads || localMatch?.downloads || 0,
          follows: data.followers || localMatch?.follows || 0,
          ratingScore: localMatch?.ratingScore || Math.min(5.0, Number((4.3 + (data.followers > 1000 ? 0.6 : data.followers / 2000)).toFixed(1))),
          author: localMatch?.author || data.team,
          categories: Array.from(new Set([...(data.categories || []), ...(localMatch?.categories || [])])),
          clientSide: data.client_side || localMatch?.clientSide || 'optional',
          serverSide: data.server_side || localMatch?.serverSide || 'required',
          installed: isInstalled,
          projectType: data.project_type,
          source: 'modrinth',
        };
      }
    } catch (err) {
      console.warn('[ModrinthService] Ошибка Modrinth API при получении деталей, отдаем локальные:', (err as any)?.message || err);
    }

    if (localMatch) {
      const targetType = localMatch.projectType === 'plugin' ? 'plugin' : 'mod';
      const installedMap = this.getInstalledFileNames(targetType);
      const isInstalled = Array.from(installedMap.keys()).some((fileName) =>
        fileName.toLowerCase().includes(localMatch.slug.toLowerCase())
      );
      return {
        ...localMatch,
        installed: isInstalled,
      };
    }

    return null;
  }

  public async install(
    projectId: string,
    projectType: 'mod' | 'plugin',
    source?: string
  ): Promise<{ success: boolean; message: string; fileName?: string }> {
    if (projectId.startsWith('hangar-') || source === 'hangar') {
      return this.hangarService.install(projectId);
    }

    try {
      const versionsUrl = `${MODRINTH_API_URL}/project/${projectId}/version`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(versionsUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const folderName = projectType === 'plugin' ? 'plugins' : 'mods';
      const targetDir = path.join(this.serverDir, folderName);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      if (res.ok) {
        const versions = (await res.json()) as any[];
        if (versions && versions.length > 0) {
          const latestVersion = versions[0];
          const targetFile =
            latestVersion.files.find((f: any) => f.primary) ||
            latestVersion.files.find((f: any) => f.filename.endsWith('.jar')) ||
            latestVersion.files[0];

          if (targetFile && targetFile.url) {
            const fileName = sanitizeFileName(targetFile.filename);
            const sha1 = targetFile.hashes?.sha1;
            const sha512 = targetFile.hashes?.sha512;

            const dlResult = await ResilientDownloader.download(targetFile.url, targetDir, {
              customName: fileName,
              expectedSha1: sha1,
              expectedSha512: sha512,
              timeoutMs: 45000,
              userAgent: USER_AGENT,
            });

            if (dlResult.success && dlResult.fileName) {
              const sizeKb = Math.round((dlResult.size || 0) / 1024);
              return {
                success: true,
                message: `Файл ${dlResult.fileName} (${sizeKb} КБ) успешно установлен в ${folderName}!`,
                fileName: dlResult.fileName,
              };
            } else {
              return {
                success: false,
                message: dlResult.error || `Не удалось загрузить ${fileName} с Modrinth.`,
              };
            }
          }
        }
      }
    } catch (err: any) {
      console.warn('[ModrinthService] Ошибка установки:', err?.message || err);
    }

    const modrinthUrl = `https://modrinth.com/${projectType === 'plugin' ? 'plugin' : 'mod'}/${projectId}`;
    return {
      success: false,
      message: `Не удалось автоматически скачать версию проекта с Modrinth. Ссылка для ручной загрузки: ${modrinthUrl}`,
    };
  }

  public async uninstall(
    identifier: string,
    projectType: 'mod' | 'plugin'
  ): Promise<{ success: boolean; message: string }> {
    try {
      const folderName = projectType === 'plugin' ? 'plugins' : 'mods';
      const targetDir = path.join(this.serverDir, folderName);
      if (!fs.existsSync(targetDir)) {
        return { success: false, message: 'Папка не существует.' };
      }

      const files = fs.readdirSync(targetDir).filter((f) => f.endsWith('.jar'));
      const idClean = identifier.trim().toLowerCase();
      const idBase = idClean.replace(/^hangar-/, '').replace(/\.jar$/i, '');

      // 1. Точное совпадение имени файла (с расширением .jar или без)
      let fileToDelete = files.find((f) => {
        const fLower = f.toLowerCase();
        return fLower === idClean || fLower === `${idBase}.jar` || fLower.replace(/\.jar$/i, '') === idBase;
      });

      // 2. Точное совпадение по slug в начале имени файла: <slug>-<version>.jar или <slug>_<version>.jar
      if (!fileToDelete) {
        fileToDelete = files.find((f) => {
          const fBase = f.toLowerCase().replace(/\.jar$/i, '');
          return fBase.startsWith(`${idBase}-`) || fBase.startsWith(`${idBase}_`) || fBase === idBase;
        });
      }

      if (!fileToDelete) {
        return { success: false, message: `Файл или проект "${identifier}" не найден в папке ${folderName}.` };
      }

      fs.unlinkSync(path.join(targetDir, fileToDelete));
      return { success: true, message: `Файл ${fileToDelete} успешно удален.` };
    } catch (err: any) {
      return { success: false, message: `Ошибка удаления: ${err.message}` };
    }
  }

  public getInstalledList(projectType: 'mod' | 'plugin'): Array<{ name: string; sizeBytes: number }> {
    const folderName = projectType === 'plugin' ? 'plugins' : 'mods';
    const targetDir = path.join(this.serverDir, folderName);
    if (!fs.existsSync(targetDir)) return [];

    return fs
      .readdirSync(targetDir)
      .filter((file) => file.endsWith('.jar'))
      .map((fileName) => {
        const stats = fs.statSync(path.join(targetDir, fileName));
        return {
          name: fileName,
          sizeBytes: stats.size,
        };
      });
  }

  private getInstalledFileNames(projectType: 'mod' | 'plugin'): Map<string, boolean> {
    const result = new Map<string, boolean>();
    const folderName = projectType === 'plugin' ? 'plugins' : 'mods';
    const targetDir = path.join(this.serverDir, folderName);
    if (fs.existsSync(targetDir)) {
      const files = fs.readdirSync(targetDir);
      for (const file of files) {
        if (file.endsWith('.jar')) {
          result.set(file, true);
        }
      }
    }
    return result;
  }
}
