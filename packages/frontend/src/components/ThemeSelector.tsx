import React, { useState, useRef, useEffect } from 'react';
import { Sun, Moon, Palette, Check, Monitor, LayoutGrid, Sliders, Sparkles, Volume2, VolumeX } from 'lucide-react';
import {
  useTheme,
  type ThemeId,
  THEMES,
  LAYOUTS,
  ACCENT_PRESETS,
} from '../context/ThemeContext';

export const ThemeSelector: React.FC = () => {
  const {
    theme,
    setTheme,
    layout,
    setLayout,
    accentPreset,
    setAccentPreset,
    customColors,
    setCustomColors,
    preset,
    setPreset,
    presets,
    liquidPalette,
    setLiquidPalette,
    liquidPalettes,
    glassEnabled,
    setGlassEnabled,
    glassBlur,
    setGlassBlur,
    ambientEnabled,
    setAmbientEnabled,
    animationDensity,
    setAnimationDensity,
    soundEnabled,
    setSoundEnabled,
  } = useTheme();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const getThemeIcon = (id: ThemeId) => {
    switch (id) {
      case 'light':
        return <Sun className="w-3.5 h-3.5 text-[#f59e0b]" />;
      case 'classic':
        return <Palette className="w-3.5 h-3.5 text-[var(--accent)]" />;
      case 'oled':
        return <Monitor className="w-3.5 h-3.5 text-[var(--accent)]" />;
      default:
        return <Moon className="w-3.5 h-3.5 text-[var(--accent)]" />;
    }
  };

  const currentThemeObj = THEMES.find((t) => t.id === theme) || THEMES[0];

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        title={`Оформление: ${currentThemeObj.name}`}
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
        className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md border hover:text-[var(--text-primary)] text-xs font-medium whitespace-nowrap transition-colors shrink-0"
      >
        {getThemeIcon(theme)}
        <span className="hidden xl:inline text-[11px] font-medium truncate max-w-[70px]">
          {currentThemeObj.name.split(' ')[0]}
        </span>
      </button>

      {isOpen && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-medium)',
            color: 'var(--text-primary)',
          }}
          className="absolute right-0 mt-2 w-80 border rounded-lg shadow-2xl z-50 p-2.5 space-y-3 max-h-[82vh] overflow-y-auto"
        >
          {/* Presets */}
          <div>
            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] border-b flex items-center justify-between"
            >
              <span className="flex items-center gap-1.5">
                <Sparkles className="w-3 h-3" />
                <span>Пресет стиля</span>
              </span>
              <button
                type="button"
                onClick={() => setSoundEnabled(!soundEnabled)}
                title={soundEnabled ? 'Звуки: Вкл' : 'Звуки: Выкл'}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] text-[10px] hover:border-[var(--accent)]"
              >
                {soundEnabled ? <Volume2 className="w-3 h-3 text-[var(--accent)]" /> : <VolumeX className="w-3 h-3 text-[var(--text-muted)]" />}
                <span>{soundEnabled ? 'Звук' : 'Тихо'}</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1 pt-1.5">
              {presets.map((p) => {
                const isActive = p.id === preset;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPreset(p.id)}
                    style={{
                      backgroundColor: isActive ? 'var(--accent-soft)' : 'transparent',
                      borderColor: isActive ? 'var(--accent)' : 'var(--border-subtle)',
                    }}
                    className="flex items-center justify-between px-2 py-1.5 rounded-md border text-[11px] font-medium text-left hover:bg-[var(--bg-subtle)] transition-colors min-w-0"
                  >
                    <span className="truncate text-[var(--text-primary)]">{p.name}</span>
                    {isActive && <Check className="w-3 h-3 text-[var(--accent)] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Liquid Glass Palettes */}
          {preset === 'liquid' && (
            <div
              style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              className="p-2 rounded-md border space-y-1.5 text-[11px]"
            >
              <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                Палитра Liquid Glass
              </div>
              <div className="grid grid-cols-3 gap-1">
                {liquidPalettes.map((lp) => {
                  const isActive = lp.id === liquidPalette;
                  return (
                    <button
                      key={lp.id}
                      type="button"
                      onClick={() => setLiquidPalette(lp.id)}
                      style={{
                        borderColor: isActive ? lp.accentHex : 'var(--border-subtle)',
                        backgroundColor: isActive ? 'var(--accent-soft)' : 'transparent',
                      }}
                      className="flex items-center gap-1.5 px-1.5 py-1 rounded border text-[10.5px] font-medium hover:bg-[var(--bg-subtle)] transition-colors min-w-0"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          background: `linear-gradient(135deg, ${lp.accentHex}, ${lp.orbHex})`,
                        }}
                      />
                      <span className="truncate text-[var(--text-primary)]">{lp.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* SWA Effects */}
          {preset !== 'legacy' && (
            <div
              style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              className="p-2 rounded-md border space-y-2 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">Стекло (Blur)</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={glassEnabled}
                  onClick={() => setGlassEnabled(!glassEnabled)}
                  className={`px-2 py-0.5 rounded border text-[10px] font-mono ${glassEnabled ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-subtle)] text-[var(--text-muted)]'}`}
                >
                  {glassEnabled ? 'ВКЛ' : 'ВЫКЛ'}
                </button>
              </div>
              {glassEnabled && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">Размытие</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={28}
                      value={glassBlur}
                      onChange={(e) => setGlassBlur(Number(e.target.value))}
                      className="w-24 accent-[var(--accent)]"
                    />
                    <span className="font-mono text-[10px] min-w-[3.5ch] text-right tabular-nums">{glassBlur}px</span>
                  </div>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">Фоновое свечение</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={ambientEnabled}
                  onClick={() => setAmbientEnabled(!ambientEnabled)}
                  className={`px-2 py-0.5 rounded border text-[10px] font-mono ${ambientEnabled ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-subtle)] text-[var(--text-muted)]'}`}
                >
                  {ambientEnabled ? 'ВКЛ' : 'ВЫКЛ'}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">Анимации</span>
                <div className="flex items-center gap-1">
                  {(['full', 'minimal', 'off'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setAnimationDensity(mode)}
                      className={`px-1.5 py-0.5 rounded border text-[10px] ${animationDensity === mode ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-subtle)] text-[var(--text-muted)]'}`}
                    >
                      {mode === 'full' ? 'Полн' : mode === 'minimal' ? 'Мин' : 'Выкл'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Theme */}
          <div>
            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] border-b"
            >
              Тема
            </div>
            <div className="space-y-0.5 pt-1">
              {THEMES.map((t) => {
                const isActive = t.id === theme;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    style={{
                      backgroundColor: isActive ? 'var(--accent-soft)' : 'transparent',
                      borderColor: isActive ? 'var(--accent)' : 'transparent',
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md border text-xs text-left hover:bg-[var(--bg-subtle)] transition-colors min-w-0"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-white/20 shrink-0"
                        style={{ backgroundColor: t.bgHex }}
                      />
                      <span className="truncate font-medium text-[var(--text-primary)]">{t.name}</span>
                    </div>
                    {isActive && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Accent Preset + Custom */}
          <div>
            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] border-b flex items-center gap-1.5"
            >
              <Sliders className="w-3 h-3" />
              <span>Цветовой акцент</span>
            </div>
            <div className="grid grid-cols-2 gap-1 pt-1.5">
              {ACCENT_PRESETS.map((preset) => {
                const isActive = accentPreset === preset.id;
                const swatch = preset.id === 'custom' ? customColors.accent : preset.accentHex;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setAccentPreset(preset.id)}
                    style={{
                      backgroundColor: isActive ? 'var(--accent-soft)' : 'var(--bg-panel)',
                      borderColor: isActive ? 'var(--accent)' : 'var(--border-subtle)',
                    }}
                    className="flex items-center gap-2 px-2 py-1.5 rounded-md border text-[11px] font-medium hover:bg-[var(--bg-subtle)] transition-colors min-w-0"
                  >
                    <span
                      className="w-3 h-3 rounded-full shrink-0 border border-white/20"
                      style={{ backgroundColor: swatch }}
                    />
                    <span className="truncate text-[var(--text-primary)]">{preset.name}</span>
                  </button>
                );
              })}
            </div>

            {accentPreset === 'custom' && (
              <div
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                className="mt-2 p-2 rounded-md border space-y-2 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">Акцент</span>
                  <input
                    type="color"
                    value={customColors.accent || '#10b981'}
                    onChange={(e) => setCustomColors({ ...customColors, accent: e.target.value })}
                    className="w-7 h-5 rounded cursor-pointer bg-transparent border-0"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">Фон</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={customColors.background || currentThemeObj.bgHex}
                      onChange={(e) => setCustomColors({ ...customColors, background: e.target.value })}
                      className="w-7 h-5 rounded cursor-pointer bg-transparent border-0"
                    />
                    {customColors.background && (
                      <button
                        type="button"
                        onClick={() => setCustomColors({ ...customColors, background: undefined })}
                        className="text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        Сброс
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">Карточки</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={customColors.surface || currentThemeObj.cardHex}
                      onChange={(e) => setCustomColors({ ...customColors, surface: e.target.value })}
                      className="w-7 h-5 rounded cursor-pointer bg-transparent border-0"
                    />
                    {customColors.surface && (
                      <button
                        type="button"
                        onClick={() => setCustomColors({ ...customColors, surface: undefined })}
                        className="text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        Сброс
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Layout */}
          <div>
            <div
              style={{ borderColor: 'var(--border-subtle)' }}
              className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] border-b flex items-center gap-1.5"
            >
              <LayoutGrid className="w-3 h-3" />
              <span>Макет</span>
            </div>
            <div className="space-y-0.5 pt-1">
              {LAYOUTS.map((l) => {
                const isActive = l.id === layout;
                return (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => {
                      setLayout(l.id);
                      setIsOpen(false);
                    }}
                    style={{
                      backgroundColor: isActive ? 'var(--accent-soft)' : 'transparent',
                      borderColor: isActive ? 'var(--accent)' : 'transparent',
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md border text-xs text-left hover:bg-[var(--bg-subtle)] transition-colors min-w-0"
                  >
                    <span className="truncate font-medium text-[var(--text-primary)]">{l.name}</span>
                    {isActive && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
