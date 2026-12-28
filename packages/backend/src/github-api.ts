import fs from 'node:fs';
import path from 'node:path';
import type { ModItem } from '@craft-sphere/shared';
import { sanitizeFileName } from './security-validator.js';
import { ResilientDownloader, type DownloadProgressInfo } from './resilient-downloader.js';

const GITHUB_API_URL = 'https://api.github.com';
const USER_AGENT = 'CraftSphere-App/1.5.0 (contact@craftsphere.local)';

export class GitHubService {
  private serverDir: string;

  constructor(serverDir: string) {
    this.serverDir = serverDir;
  }

  public async search(
    query: string = '',
    limit: number = 25,
    offset: number = 0,
    sort?: string,
    loader?: string
  ): Promise<{ hits: ModItem[]; total_hits: number }> {
    try {
      const page = Math.floor(offset / limit) + 1;
      const perPage = Math.min(limit, 30);
      const isPlugin = !loader || ['paper', 'purpur', 'spigot', 'velocity'].includes(loader.toLowerCase());
      const baseTopic = isPlugin ? 'topic:minecraft-plugin' : 'topic:minecraft-mod';
      const q = query.trim()
        ? `${encodeURIComponent(query.trim())}+${baseTopic}`
        : `${baseTopic}+stars:>50`;

      let ghSort = 'stars';
      if (sort === 'newest') ghSort = 'updated';

      const url = `${GITHUB_API_URL}/search/repositories?q=${q}&sort=${ghSort}&order=desc&per_page=${perPage}&page=${page}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 7000);

      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/vnd.github.v3+json',
        },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = (await res.json()) as any;
        const items = data?.items || [];
        const pluginsDir = path.join(this.serverDir, 'plugins');
        const installedFiles = fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir) : [];

        const hits: ModItem[] = items.map((repo: any) => {
          const slug = repo.name.toLowerCase();
          const cleanSlug = slug.replace(/[^a-z0-9]/g, '');
          const isInstalled = installedFiles.some((f) =>
            f.toLowerCase().replace(/[^a-z0-9]/g, '').includes(cleanSlug)
          );

          return {
            id: `github-${repo.id}`,
            slug,
            title: repo.name,
            description: repo.description || 'Открытый репозиторий плагина Minecraft с GitHub Releases',
            iconUrl: repo.owner?.avatar_url,
            downloads: 0,
            follows: repo.stargazers_count || 0,
            author: repo.owner?.login || 'GitHub Contributor',
            categories: ['github', 'open-source', ...(repo.topics || [])],
            clientSide: 'unsupported',
            serverSide: 'required',
            installed: isInstalled,
            projectType: isPlugin ? 'plugin' : 'mod',
            source: 'github',
            sourceUrl: repo.html_url,
            downloadUrl: `${repo.html_url}/releases/latest`,
          };
        });

        return {
          hits,
          total_hits: Number(data.total_count || hits.length),
        };
      }
    } catch (err: any) {
      console.warn('[GitHubService] Ошибка GitHub Search API:', err?.message || err);
    }

    return { hits: [], total_hits: 0 };
  }

  public async install(
    resourceIdOrSlug: string,
    customName?: string,
    onProgress?: (info: DownloadProgressInfo) => void
  ): Promise<{ success: boolean; message: string; fileName?: string }> {
    const raw = resourceIdOrSlug.replace(/^github-/, '').trim();
    const pluginsDir = path.join(this.serverDir, 'plugins');
    if (!fs.existsSync(pluginsDir)) {
      fs.mkdirSync(pluginsDir, { recursive: true });
    }

    const numId = parseInt(raw, 10);
    let repoUrl = '';

    try {
      let releasesUrl = '';
      if (!isNaN(numId)) {
        const repoRes = await fetch(`${GITHUB_API_URL}/repositories/${numId}`, {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/vnd.github.v3+json',
          },
        });
        if (repoRes.ok) {
          const repoData = (await repoRes.json()) as any;
          repoUrl = repoData.html_url;
          releasesUrl = `${GITHUB_API_URL}/repos/${repoData.full_name}/releases/latest`;
        }
      } else if (raw.includes('/')) {
        repoUrl = `https://github.com/${raw}`;
        releasesUrl = `${GITHUB_API_URL}/repos/${raw}/releases/latest`;
      }

      if (releasesUrl) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);
        const relRes = await fetch(releasesUrl, {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/vnd.github.v3+json',
          },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (relRes.ok) {
          const releaseData = (await relRes.json()) as any;
          const assets = releaseData.assets || [];
          const jarAsset = assets.find((a: any) => a.name && a.name.endsWith('.jar'));

          if (jarAsset && jarAsset.browser_download_url) {
            const fileName = sanitizeFileName(customName || jarAsset.name);
            const dlResult = await ResilientDownloader.download(
              jarAsset.browser_download_url,
              pluginsDir,
              {
                customName: fileName,
                timeoutMs: 45000,
                userAgent: USER_AGENT,
                onProgress,
              }
            );

            if (dlResult.success && dlResult.fileName) {
              const sizeKb = Math.round((dlResult.size || 0) / 1024);
              return {
                success: true,
                message: `Компонент ${dlResult.fileName} (${sizeKb} КБ) успешно загружен из GitHub Releases!`,
                fileName: dlResult.fileName,
              };
            }
          }
        }
      }
    } catch (err: any) {
      console.warn('[GitHubService] Ошибка скачивания с GitHub:', err?.message || err);
    }

    const targetUrl = repoUrl ? `${repoUrl}/releases` : `https://github.com/search?q=${encodeURIComponent(raw)}`;
    return {
      success: false,
      message: `В GitHub Releases не найден скомпилированный JAR-файл. Перейдите по ссылке: ${targetUrl}`,
    };
  }
}
