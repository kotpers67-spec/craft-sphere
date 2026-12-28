import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import {
  FolderInput,
  FolderSearch,
  Cpu,
  Package,
  Globe2,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  X,
  Clipboard,
  FolderOpen,
  Users,
  Loader2,
  FileCode2,
} from 'lucide-react';
import { api } from '../services/api';
import type { ServerProfile, ScannedServerInfo } from '@craft-sphere/shared';

interface ImportServerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportSuccess: (server: ServerProfile) => void;
}

type TabType = 'overview' | 'plugins' | 'mods' | 'players';

export const ImportServerModal: React.FC<ImportServerModalProps> = ({
  isOpen,
  onClose,
  onImportSuccess,
}) => {
  const [folderPath, setFolderPath] = useState('');
  const [serverName, setServerName] = useState('');
  const [serverDescription, setServerDescription] = useState('');
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [scanResult, setScanResult] = useState<ScannedServerInfo | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabType>('overview');

  if (!isOpen) return null;

  // 1. Выбор папки через нативный Electron диалог
  const handleSelectFolder = async () => {
    try {
      const electronAPI = (window as any).electronAPI || (window as any).craftSphere;
      if (electronAPI && typeof electronAPI.selectFolder === 'function') {
        const selected = await electronAPI.selectFolder('Выберите директорию сервера Minecraft');
        if (selected) {
          setFolderPath(selected);
          setErrorMsg(null);
          performScan(selected);
        }
      } else if (electronAPI && typeof electronAPI.pickFolder === 'function') {
        const selected = await electronAPI.pickFolder('Выберите директорию сервера Minecraft');
        if (selected) {
          setFolderPath(selected);
          setErrorMsg(null);
          performScan(selected);
        }
      } else {
        setErrorMsg('Нативный диалог Electron недоступен. Введите путь вручную.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Не удалось открыть диалог выбора папки.');
    }
  };

  // 2. Вставка из буфера обмена
  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        const cleanPath = text.trim().replace(/^["']|["']$/g, '');
        setFolderPath(cleanPath);
        setErrorMsg(null);
      }
    } catch {
      setErrorMsg('Не удалось прочитать буфер обмена. Вставьте путь вручную.');
    }
  };

  // 3. Вызов POST /api/servers/scan
  const performScan = async (pathTarget: string) => {
    if (!pathTarget.trim()) {
      setErrorMsg('Укажите путь к локальной папке сервера');
      return;
    }
    setScanning(true);
    setErrorMsg(null);
    setScanResult(null);

    try {
      const res = await api.scanServerFolder(pathTarget.trim());
      if (res.success && res.server) {
        setScanResult(res.server);
        setServerName(res.server.name || 'Импортированный сервер');
      } else {
        setErrorMsg(res.message || 'В указанной папке не найден рабочий сервер Minecraft.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Сбой при отправке запроса сканирования директории.');
    } finally {
      setScanning(false);
    }
  };

  const handleManualScan = () => {
    performScan(folderPath);
  };

  // 4. Импорт и активация сервера
  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderPath.trim() || !scanResult) return;

    setImporting(true);
    setErrorMsg(null);
    try {
      const res = await api.importServerFolder(folderPath.trim(), serverName.trim(), serverDescription.trim() || undefined);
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

  const isReady = scanResult ? scanResult.eulaAccepted && Boolean(scanResult.jarName) : false;

  return createPortal(
    <div className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.16 }}
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-medium)',
          color: 'var(--text-primary)',
        }}
        className="border rounded-2xl max-w-2xl w-full p-6 space-y-5 shadow-2xl relative my-auto"
      >
        {/* Header */}
        <div style={{ borderColor: 'var(--border-subtle)' }} className="flex items-center justify-between pb-3 border-b">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/10 border border-blue-500/25 flex items-center justify-center text-blue-500 shrink-0">
              <FolderInput className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[var(--text-primary)] tracking-tight">
                Импорт готового сервера Minecraft
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Автоматическое сканирование ядра, миров, модов, плагинов и параметров
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Folder Path Input & Native File Picker */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-[var(--text-secondary)]">
            Расположение сервера на диске
          </label>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <input
                type="text"
                value={folderPath}
                onChange={(e) => {
                  setFolderPath(e.target.value);
                  setErrorMsg(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleManualScan();
                  }
                }}
                placeholder="G:\MinecraftServers\Survival1.20 или D:\servers\paper"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-medium)',
                  color: 'var(--text-primary)',
                }}
                className="w-full border focus:border-blue-500 rounded-xl pl-3 pr-24 py-2.5 text-xs font-mono focus:outline-none transition-all placeholder:text-[var(--text-muted)] truncate"
                title={folderPath}
              />
              <button
                type="button"
                onClick={handlePasteClipboard}
                title="Вставить путь из буфера обмена"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 rounded-md hover:bg-[var(--bg-subtle-hover)] text-[11px] font-medium flex items-center gap-1 transition-colors border"
              >
                <Clipboard className="w-3 h-3" />
                <span>Вставить</span>
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSelectFolder}
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-medium)',
                  color: 'var(--text-primary)',
                }}
                className="px-3.5 py-2.5 rounded-xl hover:bg-[var(--bg-subtle-hover)] border text-xs font-semibold flex items-center gap-1.5 transition-colors"
                title="Выбрать папку через проводник"
              >
                <FolderOpen className="w-4 h-4 text-blue-500" />
                <span>Обзор...</span>
              </button>

              <button
                type="button"
                onClick={handleManualScan}
                disabled={scanning || !folderPath.trim()}
                className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-semibold text-xs transition-all flex items-center gap-1.5 shadow-md shadow-blue-500/20"
              >
                {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderSearch className="w-3.5 h-3.5" />}
                <span>{scanning ? 'Анализ...' : 'Сканировать'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Error Notice */}
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span className="leading-relaxed">{errorMsg}</span>
          </div>
        )}

        {/* Scan Results Card */}
        {scanResult && (
          <div className="space-y-4 pt-1">
            {/* Readiness Banner */}
            <div
              className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                isReady
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {isReady ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
                )}
                <div>
                  <div className="text-xs font-bold">
                    {isReady ? 'Готов к запуску' : 'Требуется первоначальная настройка'}
                  </div>
                  <div className="text-[11px] opacity-80">
                    {isReady
                      ? 'Ядро обнаружено, EULA принята, мир готов к подключению'
                      : !scanResult.eulaAccepted
                      ? 'Необходимо подтвердить лицензионное соглашение eula=true в eula.txt'
                      : 'Сервер требует дополнительной проверки файлов конфигурации'}
                  </div>
                </div>
              </div>
              <span
                className={`text-[10px] uppercase font-bold tracking-wider px-2 py-1 rounded-md border ${
                  isReady
                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                    : 'bg-amber-500/20 border-amber-500/40 text-amber-200'
                }`}
              >
                {isReady ? 'Verified' : 'Action Required'}
              </span>
            </div>

            {/* Core Info & Settings Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Core / Soft */}
              <div
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                className="p-3.5 rounded-xl border space-y-1.5"
              >
                <div className="flex items-center justify-between text-[var(--text-muted)] text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Cpu className="w-3.5 h-3.5 text-blue-500" />
                    Обнаруженное ядро
                  </span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-500 border border-blue-500/30 uppercase font-bold">
                    {scanResult.software}
                  </span>
                </div>
                <div className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <span className="uppercase text-blue-500">{scanResult.software}</span>
                  <span>v{scanResult.version}</span>
                </div>
                <div
                  className="text-[11px] font-mono text-[var(--text-muted)] truncate"
                  title={scanResult.jarName}
                >
                  Файл: {scanResult.jarName || 'server.jar'}
                </div>
              </div>

              {/* Server Properties Badges */}
              <div
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                className="p-3.5 rounded-xl border space-y-1.5"
              >
                <div className="flex items-center justify-between text-[var(--text-muted)] text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium">
                    <ShieldCheck className="w-3.5 h-3.5 text-sky-500" />
                    Параметры сети
                  </span>
                  <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                    Порт: {scanResult.port}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                    className="text-[10px] px-2 py-0.5 rounded border text-[var(--text-secondary)] font-medium"
                  >
                    Онлайн-режим: {(scanResult as any).onlineMode ? 'Лицензия' : 'Все лаунчеры'}
                  </span>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded border font-medium ${
                      scanResult.eulaAccepted
                        ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-500'
                        : 'bg-amber-500/10 border-amber-500/25 text-amber-500'
                    }`}
                  >
                    EULA: {scanResult.eulaAccepted ? 'Принята' : 'Не принята'}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/25 text-blue-500 font-medium">
                    Миры: {scanResult.worldsCount}
                  </span>
                </div>
                <div
                  className="text-[10px] text-[var(--text-muted)] truncate pt-0.5"
                  title={scanResult.motd}
                >
                  MOTD: {scanResult.motd || 'A Minecraft Server'}
                </div>
              </div>
            </div>

            {/* Navigation Tabs for Details */}
            <div className="border-b border-white/10 flex items-center gap-1 pt-1">
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-t-lg transition-colors border-b-2 flex items-center gap-1.5 ${
                  activeTab === 'overview'
                    ? 'border-blue-500 text-blue-500 bg-[var(--bg-subtle)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Globe2 className="w-3.5 h-3.5" />
                <span>Миры ({scanResult.worldsCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('plugins')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-t-lg transition-colors border-b-2 flex items-center gap-1.5 ${
                  activeTab === 'plugins'
                    ? 'border-blue-500 text-blue-500 bg-[var(--bg-subtle)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>Плагины ({scanResult.pluginsCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('mods')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-t-lg transition-colors border-b-2 flex items-center gap-1.5 ${
                  activeTab === 'mods'
                    ? 'border-blue-500 text-blue-500 bg-[var(--bg-subtle)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                <span>Моды ({scanResult.modsCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('players')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-t-lg transition-colors border-b-2 flex items-center gap-1.5 ${
                  activeTab === 'players'
                    ? 'border-blue-500 text-blue-500 bg-[var(--bg-subtle)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Игроки ({scanResult.opsCount + scanResult.whitelistCount})</span>
              </button>
            </div>

            {/* Tab Panels */}
            <div
              style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              className="border rounded-xl p-3 min-h-[110px] max-h-[180px] overflow-y-auto"
            >
              {activeTab === 'overview' && (
                <div className="space-y-1.5 text-xs">
                  <div className="text-[var(--text-muted)] text-[11px] font-medium">Обнаруженные миры:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {scanResult.worlds && scanResult.worlds.length > 0 ? (
                      scanResult.worlds.map((w, idx) => (
                        <span
                          key={idx}
                          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                          className="px-2.5 py-1 rounded-md border text-[var(--text-primary)] text-xs flex items-center gap-1.5 font-mono"
                        >
                          <Globe2 className="w-3 h-3 text-emerald-500" />
                          {w}
                        </span>
                      ))
                    ) : (
                      <span className="text-[var(--text-muted)] text-xs italic">Стандартный мир (world)</span>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'plugins' && (
                <div className="space-y-1.5">
                  {scanResult.plugins && scanResult.plugins.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {scanResult.plugins.map((plugin, idx) => (
                        <div
                          key={idx}
                          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                          className="p-1.5 px-2.5 rounded-lg border text-xs font-mono text-[var(--text-secondary)] truncate flex items-center gap-2"
                          title={plugin}
                        >
                          <FileCode2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                          <span className="truncate">{plugin}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[var(--text-muted)] text-xs italic py-4 text-center">
                      В папке plugins плагины не обнаружены
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'mods' && (
                <div className="space-y-1.5">
                  {scanResult.mods && scanResult.mods.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {scanResult.mods.map((mod, idx) => (
                        <div
                          key={idx}
                          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                          className="p-1.5 px-2.5 rounded-lg border text-xs font-mono text-[var(--text-secondary)] truncate flex items-center gap-2"
                          title={mod}
                        >
                          <Package className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                          <span className="truncate">{mod}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[var(--text-muted)] text-xs italic py-4 text-center">
                      В папке mods файлы модов не обнаружены
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'players' && (
                <div className="space-y-2 text-xs">
                  <div className="flex items-center gap-4">
                    <div>
                      <span className="text-[var(--text-muted)]">Операторы (ops.json): </span>
                      <span className="text-[var(--text-primary)] font-bold">{scanResult.opsCount}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)]">Белый список (whitelist.json): </span>
                      <span className="text-[var(--text-primary)] font-bold">{scanResult.whitelistCount}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Profile Name & Description Inputs */}
            <div className="pt-1 space-y-2.5">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Название профиля сервера в CraftSphere
                </label>
                <input
                  type="text"
                  value={serverName}
                  onChange={(e) => setServerName(e.target.value)}
                  placeholder="Мой Survival сервер"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-medium)',
                    color: 'var(--text-primary)',
                  }}
                  className="w-full border focus:border-blue-500 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none transition-all"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  Описание сервера (необязательно)
                </label>
                <input
                  type="text"
                  value={serverDescription}
                  onChange={(e) => setServerDescription(e.target.value)}
                  placeholder="Например: Ванильное выживание с друзьями, Paper 1.20.4"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-medium)',
                    color: 'var(--text-primary)',
                  }}
                  className="w-full border focus:border-blue-500 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none transition-all"
                />
              </div>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div style={{ borderColor: 'var(--border-subtle)' }} className="flex items-center justify-end gap-3 pt-3 border-t">
          <button
            type="button"
            onClick={onClose}
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            className="px-4 py-2.5 rounded-xl hover:bg-[var(--bg-subtle-hover)] text-xs font-semibold transition-colors"
          >
            Отмена
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={!scanResult || importing}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold transition-all shadow-md shadow-blue-500/20 flex items-center gap-2"
          >
            {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{importing ? 'Импортирование...' : 'Импортировать и сделать активным'}</span>
          </button>
        </div>
      </motion.div>
    </div>,
    document.body
  );
};
