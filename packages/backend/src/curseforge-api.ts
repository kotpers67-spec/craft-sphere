import path from 'node:path';
import type { ModItem } from '@craft-sphere/shared';
import { ResilientDownloader, type DownloadProgressInfo } from './resilient-downloader.js';

const CURSEFORGE_API_BASE = 'https://api.curseforge.com/v1';
const MINECRAFT_GAME_ID = 432;
const CLASS_ID_MODS = 6;
const CLASS_ID_PLUGINS = 5;

function mapLoaderToModLoaderType(loader?: string): number | undefined {
  const l = (loader || '').toLowerCase();
  if (l === 'forge') return 1;
  if (l === 'fabric') return 4;
  if (l === 'quilt') return 5;
  if (l === 'neoforge') return 6;
  return undefined;
}

function mapSortField(sort?: string): number {
  switch (sort) {
    case 'downloads':
      return 6; // TotalDownloads
    case 'rating':
      return 2; // Popularity
    case 'newest':
      return 11; // ReleasedDate
    default:
      return 2; // Popularity
  }
}

export class CurseForgeService {
  private serverDir: string;
  private apiKey: string;

  constructor(serverDir: string, apiKey?: string) {
    this.serverDir = serverDir;
    this.apiKey = (apiKey || process.env.CURSEFORGE_API_KEY || '').trim();
  }

  public setApiKey(apiKey?: string): void {
    this.apiKey = (apiKey ?? '').trim();
  }

  public hasApiKey(): boolean {
    return this.apiKey.length > 0;
  }

  private getHeaders(): Record<string, string> {
    return {
      Accept: 'application/json',
      'x-api-key': this.apiKey,
      'User-Agent': 'CraftSphere/1.5.0',
    };
  }

  public async search(
    query: string = '',
    type: 'all' | 'mod' | 'plugin' = 'all',
    limit: number = 30,
    offset: number = 0,
    sort: string = 'popular',
    loader?: string,
    gameVersion?: string
  ): Promise<{ hits: ModItem[]; total_hits: number; requiresApiKey?: boolean; error?: string }> {
    if (!this.apiKey) {
      return {
        hits: [],
        total_hits: 0,
        requiresApiKey: true,
        error: 'Для поиска в CurseForge укажите API Key в настройках.',
      };
    }

    try {
      const params = new URLSearchParams();
      params.set('gameId', String(MINECRAFT_GAME_ID));
      params.set('pageSize', String(Math.min(50, Math.max(1, limit))));
      params.set('index', String(Math.max(0, offset)));
      params.set('sortField', String(mapSortField(sort)));
      params.set('sortOrder', 'desc');

      if (query.trim()) {
        params.set('searchFilter', query.trim());
      }
      if (type === 'mod') {
        params.set('classId', String(CLASS_ID_MODS));
      } else if (type === 'plugin') {
        params.set('classId', String(CLASS_ID_PLUGINS));
      }
      if (gameVersion && gameVersion !== 'all') {
        params.set('gameVersion', gameVersion);
      }
      const modLoaderType = mapLoaderToModLoaderType(loader);
      if (modLoaderType !== undefined) {
        params.set('modLoaderType', String(modLoaderType));
      }

      const res = await fetch(`${CURSEFORGE_API_BASE}/mods/search?${params.toString()}`, {
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(12000),
      });

      if (res.status === 401 || res.status === 403) {
        return {
          hits: [],
          total_hits: 0,
          requiresApiKey: true,
          error: 'Неверный или отклонённый CurseForge API Key.',
        };
      }
      if (!res.ok) {
        return {
          hits: [],
          total_hits: 0,
          error: `CurseForge API HTTP ${res.status}`,
        };
      }

      const json = (await res.json()) as {
        data?: any[];
        pagination?: { totalCount?: number };
      };

      const hits: ModItem[] = (json.data || []).map((item) => {
        const isPlugin = item.classId === CLASS_ID_PLUGINS;
        const latestFile = Array.isArray(item.latestFiles) ? item.latestFiles[0] : undefined;
        const versions = Array.isArray(latestFile?.gameVersions)
          ? latestFile.gameVersions.filter((v: string) => /^\d+\.\d+/.test(v))
          : [];

        return {
          id: `cf-${item.id}`,
          slug: item.slug || String(item.id),
          title: item.name || `Mod #${item.id}`,
          description: item.summary || '',
          iconUrl: item.logo?.thumbnailUrl || item.logo?.url || undefined,
          downloads: Number(item.downloadCount || 0),
          follows: Number(item.thumbsUpCount || 0),
          author: item.authors?.[0]?.name || 'CurseForge',
          categories: (item.categories || []).map((c: any) => c.name).filter(Boolean),
          clientSide: 'optional',
          serverSide: 'required',
          projectType: isPlugin ? 'plugin' : 'mod',
          source: 'curseforge',
          sourceUrl: item.links?.websiteUrl,
          downloadUrl: latestFile?.downloadUrl || undefined,
          gameVersions: versions,
        };
      });

      return {
        hits,
        total_hits: Number(json.pagination?.totalCount || hits.length),
      };
    } catch (err: any) {
      return {
        hits: [],
        total_hits: 0,
        error: err?.message || 'Ошибка соединения с CurseForge API',
      };
    }
  }

  public async getProjectDetails(id: string): Promise<any | null> {
    if (!this.apiKey) return null;
    const modId = id.replace(/^cf-/, '').trim();
    if (!/^\d+$/.test(modId)) return null;

    try {
      const [modRes, descRes] = await Promise.all([
        fetch(`${CURSEFORGE_API_BASE}/mods/${modId}`, {
          headers: this.getHeaders(),
          signal: AbortSignal.timeout(10000),
        }),
        fetch(`${CURSEFORGE_API_BASE}/mods/${modId}/description`, {
          headers: this.getHeaders(),
          signal: AbortSignal.timeout(10000),
        }),
      ]);

      if (!modRes.ok) return null;
      const modJson = (await modRes.json()) as { data?: any };
      const descJson = descRes.ok ? ((await descRes.json()) as { data?: string }) : { data: '' };
      const item = modJson.data;
      if (!item) return null;

      return {
        id: `cf-${item.id}`,
        slug: item.slug,
        title: item.name,
        description: item.summary,
        body: descJson.data || item.summary,
        icon_url: item.logo?.url || item.logo?.thumbnailUrl,
        downloads: item.downloadCount || 0,
        source: 'curseforge',
        sourceUrl: item.links?.websiteUrl,
      };
    } catch {
      return null;
    }
  }

  public async install(
    id: string,
    projectType: 'mod' | 'plugin' = 'mod',
    customName?: string,
    onProgress?: (info: DownloadProgressInfo) => void
  ): Promise<{ success: boolean; message: string; fileName?: string }> {
    if (!this.apiKey) {
      return {
        success: false,
        message: 'Для скачивания с CurseForge укажите API Key в настройках.',
      };
    }

    const modId = id.replace(/^cf-/, '').trim();
    if (!/^\d+$/.test(modId)) {
      return { success: false, message: `Некорректный ID проекта CurseForge: ${id}` };
    }

    try {
      const filesRes = await fetch(`${CURSEFORGE_API_BASE}/mods/${modId}/files?pageSize=10`, {
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(12000),
      });
      if (!filesRes.ok) {
        return { success: false, message: `CurseForge API вернул HTTP ${filesRes.status}` };
      }

      const filesJson = (await filesRes.json()) as { data?: any[] };
      const files = Array.isArray(filesJson.data) ? filesJson.data : [];
      const candidate =
        files.find((f) => f.downloadUrl && String(f.fileName || '').toLowerCase().endsWith('.jar')) ||
        files.find((f) => f.downloadUrl);

      if (!candidate?.downloadUrl) {
        return {
          success: false,
          message: 'Автор проекта запретил стороннее скачивание через CurseForge API. Откройте страницу проекта в браузере.',
        };
      }

      const folder = projectType === 'plugin' ? 'plugins' : 'mods';
      const targetDir = path.join(this.serverDir, folder);
      const dlResult = await ResilientDownloader.download(candidate.downloadUrl, targetDir, {
        customName: customName || candidate.fileName,
        timeoutMs: 45000,
        onProgress,
      });

      if (dlResult.success && dlResult.fileName) {
        return {
          success: true,
          message: `Файл ${dlResult.fileName} успешно установлен в ${folder}!`,
          fileName: dlResult.fileName,
        };
      }

      return {
        success: false,
        message: dlResult.error || 'Не удалось скачать файл с CurseForge.',
      };
    } catch (err: any) {
      return {
        success: false,
        message: err?.message || 'Ошибка при установке с CurseForge.',
      };
    }
  }
}
