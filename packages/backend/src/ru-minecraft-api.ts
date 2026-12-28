import type { ModItem } from '@craft-sphere/shared';

const USER_AGENT = 'CraftSphere/1.5.0 (contact@craftsphere.local)';

/**
 * Сервис каталога RU / Minecraft-Inside.
 * Не использует статические mock-записи — честно проверяет доступность источника.
 */
export class RuMinecraftService {
  private serverDir: string;

  constructor(serverDir: string) {
    this.serverDir = serverDir;
  }

  public async search(
    _query: string = '',
    _limit: number = 25,
    _offset: number = 0,
    projectType: 'all' | 'mod' | 'plugin' = 'all'
  ): Promise<{ hits: ModItem[]; total_hits: number; unavailable: boolean; error: string }> {
    const endpoint =
      projectType === 'mod'
        ? 'https://minecraft-inside.ru/mods/'
        : 'https://minecraft-inside.ru/plugins/';

    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !ct.includes('application/json')) {
        return {
          hits: [],
          total_hits: 0,
          unavailable: true,
          error:
            `Источник minecraft-inside.ru не предоставляет открытый JSON API (HTTP ${res.status}). ` +
            'Используйте Modrinth, Hangar или SpigotMC.',
        };
      }

      const data = (await res.json()) as { hits?: ModItem[]; total_hits?: number };
      const hits = Array.isArray(data?.hits) ? data.hits : [];
      return {
        hits,
        total_hits: Number(data?.total_hits || hits.length),
        unavailable: false,
        error: '',
      };
    } catch (err: any) {
      return {
        hits: [],
        total_hits: 0,
        unavailable: true,
        error:
          `Источник minecraft-inside.ru временно недоступен (${err?.message || 'ошибка сети'}). ` +
          'Используйте Modrinth, Hangar или SpigotMC.',
      };
    }
  }

  public async install(
    resourceIdOrSlug: string,
    _projectType: 'mod' | 'plugin' = 'plugin'
  ): Promise<{ success: boolean; message: string; fileName?: string }> {
    return {
      success: false,
      message:
        `Прямая установка "${resourceIdOrSlug}" из minecraft-inside.ru недоступна (открытый API отсутствует). ` +
        'Установите плагин/мод через Modrinth, Hangar, SpigotMC или загрузите JAR вручную.',
    };
  }
}
