import React, { useState, useEffect } from 'react';
import {
  Globe,
  Server,
  FolderInput,
  Share2,
  Package,
  ChevronRight,
  Check,
  Sparkles,
} from 'lucide-react';
import { api } from '../services/api';
import type { ServerCoreVersion, ServerSoftwareType } from '@craft-sphere/shared';

interface WelcomeOnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreateFirstServer: (name: string, software: ServerSoftwareType, version: string) => Promise<void>;
  onOpenImport: () => void;
}

const TEXTS = {
  ru: {
    welcome: 'Добро пожаловать в CraftSphere',
    subtitle: 'Управляйте серверами Minecraft, модами и игрой с друзьями без лишней настройки.',
    chooseLang: 'Выберите язык интерфейса',
    next: 'Далее',
    skip: 'Пропустить',
    guideTitle: 'Как это работает',
    guideCards: [
      {
        title: 'Любое ядро за минуту',
        desc: 'Paper, Purpur, Folia, Fabric, Forge, NeoForge или Vanilla — с выбором любой доступной версии.',
        icon: Server,
      },
      {
        title: 'Игра с друзьями',
        desc: 'Реальные подключения через Playit.gg, ZeroTier L2, UPnP или локальную сеть + ссылки-приглашения.',
        icon: Share2,
      },
      {
        title: 'Моды и плагины',
        desc: 'Единый каталог Modrinth, Hangar, SpigotMC, GitHub и CurseForge с установкой в один клик.',
        icon: Package,
      },
    ],
    setupTitle: 'Первый сервер',
    setupSubtitle: 'Создайте новый сервер или выберите уже готовую папку на диске.',
    serverNameLabel: 'Название сервера',
    coreLabel: 'Ядро',
    versionLabel: 'Версия',
    createBtn: 'Создать сервер',
    importBtn: 'Выбрать готовую папку с сервером',
    creating: 'Создание...',
  },
  en: {
    welcome: 'Welcome to CraftSphere',
    subtitle: 'Manage Minecraft servers, mods, and friend multiplayer in one clean workspace.',
    chooseLang: 'Choose interface language',
    next: 'Continue',
    skip: 'Skip',
    guideTitle: 'Quick Overview',
    guideCards: [
      {
        title: 'Any Core in Seconds',
        desc: 'Paper, Purpur, Folia, Fabric, Forge, NeoForge, or Vanilla with full version selection.',
        icon: Server,
      },
      {
        title: 'Play with Friends',
        desc: 'Real connections via Playit.gg, ZeroTier L2, UPnP, or LAN with deep-link invites.',
        icon: Share2,
      },
      {
        title: 'Mods & Plugins',
        desc: 'Unified catalog across Modrinth, Hangar, SpigotMC, GitHub, and CurseForge.',
        icon: Package,
      },
    ],
    setupTitle: 'First Server',
    setupSubtitle: 'Create a new server or import an existing server folder.',
    serverNameLabel: 'Server Name',
    coreLabel: 'Core',
    versionLabel: 'Version',
    createBtn: 'Create Server',
    importBtn: 'Select existing server folder',
    creating: 'Creating...',
  },
};

export const WelcomeOnboardingModal: React.FC<WelcomeOnboardingModalProps> = ({
  isOpen,
  onClose,
  onCreateFirstServer,
  onOpenImport,
}) => {
  const [step, setStep] = useState<'lang' | 'guide' | 'server'>('lang');
  const [lang, setLang] = useState<'ru' | 'en'>(() => {
    const saved = localStorage.getItem('craftsphere_lang');
    return saved === 'en' ? 'en' : 'ru';
  });
  const [serverName, setServerName] = useState('Мой первый сервер');
  const [software, setSoftware] = useState<ServerSoftwareType>('paper');
  const [version, setVersion] = useState('1.21.4');
  const [versions, setVersions] = useState<ServerCoreVersion[]>([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!isOpen || step !== 'server') return;
    let active = true;
    api.getAvailableCores(software).then((list) => {
      if (!active) return;
      setVersions(list);
      if (list.length > 0 && !list.some((v) => v.gameVersion === version)) {
        setVersion(list[0].gameVersion);
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, step, software]);

  if (!isOpen) return null;

  const t = TEXTS[lang];

  const finishOnboarding = () => {
    localStorage.setItem('craftsphere_onboarding_done', '1');
    localStorage.setItem('craftsphere_lang', lang);
    api.saveAppSettings({ onboardingCompleted: true, language: lang }).catch(() => {});
    onClose();
  };

  const handleSelectLang = (nextLang: 'ru' | 'en') => {
    setLang(nextLang);
    localStorage.setItem('craftsphere_lang', nextLang);
    if (nextLang === 'en' && serverName === 'Мой первый сервер') {
      setServerName('My First Server');
    } else if (nextLang === 'ru' && serverName === 'My First Server') {
      setServerName('Мой первый сервер');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverName.trim()) return;
    setCreating(true);
    try {
      await onCreateFirstServer(serverName.trim(), software, version);
      finishOnboarding();
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[10050] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-medium)',
          color: 'var(--text-primary)',
        }}
        className="w-full max-w-xl rounded-xl border shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Top bar */}
        <div
          style={{ borderColor: 'var(--border-subtle)' }}
          className="px-6 py-4 border-b flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5">
            <div
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              className="w-8 h-8 rounded-lg flex items-center justify-center"
            >
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-tight">{t.welcome}</h2>
              <p className="text-xs text-[var(--text-muted)]">{t.subtitle}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={finishOnboarding}
            className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] px-2.5 py-1 rounded-md hover:bg-[var(--bg-subtle)] transition-colors shrink-0"
          >
            {t.skip}
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {step === 'lang' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                <Globe style={{ color: 'var(--accent)' }} className="w-4 h-4" />
                <span>{t.chooseLang}</span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {[
                  { id: 'ru' as const, label: 'Русский', sub: 'Russian (RU)' },
                  { id: 'en' as const, label: 'English', sub: 'English (EN)' },
                ].map((opt) => {
                  const active = lang === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectLang(opt.id)}
                      style={{
                        backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-panel)',
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      }}
                      className="p-4 rounded-lg border text-left flex items-center justify-between transition-colors"
                    >
                      <div>
                        <div className="text-sm font-bold">{opt.label}</div>
                        <div className="text-xs text-[var(--text-muted)]">{opt.sub}</div>
                      </div>
                      {active && <Check style={{ color: 'var(--accent)' }} className="w-4 h-4" />}
                    </button>
                  );
                })}
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setStep('guide')}
                  style={{ backgroundColor: 'var(--accent)' }}
                  className="px-4 py-2 rounded-md text-white text-xs font-semibold flex items-center gap-1.5 hover:opacity-90"
                >
                  <span>{t.next}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {step === 'guide' && (
            <div className="space-y-4">
              <h3 className="text-sm font-bold">{t.guideTitle}</h3>
              <div className="grid grid-cols-1 gap-2.5">
                {t.guideCards.map((card) => {
                  const Icon = card.icon;
                  return (
                    <div
                      key={card.title}
                      style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                      className="p-3.5 rounded-lg border flex items-start gap-3"
                    >
                      <div
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                        className="w-8 h-8 rounded-md flex items-center justify-center shrink-0"
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-bold">{card.title}</div>
                        <p className="text-xs text-[var(--text-muted)] mt-0.5">{card.desc}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setStep('server')}
                  style={{ backgroundColor: 'var(--accent)' }}
                  className="px-4 py-2 rounded-md text-white text-xs font-semibold flex items-center gap-1.5 hover:opacity-90"
                >
                  <span>{t.next}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {step === 'server' && (
            <form onSubmit={handleCreate} className="space-y-4 text-xs">
              <div>
                <h3 className="text-sm font-bold">{t.setupTitle}</h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">{t.setupSubtitle}</p>
              </div>

              <button
                type="button"
                onClick={() => {
                  finishOnboarding();
                  onOpenImport();
                }}
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-medium)' }}
                className="w-full p-3 rounded-lg border border-dashed hover:border-[var(--accent)] flex items-center justify-between gap-2 transition-colors"
              >
                <div className="flex items-center gap-2 font-semibold">
                  <FolderInput style={{ color: 'var(--accent)' }} className="w-4 h-4" />
                  <span>{t.importBtn}</span>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
              </button>

              <div className="space-y-3">
                <div>
                  <label className="block text-[var(--text-secondary)] font-semibold mb-1">{t.serverNameLabel}</label>
                  <input
                    type="text"
                    value={serverName}
                    onChange={(e) => setServerName(e.target.value)}
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-medium)',
                      color: 'var(--text-primary)',
                    }}
                    className="w-full border rounded-md px-3 py-2 text-xs focus:outline-none focus:border-[var(--accent)]"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[var(--text-secondary)] font-semibold mb-1">{t.coreLabel}</label>
                    <select
                      value={software}
                      onChange={(e) => setSoftware(e.target.value as ServerSoftwareType)}
                      style={{
                        backgroundColor: 'var(--bg-input)',
                        borderColor: 'var(--border-medium)',
                        color: 'var(--text-primary)',
                      }}
                      className="w-full border rounded-md px-3 py-2 text-xs focus:outline-none"
                    >
                      <option value="paper">PaperMC</option>
                      <option value="purpur">Purpur</option>
                      <option value="folia">Folia</option>
                      <option value="fabric">Fabric</option>
                      <option value="forge">Forge</option>
                      <option value="neoforge">NeoForge</option>
                      <option value="vanilla">Vanilla</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[var(--text-secondary)] font-semibold mb-1">{t.versionLabel}</label>
                    <select
                      value={version}
                      onChange={(e) => setVersion(e.target.value)}
                      style={{
                        backgroundColor: 'var(--bg-input)',
                        borderColor: 'var(--border-medium)',
                        color: 'var(--text-primary)',
                      }}
                      className="w-full border rounded-md px-3 py-2 text-xs font-mono focus:outline-none"
                    >
                      {(versions.length > 0
                        ? versions
                        : [{ id: version, name: version, software, gameVersion: version }]
                      ).map((v) => (
                        <option key={v.id} value={v.gameVersion}>
                          {v.gameVersion}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="submit"
                  disabled={creating}
                  style={{ backgroundColor: 'var(--accent)' }}
                  className="px-4 py-2 rounded-md text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
                >
                  {creating ? t.creating : t.createBtn}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
