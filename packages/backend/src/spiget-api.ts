import fs from 'node:fs';
import path from 'node:path';
import type { ModItem } from '@craft-sphere/shared';
import { sanitizeFileName } from './security-validator.js';
import { ResilientDownloader, type DownloadProgressInfo } from './resilient-downloader.js';

const SPIGET_API_URL = 'https://api.spiget.org/v2';
const USER_AGENT = 'CraftSphere/1.5.0 (admin@craftsphere.local)';

export interface SpigetResource {
  id: number;
  name: string;
  tag: string;
  version?: {
    id: number;
    uuid: string;
  };
  author?: {
    id: number;
  };
  rating?: {
    count: number;
    average: number;
  };
  icon?: {
    url?: string;
    data?: string;
  };
  releaseDate?: number;
  updateDate?: number;
  downloads?: number;
  premium?: boolean;
  price?: number;
  currency?: string;
  testedVersions?: string[];
  file?: {
    type?: string;
    size?: number;
    sizeUnit?: string;
    url?: string;
    externalUrl?: string;
  };
}

export class SpigetService {
  private serverDir: string;

  constructor(serverDir: string) {
    this.serverDir = serverDir;
  }

  public async search(
    query: string = '',
    limit: number = 25,
    offset: number = 0,
    sort: 'popular' | 'downloads' | 'rating' | 'newest' = 'popular',
    gameVersion?: string
  ): Promise<{ hits: ModItem[]; total_hits: number }> {
    try {
      const safeLimit = Math.max(1, Math.min(limit, 50));
      const page = Math.floor(offset / safeLimit) + 1;

      let url: string;
      let spigetSort = '-downloads';
      if (sort === 'rating') spigetSort = '-rating';
      else if (sort === 'newest') spigetSort = '-updateDate';
      else if (sort === 'downloads' || sort === 'popular') spigetSort = '-downloads';

      if (query.trim()) {
        const cleanQuery = encodeURIComponent(query.trim());
        url = `${SPIGET_API_URL}/search/resources/${cleanQuery}?field=name&size=${safeLimit}&page=${page}&sort=${spigetSort}`;
      } else {
        url = `${SPIGET_API_URL}/resources?size=${safeLimit}&page=${page}&sort=${spigetSort}`;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = (await response.json()) as SpigetResource[];
        if (Array.isArray(data)) {
          const pluginsDir = path.join(this.serverDir, 'plugins');
          const installedFiles = fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir) : [];

          let hits = data.map((res): ModItem => {
            const slug = res.name.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-');
            const cleanSlugNorm = slug.replace(/[^a-z0-9]/g, '');
            const isInstalled = installedFiles.some((f) =>
              f.toLowerCase().replace(/[^a-z0-9]/g, '').includes(cleanSlugNorm)
            );

            let iconUrl: string | undefined;
            if (res.icon?.data) {
              iconUrl = `data:image/png;base64,${res.icon.data}`;
            } else if (res.icon?.url) {
              iconUrl = res.icon.url.startsWith('http')
                ? res.icon.url
                : `https://www.spigotmc.org/${res.icon.url}`;
            }

            const downloads = res.downloads || 0;
            const avgRating = res.rating?.average ? Number(res.rating.average.toFixed(1)) : 4.5;
            const testedVersions = res.testedVersions || [];

            return {
              id: `spigot-${res.id}`,
              slug,
              title: res.name,
              description: res.tag || 'Плагин из официального каталога SpigotMC',
              iconUrl,
              downloads,
              follows: res.rating?.count || 0,
              ratingScore: avgRating,
              author: res.author?.id ? `SpigotAuthor #${res.author.id}` : 'SpigotMC Community',
              categories: ['spigot', 'paper', 'purpur', 'plugins', ...testedVersions],
              clientSide: 'unsupported',
              serverSide: 'required',
              installed: isInstalled,
              projectType: 'plugin',
              source: 'spigot',
              testedVersions,
              sourceUrl: `https://www.spigotmc.org/resources/${res.id}/`,
              downloadUrl: `https://api.spiget.org/v2/resources/${res.id}/download`,
            };
          });

          if (gameVersion && gameVersion !== 'all') {
            const target = gameVersion.trim();
            hits = hits.filter((item) => {
              if (!item.testedVersions || item.testedVersions.length === 0) return true;
              return item.testedVersions.some((v) => {
                const cleanV = v.replace(/\.x$/i, '');
                return target.startsWith(cleanV) || cleanV.startsWith(target);
              });
            });
          }

          return {
            hits,
            total_hits: offset + hits.length,
          };
        }
      }
    } catch (err: any) {
      console.warn('[SpigetService] Ошибка запроса к Spiget API:', err?.message || err);
    }

    return { hits: [], total_hits: 0 };
  }

  public async install(
    resourceIdOrSlug: string,
    customName?: string,
    onProgress?: (info: DownloadProgressInfo) => void
  ): Promise<{ success: boolean; message: string; fileName?: string }> {
    const rawId = resourceIdOrSlug.replace(/^spigot-/, '');
    const numId = parseInt(rawId, 10);

    if (isNaN(numId)) {
      return {
        success: false,
        message: `Некорректный идентификатор ресурса SpigotMC: ${resourceIdOrSlug}`,
      };
    }

    // 1. Гарантируем существование директории plugins
    const pluginsDir = path.join(this.serverDir, 'plugins');
    if (!fs.existsSync(pluginsDir)) {
      fs.mkdirSync(pluginsDir, { recursive: true });
    }

    let resourceName = customName;
    let externalUrl: string | undefined;

    // 2. Получаем метаданные ресурса для определения точного названия и внешней ссылки
    try {
      const metaRes = await fetch(`${SPIGET_API_URL}/resources/${numId}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(8000),
      });
      if (metaRes.ok) {
        const meta = (await metaRes.json()) as SpigetResource;
        if (!resourceName && meta?.name) {
          resourceName = meta.name;
        }
        if (meta?.file?.externalUrl) {
          externalUrl = meta.file.externalUrl;
        }
      }
    } catch (err: any) {
      console.warn(`[SpigetService] Не удалось загрузить метаданные ресурса ${numId}:`, err?.message || err);
    }

    let downloadUrl = `https://api.spiget.org/v2/resources/${numId}/download`;

    // 3. Обработка внешних ссылок и редиректов (например, репозитории GitHub)
    const checkGitHubUrl = (urlStr: string) => {
      const ghMatch = urlStr.match(/github\.com\/([^/]+)\/([^/]+)\/releases\/tag\/([^/?#]+)/i);
      return ghMatch ? { owner: ghMatch[1], repo: ghMatch[2], tag: ghMatch[3] } : null;
    };

    let ghInfo = externalUrl ? checkGitHubUrl(externalUrl) : null;

    // Если внешняя ссылка не была в метаданных, проверяем редирект эндпоинта скачивания
    if (!ghInfo) {
      try {
        const headRes = await fetch(downloadUrl, {
          headers: { 'User-Agent': USER_AGENT },
          redirect: 'manual',
        });
        const location = headRes.headers.get('location');
        if (location) {
          ghInfo = checkGitHubUrl(location);
          if (!ghInfo && location.startsWith('http')) {
            downloadUrl = location;
          }
        }
      } catch {}
    }

    // Если плагин ссылается на релиз GitHub, резолвим реальный JAR-файл через GitHub API
    if (ghInfo) {
      try {
        const ghApiUrl = `https://api.github.com/repos/${ghInfo.owner}/${ghInfo.repo}/releases/tags/${ghInfo.tag}`;
        const ghRes = await fetch(ghApiUrl, {
          headers: { 'User-Agent': USER_AGENT },
        });
        if (ghRes.ok) {
          const ghData = (await ghRes.json()) as any;
          const assets: any[] = ghData?.assets || [];
          const jarAsset =
            assets.find((a) => a.name.toLowerCase() === `${(resourceName || '').toLowerCase()}.jar`) ||
            assets.find((a) => a.name.endsWith('.jar') && !a.name.includes('-javadoc') && !a.name.includes('-sources')) ||
            assets.find((a) => a.name.endsWith('.jar'));

          if (jarAsset && jarAsset.browser_download_url) {
            downloadUrl = jarAsset.browser_download_url;
            if (!customName) {
              resourceName = jarAsset.name;
            }
          }
        }
      } catch (ghErr: any) {
        console.warn(`[SpigetService] Ошибка резолва GitHub релиза для ресурса ${numId}:`, ghErr?.message || ghErr);
      }
    }

    let desiredFileName = resourceName ? sanitizeFileName(resourceName) : undefined;
    if (desiredFileName && !desiredFileName.endsWith('.jar')) {
      desiredFileName = `${desiredFileName}.jar`;
    }

    // 4. Скачивание через ResilientDownloader
    const result = await ResilientDownloader.download(downloadUrl, pluginsDir, {
      customName: desiredFileName,
      timeoutMs: 45000,
      userAgent: USER_AGENT,
      onProgress,
    });

    if (result.success && result.fileName) {
      return {
        success: true,
        message: `Плагин ${result.fileName} (${Math.round((result.size || 0) / 1024)} КБ) успешно скачан и установлен из SpigotMC!`,
        fileName: result.fileName,
      };
    }

    const spigotPageUrl = `https://www.spigotmc.org/resources/${numId}/`;
    return {
      success: false,
      message:
        result.error ||
        `Плагин требует ручной загрузки со страницы автора: ${externalUrl || spigotPageUrl}`,
    };
  }
}
