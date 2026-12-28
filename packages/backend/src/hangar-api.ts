import fs from 'node:fs';
import path from 'node:path';
import type { ModItem } from '@craft-sphere/shared';
import { sanitizeFileName } from './security-validator.js';
import { ResilientDownloader, type DownloadProgressInfo } from './resilient-downloader.js';

const HANGAR_API_URL = 'https://hangar.papermc.io/api/v1';
const USER_AGENT = 'CraftSphere/1.5.0 (contact@craftsphere.local)';

export interface HangarProject {
  createdAt: string;
  pluginId: string;
  name: string;
  namespace: {
    owner: string;
    slug: string;
  };
  description: string;
  category: string;
  visibility: string;
  avatarUrl?: string;
  stats: {
    views?: number;
    downloads?: number;
    recentViews?: number;
    recentDownloads?: number;
    stars?: number;
    watchers?: number;
  };
  settings?: {
    licenseName?: string;
    keywords?: string[];
  };
}

export interface HangarSearchResponse {
  pagination: {
    limit: number;
    offset: number;
    count: number;
  };
  result: HangarProject[];
}

export class HangarService {
  private serverDir: string;

  constructor(serverDir: string) {
    this.serverDir = serverDir;
  }

  public async search(
    query: string = '',
    limit: number = 25,
    offset: number = 0,
    sort?: string,
    gameVersion?: string,
    loader?: string
  ): Promise<{ hits: ModItem[]; total_hits: number }> {
    try {
      const url = new URL(`${HANGAR_API_URL}/projects`);
      if (query.trim()) {
        url.searchParams.set('q', query.trim());
      }
      url.searchParams.set('limit', Math.min(limit, 50).toString());
      url.searchParams.set('offset', offset.toString());

      if (gameVersion && gameVersion !== 'all') {
        url.searchParams.set('version', gameVersion.trim());
      }

      if (loader && loader !== 'all') {
        const l = loader.toLowerCase();
        if (['paper', 'purpur', 'spigot'].includes(l)) {
          url.searchParams.set('platform', 'PAPER');
        } else if (l === 'velocity') {
          url.searchParams.set('platform', 'VELOCITY');
        } else if (l === 'waterfall' || l === 'bungee') {
          url.searchParams.set('platform', 'WATERFALL');
        }
      }

      if (sort === 'downloads') {
        url.searchParams.set('sort', '-downloads');
      } else if (sort === 'rating' || sort === 'popular') {
        url.searchParams.set('sort', '-stars');
      } else if (sort === 'newest') {
        url.searchParams.set('sort', '-updated');
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const response = await fetch(url.toString(), {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = (await response.json()) as HangarSearchResponse;
        if (data && Array.isArray(data.result)) {
          const pluginsDir = path.join(this.serverDir, 'plugins');
          const installedFiles = fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir) : [];

          const hits: ModItem[] = data.result.map((proj) => {
            const slug = proj.namespace?.slug || proj.pluginId || proj.name.toLowerCase();
            const cleanSlug = slug.toLowerCase().replace(/[^a-z0-9]/g, '');
            const isInstalled = installedFiles.some((f) =>
              f.toLowerCase().replace(/[^a-z0-9]/g, '').includes(cleanSlug)
            );
            const stars = proj.stats?.stars || 0;
            const downloads = proj.stats?.downloads || 0;
            const ratingScore = Math.min(5.0, Number((4.3 + (stars > 50 ? 0.6 : stars / 100)).toFixed(1)));
            const avatar = proj.avatarUrl || `https://hangar.papermc.io/api/v1/projects/${slug}/avatar`;

            return {
              id: `hangar-${slug}`,
              slug,
              title: proj.name,
              description: proj.description || 'Официальный плагин из Hangar для Paper, Purpur и Velocity',
              iconUrl: avatar,
              downloads,
              follows: stars,
              ratingScore,
              author: proj.namespace?.owner || 'PaperMC / Hangar',
              categories: proj.settings?.keywords && proj.settings.keywords.length > 0
                ? proj.settings.keywords
                : ['paper', 'purpur', 'spigot', 'plugins'],
              clientSide: 'unsupported' as const,
              serverSide: 'required' as const,
              installed: isInstalled,
              projectType: 'plugin' as const,
              source: 'hangar' as const,
              sourceUrl: `https://hangar.papermc.io/${proj.namespace?.owner}/${slug}`,
            };
          });

          return {
            hits,
            total_hits: data.pagination?.count || (hits.length >= limit ? offset + hits.length + 50 : hits.length),
          };
        }
      }
    } catch (err: any) {
      console.warn('[HangarService] Ошибка поиска Hangar API:', err?.message || err);
    }

    return { hits: [], total_hits: 0 };
  }

  public async getProjectDetails(slugOrId: string): Promise<ModItem | null> {
    try {
      const cleanSlug = slugOrId.replace(/^hangar-/, '');
      const url = `${HANGAR_API_URL}/projects/${encodeURIComponent(cleanSlug)}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const proj = (await res.json()) as HangarProject;
        const pluginsDir = path.join(this.serverDir, 'plugins');
        const installedFiles = fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir) : [];
        const slug = proj.namespace?.slug || cleanSlug;
        const cleanSlugNorm = slug.toLowerCase().replace(/[^a-z0-9]/g, '');
        const isInstalled = installedFiles.some((f) =>
          f.toLowerCase().replace(/[^a-z0-9]/g, '').includes(cleanSlugNorm)
        );
        const stars = proj.stats?.stars || 0;
        const downloads = proj.stats?.downloads || 0;
        const ratingScore = Math.min(5.0, Number((4.3 + (stars > 50 ? 0.6 : stars / 100)).toFixed(1)));
        const avatar = proj.avatarUrl || `https://hangar.papermc.io/api/v1/projects/${slug}/avatar`;

        return {
          id: `hangar-${slug}`,
          slug,
          title: proj.name,
          description: proj.description || 'Официальный плагин из Hangar для Paper, Purpur и Velocity',
          iconUrl: avatar,
          downloads,
          follows: stars,
          ratingScore,
          author: proj.namespace?.owner || 'PaperMC / Hangar',
          categories: proj.settings?.keywords && proj.settings.keywords.length > 0
            ? proj.settings.keywords
            : ['paper', 'purpur', 'spigot', 'plugins'],
          clientSide: 'unsupported',
          serverSide: 'required',
          installed: isInstalled,
          projectType: 'plugin',
          source: 'hangar',
          sourceUrl: `https://hangar.papermc.io/${proj.namespace?.owner}/${slug}`,
        };
      }
    } catch (err: any) {
      console.warn('[HangarService] Ошибка getProjectDetails:', err?.message || err);
    }
    return null;
  }

  public static selectPlatformDownload(downloads: Record<string, any>): any {
    if (!downloads || typeof downloads !== 'object') return null;
    return (
      downloads['PAPER'] ||
      downloads['PURPUR'] ||
      downloads['VELOCITY'] ||
      downloads['WATERFALL'] ||
      Object.values(downloads)[0] ||
      null
    );
  }

  public async install(
    projectSlug: string,
    onProgress?: (info: DownloadProgressInfo) => void
  ): Promise<{ success: boolean; message: string; fileName?: string }> {
    const cleanSlug = projectSlug.replace(/^hangar-/, '');
    const pluginsDir = path.join(this.serverDir, 'plugins');
    if (!fs.existsSync(pluginsDir)) {
      fs.mkdirSync(pluginsDir, { recursive: true });
    }

    try {
      const versionsUrl = `${HANGAR_API_URL}/projects/${encodeURIComponent(cleanSlug)}/versions?limit=1`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);

      const res = await fetch(versionsUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = (await res.json()) as any;
        const latest = data?.result?.[0];
        if (latest && latest.downloads) {
          const dlInfo = HangarService.selectPlatformDownload(latest.downloads);

          if (dlInfo) {
            const downloadUrl = (dlInfo as any).downloadUrl || (dlInfo as any).externalUrl;
            const rawFileName = (dlInfo as any).fileInfo?.name || `${cleanSlug}.jar`;
            const fileName = sanitizeFileName(rawFileName);
            const sha256 = (dlInfo as any).fileInfo?.sha256Hash;

            if (downloadUrl) {
              const dlResult = await ResilientDownloader.download(downloadUrl, pluginsDir, {
                customName: fileName,
                expectedSha256: sha256,
                timeoutMs: 45000,
                userAgent: USER_AGENT,
                onProgress,
              });

              if (dlResult.success && dlResult.fileName) {
                const sizeKb = Math.round((dlResult.size || 0) / 1024);
                return {
                  success: true,
                  message: `Плагин ${dlResult.fileName} (${sizeKb} КБ) успешно установлен из Hangar (PaperMC)!`,
                  fileName: dlResult.fileName,
                };
              } else {
                return {
                  success: false,
                  message:
                    dlResult.error ||
                    `Ошибка при загрузке плагина ${fileName} с Hangar.`,
                };
              }
            }
          }
        }
      }
    } catch (err: any) {
      console.warn('[HangarService] Ошибка скачивания плагина:', err?.message || err);
    }

    const hangarPageUrl = `https://hangar.papermc.io/${cleanSlug}`;
    return {
      success: false,
      message: `Не удалось автоматически скачать сборку плагина с Hangar. Загрузите его вручную: ${hangarPageUrl}`,
    };
  }
}
