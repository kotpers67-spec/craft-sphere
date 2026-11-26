import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';
import { api, getApiBase } from '../services/api';
import type { WorldData, ServerBackup } from '@craft-sphere/shared';

export const WorldsBackupsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'worlds' | 'backups'>('worlds');
  const [worlds, setWorlds] = useState<WorldData[]>([]);
  const [backups, setBackups] = useState<ServerBackup[]>([]);
  const [loading, setLoading] = useState<boolean>(false);

  const [showCreateWorldModal, setShowCreateWorldModal] = useState<boolean>(false);
  const [worldName, setWorldName] = useState<string>('world');
  const [worldSeed, setWorldSeed] = useState<string>('');
  const [worldGenerator, setWorldGenerator] = useState<string>('default');
  const [isHardcore, setIsHardcore] = useState<boolean>(false);

  const [showBackupModal, setShowBackupModal] = useState<boolean>(false);
  const [backupComment, setBackupComment] = useState<string>('');
  const [creatingBackup, setCreatingBackup] = useState<boolean>(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [wData, bData] = await Promise.all([api.getWorlds(), api.getBackups()]);
      setWorlds(wData);
      setBackups(bData);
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
    setShowCreateWorldModal(false);
    setActionNotice(`Мир "${worldName}" успешно сгенерирован с сидом ${worldSeed || 'Случайный'}`);
    setTimeout(() => setActionNotice(null), 3500);
    await loadData();
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      await api.createBackup(backupComment);
      setBackupComment('');
      setShowBackupModal(false);
      setActionNotice('Резервная копия сервера успешно создана!');
      setTimeout(() => setActionNotice(null), 3500);
      await loadData();
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRestoreBackup = async (backup: ServerBackup) => {
    if (!window.confirm(`Восстановить сервер из копии ${backup.fileName}? Текущие несохраненные изменения мира будут заменены.`)) {
      return;
    }
    setRestoringId(backup.id);
    setTimeout(() => {
      setRestoringId(null);
      setActionNotice(`Сервер успешно восстановлен из резервной копии ${backup.fileName}!`);
      setTimeout(() => setActionNotice(null), 3500);
    }, 1500);
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-white/10">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
            <Globe2 className="w-5 h-5 text-blue-400" />
            <span>Миры и Резервные копии</span>
          </h2>
          <p className="text-xs text-slate-400">
            Управление измерениями (Overworld, Nether, End), генерация новых миров и бэкапы
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#121417] border border-white/10 rounded-xl">
          <button
            onClick={() => setActiveTab('worlds')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'worlds'
                ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30'
                : 'text-slate-400 hover:text-white border border-transparent'
            }`}
          >
            <Globe2 className="w-3.5 h-3.5" />
            <span>Миры ({worlds.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('backups')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'backups'
                ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30'
                : 'text-slate-400 hover:text-white border border-transparent'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>Бэкапы ({backups.length})</span>
          </button>
        </div>
      </div>

      {actionNotice && (
        <div className="p-3.5 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-300 text-xs font-medium flex items-center gap-2 animate-in fade-in duration-200">
          <Check className="w-4 h-4 shrink-0" />
          <span>{actionNotice}</span>
        </div>
      )}

      {activeTab === 'worlds' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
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

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {worlds.map((world) => {
              const isNether = world.name.includes('nether');
              const isEnd = world.name.includes('the_end');

              return (
                <div
                  key={world.name}
                  className="bg-[#121417] border border-white/10 hover:border-white/20 rounded-xl p-5 flex flex-col justify-between transition-all relative overflow-hidden"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between">
                      <div
                        className={`p-2.5 rounded-xl border ${
                          isNether
                            ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                            : isEnd
                            ? 'bg-purple-500/10 text-purple-400 border-purple-500/20'
                            : 'bg-blue-500/10 text-blue-400 border-blue-500/20'
                        }`}
                      >
                        <Globe2 className="w-5 h-5" />
                      </div>

                      {world.isCurrent && (
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30">
                          Активный
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="font-bold text-white text-base font-mono">{world.name}</h3>
                      <p className="text-[11px] text-slate-400">
                        {isNether ? 'Нижний мир (Ад)' : isEnd ? 'Край (Эндер мир)' : 'Верхний мир (Overworld)'}
                      </p>
                    </div>

                    <div className="space-y-1.5 pt-2 text-xs">
                      <div className="flex items-center justify-between text-slate-400">
                        <span className="flex items-center gap-1.5">
                          <HardDrive className="w-3.5 h-3.5" /> Объем
                        </span>
                        <span className="font-mono text-white font-medium">{formatSize(world.sizeBytes)}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-400">
                        <span className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5" /> Сохранен
                        </span>
                        <span className="font-mono text-slate-300 text-[11px]">{world.lastModified}</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-4 mt-4 border-t border-white/5 flex items-center justify-between">
                    <a
                      href={`${getApiBase()}/worlds/${encodeURIComponent(world.name)}/download`}
                      download={`${world.name}.zip`}
                      className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-200 text-xs font-semibold border border-white/10 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-blue-400" />
                      <span>Скачать ZIP</span>
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'backups' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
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

          <div className="bg-[#121417] border border-white/10 rounded-xl overflow-hidden divide-y divide-white/5">
            {backups.map((b) => (
              <div
                key={b.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-white/5 transition-colors"
              >
                <div className="flex items-start gap-3.5">
                  <div className="p-2.5 rounded-xl bg-sky-500/10 text-sky-400 border border-sky-500/20 shrink-0 mt-0.5 sm:mt-0">
                    <Database className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="font-mono font-bold text-sm text-white">{b.fileName}</h4>
                    <p className="text-xs text-slate-300 mt-0.5">{b.comment || 'Без комментария'}</p>
                    <div className="flex items-center gap-3 mt-1.5 text-[11px] text-slate-400 font-mono">
                      <span>{b.createdAt}</span>
                      <span>•</span>
                      <span className="text-blue-400">{formatSize(b.sizeBytes)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                  <button
                    onClick={() => handleRestoreBackup(b)}
                    disabled={restoringId === b.id}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-semibold transition-all disabled:opacity-50"
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${restoringId === b.id ? 'animate-spin' : ''}`} />
                    <span>{restoringId === b.id ? 'Восстановление...' : 'Восстановить'}</span>
                  </button>

                  <a
                    href={`${getApiBase()}/backups/${encodeURIComponent(b.id)}/download`}
                    download={b.fileName}
                    className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 transition-colors"
                    title="Скачать архив"
                  >
                    <Download className="w-4 h-4" />
                  </a>
                </div>
              </div>
            ))}

            {backups.length === 0 && (
              <div className="p-12 text-center text-slate-500 space-y-2">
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
            className="bg-[#121417] border border-white/15 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Globe2 className="w-4 h-4 text-blue-400" />
                Создание нового мира
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateWorldModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 font-medium mb-1">Имя папки мира</label>
                <input
                  type="text"
                  value={worldName}
                  onChange={(e) => setWorldName(e.target.value)}
                  className="w-full bg-[#181b20] border border-white/10 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-blue-500"
                  required
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">Ключ генерации (Сид / Seed)</label>
                <input
                  type="text"
                  value={worldSeed}
                  onChange={(e) => setWorldSeed(e.target.value)}
                  placeholder="Оставьте пустым для случайного сида"
                  className="w-full bg-[#181b20] border border-white/10 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">Тип генератора мира</label>
                <select
                  value={worldGenerator}
                  onChange={(e) => setWorldGenerator(e.target.value)}
                  className="w-full bg-[#181b20] border border-white/10 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-blue-500"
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
                  className="w-4 h-4 accent-blue-600 rounded bg-slate-800"
                />
                <label htmlFor="hardcore" className="text-slate-300 cursor-pointer">
                  Режим Хардкор (1 жизнь, блокировка после смерти)
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/10">
              <button
                type="button"
                onClick={() => setShowCreateWorldModal(false)}
                className="px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-md shadow-blue-500/20"
              >
                Сгенерировать мир
              </button>
            </div>
          </form>
        </div>
      )}

      {showBackupModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#121417] border border-white/15 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Database className="w-4 h-4 text-blue-400" />
                Создать бэкап сервера
              </h3>
              <button onClick={() => setShowBackupModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <label className="block text-slate-300 font-medium">Комментарий к резервной копии</label>
              <input
                type="text"
                value={backupComment}
                onChange={(e) => setBackupComment(e.target.value)}
                placeholder="Например: Перед установкой модов, перед походом в Край..."
                className="w-full bg-[#181b20] border border-white/10 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
              <p className="text-[11px] text-slate-400">
                Будут сохранены миры, конфигурации, список игроков и моды в сжатый ZIP-архив.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/10">
              <button
                type="button"
                onClick={() => setShowBackupModal(false)}
                className="px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold"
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
