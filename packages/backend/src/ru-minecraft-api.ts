import fs from 'node:fs';
import path from 'node:path';
import type { ModItem } from '@craft-sphere/shared';
import { sanitizeFileName, ensureSafeTargetPath } from './security-validator.js';
import { ResilientDownloader } from './resilient-downloader.js';

export const POPULAR_RU_CATALOG: ModItem[] = [
  {
    id: 'ru-authme',
    slug: 'authme-reloaded',
    title: 'AuthMe Reloaded (RU)',
    description: 'Официальный плагин авторизации и регистрации игроков (/register, /login) для защиты от взлома.',
    bodyMarkdown: '### AuthMe Reloaded\nЛучший плагин защиты пиратских и смешанных серверов Minecraft. Предотвращает несанкционированный вход, защищает инвентарь и координаты игрока до успешного ввода пароля.',
    downloads: 12500000,
    follows: 45000,
    ratingScore: 4.9,
    author: 'AuthMe-Team',
    categories: ['paper', 'spigot', 'purpur', 'security', 'auth', 'plugins'],
    clientSide: 'unsupported',
    serverSide: 'required',
    installed: false,
    projectType: 'plugin',
    source: 'ru_inside',
    sourceUrl: 'https://www.spigotmc.org/resources/authmereloaded.6269/',
    iconUrl: 'https://cdn.modrinth.com/data/T6c7WvQ2/icon.png',
  },
  {
    id: 'ru-skinsrestorer',
    slug: 'skinsrestorer',
    title: 'SkinsRestorer (RU)',
    description: 'Восстановление скинов для игроков оффлайн/пиратских серверов без покупки лицензии.',
    bodyMarkdown: '### SkinsRestorer\nОтображает настоящие скины игроков с лицензией Mojang и позволяет менять скины командой `/skin <ник>`. Поддерживает Paper, Spigot, Purpur и Velocity.',
    downloads: 14200000,
    follows: 51000,
    ratingScore: 4.9,
    author: 'SkinsRestorer',
    categories: ['paper', 'spigot', 'purpur', 'velocity', 'skins', 'plugins'],
    clientSide: 'unsupported',
    serverSide: 'required',
    installed: false,
    projectType: 'plugin',
    source: 'ru_inside',
    sourceUrl: 'https://modrinth.com/plugin/skinsrestorer',
    iconUrl: 'https://cdn.modrinth.com/data/mQ95x7Vd/icon.png',
  },
  {
    id: 'ru-plasmo-voice',
    slug: 'plasmo-voice',
    title: 'Plasmo Voice (RU)',
    description: 'Позиционный голосовой чат для серверов Minecraft с поддержкой эффектов реверберации и изоляции.',
    bodyMarkdown: '### Plasmo Voice\nВысококачественный 3D позиционный голосовой чат. Обеспечивает мгновенную связь между игроками с эффектом расстояния, пещерного эха и радиостанций.',
    downloads: 8700000,
    follows: 34000,
    ratingScore: 4.9,
    author: 'Apehum',
    categories: ['paper', 'spigot', 'fabric', 'forge', 'voice', 'plugins'],
    clientSide: 'optional',
    serverSide: 'required',
    installed: false,
    projectType: 'plugin',
    source: 'ru_inside',
    sourceUrl: 'https://plasmovoice.com/',
    iconUrl: 'https://cdn.modrinth.com/data/mG97wQY7/icon.png',
  },
  {
    id: 'ru-worldedit',
    slug: 'worldedit',
    title: 'WorldEdit (RU)',
    description: 'Самый мощный инструмент редактирования ландшафта, построек и выделения регионов.',
    downloads: 45000000,
    follows: 120000,
    ratingScore: 5.0,
    author: 'EngineHub',
    categories: ['paper', 'spigot', 'purpur', 'fabric', 'forge', 'building'],
    clientSide: 'optional',
    serverSide: 'required',
    installed: false,
    projectType: 'plugin',
    source: 'ru_inside',
    sourceUrl: 'https://modrinth.com/plugin/worldedit',
    iconUrl: 'https://cdn.modrinth.com/data/1eAoo2Vp/icon.png',
  },
  {
    id: 'ru-worldguard',
    slug: 'worldguard',
    title: 'WorldGuard (RU)',
    description: 'Приват территорий, защита от гриферства, взрывов криперов и настройка флагов регионов.',
    downloads: 38000000,
    follows: 98000,
    ratingScore: 4.9,
    author: 'EngineHub',
    categories: ['paper', 'spigot', 'purpur', 'protection', 'claims', 'plugins'],
    clientSide: 'unsupported',
    serverSide: 'required',
    installed: false,
    projectType: 'plugin',
    source: 'ru_inside',
    sourceUrl: 'https://dev.bukkit.org/projects/worldguard',
    iconUrl: 'https://cdn.modrinth.com/data/1eAoo2Vp/icon.png',
  },
  {
    id: 'ru-luckperms',
    slug: 'luckperms',
    title: 'LuckPerms (RU)',
    description: 'Современная система прав, групп (Admin, VIP, Player) и префиксов с веб-редактором.',
    downloads: 29000000,
    follows: 85000,
    ratingScore: 5.0,
    author: 'Luck',
    categories: ['paper', 'spigot', 'purpur', 'fabric', 'velocity', 'permissions'],
    clientSide: 'unsupported',
    serverSide: 'required',
    installed: false,
    projectType: 'plugin',
    source: 'ru_inside',
    sourceUrl: 'https://luckperms.net/',
    iconUrl: 'https://cdn.modrinth.com/data/Vebnzrzj/icon.png',
  },
  {
    id: 'ru-chunky',
    slug: 'chunky',
    title: 'Chunky (RU)',
    description: 'Предварительная быстрая генерация чанков мира для устранения лагов при исследовании карты.',
    downloads: 7800000,
    follows: 28000,
    ratingScore: 4.9,
    author: 'pop4959',
    categories: ['paper', 'spigot', 'purpur', 'fabric', 'forge', 'worldgen'],
    clientSide: 'unsupported',
    serverSide: 'required',
    installed: false,
    projectType: 'plugin',
    source: 'ru_inside',
    sourceUrl: 'https://hangar.papermc.io/pop4959/Chunky',
    iconUrl: 'https://cdn.modrinth.com/data/bW5ODzZz/icon.png',
  },
  {
    id: 'ru-decent-holograms',
    slug: 'decent-holograms',
    title: 'DecentHolograms (RU)',
    description: 'Красивые плавающие голографические надписи и подсказки на спавне с анимацией.',
    downloads: 5100000,
    follows: 19000,
    ratingScore: 4.8,
    author: 'DecentSoftware',
    categories: ['paper', 'spigot', 'purpur', 'holograms', 'plugins'],
    clientSide: 'unsupported',
    serverSide: 'required',
    installed: false,
    projectType: 'plugin',
    source: 'ru_inside',
    sourceUrl: 'https://www.spigotmc.org/resources/decent-holograms.96927/',
    iconUrl: 'https://cdn.modrinth.com/data/u6dsqAZZ/icon.png',
  },
];

export class RuMinecraftService {
  private serverDir: string;

  constructor(serverDir: string) {
    this.serverDir = serverDir;
  }

  public async search(
    query: string = '',
    limit: number = 25,
    offset: number = 0,
    projectType: 'all' | 'mod' | 'plugin' = 'all'
  ): Promise<{ hits: ModItem[]; total_hits: number }> {
    const pluginsDir = path.join(this.serverDir, 'plugins');
    const modsDir = path.join(this.serverDir, 'mods');

    const installedPlugins = fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir) : [];
    const installedMods = fs.existsSync(modsDir) ? fs.readdirSync(modsDir) : [];

    let filtered = POPULAR_RU_CATALOG.map((item) => {
      const targetFiles = item.projectType === 'plugin' ? installedPlugins : installedMods;
      const cleanSlug = item.slug.toLowerCase().replace(/[^a-z0-9]/g, '');
      const isInstalled = targetFiles.some((f) =>
        f.toLowerCase().replace(/[^a-z0-9]/g, '').includes(cleanSlug)
      );
      return { ...item, installed: isInstalled };
    });

    if (projectType !== 'all') {
      filtered = filtered.filter((i) => i.projectType === projectType);
    }

    if (query.trim()) {
      const q = query.trim().toLowerCase();
      filtered = filtered.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          i.description.toLowerCase().includes(q) ||
          i.slug.toLowerCase().includes(q) ||
          i.categories.some((c) => c.toLowerCase().includes(q))
      );
    }

    const total_hits = filtered.length;
    const hits = filtered.slice(offset, offset + limit);
    return { hits, total_hits };
  }

  public async install(
    resourceIdOrSlug: string,
    projectType: 'mod' | 'plugin' = 'plugin'
  ): Promise<{ success: boolean; message: string; fileName?: string }> {
    const cleanSlug = resourceIdOrSlug.replace(/^(ru-|mcinside-)/, '').trim().toLowerCase();
    const folder = projectType === 'plugin' ? 'plugins' : 'mods';
    const targetDir = path.join(this.serverDir, folder);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const modrinthSlugMap: Record<string, string> = {
      'authme-reloaded': 'authme-reloaded',
      'skinsrestorer': 'skinsrestorer',
      'plasmo-voice': 'plasmo-voice',
      'worldedit': 'worldedit',
      'worldguard': 'worldguard',
      'luckperms': 'luckperms',
      'chunky': 'chunky',
    };

    const targetSlug = modrinthSlugMap[cleanSlug] || cleanSlug;
    try {
      const url = `https://api.modrinth.com/v2/project/${targetSlug}/version`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'CraftSphere/1.0.0 (contact@craftsphere.local)' },
      });
      if (res.ok) {
        const versions = (await res.json()) as any[];
        const latest = versions?.[0];
        const jarFile = latest?.files?.find((f: any) => f.primary) || latest?.files?.find((f: any) => f.filename.endsWith('.jar'));
        if (jarFile && jarFile.url) {
          const fileName = sanitizeFileName(jarFile.filename);
          const dlResult = await ResilientDownloader.download(jarFile.url, targetDir, {
            customName: fileName,
            expectedSha1: jarFile.hashes?.sha1,
            expectedSha512: jarFile.hashes?.sha512,
            timeoutMs: 45000,
          });

          if (dlResult.success && dlResult.fileName) {
            const sizeKb = Math.round((dlResult.size || 0) / 1024);
            return {
              success: true,
              message: `Русскоязычный компонент ${dlResult.fileName} (${sizeKb} КБ) успешно установлен!`,
              fileName: dlResult.fileName,
            };
          }
        }
      }
    } catch {}

    const catalogItem = POPULAR_RU_CATALOG.find((i) => i.slug.toLowerCase() === cleanSlug || i.id === resourceIdOrSlug);
    const link = catalogItem?.sourceUrl || 'https://minecraft-inside.ru/plugins/';
    return {
      success: false,
      message: `Компонент требует прямой загрузки с сайта разработчика: ${link}`,
    };
  }
}
