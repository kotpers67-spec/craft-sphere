import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  Folder,
  FolderOpen,
  FileText,
  FileCode,
  FileJson,
  FileArchive,
  File as FileIcon,
  ChevronRight,
  Home,
  Save,
  X,
  RefreshCw,
  Edit3,
  Download,
  AlertCircle,
  Check,
  Upload,
  Search,
} from 'lucide-react';
import { api } from '../services/api';
import type { FileEntry } from '@craft-sphere/shared';

export const FilesPage: React.FC = () => {
  const [currentPath, setCurrentPath] = useState<string>('');
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [editingFile, setEditingFile] = useState<{ path: string; name: string } | null>(null);
  const [editorContent, setEditorContent] = useState<string>('');
  const [editorLoading, setEditorLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<boolean>(false);

  // File Upload & Drag-and-Drop state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [uploading, setUploading] = useState<boolean>(false);
  const [uploadStatus, setUploadStatus] = useState<{ current: number; total: number; fileName: string } | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  // Поиск по файлам и тексту внутри конфигов
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchMode, setSearchMode] = useState<'both' | 'name' | 'content'>('both');
  const [searching, setSearching] = useState<boolean>(false);
  const [searchResults, setSearchResults] = useState<Array<{
    path: string;
    name: string;
    isDirectory: boolean;
    matchType: 'name' | 'content';
    lineNumber?: number;
    lineText?: string;
  }> | null>(null);

  const handleRunSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    try {
      const res = await api.searchFiles(q, searchMode);
      setSearchResults(res);
    } finally {
      setSearching(false);
    }
  };

  const loadFiles = async (dir: string = currentPath) => {
    setLoading(true);
    try {
      const data = await api.listFiles(dir);
      setFiles(data);
    } catch (err) {
      console.error('Ошибка загрузки списка файлов:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFiles(currentPath);
  }, [currentPath]);

  const breadcrumbs = useMemo(() => {
    if (!currentPath) return [];
    return currentPath.split('/').filter(Boolean);
  }, [currentPath]);

  const handleNavigateBreadcrumb = (index: number) => {
    if (index === -1) {
      setCurrentPath('');
      return;
    }
    const newPath = breadcrumbs.slice(0, index + 1).join('/');
    setCurrentPath(newPath);
  };

  const handleEntryClick = (file: FileEntry) => {
    if (file.isDirectory) {
      const next = currentPath ? `${currentPath}/${file.name}` : file.name;
      setCurrentPath(next);
    } else {
      openFileEditor(file);
    }
  };

  const openFileEditor = async (file: FileEntry) => {
    setEditingFile({ path: file.path, name: file.name });
    setEditorLoading(true);
    try {
      const content = await api.readFile(file.path);
      setEditorContent(content);
    } catch (err) {
      console.error('Ошибка чтения файла:', err);
      setEditorContent('');
    } finally {
      setEditorLoading(false);
    }
  };

  const handleSaveFile = async () => {
    if (!editingFile) return;
    setSaving(true);
    try {
      const ok = await api.saveFile(editingFile.path, editorContent);
      if (ok) {
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 2000);
      }
    } catch (err) {
      console.error('Ошибка сохранения файла:', err);
    } finally {
      setSaving(false);
    }
  };

  const getFileIcon = (file: FileEntry) => {
    if (file.isDirectory) {
      return <Folder className="w-5 h-5 text-amber-400 fill-amber-400/20" />;
    }
    const ext = file.name.split('.').pop()?.toLowerCase();
    switch (ext) {
      case 'properties':
      case 'cfg':
      case 'conf':
        return <FileCode className="w-5 h-5 text-blue-400" />;
      case 'yml':
      case 'yaml':
        return <FileCode className="w-5 h-5 text-sky-400" />;
      case 'json':
        return <FileJson className="w-5 h-5 text-amber-300" />;
      case 'jar':
      case 'zip':
      case 'tar':
      case 'gz':
        return <FileArchive className="w-5 h-5 text-rose-400" />;
      case 'log':
      case 'txt':
        return <FileText className="w-5 h-5 text-slate-400" />;
      default:
        return <FileIcon className="w-5 h-5 text-slate-500" />;
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  };

  const editorLines = useMemo(() => {
    return editorContent.split('\n');
  }, [editorContent]);

  const handleUploadFiles = async (filesToUpload: File[]) => {
    if (!filesToUpload || filesToUpload.length === 0) return;
    setUploading(true);
    setUploadNotice(null);
    let successCount = 0;

    try {
      for (let i = 0; i < filesToUpload.length; i++) {
        const file = filesToUpload[i];
        setUploadStatus({
          current: i + 1,
          total: filesToUpload.length,
          fileName: file.name,
        });
        const ok = await api.uploadFile(currentPath, file);
        if (ok) successCount++;
      }
      setUploadNotice(`Файлы успешно загружены (${successCount} из ${filesToUpload.length})`);
      setTimeout(() => setUploadNotice(null), 3000);
      await loadFiles(currentPath);
    } catch (err) {
      console.error('Ошибка загрузки файлов:', err);
      setUploadNotice('Ошибка при загрузке файлов');
      setTimeout(() => setUploadNotice(null), 4000);
    } finally {
      setUploading(false);
      setUploadStatus(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      handleUploadFiles(Array.from(e.target.files));
    }
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragging(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleUploadFiles(Array.from(e.dataTransfer.files));
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Header & Breadcrumbs */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2 border-b border-white/10">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
            <FolderOpen className="w-5 h-5 text-blue-400" />
            <span>Файловый менеджер сервера</span>
          </h2>
          <p className="text-xs text-slate-400">
            Просмотр директорий, редактирование конфигов и логов Minecraft сервера
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleFileInputChange}
          />

          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold transition-all shadow-md shadow-blue-500/20 cursor-pointer"
            title="Загрузить файлы на сервер"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Загрузить файл</span>
          </button>

          <button
            onClick={() => loadFiles(currentPath)}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-medium transition-all"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Обновить</span>
          </button>
        </div>
      </div>

      {/* Поиск по файлам и тексту внутри файлов */}
      <form onSubmit={handleRunSearch} className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (!e.target.value.trim()) setSearchResults(null);
            }}
            placeholder="Поиск по названию файла или тексту внутри конфигов (например: online-mode, spawn-protection)..."
            className="w-full pl-9 pr-8 py-2 rounded-lg bg-black/40 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchResults(null);
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              title="Очистить поиск"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <select
          value={searchMode}
          onChange={(e) => setSearchMode(e.target.value as 'both' | 'name' | 'content')}
          className="px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
        >
          <option value="both">Имя и текст</option>
          <option value="name">Только имена</option>
          <option value="content">Только текст</option>
        </select>
        <button
          type="submit"
          disabled={searching}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
        >
          {searching ? 'Поиск...' : 'Найти'}
        </button>
      </form>

      {searchResults !== null && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-950/20 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between text-xs">
            <span className="font-semibold text-blue-300">
              Результаты поиска ({searchResults.length})
            </span>
            <button
              type="button"
              onClick={() => setSearchResults(null)}
              className="text-slate-400 hover:text-white text-xs"
            >
              Закрыть результаты
            </button>
          </div>
          {searchResults.length === 0 ? (
            <div className="p-4 text-xs text-slate-400">Ничего не найдено по запросу «{searchQuery}».</div>
          ) : (
            <div className="max-h-64 overflow-y-auto divide-y divide-white/5">
              {searchResults.map((hit, idx) => (
                <div
                  key={`${hit.path}-${hit.lineNumber || idx}`}
                  onClick={() => {
                    if (hit.isDirectory) {
                      setCurrentPath(hit.path);
                      setSearchResults(null);
                    } else {
                      openFileEditor({
                        name: hit.name,
                        path: hit.path,
                        isDirectory: false,
                        sizeBytes: 0,
                        lastModified: '',
                      });
                    }
                  }}
                  className="px-4 py-2.5 hover:bg-white/5 cursor-pointer flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-white truncate">{hit.path}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-slate-300 shrink-0">
                      {hit.matchType === 'name' ? 'Имя файла' : `Строка ${hit.lineNumber}`}
                    </span>
                  </div>
                  {hit.lineText && (
                    <div className="text-[11px] font-mono text-amber-300/90 truncate">
                      {hit.lineText}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Upload Status Banner */}
      {uploading && uploadStatus && (
        <div className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-200 animate-pulse">
          <div className="flex items-center gap-2.5 truncate">
            <RefreshCw className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />
            <span className="truncate">
              Загрузка файлов ({uploadStatus.current} из {uploadStatus.total}):{' '}
              <strong className="text-white font-mono">{uploadStatus.fileName}</strong>
            </span>
          </div>
          <span className="font-mono text-emerald-400 text-[11px] shrink-0 font-medium ml-3">
            {Math.round((uploadStatus.current / uploadStatus.total) * 100)}%
          </span>
        </div>
      )}

      {/* Upload Success/Error Notification */}
      {uploadNotice && !uploading && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-300 animate-in fade-in duration-200">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{uploadNotice}</span>
        </div>
      )}

      {/* Breadcrumb Bar */}
      <div className="flex items-center gap-1.5 p-2.5 rounded-xl bg-[#121417] border border-white/10 text-xs font-mono overflow-x-auto">
        <button
          onClick={() => handleNavigateBreadcrumb(-1)}
          className={`flex items-center gap-1.5 px-2 py-1 rounded hover:bg-white/10 transition-colors ${
            breadcrumbs.length === 0 ? 'text-blue-400 font-semibold' : 'text-slate-400'
          }`}
        >
          <Home className="w-3.5 h-3.5" />
          <span>root</span>
        </button>

        {breadcrumbs.map((segment, idx) => (
          <React.Fragment key={idx}>
            <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <button
              onClick={() => handleNavigateBreadcrumb(idx)}
              className={`px-2 py-1 rounded hover:bg-white/10 transition-colors truncate max-w-[140px] ${
                idx === breadcrumbs.length - 1 ? 'text-blue-400 font-semibold' : 'text-slate-400'
              }`}
            >
              {segment}
            </button>
          </React.Fragment>
        ))}
      </div>

      {/* File List Container with Drag & Drop Zone */}
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="relative bg-[#121417] border border-white/10 rounded-xl overflow-hidden divide-y divide-white/5 transition-all"
      >
        {/* Swiss Clean UI Drag & Drop Overlay */}
        {isDragging && (
          <div className="absolute inset-0 z-30 bg-[#0c0e12]/92 backdrop-blur-sm border-2 border-dashed border-emerald-400/80 rounded-xl flex flex-col items-center justify-center p-6 text-center select-none animate-in fade-in duration-150 pointer-events-none">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mb-3.5 shadow-lg shadow-emerald-500/10">
              <Upload className="w-7 h-7 text-emerald-400 animate-bounce" />
            </div>
            <h3 className="text-sm font-bold text-white tracking-tight mb-1">
              Отпустите файлы для загрузки в эту папку
            </h3>
            <p className="text-xs text-slate-400 font-mono mt-1">
              Целевая папка: <span className="text-emerald-400 font-semibold">{currentPath ? `/${currentPath}` : '/ (root)'}</span>
            </p>
          </div>
        )}
        <div className="grid grid-cols-12 px-4 py-2.5 bg-[#0e1013] text-[11px] font-semibold text-slate-400 uppercase tracking-wider select-none">
          <div className="col-span-7 sm:col-span-6">Имя файла / Папки</div>
          <div className="col-span-3 sm:col-span-3 text-right">Размер</div>
          <div className="hidden sm:block sm:col-span-3 text-right">Изменён</div>
        </div>

        {files.map((file) => (
          <div
            key={file.name}
            onClick={() => handleEntryClick(file)}
            className="grid grid-cols-12 px-4 py-3 items-center hover:bg-white/5 transition-colors cursor-pointer group select-none text-xs"
          >
            <div className="col-span-7 sm:col-span-6 flex items-center gap-3 min-w-0 pr-2">
              <div className="shrink-0">{getFileIcon(file)}</div>
              <span className="font-medium text-white group-hover:text-blue-300 transition-colors truncate">
                {file.name}
              </span>
            </div>

            <div className="col-span-3 sm:col-span-3 text-right text-slate-400 font-mono text-[11px] tabular-nums">
              {formatFileSize(file.sizeBytes)}
            </div>

            <div className="hidden sm:block sm:col-span-3 text-right text-slate-500 font-mono text-[11px]">
              {file.lastModified}
            </div>
          </div>
        ))}

        {files.length === 0 && !loading && (
          <div className="p-12 text-center text-slate-500 space-y-2">
            <AlertCircle className="w-8 h-8 mx-auto opacity-40" />
            <p className="text-xs">Директория пуста</p>
          </div>
        )}
      </div>

      {/* Modal File Editor */}
      {editingFile && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200">
          <div className="bg-[#121417] border border-white/15 rounded-2xl max-w-5xl w-full h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Editor Header */}
            <div className="px-5 py-3.5 bg-[#161920] border-b border-white/10 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Edit3 className="w-4 h-4 text-blue-400 shrink-0" />
                <span className="font-mono text-xs font-bold text-white truncate">
                  {editingFile.path}
                </span>
                <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded bg-white/5 text-slate-400 border border-white/10 hidden sm:inline-block">
                  UTF-8
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={handleSaveFile}
                  disabled={saving}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs transition-all shadow-md shadow-blue-500/20"
                >
                  {saveSuccess ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                  <span>{saveSuccess ? 'Сохранено' : saving ? 'Сохранение...' : 'Сохранить'}</span>
                </button>

                <button
                  onClick={() => setEditingFile(null)}
                  className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Editor Body with Line Numbers */}
            <div className="flex-1 flex overflow-hidden bg-[#090a0c] font-mono text-xs text-slate-200">
              {editorLoading ? (
                <div className="w-full h-full flex items-center justify-center text-slate-400 gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-blue-400" />
                  <span>Загрузка содержимого файла...</span>
                </div>
              ) : (
                <div className="flex-1 flex overflow-auto relative">
                  <div className="py-3 px-3 select-none text-right bg-[#0d0f13] border-r border-white/5 text-slate-600 shrink-0 font-mono tabular-nums leading-6">
                    {editorLines.map((_, i) => (
                      <div key={i}>{i + 1}</div>
                    ))}
                  </div>

                  <textarea
                    value={editorContent}
                    onChange={(e) => setEditorContent(e.target.value)}
                    spellCheck={false}
                    className="flex-1 bg-transparent p-3 outline-none resize-none font-mono text-xs text-slate-100 leading-6 whitespace-pre overflow-x-auto focus:ring-0"
                  />
                </div>
              )}
            </div>

            {/* Editor Footer Status Bar */}
            <div className="px-5 py-2 bg-[#0e1013] border-t border-white/5 flex items-center justify-between text-[11px] text-slate-400 font-mono">
              <div className="flex items-center gap-4">
                <span>Строк: {editorLines.length}</span>
                <span>Символов: {editorContent.length}</span>
              </div>
              <span className="text-blue-400 font-medium">Конфигуратор CraftSphere Ready</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
