import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FolderInput,
  FolderSearch,
  Cpu,
  Package,
  Globe2,
  ShieldCheck,
  Check,
  X,
  Clipboard,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { api } from '../services/api';
import type { ServerProfile, ScannedServerInfo } from '@craft-sphere/shared';

interface ServerImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportSuccess: (server: ServerProfile) => void;
}

export const ServerImportModal: React.FC<ServerImportModalProps> = ({
  isOpen,
  onClose,
  onImportSuccess,
}) => {
  const [targetDir, setTargetDir] = useState('');
  const [serverName, setServerName] = useState('');
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [scanResult, setScanResult] = useState<ScannedServerInfo | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setTargetDir(text.trim());
        setErrorMsg(null);
      }
    } catch {
      setErrorMsg('Не удалось прочитать буфер обмена. Вставьте путь вручную.');
    }
  };

  const handleScan = async () => {
    if (!targetDir.trim()) {
      setErrorMsg('Укажите путь к локальной папке сервера');
      return;
    }
    setScanning(true);
    setErrorMsg(null);
    setScanResult(null);

    try {
      const res = await api.scanServerDirectory(targetDir.trim());
      if (res.success && res.server) {
        setScanResult(res.server);
        setServerName(res.server.name || 'Импортированный сервер');
      } else {
        setErrorMsg(res.message || 'В указанной папке не обнаружен сервер Minecraft');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Ошибка связи со сканером директорий');
    } finally {
      setScanning(false);
    }
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetDir.trim() || !scanResult) return;

    setImporting(true);
    setErrorMsg(null);
    try {
      const res = await api.importServerDirectory(targetDir.trim(), serverName.trim());
      if (res.success && res.server) {
        onImportSuccess(res.server);
        onClose();
      } else {
        setErrorMsg(res.message || 'Ошибка импорта сервера');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Сбой при добавлении сервера');
    } finally {
      setImporting(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div className="bg-[#101217] border border-white/15 rounded-2xl max-w-xl w-full p-6 space-y-5 shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
              <FolderInput className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white tracking-tight">Импорт папки сервера</h3>
              <p className="text-[11px] text-slate-400">Автоматическое распознавание ядра, миров и установленных модов</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Directory Input Form */}
        <div className="space-y-3">
          <label className="block text-xs font-semibold text-slate-300">
            Локальный путь к папке сервера Minecraft
          </label>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                value={targetDir}
                onChange={(e) => {
                  setTargetDir(e.target.value);
                  setErrorMsg(null);
                }}
                placeholder="F:\\MinecraftServers\\Survival1.20 или /home/servers/my-world"
                className="w-full bg-[#15181f] border border-white/10 focus:border-blue-500 rounded-lg pl-3 pr-20 py-2 text-xs font-mono text-white focus:outline-none transition-all placeholder:text-slate-600"
              />
              <button
                type="button"
                onClick={handlePasteClipboard}
                title="Вставить путь из буфера обмена"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 text-[10px] font-medium flex items-center gap-1 transition-colors border border-white/5"
              >
                <Clipboard className="w-3 h-3" />
                <span>Вставить</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleScan}
              disabled={scanning || !targetDir.trim()}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-semibold text-xs transition-all flex items-center gap-1.5 shrink-0"
            >
              {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderSearch className="w-3.5 h-3.5" />}
              <span>{scanning ? 'Анализ...' : 'Сканировать'}</span>
            </button>
          </div>
        </div>

        {/* Error Notice */}
        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span className="leading-relaxed">{errorMsg}</span>
          </div>
        )}

        {/* Scan Results Cards */}
        {scanResult && (
          <div className="space-y-4 pt-1">
            <div className="grid grid-cols-2 gap-3">
              {/* Core / Engine */}
              <div className="p-3 rounded-xl bg-[#15181f] border border-white/10 space-y-1.5">
                <div className="flex items-center justify-between text-slate-400 text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Cpu className="w-3.5 h-3.5 text-blue-400" />
                    Ядро сервера
                  </span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20 uppercase font-bold">
                    {scanResult.software}
                  </span>
                </div>
                <div className="text-xs font-bold text-white truncate">
                  {(scanResult?.software || 'vanilla').toUpperCase()} {scanResult?.version || ''}
                </div>
                <div className="text-[10px] font-mono text-slate-400 truncate" title={scanResult.jarName}>
                  {scanResult.jarName}
                </div>
              </div>

              {/* Mods / Plugins */}
              <div className="p-3 rounded-xl bg-[#15181f] border border-white/10 space-y-1.5">
                <div className="flex items-center justify-between text-slate-400 text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Package className="w-3.5 h-3.5 text-sky-400" />
                    Модификации
                  </span>
                  <span className="font-mono text-[10px] text-slate-300">
                    {scanResult.modsCount + scanResult.pluginsCount} шт.
                  </span>
                </div>
                <div className="text-xs font-bold text-white">
                  {scanResult.modsCount > 0 && `${scanResult.modsCount} модов `}
                  {scanResult.pluginsCount > 0 && `${scanResult.pluginsCount} плагинов`}
                  {scanResult.modsCount === 0 && scanResult.pluginsCount === 0 && 'Чистый сервер (Vanilla)'}
                </div>
                <div className="text-[10px] text-slate-400 truncate">
                  {(scanResult?.plugins || []).slice(0, 2).join(', ') || 'Стандартная директория'}
                </div>
              </div>

              {/* Worlds */}
              <div className="p-3 rounded-xl bg-[#15181f] border border-white/10 space-y-1.5">
                <div className="flex items-center justify-between text-slate-400 text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Globe2 className="w-3.5 h-3.5 text-emerald-400" />
                    Миры и чанки
                  </span>
                  <span className="font-mono text-[10px] text-slate-300">
                    {scanResult.worldsCount} {scanResult.worldsCount === 1 ? 'мир' : 'мира'}
                  </span>
                </div>
                <div className="text-xs font-bold text-white truncate">
                  {scanResult.worlds.join(', ') || 'world'}
                </div>
                <div className="text-[10px] text-emerald-400/90 flex items-center gap-1">
                  <Check className="w-3 h-3" /> Сохранения готовы
                </div>
              </div>

              {/* Players & Security */}
              <div className="p-3 rounded-xl bg-[#15181f] border border-white/10 space-y-1.5">
                <div className="flex items-center justify-between text-slate-400 text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                    Конфигурация
                  </span>
                  <span className="font-mono text-[10px] text-slate-300">
                    Порт: {scanResult.port}
                  </span>
                </div>
                <div className="text-xs font-bold text-white">
                  {scanResult.opsCount} операторов, {scanResult.whitelistCount} в whitelist
                </div>
                <div className="text-[10px] text-slate-400">
                  {scanResult.eulaAccepted ? 'EULA принята' : 'Требуется принятие EULA'}
                </div>
              </div>
            </div>

            {/* Server Name input */}
            <div className="pt-1">
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Отображаемое имя в CraftSphere
              </label>
              <input
                type="text"
                value={serverName}
                onChange={(e) => setServerName(e.target.value)}
                className="w-full bg-[#15181f] border border-white/10 focus:border-blue-500 rounded-lg px-3 py-2 text-xs text-white font-medium focus:outline-none"
                required
              />
            </div>
          </div>
        )}

        {/* Modal Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold transition-colors"
          >
            Отмена
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={!scanResult || importing}
            className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold transition-all shadow-md shadow-blue-500/20 flex items-center gap-1.5"
          >
            {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{importing ? 'Импортирование...' : 'Импортировать сервер'}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
