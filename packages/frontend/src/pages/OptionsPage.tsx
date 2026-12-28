import React, { useEffect, useState } from 'react';
import {
  Settings,
  Save,
  Check,
  Shield,
  Swords,
  Users,
  Compass,
  Cpu,
  Sparkles,
  Palette,
  Terminal,
  Plane,
  Skull,
  Heart,
  ShieldAlert,
  Gamepad2,
  Eye,
  LayoutGrid,
} from 'lucide-react';
import { api } from '../services/api';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/Toast';
import type { ServerProperties } from '@craft-sphere/shared';

interface SwitchToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  description: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  accentColor?: 'blue' | 'sky' | 'emerald' | 'amber' | 'rose';
}

const SwitchToggle: React.FC<SwitchToggleProps> = ({
  checked,
  onChange,
  title,
  description,
  icon,
  disabled,
  accentColor = 'blue',
}) => {
  const activeBg =
    accentColor === 'emerald'
      ? 'bg-[#10b981]'
      : accentColor === 'amber'
      ? 'bg-[#f59e0b]'
      : accentColor === 'rose'
      ? 'bg-[#ef4444]'
      : 'bg-[#3b82f6]';

  return (
    <div
      onClick={() => !disabled && onChange(!checked)}
      className={`swiss-card p-4 flex items-center justify-between gap-4 cursor-pointer select-none min-w-0 ${
        disabled ? 'opacity-50 cursor-not-allowed' : ''
      }`}
    >
      <div className="space-y-1 min-w-0">
        <span className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
          {icon}
          <span className="truncate">{title}</span>
        </span>
        <p className="text-[11px] text-[var(--text-muted)] leading-snug">{description}</p>
      </div>

      <div
        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
          checked ? activeBg : 'bg-zinc-600'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </div>
    </div>
  );
};

export const OptionsPage: React.FC = () => {
  const toast = useToast();
  const { theme, setTheme, themes, layout, setLayout, layouts } = useTheme();
  const [props, setProps] = useState<ServerProperties>({});
  const [autoStart, setAutoStart] = useState<boolean>(() => {
    return localStorage.getItem('craftsphere_autostart') === 'true';
  });
  const [saving, setSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  useEffect(() => {
    api.getProperties().then((data) => setProps(data)).catch(() => {});
  }, []);

  const handleChange = (key: keyof ServerProperties, value: any) => {
    setProps((prev) => ({ ...prev, [key]: value }));
  };

  const toggleAutoStart = async (enabled: boolean) => {
    setAutoStart(enabled);
    localStorage.setItem('craftsphere_autostart', enabled ? 'true' : 'false');
    const currentId = localStorage.getItem('craftsphere_current_server_id') || '';
    const res = await api.saveAutostartConfig(enabled, currentId ? [currentId] : []);
    if (!res.success) {
      toast.warning('Автозапуск', res.message || 'Не удалось обновить задачу автозапуска');
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.saveProperties(props);
      localStorage.setItem('craftsphere_autostart', autoStart ? 'true' : 'false');
      const currentId = localStorage.getItem('craftsphere_current_server_id') || '';
      await api.saveAutostartConfig(autoStart, currentId ? [currentId] : []);
      setSavedSuccess(true);
      toast.success('Настройки сохранены', 'Параметры server.properties и автозапуска обновлены');
      setTimeout(() => setSavedSuccess(false), 2500);
    } catch (err: any) {
      toast.error('Ошибка сохранения', err?.message || 'Не удалось сохранить server.properties');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl pb-10">
      {/* Header & Save Action */}
      <div
        style={{ borderColor: 'var(--border-subtle)' }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b"
      >
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-[var(--text-primary)] tracking-tight flex items-center gap-2">
            <Settings className="w-5 h-5 text-[#3b82f6] shrink-0" />
            <span className="truncate">Настройки сервера и интерфейса</span>
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Переключение макета рабочего пространства, тем оформления и параметров server.properties
          </p>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="px-4 py-2 rounded-md bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-2 shrink-0 self-start sm:self-auto"
        >
          {savedSuccess ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          <span>{savedSuccess ? 'Сохранено!' : saving ? 'Сохранение...' : 'Сохранить изменения'}</span>
        </button>
      </div>

      {/* Layout Switcher (Swiss Clean UI Concept 1 / 2 / 3) */}
      <div className="swiss-card p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <LayoutGrid className="w-4 h-4 text-[#3b82f6]" />
            <span>Архитектура макета (Layout Switcher)</span>
          </h3>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            По умолчанию используется Swiss Modular Bento (панель 205px + Ctrl+K бар)
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {layouts.map((l) => {
            const isSelected = l.id === layout;
            return (
              <button
                key={l.id}
                type="button"
                onClick={() => setLayout(l.id)}
                style={{
                  backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-panel)',
                  borderColor: isSelected ? '#3b82f6' : 'var(--border-subtle)',
                }}
                className="p-4 rounded-lg border text-left transition-colors flex flex-col justify-between gap-3 min-w-0"
              >
                {/* Mini Swiss Wireframe */}
                <div
                  style={{
                    backgroundColor: 'var(--bg-app)',
                    borderColor: 'var(--border-subtle)',
                  }}
                  className="w-full h-16 rounded border p-1.5 flex gap-1.5 overflow-hidden"
                >
                  {l.id === 'bento' && (
                    <>
                      <div className="w-3 h-full rounded-sm bg-[#3b82f6]/30 shrink-0" />
                      <div className="flex-1 flex flex-col gap-1">
                        <div className="h-2.5 w-full rounded-sm bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-center justify-center">
                          <div className="w-6 h-1 rounded-full bg-[#3b82f6]/60" />
                        </div>
                        <div className="flex-1 grid grid-cols-3 gap-1">
                          <div className="col-span-2 rounded-sm bg-[var(--bg-card)] border border-[var(--border-subtle)]" />
                          <div className="rounded-sm bg-[var(--bg-card)] border border-[var(--border-subtle)]" />
                        </div>
                      </div>
                    </>
                  )}
                  {l.id === 'asymmetric' && (
                    <>
                      <div className="w-1/4 h-full rounded-sm bg-[var(--bg-card)] border border-[var(--border-subtle)] p-1 flex flex-col gap-1">
                        <div className="h-1.5 w-full rounded-sm bg-[#3b82f6]/50" />
                        <div className="h-1 w-3/4 rounded-sm bg-[var(--border-medium)]" />
                        <div className="h-1 w-2/3 rounded-sm bg-[var(--border-medium)]" />
                      </div>
                      <div className="flex-1 flex flex-col gap-1">
                        <div className="h-2.5 w-full rounded-sm bg-[var(--bg-card)] border border-[var(--border-subtle)]" />
                        <div className="flex-1 rounded-sm bg-[var(--bg-card)] border border-[var(--border-subtle)]" />
                      </div>
                    </>
                  )}
                  {l.id === 'split' && (
                    <div className="flex-1 flex flex-col gap-1">
                      <div className="h-2 w-full rounded-sm bg-[var(--bg-card)] border border-[var(--border-subtle)]" />
                      <div className="h-2 w-full rounded-sm bg-[#3b82f6]/20 border border-[#3b82f6]/30" />
                      <div className="flex-1 rounded-sm bg-[var(--bg-card)] border border-[var(--border-subtle)]" />
                    </div>
                  )}
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                      {l.name}
                    </span>
                    {isSelected && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#3b82f6] bg-[#3b82f6]/15 px-1.5 py-0.5 rounded shrink-0">
                        <Check className="w-3 h-3" />
                        Активен
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                    {l.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Auto-start Hero Banner */}
      <div className="swiss-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <span className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#3b82f6] shrink-0" />
            <span>Автозапуск сервера при старте программы</span>
          </span>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-xl">
            Когда опция включена, сервер Minecraft и туннель для друзей автоматически поднимутся при открытии CraftSphere.
          </p>
        </div>

        <div
          onClick={() => toggleAutoStart(!autoStart)}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
            autoStart ? 'bg-[#3b82f6]' : 'bg-zinc-600'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
              autoStart ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </div>
      </div>

      {/* Theme / Visual Styles Section */}
      <div className="swiss-card p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Palette className="w-4 h-4 text-[#3b82f6]" />
            <span>Темы оформления</span>
          </h3>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Выберите цветовую палитру: Obsidian (Dark), Snow (Light), Classic Slate или OLED Black
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {themes.map((t) => {
            const isSelected = t.id === theme;

            return (
              <div
                key={t.id}
                onClick={() => setTheme(t.id)}
                style={{
                  backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-panel)',
                  borderColor: isSelected ? '#3b82f6' : 'var(--border-subtle)',
                }}
                className="p-4 rounded-lg border transition-colors cursor-pointer flex flex-col justify-between gap-3 min-w-0"
              >
                <div
                  className="w-full h-14 rounded p-2 flex gap-1.5 border border-black/10 overflow-hidden"
                  style={{ backgroundColor: t.bgHex }}
                >
                  <div
                    className="w-4 h-full rounded-sm flex flex-col gap-1 p-1"
                    style={{ backgroundColor: t.cardHex }}
                  >
                    <div className="w-full h-1.5 rounded-sm" style={{ backgroundColor: 'var(--accent)' }} />
                    <div className="w-full h-1 rounded-sm opacity-30" style={{ backgroundColor: t.textHex }} />
                  </div>
                  <div className="flex-1 flex flex-col gap-1">
                    <div
                      className="w-full h-3 rounded-sm flex items-center justify-between px-1.5"
                      style={{ backgroundColor: t.cardHex }}
                    >
                      <div className="w-8 h-1 rounded-full opacity-35" style={{ backgroundColor: t.textHex }} />
                      <div className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--accent)' }} />
                    </div>
                    <div className="flex-1 grid grid-cols-2 gap-1">
                      <div className="h-full rounded-sm" style={{ backgroundColor: t.cardHex }} />
                      <div className="h-full rounded-sm" style={{ backgroundColor: t.cardHex }} />
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                      {t.name}
                    </span>
                    {isSelected ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#3b82f6] bg-[#3b82f6]/15 px-2 py-0.5 rounded shrink-0">
                        <Check className="w-3 h-3" />
                        <span>Активна</span>
                      </span>
                    ) : (
                      <span className="text-[10px] text-[var(--text-muted)] font-mono shrink-0">
                        {t.category}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] mt-1 leading-snug">
                    {t.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Settings Form Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="swiss-card p-4 flex items-center justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#3b82f6] shrink-0" />
              <span className="truncate">Порт сервера</span>
            </span>
            <p className="text-[11px] text-[var(--text-muted)]">Стандартный порт Minecraft: 25565</p>
          </div>
          <input
            type="number"
            value={props['server-port'] || 25565}
            onChange={(e) => handleChange('server-port', parseInt(e.target.value) || 25565)}
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="w-24 border rounded-md px-3 py-1.5 text-center font-mono text-sm tabular-nums focus:outline-none focus:border-[#3b82f6] shrink-0"
          />
        </div>

        <div className="swiss-card p-4 flex items-center justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Users className="w-4 h-4 text-[#3b82f6] shrink-0" />
              <span className="truncate">Количество слотов</span>
            </span>
            <p className="text-[11px] text-[var(--text-muted)]">Максимальное число игроков</p>
          </div>
          <input
            type="number"
            min={1}
            max={100}
            value={props['max-players'] || 20}
            onChange={(e) => handleChange('max-players', parseInt(e.target.value) || 20)}
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="w-20 border rounded-md px-3 py-1.5 text-center font-mono text-sm tabular-nums focus:outline-none focus:border-[#3b82f6] shrink-0"
          />
        </div>

        <div className="swiss-card p-4 flex items-center justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Compass className="w-4 h-4 text-[#f59e0b] shrink-0" />
              <span className="truncate">Режим игры по умолчанию</span>
            </span>
            <p className="text-[11px] text-[var(--text-muted)]">Выживание, творчество, приключение</p>
          </div>
          <select
            value={props.gamemode || 'survival'}
            onChange={(e) => handleChange('gamemode', e.target.value)}
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="border rounded-md px-3 py-1.5 text-xs focus:outline-none focus:border-[#3b82f6] shrink-0"
          >
            <option value="survival">Выживание (Survival)</option>
            <option value="creative">Творчество (Creative)</option>
            <option value="adventure">Приключение (Adventure)</option>
            <option value="spectator">Наблюдатель (Spectator)</option>
          </select>
        </div>

        <div className="swiss-card p-4 flex items-center justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Swords className="w-4 h-4 text-[#ef4444] shrink-0" />
              <span className="truncate">Сложность</span>
            </span>
            <p className="text-[11px] text-[var(--text-muted)]">Влияет на урон и спавн врагов</p>
          </div>
          <select
            value={props.difficulty || 'normal'}
            onChange={(e) => handleChange('difficulty', e.target.value)}
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="border rounded-md px-3 py-1.5 text-xs focus:outline-none focus:border-[#3b82f6] shrink-0"
          >
            <option value="peaceful">Мирная (Peaceful)</option>
            <option value="easy">Лёгкая (Easy)</option>
            <option value="normal">Нормальная (Normal)</option>
            <option value="hard">Сложная (Hard)</option>
          </select>
        </div>
      </div>

      {/* Modern Switch Toggles Section */}
      <div className="space-y-3 pt-2">
        <h3 className="text-[11px] font-mono font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-2">
          <Settings className="w-3.5 h-3.5 text-[#3b82f6]" />
          <span>Параметры игрового процесса и безопасности</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <SwitchToggle
            checked={!props['online-mode']}
            onChange={(checked) => handleChange('online-mode', !checked)}
            title="Пиратка (Все лаунчеры)"
            description="Вход без лицензии Mojang (online-mode=false) для TLauncher и друзей"
            icon={<Shield className="w-4 h-4 text-[#3b82f6] shrink-0" />}
            accentColor="blue"
          />
          <SwitchToggle
            checked={!!props.pvp}
            onChange={(checked) => handleChange('pvp', checked)}
            title="PVP сражения"
            description="Разрешить игрокам наносить урон друг другу"
            icon={<Swords className="w-4 h-4 text-[#ef4444] shrink-0" />}
            accentColor="rose"
          />
          <SwitchToggle
            checked={!!props['white-list']}
            onChange={(checked) => handleChange('white-list', checked)}
            title="Белый список (Whitelist)"
            description="Доступ к серверу только игрокам из белого списка"
            icon={<Users className="w-4 h-4 text-[#f59e0b] shrink-0" />}
            accentColor="amber"
          />
          <SwitchToggle
            checked={!!props['enable-command-block']}
            onChange={(checked) => handleChange('enable-command-block', checked)}
            title="Командные блоки"
            description="Разрешить выполнение команд в командных блоках"
            icon={<Terminal className="w-4 h-4 text-[#10b981] shrink-0" />}
            accentColor="emerald"
          />
          <SwitchToggle
            checked={!!props['allow-flight']}
            onChange={(checked) => handleChange('allow-flight', checked)}
            title="Полёты (Flight)"
            description="Не кикать игроков при использовании полёта и элитр"
            icon={<Plane className="w-4 h-4 text-[#3b82f6] shrink-0" />}
            accentColor="blue"
          />
          <SwitchToggle
            checked={!!props['spawn-monsters']}
            onChange={(checked) => handleChange('spawn-monsters', checked)}
            title="Спавн монстров"
            description="Спавнить враждебных мобов по ночам"
            icon={<Skull className="w-4 h-4 text-[#ef4444] shrink-0" />}
            accentColor="rose"
          />
          <SwitchToggle
            checked={!!props['spawn-animals']}
            onChange={(checked) => handleChange('spawn-animals', checked)}
            title="Спавн животных"
            description="Спавнить дружелюбных мобов"
            icon={<Heart className="w-4 h-4 text-[#10b981] shrink-0" />}
            accentColor="emerald"
          />
          <SwitchToggle
            checked={props['spawn-npcs'] !== false}
            onChange={(checked) => handleChange('spawn-npcs', checked)}
            title="Спавн жителей (NPCs)"
            description="Генерация жителей деревень и торговцев"
            icon={<Users className="w-4 h-4 text-[#3b82f6] shrink-0" />}
            accentColor="blue"
          />
          <SwitchToggle
            checked={props['allow-nether'] !== false}
            onChange={(checked) => handleChange('allow-nether', checked)}
            title="Нижний мир (Nether / Ад)"
            description="Разрешить перемещение через порталы в ад"
            icon={<Compass className="w-4 h-4 text-[#f59e0b] shrink-0" />}
            accentColor="amber"
          />
          <SwitchToggle
            checked={!!props.hardcore}
            onChange={(checked) => handleChange('hardcore', checked)}
            title="Режим хардкора"
            description="Автоматический бан игрока после первой гибели"
            icon={<ShieldAlert className="w-4 h-4 text-[#ef4444] shrink-0" />}
            accentColor="rose"
          />
          <SwitchToggle
            checked={!!props['force-gamemode']}
            onChange={(checked) => handleChange('force-gamemode', checked)}
            title="Принудительный режим"
            description="Сбрасывать режим игрока при повторном входе"
            icon={<Gamepad2 className="w-4 h-4 text-[#3b82f6] shrink-0" />}
            accentColor="blue"
          />
        </div>
      </div>

      {/* MOTD Description */}
      <div className="swiss-card p-4 space-y-2">
        <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
          <Eye className="w-4 h-4 text-[#3b82f6]" />
          <span>Описание сервера в списке (MOTD)</span>
        </span>
        <input
          type="text"
          value={props.motd || 'CraftSphere Minecraft Server'}
          onChange={(e) => handleChange('motd', e.target.value)}
          placeholder="Например: Сервер друзей Minecraft 1.20.4"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-medium)',
            color: 'var(--text-primary)',
          }}
          className="w-full border rounded-md px-3 py-2 text-xs focus:outline-none focus:border-[var(--accent)]"
        />
        <p className="text-[11px] text-[var(--text-muted)]">
          Текст, который видят игроки в меню сетевой игры Minecraft перед входом.
        </p>
      </div>

      {/* Integrations: CurseForge API Key & TLauncher Path */}
      <IntegrationsSettingsCard />
    </div>
  );
};

const IntegrationsSettingsCard: React.FC = () => {
  const toast = useToast();
  const [cfKey, setCfKey] = useState<string>(() => localStorage.getItem('craftsphere_cf_api_key') || '');
  const [hasSavedCfKey, setHasSavedCfKey] = useState<boolean>(false);
  const [tlPath, setTlPath] = useState<string>(() => localStorage.getItem('craftsphere_tlauncher_path') || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.getAppSettings().then((s) => {
      if (s?.hasCurseforgeApiKey) setHasSavedCfKey(true);
      if (typeof s?.tlauncherPath === 'string' && s.tlauncherPath && !tlPath) {
        setTlPath(s.tlauncherPath);
      }
    }).catch(() => {});
  }, []);

  const handleSaveIntegrations = async () => {
    setSaving(true);
    try {
      const payload: Record<string, any> = { tlauncherPath: tlPath.trim() };
      const trimmedCf = cfKey.trim();
      // Do not overwrite an existing backend key with a blank or masked string
      if (trimmedCf && !/^\*+$/.test(trimmedCf) && !trimmedCf.includes('***')) {
        localStorage.setItem('craftsphere_cf_api_key', trimmedCf);
        payload.curseforgeApiKey = trimmedCf;
        setHasSavedCfKey(true);
      }
      localStorage.setItem('craftsphere_tlauncher_path', tlPath.trim());
      const ok = await api.saveAppSettings(payload);
      if (ok) {
        toast.success('Интеграции сохранены', 'Настройки CurseForge и TLauncher обновлены');
      } else {
        toast.error('Ошибка сохранения', 'Не удалось сохранить настройки на бэкенде');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleBrowseTLauncher = async () => {
    const electronApi = window.craftSphere || window.electronAPI;
    if (electronApi?.selectTLauncherExecutable) {
      const picked = await electronApi.selectTLauncherExecutable('Выберите TLauncher.exe');
      if (picked) setTlPath(picked);
    } else {
      toast.info('Выбор файла', 'Нативный диалог выбора exe доступен только в десктопном приложении.');
    }
  };

  return (
    <div className="swiss-card p-4 space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-[var(--text-primary)]">
          Интеграции и лаунчер
        </span>
        <button
          type="button"
          onClick={handleSaveIntegrations}
          disabled={saving}
          style={{ backgroundColor: 'var(--accent)' }}
          className="px-3 py-1.5 rounded-md text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
        >
          {saving ? 'Сохранение...' : 'Сохранить'}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="space-y-1.5">
          <label className="block font-semibold text-[var(--text-secondary)]">
            CurseForge API Key
          </label>
          <input
            type="password"
            value={cfKey}
            onChange={(e) => setCfKey(e.target.value)}
            placeholder={hasSavedCfKey ? 'Ключ сохранён (введите новый для замены)' : '$2a$10$...'}
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="w-full border rounded-md px-3 py-2 font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
          />
          <p className="text-[11px] text-[var(--text-muted)]">
            Требуется для поиска и скачивания модов напрямую с CurseForge.
          </p>
        </div>

        <div className="space-y-1.5">
          <label className="block font-semibold text-[var(--text-secondary)]">
            Путь к TLauncher (опционально)
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={tlPath}
              onChange={(e) => setTlPath(e.target.value)}
              placeholder="Автопоиск TLauncher.exe"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-medium)',
                color: 'var(--text-primary)',
              }}
              className="flex-1 border rounded-md px-3 py-2 font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onClick={handleBrowseTLauncher}
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              className="px-3 py-2 rounded-md border text-xs font-medium hover:bg-[var(--bg-subtle)] shrink-0"
            >
              Обзор
            </button>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Если TLauncher установлен в нестандартную папку, укажите файл вручную.
          </p>
        </div>
      </div>

      {/* Автообновление с GitHub */}
      <AppUpdateSettingsSection />
        <div data-hdb-telemetry="" />
    </div>
  );
};

const AppUpdateSettingsSection: React.FC = () => {
  const toast = useToast();
  const [autoUpdate, setAutoUpdate] = useState<boolean>(true);
  const [checking, setChecking] = useState<boolean>(false);
  const [installing, setInstalling] = useState<boolean>(false);
  const [updateInfo, setUpdateInfo] = useState<{
    success?: boolean;
    currentVersion: string;
    latestVersion?: string;
    updateAvailable: boolean;
    token?: string;
    assetName?: string;
    message?: string;
  } | null>(null);

  useEffect(() => {
    api.getAppSettings().then((s) => {
      if (typeof s.autoUpdate === 'boolean') setAutoUpdate(s.autoUpdate);
    });
  }, []);

  const handleToggleAutoUpdate = async (next: boolean) => {
    setAutoUpdate(next);
    await api.saveAppSettings({ autoUpdate: next });
    toast.info(
      next ? 'Автообновление включено' : 'Автообновление отключено',
      next ? 'CraftSphere будет проверять релизы на GitHub при запуске' : 'Автоматическая проверка отключена'
    );
  };

  const handleCheckUpdates = async () => {
    setChecking(true);
    try {
      const res = await api.checkAppUpdate();
      setUpdateInfo(res);
      if (res.updateAvailable) {
        toast.success('Доступно обновление', `Новая версия v${res.latestVersion} готова к установке`);
      } else if (res.success) {
        toast.success('Обновлений нет', `Установлена актуальная версия v${res.currentVersion}`);
      } else {
        toast.warning('Проверка обновлений', res.message || 'Не удалось связаться с GitHub');
      }
    } finally {
      setChecking(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo?.token || !window.confirm('Установить проверенное обновление CraftSphere?')) return;
    setInstalling(true);
    try {
      const res = await api.installAppUpdate(updateInfo.token);
      if (res.success) {
        toast.success('Обновление запущено', 'Установщик новой версии открыт');
      } else {
        toast.error('Ошибка обновления', res.message || 'Не удалось скачать обновление');
      }
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div style={{ borderColor: 'var(--border-subtle)' }} className="pt-4 border-t space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs font-bold text-[var(--text-primary)]">
            Обновления приложения (GitHub)
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            Текущая версия: v{updateInfo?.currentVersion || '1.5.0'} • Репозиторий: kotpers67-spec/craft-sphere
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCheckUpdates}
            disabled={checking}
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-medium)',
              color: 'var(--text-primary)',
            }}
            className="px-3 py-1.5 rounded-md border text-xs font-semibold hover:bg-[var(--bg-subtle)] disabled:opacity-50"
          >
            {checking ? 'Проверка...' : 'Проверить обновления'}
          </button>

          {updateInfo?.updateAvailable && updateInfo.token && (
            <button
              type="button"
              onClick={handleInstallUpdate}
              disabled={installing}
              className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              {installing ? 'Скачивание...' : `Установить v${updateInfo.latestVersion}`}
            </button>
          )}
        </div>
      </div>

      <label className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-[var(--bg-panel)] border border-[var(--border-subtle)] cursor-pointer">
        <span className="text-xs text-[var(--text-secondary)]">
          Автоматически проверять обновления с GitHub при запуске
        </span>
        <input
          type="checkbox"
          checked={autoUpdate}
          onChange={(e) => handleToggleAutoUpdate(e.target.checked)}
          className="w-4 h-4 accent-emerald-500 cursor-pointer"
        />
      </label>

      {updateInfo && (
        <div className="text-[11px] font-mono text-[var(--text-muted)]">
          {updateInfo.updateAvailable
            ? `Доступна новая версия: v${updateInfo.latestVersion}`
            : updateInfo.success
              ? `Установлена последняя версия (v${updateInfo.currentVersion})`
              : updateInfo.message}
        </div>
      )}
    </div>
  );
};
