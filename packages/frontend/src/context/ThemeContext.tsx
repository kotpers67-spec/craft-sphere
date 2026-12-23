import React, { createContext, useContext, useEffect, useState } from 'react';

export type ThemeId = 'dark' | 'light' | 'classic' | 'oled';
export type LayoutId = 'bento' | 'asymmetric' | 'split';
export type AccentPresetId = 'emerald' | 'amber' | 'cyan' | 'custom';
export type PresetId = 'liquid' | 'swa' | 'minecraft' | 'newyear' | 'legacy';
export type LiquidPaletteId = 'crystal' | 'obsidian' | 'emerald' | 'amber' | 'rose' | 'aurora';
export type AnimationDensity = 'full' | 'minimal' | 'off';

export interface PresetOption {
  id: PresetId;
  name: string;
  description: string;
}

export interface LiquidPaletteOption {
  id: LiquidPaletteId;
  name: string;
  accentHex: string;
  orbHex: string;
}

export const LIQUID_PALETTES: LiquidPaletteOption[] = [
  { id: 'crystal', name: 'Crystal', accentHex: '#38bdf8', orbHex: '#6366f1' },
  { id: 'obsidian', name: 'Obsidian', accentHex: '#8b5cf6', orbHex: '#d946ef' },
  { id: 'emerald', name: 'Emerald', accentHex: '#10b981', orbHex: '#2dd4bf' },
  { id: 'amber', name: 'Amber', accentHex: '#f97316', orbHex: '#fbbf24' },
  { id: 'rose', name: 'Rose', accentHex: '#f43f5e', orbHex: '#ec4899' },
  { id: 'aurora', name: 'Aurora', accentHex: '#22d3ee', orbHex: '#a855f7' },
];

export const PRESETS: PresetOption[] = [
  { id: 'liquid', name: 'Liquid Glass', description: 'Живое стекло Apple Liquid Glass, цветные сферы и кристальная сетка' },
  { id: 'swa', name: 'SWA', description: 'Тактильный неоморфизм и стекло SWA Windows UI' },
  { id: 'minecraft', name: 'Minecraft', description: 'Пиксельные блоки, XP-акценты и звуки' },
  { id: 'newyear', name: 'Новый год', description: 'Зимняя палитра, гирлянда и падающий снег' },
  { id: 'legacy', name: 'Старый вид', description: 'Классический дизайн без новых эффектов' },
];

export interface ThemeOption {
  id: ThemeId;
  name: string;
  category: string;
  description: string;
  bgHex: string;
  cardHex: string;
  textHex: string;
}

export interface AccentPreset {
  id: AccentPresetId;
  name: string;
  accentHex: string;
  hoverHex: string;
  softRgba: string;
}

export interface CustomColors {
  accent: string;
  background?: string;
  surface?: string;
}

export interface LayoutOption {
  id: LayoutId;
  name: string;
  shortName: string;
  description: string;
}

export const THEMES: ThemeOption[] = [
  {
    id: 'dark',
    name: 'Obsidian (Тёмная)',
    category: 'Swiss Dark',
    description: 'Глубокий графит #09090b и волосяные разделители 8%',
    bgHex: '#09090b',
    cardHex: '#111114',
    textHex: '#ffffff',
  },
  {
    id: 'light',
    name: 'Snow (Светлая)',
    category: 'Swiss Light',
    description: 'Чистая светлая поверхность #ffffff / #f4f4f5 с высокой контрастностью',
    bgHex: '#f4f4f5',
    cardHex: '#ffffff',
    textHex: '#09090b',
  },
  {
    id: 'classic',
    name: 'Slate (Классика)',
    category: 'Classic Slate',
    description: 'Сдержанная сланцевая палитра #0f172a',
    bgHex: '#0f172a',
    cardHex: '#1e293b',
    textHex: '#f8fafc',
  },
  {
    id: 'oled',
    name: 'OLED (Чёрная)',
    category: 'Pure Black',
    description: 'Абсолютный чёрный #000000 с чёткими контурами',
    bgHex: '#000000',
    cardHex: '#09090b',
    textHex: '#ffffff',
  },
];

export const ACCENT_PRESETS: AccentPreset[] = [
  {
    id: 'emerald',
    name: 'Изумрудный',
    accentHex: '#10b981',
    hoverHex: '#059669',
    softRgba: 'rgba(16, 185, 129, 0.14)',
  },
  {
    id: 'amber',
    name: 'Янтарный',
    accentHex: '#f59e0b',
    hoverHex: '#d97706',
    softRgba: 'rgba(245, 158, 11, 0.14)',
  },
  {
    id: 'cyan',
    name: 'Бирюзовый',
    accentHex: '#06b6d4',
    hoverHex: '#0891b2',
    softRgba: 'rgba(6, 182, 212, 0.14)',
  },
  {
    id: 'custom',
    name: 'Свой пресет',
    accentHex: '#10b981',
    hoverHex: '#059669',
    softRgba: 'rgba(16, 185, 129, 0.14)',
  },
];

export const LAYOUTS: LayoutOption[] = [
  {
    id: 'bento',
    name: 'Swiss Modular Bento',
    shortName: 'Bento',
    description: 'Компактная панель-рейл 56px, верхний поиск Ctrl+K и модульная сетка',
  },
  {
    id: 'asymmetric',
    name: 'Swiss Asymmetric Grid',
    shortName: 'Asymmetric',
    description: 'Боковая панель 220px со статусом ядра и чистой навигацией',
  },
  {
    id: 'split',
    name: 'Swiss Split-Studio',
    shortName: 'Split-Studio',
    description: 'Верхняя навигация без боковой панели для максимума пространства',
  },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `rgba(16, 185, 129, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface ThemeContextType {
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  themes: ThemeOption[];
  layout: LayoutId;
  setLayout: (layout: LayoutId) => void;
  layouts: LayoutOption[];
  accentPreset: AccentPresetId;
  setAccentPreset: (preset: AccentPresetId) => void;
  accentPresets: AccentPreset[];
  customColors: CustomColors;
  setCustomColors: (colors: CustomColors) => void;
  preset: PresetId;
  setPreset: (preset: PresetId) => void;
  presets: PresetOption[];
  liquidPalette: LiquidPaletteId;
  setLiquidPalette: (palette: LiquidPaletteId) => void;
  liquidPalettes: LiquidPaletteOption[];
  glassEnabled: boolean;
  setGlassEnabled: (v: boolean) => void;
  glassBlur: number;
  setGlassBlur: (v: number) => void;
  ambientEnabled: boolean;
  setAmbientEnabled: (v: boolean) => void;
  animationDensity: AnimationDensity;
  setAnimationDensity: (v: AnimationDensity) => void;
  soundEnabled: boolean;
  setSoundEnabled: (v: boolean) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeId>(() => {
    const saved = localStorage.getItem('craftsphere_theme') as ThemeId;
    return saved && THEMES.some((t) => t.id === saved) ? saved : 'dark';
  });

  const [layout, setLayoutState] = useState<LayoutId>(() => {
    const saved = localStorage.getItem('craftsphere_layout') as LayoutId;
    return saved && LAYOUTS.some((l) => l.id === saved) ? saved : 'bento';
  });

  const [accentPreset, setAccentPresetState] = useState<AccentPresetId>(() => {
    const saved = localStorage.getItem('craftsphere_accent_preset') as AccentPresetId;
    return saved && ACCENT_PRESETS.some((p) => p.id === saved) ? saved : 'emerald';
  });

  const [customColors, setCustomColorsState] = useState<CustomColors>(() => {
    try {
      const saved = localStorage.getItem('craftsphere_custom_colors');
      if (saved) return JSON.parse(saved);
    } catch {}
    return { accent: '#10b981' };
  });

  const [preset, setPresetState] = useState<PresetId>(() => {
    if (localStorage.getItem('craftsphere_preset_v150') !== '1') {
      localStorage.setItem('craftsphere_preset_v150', '1');
      localStorage.setItem('craftsphere_preset', 'liquid');
      localStorage.setItem('craftsphere_accent_preset', 'cyan');
      return 'liquid';
    }
    const saved = localStorage.getItem('craftsphere_preset') as PresetId;
    return saved && PRESETS.some((p) => p.id === saved) ? saved : 'liquid';
  });

  const [liquidPalette, setLiquidPaletteState] = useState<LiquidPaletteId>(() => {
    const saved = localStorage.getItem('craftsphere_liquid_palette') as LiquidPaletteId;
    return saved && LIQUID_PALETTES.some((p) => p.id === saved) ? saved : 'crystal';
  });

  const [glassEnabled, setGlassEnabledState] = useState<boolean>(() => {
    return localStorage.getItem('craftsphere_glass') !== 'false';
  });

  const [glassBlur, setGlassBlurState] = useState<number>(() => {
    const n = Number(localStorage.getItem('craftsphere_glass_blur'));
    return Number.isFinite(n) && n >= 0 && n <= 28 ? n : 22;
  });

  const [ambientEnabled, setAmbientEnabledState] = useState<boolean>(() => {
    return localStorage.getItem('craftsphere_ambient') !== 'false';
  });

  const [animationDensity, setAnimationDensityState] = useState<AnimationDensity>(() => {
    const saved = localStorage.getItem('craftsphere_anim') as AnimationDensity;
    return saved === 'minimal' || saved === 'off' ? saved : 'full';
  });

  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => {
    return localStorage.getItem('craftsphere_sound') !== 'false';
  });

  const setTheme = (newTheme: ThemeId) => {
    setThemeState(newTheme);
    localStorage.setItem('craftsphere_theme', newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
  };

  const setLayout = (newLayout: LayoutId) => {
    setLayoutState(newLayout);
    localStorage.setItem('craftsphere_layout', newLayout);
    document.documentElement.setAttribute('data-layout', newLayout);
  };

  const setAccentPreset = (preset: AccentPresetId) => {
    setAccentPresetState(preset);
    localStorage.setItem('craftsphere_accent_preset', preset);
  };

  const setCustomColors = (colors: CustomColors) => {
    setCustomColorsState(colors);
    try {
      localStorage.setItem('craftsphere_custom_colors', JSON.stringify(colors));
    } catch {}
  };

  const setPreset = (p: PresetId) => {
    setPresetState(p);
    localStorage.setItem('craftsphere_preset', p);
    document.documentElement.setAttribute('data-preset', p);
  };

  const setGlassEnabled = (v: boolean) => {
    setGlassEnabledState(v);
    localStorage.setItem('craftsphere_glass', String(v));
  };

  const setGlassBlur = (v: number) => {
    setGlassBlurState(v);
    localStorage.setItem('craftsphere_glass_blur', String(v));
  };

  const setAmbientEnabled = (v: boolean) => {
    setAmbientEnabledState(v);
    localStorage.setItem('craftsphere_ambient', String(v));
  };

  const setAnimationDensity = (v: AnimationDensity) => {
    setAnimationDensityState(v);
    localStorage.setItem('craftsphere_anim', v);
  };

  const setSoundEnabled = (v: boolean) => {
    setSoundEnabledState(v);
    localStorage.setItem('craftsphere_sound', String(v));
  };

  const setLiquidPalette = (p: LiquidPaletteId) => {
    setLiquidPaletteState(p);
    localStorage.setItem('craftsphere_liquid_palette', p);
    document.documentElement.setAttribute('data-liquid-palette', p);
  };

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-preset', preset);
    root.setAttribute('data-liquid-palette', liquidPalette);
    root.setAttribute('data-glass', glassEnabled ? 'on' : 'off');
    root.setAttribute('data-ambient', ambientEnabled ? 'on' : 'off');
    root.setAttribute('data-anim', animationDensity);
    root.style.setProperty('--lg-blur', `${glassBlur}px`);
  }, [preset, liquidPalette, glassEnabled, glassBlur, ambientEnabled, animationDensity]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-layout', layout);
  }, [layout]);

  useEffect(() => {
    const root = document.documentElement;
    if (preset === 'liquid') {
      const lp = LIQUID_PALETTES.find((p) => p.id === liquidPalette) || LIQUID_PALETTES[0];
      const activeAccent = accentPreset === 'custom' && customColors.accent ? customColors.accent : lp.accentHex;
      root.style.setProperty('--accent', activeAccent);
      root.style.setProperty('--accent-hover', activeAccent);
      root.style.setProperty('--accent-soft', hexToRgba(activeAccent, 0.16));
      root.style.removeProperty('--bg-app');
      root.style.removeProperty('--bg-card');
      return;
    }

    const presetObj = ACCENT_PRESETS.find((p) => p.id === accentPreset) || ACCENT_PRESETS[0];
    const activeAccent = accentPreset === 'custom' && customColors.accent ? customColors.accent : presetObj.accentHex;
    const activeHover = accentPreset === 'custom' ? activeAccent : presetObj.hoverHex;
    const activeSoft = accentPreset === 'custom' ? hexToRgba(activeAccent, 0.14) : presetObj.softRgba;

    root.style.setProperty('--accent', activeAccent);
    root.style.setProperty('--accent-hover', activeHover);
    root.style.setProperty('--accent-soft', activeSoft);

    const allowCustomSurface = preset === 'swa' || preset === 'legacy';

    if (allowCustomSurface && accentPreset === 'custom' && customColors.background) {
      root.style.setProperty('--bg-app', customColors.background);
    } else {
      root.style.removeProperty('--bg-app');
    }

    if (allowCustomSurface && accentPreset === 'custom' && customColors.surface) {
      root.style.setProperty('--bg-card', customColors.surface);
    } else {
      root.style.removeProperty('--bg-card');
    }
  }, [accentPreset, customColors, theme, preset, liquidPalette]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        setTheme,
        themes: THEMES,
        layout,
        setLayout,
        layouts: LAYOUTS,
        accentPreset,
        setAccentPreset,
        accentPresets: ACCENT_PRESETS,
        customColors,
        setCustomColors,
        preset,
        setPreset,
        presets: PRESETS,
        liquidPalette,
        setLiquidPalette,
        liquidPalettes: LIQUID_PALETTES,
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
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
