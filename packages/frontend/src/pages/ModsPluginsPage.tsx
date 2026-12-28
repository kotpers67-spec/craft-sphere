import React, { useEffect, useState } from 'react';
import {
  Search,
  Package,
  Download,
  Trash2,
  Check,
  ExternalLink,
  X,
  RotateCw,
  ArrowDownCircle,
} from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../components/Toast';
import type { ModItem, ServerSoftwareType } from '@craft-sphere/shared';

interface ModsPluginsPageProps {
  serverSoftware?: ServerSoftwareType;
  serverVersion?: string;
  serverStatus?: string;
}

interface InstalledAddonFile {
  fileName: string;
  type: 'mod' | 'plugin';
  size: number;
  modifiedAt: string;
}

function normalizeAddonKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isModInstalledOnServer(mod: ModItem, installedFiles: InstalledAddonFile[]): boolean {
  if (mod.installed) return true;
  const slugKey = normalizeAddonKey(mod.slug || '');
  const titleKey = normalizeAddonKey(mod.title || '');
  const idKey = normalizeAddonKey(mod.id || '');
  return installedFiles.some((f) => {
    const fileKey = normalizeAddonKey(f.fileName.replace(/\.jar$/i, ''));
    return (
      (slugKey.length >= 3 && fileKey.includes(slugKey)) ||
      (titleKey.length >= 4 && fileKey.includes(titleKey)) ||
      (idKey.length >= 4 && fileKey.includes(idKey))
    );
  });
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function renderInlineFormatting(raw: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const tokenRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      parts.push(raw.slice(lastIndex, match.index));
    }
    if (match[1] && match[2]) {
      parts.push(
        <a
          key={keyIdx++}
          href={match[2]}
          target="_blank"
          rel="noreferrer"
          className="text-[var(--accent)] hover:underline"
        >
          {match[1]}
        </a>
      );
    } else if (match[3]) {
      parts.push(
        <strong key={keyIdx++} className="font-semibold text-[var(--text-primary)]">
          {match[3]}
        </strong>
      );
    } else if (match[4]) {
      parts.push(
        <code
          key={keyIdx++}
          className="px-1 py-0.5 rounded bg-white/10 font-mono text-[11px] text-[var(--text-primary)]"
        >
          {match[4]}
        </code>
      );
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < raw.length) {
    parts.push(raw.slice(lastIndex));
  }
  return parts;
}

const FormattedModDescription: React.FC<{ content: string }> = ({ content }) => {
  const htmlStripped = content
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|blockquote|pre)>/gi, '\n')
    .replace(/<img[^>]*src=["']([^"']+)["'][^>]*>/gi, '\n![image]($1)\n')
    .replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<h[1-3][^>]*>/gi, '\n### ')
    .replace(/<[^>]+>/g, '');

  const cleaned = decodeHtmlEntities(htmlStripped)
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const lines = cleaned.split('\n');
  const blocks: React.ReactNode[] = [];
  let inCodeBlock = false;
  let codeLines: string[] = [];

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      if (inCodeBlock) {
        blocks.push(
          <pre
            key={`code-${idx}`}
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
            className="p-2.5 rounded-lg border font-mono text-[11px] text-[var(--text-secondary)] overflow-x-auto"
          >
            {codeLines.join('\n')}
          </pre>
        );
        codeLines = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      return;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      return;
    }

    if (!trimmed) return;

    const mdImg = trimmed.match(/^!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)$/);
    if (mdImg) {
      blocks.push(
        <img
          key={`img-${idx}`}
          src={mdImg[1]}
          alt=""
          className="max-h-56 w-auto rounded-lg border border-white/10 object-contain"
          loading="lazy"
        />
      );
      return;
    }

    if (/^#{1,3}\s+/.test(trimmed)) {
      const heading = trimmed.replace(/^#{1,3}\s+/, '');
      blocks.push(
        <h4 key={`h-${idx}`} className="text-xs font-bold text-[var(--text-primary)] pt-1.5">
          {renderInlineFormatting(heading)}
        </h4>
      );
      return;
    }

    if (trimmed.startsWith('• ') || trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      const itemText = trimmed.replace(/^(?:•|-|\*)\s+/, '');
      blocks.push(
        <div key={`li-${idx}`} className="flex items-start gap-2 text-xs text-[var(--text-secondary)] leading-relaxed pl-1">
          <span className="text-[var(--accent)] mt-0.5">•</span>
          <span className="min-w-0 flex-1">{renderInlineFormatting(itemText)}</span>
        </div>
      );
      return;
    }

    blocks.push(
      <p key={`p-${idx}`} className="text-xs text-[var(--text-secondary)] leading-relaxed">
        {renderInlineFormatting(trimmed)}
      </p>
    );
  });

  if (inCodeBlock && codeLines.length > 0) {
    blocks.push(
      <pre
        key="code-trailing"
        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        className="p-2.5 rounded-lg border font-mono text-[11px] text-[var(--text-secondary)] overflow-x-auto"
      >
        {codeLines.join('\n')}
      </pre>
    );
  }

  return <div className="space-y-2">{blocks}</div>;
};

function isCompatibleWithServer(
  mod: ModItem,
  serverSoftware?: ServerSoftwareType,
  serverVersion?: string
): boolean {
  if (!serverSoftware) return false;
  const sw = serverSoftware.toLowerCase();
  const cats = (mod.categories || []).map((c) => c.toLowerCase());
  const isPluginServer = ['paper', 'purpur', 'folia', 'spigot'].includes(sw);
  const isModServer = ['fabric', 'forge', 'neoforge'].includes(sw);

  let loaderMatch = false;
  if (isPluginServer) {
    loaderMatch =
      mod.projectType === 'plugin' ||
      ['spigot', 'hangar', 'polymart', 'bukkit'].includes((mod.source || '').toLowerCase()) ||
      cats.some((c) => ['paper', 'spigot', 'purpur', 'folia', 'bukkit'].includes(c));
  } else if (isModServer) {
    const hasLoaderTags = cats.some((c) => ['fabric', 'forge', 'neoforge', 'quilt'].includes(c));
    loaderMatch =
      mod.projectType === 'mod' && (cats.includes(sw) || !hasLoaderTags);
  } else {
    return false;
  }

  if (!loaderMatch) return false;

  if (serverVersion && Array.isArray(mod.gameVersions) && mod.gameVersions.length > 0) {
    const majorMinor = serverVersion.split('.').slice(0, 2).join('.');
    const verMatch = mod.gameVersions.some(
      (v) => v === serverVersion || v.startsWith(majorMinor)
    );
    if (!verMatch) return false;
  }

  return true;
}

const MOD_SOURCES = [
  { id: 'all', label: 'Все источники' },
  { id: 'modrinth', label: 'Modrinth' },
  { id: 'hangar', label: 'Hangar (Paper / Purpur)' },
  { id: 'spigot', label: 'SpigotMC' },
  { id: 'curseforge', label: 'CurseForge (API Key)' },
  { id: 'github', label: 'GitHub Releases' },
  { id: 'polymart', label: 'Polymart' },
  { id: 'ru_inside', label: 'Minecraft Inside (RU)' },
];

const LOADERS = [
  { id: 'all', label: 'Все ядра' },
  { id: 'paper', label: 'Paper / Purpur / Folia' },
  { id: 'fabric', label: 'Fabric' },
  { id: 'forge', label: 'Forge / NeoForge' },
];

const SORT_OPTIONS = [
  { id: 'popular', label: 'Популярные' },
  { id: 'downloads', label: 'По скачиваниям' },
  { id: 'rating', label: 'По рейтингу' },
  { id: 'newest', label: 'Новинки' },
];

const SOURCE_LABELS: Record<string, string> = {
  modrinth: 'Modrinth',
  hangar: 'Hangar',
  spigot: 'SpigotMC',
  curseforge: 'CurseForge',
  github: 'GitHub',
  polymart: 'Polymart',
  ru_inside: 'RU Catalog',
};

export const ModsPluginsPage: React.FC<ModsPluginsPageProps> = ({
  serverSoftware,
  serverVersion,
  serverStatus,
}) => {
  const toast = useToast();
  const [tab, setTab] = useState<'catalog' | 'installed'>('catalog');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeSource, setActiveSource] = useState<string>('all');
  const [activeLoader, setActiveLoader] = useState<string>('all');
  const [sortBy, setSortBy] = useState<string>('popular');
  const [mods, setMods] = useState<ModItem[]>([]);
  const [installedFiles, setInstalledFiles] = useState<InstalledAddonFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [installPercent, setInstallPercent] = useState<number>(0);
  const [installStatusText, setInstallStatusText] = useState<string>('');
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);
  const [selectedMod, setSelectedMod] = useState<ModItem | null>(null);
  const [cfApiKey, setCfApiKey] = useState<string>(() => localStorage.getItem('craftsphere_cf_api_key') || '');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchQuery), 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const searchSeqRef = React.useRef(0);
  const resetTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionModIdRef = React.useRef<string | null>(null);
  actionModIdRef.current = actionInProgress;

  useEffect(() => {
    const unsub = api.subscribeWsEvents((payload: any) => {
      if (payload?.type !== 'mod_download_progress' || !payload?.progress) return;
      const prog = payload.progress;
      const activeId = actionModIdRef.current;
      if (activeId && prog.id && prog.id !== activeId) return;
      if (typeof prog.percent === 'number' && Number.isFinite(prog.percent)) {
        setInstallPercent(Math.max(0, Math.min(100, Math.round(prog.percent))));
      }
      if (typeof prog.message === 'string' && prog.message) {
        setInstallStatusText(prog.message);
      } else if (prog.fileName) {
        setInstallStatusText(prog.fileName);
      }
    });
    return () => {
      unsub();
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    };
  }, []);

  const fetchMods = async (reset: boolean = true) => {
    const seq = ++searchSeqRef.current;
    if (reset) {
      setLoading(true);
      setOffset(0);
      setCatalogNotice(null);
    } else {
      setLoadingMore(true);
    }

    try {
      const currentOffset = reset ? 0 : offset;
      const inferredType: 'all' | 'mod' | 'plugin' =
        activeLoader === 'paper'
          ? 'plugin'
          : activeLoader === 'fabric' || activeLoader === 'forge'
          ? 'mod'
          : 'all';
      const result = await api.searchModsDetailed({
        query: debouncedQuery,
        loader: activeLoader === 'all' ? undefined : activeLoader,
        sort: sortBy,
        source: activeSource === 'all' ? undefined : activeSource,
        offset: currentOffset,
        gameVersion: serverVersion || undefined,
        type: inferredType,
      });

      if (seq !== searchSeqRef.current) return;

      if (result.unavailable || result.requiresApiKey || result.error) {
        setCatalogNotice(
          result.error ||
            (result.requiresApiKey
              ? 'Для этого источника требуется API Key.'
              : 'Источник временно недоступен.')
        );
      } else if (reset) {
        setCatalogNotice(null);
      }

      const data = result.items;
      if (reset) {
        setMods(data);
        setHasMore(result.hasMore);
        setOffset(data.length);
      } else {
        setMods((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...data.filter((m) => !seen.has(m.id))];
        });
        setHasMore(result.hasMore);
        setOffset((prev) => prev + data.length);
      }
    } finally {
      if (seq === searchSeqRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  const refreshInstalledFiles = async () => {
    const items = await api.getInstalledMods();
    setInstalledFiles(items);
  };

  useEffect(() => {
    refreshInstalledFiles();
  }, []);

  useEffect(() => {
    fetchMods(true);
  }, [debouncedQuery, activeLoader, sortBy, activeSource, serverVersion]);

  const handleInstall = async (mod: ModItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setActionInProgress(mod.id);
    setInstallPercent(0);
    setInstallStatusText('Подключение к источнику...');

    const modType = mod.projectType === 'plugin' ? 'plugin' : 'mod';
    try {
      const res = await api.installMod(mod.id, modType, mod.source);
      setInstallPercent(100);
      const isRunning = serverStatus === 'online' || serverStatus === 'starting';
      if (isRunning) {
        toast.info(
          'Требуется перезапуск сервера',
          `${mod.title} установлен. Для применения изменений перезапустите сервер.`
        );
      } else {
        toast.success('Установлено', res.message || `${mod.title} установлен`);
      }
      setMods((prev) => prev.map((m) => (m.id === mod.id ? { ...m, installed: true } : m)));
      await refreshInstalledFiles();
      if (selectedMod?.id === mod.id) {
        setSelectedMod((prev) => (prev ? { ...prev, installed: true } : null));
      }
    } catch (err: any) {
      toast.error('Ошибка установки', err?.message || 'Не удалось установить файл');
    } finally {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(() => {
        setActionInProgress(null);
        setInstallPercent(0);
        setInstallStatusText('');
      }, 250);
    }
  };

  const handleUninstall = async (mod: ModItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setActionInProgress(mod.id);
    const modType = mod.projectType === 'plugin' ? 'plugin' : 'mod';
    try {
      const ok = await api.uninstallMod(mod.id, modType);
      if (!ok) {
        throw new Error('Сервер не смог удалить файл');
      }
      const isRunning = serverStatus === 'online' || serverStatus === 'starting';
      toast.info(
        isRunning ? 'Требуется перезапуск сервера' : 'Удалено',
        isRunning
          ? `${mod.title} удалён. Для применения изменений перезапустите сервер.`
          : `${mod.title} удалён с сервера`
      );
      setMods((prev) => prev.map((m) => (m.id === mod.id ? { ...m, installed: false } : m)));
      await refreshInstalledFiles();
      if (selectedMod?.id === mod.id) {
        setSelectedMod((prev) => (prev ? { ...prev, installed: false } : null));
      }
    } catch (err: any) {
      toast.error('Ошибка удаления', err?.message || 'Не удалось удалить файл');
    } finally {
      setActionInProgress(null);
    }
  };

  const handleUninstallFile = async (file: InstalledAddonFile) => {
    setActionInProgress(file.fileName);
    try {
      const ok = await api.uninstallMod(file.fileName, file.type);
      if (!ok) {
        throw new Error('Сервер не смог удалить файл');
      }
      const isRunning = serverStatus === 'online' || serverStatus === 'starting';
      toast.info(
        isRunning ? 'Требуется перезапуск сервера' : 'Удалено',
        isRunning
          ? `${file.fileName} удалён. Для применения изменений перезапустите сервер.`
          : `${file.fileName} удалён из ${file.type === 'plugin' ? 'plugins' : 'mods'}`
      );
      await refreshInstalledFiles();
    } catch (err: any) {
      toast.error('Ошибка удаления', err?.message || 'Не удалось удалить файл');
    } finally {
      setActionInProgress(null);
    }
  };

  const openModDetails = async (mod: ModItem) => {
    setSelectedMod(mod);
    try {
      const details: any = await api.getModDetails(mod.id);
      if (details && details.success !== false && (details.title || details.id)) {
        setSelectedMod((prev) =>
          prev
            ? {
                ...prev,
                ...details,
                title: details.title || prev.title,
                description: details.description || prev.description,
                bodyMarkdown: details.bodyMarkdown || details.body || prev.bodyMarkdown,
                iconUrl: details.iconUrl || details.icon_url || prev.iconUrl,
                gallery: Array.isArray(details.gallery) && details.gallery.length > 0 ? details.gallery : prev.gallery,
                author: details.author || prev.author,
              }
            : details
        );
      }
    } catch {}
  };

  const installedCount = installedFiles.length;

  return (
    <div className="w-full space-y-5 pb-10">
      {/* Clean Header */}
      <div
        style={{ borderColor: 'var(--border-subtle)' }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b"
      >
        <div>
          <h2 className="text-lg font-bold text-[var(--text-primary)] tracking-tight">
            Моды и Плагины
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Прямая установка дополнений в папку mods или plugins
          </p>
        </div>

        <div
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          className="inline-flex items-center p-1 rounded-lg border self-start"
        >
          <button
            type="button"
            onClick={() => setTab('catalog')}
            style={{
              backgroundColor: tab === 'catalog' ? 'var(--accent-soft)' : 'transparent',
              color: tab === 'catalog' ? 'var(--accent)' : 'var(--text-muted)',
            }}
            className="px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors"
          >
            Каталог ({mods.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('installed')}
            style={{
              backgroundColor: tab === 'installed' ? 'var(--accent-soft)' : 'transparent',
              color: tab === 'installed' ? 'var(--accent)' : 'var(--text-muted)',
            }}
            className="px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors"
          >
            Установленные ({installedCount})
          </button>
        </div>
      </div>

      {/* Single Compact Filter Toolbar */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
        <div className="md:col-span-5 relative">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Поиск модов и плагинов..."
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            className="w-full border rounded-lg pl-9 pr-8 py-2 text-xs focus:outline-none focus:border-[var(--accent)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <select
          value={activeSource}
          onChange={(e) => setActiveSource(e.target.value)}
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
          className="md:col-span-3 border rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-[var(--accent)]"
        >
          {MOD_SOURCES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>

        <select
          value={activeLoader}
          onChange={(e) => setActiveLoader(e.target.value)}
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
          className="md:col-span-2 border rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-[var(--accent)]"
        >
          {LOADERS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
          className="md:col-span-2 border rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-[var(--accent)]"
        >
          {SORT_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Inline CurseForge API Key Bar (only when CurseForge selected) */}
      {activeSource === 'curseforge' && (
        <div
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-medium)' }}
          className="p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center gap-2.5 text-xs"
        >
          <span className="font-semibold text-[var(--text-primary)] shrink-0">CurseForge API Key:</span>
          <input
            type="password"
            value={cfApiKey}
            onChange={(e) => setCfApiKey(e.target.value)}
            placeholder="Вставьте ключ $2a$10$..."
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            className="flex-1 border rounded-md px-3 py-1.5 font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            onClick={async () => {
              const trimmed = cfApiKey.trim();
              localStorage.setItem('craftsphere_cf_api_key', trimmed);
              await api.saveAppSettings({ curseforgeApiKey: trimmed });
              toast.success('CurseForge', trimmed ? 'API Key сохранён' : 'API Key очищен');
              fetchMods(true);
            }}
            style={{ backgroundColor: 'var(--accent)' }}
            className="px-3.5 py-1.5 rounded-md text-white font-semibold shrink-0 hover:opacity-90"
          >
            Применить
          </button>
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div className="py-12 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
          <RotateCw style={{ color: 'var(--accent)' }} className="w-4 h-4 animate-spin" />
          <span>Загрузка каталога...</span>
        </div>
      )}

      {/* Installed Files Tab */}
      {tab === 'installed' && installedFiles.length === 0 && (
        <div
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
          className="py-12 rounded-lg border text-center text-xs text-[var(--text-muted)]"
        >
          Установленных модов или плагинов пока нет.
        </div>
      )}

      {tab === 'installed' && installedFiles.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {installedFiles.map((file) => {
            const isBusy = actionInProgress === file.fileName;
            const sizeText =
              file.size >= 1024 * 1024
                ? `${(file.size / (1024 * 1024)).toFixed(2)} МБ`
                : `${Math.max(1, Math.round(file.size / 1024))} КБ`;
            return (
              <div
                key={`${file.type}-${file.fileName}`}
                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                className="p-4 rounded-lg border flex flex-col justify-between gap-3 min-w-0"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                    className="w-10 h-10 rounded-md border p-1 shrink-0 flex items-center justify-center"
                  >
                    <Package style={{ color: 'var(--accent)' }} className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate" title={file.fileName}>
                      {file.fileName}
                    </h3>
                    <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] mt-0.5">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-medium">
                        {file.type === 'plugin' ? 'plugins/' : 'mods/'}
                      </span>
                      <span>{sizeText}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleUninstallFile(file)}
                  className="w-full py-1.5 rounded-md bg-[#ef4444]/15 hover:bg-[#ef4444]/25 text-[#ef4444] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isBusy ? 'Удаление...' : 'Удалить'}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Empty State for Catalog */}
      {tab === 'catalog' && !loading && mods.length === 0 && (
        <div
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
          className="py-12 rounded-lg border text-center text-xs text-[var(--text-muted)] px-4"
        >
          {catalogNotice || 'Ничего не найдено. Попробуйте изменить запрос или источник.'}
        </div>
      )}

      {/* Clean Swiss Grid */}
      {tab === 'catalog' && !loading && mods.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {mods.map((mod) => {
            const isBusy = actionInProgress === mod.id;
            const srcLabel = SOURCE_LABELS[(mod.source || 'modrinth').toLowerCase()] || mod.source;
            const compatible = isCompatibleWithServer(mod, serverSoftware, serverVersion);
            const isInstalled = isModInstalledOnServer(mod, installedFiles);

            return (
              <div
                key={mod.id}
                onClick={() => openModDetails(mod)}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                }}
                className="relative p-4 rounded-lg border hover:border-[var(--border-medium)] transition-colors flex flex-col justify-between gap-3 cursor-pointer min-w-0"
              >
                {compatible && (
                  <span
                    title={`Поддерживается вашим сервером (${serverSoftware?.toUpperCase()} ${serverVersion || ''})`}
                    className="absolute top-2.5 right-2.5 w-2.5 h-2.5 rounded-full bg-[#10b981]"
                  />
                )}
                <div className="space-y-2.5 min-w-0">
                  <div className="flex items-start gap-3 min-w-0 pr-3">
                    <div
                      style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                      className="w-10 h-10 rounded-md border p-1 shrink-0 flex items-center justify-center overflow-hidden"
                    >
                      {mod.iconUrl ? (
                        <img src={mod.iconUrl} alt={mod.title} className="w-full h-full object-contain rounded" loading="lazy" />
                      ) : (
                        <Package style={{ color: 'var(--accent)' }} className="w-5 h-5" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-bold text-[var(--text-primary)] truncate">
                          {mod.title}
                        </h4>
                        <span
                          style={{ backgroundColor: 'var(--bg-panel)', color: 'var(--text-muted)' }}
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0"
                        >
                          {srcLabel}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                        <span className="truncate">
                          {mod.author || 'Автор не указан'} • {mod.projectType === 'plugin' ? 'Плагин' : 'Мод'}
                        </span>
                        {compatible && (
                          <span className="text-[10px] font-semibold text-[#10b981] bg-[#10b981]/15 px-1.5 py-0.5 rounded shrink-0">
                            Поддерживается
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
                    {mod.description || 'Описание отсутствует'}
                  </p>
                </div>

                <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  {isBusy && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-mono gap-2">
                        <span className="text-[var(--text-muted)] truncate">{installStatusText || 'Загрузка...'}</span>
                        <span style={{ color: 'var(--accent)' }} className="font-bold tabular-nums shrink-0">
                          {installPercent > 0 ? `${installPercent}%` : '…'}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-black/20 overflow-hidden">
                        <div
                          style={{
                            backgroundColor: 'var(--accent)',
                            width: installPercent > 0 ? `${installPercent}%` : '18%',
                          }}
                          className={`h-full transition-all duration-150 ${installPercent === 0 ? 'animate-pulse' : ''}`}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums flex items-center gap-1">
                      <Download className="w-3 h-3" />
                      {(mod.downloads || 0).toLocaleString()}
                    </span>

                    {isInstalled ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => handleUninstall(mod, e)}
                        className="px-3 py-1.5 rounded-md bg-[#ef4444]/15 hover:bg-[#ef4444]/25 text-[#ef4444] text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Удалить</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => handleInstall(mod, e)}
                        style={{ backgroundColor: 'var(--accent)' }}
                        className="px-3 py-1.5 rounded-md text-white text-xs font-semibold flex items-center gap-1.5 hover:opacity-90 transition-opacity disabled:opacity-50"
                      >
                        {isBusy ? (
                          <span className="font-mono tabular-nums">{installPercent > 0 ? `${installPercent}%` : '…'}</span>
                        ) : (
                          <>
                            <ArrowDownCircle className="w-3.5 h-3.5" />
                            <span>Установить</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Load More */}
      {!loading && tab === 'catalog' && hasMore && mods.length >= 20 && (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => fetchMods(false)}
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="px-5 py-2 rounded-md border text-xs font-semibold hover:bg-[var(--bg-subtle)] disabled:opacity-50"
          >
            {loadingMore ? 'Загрузка...' : 'Загрузить ещё'}
          </button>
        </div>
      )}

      {/* Clean Details Modal */}
      {selectedMod && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSelectedMod(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="w-full max-w-lg rounded-xl border p-5 space-y-4 shadow-2xl max-h-[85vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                  className="w-12 h-12 rounded-lg border p-1.5 shrink-0 flex items-center justify-center"
                >
                  {selectedMod.iconUrl ? (
                    <img src={selectedMod.iconUrl} alt={selectedMod.title} className="w-full h-full object-contain rounded" />
                  ) : (
                    <Package style={{ color: 'var(--accent)' }} className="w-6 h-6" />
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold truncate">{selectedMod.title}</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    {selectedMod.author} • {SOURCE_LABELS[(selectedMod.source || 'modrinth').toLowerCase()] || selectedMod.source}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMod(null)}
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <FormattedModDescription
              content={selectedMod.bodyMarkdown || selectedMod.description || 'Описание отсутствует.'}
            />

            {Array.isArray(selectedMod.gallery) && selectedMod.gallery.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {selectedMod.gallery.slice(0, 4).map((img, idx) => (
                  <img
                    key={idx}
                    src={img.url}
                    alt={img.title || selectedMod.title}
                    className="w-full h-28 object-cover rounded-lg border border-white/10"
                    loading="lazy"
                  />
                ))}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-3 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              {selectedMod.sourceUrl ? (
                <a
                  href={selectedMod.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-[var(--accent)] hover:underline flex items-center gap-1"
                >
                  <span>Открыть страницу</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              ) : (
                <span />
              )}

              {isModInstalledOnServer(selectedMod, installedFiles) ? (
                <button
                  type="button"
                  onClick={() => handleUninstall(selectedMod)}
                  className="px-4 py-2 rounded-md bg-[#ef4444]/15 text-[#ef4444] text-xs font-semibold flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Удалить</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleInstall(selectedMod)}
                  style={{ backgroundColor: 'var(--accent)' }}
                  className="px-4 py-2 rounded-md text-white text-xs font-semibold hover:opacity-90"
                >
                  Установить
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
