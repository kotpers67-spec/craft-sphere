import fs from 'node:fs';
import path from 'node:path';
import type { ModItem } from '@craft-sphere/shared';
import { sanitizeFileName } from './security-validator.js';
import { ResilientDownloader, type DownloadProgressInfo } from './resilient-downloader.js';

const POLYMART_API_URL = 'https://api.polymart.org/v1';
const USER_AGENT = 'CraftSphere/1.5.0 (admin@craftsphere.local)';

export class PolymartService {
  private serverDir: string;

  constructor(serverDir: string) {
    this.serverDir = serverDir;
  }

  public async search(
    query: string = '',
    limit: number = 25,
    offset: number = 0,
    sort?: string
  ): Promise<{ hits: ModItem[]; total_hits: number }> {
    try {
      const url = new URL(`${POLYMART_API_URL}/search`);
      if (query.trim()) {
        url.searchParams.set('query', query.trim());
      }
      url.searchParams.set('limit', Math.min(limit, 50).toString());
      url.searchParams.set('start', offset.toString());

      if (sort === 'downloads') url.searchParams.set('sort', 'downloads');
      else if (sort === 'rating') url.searchParams.set('sort', 'rating');
      else if (sort === 'newest') url.searchParams.set('sort', 'creation');

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 7000);

      const response = await fetch(url.toString(), {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (response.ok) {
        const body = (await response.json()) as any;
        const resultList = body?.response?.result || body?.result || [];

        if (Array.isArray(resultList)) {
          const pluginsDir = path.join(this.serverDir, 'plugins');
          const installedFiles = fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir) : [];

          const hits: ModItem[] = resultList.map((item: any) => {
            const id = `polymart-${item.id}`;
            const slug = (item.title || `plugin-${item.id}`)
              .toLowerCase()
              .replace(/[^a-z0-9_-]/g, '-')
              .replace(/-+/g, '-');
            const cleanSlugNorm = slug.replace(/[^a-z0-9]/g, '');
            const isInstalled = installedFiles.some((f) =>
              f.toLowerCase().replace(/[^a-z0-9]/g, '').includes(cleanSlugNorm)
            );

            return {
              id,
              slug,
              title: item.title || 'Polymart Plugin',
              description: item.subtitle || item.description || 'Бесплатный плагин из экосистемы Polymart',
              iconUrl: item.thumbnailURL || undefined,
              downloads: item.stats?.downloads || 0,
              follows: item.stats?.reviews || 0,
              ratingScore: item.stats?.rating ? Number(item.stats.rating.toFixed(1)) : 4.8,
              author: item.owner?.name || 'Polymart Creator',
              categories: ['polymart', 'paper', 'spigot', 'plugins'],
              clientSide: 'unsupported',
              serverSide: 'required',
              installed: isInstalled,
              projectType: 'plugin',
              source: 'polymart',
              sourceUrl: item.url || `https://polymart.org/resource/${item.id}`,
            };
          });

          return {
            hits,
            total_hits: body?.response?.total || hits.length,
          };
        }
      }
    } catch (err: any) {
      console.warn('[PolymartService] Ошибка Polymart API:', err?.message || err);
    }

    return { hits: [], total_hits: 0 };
  }

  public async install(
    resourceIdOrSlug: string,
    customName?: string,
    onProgress?: (info: DownloadProgressInfo) => void
  ): Promise<{ success: boolean; message: string; fileName?: string }> {
    const rawId = resourceIdOrSlug.replace(/^polymart-/, '').trim();
    const pluginsDir = path.join(this.serverDir, 'plugins');
    if (!fs.existsSync(pluginsDir)) {
      fs.mkdirSync(pluginsDir, { recursive: true });
    }

    const numId = parseInt(rawId, 10);
    if (!isNaN(numId)) {
      try {
        const infoUrl = `${POLYMART_API_URL}/getResourceInfo?resource_id=${numId}`;
        const res = await fetch(infoUrl, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(8000),
        });

        if (res.ok) {
          const body = (await res.json()) as any;
          const resource = body?.response?.resource;
          const directUrl = resource?.download_url || resource?.file?.url;

          if (directUrl && typeof directUrl === 'string') {
            const safeBase = sanitizeFileName(customName || resource?.title || rawId);
            const fileName = safeBase.endsWith('.jar') ? safeBase : `${safeBase}.jar`;
            const dlResult = await ResilientDownloader.download(directUrl, pluginsDir, {
              customName: fileName,
              timeoutMs: 45000,
              userAgent: USER_AGENT,
              onProgress,
            });
            if (dlResult.success && dlResult.fileName) {
              return {
                success: true,
                message: `Плагин ${dlResult.fileName} (${Math.round((dlResult.size || 0) / 1024)} КБ) успешно установлен из Polymart!`,
                fileName: dlResult.fileName,
              };
            }
          }
        }
      } catch (err: any) {
        console.warn('[PolymartService] Ошибка Polymart API при скачивании:', err?.message || err);
      }
    }

    const polymartUrl = isNaN(numId)
      ? 'https://polymart.org/'
      : `https://polymart.org/resource/${numId}`;
    return {
      success: false,
      message: `Плагин Polymart требует ручной загрузки со страницы автора: ${polymartUrl}`,
    };
  }
}
