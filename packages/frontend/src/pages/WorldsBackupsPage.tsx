import React, { useEffect, useState, useRef } from 'react';
import {
  Globe2,
  Database,
  Plus,
  Download,
  RotateCcw,
  Sparkles,
  HardDrive,
  Calendar,
  Check,
  X,
  AlertCircle,
} from 'lucide-react';
import { api, getApiBase } from '../services/api';
import { useToast } from '../components/Toast';
import type { WorldData, ServerBackup } from '@craft-sphere/shared';

export const WorldsBackupsPage: React.FC = () => {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<'worlds' | 'backups'>('worlds');
  const [worlds, setWorlds] = useState<WorldData[]>([]);
  const [backups, setBackups] = useState<ServerBackup[]>([]);
  const [loading, setLoading] = useState<boolean>(false);

  const [showCreateWorldModal, setShowCreateWorldModal] = useState<boolean>(false);
  const [worldName, setWorldName] = useState<string>('world_new');
  const [worldSeed, setWorldSeed] = useState<string>('');
  const [worldGenerator, setWorldGenerator] = useState<string>('default');
  const [isHardcore, setIsHardcore] = useState<boolean>(false);
  const [creatingWorld, setCreatingWorld] = useState<boolean>(false);

  const [showBackupModal, setShowBackupModal] = useState<boolean>(false);
  const [backupComment, setBackupComment] = useState<string>('');
  const [creatingBackup, setCreatingBackup] = useState<boolean>(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showNotice = (kind: 'ok' | 'err', text: string) => {
    setActionNotice({ kind, text });
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setActionNotice(null), 4500);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const [wData, bData] = await Promise.all([api.getWorlds(), api.getBackups()]);
      setWorlds(wData);
      setBackups(bData);
    } catch (err: any) {
      showNotice('err', err?.message || 'Не удалось загрузить миры и резервные копии');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const formatSize = (bytes: number): string => {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
  };

  const handleCreateWorld = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = worldName.trim();
    if (!cleanName) {
      toast.warning('Укажите имя мира', 'Имя папки мира не может быть пустым.');
      return;
    }
    setCreatingWorld(true);
    try {
      const res = await api.createWorld({
        name: cleanName,
        seed: worldSeed.trim() || undefined,
        generator: worldGenerator,
        hardcore: isHardcore,
      });
      if (!res.success) {
        throw new Error(res.message || 'Сервер не смог создать новый мир');
      }
      setShowCreateWorldModal(false);
      setWorldSeed('');
      const msg = res.message || `Мир «${cleanName}» создан и настроен в server.properties`;
      showNotice('ok', msg);
      toast.success('Мир создан', msg);
      await loadData();
    } catch (err: any) {
      const msg = err?.message || 'Не удалось создать мир';
      showNotice('err', msg);
      toast.error('Ошибка создания мира', msg);
    } finally {
      setCreatingWorld(false);
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      await api.createBackup(backupComment);
      setBackupComment('');
      setShowBackupModal(false);
      showNotice('ok', 'Резервная копия сервера успешно создана!');
      toast.success('Бэкап создан', 'Архив сохранён на диске');
      await loadData();
    } catch (err: any) {
      const msg = err?.message || 'Не удалось создать резервную копию';
      showNotice('err', msg);
      toast.error('Ошибка бэкапа', msg);
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRestoreBackup = async (backup: ServerBackup) => {
    if (
      !window.confirm(
        `Восстановить сервер из копии ${backup.fileName}? Сервер должен быть остановлен; текущие данные будут заменены.`
      )
    ) {
      return;
    }
    setRestoringId(backup.id);
    try {
      const res = await api.restoreBackup(backup.id);
      if (!res.success) {
        throw new Error(res.message || 'Не удалось восстановить резервную копию');
      }
      const msg = res.message || `Сервер восстановлен из копии ${backup.fileName}`;
      showNotice('ok', msg);
      toast.success('Бэкап восстановлен', msg);
      await loadData();
    } catch (err: any) {
      const msg = err?.message || 'Ошибка восстановления из резервной копии';
      showNotice('err', msg);
      toast.error('Ошибка восстановления', msg);
    } finally {
      setRestoringId(null);
    }
  };

  const handleDownloadWithAuth = async (url: string, fileName: string) => {
    try {
      const res = await api.authFetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
    } catch (err: any) {
      toast.error('Ошибка скачивания', err?.message || `Не удалось скачать ${fileName}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Tabs */}
      <div
        style={{ borderColor: 'var(--border-subtle)' }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b"
      >
        <div>
          <h2 className="text-xl font-bold text-[var(--text-primary)] tracking-tight flex items-center gap-2">
            <Globe2 className="w-5 h-5 text-blue-500" />
            <span>Миры и Резервные копии</span>
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Управление измерениями (Overworld, Nether, End), генерация новых миров и бэкапы
          </p>
        </div>

        <div
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
          className="flex items-center gap-1 p-1 border rounded-xl"
        >
          <button
            onClick={() => setActiveTab('worlds')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'worlds'
                ? 'bg-blue-600/20 text-blue-500 border border-blue-500/30'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
            }`}
          >
            <Globe2 className="w-3.5 h-3.5" />
            <span>Миры ({worlds.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('backups')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'backups'
                ? 'bg-blue-600/20 text-blue-500 border border-blue-500/30'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>Бэкапы ({backups.length})</span>
          </button>
        </div>
      </div>

      {actionNotice && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
            actionNotice.kind === 'ok'
              ? 'bg-blue-500/15 border-blue-500/30 text-blue-500'
              : 'bg-rose-500/15 border-rose-500/30 text-rose-500'
          }`}
        >
          {actionNotice.kind === 'ok' ? (
            <Check className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{actionNotice.text}</span>
        </div>
      )}

      {activeTab === 'worlds' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider">
              Измерения текущего сервера
            </span>
            <button
              onClick={() => setShowCreateWorldModal(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-semibold text-xs transition-all shadow-md shadow-blue-500/20"
            >
              <Plus className="w-4 h-4" />
              <span>Создать новый мир</span>
            </button>
          </div>

          {!loading && worlds.length === 0 ? (
            <div className="swiss-card p-10 text-center text-xs text-[var(--text-muted)]">
              Миры пока не созданы. Нажмите «Создать новый мир» или запустите сервер для автоматической генерации.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {worlds.map((world) => {
                const isNether = world.name.includes('nether');
                const isEnd = world.name.includes('the_end');

                return (
                  <div
                    key={world.name}
                    className="swiss-card p-5 flex flex-col justify-between transition-all relative overflow-hidden"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between">
                        <div
                          className={`p-2.5 rounded-xl border ${
                            isNether
                              ? 'bg-rose-500/10 text-rose-500 border-rose-500/20'
                              : isEnd
                              ? 'bg-purple-500/10 text-purple-500 border-purple-500/20'
                              : 'bg-blue-500/10 text-blue-500 border-blue-500/20'
                          }`}
                        >
                          <Globe2 className="w-5 h-5" />
                        </div>

                        {world.isCurrent && (
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-blue-500/20 text-blue-500 border border-blue-500/30">
                            Активный
                          </span>
                        )}
                      </div>

                      <div>
                        <h3 className="font-bold text-[var(--text-primary)] text-base font-mono truncate">
                          {world.name}
                        </h3>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {isNether ? 'Нижний мир (Ад)' : isEnd ? 'Край (Эндер мир)' : 'Верхний мир (Overworld)'}
                        </p>
                      </div>

                      <div className="space-y-1.5 pt-2 text-xs">
                        <div className="flex items-center justify-between text-[var(--text-muted)]">
                          <span className="flex items-center gap-1.5">
                            <HardDrive className="w-3.5 h-3.5" /> Объем
                          </span>
                          <span className="font-mono text-[var(--text-primary)] font-medium tabular-nums">
                            {formatSize(world.sizeBytes)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[var(--text-muted)]">
                          <span className="flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5" /> Сохранен
                          </span>
                          <span className="font-mono text-[var(--text-secondary)] text-[11px]">
                            {world.lastModified}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div
                      style={{ borderColor: 'var(--border-subtle)' }}
                      className="pt-4 mt-4 border-t flex items-center justify-between"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          handleDownloadWithAuth(
                            `${getApiBase()}/worlds/${encodeURIComponent(world.name)}/download`,
                            `${world.name}.zip`
                          )
                        }
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                        className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg hover:bg-[var(--bg-subtle-hover)] text-xs font-semibold border transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-blue-500" />
                        <span>Скачать ZIP</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'backups' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider">
              Архивы и точки восстановления
            </span>
            <button
              onClick={() => setShowBackupModal(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-semibold text-xs transition-all shadow-md shadow-blue-500/20"
            >
              <Sparkles className="w-4 h-4" />
              <span>Создать бэкап сейчас</span>
            </button>
          </div>

          <div
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
            className="border rounded-xl overflow-hidden divide-y divide-[var(--border-subtle)]"
          >
            {backups.map((b) => (
              <div
                key={b.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="p-2.5 rounded-xl bg-sky-500/10 text-sky-500 border border-sky-500/20 shrink-0 mt-0.5 sm:mt-0">
                    <Database className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-mono font-bold text-sm text-[var(--text-primary)] truncate">
                      {b.fileName}
                    </h4>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                      {b.comment || 'Без комментария'}
                    </p>
                    <div className="flex items-center gap-3 mt-1.5 text-[11px] text-[var(--text-muted)] font-mono">
                      <span>{b.createdAt}</span>
                      <span>•</span>
                      <span className="text-blue-500 tabular-nums">{formatSize(b.sizeBytes)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                  <button
                    onClick={() => handleRestoreBackup(b)}
                    disabled={restoringId === b.id}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-500 text-xs font-semibold transition-all disabled:opacity-50"
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${restoringId === b.id ? 'animate-spin' : ''}`} />
                    <span>{restoringId === b.id ? 'Восстановление...' : 'Восстановить'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadWithAuth(
                        `${getApiBase()}/backups/${encodeURIComponent(b.id)}/download`,
                        b.fileName
                      )
                    }
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                    className="p-2 rounded-lg hover:bg-[var(--bg-subtle-hover)] border transition-colors"
                    title="Скачать архив"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}

            {backups.length === 0 && (
              <div className="p-12 text-center text-[var(--text-muted)] space-y-2">
                <Database className="w-8 h-8 mx-auto opacity-40" />
                <p className="text-xs">Резервные копии еще не создавались</p>
              </div>
            )}
          </div>
        </div>
      )}

      {showCreateWorldModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateWorld}
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="border rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="flex items-center justify-between pb-2 border-b"
            >
              <h3 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Globe2 className="w-4 h-4 text-blue-500" />
                Создание нового мира
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateWorldModal(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[var(--text-secondary)] font-medium mb-1">
                  Имя папки мира
                </label>
                <input
                  type="text"
                  value={worldName}
                  onChange={(e) => setWorldName(e.target.value)}
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-medium)',
                    color: 'var(--text-primary)',
                  }}
                  className="w-full border rounded-lg px-3 py-2 font-mono focus:outline-none focus:border-blue-500"
                  required
                />
              </div>

              <div>
                <label className="block text-[var(--text-secondary)] font-medium mb-1">
                  Ключ генерации (Сид / Seed)
                </label>
                <input
                  type="text"
                  value={worldSeed}
                  onChange={(e) => setWorldSeed(e.target.value)}
                  placeholder="Оставьте пустым для случайного сида"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-medium)',
                    color: 'var(--text-primary)',
                  }}
                  className="w-full border rounded-lg px-3 py-2 font-mono focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[var(--text-secondary)] font-medium mb-1">
                  Тип генератора мира
                </label>
                <select
                  value={worldGenerator}
                  onChange={(e) => setWorldGenerator(e.target.value)}
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-medium)',
                    color: 'var(--text-primary)',
                  }}
                  className="w-full border rounded-lg px-3 py-2 focus:outline-none focus:border-blue-500"
                >
                  <option value="default">Стандартный (Default)</option>
                  <option value="flat">Суперплоский (Superflat)</option>
                  <option value="largeBiomes">Большие биомы (Large Biomes)</option>
                  <option value="amplified">Амплифицированный (Amplified)</option>
                </select>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="hardcore"
                  checked={isHardcore}
                  onChange={(e) => setIsHardcore(e.target.checked)}
                  className="w-4 h-4 accent-blue-600 rounded"
                />
                <label htmlFor="hardcore" className="text-[var(--text-secondary)] cursor-pointer">
                  Режим Хардкор (1 жизнь, блокировка после смерти)
                </label>
              </div>
            </div>

            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="flex items-center justify-end gap-2 pt-3 border-t"
            >
              <button
                type="button"
                onClick={() => setShowCreateWorldModal(false)}
                style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                className="px-4 py-2 rounded-lg hover:bg-[var(--bg-subtle-hover)] text-xs font-semibold"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={creatingWorld}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold shadow-md shadow-blue-500/20"
              >
                {creatingWorld ? 'Создание...' : 'Сгенерировать мир'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showBackupModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="border rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="flex items-center justify-between pb-2 border-b"
            >
              <h3 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Database className="w-4 h-4 text-blue-500" />
                Создать бэкап сервера
              </h3>
              <button
                onClick={() => setShowBackupModal(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <label className="block text-[var(--text-secondary)] font-medium">
                Комментарий к резервной копии
              </label>
              <input
                type="text"
                value={backupComment}
                onChange={(e) => setBackupComment(e.target.value)}
                placeholder="Например: Перед установкой модов, перед походом в Край..."
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-medium)',
                  color: 'var(--text-primary)',
                }}
                className="w-full border rounded-lg px-3 py-2 focus:outline-none focus:border-blue-500"
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                Будут сохранены миры, конфигурации, список игроков и моды в сжатый ZIP-архив (без папки backups).
              </p>
            </div>

            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="flex items-center justify-end gap-2 pt-3 border-t"
            >
              <button
                type="button"
                onClick={() => setShowBackupModal(false)}
                style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                className="px-4 py-2 rounded-lg hover:bg-[var(--bg-subtle-hover)] text-xs font-semibold"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleCreateBackup}
                disabled={creatingBackup}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-md shadow-blue-500/20 disabled:opacity-50"
              >
                {creatingBackup ? 'Архивация...' : 'Создать архив'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
